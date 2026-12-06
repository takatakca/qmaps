// Shared Stripe boundary rules. No SDK, environment or network dependencies.
/**
 * Resolve Stripe return URLs only to a trusted QMAPS origin.
 *
 * No request header can add an allowed host. Extra preview/staging hosts
 * must be explicitly configured as a server-side comma-separated allowlist.
 * Outside isolated Sandbox mode, callers without an Origin header get the
 * canonical production fallback.
 */
export const QMAPS_RETURN_ORIGIN = "https://qmaps.ca";
export function normalizedHttpsOrigin(value) {
    const trimmed = value.trim();
    if (!trimmed)
        return null;
    try {
        const url = new URL(trimmed);
        if (url.protocol !== "https:" ||
            !url.hostname ||
            url.hostname.endsWith(".") ||
            url.username ||
            url.password ||
            url.pathname !== "/" ||
            url.search ||
            url.hash)
            return null;
        // Require a bare origin, not a path, a URL with credentials, or
        // a padded/trailing-dot host that could bypass string comparisons.
        return url.origin === trimmed.replace(/\/$/, "") ? url.origin : null;
    }
    catch {
        return null;
    }
}
export function resolveCheckoutReturnOrigin(requestOrigin, extraAllowedOrigins, sandboxOnly = false) {
    if (requestOrigin === null)
        return sandboxOnly ? null : QMAPS_RETURN_ORIGIN;
    const productionHosts = new Set(["qmaps.ca", "www.qmaps.ca", "qmaps.takatak.ca"]);
    const allowed = new Set(sandboxOnly ? [] : [QMAPS_RETURN_ORIGIN, "https://www.qmaps.ca"]);
    for (const entry of (extraAllowedOrigins ?? "").split(",")) {
        const valid = normalizedHttpsOrigin(entry);
        if (valid && (!sandboxOnly || !productionHosts.has(new URL(valid).hostname)))
            allowed.add(valid);
    }
    const supplied = normalizedHttpsOrigin(requestOrigin);
    return supplied && allowed.has(supplied) ? supplied : null;
}
export function stripeKeyMode(key) {
    const mode = /^(?:sk|rk)_(test|live)_/.exec(key)?.[1];
    return mode === "test" || mode === "live" ? mode : null;
}
export function stripeModeMismatch(corsHeaders) {
    return new Response(JSON.stringify({ error: "provider_mode_mismatch" }), {
        status: 503,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
}
const productionOrigins = new Set([
    "https://qmaps.ca", "https://www.qmaps.ca", "https://qmaps.takatak.ca",
]);
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** An explicit test-only exception for dedicated private production fixtures. */
export function stripeSandboxPolicy(config) {
    const disabled = !config.enabled || config.enabled === "false";
    if (disabled && !config.scopes?.trim())
        return { mode: "default" };
    const invalid = () => ({ mode: "invalid", error: "sandbox_scope_not_configured" });
    if (config.enabled !== "true" || !config.sandboxOnly)
        return invalid();
    if (stripeKeyMode(config.stripeKey) !== "test") {
        return { mode: "invalid", error: "provider_mode_mismatch" };
    }
    if (!config.scopes || config.scopes.length > 16_384)
        return invalid();
    try {
        const value = JSON.parse(config.scopes);
        if (!Array.isArray(value) || value.length === 0 || value.length > 25)
            return invalid();
        const scopes = [];
        const seen = new Set();
        for (const entry of value) {
            if (!entry || typeof entry !== "object" || Array.isArray(entry))
                return invalid();
            const keys = Object.keys(entry);
            if (keys.length !== 3 || keys.some(key => !["user_id", "business_id", "origin"].includes(key)))
                return invalid();
            const { user_id, business_id, origin } = entry;
            if (typeof user_id !== "string" || !uuid.test(user_id) ||
                typeof business_id !== "string" || !uuid.test(business_id) ||
                typeof origin !== "string" || normalizedHttpsOrigin(origin) !== origin ||
                !productionOrigins.has(origin))
                return invalid();
            const key = `${user_id}:${business_id}:${origin}`;
            if (seen.has(key))
                return invalid();
            seen.add(key);
            scopes.push({ user_id, business_id, origin });
        }
        return { mode: "production", scopes };
    }
    catch {
        return invalid();
    }
}
export function allowsSandboxBusiness(policy, userId, businessId) {
    return policy.mode === "production" && policy.scopes.some(scope => scope.user_id === userId && scope.business_id === businessId);
}
export function sandboxReturnOrigin(policy, userId, businessId, requestOrigin) {
    if (policy.mode !== "production" || requestOrigin === null)
        return null;
    const origin = normalizedHttpsOrigin(requestOrigin);
    return origin && policy.scopes.some(scope => scope.user_id === userId &&
        scope.business_id === businessId && scope.origin === origin) ? origin : null;
}
export function sandboxScopeFailure(error, corsHeaders) {
    return new Response(JSON.stringify({ error }), {
        status: error === "sandbox_scope_forbidden" ? 403 : 503,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
}
// A portal can manage a Stripe customer, never a reference from another provider.
// Preserve historical Stripe records where the provider column was not populated.
export function stripePortalCustomerId(provider, customerId) {
    if (provider && provider !== "stripe")
        return null;
    return typeof customerId === "string" && /^cus_[A-Za-z0-9_]+$/.test(customerId) ? customerId : null;
}
