import assert from "node:assert/strict";
import { test } from "node:test";
import { createPgStripeBillingStore } from "../stripe-billing-pg.mjs";

function fixture(value = null) {
  const calls = [];
  const pool = { query: async (sql, values) => {
    calls.push({ sql, values });
    return { rowCount: 1, rows: [{ value }] };
  } };
  return { calls, pool, store: createPgStripeBillingStore(pool) };
}

test("a first Checkout sends SQL NULL for absent subscription context, never JSON null", async () => {
  const { store, calls } = fixture({ outcome: "ready" });
  const args = {
    p_business_id: "10000000-0000-4000-8000-000000000001",
    p_user_id: "20000000-0000-4000-8000-000000000001",
    p_plan: "pro", p_price_id: "price_synthetic", p_return_origin: "https://fixture.invalid",
    p_customer_id: null, p_expected_subscription: null, p_configuration_fingerprint: "a".repeat(64),
    p_previous_attempt_id: null, p_previous_session_id: null, p_retirement: null,
  };
  await store.claimCheckoutAttempt(args);
  assert.equal(calls[0].values[6], null);
  const previous = { user_id: args.p_user_id, provider: "stripe", provider_customer_id: "cus_synthetic", provider_subscription_id: "sub_synthetic" };
  await store.claimCheckoutAttempt({ ...args, p_expected_subscription: previous });
  assert.deepEqual(JSON.parse(calls[1].values[6]), previous);
  assert.ok(calls.every(call => !call.sql.includes(args.p_price_id) && !call.sql.includes(args.p_user_id)));
});

test("the adapter passes only the verified actor to private reads and rejects absent identity", async () => {
  const { store, calls } = fixture();
  const actor = { userId: "20000000-0000-4000-8000-000000000001", ignored: "not-a-database-role" };
  const business = "10000000-0000-4000-8000-000000000001";
  await store.readBusiness(actor, business);
  await store.readSubscription(actor, business);
  assert.deepEqual(calls.map(call => call.values), [[actor.userId, business], [actor.userId, business]]);
  assert.throws(() => store.readBusiness(null, business), /verified billing actor/);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.sql.includes("qmaps_private.billing_") && !call.sql.includes("SET ROLE")));
});

test("portal eligibility uses the exact owner and the shared Stripe account rule", async () => {
  const userId = "20000000-0000-4000-8000-000000000001";
  const placeId = "10000000-0000-4000-8000-000000000001";
  for (const [record, expected] of [
    [{ user_id: userId, provider: "stripe", provider_customer_id: "cus_synthetic" }, true],
    [{ user_id: userId, provider: null, provider_customer_id: "cus_legacy" }, true],
    [{ user_id: userId, provider: "manual", provider_customer_id: "cus_synthetic" }, false],
    [{ user_id: userId, provider: "stripe", provider_customer_id: null }, false],
    [{ user_id: placeId, provider: "stripe", provider_customer_id: "cus_synthetic" }, false],
  ]) {
    const calls = [];
    const store = createPgStripeBillingStore({ query: async (sql, values) => {
      calls.push({ sql, values });
      return { rowCount: 1, rows: [{ value: calls.length === 1 ? true : record }] };
    } });
    assert.equal(await store.canOpenStripePortal({ userId }, placeId), expected);
    assert.equal(calls.length, 2);
    assert.match(calls[0].sql, /has_function_privilege/);
    assert.deepEqual(calls[1].values, [userId, placeId]);
  }
  const { store, calls } = fixture(false);
  assert.equal(await store.canOpenStripePortal({ userId }, placeId), false);
  assert.equal(calls.length, 1, "No private read without an available gateway function");
});

test("receipt-only events preserve SQL NULL and the explicit Sandbox lane", async () => {
  const { store, calls } = fixture(false);
  const args = { p_event_id: "evt_synthetic", p_event_type: "invoice.paid",
    p_business_id: "10000000-0000-4000-8000-000000000001",
    p_user_id: "20000000-0000-4000-8000-000000000001",
    p_metadata: { plan: "pro", raw_type: "invoice.paid" }, p_subscription: null };
  assert.equal(await store.applyStripeEvent(args, { productionSandbox: true }), false);
  assert.equal(calls[0].values[5], null);
  assert.equal(calls[0].values[6], true);
  assert.deepEqual(JSON.parse(calls[0].values[4]), args.p_metadata);
  assert.throws(() => store.applyStripeEvent(args, {}), /explicit billing mode/);
  assert.equal(calls.length, 1);
});

test("database errors and malformed scalar results cannot become successful receipts", async () => {
  const { store, pool } = fixture();
  pool.query = async () => { throw new Error("synthetic database failure"); };
  await assert.rejects(store.findStripeReceipt("evt_synthetic"), /synthetic database failure/);
  pool.query = async () => ({ rowCount: 0, rows: [] });
  await assert.rejects(store.findStripeReceipt("evt_synthetic"), /Unexpected billing database result/);
});
