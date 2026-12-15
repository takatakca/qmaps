import assert from "node:assert/strict";
import test from "node:test";
import { verifyOwnerReviewsRouting } from "../../scripts/verify-live-routing.mjs";

const place = "0000126e-ecb9-4abd-8667-c7261fd03fa7";

function response(status = 401, cache = "private, no-store", body = { error: "Connexion requise" }) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": cache },
  });
}

test("owner-review routes require a QMAPS session privately on all four production API bases", async () => {
  const seen = [];
  const results = await verifyOwnerReviewsRouting(place, async (url, options) => {
    seen.push({ url: String(url), options });
    return response();
  });
  assert.equal(results.length, 4);
  assert.deepEqual(results.map(result => result.error), [null, null, null, null]);
  assert.deepEqual(seen.map(item => item.url).sort(), [
    "https://api.qmaps.ca/v1/places/" + place + "/owner-reviews",
    "https://qmaps.ca/api/v1/browser/places/" + place + "/owner-reviews",
    "https://qmaps.takatak.ca/api/v1/browser/places/" + place + "/owner-reviews",
    "https://www.qmaps.ca/api/v1/browser/places/" + place + "/owner-reviews",
  ].sort());
  for (const item of seen) {
    assert.equal(item.options.method, "GET");
    assert.equal(item.options.credentials, "omit");
    assert.equal(item.options.redirect, "manual");
  }
});

test("owner-review route gate rejects an upstream 404 instead of treating it as protected", async () => {
  const results = await verifyOwnerReviewsRouting(place, async () => response(404, "private, no-store", { error: "Introuvable" }));
  assert.equal(results.length, 4);
  assert.ok(results.every(result => result.error?.includes("HTTP 404")));
});

test("owner-review route gate requires private no-store caching and exact QMAPS refusal", async () => {
  const publicCache = await verifyOwnerReviewsRouting(place, async () => response(401, "no-store"));
  assert.ok(publicCache.every(result => result.error?.includes("privé")));
  const wrongBody = await verifyOwnerReviewsRouting(place, async () => response(401, "private, no-store", { error: "Session expirée", extra: true }));
  assert.ok(wrongBody.every(result => result.error?.includes("refus JSON QMAPS")));
});
