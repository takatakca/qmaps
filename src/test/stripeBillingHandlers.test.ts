import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { resolveCheckoutReturnOrigin } from "../../supabase/functions/_shared/checkout-return-origin";

type Handler = (request: Request) => Promise<Response>;
type StripeRoute =
  | "create-merchant-checkout-session"
  | "create-merchant-billing-portal-session"
  | "stripe-webhook";

const businessId = "10000000-0000-4000-8000-000000000001";
const userId = "20000000-0000-4000-8000-000000000001";

function loadHandler(route: StripeRoute, supabase: object, stripe: object, overrides: Record<string, string> = {}) {
  const source = readFileSync(join(process.cwd(), "supabase/functions", route, "index.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const env = {
    STRIPE_SECRET_KEY: "local-test-key",
    STRIPE_WEBHOOK_SECRET: "local-test-signature-secret",
    STRIPE_PRO_PRICE_ID: "price_test_pro",
    SUPABASE_URL: "https://test.invalid",
    SUPABASE_ANON_KEY: "local-test-anon",
    SUPABASE_SERVICE_ROLE_KEY: "local-test-service-role",
    ...overrides,
  };
  let handler: Handler | undefined;
  runInNewContext(outputText, {
    exports: {},
    Deno: {
      env: { get: (key: keyof typeof env) => env[key] },
      serve: (run: Handler) => { handler = run; },
    },
    Response,
    console: { error: vi.fn(), warn: vi.fn() },
    require: (specifier: string) => {
      if (specifier.startsWith("https://esm.sh/@supabase/supabase-js@")) {
        return { createClient: () => supabase };
      }
      if (specifier.startsWith("https://esm.sh/stripe@")) {
        return class { constructor() { return stripe; } };
      }
      if (specifier === "../_shared/checkout-return-origin.ts") return { resolveCheckoutReturnOrigin };
      throw new Error("Unexpected dependency " + specifier);
    },
  }, { filename: route + "/index.ts" });
  if (!handler) throw new Error("Edge function did not register its handler");
  return handler;
}

describe("merchant Stripe sessions", () => {
  it.each([
    ["create-merchant-checkout-session", "checkout"],
    ["create-merchant-billing-portal-session", "portal"],
  ] as const)("authenticates with the pinned Supabase client in %s", async (route, sessionKind) => {
    const getUser = vi.fn().mockResolvedValue({ data: { user: { id: userId } }, error: null });
    const checkout = vi.fn().mockResolvedValue({ url: "https://checkout.stripe.test/session" });
    const portal = vi.fn().mockResolvedValue({ url: "https://billing.stripe.test/session" });
    const supabase = {
      auth: { getUser },
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: table === "businesses"
                ? { id: businessId, owner_user_id: userId, name: "Test" }
                : sessionKind === "portal" ? { user_id: userId, provider_customer_id: "cus_test" } : null,
              error: null,
            }),
          }),
        }),
      }),
    };
    const handler = loadHandler(route, supabase, {
      checkout: { sessions: { create: checkout } },
      billingPortal: { sessions: { create: portal } },
    });

    const response = await handler(new Request("https://qmaps.ca/" + route, {
      method: "POST",
      headers: {
        Authorization: "Bearer local-session-token",
        "Content-Type": "application/json",
        origin: "https://qmaps.ca",
      },
      body: JSON.stringify({ business_id: businessId, plan: "pro" }),
    }));

    expect(getUser).toHaveBeenCalledWith("local-session-token");
    expect(response.status).toBe(200);
    expect(sessionKind === "checkout" ? checkout : portal).toHaveBeenCalledOnce();
    expect(sessionKind === "checkout" ? portal : checkout).not.toHaveBeenCalled();
  });
});

describe.each([
  "create-merchant-checkout-session",
  "create-merchant-billing-portal-session",
] as const)("%s Auth service checks", route => {
  it.each([
    { label: "Auth network failure", authError: { status: 0 }, status: 503, code: "auth_unavailable" },
    { label: "Auth server failure", authError: { status: 503 }, status: 503, code: "auth_unavailable" },
    { label: "Auth rate limit", authError: { status: 429 }, status: 503, code: "auth_unavailable" },
    { label: "expired access token", authError: { status: 401 }, status: 401, code: "unauthorized" },
  ])("handles $label without confirming identity or creating a session", async fixture => {
    const getUser = vi.fn().mockResolvedValue({ data: { user: null }, error: fixture.authError });
    const from = vi.fn();
    const create = vi.fn();
    const handler = loadHandler(route, { auth: { getUser }, from }, {
      checkout: { sessions: { create } },
      billingPortal: { sessions: { create } },
    });

    const response = await handler(new Request("https://local-qmaps.test.invalid/" + route, {
      method: "POST",
      headers: { Authorization: "Bearer local-session-token", "Content-Type": "application/json" },
      body: JSON.stringify({ business_id: businessId, plan: "pro" }),
    }));

    expect(response.status).toBe(fixture.status);
    expect(await response.json()).toMatchObject({ error: fixture.code });
    expect(getUser).toHaveBeenCalledExactlyOnceWith("local-session-token");
    expect(from).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});

describe.each([
  "create-merchant-checkout-session",
  "create-merchant-billing-portal-session",
] as const)("%s ownership checks", route => {
  it.each([
    { label: "ownership read unavailable", data: null, error: { code: "57P01", message: "Temporary database failure" }, status: 500, code: "internal_error" },
    { label: "business absent", data: null, error: null, status: 403, code: "forbidden" },
    { label: "different owner", data: { id: businessId, owner_user_id: "other-local-owner" }, error: null, status: 403, code: "forbidden" },
  ])("returns the appropriate failure for $label without creating a session", async fixture => {
    const getUser = vi.fn().mockResolvedValue({ data: { user: { id: userId } }, error: null });
    const readOwner = vi.fn().mockResolvedValue({ data: fixture.data, error: fixture.error });
    const filter = vi.fn(() => ({ maybeSingle: readOwner }));
    const from = vi.fn(() => ({ select: () => ({ eq: filter }) }));
    const create = vi.fn();
    const handler = loadHandler(route, { auth: { getUser }, from }, {
      checkout: { sessions: { create } },
      billingPortal: { sessions: { create } },
    });

    const response = await handler(new Request("https://local-qmaps.test.invalid/" + route, {
      method: "POST",
      headers: { Authorization: "Bearer local-session-token", "Content-Type": "application/json" },
      body: JSON.stringify({ business_id: businessId, plan: "pro" }),
    }));

    expect(response.status).toBe(fixture.status);
    expect(await response.json()).toEqual({ error: fixture.code });
    expect(getUser).toHaveBeenCalledExactlyOnceWith("local-session-token");
    expect(from).toHaveBeenCalledExactlyOnceWith("businesses");
    expect(filter).toHaveBeenCalledExactlyOnceWith("id", businessId);
    expect(readOwner).toHaveBeenCalledOnce();
    expect(create).not.toHaveBeenCalled();
  });
});

describe.each([
  "create-merchant-checkout-session",
  "create-merchant-billing-portal-session",
] as const)("%s browser return origin", route => {
  const origin = "https://local-qmaps-preproduction.test.invalid";
  async function run(configured: boolean) {
    const from = vi.fn((table: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({
      data: table === "businesses" ? { id: businessId, owner_user_id: userId } : {
        user_id: userId, provider: "stripe", provider_subscription_id: "sub_local_origin_fixture", provider_customer_id: "cus_local_origin_fixture",
      },
      error: null,
    }) }) }) }));
    const merchant = {
      auth: { getUser: async () => ({ data: { user: { id: userId } }, error: null }) },
      from,
    };
    const retrieve = vi.fn().mockResolvedValue({
      id: "sub_local_origin_fixture", customer: "cus_local_origin_fixture", status: "canceled",
    });
    const create = vi.fn().mockResolvedValue({ id: "cs_local_origin_fixture", url: "https://stripe.test.invalid/fixture" });
    const handler = loadHandler(route, merchant, {
      checkout: { sessions: { create } },
      billingPortal: { sessions: { create } },
      subscriptions: { retrieve },
    }, configured ? { QMAPS_ALLOWED_RETURN_ORIGINS: origin } : {});
    const reply = await handler(new Request(origin + "/" + route, {
      method: "POST",
      headers: { Authorization: "Bearer local-origin-session", "Content-Type": "application/json", origin },
      body: JSON.stringify({ business_id: businessId, plan: "pro" }),
    }));
    return { reply, from, retrieve, create };
  }

  it("rejects an unconfigured staging origin rather than using the production site", async () => {
    const { reply, from, retrieve, create } = await run(false);

    expect(reply.status).toBe(400);
    expect(await reply.json()).toMatchObject({ error: "return_origin_not_allowed" });
    expect(from).toHaveBeenCalledExactlyOnceWith("businesses");
    expect(retrieve).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("keeps all return URLs on the explicitly configured staging origin", async () => {
    const { reply, create } = await run(true);

    expect(reply.status).toBe(200);
    const destinations = route === "create-merchant-checkout-session" ? {
      success_url: origin + "/merchant/billing?checkout=success",
      cancel_url: origin + "/merchant/billing/plans?checkout=cancel",
    } : { return_url: origin + "/merchant/billing" };
    expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(destinations));
  });
});

const recordedStripeSubscription = {
  user_id: userId, provider: "stripe", provider_subscription_id: "sub_existing", provider_customer_id: "cus_existing",
};

describe.each([
  "create-merchant-checkout-session",
  "create-merchant-billing-portal-session",
] as const)("%s after an authorized ownership transfer", route => {
  it("requires billing review when the merchant on the subscription differs from the current owner", async () => {
    const currentBusiness = { id: businessId, owner_user_id: userId };
    const retainedSubscription = { ...recordedStripeSubscription, user_id: "previous-local-owner" };
    const supabase = {
      auth: { getUser: async () => ({ data: { user: { id: userId } }, error: null }) },
      from: (table: string) => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({
          data: table === "businesses" ? currentBusiness : retainedSubscription,
          error: null,
        }) }) }),
      }),
    };
    const retrieve = vi.fn().mockResolvedValue({ id: "sub_existing", customer: "cus_existing", status: "canceled" });
    const create = vi.fn().mockResolvedValue({ id: "local-session-fixture", url: "https://billing.test.invalid/fixture" });
    const handler = loadHandler(route, supabase, {
      subscriptions: { retrieve }, checkout: { sessions: { create } }, billingPortal: { sessions: { create } },
    });

    const response = await handler(new Request("https://qmaps.ca/" + route, {
      method: "POST", headers: { Authorization: "Bearer local", "Content-Type": "application/json" },
      body: JSON.stringify({ business_id: businessId, plan: "pro" }),
    }));

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "billing_owner_mismatch",
      message: "La facturation de cette fiche doit être vérifiée. Contactez l’assistance QMAPS.",
    });
    expect(retrieve).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});

function checkoutFixture(row: object | null = recordedStripeSubscription, status = "active") {
  const checkout = vi.fn().mockResolvedValue({ url: "https://checkout.stripe.test/session", id: "cs_test" });
  const retrieve = vi.fn().mockResolvedValue({
    id: "sub_existing", status, customer: "cus_existing", cancel_at_period_end: true,
  });
  const supabase = {
    auth: { getUser: async () => ({ data: { user: { id: userId } }, error: null }) },
    from: (table: string) => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({
        data: table === "businesses" ? { id: businessId, owner_user_id: userId } : row, error: null,
      }) }) }),
    }),
  };
  const handler = loadHandler("create-merchant-checkout-session", supabase, {
    subscriptions: { retrieve }, checkout: { sessions: { create: checkout } },
  });
  const purchase = () => handler(new Request("https://qmaps.ca/checkout", {
    method: "POST", headers: { Authorization: "Bearer local", "Content-Type": "application/json" },
    body: JSON.stringify({ business_id: businessId, plan: "pro" }),
  }));
  return { purchase, retrieve, checkout };
}

describe("Stripe Checkout with a previous subscription", () => {
  it.each(["active", "trialing", "past_due", "incomplete", "unpaid", "paused", "unknown"])(
    "does not start a second Checkout when Stripe reports %s",
    async status => {
      const { purchase, retrieve, checkout } = checkoutFixture(recordedStripeSubscription, status);
      const response = await purchase();
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ error: "subscription_exists" });
      expect(retrieve).toHaveBeenCalledExactlyOnceWith("sub_existing");
      expect(checkout).not.toHaveBeenCalled();
    },
  );

  it.each(["canceled", "incomplete_expired"])("allows a fresh Checkout after %s", async status => {
    const { purchase, retrieve, checkout } = checkoutFixture(recordedStripeSubscription, status);
    expect((await purchase()).status).toBe(200);
    expect(retrieve).toHaveBeenCalledExactlyOnceWith("sub_existing");
    expect(checkout).toHaveBeenCalledWith(expect.objectContaining({ customer: "cus_existing" }));
  });

  it("does not start Checkout when a recorded Stripe subscription cannot be verified", async () => {
    const { purchase, retrieve, checkout } = checkoutFixture();
    retrieve.mockRejectedValue(new Error("Provider unavailable"));
    expect((await purchase()).status).toBe(500);
    expect(checkout).not.toHaveBeenCalled();
  });

  it.each(["stripe", null])("does not treat a %s record with only a Stripe customer ID as a first purchase", async provider => {
    const { purchase, retrieve, checkout } = checkoutFixture({
      ...recordedStripeSubscription, provider, provider_subscription_id: null,
    });
    const response = await purchase();
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "subscription_unverified" });
    expect(retrieve).not.toHaveBeenCalled();
    expect(checkout).not.toHaveBeenCalled();
  });

  it("does not redirect to an unavailable portal when the recorded customer ID is missing", async () => {
    const { purchase, retrieve, checkout } = checkoutFixture({ ...recordedStripeSubscription, provider_customer_id: null });
    const response = await purchase();
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "subscription_unverified" });
    expect(retrieve).toHaveBeenCalledExactlyOnceWith("sub_existing");
    expect(checkout).not.toHaveBeenCalled();
  });

  it("does not reuse a customer reference from another billing provider", async () => {
    const { purchase, retrieve, checkout } = checkoutFixture({
      provider: "manual", provider_subscription_id: "manual-subscription", provider_customer_id: "manual-customer",
    });
    expect((await purchase()).status).toBe(200);
    expect(retrieve).not.toHaveBeenCalled();
    expect(checkout).toHaveBeenCalledWith(expect.objectContaining({ customer: undefined }));
  });

  it("allows a first purchase with no subscription record", async () => {
    const { purchase, retrieve, checkout } = checkoutFixture(null);
    expect((await purchase()).status).toBe(200);
    expect(retrieve).not.toHaveBeenCalled();
    expect(checkout).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ customer: undefined }));
  });

  it("does not start Checkout with mismatched Stripe customer data", async () => {
    const { purchase, retrieve, checkout } = checkoutFixture();
    retrieve.mockResolvedValue({ id: "sub_existing", status: "canceled", customer: "cus_other" });
    expect((await purchase()).status).toBe(500);
    expect(checkout).not.toHaveBeenCalled();
  });
});

const subscription = (status = "active") => ({
  id: "sub_mock",
  customer: "cus_mock",
  status,
  metadata: { business_id: businessId, user_id: userId, plan: "pro" },
});

const checkoutSession = {
  subscription: "sub_mock", client_reference_id: businessId, metadata: { user_id: userId, plan: "pro" },
};

function webhookFixture(
  failure?: "lookup" | "transaction" | "retrieve",
  existing = false,
  overrides: Record<string, string> = {},
) {
  const error = { code: "XX000", message: "Mock storage failure" };
  const lookup = vi.fn().mockResolvedValue({
    data: existing ? { id: "existing-billing-event" } : null,
    error: failure === "lookup" ? error : null,
  });
  const rpc = vi.fn().mockResolvedValue({ data: failure === "transaction" ? null : true, error: failure === "transaction" ? error : null });
  const auditSelect = { eq: () => ({ eq: () => ({ limit: () => ({ maybeSingle: lookup }) }) }) };
  const supabase = {
    from: () => ({ select: () => auditSelect }),
    rpc,
  };
  const retrieve = vi.fn().mockResolvedValue(subscription());
  if (failure === "retrieve") retrieve.mockRejectedValue(new Error("Mock provider read failure"));
  const constructEventAsync = vi.fn();
  const stripe = { webhooks: { constructEventAsync }, subscriptions: { retrieve } };
  const handler = loadHandler("stripe-webhook", supabase, stripe, overrides);
  const request = () => new Request("https://qmaps.ca/stripe-webhook", {
    method: "POST",
    headers: { "stripe-signature": "local-test-signature" },
    body: "{}",
  });
  const deliver = (type = "customer.subscription.updated", object: object = subscription(), id = "evt_mock", livemode?: boolean) => {
    constructEventAsync.mockResolvedValueOnce({ id, type, livemode, data: { object } });
    return handler(request());
  };
  return { deliver, lookup, retrieve, rpc };
}

describe("Stripe webhook acknowledgement", () => {
  it.each(["lookup", "transaction"] as const)(
    "returns a retryable response after a %s failure",
    async (failure) => {
      const { deliver, retrieve, rpc } = webhookFixture(failure);
      const response = await deliver();

      expect(response.status).toBe(500);
      if (failure === "lookup") {
        expect(retrieve).not.toHaveBeenCalled();
        expect(rpc).not.toHaveBeenCalled();
      } else {
        expect(rpc).toHaveBeenCalledOnce();
      }
    },
  );

  it("persists subscription and receipt through one transaction", async () => {
    const { deliver, rpc } = webhookFixture();
    const response = await deliver();

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("qmaps_apply_stripe_billing_event", expect.objectContaining({
      p_business_id: businessId,
      p_user_id: userId,
      p_event_id: "evt_mock",
      p_subscription: expect.objectContaining({ provider_subscription_id: "sub_mock", status: "active" }),
    }));
  });

  it("acknowledges an already recorded event without writing it again", async () => {
    const { deliver, retrieve, rpc } = webhookFixture(undefined, true);
    const response = await deliver();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true, duplicate: true });
    expect(retrieve).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("acknowledges a duplicate reported by the database after the initial lookup", async () => {
    const { deliver, rpc } = webhookFixture();
    rpc.mockResolvedValueOnce({ data: false, error: null });
    const response = await deliver();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true, duplicate: true });
    expect(rpc).toHaveBeenCalledOnce();
  });

  const itemPeriod = {
    current_period_start: Date.parse("2026-12-01T00:00:00Z") / 1_000,
    current_period_end: Date.parse("2027-01-01T00:00:00Z") / 1_000,
  };

  it("preserves a terminal Basil subscription's billing dates from its sole item without a provider read", async () => {
    const { deliver, retrieve, rpc } = webhookFixture();
    const response = await deliver("customer.subscription.deleted", {
      ...subscription("canceled"),
      items: { data: [itemPeriod], has_more: false },
    });

    expect(response.status).toBe(200);
    expect(retrieve).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledExactlyOnceWith("qmaps_apply_stripe_billing_event", expect.objectContaining({
      p_subscription: expect.objectContaining({
        status: "canceled",
        current_period_start: "2026-12-01T00:00:00.000Z",
        current_period_end: "2027-01-01T00:00:00.000Z",
      }),
    }));
  });

  it("preserves legacy top-level period dates over a different item window", async () => {
    const { deliver, rpc } = webhookFixture();
    const response = await deliver("customer.subscription.deleted", {
      ...subscription("canceled"),
      current_period_start: Date.parse("2026-11-01T00:00:00Z") / 1_000,
      current_period_end: Date.parse("2026-12-01T00:00:00Z") / 1_000,
      items: { data: [itemPeriod], has_more: false },
    });

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("qmaps_apply_stripe_billing_event", expect.objectContaining({
      p_subscription: expect.objectContaining({
        current_period_start: "2026-11-01T00:00:00.000Z", current_period_end: "2026-12-01T00:00:00.000Z",
      }),
    }));
  });

  it.each([
    ["multiple", { data: [itemPeriod, { ...itemPeriod, current_period_end: itemPeriod.current_period_end + 3600 }], has_more: false }],
    ["unconfirmed", { data: [itemPeriod], has_more: true }],
    ["missing", { has_more: false }],
    ["invalid", { data: [{ ...itemPeriod, current_period_end: itemPeriod.current_period_start - 1 }], has_more: false }],
  ])("does not invent a shared billing window with %s subscription items", async (_description, items) => {
    const { deliver, retrieve, rpc } = webhookFixture();
    const response = await deliver("customer.subscription.deleted", { ...subscription("canceled"), items });

    expect(response.status).toBe(200);
    expect(retrieve).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledExactlyOnceWith("qmaps_apply_stripe_billing_event", expect.objectContaining({
      p_subscription: expect.objectContaining({ current_period_start: null, current_period_end: null }),
    }));
  });

  it("keeps a canceled subscription canceled when an older active delivery arrives", async () => {
    const { deliver, retrieve, rpc } = webhookFixture();
    retrieve.mockResolvedValueOnce(subscription("canceled"));

    expect((await deliver("customer.subscription.deleted", subscription("canceled"), "evt_cancel")).status).toBe(200);
    expect((await deliver("customer.subscription.updated", subscription("active"), "evt_older")).status).toBe(200);

    expect(rpc.mock.calls.map(([, { p_subscription }]) => p_subscription.status)).toEqual(["canceled", "canceled"]);
    expect(rpc.mock.calls.map(([, { p_subscription }]) => p_subscription.raw_stripe_status)).toEqual(["canceled", "canceled"]);
    expect(retrieve).toHaveBeenCalledExactlyOnceWith("sub_mock");
    expect(rpc.mock.calls.map(([, { p_event_id }]) => p_event_id)).toEqual(["evt_cancel", "evt_older"]);
  });

  it.each([
    ["customer.subscription.updated", subscription()],
    ["checkout.session.completed", checkoutSession],
  ] as const)("retries %s when Stripe cannot confirm the subscription state", async (type, object) => {
    const { deliver, rpc } = webhookFixture("retrieve");

    expect((await deliver(type, object)).status).toBe(500);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("forwards a reversible Stripe pause separately from an irreversible cancellation", async () => {
    const { deliver, retrieve, rpc } = webhookFixture();
    retrieve.mockResolvedValueOnce(subscription("paused"));

    expect((await deliver()).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("qmaps_apply_stripe_billing_event", expect.objectContaining({
      p_subscription: expect.objectContaining({ status: "canceled", raw_stripe_status: "paused" }),
    }));
  });

  it("forwards the verified Stripe incomplete_expired state distinctly from ordinary incomplete", async () => {
    const { deliver, retrieve, rpc } = webhookFixture();
    retrieve.mockResolvedValueOnce(subscription("incomplete_expired"));

    expect((await deliver()).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("qmaps_apply_stripe_billing_event", expect.objectContaining({
      p_subscription: expect.objectContaining({
        status: "incomplete", raw_stripe_status: "incomplete_expired",
      }),
    }));
  });

  it("does not accept a current subscription attached to another business", async () => {
    const { deliver, retrieve, rpc } = webhookFixture();
    retrieve.mockResolvedValueOnce({
      ...subscription(), metadata: { ...subscription().metadata, business_id: "different-business" },
    });

    expect((await deliver()).status).toBe(500);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("acknowledges an unrelated Checkout with a client reference without recording a QMAPS receipt", async () => {
    const { deliver, retrieve, rpc } = webhookFixture();
    const response = await deliver("checkout.session.completed", {
      client_reference_id: businessId, metadata: {}, subscription: null,
    }, "evt_unrelated_checkout");

    expect(response.status).toBe(200);
    expect(retrieve).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    { missing: "subscription", metadata: { business_id: businessId, user_id: userId, plan: "pro" }, subscription: null },
    { missing: "merchant", metadata: { business_id: businessId, plan: "pro" }, subscription: "sub_mock" },
    { missing: "plan", metadata: { business_id: businessId, user_id: userId }, subscription: "sub_mock" },
  ])("does not record a QMAPS Checkout receipt without its $missing", async ({ metadata, subscription }) => {
    const { deliver, retrieve, rpc } = webhookFixture();
    const response = await deliver("checkout.session.completed", { metadata, subscription }, "evt_incomplete_checkout");

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "handler_error" });
    expect(retrieve).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("loads its Stripe subscription before the Checkout event transaction", async () => {
    const { deliver, retrieve, rpc } = webhookFixture();

    const response = await deliver("checkout.session.completed", checkoutSession);

    expect(response.status).toBe(200);
    expect(retrieve).toHaveBeenCalledExactlyOnceWith("sub_mock");
    expect(rpc).toHaveBeenCalledExactlyOnceWith("qmaps_apply_stripe_billing_event", expect.objectContaining({
      p_business_id: businessId,
      p_event_type: "checkout.session.completed",
      p_subscription: expect.objectContaining({ status: "active" }),
    }));
    expect(retrieve.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[0]);
  });

  it("keeps the current plan when an earlier Checkout is received after an update", async () => {
    const { deliver, retrieve, rpc } = webhookFixture();
    const updated = await deliver("customer.subscription.updated", subscription(), "evt_newer_plan");
    expect(updated.status).toBe(200);

    const earlierSession = { ...checkoutSession, metadata: { ...checkoutSession.metadata, plan: "starter" } };
    const earlier = await deliver("checkout.session.completed", earlierSession, "evt_earlier_checkout");

    expect(earlier.status).toBe(200);
    expect(retrieve.mock.calls).toEqual([["sub_mock"], ["sub_mock"]]);
    expect(rpc.mock.calls.map(([, { p_subscription }]) => p_subscription.plan)).toEqual(["pro", "pro"]);
    // The receipt describes what this Checkout asked for, not the current entitlement.
    expect(rpc).toHaveBeenLastCalledWith("qmaps_apply_stripe_billing_event", expect.objectContaining({
      p_event_id: "evt_earlier_checkout",
      p_business_id: businessId,
      p_user_id: userId,
      p_metadata: { raw_type: "checkout.session.completed", plan: "starter" },
      p_subscription: expect.objectContaining({ plan: "pro", status: "active", provider_subscription_id: "sub_mock" }),
    }));
  });

  it.each([
    ["subscription identifier", { ...subscription(), id: "different-subscription" }],
    ["business metadata", { ...subscription(), metadata: { ...subscription().metadata, business_id: "different-business" } }],
    ["merchant metadata", { ...subscription(), metadata: { ...subscription().metadata, user_id: "different-merchant" } }],
    ["plan metadata", { ...subscription(), metadata: { ...subscription().metadata, plan: "" } }],
  ])("does not acknowledge Checkout as recorded when the current %s cannot be verified", async (_reason, result) => {
    const { deliver, retrieve, rpc } = webhookFixture();
    retrieve.mockResolvedValueOnce(result);

    const response = await deliver("checkout.session.completed", checkoutSession);

    expect(response.status).toBe(500);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(["invoice.payment_succeeded", "invoice.payment_failed"])(
    "records %s using the Basil invoice parent without changing the subscription",
    async eventType => {
      const { deliver, retrieve, rpc } = webhookFixture();
      const eventId = "evt_invoice_parent_fixture";
      const amountPaid = eventType === "invoice.payment_succeeded" ? 4900 : 0;
      const response = await deliver(eventType, {
        parent: { type: "subscription_details", subscription_details: { metadata: subscription().metadata } },
        amount_due: 4900, amount_paid: amountPaid, currency: "cad",
      }, eventId);

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ received: true });
      expect(retrieve).not.toHaveBeenCalled();
      expect(rpc).toHaveBeenCalledExactlyOnceWith("qmaps_apply_stripe_billing_event", {
        p_event_id: eventId, p_event_type: eventType, p_business_id: businessId, p_user_id: userId,
        p_subscription: null,
        p_metadata: { raw_type: eventType, plan: "pro", amount_due: 4900, amount_paid: amountPaid, currency: "cad" },
      });
    },
  );

  it("does not use unrelated quote or invoice-level metadata as subscription receipt scope", async () => {
    const { deliver, retrieve, rpc } = webhookFixture();
    const response = await deliver("invoice.payment_succeeded", {
      parent: { type: "quote_details", quote_details: { quote: "quote_local_fixture" }, subscription_details: null },
      metadata: subscription().metadata,
      amount_due: 1000, amount_paid: 1000, currency: "cad",
    });

    expect(response.status).toBe(200);
    expect(retrieve).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  const invoice = {
    subscription_details: { metadata: subscription().metadata }, amount_due: 4900, amount_paid: 4900, currency: "cad",
  };

  it.each([
    ["standard Sandbox key with a live event", "sk_test_local_fixture", true],
    ["restricted Sandbox key with a live event", "rk_test_local_fixture", true],
    ["standard live key with a Sandbox event", "sk_live_local_fixture", false],
    ["restricted live key with a Sandbox event", "rk_live_local_fixture", false],
  ])("rejects a signed invoice using a %s before checking or writing receipts", async (_description, key, livemode) => {
    const { deliver, lookup, retrieve, rpc } = webhookFixture(undefined, false, { STRIPE_SECRET_KEY: key });

    const response = await deliver("invoice.payment_succeeded", invoice, "evt_mock_wrong_mode", livemode);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "provider_mode_mismatch" });
    expect(lookup).not.toHaveBeenCalled();
    expect(retrieve).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["sk_test_local_fixture", false],
    ["rk_test_local_fixture", false],
    ["sk_live_local_fixture", true],
    ["rk_live_local_fixture", true],
  ])("records a signed invoice when its event and configured Stripe key have the same mode", async (key, livemode) => {
    const { deliver, rpc } = webhookFixture(undefined, false, { STRIPE_SECRET_KEY: key });

    const response = await deliver("invoice.payment_succeeded", invoice, "evt_mock_same_mode", livemode);

    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("qmaps_apply_stripe_billing_event", expect.objectContaining({
      p_event_id: "evt_mock_same_mode", p_business_id: businessId, p_subscription: null,
    }));
  });

  it("stores an invoice receipt without changing the subscription", async () => {
    const { deliver, retrieve, rpc } = webhookFixture();
    const response = await deliver("invoice.payment_succeeded", {
      subscription_details: { metadata: subscription().metadata }, amount_due: 4900, amount_paid: 4900, currency: "cad",
    });
    expect(response.status).toBe(200);
    expect(retrieve).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledExactlyOnceWith("qmaps_apply_stripe_billing_event", expect.objectContaining({
      p_event_type: "invoice.payment_succeeded",
      p_subscription: null,
      p_metadata: expect.objectContaining({ amount_paid: 4900, currency: "cad" }),
    }));
  });
});


describe("local Checkout to webhook handoff", () => {
  it("maintains the owned business, subscription and receipt through a failed delivery, retry and replay", async () => {
    const stageOrigin = "https://qmaps-preproduction.test.invalid";
    const merchant = {
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: userId } }, error: null }) },
      from: (table: string) => ({
        select: () => ({ eq: (_column: string, id: string) => ({ maybeSingle: async () => ({
          data: table === "businesses" && id === businessId ? { id, owner_user_id: userId } : null,
          error: null,
        }) }) }),
      }),
    };
    type SessionMetadata = { business_id: string; user_id: string; plan: string };
    type CheckoutRequest = {
      metadata: SessionMetadata;
      subscription_data: { metadata: SessionMetadata };
      client_reference_id: string;
    };
    const sessionId = "cs_local_handoff_fixture";
    const subscriptionId = "sub_local_handoff_fixture";
    const customerId = "cus_local_handoff_fixture";
    const createCheckout = vi.fn(async (_params: CheckoutRequest) => ({
      id: sessionId, url: "https://checkout.test.invalid/local-fixture",
    }));
    const checkout = loadHandler("create-merchant-checkout-session", merchant, {
      checkout: { sessions: { create: createCheckout } },
    }, { QMAPS_ALLOWED_RETURN_ORIGINS: stageOrigin });
    const opened = await checkout(new Request(stageOrigin + "/checkout", {
      method: "POST",
      headers: { Authorization: "Bearer local-handoff-session", "Content-Type": "application/json", origin: stageOrigin },
      body: JSON.stringify({ business_id: businessId, plan: "pro" }),
    }));
    expect(opened.status).toBe(200);
    expect(await opened.json()).toEqual({ id: sessionId, url: "https://checkout.test.invalid/local-fixture" });
    expect(merchant.auth.getUser).toHaveBeenCalledExactlyOnceWith("local-handoff-session");
    expect(createCheckout).toHaveBeenCalledOnce();
    const [checkoutRequest] = createCheckout.mock.calls[0];
    const metadata = { business_id: businessId, user_id: userId, plan: "pro" };
    expect(checkoutRequest).toMatchObject({
      mode: "subscription", client_reference_id: businessId,
      line_items: [{ price: "price_test_pro", quantity: 1 }],
      metadata, subscription_data: { metadata },
      success_url: stageOrigin + "/merchant/billing?checkout=success",
      cancel_url: stageOrigin + "/merchant/billing/plans?checkout=cancel",
    });

    const eventId = "evt_local_checkout_handoff";
    const eventType = "checkout.session.completed";
    const localDelivery = JSON.stringify({
      id: eventId, type: eventType, livemode: false,
      data: { object: {
        id: sessionId, subscription: subscriptionId,
        client_reference_id: checkoutRequest.client_reference_id, metadata: checkoutRequest.metadata,
      } },
    });
    const verifyFixture = vi.fn(async (raw: string, header: string, verifierKey: string) => {
      // This is a local provider adapter, not a verification of Stripe cryptography.
      if (header !== "local-handoff-header" || verifierKey !== "local-test-signature-secret") {
        throw new Error("Unexpected local verification configuration");
      }
      return JSON.parse(raw);
    });
    const retrieve = vi.fn().mockResolvedValue({
      id: subscriptionId, customer: { id: customerId }, status: "active",
      metadata: checkoutRequest.subscription_data.metadata,
      current_period_start: Date.parse("2026-12-01T00:00:00Z") / 1_000,
      current_period_end: Date.parse("2027-01-01T00:00:00Z") / 1_000,
    });
    const stored = new Map<string, unknown>();
    const receiptLookup = vi.fn(async () => ({ data: stored.has(eventId) ? { id: "local-handoff-receipt" } : null, error: null }));
    const persist = vi.fn(async (_fn: string, args: { p_event_id: string }) => {
      stored.set(args.p_event_id, args);
      return { data: true, error: null };
    }).mockResolvedValueOnce({ data: null, error: { message: "Local receipt write unavailable" } });
    const filters = vi.fn();
    const auditQuery = {
      eq(column: string, value: string) { filters(column, value); return auditQuery; },
      limit: () => ({ maybeSingle: receiptLookup }),
    };
    const service = {
      from: vi.fn((table: string) => {
        if (table !== "merchant_billing_events") throw new Error("Unexpected local receipt table");
        return { select: () => auditQuery };
      }),
      rpc: persist,
    };
    const webhook = loadHandler("stripe-webhook", service, {
      subscriptions: { retrieve }, webhooks: { constructEventAsync: verifyFixture },
    });
    const deliver = () => webhook(new Request(stageOrigin + "/stripe-webhook", {
      method: "POST", headers: { "stripe-signature": "local-handoff-header" }, body: localDelivery,
    }));

    expect((await deliver()).status).toBe(500);
    expect(stored.size).toBe(0);
    const retry = await deliver();
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ received: true });
    const replay = await deliver();
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ received: true, duplicate: true });

    expect(verifyFixture).toHaveBeenCalledTimes(3);
    expect(verifyFixture).toHaveBeenCalledWith(localDelivery, "local-handoff-header", "local-test-signature-secret");
    expect(receiptLookup).toHaveBeenCalledTimes(3);
    expect(filters.mock.calls).toEqual(Array.from({ length: 3 }, () => [
      ["provider", "stripe"], ["provider_event_id", eventId],
    ]).flat());
    expect(retrieve.mock.calls).toEqual([[subscriptionId], [subscriptionId]]);
    expect(persist).toHaveBeenCalledTimes(2);
    const receipt = {
      p_event_id: eventId, p_event_type: eventType, p_business_id: businessId, p_user_id: userId,
      p_metadata: { plan: "pro", raw_type: eventType },
      p_subscription: {
        plan: "pro", status: "active", raw_stripe_status: "active",
        provider_customer_id: customerId, provider_subscription_id: subscriptionId,
        current_period_start: "2026-12-01T00:00:00.000Z", current_period_end: "2027-01-01T00:00:00.000Z",
        cancel_at_period_end: false,
      },
    };
    expect(persist.mock.calls).toEqual([
      ["qmaps_apply_stripe_billing_event", receipt], ["qmaps_apply_stripe_billing_event", receipt],
    ]);
    expect([...stored.values()]).toEqual([receipt]);
  });
});
