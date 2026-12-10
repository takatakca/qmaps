import assert from "node:assert/strict";

const unusedPlaceId = "00000000-0000-4000-8000-000000000000";
const webhook = "/v1/billing/stripe/webhook";

export async function verifyStripeRouting(api, request = fetch) {
  const origin = new URL(api);
  assert.ok(origin.origin === api && origin.protocol === "http:" && origin.hostname === "127.0.0.1",
    "Stripe routing probes require the disposable API's exact loopback origin");

  const postOnly = [webhook, ...["/v1", "/v1/browser"].flatMap(prefix =>
    ["checkout", "portal"].map(operation => `${prefix}/places/${unusedPlaceId}/billing/${operation}`))];
  const paths = [
    ...postOnly.map(path => [path, 405, "POST", "Méthode non autorisée"]),
    ["/v1/browser/billing/stripe/webhook", 404, null, "Introuvable"],
  ];

  for (const [path, status, allow, message] of paths) {
    // GET never enters authentication, signature handling or the provider adapter.
    const response = await request(api + path, { method: "GET", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(5_000) });
    assert.equal(response.status, status, `GET ${path} must return the routing refusal`);
    assert.equal(response.headers.get("allow"), allow, `GET ${path} must advertise the expected allowed methods`);
    assert.equal(response.headers.get("cache-control"), "private, no-store", `GET ${path} must not be cached`);
    assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8", `GET ${path} must return JSON`);
    const body = await response.json();
    assert.ok(body && Object.keys(body).length === 1 && body.error === message, `GET ${path} must return the exact routing refusal`);
  }
}
