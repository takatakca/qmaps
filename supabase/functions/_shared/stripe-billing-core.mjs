// One Stripe billing implementation for Edge and the independent Node API.
// All identity, persistence and provider operations are injected explicitly.
import {
  resolveCheckoutReturnOrigin, stripeKeyMode, stripeModeMismatch,
  allowsSandboxBusiness, sandboxReturnOrigin, sandboxScopeFailure,
  stripeSandboxPolicy, stripePortalCustomerId,
} from "./stripe-billing-policy.mjs";

const VALID_PLANS = ["starter", "pro", "premium"];

function configuredPlanPrices(getEnv) {
  return {
    starter: getEnv("STRIPE_STARTER_PRICE_ID"),
    pro: getEnv("STRIPE_PRO_PRICE_ID"),
    premium: getEnv("STRIPE_PREMIUM_PRICE_ID"),
  };
}

export class StripeBillingError extends Error {
  constructor(status, code, message) {
    super(message || code);
    this.status = status;
    this.code = code;
    this.publicMessage = message;
  }
}
function billingFailure(error, headers) {
  return new Response(JSON.stringify({ error: error.code,
    ...(error.publicMessage ? { message: error.publicMessage } : {}),
  }), { status: error.status, headers: { ...headers, "Content-Type": "application/json" } });
}
async function authenticatedActor(authenticate, request) {
  try {
    const actor = await authenticate(request);
    if (!actor || typeof actor.userId !== "string" || !actor.userId) {
      throw new StripeBillingError(401, "unauthorized");
    }
    return actor;
  } catch (error) {
    if (error instanceof StripeBillingError) throw error;
    if (error?.status === 401) throw new StripeBillingError(401, "unauthorized");
    if (error?.status === 409) throw new StripeBillingError(409, "session_changed");
    if (error?.status === 403) throw new StripeBillingError(403, "forbidden");
    throw new StripeBillingError(503, "auth_unavailable",
      "La vérification de votre session est momentanément indisponible. Réessayez plus tard.");
  }
}

export function createStripeBillingHandlers({ getEnv, createStripe, authenticate, store,
  now = () => Date.now(), logger = console, crypto = globalThis.crypto, returnJourney = "classic",
}) {
  // This is an adapter decision, never a URL, body field or environment override
  // supplied by the caller. Edge keeps its original Classic return contract.
  if (!["classic", "qmaps-account-v1"].includes(returnJourney)) throw new Error("Unknown billing return journey");
  const dependencies = { getEnv, createStripe, authenticate, store, now, logger, crypto, returnJourney };
  return {
    checkout: checkoutHandler(dependencies),
    portal: portalHandler(dependencies),
    webhook: webhookHandler(dependencies),
  };
}

function returnUrls(origin, businessId, journey) {
  if (journey === "qmaps-account-v1") {
    const account = `${origin}/compte?${new URLSearchParams({
      onglet: "commerces", fiche: businessId, mode: "gestion",
    })}`;
    return { success: account + "&facturation=success", cancel: account + "&facturation=cancel",
      portal: account + "&facturation=portal" };
  }
  return { success: `${origin}/merchant/billing?checkout=success`,
    cancel: `${origin}/merchant/billing/plans?checkout=cancel`, portal: `${origin}/merchant/billing` };
}

function checkoutHandler({ getEnv, createStripe, authenticate, store, now, logger, crypto, returnJourney }) {
  // Phase 7B — Create Stripe Checkout Session for merchant subscriptions.
  // Returns a checkout URL for the requested plan, scoped to a business owned by the caller.
  const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  };
  function subscriptionConflict(error, message) {
      return new Response(JSON.stringify({ error, message }), {
          status: 409,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
  }
  function unverifiedSubscription() {
      return subscriptionConflict("subscription_unverified", "Impossible de confirmer votre abonnement Stripe. Aucun paiement n’a été lancé.");
  }
  function unverifiedPrice() {
      return new Response(JSON.stringify({
          error: "price_unverified",
          message: "Le tarif Stripe choisi n’a pas pu être confirmé. Réessayez plus tard.",
      }), { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
  function safeSessionContext(session, attempt) {
      // A prior contract may only be inspected to prove expiration/terminal
      // reconciliation. It is never returned to this journey or replayed with
      // new parameters under its old idempotency key.
      const journeys = attempt.outcome === "foreign_known" ? ["classic", "qmaps-account-v1"] : [returnJourney];
      const sameReturns = journeys.some(journey => {
          const urls = returnUrls(attempt.return_origin, attempt.business_id, journey);
          return session.success_url === urls.success && session.cancel_url === urls.cancel;
      });
      return session.id === attempt.session_id && session.mode === "subscription" &&
          session.expires_at === attempt.expires_at &&
          sameReturns &&
          session.client_reference_id === attempt.business_id &&
          session.metadata?.business_id === attempt.business_id &&
          session.metadata?.user_id === attempt.user_id &&
          session.metadata?.plan === attempt.plan &&
          session.metadata?.qmaps_checkout_attempt_id === attempt.attempt_id &&
          (!attempt.customer_id || (typeof session.customer === "string" ? session.customer : session.customer?.id) === attempt.customer_id);
  }
  function checkoutPending() {
      return subscriptionConflict("checkout_pending", "Une tentative de paiement doit être vérifiée avant de recommencer. Consultez la facturation puis contactez l’assistance QMAPS si le résultat reste inconnu.");
  }
  function checkoutInProgress(attempt) {
      return new StripeBillingError(409, "checkout_in_progress", `Une tentative de paiement est en cours pour le forfait ${attempt.plan}. Reprenez ce forfait sur la même adresse ou attendez l’expiration de la session.`);
  }
  return async (req) => {
      if (req.method === "OPTIONS") {
          return new Response(null, { headers: corsHeaders });
      }
      try {
          const stripeKey = getEnv("STRIPE_SECRET_KEY");
          if (!stripeKey) {
              return new Response(JSON.stringify({
                  error: "provider_not_configured",
                  message: "Stripe n'est pas encore configuré.",
              }), { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } });
          }
          const sandboxOnly = getEnv("QMAPS_STRIPE_SANDBOX_ONLY") === "true";
          if (sandboxOnly && stripeKeyMode(stripeKey) !== "test")
              return stripeModeMismatch(corsHeaders);
          const sandboxPolicy = stripeSandboxPolicy({
              enabled: getEnv("QMAPS_STRIPE_PRODUCTION_SANDBOX"),
              scopes: getEnv("QMAPS_STRIPE_PRODUCTION_SANDBOX_SCOPES"),
              sandboxOnly, stripeKey,
          });
          if (sandboxPolicy.mode === "invalid")
              return sandboxScopeFailure(sandboxPolicy.error, corsHeaders);
          const productionSandbox = sandboxPolicy.mode === "production";
          const actor = await authenticatedActor(authenticate, req);
          const userId = actor.userId;
          const body = await req.json().catch(() => null);
          const businessId = typeof body?.business_id === "string" ? body.business_id : null;
          const plan = body?.plan;
          if (!businessId || !plan || !VALID_PLANS.includes(plan)) {
              return new Response(JSON.stringify({ error: "invalid_input" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
          }
          if (productionSandbox && !allowsSandboxBusiness(sandboxPolicy, userId, businessId)) {
              return sandboxScopeFailure("sandbox_scope_forbidden", corsHeaders);
          }
          // Verify ownership
          const biz = await store.readBusiness(actor, businessId);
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
              : resolveCheckoutReturnOrigin(req.headers.get("origin"), getEnv("QMAPS_ALLOWED_RETURN_ORIGINS"), sandboxOnly);
          if (!origin) {
              return new Response(JSON.stringify({
                  error: "return_origin_not_allowed",
                  message: "Cette adresse n’est pas autorisée pour la facturation QMAPS.",
              }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
          }
          const priceIds = configuredPlanPrices(getEnv);
          const priceId = priceIds[plan];
          if (!priceId) {
              return new Response(JSON.stringify({
                  error: "price_not_configured",
                  message: `Le tarif pour le plan ${plan} n'est pas encore configuré.`,
              }), { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } });
          }
          // A different plan must not create a parallel Stripe subscription.
          const existingSub = await store.readSubscription(actor, businessId);
          const subscriptionId = existingSub?.provider_subscription_id;
          const storedCustomer = existingSub?.provider_customer_id;
          const stripeRecord = existingSub?.provider === "stripe" ||
              (!existingSub?.provider && (subscriptionId?.startsWith("sub_") || storedCustomer?.startsWith("cus_")));
          // Transferring a listing does not transfer its recorded Stripe customer.
          if (stripeRecord && existingSub?.user_id !== userId) {
              return subscriptionConflict("billing_owner_mismatch", "La facturation de cette fiche doit être vérifiée. Contactez l’assistance QMAPS.");
          }
          await store.assertCheckoutReady();
          const stripe = createStripe(stripeKey, { apiVersion: "2024-06-20", maxNetworkRetries: 0 });
          let customer;
          let terminalSubscription;
          if (stripeRecord) {
              if (!subscriptionId)
                  return unverifiedSubscription();
              const current = await stripe.subscriptions.retrieve(subscriptionId).catch(() => {
                  throw new Error("Unable to verify the existing Stripe subscription");
              });
              if (productionSandbox && current.livemode !== false)
                  return stripeModeMismatch(corsHeaders);
              if (productionSandbox && (current.metadata?.user_id !== userId || current.metadata?.business_id !== businessId)) {
                  return sandboxScopeFailure("sandbox_scope_forbidden", corsHeaders);
              }
              const currentCustomer = typeof current.customer === "string" ? current.customer : current.customer.id;
              if (current.id !== subscriptionId || !currentCustomer || (storedCustomer && currentCustomer !== storedCustomer)) {
                  throw new Error("Stripe subscription does not match the billing record");
              }
              if (current.status !== "canceled" && current.status !== "incomplete_expired") {
                  // The billing page needs a recorded customer ID to open the portal.
                  if (!storedCustomer)
                      return unverifiedSubscription();
                  return subscriptionConflict("subscription_exists", "Un abonnement Stripe est déjà associé à cette entreprise. Gérez-le depuis la facturation.");
              }
              customer = currentCustomer;
              terminalSubscription = current;
          }
          // One Stripe Price cannot identify two different QMAPS plans.
          if (VALID_PLANS.some(other => other !== plan && priceIds[other] === priceId))
              return unverifiedPrice();
          // Validate a configured price before reserving. A bad price must not leave
          // an indeterminate Checkout attempt blocking the listing after correction.
          const price = await stripe.prices.retrieve(priceId).catch(() => null);
          if (productionSandbox && price && price.livemode !== false)
              return stripeModeMismatch(corsHeaders);
          // QMAPS always sends quantity 1, which Checkout does not accept for a
          // metered Price.
          if (!price || price.id !== priceId || !price.active || price.type !== "recurring" ||
              !price.recurring || price.recurring.usage_type === "metered")
              return unverifiedPrice();
          // An idempotency key is account-scoped. A changed configured key must
          // not replay a creation against a potentially different Stripe account.
          // Preserve existing Classic fingerprints. Node's fixed return contract
          // is a separate configuration, so old unknown attempts fail closed
          // instead of retrying a key with different Checkout parameters.
          const configuration = returnJourney === "classic" ? stripeKey : JSON.stringify([stripeKey, returnJourney]);
          const checkoutConfiguration = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(configuration))), value => value.toString(16).padStart(2, "0")).join("");
          const claim = async (previous, retirement) => {
              const data = await store.claimCheckoutAttempt({
                  p_business_id: businessId, p_user_id: userId, p_plan: plan, p_price_id: priceId,
                  p_return_origin: origin, p_customer_id: customer ?? null,
                  p_expected_subscription: existingSub ?? null, p_configuration_fingerprint: checkoutConfiguration,
                  p_previous_attempt_id: previous?.attempt_id ?? null,
                  p_previous_session_id: previous?.session_id ?? null, p_retirement: retirement ?? null,
              });
              if (!data)
                  throw new Error("Unable to reserve Checkout");
              return data;
          };
          const attach = async (attempt, sessionId) => {
              const data = await store.attachCheckoutSession({
                  p_business_id: businessId, p_user_id: userId,
                  p_attempt_id: attempt.attempt_id, p_session_id: sessionId,
                  p_configuration_fingerprint: checkoutConfiguration,
              });
              if (data !== true)
                  throw new Error("Checkout reservation changed");
          };
          const verifyAttempt = (attempt) => ((attempt.outcome === "ready" && attempt.user_id === userId) ||
              (attempt.outcome === "foreign_known" && Boolean(attempt.session_id))) && attempt.business_id === businessId && VALID_PLANS.includes(attempt.plan) &&
              typeof attempt.attempt_id === "string" && Boolean(attempt.attempt_id) && attempt.contract_version === 1 &&
              Number.isSafeInteger(attempt.expires_at) && Number.isSafeInteger(attempt.retry_before) &&
              attempt.retry_before === attempt.expires_at - 35 * 60;
          let attempt = await claim();
          if (!verifyAttempt(attempt))
              return checkoutPending();
          let session;
          if (attempt.session_id) {
              session = await stripe.checkout.sessions.retrieve(attempt.session_id, { expand: ["line_items"] });
              if (productionSandbox && session.livemode !== false)
                  return stripeModeMismatch(corsHeaders);
              if (!safeSessionContext(session, attempt))
                  return checkoutPending();
          }
          const knownCompleteSubscriptionId = !session || session.status !== "complete" ? null
              : typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
          const reconciledTerminal = attempt.user_id === userId && terminalSubscription && (terminalSubscription.id === knownCompleteSubscriptionId ||
              (attempt.outcome === "ready" && !session &&
                  terminalSubscription.metadata?.qmaps_checkout_attempt_id === attempt.attempt_id &&
                  terminalSubscription.metadata?.business_id === businessId && terminalSubscription.metadata?.user_id === userId));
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
              attempt.customer_id !== (customer ?? null))
              throw checkoutInProgress(attempt);
          if (!session && !attempt.session_id) {
              // Unknown response: retry the exact immutable operation, never a new
              // generation. Do not POST past the recorded retry deadline.
              if (Math.floor(now() / 1000) >= attempt.retry_before)
                  return checkoutPending();
              const metadata = {
                  business_id: businessId, user_id: userId, plan: attempt.plan,
                  qmaps_checkout_attempt_id: attempt.attempt_id,
                  ...(productionSandbox ? { qmaps_test_scope: "production-sandbox-v1" } : {}),
              };
              const returns = returnUrls(attempt.return_origin, attempt.business_id, returnJourney);
              const created = await stripe.checkout.sessions.create({
                  mode: "subscription",
                  line_items: [{ price: attempt.price_id, quantity: 1 }],
                  success_url: returns.success,
                  cancel_url: returns.cancel,
                  customer: attempt.customer_id ?? undefined,
                  client_reference_id: businessId,
                  expires_at: attempt.expires_at,
                  metadata,
                  subscription_data: { metadata },
              }, { idempotencyKey: `qmaps-checkout-v1:${attempt.attempt_id}` }).catch(error => {
                  // Stripe can refuse a second request while this key is executing.
                  // Leave the attempt reserved for the same plan and origin.
                  if (error?.statusCode === 409 && error.code === "idempotency_key_in_use")
                      throw checkoutInProgress(attempt);
                  throw error;
              });
              if (productionSandbox && created.livemode !== false)
                  return stripeModeMismatch(corsHeaders);
              if (!created.id)
                  throw new Error("Missing Checkout session ID");
              await attach(attempt, created.id);
              attempt = { ...attempt, session_id: created.id };
          }
          // A repeated create can return its cached original response. Only a fresh
          // read confirms the provider session is still open and for this exact price.
          session ??= await stripe.checkout.sessions.retrieve(attempt.session_id, { expand: ["line_items"] });
          const item = session.line_items?.data?.[0];
          if (productionSandbox && (session.livemode !== false || (item?.price && item.price.livemode !== false))) {
              return stripeModeMismatch(corsHeaders);
          }
          if (!safeSessionContext(session, attempt) || session.status !== "open" ||
              session.expires_at <= Math.floor(now() / 1000) || !session.url?.startsWith("https://") ||
              session.line_items?.has_more !== false || session.line_items?.data?.length !== 1 ||
              item?.price?.id !== attempt.price_id || item.quantity !== 1)
              return checkoutPending();
          await attach(attempt, session.id);
          return new Response(JSON.stringify({ url: session.url, id: session.id,
              ...(returnJourney === "classic" ? {} : { billingJourney: returnJourney }),
          }), {
              status: 200,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
      }
      catch (error) {
          if (error instanceof StripeBillingError)
              return billingFailure(error, corsHeaders);
          // Provider errors may contain request bodies or private Checkout URLs.
          logger.error("create-merchant-checkout-session failed");
          return new Response(JSON.stringify({ error: "internal_error" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
  };

}

function portalHandler({ getEnv, createStripe, authenticate, store, now, logger, crypto, returnJourney }) {
  // Phase 7B — Create Stripe Customer Portal session for merchants.
  const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  };
  return async (req) => {
      if (req.method === "OPTIONS") {
          return new Response(null, { headers: corsHeaders });
      }
      try {
          const stripeKey = getEnv("STRIPE_SECRET_KEY");
          if (!stripeKey) {
              return new Response(JSON.stringify({
                  error: "provider_not_configured",
                  message: "Stripe n'est pas encore configuré.",
              }), { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } });
          }
          const sandboxOnly = getEnv("QMAPS_STRIPE_SANDBOX_ONLY") === "true";
          if (sandboxOnly && stripeKeyMode(stripeKey) !== "test")
              return stripeModeMismatch(corsHeaders);
          const sandboxPolicy = stripeSandboxPolicy({
              enabled: getEnv("QMAPS_STRIPE_PRODUCTION_SANDBOX"),
              scopes: getEnv("QMAPS_STRIPE_PRODUCTION_SANDBOX_SCOPES"),
              sandboxOnly, stripeKey,
          });
          if (sandboxPolicy.mode === "invalid")
              return sandboxScopeFailure(sandboxPolicy.error, corsHeaders);
          const productionSandbox = sandboxPolicy.mode === "production";
          const actor = await authenticatedActor(authenticate, req);
          const userId = actor.userId;
          const body = await req.json().catch(() => null);
          const businessId = typeof body?.business_id === "string" ? body.business_id : null;
          if (!businessId) {
              return new Response(JSON.stringify({ error: "invalid_input" }), {
                  status: 400,
                  headers: { ...corsHeaders, "Content-Type": "application/json" },
              });
          }
          if (productionSandbox && !allowsSandboxBusiness(sandboxPolicy, userId, businessId)) {
              return sandboxScopeFailure("sandbox_scope_forbidden", corsHeaders);
          }
          const biz = await store.readBusiness(actor, businessId);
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
              : resolveCheckoutReturnOrigin(req.headers.get("origin"), getEnv("QMAPS_ALLOWED_RETURN_ORIGINS"), sandboxOnly);
          if (!origin) {
              return new Response(JSON.stringify({
                  error: "return_origin_not_allowed",
                  message: "Cette adresse n’est pas autorisée pour la facturation QMAPS.",
              }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
          }
          const sub = await store.readSubscription(actor, businessId);
          const customer = stripePortalCustomerId(sub?.provider, sub?.provider_customer_id);
          if (!sub || !customer) {
              return new Response(JSON.stringify({
                  error: "no_customer",
                  message: "Aucun compte Stripe associé à cette fiche.",
              }), { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } });
          }
          // A confirmed listing owner does not automatically own its prior billing record.
          if (sub.user_id !== userId) {
              return new Response(JSON.stringify({
                  error: "billing_owner_mismatch",
                  message: "La facturation de cette fiche doit être vérifiée. Contactez l’assistance QMAPS.",
              }), { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } });
          }
          const stripe = createStripe(stripeKey, { apiVersion: "2024-06-20" });
          if (productionSandbox) {
              if (!sub.provider_subscription_id)
                  return sandboxScopeFailure("sandbox_scope_forbidden", corsHeaders);
              const current = await stripe.subscriptions.retrieve(sub.provider_subscription_id);
              if (current.livemode !== false)
                  return stripeModeMismatch(corsHeaders);
              const subscriptionCustomer = typeof current.customer === "string" ? current.customer : current.customer.id;
              if (current.id !== sub.provider_subscription_id || subscriptionCustomer !== customer ||
                  current.metadata?.user_id !== userId || current.metadata?.business_id !== businessId) {
                  return sandboxScopeFailure("sandbox_scope_forbidden", corsHeaders);
              }
          }
          const portal = await stripe.billingPortal.sessions.create({
              customer,
              return_url: returnUrls(origin, businessId, returnJourney).portal,
          });
          if (productionSandbox && portal.livemode !== false)
              return stripeModeMismatch(corsHeaders);
          return new Response(JSON.stringify({ url: portal.url,
              ...(returnJourney === "classic" ? {} : { billingJourney: returnJourney }),
          }), {
              status: 200,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
      }
      catch (err) {
          if (err instanceof StripeBillingError)
              return billingFailure(err, corsHeaders);
          logger.error("create-merchant-billing-portal-session failed");
          return new Response(JSON.stringify({ error: "internal_error" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
  };

}

function webhookHandler({ getEnv, createStripe, authenticate, store, now, logger, crypto }) {
  // Phase 7B — Stripe webhook handler. Source of truth for subscription state.
  // Persist a Stripe receipt and any subscription change in one database transaction.
  const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, stripe-signature",
  };
  function acknowledge(duplicate = false) {
      return new Response(JSON.stringify(duplicate ? { received: true, duplicate: true } : { received: true }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
  }
  function mapStatus(stripeStatus) {
      switch (stripeStatus) {
          case "trialing":
          case "active":
          case "past_due":
          case "canceled":
          case "incomplete":
              return stripeStatus;
          case "incomplete_expired":
              return "incomplete";
          case "unpaid":
              return "past_due";
          case "paused":
              return "canceled";
          default:
              return "incomplete";
      }
  }
  function soleSubscriptionItem(sub) {
      const items = sub.items;
      return items?.has_more === false && Array.isArray(items.data) && items.data.length === 1
          ? items.data[0]
          : undefined;
  }
  function verifiedSubscriptionPlan(sub, expectedId, businessId, userId) {
      const plan = sub.metadata?.plan;
      if (sub.id !== expectedId || sub.metadata?.business_id !== businessId ||
          sub.metadata?.user_id !== userId || !plan) {
          throw new Error("Stripe subscription no longer matches the event target");
      }
      // Stripe can change the item price while leaving Checkout's original plan metadata intact.
      // Use the metadata for historical prices or when the current price cannot map uniquely.
      const priceId = soleSubscriptionItem(sub)?.price?.id;
      if (!priceId) return plan;
      const priceIds = configuredPlanPrices(getEnv);
      const matches = VALID_PLANS.filter(candidate => priceIds[candidate] === priceId);
      return matches.length === 1 ? matches[0] : plan;
  }
  function invoiceSubscriptionMetadata(invoice) {
      if (invoice.parent) {
          return invoice.parent.type === "subscription_details"
              ? invoice.parent.subscription_details?.metadata
              : null;
      }
      return invoice.subscription_details?.metadata;
  }
  // Scope signed events before touching receipts or reading subscriptions. The
  // stored receipt cannot authorize an event after a fixture was removed.
  function sandboxEventTarget(event) {
      switch (event.type) {
          case "checkout.session.completed": {
              const session = event.data.object;
              const userId = session.metadata?.user_id || null;
              const plan = session.metadata?.plan || null;
              return {
                  userId,
                  businessId: session.metadata?.business_id || (userId && plan ? session.client_reference_id : null),
              };
          }
          case "customer.subscription.created":
          case "customer.subscription.updated":
          case "customer.subscription.paused":
          case "customer.subscription.resumed":
          case "customer.subscription.deleted": {
              const sub = event.data.object;
              return { userId: sub.metadata?.user_id, businessId: sub.metadata?.business_id };
          }
          case "invoice.paid":
          case "invoice.payment_succeeded":
          case "invoice.payment_failed": {
              const metadata = invoiceSubscriptionMetadata(event.data.object);
              return { userId: metadata?.user_id, businessId: metadata?.business_id };
          }
          default:
              return null;
      }
  }
  class SandboxModeMismatch extends Error {
  }
  function periodDate(seconds) {
      if (!Number.isSafeInteger(seconds) || !seconds || seconds < 0)
          return null;
      const date = new Date(seconds * 1000);
      return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  function subscriptionPeriod(sub) {
      // Older API responses provide subscription-level dates. Preserve them as-is.
      if (sub.current_period_start || sub.current_period_end) {
          return {
              current_period_start: periodDate(sub.current_period_start),
              current_period_end: periodDate(sub.current_period_end),
          };
      }
      // Basil moves the period to each item. QMAPS Checkout creates a single item;
      // a partial or multi-item list is not evidence of a shared period.
      const item = soleSubscriptionItem(sub);
      const start = periodDate(item?.current_period_start);
      const end = periodDate(item?.current_period_end);
      if (!start || !end || Date.parse(end) <= Date.parse(start)) {
          return { current_period_start: null, current_period_end: null };
      }
      return { current_period_start: start, current_period_end: end };
  }
  return async (req) => {
      if (req.method === "OPTIONS") {
          return new Response(null, { headers: corsHeaders });
      }
      const stripeKey = getEnv("STRIPE_SECRET_KEY");
      const webhookSecret = getEnv("STRIPE_WEBHOOK_SECRET");
      if (!stripeKey || !webhookSecret) {
          return new Response(JSON.stringify({ error: "provider_not_configured" }), { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
      const keyMode = stripeKeyMode(stripeKey);
      const sandboxOnly = getEnv("QMAPS_STRIPE_SANDBOX_ONLY") === "true";
      if (sandboxOnly && keyMode !== "test") {
          return stripeModeMismatch(corsHeaders);
      }
      const sandboxPolicy = stripeSandboxPolicy({
          enabled: getEnv("QMAPS_STRIPE_PRODUCTION_SANDBOX"),
          scopes: getEnv("QMAPS_STRIPE_PRODUCTION_SANDBOX_SCOPES"),
          sandboxOnly, stripeKey,
      });
      if (sandboxPolicy.mode === "invalid")
          return sandboxScopeFailure(sandboxPolicy.error, corsHeaders);
      const productionSandbox = sandboxPolicy.mode === "production";
      const sig = req.headers.get("stripe-signature");
      if (!sig) {
          return new Response("Missing signature", { status: 400, headers: corsHeaders });
      }
      const stripe = createStripe(stripeKey, { apiVersion: "2024-06-20" });
      let event;
      try {
          // Request.text() strips an initial UTF-8 BOM and replaces invalid
          // sequences. Either transformation can authenticate different bytes.
          // Preserve the BOM and reject invalid UTF-8 before the SDK sees data.
          const rawBody = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
              .decode(await req.arrayBuffer());
          event = await stripe.webhooks.constructEventAsync(rawBody, sig, webhookSecret);
      }
      catch {
          logger.warn("Webhook signature verification failed");
          return new Response("Invalid signature", { status: 400, headers: corsHeaders });
      }
      // Invoice receipts and deletions may not make a Stripe API request, so
      // verify that a signed event agrees with the configured key's known mode.
      if (keyMode && event.livemode !== (keyMode === "live")) {
          logger.warn("Stripe webhook event mode does not match the configured API key");
          return stripeModeMismatch(corsHeaders);
      }
      if (productionSandbox) {
          const target = sandboxEventTarget(event);
          if (!target)
              return acknowledge();
          if (!allowsSandboxBusiness(sandboxPolicy, target.userId, target.businessId)) {
              return sandboxScopeFailure("sandbox_scope_forbidden", corsHeaders);
          }
          if (event.data.object.livemode !== false)
              return stripeModeMismatch(corsHeaders);
      }
      try {
          // Scoped fixture replays must recheck current ownership and privacy in
          // the atomic wrapper. A previous receipt cannot bypass those conditions.
          if (!productionSandbox) {
              const existingEvent = await store.findStripeReceipt(event.id);
              if (existingEvent)
                  return acknowledge(true);
          }
          let businessId = null;
          let userId = null;
          let plan = null;
          const retrieveSubscription = async (id) => {
              let current;
              try {
                  current = await stripe.subscriptions.retrieve(id);
              }
              catch {
                  throw new Error("Unable to read the current Stripe subscription");
              }
              if (productionSandbox && current.livemode !== false)
                  throw new SandboxModeMismatch();
              return current;
          };
          const subscriptionState = (sub, planKey) => ({
              plan: planKey,
              status: mapStatus(sub.status),
              // Keep the provider's status separate from QMAPS's display state for reconciliation.
              raw_stripe_status: sub.status,
              provider_customer_id: typeof sub.customer === "string" ? sub.customer : sub.customer.id,
              provider_subscription_id: sub.id,
              ...subscriptionPeriod(sub),
              cancel_at_period_end: !!sub.cancel_at_period_end,
          });
          let subscription = null;
          switch (event.type) {
              case "checkout.session.completed": {
                  const session = event.data.object;
                  businessId = session.metadata?.business_id || null;
                  userId = session.metadata?.user_id || null;
                  plan = session.metadata?.plan || null;
                  // Other Stripe Checkouts can have a client reference too. Only use it
                  // as a legacy business ID when QMAPS's user and plan metadata are present.
                  if (!businessId && (!userId || !plan))
                      break;
                  businessId ??= session.client_reference_id || null;
                  const subId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
                  if (!businessId || !userId || !plan || !subId) {
                      // Do not turn an incomplete QMAPS Checkout into a permanent receipt.
                      throw new Error("Incomplete QMAPS Checkout subscription target");
                  }
                  const sub = await retrieveSubscription(subId);
                  // A delayed Checkout describes the original purchase, not the current entitlement.
                  // Keep the original plan in the receipt, but apply the current verified subscription.
                  subscription = subscriptionState(sub, verifiedSubscriptionPlan(sub, subId, businessId, userId));
                  break;
              }
              case "customer.subscription.created":
              case "customer.subscription.updated":
              case "customer.subscription.paused":
              case "customer.subscription.resumed":
              case "customer.subscription.deleted": {
                  const snapshot = event.data.object;
                  businessId = snapshot.metadata?.business_id || null;
                  userId = snapshot.metadata?.user_id || null;
                  plan = snapshot.metadata?.plan || null;
                  if (businessId && userId && plan) {
                      // Stripe can deliver an earlier active snapshot after cancellation.
                      // Deletion is terminal; other lifecycle events must use current state.
                      const sub = event.type === "customer.subscription.deleted"
                          ? snapshot
                          : await retrieveSubscription(snapshot.id);
                      const currentPlan = verifiedSubscriptionPlan(sub, snapshot.id, businessId, userId);
                      plan = currentPlan;
                      subscription = subscriptionState(sub, currentPlan);
                  }
                  break;
              }
              case "invoice.paid":
              case "invoice.payment_succeeded":
              case "invoice.payment_failed": {
                  const metadata = invoiceSubscriptionMetadata(event.data.object);
                  businessId = metadata?.business_id || null;
                  userId = metadata?.user_id || null;
                  plan = metadata?.plan || null;
                  // Status will follow via subscription.updated; we just log this event below.
                  break;
              }
              default:
                  // Ignore events that are not associated with this billing flow.
                  break;
          }
          // Build a compact, safe metadata payload — never the full Stripe object.
          const safeMetadata = {
              plan,
              raw_type: event.type,
              ...(productionSandbox ? { qmaps_test_scope: "production-sandbox-v1" } : {}),
          };
          if (event.type.startsWith("invoice.")) {
              const inv = event.data.object;
              safeMetadata.amount_due = inv.amount_due;
              safeMetadata.amount_paid = inv.amount_paid;
              safeMetadata.currency = inv.currency;
          }
          if (businessId) {
              const applied = await store.applyStripeEvent({
                  p_event_id: event.id,
                  p_event_type: event.type,
                  p_business_id: businessId,
                  p_user_id: userId,
                  p_metadata: safeMetadata,
                  p_subscription: subscription,
              }, { productionSandbox });
              if (typeof applied !== "boolean")
                  throw new Error("Unable to apply the Stripe event transaction");
              return acknowledge(!applied);
          }
          else {
              logger.warn("Webhook event without business_id metadata", event.id, event.type);
          }
          return acknowledge();
      }
      catch (err) {
          if (err instanceof SandboxModeMismatch)
              return stripeModeMismatch(corsHeaders);
          logger.error("stripe-webhook handler failed");
          return new Response(JSON.stringify({ error: "handler_error" }), {
              status: 500,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
      }
  };

}
