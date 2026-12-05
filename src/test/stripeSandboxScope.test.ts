import { describe, expect, it } from "vitest";
import { allowsSandboxBusiness, sandboxReturnOrigin, stripeSandboxPolicy } from "../../supabase/functions/_shared/stripe-sandbox-scope";
import { resolveCheckoutReturnOrigin } from "../../supabase/functions/_shared/checkout-return-origin";

const scope = {
  user_id: "20000000-0000-4000-8000-000000000001",
  business_id: "10000000-0000-4000-8000-000000000001",
  origin: "https://qmaps.ca",
};
const other = {
  user_id: "20000000-0000-4000-8000-000000000002",
  business_id: "10000000-0000-4000-8000-000000000002",
  origin: "https://www.qmaps.ca",
};
const config = {
  enabled: "true", scopes: JSON.stringify([scope, other]),
  sandboxOnly: true, stripeKey: "rk_test_local_scope_fixture",
};

describe("explicit production Stripe Sandbox scope", () => {
  it("leaves existing configurations and isolated production-origin rejection unchanged", () => {
    expect(stripeSandboxPolicy({ sandboxOnly: true, stripeKey: "rk_test_fixture" })).toEqual({ mode: "default" });
    expect(stripeSandboxPolicy({ sandboxOnly: false, stripeKey: "sk_live_fixture" })).toEqual({ mode: "default" });
    expect(resolveCheckoutReturnOrigin(scope.origin, scope.origin, true)).toBeNull();
    expect(resolveCheckoutReturnOrigin(scope.origin, undefined, false)).toBe(scope.origin);
  });

  it("authorizes exact tuples without combining different merchants and listings", () => {
    const policy = stripeSandboxPolicy(config);
    expect(policy.mode).toBe("production");
    expect(allowsSandboxBusiness(policy, scope.user_id, scope.business_id)).toBe(true);
    expect(allowsSandboxBusiness(policy, other.user_id, other.business_id)).toBe(true);
    expect(allowsSandboxBusiness(policy, scope.user_id, other.business_id)).toBe(false);
    expect(allowsSandboxBusiness(policy, other.user_id, scope.business_id)).toBe(false);
    expect(sandboxReturnOrigin(policy, scope.user_id, scope.business_id, scope.origin)).toBe(scope.origin);
    expect(sandboxReturnOrigin(policy, scope.user_id, scope.business_id, other.origin)).toBeNull();
    expect(sandboxReturnOrigin(policy, scope.user_id, scope.business_id, null)).toBeNull();
  });

  it.each([
    { enabled: "false" }, { enabled: "TRUE" }, { enabled: "" }, { enabled: undefined },
    { sandboxOnly: false }, { scopes: undefined }, { scopes: "" }, { scopes: "[]" },
    { scopes: "null" }, { scopes: "{" }, { scopes: JSON.stringify(scope) },
    { scopes: JSON.stringify([scope, scope]) },
    { scopes: JSON.stringify([{ ...scope, unexpected: true }]) },
    { scopes: JSON.stringify([{ ...scope, user_id: "*" }]) },
    { scopes: JSON.stringify([{ ...scope, business_id: "not-a-uuid" }]) },
    { scopes: JSON.stringify([{ ...scope, origin: "https://*.qmaps.ca" }]) },
    { scopes: JSON.stringify([{ ...scope, origin: "https://unrelated.example" }]) },
    { scopes: JSON.stringify([{ ...scope, origin: "https://qmaps.ca/merchant" }]) },
    { scopes: JSON.stringify([{ ...scope, origin: "https://qmaps.ca/" }]) },
    { scopes: JSON.stringify([{ ...scope, origin: "https://qmaps.ca:443" }]) },
    { scopes: JSON.stringify([{ ...scope, origin: "http://qmaps.ca" }]) },
    { scopes: " ".repeat(16_385) },
  ])("fails closed for incomplete or malformed scope configuration %#", overrides => {
    expect(stripeSandboxPolicy({ ...config, ...overrides })).toEqual({
      mode: "invalid", error: "sandbox_scope_not_configured",
    });
  });

  it.each(["sk_live_fixture", "rk_live_fixture", "unknown_fixture", ""])("refuses non-test credentials (%s)", stripeKey => {
    expect(stripeSandboxPolicy({ ...config, stripeKey })).toEqual({ mode: "invalid", error: "provider_mode_mismatch" });
  });
});
