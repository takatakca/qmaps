// Edge-only persistence and identity adapter. The shared core has no Supabase import.
import { StripeBillingError } from "./stripe-billing-core.mjs";

export function createSupabaseStripeBillingDependencies({ getEnv, createClient }) {
  function admin() {
    const key = getEnv("SUPABASE_SERVICE_ROLE_KEY");
    if (!key) throw new Error("Billing persistence not configured");
    return createClient(getEnv("SUPABASE_URL"), key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  async function rpc(name, args) {
    const { data, error } = await admin().rpc(name, args);
    if (error) throw new Error("Billing transaction failed");
    return data;
  }
  return {
    async authenticate(request) {
      const authorization = request.headers.get("Authorization");
      if (!authorization?.startsWith("Bearer ")) throw new StripeBillingError(401, "unauthorized");
      const client = createClient(getEnv("SUPABASE_URL"), getEnv("SUPABASE_ANON_KEY"), {
        global: { headers: { Authorization: authorization } },
      });
      const { data, error } = await client.auth.getUser(authorization.slice(7));
      if (error?.status === 0 || error?.status === 429 || error?.status >= 500) {
        throw new StripeBillingError(503, "auth_unavailable",
          "La vérification de votre session est momentanément indisponible. Réessayez plus tard.");
      }
      if (error || !data?.user) throw new StripeBillingError(401, "unauthorized");
      return { userId: data.user.id, client };
    },
    store: {
      async readBusiness(actor, businessId) {
        const { data, error } = await actor.client.from("businesses")
          .select("id, owner_user_id, name, is_active").eq("id", businessId).maybeSingle();
        if (error) throw new Error("Unable to verify business ownership");
        return data;
      },
      async readSubscription(actor, businessId) {
        const { data, error } = await actor.client.from("merchant_subscriptions")
          .select("user_id, provider, provider_customer_id, provider_subscription_id")
          .eq("business_id", businessId).maybeSingle();
        if (error) throw new Error("Unable to load the merchant subscription");
        return data;
      },
      assertCheckoutReady() { admin(); },
      claimCheckoutAttempt(args) { return rpc("qmaps_claim_checkout_attempt", args); },
      attachCheckoutSession(args) { return rpc("qmaps_attach_checkout_session", args); },
      async findStripeReceipt(eventId) {
        const { data, error } = await admin().from("merchant_billing_events")
          .select("id").eq("provider", "stripe").eq("provider_event_id", eventId).limit(1).maybeSingle();
        if (error) throw new Error("Unable to check the Stripe event receipt");
        return Boolean(data);
      },
      applyStripeEvent(args, { productionSandbox }) {
        return rpc(productionSandbox ? "qmaps_apply_stripe_sandbox_billing_event" : "qmaps_apply_stripe_billing_event", args);
      },
    },
  };
}
