import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { resolveCheckoutReturnOrigin } from "../../supabase/functions/_shared/checkout-return-origin";
import { stripePortalCustomerId } from "../../supabase/functions/_shared/stripe-portal-customer";
import { stripeKeyMode, stripeModeMismatch } from "../../supabase/functions/_shared/stripe-key-mode";
import * as stripeSandboxScope from "../../supabase/functions/_shared/stripe-sandbox-scope";
import { createStripeBillingHandlers } from "../../supabase/functions/_shared/stripe-billing-core.mjs";
import { createSupabaseStripeBillingDependencies } from "../../supabase/functions/_shared/stripe-billing-supabase.mjs";

type Handler = (request: Request) => Promise<Response>;
type StripeRoute =
  | "create-merchant-checkout-session"
  | "create-merchant-billing-portal-session"
  | "stripe-webhook";

const businessId = "10000000-0000-4000-8000-000000000001";
const userId = "20000000-0000-4000-8000-000000000001";

type MockCheckoutParams = {
  line_items: { price: string; quantity: number }[];
  metadata?: Record<string, string>;
} & Record<string, unknown>;
type MockCheckoutOptions = { idempotencyKey: string };
const attemptDefaults = "30000000-0000-4000-8000-000000000001";
const idem = expect.objectContaining({ idempotencyKey: expect.stringMatching(/^qmaps-checkout-v1:/) });

function reservationFixture() {
  const rows = new Map<string, Record<string, unknown>>();
  let revision = 0;
  const rpc = vi.fn(async (fn: string, p: Record<string, unknown>) => {
    const business = String(p.p_business_id);
    let row = rows.get(business);
    if (fn === "qmaps_attach_checkout_session") {
      const ok = Boolean(row && row.user_id === p.p_user_id && row.attempt_id === p.p_attempt_id &&
        row.configuration_fingerprint === p.p_configuration_fingerprint &&
        (!row.session_id || row.session_id === p.p_session_id));
      if (ok && row) row.session_id = p.p_session_id;
      return { data: ok, error: null };
    }
    if (fn !== "qmaps_claim_checkout_attempt") throw new Error("Unexpected Checkout RPC");
    const canRotate = Boolean(row && p.p_retirement && row.attempt_id === p.p_previous_attempt_id &&
      row.session_id === p.p_previous_session_id);
    const different = row && (row.user_id !== p.p_user_id || row.configuration_fingerprint !== p.p_configuration_fingerprint);
    if (row && different) {
      if (!row.session_id) {
        return { data: { outcome: row.user_id !== p.p_user_id ? "owner_changed" : "configuration_changed" }, error: null };
      }
      const expectedUser = (p.p_expected_subscription as { user_id?: string } | null)?.user_id;
      if (!canRotate || (p.p_retirement !== "expired" &&
        (p.p_retirement !== "reconciled_terminal" || row.user_id !== p.p_user_id || expectedUser !== p.p_user_id))) {
        const result = { ...row, outcome: "foreign_known" } as Record<string, unknown>;
        delete result.configuration_fingerprint;
        return { data: result, error: null };
      }
    }
    if (!row || canRotate) {
      const expires = Math.floor(Date.now() / 1000) + 23 * 3_600;
      row = {
        outcome: "ready", attempt_id: attemptDefaults.slice(0, -1) + (++revision),
        business_id: p.p_business_id, user_id: p.p_user_id, plan: p.p_plan, price_id: p.p_price_id,
        return_origin: p.p_return_origin, customer_id: p.p_customer_id, expires_at: expires,
        retry_before: expires - 35 * 60, session_id: null, contract_version: 1,
        configuration_fingerprint: p.p_configuration_fingerprint,
      };
      rows.set(business, row);
    }
    const result = { ...row };
    delete result.configuration_fingerprint;
    return { data: result, error: null };
  });
  return { rpc, rows };
}

function providerSession(payload: MockCheckoutParams, result: { id: string; url: string }) {
  return {
    status: "open", ...payload, ...result,
    line_items: { has_more: false, data: payload.line_items.map(i => ({ ...i, price: { id: i.price } })) },
  };
}
function withCheckoutRetrieval(stripe: object) {
  const checkout = (stripe as {
    checkout?: { sessions: {
      create: (payload: MockCheckoutParams, options: MockCheckoutOptions) => Promise<{ id: string; url: string }>;
      retrieve?: (id: string) => Promise<unknown>;
    } };
  }).checkout;
  const withPrices = "prices" in stripe ? stripe : { ...stripe, prices: {
    retrieve: async (id: string) => ({ id, active: true, type: "recurring", recurring: { interval: "month" } }),
  } };
  if (!checkout?.sessions?.create || checkout.sessions.retrieve) return withPrices;
  const sessions = new Map<string, ReturnType<typeof providerSession>>();
  return { ...withPrices, checkout: { sessions: {
    create: async (payload: MockCheckoutParams, options: MockCheckoutOptions) => {
      const result = await checkout.sessions.create(payload, options);
      if (result.id) sessions.set(result.id, providerSession(payload, result));
      return result;
    },
    retrieve: async (id: string) => sessions.get(id),
  } } };
}

function loadHandler(
  route: StripeRoute, supabase: object, stripe: object, overrides: Record<string, string> = {},
  checkoutAdmin = reservationFixture(),
) {
  const source = readFileSync(join(process.cwd(), "supabase/functions", route, "index.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const env = {
    STRIPE_SECRET_KEY: "local-test-key",
    STRIPE_WEBHOOK_SECRET: "local-test-signature-secret",
    STRIPE_STARTER_PRICE_ID: "price_test_starter",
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
    Date,
    TextEncoder,
    crypto: webcrypto,
    console: { error: vi.fn(), warn: vi.fn() },
    require: (specifier: string) => {
      if (specifier.startsWith("https://esm.sh/@supabase/supabase-js@")) {
        return { createClient: (_url: string, key: string) =>
          route === "create-merchant-checkout-session" && key === env.SUPABASE_SERVICE_ROLE_KEY ? checkoutAdmin : supabase };
      }
      if (specifier.startsWith("https://esm.sh/stripe@")) {
        return class { constructor() {
          return route === "create-merchant-checkout-session" ? withCheckoutRetrieval(stripe) : stripe;
        } };
      }
      if (specifier === "../_shared/checkout-return-origin.ts") return { resolveCheckoutReturnOrigin };
      if (specifier === "../_shared/stripe-portal-customer.ts") return { stripePortalCustomerId };
      if (specifier === "../_shared/stripe-key-mode.ts") return { stripeKeyMode, stripeModeMismatch };
      if (specifier === "../_shared/stripe-sandbox-scope.ts") return stripeSandboxScope;
      if (specifier === "../_shared/stripe-billing-core.mjs") return {
        createStripeBillingHandlers: (dependencies: Parameters<typeof createStripeBillingHandlers>[0]) =>
          createStripeBillingHandlers({ ...dependencies, crypto: webcrypto,
            logger: { error: vi.fn(), warn: vi.fn() } }),
      };
      if (specifier === "../_shared/stripe-billing-supabase.mjs") return { createSupabaseStripeBillingDependencies };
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
    const checkout = vi.fn().mockResolvedValue({ id: "cs_test", url: "https://checkout.stripe.test/session" });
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
  async function run(configured: boolean, suppliedOrigin: string | null = origin, overrides: Record<string, string> = {}) {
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
    }, { ...(configured ? { QMAPS_ALLOWED_RETURN_ORIGINS: origin } : {}), ...overrides });
    const reply = await handler(new Request(origin + "/" + route, {
      method: "POST",
      headers: { Authorization: "Bearer local-origin-session", "Content-Type": "application/json",
        ...(suppliedOrigin === null ? {} : { origin: suppliedOrigin }) },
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
    if (route === "create-merchant-checkout-session") {
      expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(destinations), idem);
    } else {
      expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(destinations));
    }
  });

  it.each([null, "https://qmaps.ca", "https://www.qmaps.ca", "https://qmaps.takatak.ca"])(
    "refuses a production or missing return origin (%s) on an explicitly isolated Sandbox",
    async suppliedOrigin => {
      const { reply, retrieve, create } = await run(true, suppliedOrigin, {
        QMAPS_STRIPE_SANDBOX_ONLY: "true", STRIPE_SECRET_KEY: "sk_test_synthetic_fixture",
        QMAPS_ALLOWED_RETURN_ORIGINS: origin + ", https://qmaps.ca, https://www.qmaps.ca, https://qmaps.takatak.ca",
      });
      expect(reply.status).toBe(400);
      expect(await reply.json()).toMatchObject({ error: "return_origin_not_allowed" });
      expect(retrieve).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    },
  );

  it("allows the exact isolated HTTPS origin with a restricted Sandbox credential", async () => {
    const { reply, create } = await run(true, origin, {
      QMAPS_STRIPE_SANDBOX_ONLY: "true", STRIPE_SECRET_KEY: "rk_test_synthetic_fixture",
    });
    expect(reply.status).toBe(200);
    expect(create).toHaveBeenCalledOnce();
  });

  it.each(["sk_live_synthetic_fixture", "synthetic-unclassified-key"])(
    "returns a mode error before opening a session on an isolated Sandbox with %s",
    async key => {
      const { reply, retrieve, create } = await run(true, origin, {
        QMAPS_STRIPE_SANDBOX_ONLY: "true", STRIPE_SECRET_KEY: key,
      });
      expect(reply.status).toBe(503);
      expect(await reply.json()).toMatchObject({ error: "provider_mode_mismatch" });
      expect(retrieve).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    },
  );

  it("keeps provider-less isolated fixtures unavailable without an error about origin or mode", async () => {
    const { reply, create } = await run(true, origin, {
      QMAPS_STRIPE_SANDBOX_ONLY: "true", STRIPE_SECRET_KEY: "",
    });
    expect(reply.status).toBe(503);
    expect(await reply.json()).toMatchObject({ error: "provider_not_configured" });
    expect(create).not.toHaveBeenCalled();
  });

  it.each(["sk_live_synthetic_fixture", "sk_test_synthetic_fixture"])(
    "preserves the legacy return fallback without explicit Sandbox isolation (%s)", async key => {
      const { reply, create } = await run(false, null, { STRIPE_SECRET_KEY: key });
      expect(reply.status).toBe(200);
      expect(create.mock.calls[0][0]).toMatchObject(route === "create-merchant-checkout-session"
        ? { success_url: "https://qmaps.ca/merchant/billing?checkout=success" }
        : { return_url: "https://qmaps.ca/merchant/billing" });
    },
  );
});

const recordedStripeSubscription = {
  user_id: userId, provider: "stripe", provider_subscription_id: "sub_existing", provider_customer_id: "cus_existing",
};

describe("Stripe portal customer references", () => {
  it.each([
    { provider: "manual", customer: "manual-customer", status: 404 },
    { provider: "manual", customer: "cus_fixture_for_manual_record", status: 404 },
    { provider: null, customer: "manual-customer", status: 404 },
    { provider: null, customer: "cus_legacy_fixture", status: 200 },
    { provider: "stripe", customer: "cus_current_fixture", status: 200 },
  ])("returns $status for provider $provider and customer $customer", async ({ provider, customer, status }) => {
    const create = vi.fn().mockResolvedValue({ url: "https://billing.test.invalid/fixture" });
    const handler = loadHandler("create-merchant-billing-portal-session", {
      auth: { getUser: async () => ({ data: { user: { id: userId } }, error: null }) },
      from: (table: string) => ({ select: (columns: string) => ({ eq: () => ({ maybeSingle: async () => ({
        data: table === "businesses" ? { id: businessId, owner_user_id: userId } : {
          user_id: userId, provider_customer_id: customer,
          ...(columns.split(",").some(column => column.trim() === "provider") ? { provider } : {}),
        },
        error: null,
      }) }) }) }),
    }, { billingPortal: { sessions: { create } } });
    const response = await handler(new Request("https://qmaps.ca/billing-portal", {
      method: "POST", headers: { Authorization: "Bearer local", "Content-Type": "application/json" },
      body: JSON.stringify({ business_id: businessId }),
    }));
    expect({ status: response.status, requests: create.mock.calls.length }).toEqual({
      status, requests: status === 200 ? 1 : 0,
    });
    if (status === 404) expect(await response.json()).toMatchObject({ error: "no_customer" });
    else expect(create).toHaveBeenCalledExactlyOnceWith({
      customer, return_url: "https://qmaps.ca/merchant/billing",
    });
  });
});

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
    expect(checkout).toHaveBeenCalledWith(expect.objectContaining({ customer: "cus_existing" }), idem);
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
    expect(checkout).toHaveBeenCalledWith(expect.objectContaining({ customer: undefined }), idem);
  });

  it("allows a first purchase with no subscription record", async () => {
    const { purchase, retrieve, checkout } = checkoutFixture(null);
    expect((await purchase()).status).toBe(200);
    expect(retrieve).not.toHaveBeenCalled();
    expect(checkout).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ customer: undefined }), idem);
  });

  it("does not start Checkout with mismatched Stripe customer data", async () => {
    const { purchase, retrieve, checkout } = checkoutFixture();
    retrieve.mockResolvedValue({ id: "sub_existing", status: "canceled", customer: "cus_other" });
    expect((await purchase()).status).toBe(500);
    expect(checkout).not.toHaveBeenCalled();
  });
});

function checkoutRaceFixture() {
  const admin = reservationFixture();
  let owner = userId;
  let lostResponse = false;
  let priceValid = true;
  let meteredPrice: string | undefined;
  let canReadProviderSession = true;
  let billedSubscription: Record<string, unknown> | null = null;
  const sessions = new Map<string, ReturnType<typeof providerSession>>();
  const writes = new Map<string, { id: string; url: string; payload: string }>();
  const create = vi.fn(async (params: MockCheckoutParams, options: MockCheckoutOptions) => {
    if (params.line_items.some(item => item.price === meteredPrice && item.quantity !== undefined)) {
      throw new Error("Stripe Checkout does not accept quantity for a metered Price");
    }
    const previous = writes.get(options.idempotencyKey);
    if (previous) {
      expect(previous.payload).toBe(JSON.stringify(params));
      return previous;
    }
    const id = "cs_fixture_" + (writes.size + 1);
    const result = { id, url: "https://checkout.test.invalid/" + id, payload: JSON.stringify(params) };
    writes.set(options.idempotencyKey, result);
    sessions.set(id, providerSession(params, result));
    if (lostResponse) { lostResponse = false; throw new Error("Fixture transport timeout after write"); }
    return result;
  });
  const retrieve = vi.fn(async (id: string) => {
    const session = sessions.get(id);
    if (!session || !canReadProviderSession) throw new Error("Unknown fixture session");
    return session;
  });
  const retrievePrice = vi.fn(async (id: string) => {
    if (!priceValid) throw new Error("Fixture price does not exist");
    return { id, active: true, type: "recurring", recurring: {
      interval: "month", usage_type: id === meteredPrice ? "metered" : "licensed",
    } };
  });
  const provider = { checkout: { sessions: { create, retrieve } },
    prices: { retrieve: retrievePrice },
    subscriptions: { retrieve: vi.fn(async () => billedSubscription) } };
  const db = { auth: { getUser: async () => ({ data: { user: { id: owner } }, error: null }) },
    from: (table: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({
      data: table === "businesses" ? { id: businessId, owner_user_id: owner } : billedSubscription && {
        user_id: owner, provider: "stripe", provider_customer_id: billedSubscription.customer,
        provider_subscription_id: billedSubscription.id,
      }, error: null,
    }) }) }) }) };
  const worker = (env: Record<string, string> = {}) => {
    const handler = loadHandler("create-merchant-checkout-session", db, provider, env, admin);
    return (plan = "pro", origin = "https://qmaps.ca") => handler(new Request(origin + "/checkout", {
      method: "POST", headers: { Origin: origin, Authorization: "Bearer synthetic", "Content-Type": "application/json" },
      body: JSON.stringify({ business_id: businessId, plan }),
    }));
  };
  return {
    admin, worker, create, retrieve, retrievePrice, sessions, writes,
    loseNextResponse: () => { lostResponse = true; },
    setPriceValid: (valid: boolean) => { priceValid = valid; },
    setMeteredPrice: (id: string) => { meteredPrice = id; },
    setCanReadProviderSession: (readable: boolean) => { canReadProviderSession = readable; },
    replaceOwner: () => { owner = "20000000-0000-4000-8000-000000000002"; },
    recordTerminalSubscription: (id: string) => { billedSubscription = { id, customer: "cus_fixture", status: "canceled" }; },
  };
}

describe("durable first Checkout attempt", () => {
  it("gives parallel workers one idempotent result for the same plan", async () => {
    const { worker, create, writes } = checkoutRaceFixture();
    const [a, b] = await Promise.all([worker()(), worker()()]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect((await a.json()).id).toBe((await b.json()).id);
    expect(writes.size).toBe(1);
    const requestKeys = create.mock.calls.map(([, options]) => options.idempotencyKey);
    expect(new Set(requestKeys).size).toBe(1);
  });

  it("blocks the other plan while the first generation is unresolved", async () => {
    const { worker, writes } = checkoutRaceFixture();
    const responses = await Promise.all([worker()("starter"), worker()("pro")]);
    expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
    expect(await responses.find(r => r.status === 409)!.json()).toMatchObject({ error: "checkout_in_progress" });
    expect(writes.size).toBe(1);
  });

  it("does not return the existing URL for a mismatched origin, plan price or provider context", async () => {
    const { worker, create, sessions } = checkoutRaceFixture();
    expect((await worker()()).status).toBe(200);
    const nextOrigin = await worker()("pro", "https://www.qmaps.ca");
    const nextTariff = await worker({ STRIPE_PRO_PRICE_ID: "price_changed_mock" })();
    expect(nextOrigin.status).toBe(409);
    expect(nextTariff.status).toBe(409);
    const provider = sessions.get("cs_fixture_1")!;
    provider.line_items.data[0].price.id = "price_wrong_even_with_matching_metadata";
    const mismatchedSession = await worker()();
    expect(mismatchedSession.status).toBe(409);
    expect(await mismatchedSession.json()).not.toHaveProperty("url");
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("recovers an ordinary lost response using exactly the same key, parameters and absolute expiry", async () => {
    const { worker, loseNextResponse, create, writes } = checkoutRaceFixture();
    loseNextResponse();
    expect((await worker()()).status).toBe(500);
    expect((await worker()()).status).toBe(200);
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
    expect(writes.size).toBe(1);
  });

  it("stops POST at the recorded cutoff even if the previous result is still unknown", async () => {
    const { worker, loseNextResponse, admin, create } = checkoutRaceFixture();
    loseNextResponse();
    expect((await worker()()).status).toBe(500);
    const slot = admin.rows.get(businessId)!;
    const retryAt = Number(slot.retry_before);
    const expiresAt = Number(slot.expires_at);
    expect(expiresAt - retryAt).toBe(35 * 60);
    expect(create.mock.calls[0][0].expires_at).toBe(expiresAt);
    const time = vi.spyOn(Date, "now").mockReturnValue(retryAt * 1000);
    try {
      expect((await worker()()).status).toBe(409);
      time.mockReturnValue((expiresAt + 24 * 3600) * 1000);
      expect((await worker()()).status).toBe(409);
      expect(create).toHaveBeenCalledTimes(1);
    } finally { time.mockRestore(); }
  });

  it("can resume with the same fixed expiry immediately before the retry cutoff", async () => {
    const { worker, loseNextResponse, admin, create, writes } = checkoutRaceFixture();
    loseNextResponse();
    expect((await worker()()).status).toBe(500);
    const cutoff = Number(admin.rows.get(businessId)!.retry_before);
    const time = vi.spyOn(Date, "now").mockReturnValue((cutoff - 1) * 1000);
    try {
      expect((await worker()()).status).toBe(200);
      expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
      expect(writes.size).toBe(1);
    } finally { time.mockRestore(); }
  });

  it("does not return an open URL with an altered expiry or one expiring now", async () => {
    const { worker, sessions, create } = checkoutRaceFixture();
    expect((await worker()()).status).toBe(200);
    const session = sessions.get("cs_fixture_1")! as ReturnType<typeof providerSession> & { expires_at: number };
    const expiry = session.expires_at;
    for (const delta of [-1, 1]) {
      session.expires_at = expiry + delta;
      expect((await worker()()).status).toBe(409);
    }
    session.expires_at = expiry;
    const time = vi.spyOn(Date, "now").mockReturnValue(expiry * 1000);
    try {
      const response = await worker()();
      expect(response.status).toBe(409);
      expect(await response.json()).not.toHaveProperty("url");
      expect(create).toHaveBeenCalledTimes(1);
    } finally { time.mockRestore(); }
  });

  it("never reuses an expired provider URL and rotates a confirmed expired slot once", async () => {
    const { worker, sessions, writes } = checkoutRaceFixture();
    const first = await worker()();
    expect(first.status).toBe(200);
    sessions.get("cs_fixture_1")!.status = "expired";
    const [a, b] = await Promise.all([worker()("starter"), worker()("starter")]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect((await a.json()).id).toBe("cs_fixture_2");
    expect((await b.json()).id).toBe("cs_fixture_2");
    expect(writes.size).toBe(2);
  });

  it("will not open again on complete until the exact resulting subscription is confirmed terminal", async () => {
    const { worker, sessions, recordTerminalSubscription, writes } = checkoutRaceFixture();
    expect((await worker()()).status).toBe(200);
    const session = sessions.get("cs_fixture_1")!;
    session.status = "complete";
    (session as Record<string, unknown>).subscription = "sub_fixture";
    expect((await worker()()).status).toBe(409);
    recordTerminalSubscription("sub_other");
    expect((await worker()()).status).toBe(409);
    expect(writes.size).toBe(1);
    recordTerminalSubscription("sub_fixture");
    expect((await worker()()).status).toBe(200);
    expect(writes.size).toBe(2);
  });

  it("fails closed for a different owner and a key changed after a lost response", async () => {
    const { worker, loseNextResponse, replaceOwner, create, retrieve } = checkoutRaceFixture();
    loseNextResponse();
    expect((await worker()()).status).toBe(500);
    expect((await worker({ STRIPE_SECRET_KEY: "different-fixture-key" })()).status).toBe(409);
    replaceOwner();
    expect((await worker()()).status).toBe(409);
    expect(create).toHaveBeenCalledTimes(1);
    expect(retrieve).not.toHaveBeenCalled();
  });

  it("never reuses a former-context Checkout or releases it on unknown provider status", async () => {
    const { worker, sessions, create, writes, setCanReadProviderSession } = checkoutRaceFixture();
    expect((await worker()()).status).toBe(200);
    const rotateKey = worker({ STRIPE_SECRET_KEY: "new-fixture-key" });
    const open = await rotateKey();
    expect(open.status).toBe(409);
    expect(await open.json()).not.toHaveProperty("url");
    const old = sessions.get("cs_fixture_1")!;
    old.status = "complete";
    const completed = await rotateKey();
    expect(completed.status).toBe(409);
    expect(await completed.json()).not.toHaveProperty("url");

    old.status = "expired";
    setCanReadProviderSession(false);
    expect((await rotateKey()).status).toBe(500); // Different account: old ID is not accessible.
    expect(create).toHaveBeenCalledTimes(1);
    setCanReadProviderSession(true);
    const renewed = await rotateKey();
    expect(renewed.status).toBe(200);
    expect((await renewed.json()).id).toBe("cs_fixture_2");
    expect(writes.size).toBe(2);
  });

  it("renews a known completed Checkout after same-account key rotation only when its exact subscription is terminal", async () => {
    const { worker, sessions, recordTerminalSubscription, setCanReadProviderSession, create } = checkoutRaceFixture();
    expect((await worker()()).status).toBe(200);
    const old = sessions.get("cs_fixture_1")!;
    old.status = "complete";
    (old as Record<string, unknown>).subscription = "sub_fixture";
    const rotateKey = worker({ STRIPE_SECRET_KEY: "new-fixture-key" });
    recordTerminalSubscription("sub_other");
    expect((await rotateKey()).status).toBe(409);
    recordTerminalSubscription("sub_fixture");
    setCanReadProviderSession(false);
    expect((await rotateKey()).status).toBe(500);
    expect(create).toHaveBeenCalledTimes(1);
    setCanReadProviderSession(true);
    const originalMetadata = old.metadata;
    old.metadata = { business_id: "another-fixture-listing" };
    expect((await rotateKey()).status).toBe(409);
    expect(create).toHaveBeenCalledTimes(1);
    old.metadata = originalMetadata;
    const renewed = await rotateKey();
    expect(renewed.status).toBe(200);
    expect(await renewed.json()).toMatchObject({ id: "cs_fixture_2" });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("does not renew a completed Checkout from a previous owner even with the matching terminal subscription", async () => {
    const { worker, sessions, replaceOwner, recordTerminalSubscription, create } = checkoutRaceFixture();
    expect((await worker()()).status).toBe(200);
    const old = sessions.get("cs_fixture_1")!;
    old.status = "complete";
    (old as Record<string, unknown>).subscription = "sub_fixture";
    replaceOwner();
    recordTerminalSubscription("sub_fixture");
    const response = await worker({ STRIPE_SECRET_KEY: "new-fixture-key" })();
    expect(response.status).toBe(409);
    expect(await response.json()).not.toHaveProperty("url");
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("allows the new owner to reserve after expiry without inheriting a former owner's session or customer", async () => {
    const { worker, replaceOwner, sessions, create } = checkoutRaceFixture();
    expect((await worker()()).status).toBe(200);
    const old = sessions.get("cs_fixture_1")!;
    (old as Record<string, unknown>).customer = "cus_former_fixture";
    replaceOwner();
    const blocked = await worker()();
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).not.toHaveProperty("url");
    old.status = "expired";
    const renewed = await worker()();
    expect(renewed.status).toBe(200);
    expect((await renewed.json()).id).toBe("cs_fixture_2");
    expect(create.mock.calls[1][0]).toMatchObject({ customer: undefined,
      metadata: { user_id: "20000000-0000-4000-8000-000000000002" },
    });
  });

  it("does not reserve a bad configured price and permits a later verified price", async () => {
    const { worker, admin, create, setPriceValid } = checkoutRaceFixture();
    setPriceValid(false);
    const invalid = await worker()();
    expect(invalid.status).toBe(503);
    expect(await invalid.json()).toMatchObject({ error: "price_unverified" });
    expect(admin.rpc).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    setPriceValid(true);
    expect((await worker({ STRIPE_PRO_PRICE_ID: "price_fixed_fixture" })()).status).toBe(200);
    expect(create.mock.calls[0][0].line_items).toEqual([{ price: "price_fixed_fixture", quantity: 1 }]);
  });

  it("rejects a metered Price before reservation and opens Checkout after its replacement", async () => {
    const { worker, admin, create, setMeteredPrice } = checkoutRaceFixture();
    setMeteredPrice("price_test_pro");
    const rejected = await worker()();
    const beforeCorrection = { reservations: admin.rows.size, rpcCalls: admin.rpc.mock.calls.length,
      createCalls: create.mock.calls.length };
    const corrected = await worker({ STRIPE_PRO_PRICE_ID: "price_licensed_fixture" })();
    expect({ rejected: rejected.status, ...beforeCorrection, corrected: corrected.status }).toEqual({
      rejected: 503, reservations: 0, rpcCalls: 0, createCalls: 0, corrected: 200,
    });
    expect(await rejected.json()).toEqual({ error: "price_unverified",
      message: "Le tarif Stripe choisi n’a pas pu être confirmé. Réessayez plus tard.",
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].line_items).toEqual([{ price: "price_licensed_fixture", quantity: 1 }]);
  });

  it.each(["starter", "pro"])("does not reserve a price shared across QMAPS plans when purchasing %s", async plan => {
    const { worker, admin, create, retrievePrice } = checkoutRaceFixture();
    const rejected = await worker({ STRIPE_PRO_PRICE_ID: "price_test_starter" })(plan);
    const beforeCorrection = { reservations: admin.rows.size, calls: create.mock.calls.length, reads: retrievePrice.mock.calls.length };
    const corrected = await worker()(plan);
    expect({ rejected: rejected.status, ...beforeCorrection, corrected: corrected.status }).toEqual({
      rejected: 503, reservations: 0, calls: 0, reads: 0, corrected: 200,
    });
    expect(await rejected.json()).toMatchObject({ error: "price_unverified" });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toMatchObject({
      line_items: [{ price: `price_test_${plan}`, quantity: 1 }], metadata: { plan },
    });
  });

  it("preserves a separate price unaffected by the ambiguous mapping", async () => {
    const { worker, create } = checkoutRaceFixture();
    expect((await worker({
      STRIPE_PRO_PRICE_ID: "price_test_starter", STRIPE_PREMIUM_PRICE_ID: "price_unique_premium_fixture",
    })("premium")).status).toBe(200);
    expect(create.mock.calls[0][0]).toMatchObject({
      line_items: [{ price: "price_unique_premium_fixture", quantity: 1 }], metadata: { plan: "premium" },
    });
  });

  it("cannot POST when the reservation migration is unavailable", async () => {
    const { worker, admin, create } = checkoutRaceFixture();
    admin.rpc.mockRejectedValueOnce(new Error("Unknown local RPC"));
    expect((await worker()()).status).toBe(500);
    expect(create).not.toHaveBeenCalled();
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
  it.each([[false, 200], [true, 503]] as const)(
    "requires a matching signed test event when Sandbox isolation is explicit (livemode %s)",
    async (livemode, status) => {
      const { deliver, lookup, retrieve, rpc } = webhookFixture(undefined, false, {
        QMAPS_STRIPE_SANDBOX_ONLY: "true", STRIPE_SECRET_KEY: "rk_test_synthetic_fixture",
      });
      const response = await deliver("checkout.session.completed", checkoutSession, "evt_sandbox_signed_fixture", livemode);
      expect(response.status).toBe(status);
      if (livemode) {
        expect(lookup).not.toHaveBeenCalled();
        expect(retrieve).not.toHaveBeenCalled();
        expect(rpc).not.toHaveBeenCalled();
      } else {
        expect(retrieve).toHaveBeenCalledExactlyOnceWith("sub_mock");
        expect(rpc).toHaveBeenCalledExactlyOnceWith("qmaps_apply_stripe_billing_event",
          expect.objectContaining({ p_event_id: "evt_sandbox_signed_fixture" }));
      }
    },
  );

  it.each([
    ["sk_live_synthetic_fixture", true], ["synthetic-unclassified-key", false],
  ] as const)("rejects a non-test credential on an explicitly isolated webhook before checking receipts (%s)",
    async (key, livemode) => {
      const { deliver, lookup, retrieve, rpc } = webhookFixture(undefined, false, {
        QMAPS_STRIPE_SANDBOX_ONLY: "true", STRIPE_SECRET_KEY: key,
      });
      const response = await deliver("checkout.session.completed", checkoutSession, "evt_sandbox_mode_fixture", livemode);
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ error: "provider_mode_mismatch" });
      expect(lookup).not.toHaveBeenCalled();
      expect(retrieve).not.toHaveBeenCalled();
      expect(rpc).not.toHaveBeenCalled();
    },
  );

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
    ["customer.subscription.paused", subscription("paused")],
    ["customer.subscription.resumed", subscription("active")],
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

  it.each([
    ["customer.subscription.paused", "paused", "paused", "canceled"],
    ["customer.subscription.resumed", "active", "active", "active"],
    ["customer.subscription.paused", "paused", "active", "active"],
    ["customer.subscription.resumed", "active", "canceled", "canceled"],
  ] as const)("records %s with snapshot %s and verified current state %s", async (type, snapshot, current, mapped) => {
    const { deliver, retrieve, rpc } = webhookFixture();
    retrieve.mockResolvedValueOnce(subscription(current));
    const response = await deliver(type, subscription(snapshot), "evt_pause_transition_fixture");

    expect(response.status).toBe(200);
    expect(retrieve).toHaveBeenCalledExactlyOnceWith("sub_mock");
    expect(rpc).toHaveBeenCalledExactlyOnceWith("qmaps_apply_stripe_billing_event", expect.objectContaining({
      p_event_id: "evt_pause_transition_fixture", p_event_type: type,
      p_business_id: businessId, p_user_id: userId,
      p_subscription: expect.objectContaining({
        provider_subscription_id: "sub_mock", status: mapped, raw_stripe_status: current,
      }),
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
    const { deliver, lookup, retrieve, rpc } = webhookFixture();
    const previous = { ...subscription(), metadata: { ...subscription().metadata, plan: "starter" } };
    const current = { ...previous, items: { has_more: false, data: [{ price: { id: "price_test_pro" } }] } };
    retrieve.mockResolvedValue(current);
    const updated = await deliver("customer.subscription.updated", current, "evt_newer_plan");
    expect(updated.status).toBe(200);

    const earlierSession = { ...checkoutSession, metadata: { ...checkoutSession.metadata, plan: "starter" } };
    const earlier = await deliver("checkout.session.completed", earlierSession, "evt_earlier_checkout");

    expect(earlier.status).toBe(200);
    expect(retrieve.mock.calls).toEqual([["sub_mock"], ["sub_mock"]]);
    expect(rpc.mock.calls.map(([, { p_subscription }]) => p_subscription.plan)).toEqual(["pro", "pro"]);
    expect(rpc).toHaveBeenNthCalledWith(1, "qmaps_apply_stripe_billing_event", expect.objectContaining({
      p_event_id: "evt_newer_plan",
      p_metadata: { raw_type: "customer.subscription.updated", plan: "pro" },
    }));
    // The receipt describes what this Checkout asked for, not the current entitlement.
    expect(rpc).toHaveBeenLastCalledWith("qmaps_apply_stripe_billing_event", expect.objectContaining({
      p_event_id: "evt_earlier_checkout",
      p_business_id: businessId,
      p_user_id: userId,
      p_metadata: { raw_type: "checkout.session.completed", plan: "starter" },
      p_subscription: expect.objectContaining({ plan: "pro", status: "active", provider_subscription_id: "sub_mock" }),
    }));

    lookup.mockResolvedValueOnce({ data: { id: "saved-earlier-checkout" }, error: null });
    const replay = await deliver("checkout.session.completed", earlierSession, "evt_earlier_checkout");
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ received: true, duplicate: true });
    expect(retrieve).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["historical price", { has_more: false, data: [{ price: { id: "price_retired" } }] }, {}],
    ["partial item list", { has_more: true, data: [{ price: { id: "price_test_starter" } }] }, {}],
    ["multiple items", { has_more: false, data: [{ price: { id: "price_test_starter" } }, { price: { id: "price_retired" } }] }, {}],
    ["price shared by two plans", { has_more: false, data: [{ price: { id: "price_test_starter" } }] }, { STRIPE_PREMIUM_PRICE_ID: "price_test_starter" }],
  ] as const)("keeps the subscription's plan metadata when Stripe reports %s", async (_reason, items, overrides) => {
    const { deliver, retrieve, rpc } = webhookFixture(undefined, false, overrides);
    retrieve.mockResolvedValueOnce({ ...subscription(), items });

    expect((await deliver()).status).toBe(200);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("qmaps_apply_stripe_billing_event", expect.objectContaining({
      p_subscription: expect.objectContaining({ plan: "pro" }),
    }));
  });

  it.each([
    ["subscription identifier", { ...subscription(), id: "different-subscription" }],
    ["business metadata", { ...subscription(), metadata: { ...subscription().metadata, business_id: "different-business" } }],
    ["merchant metadata", { ...subscription(), metadata: { ...subscription().metadata, user_id: "different-merchant" } }],
    ["plan metadata", { ...subscription(), metadata: { ...subscription().metadata, plan: "" } }],
  ])("does not acknowledge Checkout as recorded when the current %s cannot be verified", async (_reason, result) => {
    const { deliver, retrieve, rpc } = webhookFixture();
    retrieve.mockResolvedValueOnce({ ...result, items: { has_more: false, data: [{ price: { id: "price_test_pro" } }] } });

    const response = await deliver("checkout.session.completed", checkoutSession);

    expect(response.status).toBe(500);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(["invoice.paid", "invoice.payment_succeeded", "invoice.payment_failed"])(
    "records %s using the Basil invoice parent without changing the subscription",
    async eventType => {
      const { deliver, retrieve, rpc } = webhookFixture();
      const eventId = "evt_invoice_parent_fixture";
      const amountPaid = eventType === "invoice.payment_failed" ? 0 : 4900;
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

  it("retains the exact legacy invoice.paid event and skips a replay of that event ID", async () => {
    const { deliver, lookup, retrieve, rpc } = webhookFixture();
    const eventType = "invoice.paid";
    const eventId = "evt_legacy_paid_invoice_fixture";
    const invoice = {
      billing_reason: "subscription_cycle", status: "paid",
      subscription_details: { metadata: subscription().metadata },
      amount_due: 4900, amount_paid: 4900, currency: "cad",
    };
    expect((await deliver(eventType, invoice, eventId)).status).toBe(200);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("qmaps_apply_stripe_billing_event", {
      p_event_id: eventId, p_event_type: eventType, p_business_id: businessId, p_user_id: userId,
      p_subscription: null,
      p_metadata: { raw_type: eventType, plan: "pro", amount_due: 4900, amount_paid: 4900, currency: "cad" },
    });

    lookup.mockResolvedValueOnce({ data: { id: "recorded-fixture" }, error: null });
    const replay = await deliver(eventType, invoice, eventId);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ received: true, duplicate: true });
    expect(rpc).toHaveBeenCalledOnce();

    const attemptEventId = "evt_legacy_paid_invoice_attempt_fixture";
    expect((await deliver("invoice.payment_succeeded", invoice, attemptEventId)).status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith("qmaps_apply_stripe_billing_event", expect.objectContaining({
      p_event_id: attemptEventId, p_event_type: "invoice.payment_succeeded", p_subscription: null,
    }));
    expect(retrieve).not.toHaveBeenCalled();
  });

  it.each(["invoice.paid", "invoice.payment_succeeded"])(
    "does not use unrelated quote or invoice-level metadata as %s receipt scope", async eventType => {
      const { deliver, retrieve, rpc } = webhookFixture();
      const response = await deliver(eventType, {
        parent: { type: "quote_details", quote_details: { quote: "quote_local_fixture" }, subscription_details: null },
        metadata: subscription().metadata,
        amount_due: 1000, amount_paid: 1000, currency: "cad",
      });

      expect(response.status).toBe(200);
      expect(retrieve).not.toHaveBeenCalled();
      expect(rpc).not.toHaveBeenCalled();
    },
  );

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

const productionSandboxEnv = {
  QMAPS_STRIPE_PRODUCTION_SANDBOX: "true",
  QMAPS_STRIPE_PRODUCTION_SANDBOX_SCOPES: JSON.stringify([
    { user_id: userId, business_id: businessId, origin: "https://qmaps.ca" },
  ]),
  QMAPS_STRIPE_SANDBOX_ONLY: "true",
  STRIPE_SECRET_KEY: "rk_test_production_scope_fixture",
};

function productionSandboxSessionFixture(
  route: "create-merchant-checkout-session" | "create-merchant-billing-portal-session",
  options: { user?: string; owner?: string; active?: boolean; env?: Record<string, string> } = {},
) {
  const getUser = vi.fn().mockResolvedValue({ data: { user: { id: options.user ?? userId } }, error: null });
  const stored = { user_id: userId, provider: "stripe", provider_customer_id: "cus_mock", provider_subscription_id: "sub_mock" };
  const from = vi.fn((table: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({
    data: table === "businesses"
      ? { id: businessId, owner_user_id: options.owner ?? userId, name: "Private Sandbox fixture", is_active: options.active ?? false }
      : route === "create-merchant-billing-portal-session" ? stored : null,
    error: null,
  }) }) }) }));
  const admin = reservationFixture();
  let provider: Record<string, unknown> | undefined;
  const create = vi.fn(async (payload: MockCheckoutParams) => {
    provider = {
      ...providerSession(payload, { id: "cs_test_scoped_fixture", url: "https://checkout.stripe.test/scoped" }),
      livemode: false,
      line_items: { has_more: false, data: payload.line_items.map(item => ({
        quantity: item.quantity, price: { id: item.price, livemode: false },
      })) },
    };
    return provider;
  });
  const retrieveSession = vi.fn(async () => provider);
  const retrievePrice = vi.fn(async (id: string) => ({
    id, livemode: false, active: true, type: "recurring", recurring: { interval: "month", usage_type: "licensed" },
  }));
  const retrieveSubscription = vi.fn().mockResolvedValue({ ...subscription(), livemode: false });
  const portal = vi.fn().mockResolvedValue({ url: "https://billing.stripe.test/scoped", livemode: false });
  const handler = loadHandler(route, { auth: { getUser }, from }, {
    checkout: { sessions: { create, retrieve: retrieveSession } },
    prices: { retrieve: retrievePrice }, subscriptions: { retrieve: retrieveSubscription },
    billingPortal: { sessions: { create: portal } },
  }, { ...productionSandboxEnv, ...options.env }, admin);
  const send = (body: Record<string, unknown> = {}, origin: string | null = "https://qmaps.ca") => handler(new Request("https://qmaps.ca/functions/" + route, {
    method: "POST", headers: {
      Authorization: "Bearer local-scoped-fixture", "Content-Type": "application/json",
      ...(origin === null ? {} : { Origin: origin }),
    },
    body: JSON.stringify({ business_id: businessId, plan: "pro", ...body }),
  }));
  return { send, from, getUser, admin, create, portal, retrievePrice, retrieveSession, retrieveSubscription };
}

describe.each([
  "create-merchant-checkout-session", "create-merchant-billing-portal-session",
] as const)("production Sandbox scope in %s", route => {
  it("allows the exact private merchant/listing/origin tuple using only test objects", async () => {
    const fixture = productionSandboxSessionFixture(route);
    expect((await fixture.send()).status).toBe(200);
    expect(route === "create-merchant-checkout-session" ? fixture.create : fixture.portal).toHaveBeenCalledOnce();
    if (route === "create-merchant-checkout-session") {
      expect(fixture.create).toHaveBeenCalledWith(expect.objectContaining({
        success_url: "https://qmaps.ca/merchant/billing?checkout=success",
        metadata: expect.objectContaining({ business_id: businessId, user_id: userId, qmaps_test_scope: "production-sandbox-v1" }),
      }), idem);
    } else {
      expect(fixture.retrieveSubscription).toHaveBeenCalledExactlyOnceWith("sub_mock");
      expect(fixture.portal).toHaveBeenCalledExactlyOnceWith({ customer: "cus_mock", return_url: "https://qmaps.ca/merchant/billing" });
    }
  });

  it.each(["merchant", "listing"])("refuses another %s before any database or provider work", async changed => {
    const otherId = "90000000-0000-4000-8000-000000000001";
    const fixture = productionSandboxSessionFixture(route, changed === "merchant" ? { user: otherId } : {});
    const reply = await fixture.send(changed === "listing" ? { business_id: otherId } : {});
    expect(reply.status).toBe(403);
    expect(await reply.json()).toEqual({ error: "sandbox_scope_forbidden" });
    expect(fixture.from).not.toHaveBeenCalled();
    expect(fixture.admin.rpc).not.toHaveBeenCalled();
    expect(fixture.retrievePrice).not.toHaveBeenCalled();
    expect(fixture.retrieveSubscription).not.toHaveBeenCalled();
    expect(fixture.create).not.toHaveBeenCalled();
    expect(fixture.portal).not.toHaveBeenCalled();
  });

  it.each([{ active: true }, { owner: "90000000-0000-4000-8000-000000000001" }])(
    "refuses a public or transferred fixture before creating any provider session %#", async options => {
      const fixture = productionSandboxSessionFixture(route, options);
      expect((await fixture.send()).status).toBe(403);
      expect(fixture.admin.rpc).not.toHaveBeenCalled();
      expect(fixture.retrievePrice).not.toHaveBeenCalled();
      expect(fixture.retrieveSubscription).not.toHaveBeenCalled();
      expect(fixture.create).not.toHaveBeenCalled();
      expect(fixture.portal).not.toHaveBeenCalled();
    },
  );

  it.each([null, "https://www.qmaps.ca", "https://sandbox.qmaps.ca", "https://qmaps.ca.attacker.invalid"])(
    "does not use a fallback or borrow another origin (%s)", async origin => {
      const fixture = productionSandboxSessionFixture(route);
      const reply = await fixture.send({}, origin);
      expect(reply.status).toBe(400);
      expect(await reply.json()).toEqual(expect.objectContaining({ error: "return_origin_not_allowed" }));
      expect(fixture.admin.rpc).not.toHaveBeenCalled();
      expect(fixture.retrievePrice).not.toHaveBeenCalled();
      expect(fixture.retrieveSubscription).not.toHaveBeenCalled();
      expect(fixture.create).not.toHaveBeenCalled();
      expect(fixture.portal).not.toHaveBeenCalled();
    },
  );

  it.each([
    { QMAPS_STRIPE_SANDBOX_ONLY: "false" },
    { QMAPS_STRIPE_PRODUCTION_SANDBOX: "false" },
    { QMAPS_STRIPE_PRODUCTION_SANDBOX_SCOPES: "[]" },
    { STRIPE_SECRET_KEY: "sk_live_local_fixture" },
  ])("fails closed before authentication for unsafe configuration %#", async env => {
    const fixture = productionSandboxSessionFixture(route, { env });
    expect((await fixture.send()).status).toBe(503);
    expect(fixture.getUser).not.toHaveBeenCalled();
    expect(fixture.from).not.toHaveBeenCalled();
    expect(fixture.admin.rpc).not.toHaveBeenCalled();
    expect(fixture.create).not.toHaveBeenCalled();
    expect(fixture.portal).not.toHaveBeenCalled();
  });
});

describe("production Sandbox provider verification", () => {
  it("does not reserve Checkout for a price that is not confirmed test mode", async () => {
    const fixture = productionSandboxSessionFixture("create-merchant-checkout-session");
    fixture.retrievePrice.mockResolvedValueOnce({
      id: "price_test_pro", livemode: true, active: true, type: "recurring", recurring: { interval: "month", usage_type: "licensed" },
    });
    const reply = await fixture.send();
    expect(reply.status).toBe(503);
    expect(await reply.json()).toEqual({ error: "provider_mode_mismatch" });
    expect(fixture.admin.rpc).not.toHaveBeenCalled();
    expect(fixture.create).not.toHaveBeenCalled();
  });

  it("retains an uncertain reservation without attaching a non-test created Checkout", async () => {
    const fixture = productionSandboxSessionFixture("create-merchant-checkout-session");
    fixture.create.mockResolvedValueOnce({ id: "cs_wrong_mode", livemode: true });
    const reply = await fixture.send();
    expect(reply.status).toBe(503);
    expect(await reply.json()).toEqual({ error: "provider_mode_mismatch" });
    expect(fixture.admin.rpc.mock.calls.map(([name]) => name)).toEqual(["qmaps_claim_checkout_attempt"]);
  });

  it("does not return a Checkout whose fresh provider read changes mode", async () => {
    const fixture = productionSandboxSessionFixture("create-merchant-checkout-session");
    fixture.retrieveSession.mockResolvedValueOnce({ id: "cs_test_scoped_fixture", livemode: true });
    const reply = await fixture.send();
    expect(reply.status).toBe(503);
    expect(await reply.json()).toEqual({ error: "provider_mode_mismatch" });
  });

  it.each([
    { livemode: true },
    { metadata: { ...subscription().metadata, business_id: "other" } },
    { metadata: { ...subscription().metadata, user_id: "other" } },
    { customer: "cus_other" },
    { id: "sub_other" },
  ])("refuses a portal whose current subscription does not match the test fixture %#", async change => {
    const fixture = productionSandboxSessionFixture("create-merchant-billing-portal-session");
    fixture.retrieveSubscription.mockResolvedValueOnce({ ...subscription(), livemode: false, ...change });
    expect([403, 503]).toContain((await fixture.send()).status);
    expect(fixture.portal).not.toHaveBeenCalled();
  });
});

describe("production Sandbox webhook scope", () => {
  const testSubscription = () => ({ ...subscription(), livemode: false });
  const testCheckout = () => ({ ...checkoutSession, livemode: false });
  const scopedWebhook = (failure?: "transaction") => {
    const fixture = webhookFixture(failure, true, productionSandboxEnv);
    fixture.retrieve.mockResolvedValue(testSubscription());
    return fixture;
  };

  it("passes first delivery and replay through the atomic ownership guard, never the fast receipt lookup", async () => {
    const fixture = scopedWebhook();
    fixture.rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: false, error: null });
    const first = await fixture.deliver("checkout.session.completed", testCheckout(), "evt_scoped", false);
    const replay = await fixture.deliver("checkout.session.completed", testCheckout(), "evt_scoped", false);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ received: true });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({ received: true, duplicate: true });
    expect(fixture.lookup).not.toHaveBeenCalled();
    expect(fixture.retrieve).toHaveBeenCalledTimes(2);
    expect(fixture.rpc.mock.calls).toEqual(Array.from({ length: 2 }, () => [
      "qmaps_apply_stripe_sandbox_billing_event", expect.objectContaining({
        p_business_id: businessId, p_user_id: userId, p_event_id: "evt_scoped",
        p_metadata: expect.objectContaining({ qmaps_test_scope: "production-sandbox-v1" }),
        p_subscription: expect.objectContaining({ status: "active", provider_subscription_id: "sub_mock" }),
      }),
    ]));
  });

  it.each([
    "checkout.session.completed", "customer.subscription.created", "customer.subscription.updated",
    "customer.subscription.deleted", "customer.subscription.paused", "customer.subscription.resumed",
    "invoice.paid", "invoice.payment_succeeded", "invoice.payment_failed",
  ])("rejects an out-of-scope %s even when an old receipt exists", async type => {
    const fixture = scopedWebhook();
    const metadata = { business_id: "90000000-0000-4000-8000-000000000001", user_id: userId, plan: "pro" };
    const object = type.startsWith("invoice.")
      ? { livemode: false, parent: { type: "subscription_details", subscription_details: { metadata } } }
      : { ...testSubscription(), metadata };
    const reply = await fixture.deliver(type, object, "evt_foreign", false);
    expect(reply.status).toBe(403);
    expect(await reply.json()).toEqual({ error: "sandbox_scope_forbidden" });
    expect(fixture.lookup).not.toHaveBeenCalled();
    expect(fixture.retrieve).not.toHaveBeenCalled();
    expect(fixture.rpc).not.toHaveBeenCalled();
  });

  it.each([
    { business_id: businessId, plan: "pro" },
    { user_id: userId, plan: "pro" },
    { business_id: businessId, user_id: "90000000-0000-4000-8000-000000000001", plan: "pro" },
  ])("rejects an absent or different target before any receipt access %#", async metadata => {
    const fixture = scopedWebhook();
    expect((await fixture.deliver("checkout.session.completed", { livemode: false, metadata }, "evt_missing", false)).status).toBe(403);
    expect(fixture.lookup).not.toHaveBeenCalled();
    expect(fixture.retrieve).not.toHaveBeenCalled();
    expect(fixture.rpc).not.toHaveBeenCalled();
  });

  it.each([true, undefined])("refuses signed events without confirmed test mode (%s)", async livemode => {
    const fixture = scopedWebhook();
    expect((await fixture.deliver("checkout.session.completed", testCheckout(), "evt_wrong_mode", livemode)).status).toBe(503);
    expect(fixture.lookup).not.toHaveBeenCalled();
    expect(fixture.retrieve).not.toHaveBeenCalled();
    expect(fixture.rpc).not.toHaveBeenCalled();
  });

  it("rejects a live object inside a signed test event before any receipt or provider access", async () => {
    const fixture = scopedWebhook();
    const reply = await fixture.deliver("customer.subscription.updated", { ...testSubscription(), livemode: true }, "evt_object_mode", false);
    expect(reply.status).toBe(503);
    expect(fixture.lookup).not.toHaveBeenCalled();
    expect(fixture.retrieve).not.toHaveBeenCalled();
    expect(fixture.rpc).not.toHaveBeenCalled();
  });

  it.each([true, undefined])("rejects a fetched subscription without confirmed test mode (%s)", async livemode => {
    const fixture = scopedWebhook();
    fixture.retrieve.mockResolvedValueOnce({ ...subscription(), livemode });
    const reply = await fixture.deliver("checkout.session.completed", testCheckout(), "evt_provider_mode", false);
    expect(reply.status).toBe(503);
    expect(await reply.json()).toEqual({ error: "provider_mode_mismatch" });
    expect(fixture.lookup).not.toHaveBeenCalled();
    expect(fixture.rpc).not.toHaveBeenCalled();
  });

  it("does not write when the fetched subscription belongs to a different merchant", async () => {
    const fixture = scopedWebhook();
    fixture.retrieve.mockResolvedValueOnce({ ...testSubscription(), metadata: { ...subscription().metadata, user_id: "other" } });
    expect((await fixture.deliver("checkout.session.completed", testCheckout(), "evt_provider_owner", false)).status).toBe(500);
    expect(fixture.rpc).not.toHaveBeenCalled();
  });

  it("does not acknowledge a duplicate if the atomic guard now rejects the fixture", async () => {
    const fixture = scopedWebhook("transaction");
    expect((await fixture.deliver("checkout.session.completed", testCheckout(), "evt_transferred", false)).status).toBe(500);
    expect(fixture.lookup).not.toHaveBeenCalled();
    expect(fixture.rpc).toHaveBeenCalledWith("qmaps_apply_stripe_sandbox_billing_event", expect.anything());
  });

  it("routes allowed invoice receipts through the same guard without changing entitlement", async () => {
    const fixture = scopedWebhook();
    const reply = await fixture.deliver("invoice.payment_succeeded", {
      livemode: false, subscription_details: { metadata: subscription().metadata },
      amount_due: 4900, amount_paid: 4900, currency: "cad",
    }, "evt_scoped_invoice", false);
    expect(reply.status).toBe(200);
    expect(fixture.retrieve).not.toHaveBeenCalled();
    expect(fixture.rpc).toHaveBeenCalledWith("qmaps_apply_stripe_sandbox_billing_event", expect.objectContaining({
      p_business_id: businessId, p_user_id: userId, p_subscription: null,
    }));
  });

  it("ignores unrelated event types without looking at receipts", async () => {
    const fixture = scopedWebhook();
    expect((await fixture.deliver("customer.created", { livemode: false }, "evt_unrelated", false)).status).toBe(200);
    expect(fixture.lookup).not.toHaveBeenCalled();
    expect(fixture.retrieve).not.toHaveBeenCalled();
    expect(fixture.rpc).not.toHaveBeenCalled();
  });
});
