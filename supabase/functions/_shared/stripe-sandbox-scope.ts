type SandboxScope = { user_id: string; business_id: string; origin: string };
export type StripeSandboxPolicy =
  | { mode: "default" }
  | { mode: "production"; scopes: SandboxScope[] }
  | { mode: "invalid"; error: "sandbox_scope_not_configured" | "provider_mode_mismatch" };

export { stripeSandboxPolicy, allowsSandboxBusiness, sandboxReturnOrigin, sandboxScopeFailure } from "./stripe-billing-policy.mjs";
