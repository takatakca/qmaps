import assert from "node:assert/strict";
import test from "node:test";
import { verifyStripeRouting } from "./stripe-routing-smoke.mjs";

const origin = "http://127.0.0.1:3102";
const place = "00000000-0000-4000-8000-000000000000";
const browserWebhook = "/v1/browser/billing/stripe/webhook";

function refusal(path, override = {}) {
  const browser = path === browserWebhook;
  return new Response(JSON.stringify({ error: browser ? "Introuvable" : "Méthode non autorisée" }), {
    status: browser ? 404 : 405,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
      ...(!browser && { Allow: "POST" }),
    },
    ...override,
  });
}

test("checks the exact daemon routes with unsigned, bodyless GETs only", async () => {
  const paths = [];
  await verifyStripeRouting(origin, async (url, options) => {
    const { pathname, origin: actualOrigin } = new URL(url);
    assert.equal(actualOrigin, origin);
    assert.equal(options.method, "GET");
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers, undefined);
    assert.equal(options.body, undefined);
    paths.push(pathname);
    return refusal(pathname);
  });
  assert.deepEqual(paths, [
    "/v1/billing/stripe/webhook",
    `/v1/places/${place}/billing/checkout`,
    `/v1/places/${place}/billing/portal`,
    `/v1/browser/places/${place}/billing/checkout`,
    `/v1/browser/places/${place}/billing/portal`,
    browserWebhook,
  ]);
});

test("refuses external destinations and generic or cached replies", async () => {
  for (const url of ["https://127.0.0.1:3102", "http://example.invalid:3102", origin + "/prefix"]) {
    let requested = false;
    await assert.rejects(verifyStripeRouting(url, () => { requested = true; }), /exact loopback origin/);
    assert.equal(requested, false);
  }
  await assert.rejects(verifyStripeRouting(origin, () => refusal("/missing", { status: 404 })), /routing refusal/);
  await assert.rejects(verifyStripeRouting(origin, () => refusal("/missing", {
    headers: { Allow: "POST", "Cache-Control": "no-store" },
  })), /must not be cached/);
  await assert.rejects(verifyStripeRouting(origin, url => {
    const path = new URL(url).pathname;
    return path === browserWebhook ? refusal(path, { headers: {} }) : refusal(path);
  }), /must not be cached/);
});
