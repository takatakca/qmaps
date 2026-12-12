import { webcrypto } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createStripeBillingHandlers } from "../../supabase/functions/_shared/stripe-billing-core.mjs";

const userId = "20000000-0000-4000-8000-000000000001";
const businessId = "10000000-0000-4000-8000-000000000001";
const attemptId = "30000000-0000-4000-8000-000000000001";
const origin = "https://billing-fixture.test.invalid";
const clock = 1_800_000_000_000;

function fixture(overrides: Record<string, string> = {}) {
  const env = { STRIPE_SECRET_KEY: "rk_test_local_fixture", STRIPE_WEBHOOK_SECRET: "local-signature-fixture",
    STRIPE_PRO_PRICE_ID: "price_pro_fixture", QMAPS_ALLOWED_RETURN_ORIGINS: origin,
    QMAPS_STRIPE_SANDBOX_ONLY: "true", ...overrides };
  const actor = { userId };
  const authenticate = vi.fn(async () => actor);
  const expires = clock / 1000 + 23 * 3600;
  const store = {
    readBusiness: vi.fn(async () => ({ id: businessId, owner_user_id: userId, is_active: false })),
    readSubscription: vi.fn(async () => null),
    assertCheckoutReady: vi.fn(),
    claimCheckoutAttempt: vi.fn(async (_input: Record<string, unknown>): Promise<Record<string, unknown>> => ({ outcome: "ready", attempt_id: attemptId,
      business_id: businessId, user_id: userId, plan: "pro", price_id: "price_pro_fixture",
      return_origin: origin, customer_id: null, expires_at: expires, retry_before: expires - 35 * 60,
      session_id: null, contract_version: 1 })),
    attachCheckoutSession: vi.fn(async () => true),
    findStripeReceipt: vi.fn(async () => false),
    applyStripeEvent: vi.fn(async () => true),
  };
  const session: Record<string, unknown> = {};
  const provider = {
    prices: { retrieve: vi.fn(async (id: string) => ({ id, active: true, type: "recurring", livemode: false,
      recurring: { usage_type: "licensed" } })) },
    checkout: { sessions: {
      create: vi.fn(async (params: Record<string, unknown>) => {
        Object.assign(session, params, { id: "cs_local_fixture", status: "open", livemode: false,
          url: "https://checkout.test.invalid/local", line_items: { has_more: false,
            data: [{ quantity: 1, price: { id: "price_pro_fixture", livemode: false } }] } });
        return session;
      }),
      retrieve: vi.fn(async (_id: string) => session),
    } },
    billingPortal: { sessions: { create: vi.fn(async () => ({ url: "https://billing.test.invalid/local" })) } },
    subscriptions: { retrieve: vi.fn() },
    webhooks: { constructEventAsync: vi.fn() },
  };
  const createStripe = vi.fn(() => provider);
  const handlersFor = (returnJourney = "classic") => createStripeBillingHandlers({ getEnv: (key: keyof typeof env) => env[key],
    createStripe, authenticate, store, now: () => clock, crypto: webcrypto,
    returnJourney, logger: { error: vi.fn(), warn: vi.fn() } });
  const handlers = handlersFor();
  const request = (extra: Record<string, unknown> = {}) => new Request(origin + "/checkout", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ business_id: businessId, plan: "pro", ...extra }),
  });
  return { handlers, handlersFor, actor, authenticate, store, provider, createStripe, request };
}

describe("explicit independent billing returns", () => {
  const accountReturn = origin + "/compte?onglet=commerces&fiche=" + businessId + "&mode=gestion";

  it("keeps Classic returns and scopes the Node return contract in the persistent reservation fingerprint", async () => {
    const classic = fixture();
    const classicReply = await classic.handlers.checkout(classic.request());
    expect(classicReply.status).toBe(200);
    expect(await classicReply.json()).not.toHaveProperty("billingJourney");
    expect(classic.provider.checkout.sessions.create).toHaveBeenCalledWith(expect.objectContaining({
      success_url: origin + "/merchant/billing?checkout=success",
      cancel_url: origin + "/merchant/billing/plans?checkout=cancel",
    }), expect.anything());
    const node = fixture();
    const nodeReply = await node.handlersFor("qmaps-account-v1").checkout(node.request({ return_url: "https://untrusted.invalid/" }));
    expect(nodeReply.status).toBe(200);
    expect(await nodeReply.json()).toMatchObject({ billingJourney: "qmaps-account-v1" });
    expect(node.provider.checkout.sessions.create).toHaveBeenCalledWith(expect.objectContaining({
      success_url: accountReturn + "&facturation=success",
      cancel_url: accountReturn + "&facturation=cancel",
    }), expect.anything());
    expect(node.store.claimCheckoutAttempt.mock.calls[0][0].p_configuration_fingerprint)
      .not.toBe(classic.store.claimCheckoutAttempt.mock.calls[0][0].p_configuration_fingerprint);
  });

  it("returns the Node portal to the same independently owned listing", async () => {
    const f = fixture();
    f.store.readSubscription.mockResolvedValueOnce({ user_id: userId, provider: "stripe", provider_customer_id: "cus_fixture" });
    const response = await f.handlersFor("qmaps-account-v1").portal(f.request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ billingJourney: "qmaps-account-v1" });
    expect(f.provider.billingPortal.sessions.create).toHaveBeenCalledExactlyOnceWith({
      customer: "cus_fixture", return_url: accountReturn + "&facturation=portal",
    });
  });

  it("allows the same Node Checkout to be resumed after an in-flight provider conflict", async () => {
    const f = fixture();
    const { checkout } = f.handlersFor("qmaps-account-v1");
    const create = f.provider.checkout.sessions.create;
    const createSession = create.getMockImplementation()!;
    let markInFlight = () => {};
    let finishCreation = () => {};
    const inFlight = new Promise<void>(resolve => { markInFlight = resolve; });
    const waitForRelease = new Promise<void>(resolve => { finishCreation = resolve; });
    create.mockImplementationOnce(async params => {
      markInFlight();
      await waitForRelease;
      return createSession(params);
    }).mockRejectedValueOnce(Object.assign(new Error("Private provider detail"), {
      statusCode: 409, code: "idempotency_key_in_use",
    }));

    const first = checkout(f.request());
    await inFlight;
    const concurrent = await checkout(f.request());
    finishCreation();
    const confirmed = await first;

    expect(concurrent.status).toBe(409);
    expect(await concurrent.json()).toMatchObject({ error: "checkout_in_progress" });
    expect(confirmed.status).toBe(200);
    const receipt = await confirmed.json();
    expect(receipt).toMatchObject({ id: "cs_local_fixture", billingJourney: "qmaps-account-v1" });
    expect(create).toHaveBeenCalledTimes(2);
    expect(create).toHaveBeenNthCalledWith(1, expect.anything(), {
      idempotencyKey: `qmaps-checkout-v1:${attemptId}`,
    });
    expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);

    const reservation = await f.store.claimCheckoutAttempt.mock.results[0].value;
    f.store.claimCheckoutAttempt.mockResolvedValueOnce({ ...reservation, session_id: receipt.id });
    const resumed = await checkout(f.request());
    expect(resumed.status).toBe(200);
    expect(await resumed.json()).toEqual(receipt);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("does not classify a different provider conflict as an in-flight Checkout", async () => {
    const f = fixture();
    f.provider.checkout.sessions.create.mockRejectedValueOnce(Object.assign(new Error("Private provider detail"), {
      statusCode: 409, code: "unrelated_conflict",
    }));
    const response = await f.handlersFor("qmaps-account-v1").checkout(f.request());
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "internal_error" });
    expect(f.store.attachCheckoutSession).not.toHaveBeenCalled();
  });

  it("does not replay an unknown Classic attempt with different Node return parameters", async () => {
    const f = fixture();
    f.store.claimCheckoutAttempt.mockResolvedValueOnce({ outcome: "configuration_changed" });
    const response = await f.handlersFor("qmaps-account-v1").checkout(f.request());
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "checkout_pending" });
    expect(f.provider.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("keeps the confirmed owner boundary for Node without mapping a Classic identity", async () => {
    const f = fixture();
    f.store.readBusiness.mockResolvedValueOnce({ id: businessId, owner_user_id: "another-account", is_active: false });
    expect((await f.handlersFor("qmaps-account-v1").checkout(f.request())).status).toBe(403);
    expect(f.createStripe).not.toHaveBeenCalled();
    expect(f.store.claimCheckoutAttempt).not.toHaveBeenCalled();
  });

  it("keeps the return-origin allowlist for the Node destination", async () => {
    const f = fixture();
    const request = f.request(); request.headers.set("origin", "https://untrusted.invalid");
    expect((await f.handlersFor("qmaps-account-v1").checkout(request)).status).toBe(400);
    expect(f.createStripe).not.toHaveBeenCalled();
    expect(f.store.claimCheckoutAttempt).not.toHaveBeenCalled();
  });

  it.each(["open", "expired"])("never hands off a known Classic %s session from the independent journey", async status => {
    const f = fixture();
    expect((await f.handlers.checkout(f.request())).status).toBe(200);
    const old = await f.store.claimCheckoutAttempt.mock.results[0].value;
    const session = await f.provider.checkout.sessions.retrieve("cs_local_fixture");
    session.status = status;
    f.store.claimCheckoutAttempt.mockResolvedValueOnce({ ...old, outcome: "foreign_known", session_id: "cs_local_fixture" });
    const freshId = "30000000-0000-4000-8000-000000000002";
    f.store.claimCheckoutAttempt.mockResolvedValueOnce({ ...old, attempt_id: freshId });
    f.provider.checkout.sessions.create.mockClear();
    const response = await f.handlersFor("qmaps-account-v1").checkout(f.request());
    if (status === "open") {
      expect(response.status).toBe(409);
      expect(f.provider.checkout.sessions.create).not.toHaveBeenCalled();
      expect(f.store.claimCheckoutAttempt).toHaveBeenCalledTimes(2);
    } else {
      expect(response.status).toBe(200);
      expect(f.store.claimCheckoutAttempt).toHaveBeenLastCalledWith(expect.objectContaining({
        p_previous_attempt_id: attemptId, p_previous_session_id: "cs_local_fixture", p_retirement: "expired",
      }));
      expect(f.provider.checkout.sessions.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        success_url: accountReturn + "&facturation=success",
        cancel_url: accountReturn + "&facturation=cancel",
      }), { idempotencyKey: "qmaps-checkout-v1:" + freshId });
    }
  });

  it("cannot retire an expired session whose recorded return contract is unrecognized", async () => {
    const f = fixture();
    expect((await f.handlers.checkout(f.request())).status).toBe(200);
    const old = await f.store.claimCheckoutAttempt.mock.results[0].value;
    const session = await f.provider.checkout.sessions.retrieve("cs_local_fixture");
    session.status = "expired"; session.success_url = "https://untrusted.invalid/";
    f.store.claimCheckoutAttempt.mockResolvedValueOnce({ ...old, outcome: "foreign_known", session_id: "cs_local_fixture" });
    f.provider.checkout.sessions.create.mockClear();
    expect((await f.handlersFor("qmaps-account-v1").checkout(f.request())).status).toBe(409);
    expect(f.provider.checkout.sessions.create).not.toHaveBeenCalled();
    expect(f.store.claimCheckoutAttempt).toHaveBeenCalledTimes(2);
  });
});

describe("shared Stripe core with an independent identity callback", () => {
  it("uses the confirmed actor, never a user identity supplied in the request body", async () => {
    const f = fixture();
    const req = f.request({ user_id: "forged-request-identity" });
    const response = await f.handlers.checkout(req);
    expect(response.status).toBe(200);
    expect(f.authenticate).toHaveBeenCalledExactlyOnceWith(req);
    expect(f.store.readBusiness).toHaveBeenCalledExactlyOnceWith(f.actor, businessId);
    expect(f.store.readSubscription).toHaveBeenCalledExactlyOnceWith(f.actor, businessId);
    expect(f.store.claimCheckoutAttempt).toHaveBeenCalledWith(expect.objectContaining({
      p_user_id: userId, p_business_id: businessId, p_expected_subscription: null,
    }));
    expect(f.provider.checkout.sessions.create).toHaveBeenCalledWith(expect.objectContaining({
      metadata: expect.objectContaining({ user_id: userId, business_id: businessId }),
      subscription_data: { metadata: expect.objectContaining({ user_id: userId }) },
    }), { idempotencyKey: `qmaps-checkout-v1:${attemptId}` });
    expect(f.createStripe).toHaveBeenCalledWith("rk_test_local_fixture", { apiVersion: "2024-06-20", maxNetworkRetries: 0 });
  });

  it.each(["checkout", "portal", "webhook"] as const)("keeps %s unavailable before any identity/store/provider access without configuration", async operation => {
    const f = fixture({ STRIPE_SECRET_KEY: "" });
    const response = await f.handlers[operation](f.request());
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "provider_not_configured" });
    expect(f.authenticate).not.toHaveBeenCalled();
    expect(f.createStripe).not.toHaveBeenCalled();
    for (const method of Object.values(f.store)) expect(method).not.toHaveBeenCalled();
  });

  it.each([
    [401, "unauthorized"], [409, "session_changed"], [503, "auth_unavailable"],
  ])("preserves QMAPS authentication refusal %s without provider work", async (status, code) => {
    const f = fixture();
    f.authenticate.mockRejectedValueOnce(Object.assign(new Error("private adapter detail"), { status }));
    const response = await f.handlers.checkout(f.request());
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: code });
    expect(f.store.readBusiness).not.toHaveBeenCalled();
    expect(f.createStripe).not.toHaveBeenCalled();
  });

  it("does not infer an identity when the callback returns an empty result", async () => {
    const f = fixture();
    f.authenticate.mockResolvedValueOnce(null);
    const response = await f.handlers.portal(f.request());
    expect(response.status).toBe(401);
    expect(f.store.readBusiness).not.toHaveBeenCalled();
    expect(f.createStripe).not.toHaveBeenCalled();
  });

  it("cannot create Checkout when the persistent reservation fails", async () => {
    const f = fixture();
    f.store.claimCheckoutAttempt.mockRejectedValueOnce(new Error("synthetic database outage"));
    expect((await f.handlers.checkout(f.request())).status).toBe(500);
    expect(f.provider.checkout.sessions.create).not.toHaveBeenCalled();
  });
});

describe("shared webhook boundary", () => {
  function deliver(f: ReturnType<typeof fixture>, object: Record<string, unknown>, type = "customer.subscription.deleted") {
    f.provider.webhooks.constructEventAsync.mockResolvedValueOnce({ id: "evt_local_fixture", livemode: false, type, data: { object } });
    return f.handlers.webhook(new Request(origin + "/webhook", {
      method: "POST", headers: { "stripe-signature": "synthetic-signature" }, body: "{ \"exact\": true }",
    }));
  }
  const subscription = { id: "sub_local_fixture", customer: "cus_local_fixture", status: "canceled",
    metadata: { user_id: userId, business_id: businessId, plan: "pro", private_detail: "must-not-be-persisted" } };

  it("passes exact bytes to verification before receipt access and never invokes account authentication", async () => {
    const f = fixture();
    const response = await deliver(f, subscription);
    expect(response.status).toBe(200);
    expect(f.provider.webhooks.constructEventAsync).toHaveBeenCalledExactlyOnceWith(
      "{ \"exact\": true }", "synthetic-signature", "local-signature-fixture");
    expect(f.authenticate).not.toHaveBeenCalled();
    expect(f.provider.webhooks.constructEventAsync.mock.invocationCallOrder[0])
      .toBeLessThan(f.store.findStripeReceipt.mock.invocationCallOrder[0]);
    expect(f.store.applyStripeEvent).toHaveBeenCalledWith(expect.objectContaining({
      p_metadata: { plan: "pro", raw_type: "customer.subscription.deleted" },
      p_subscription: expect.objectContaining({ status: "canceled", raw_stripe_status: "canceled" }),
    }), { productionSandbox: false });
  });

  it("rejects failed signature verification before any persistent read or write", async () => {
    const f = fixture();
    f.provider.webhooks.constructEventAsync.mockRejectedValueOnce(new Error("synthetic signature rejection"));
    const response = await deliver(f, subscription);
    expect(response.status).toBe(400);
    expect(f.authenticate).not.toHaveBeenCalled();
    for (const method of Object.values(f.store)) expect(method).not.toHaveBeenCalled();
    expect(f.provider.subscriptions.retrieve).not.toHaveBeenCalled();
  });

  it("does not acknowledge a database failure or a non-boolean persistence result", async () => {
    const f = fixture();
    f.store.applyStripeEvent.mockRejectedValueOnce(new Error("synthetic SQL failure"));
    expect((await deliver(f, subscription)).status).toBe(500);
    f.store.applyStripeEvent.mockResolvedValueOnce(undefined);
    expect((await deliver(f, subscription)).status).toBe(500);
  });

  it("acknowledges a SQL-detected duplicate without changing the receipt contract", async () => {
    const f = fixture();
    f.store.applyStripeEvent.mockResolvedValueOnce(false);
    const response = await deliver(f, subscription);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true, duplicate: true });
  });
});
