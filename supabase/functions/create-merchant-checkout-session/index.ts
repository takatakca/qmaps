// Phase 7B — Create Stripe Checkout Session for merchant subscriptions.
// Returns a checkout URL for the requested plan, scoped to a business owned by the caller.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import Stripe from "https://esm.sh/stripe@16.12.0?target=deno";
import { resolveCheckoutReturnOrigin } from "../_shared/checkout-return-origin.ts";
import { stripeKeyMode, stripeModeMismatch } from "../_shared/stripe-key-mode.ts";
import { allowsSandboxBusiness, sandboxReturnOrigin, sandboxScopeFailure, stripeSandboxPolicy } from "../_shared/stripe-sandbox-scope.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

type Plan = "starter" | "pro" | "premium";
const VALID_PLANS: Plan[] = ["starter", "pro", "premium"];

function configuredPlanPrices(): Record<Plan, string | undefined> {
  return {
    starter: Deno.env.get("STRIPE_STARTER_PRICE_ID"),
    pro: Deno.env.get("STRIPE_PRO_PRICE_ID"),
    premium: Deno.env.get("STRIPE_PREMIUM_PRICE_ID"),
  };
}

function subscriptionConflict(error: string, message: string) {
  return new Response(JSON.stringify({ error, message }), {
    status: 409,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function unverifiedSubscription() {
  return subscriptionConflict("subscription_unverified",
    "Impossible de confirmer votre abonnement Stripe. Aucun paiement n’a été lancé.");
}

function unverifiedPrice() {
  return new Response(JSON.stringify({
    error: "price_unverified",
    message: "Le tarif Stripe choisi n’a pas pu être confirmé. Réessayez plus tard.",
  }), { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

type CheckoutAttempt = {
  outcome: "ready" | "foreign_known" | "owner_changed" | "configuration_changed";
  attempt_id: string;
  business_id: string;
  user_id: string;
  plan: Plan;
  price_id: string;
  return_origin: string;
  customer_id: string | null;
  expires_at: number;
  retry_before: number;
  session_id: string | null;
  contract_version: number;
};

function safeSessionContext(session: Stripe.Checkout.Session, attempt: CheckoutAttempt) {
  return session.id === attempt.session_id && session.mode === "subscription" &&
    session.expires_at === attempt.expires_at &&
    session.success_url === `${attempt.return_origin}/merchant/billing?checkout=success` &&
    session.cancel_url === `${attempt.return_origin}/merchant/billing/plans?checkout=cancel` &&
    session.client_reference_id === attempt.business_id &&
    session.metadata?.business_id === attempt.business_id &&
    session.metadata?.user_id === attempt.user_id &&
    session.metadata?.plan === attempt.plan &&
    session.metadata?.qmaps_checkout_attempt_id === attempt.attempt_id &&
    (!attempt.customer_id || (typeof session.customer === "string" ? session.customer : session.customer?.id) === attempt.customer_id);
}

function checkoutPending() {
  return subscriptionConflict("checkout_pending",
    "Une tentative de paiement doit être vérifiée avant de recommencer. Consultez la facturation puis contactez l’assistance QMAPS si le résultat reste inconnu.");
}

function differentCheckout(attempt: CheckoutAttempt) {
  return subscriptionConflict("checkout_in_progress",
    `Une tentative de paiement est déjà ouverte pour le forfait ${attempt.plan}. Reprenez ce forfait sur la même adresse, ou attendez l’expiration de la session.`);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
    if (!stripeKey) {
      return new Response(
        JSON.stringify({
          error: "provider_not_configured",
          message: "Stripe n'est pas encore configuré.",
        }),
        { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const sandboxOnly = Deno.env.get("QMAPS_STRIPE_SANDBOX_ONLY") === "true";
    if (sandboxOnly && stripeKeyMode(stripeKey) !== "test") return stripeModeMismatch(corsHeaders);
    const sandboxPolicy = stripeSandboxPolicy({
      enabled: Deno.env.get("QMAPS_STRIPE_PRODUCTION_SANDBOX"),
      scopes: Deno.env.get("QMAPS_STRIPE_PRODUCTION_SANDBOX_SCOPES"),
      sandboxOnly, stripeKey,
    });
    if (sandboxPolicy.mode === "invalid") return sandboxScopeFailure(sandboxPolicy.error, corsHeaders);
    const productionSandbox = sandboxPolicy.mode === "production";

    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );

    const token = authHeader.replace("Bearer ", "");
    const { data: auth, error: authError } = await supabase.auth.getUser(token);
    const authStatus = authError?.status;
    // Supabase Auth reports a failed fetch as status 0, not an expired session.
    if (authStatus === 0 || authStatus === 429 || (authStatus !== undefined && authStatus >= 500)) {
      return new Response(
        JSON.stringify({
          error: "auth_unavailable",
          message: "La vérification de votre session est momentanément indisponible. Réessayez plus tard.",
        }),
        { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (authError || !auth?.user) {
      return new Response(JSON.stringify({ error: "unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const userId = auth.user.id;

    const body = await req.json().catch(() => null);
    const businessId = typeof body?.business_id === "string" ? body.business_id : null;
    const plan = body?.plan as Plan | undefined;

    if (!businessId || !plan || !VALID_PLANS.includes(plan)) {
      return new Response(
        JSON.stringify({ error: "invalid_input" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
    if (productionSandbox && !allowsSandboxBusiness(sandboxPolicy, userId, businessId)) {
      return sandboxScopeFailure("sandbox_scope_forbidden", corsHeaders);
    }

    // Verify ownership
    const { data: biz, error: bizErr } = await supabase
      .from("businesses")
      .select("id, owner_user_id, name, is_active")
      .eq("id", businessId)
      .maybeSingle();
    if (bizErr) throw new Error("Unable to verify business ownership");
    if (!biz || biz.owner_user_id !== userId) {
      return new Response(JSON.stringify({ error: "forbidden" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (productionSandbox && biz.is_active !== false) {
      return sandboxScopeFailure("sandbox_scope_forbidden", corsHeaders);
    }

    const origin = productionSandbox
      ? sandboxReturnOrigin(sandboxPolicy, userId, businessId, req.headers.get("origin"))
      : resolveCheckoutReturnOrigin(
      req.headers.get("origin"),
      Deno.env.get("QMAPS_ALLOWED_RETURN_ORIGINS"),
      sandboxOnly,
    );
    if (!origin) {
      return new Response(
        JSON.stringify({
          error: "return_origin_not_allowed",
          message: "Cette adresse n’est pas autorisée pour la facturation QMAPS.",
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const priceIds = configuredPlanPrices();
    const priceId = priceIds[plan];
    if (!priceId) {
      return new Response(
        JSON.stringify({
          error: "price_not_configured",
          message: `Le tarif pour le plan ${plan} n'est pas encore configuré.`,
        }),
        { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // A different plan must not create a parallel Stripe subscription.
    const { data: existingSub, error: subscriptionError } = await supabase
      .from("merchant_subscriptions")
      .select("user_id, provider, provider_customer_id, provider_subscription_id")
      .eq("business_id", businessId)
      .maybeSingle();
    if (subscriptionError) throw new Error("Unable to load the merchant subscription");

    const subscriptionId = existingSub?.provider_subscription_id;
    const storedCustomer = existingSub?.provider_customer_id;
    const stripeRecord = existingSub?.provider === "stripe" ||
      (!existingSub?.provider && (subscriptionId?.startsWith("sub_") || storedCustomer?.startsWith("cus_")));
    // Transferring a listing does not transfer its recorded Stripe customer.
    if (stripeRecord && existingSub?.user_id !== userId) {
      return subscriptionConflict("billing_owner_mismatch",
        "La facturation de cette fiche doit être vérifiée. Contactez l’assistance QMAPS.");
    }

    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!serviceKey) throw new Error("Checkout reservation not configured");
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const stripe = new Stripe(stripeKey, { apiVersion: "2024-06-20", maxNetworkRetries: 0 });
    let customer: string | undefined;
    let terminalSubscription: Stripe.Subscription | undefined;

    if (stripeRecord) {
      if (!subscriptionId) return unverifiedSubscription();
      const current = await stripe.subscriptions.retrieve(subscriptionId).catch(() => {
        throw new Error("Unable to verify the existing Stripe subscription");
      });
      if (productionSandbox && current.livemode !== false) return stripeModeMismatch(corsHeaders);
      if (productionSandbox && (current.metadata?.user_id !== userId || current.metadata?.business_id !== businessId)) {
        return sandboxScopeFailure("sandbox_scope_forbidden", corsHeaders);
      }
      const currentCustomer = typeof current.customer === "string" ? current.customer : current.customer.id;
      if (current.id !== subscriptionId || !currentCustomer || (storedCustomer && currentCustomer !== storedCustomer)) {
        throw new Error("Stripe subscription does not match the billing record");
      }
      if (current.status !== "canceled" && current.status !== "incomplete_expired") {
        // The billing page needs a recorded customer ID to open the portal.
        if (!storedCustomer) return unverifiedSubscription();
        return subscriptionConflict("subscription_exists",
          "Un abonnement Stripe est déjà associé à cette entreprise. Gérez-le depuis la facturation.");
      }
      customer = currentCustomer;
      terminalSubscription = current;
    }

    // One Stripe Price cannot identify two different QMAPS plans.
    if (VALID_PLANS.some(other => other !== plan && priceIds[other] === priceId)) return unverifiedPrice();

    // Validate a configured price before reserving. A bad price must not leave
    // an indeterminate Checkout attempt blocking the listing after correction.
    const price = await stripe.prices.retrieve(priceId).catch(() => null);
    if (productionSandbox && price && price.livemode !== false) return stripeModeMismatch(corsHeaders);
    // QMAPS always sends quantity 1, which Checkout does not accept for a
    // metered Price.
    if (!price || price.id !== priceId || !price.active || price.type !== "recurring" ||
        !price.recurring || price.recurring.usage_type === "metered") return unverifiedPrice();

    // An idempotency key is account-scoped. A changed configured key must
    // not replay a creation against a potentially different Stripe account.
    const checkoutConfiguration = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stripeKey))),
      value => value.toString(16).padStart(2, "0"),
    ).join("");

    const claim = async (previous?: CheckoutAttempt, retirement?: "expired" | "reconciled_terminal") => {
      const { data, error } = await admin.rpc("qmaps_claim_checkout_attempt", {
        p_business_id: businessId, p_user_id: userId, p_plan: plan, p_price_id: priceId,
        p_return_origin: origin, p_customer_id: customer ?? null,
        p_expected_subscription: existingSub ?? null, p_configuration_fingerprint: checkoutConfiguration,
        p_previous_attempt_id: previous?.attempt_id ?? null,
        p_previous_session_id: previous?.session_id ?? null, p_retirement: retirement ?? null,
      });
      if (error || !data) throw new Error("Unable to reserve Checkout");
      return data as CheckoutAttempt;
    };
    const attach = async (attempt: CheckoutAttempt, sessionId: string) => {
      const { data, error } = await admin.rpc("qmaps_attach_checkout_session", {
        p_business_id: businessId, p_user_id: userId,
        p_attempt_id: attempt.attempt_id, p_session_id: sessionId,
        p_configuration_fingerprint: checkoutConfiguration,
      });
      if (error || data !== true) throw new Error("Checkout reservation changed");
    };
    const verifyAttempt = (attempt: CheckoutAttempt) => (
      (attempt.outcome === "ready" && attempt.user_id === userId) ||
      (attempt.outcome === "foreign_known" && Boolean(attempt.session_id))
    ) && attempt.business_id === businessId && VALID_PLANS.includes(attempt.plan) &&
      typeof attempt.attempt_id === "string" && Boolean(attempt.attempt_id) && attempt.contract_version === 1 &&
      Number.isSafeInteger(attempt.expires_at) && Number.isSafeInteger(attempt.retry_before) &&
      attempt.retry_before === attempt.expires_at - 35 * 60;

    let attempt = await claim();
    if (!verifyAttempt(attempt)) return checkoutPending();

    let session: Stripe.Checkout.Session | undefined;
    if (attempt.session_id) {
      session = await stripe.checkout.sessions.retrieve(attempt.session_id, { expand: ["line_items"] });
      if (productionSandbox && session.livemode !== false) return stripeModeMismatch(corsHeaders);
      if (!safeSessionContext(session, attempt)) return checkoutPending();
    }

    const knownCompleteSubscriptionId = !session || session.status !== "complete" ? null
      : typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
    const reconciledTerminal = attempt.user_id === userId && terminalSubscription && (
      terminalSubscription.id === knownCompleteSubscriptionId ||
      (attempt.outcome === "ready" && !session &&
        terminalSubscription.metadata?.qmaps_checkout_attempt_id === attempt.attempt_id &&
        terminalSubscription.metadata?.business_id === businessId && terminalSubscription.metadata?.user_id === userId)
    );
    // Never reuse the old session after a key or owner change. A different
    // key may retire a completed session only for the same owner and after
    // the exact recorded subscription has been verified terminal at Stripe.
    if (attempt.outcome === "foreign_known" && session?.status !== "expired" && !reconciledTerminal) {
      return checkoutPending();
    }
    if (session?.status === "expired" || reconciledTerminal) {
      const old = attempt;
      attempt = await claim(old, session?.status === "expired" ? "expired" : "reconciled_terminal");
      if (!verifyAttempt(attempt) || attempt.outcome !== "ready" || attempt.attempt_id === old.attempt_id) {
        return checkoutPending();
      }
      session = undefined;
    }
    if (attempt.plan !== plan || attempt.price_id !== priceId || attempt.return_origin !== origin ||
        attempt.customer_id !== (customer ?? null)) return differentCheckout(attempt);

    if (!session && !attempt.session_id) {
      // Unknown response: retry the exact immutable operation, never a new
      // generation. Do not POST past the recorded retry deadline.
      if (Math.floor(Date.now() / 1000) >= attempt.retry_before) return checkoutPending();
      const metadata = {
        business_id: businessId, user_id: userId, plan: attempt.plan,
        qmaps_checkout_attempt_id: attempt.attempt_id,
        ...(productionSandbox ? { qmaps_test_scope: "production-sandbox-v1" } : {}),
      };
      const created = await stripe.checkout.sessions.create({
        mode: "subscription",
        line_items: [{ price: attempt.price_id, quantity: 1 }],
        success_url: `${attempt.return_origin}/merchant/billing?checkout=success`,
        cancel_url: `${attempt.return_origin}/merchant/billing/plans?checkout=cancel`,
        customer: attempt.customer_id ?? undefined,
        client_reference_id: businessId,
        expires_at: attempt.expires_at,
        metadata,
        subscription_data: { metadata },
      }, { idempotencyKey: `qmaps-checkout-v1:${attempt.attempt_id}` });
      if (productionSandbox && created.livemode !== false) return stripeModeMismatch(corsHeaders);
      if (!created.id) throw new Error("Missing Checkout session ID");
      await attach(attempt, created.id);
      attempt = { ...attempt, session_id: created.id };
    }

    // A repeated create can return its cached original response. Only a fresh
    // read confirms the provider session is still open and for this exact price.
    session ??= await stripe.checkout.sessions.retrieve(attempt.session_id!, { expand: ["line_items"] });
    const item = session.line_items?.data?.[0];
    if (productionSandbox && (session.livemode !== false || (item?.price && item.price.livemode !== false))) {
      return stripeModeMismatch(corsHeaders);
    }
    if (!safeSessionContext(session, attempt) || session.status !== "open" ||
        session.expires_at <= Math.floor(Date.now() / 1000) || !session.url?.startsWith("https://") ||
        session.line_items?.has_more !== false || session.line_items?.data?.length !== 1 ||
        item?.price?.id !== attempt.price_id || item.quantity !== 1) return checkoutPending();
    await attach(attempt, session.id);

    return new Response(JSON.stringify({ url: session.url, id: session.id }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch {
    // Provider errors may contain request bodies or private Checkout URLs.
    console.error("create-merchant-checkout-session failed");
    return new Response(
      JSON.stringify({ error: "internal_error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
