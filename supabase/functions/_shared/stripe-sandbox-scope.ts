import { normalizedHttpsOrigin } from "./checkout-return-origin.ts";
import { stripeKeyMode } from "./stripe-key-mode.ts";

type SandboxScope = { user_id: string; business_id: string; origin: string };

export type StripeSandboxPolicy =
  | { mode: "default" }
  | { mode: "production"; scopes: SandboxScope[] }
  | { mode: "invalid"; error: "sandbox_scope_not_configured" | "provider_mode_mismatch" };

const productionOrigins = new Set([
  "https://qmaps.ca", "https://www.qmaps.ca", "https://qmaps.takatak.ca",
]);
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** An explicit test-only exception for dedicated private production fixtures. */
export function stripeSandboxPolicy(config: {
  enabled?: string;
  scopes?: string;
  sandboxOnly: boolean;
  stripeKey: string;
}): StripeSandboxPolicy {
  const disabled = !config.enabled || config.enabled === "false";
  if (disabled && !config.scopes?.trim()) return { mode: "default" };
  const invalid = (): StripeSandboxPolicy => ({ mode: "invalid", error: "sandbox_scope_not_configured" });
  if (config.enabled !== "true" || !config.sandboxOnly) return invalid();
  if (stripeKeyMode(config.stripeKey) !== "test") {
    return { mode: "invalid", error: "provider_mode_mismatch" };
  }
  if (!config.scopes || config.scopes.length > 16_384) return invalid();
  try {
    const value: unknown = JSON.parse(config.scopes);
    if (!Array.isArray(value) || value.length === 0 || value.length > 25) return invalid();
    const scopes: SandboxScope[] = [];
    const seen = new Set<string>();
    for (const entry of value) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return invalid();
      const keys = Object.keys(entry);
      if (keys.length !== 3 || keys.some(key => !["user_id", "business_id", "origin"].includes(key))) return invalid();
      const { user_id, business_id, origin } = entry;
      if (typeof user_id !== "string" || !uuid.test(user_id) ||
          typeof business_id !== "string" || !uuid.test(business_id) ||
          typeof origin !== "string" || normalizedHttpsOrigin(origin) !== origin ||
          !productionOrigins.has(origin)) return invalid();
      const key = `${user_id}:${business_id}:${origin}`;
      if (seen.has(key)) return invalid();
      seen.add(key);
      scopes.push({ user_id, business_id, origin });
    }
    return { mode: "production", scopes };
  } catch {
    return invalid();
  }
}

export function allowsSandboxBusiness(
  policy: StripeSandboxPolicy, userId: unknown, businessId: unknown,
): boolean {
  return policy.mode === "production" && policy.scopes.some(scope =>
    scope.user_id === userId && scope.business_id === businessId);
}

export function sandboxReturnOrigin(
  policy: StripeSandboxPolicy, userId: string, businessId: string, requestOrigin: string | null,
): string | null {
  if (policy.mode !== "production" || requestOrigin === null) return null;
  const origin = normalizedHttpsOrigin(requestOrigin);
  return origin && policy.scopes.some(scope => scope.user_id === userId &&
    scope.business_id === businessId && scope.origin === origin) ? origin : null;
}

export function sandboxScopeFailure(
  error: "sandbox_scope_not_configured" | "sandbox_scope_forbidden" | "provider_mode_mismatch",
  corsHeaders: Record<string, string>,
) {
  return new Response(JSON.stringify({ error }), {
    status: error === "sandbox_scope_forbidden" ? 403 : 503,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
