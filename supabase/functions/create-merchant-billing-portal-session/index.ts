// Phase 7B — Create Stripe Customer Portal session for merchants.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import Stripe from "https://esm.sh/stripe@16.12.0?target=deno";
import { resolveCheckoutReturnOrigin } from "../_shared/checkout-return-origin.ts";
import { stripePortalCustomerId } from "../_shared/stripe-portal-customer.ts";
import { stripeKeyMode, stripeModeMismatch } from "../_shared/stripe-key-mode.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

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
    if (!businessId) {
      return new Response(JSON.stringify({ error: "invalid_input" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: biz, error: bizErr } = await supabase
      .from("businesses")
      .select("id, owner_user_id")
      .eq("id", businessId)
      .maybeSingle();
    if (bizErr) throw new Error("Unable to verify business ownership");
    if (!biz || biz.owner_user_id !== userId) {
      return new Response(JSON.stringify({ error: "forbidden" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const origin = resolveCheckoutReturnOrigin(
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

    const { data: sub, error: subscriptionError } = await supabase
      .from("merchant_subscriptions")
      .select("user_id, provider, provider_customer_id")
      .eq("business_id", businessId)
      .maybeSingle();
    if (subscriptionError) throw new Error("Unable to load the merchant subscription");

    const customer = stripePortalCustomerId(sub?.provider, sub?.provider_customer_id);
    if (!sub || !customer) {
      return new Response(
        JSON.stringify({
          error: "no_customer",
          message: "Aucun compte Stripe associé à cette fiche.",
        }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // A confirmed listing owner does not automatically own its prior billing record.
    if (sub.user_id !== userId) {
      return new Response(
        JSON.stringify({
          error: "billing_owner_mismatch",
          message: "La facturation de cette fiche doit être vérifiée. Contactez l’assistance QMAPS.",
        }),
        { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const stripe = new Stripe(stripeKey, { apiVersion: "2024-06-20" });
    const portal = await stripe.billingPortal.sessions.create({
      customer,
      return_url: `${origin}/merchant/billing`,
    });

    return new Response(JSON.stringify({ url: portal.url }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("create-merchant-billing-portal-session error", err);
    return new Response(
      JSON.stringify({ error: "internal_error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
