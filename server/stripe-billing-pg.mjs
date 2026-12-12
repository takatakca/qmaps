import { stripePortalCustomerId } from "../supabase/functions/_shared/stripe-billing-policy.mjs";

// PostgreSQL adapter for the shared Stripe core. This module does not authenticate
// requests: actor is the identity already verified by the QMAPS session callback.
export function createPgStripeBillingStore(pool) {
  if (!pool || typeof pool.query !== "function") throw new TypeError("A PostgreSQL pool is required");
  async function scalar(sql, values) {
    const result = await pool.query(sql, values);
    if (result.rowCount !== 1) throw new Error("Unexpected billing database result");
    return result.rows[0].value;
  }
  function actorId(actor) {
    if (!actor || typeof actor.userId !== "string" || !actor.userId) {
      throw new TypeError("A verified billing actor is required");
    }
    return actor.userId;
  }
  function readSubscription(actor, businessId) {
    return scalar("SELECT qmaps_private.billing_read_subscription($1::uuid,$2::uuid) AS value", [actorId(actor), businessId]);
  }
  return {
    readBusiness(actor, businessId) {
      return scalar("SELECT qmaps_private.billing_read_business($1::uuid,$2::uuid) AS value", [actorId(actor), businessId]);
    },
    readSubscription,
    async canOpenStripePortal(actor, businessId) {
      const userId = actorId(actor);
      const available = await scalar(`SELECT
        has_schema_privilege(to_regnamespace('qmaps_private'),'USAGE') IS TRUE AND
        has_function_privilege(to_regprocedure('qmaps_private.billing_read_subscription(uuid,uuid)'),'EXECUTE') IS TRUE
        AS value`);
      if (available !== true) return false;
      const sub = await readSubscription(actor, businessId);
      return sub?.user_id === userId && stripePortalCustomerId(sub.provider, sub.provider_customer_id) !== null;
    },
    // No service credential is required. The preceding private reads establish
    // the connection; the reservation itself must succeed before provider POST.
    assertCheckoutReady() {},
    claimCheckoutAttempt(args) {
      return scalar(`SELECT qmaps_private.billing_claim_checkout(
        $1::uuid,$2::uuid,$3::text,$4::text,$5::text,$6::text,$7::jsonb,$8::text,
        $9::uuid,$10::text,$11::text) AS value`, [
        args.p_business_id, args.p_user_id, args.p_plan, args.p_price_id,
        args.p_return_origin, args.p_customer_id,
        args.p_expected_subscription == null ? null : JSON.stringify(args.p_expected_subscription),
        args.p_configuration_fingerprint, args.p_previous_attempt_id,
        args.p_previous_session_id, args.p_retirement,
      ]);
    },
    attachCheckoutSession(args) {
      return scalar("SELECT qmaps_private.billing_attach_checkout($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text) AS value", [
        args.p_business_id, args.p_user_id, args.p_attempt_id, args.p_session_id, args.p_configuration_fingerprint,
      ]);
    },
    findStripeReceipt(eventId) {
      return scalar("SELECT qmaps_private.billing_stripe_receipt_exists($1::text) AS value", [eventId]);
    },
    applyStripeEvent(args, { productionSandbox }) {
      if (typeof productionSandbox !== "boolean") throw new TypeError("An explicit billing mode is required");
      return scalar("SELECT qmaps_private.billing_apply_stripe_event($1::text,$2::text,$3::uuid,$4::uuid,$5::jsonb,$6::jsonb,$7::boolean) AS value", [
        args.p_event_id, args.p_event_type, args.p_business_id, args.p_user_id,
        JSON.stringify(args.p_metadata),
        args.p_subscription == null ? null : JSON.stringify(args.p_subscription),
        productionSandbox,
      ]);
    },
  };
}
