import assert from "node:assert/strict";

const publicOrigins = ["https://qmaps.ca", "https://www.qmaps.ca"];
const mirrorOrigin = "https://qmaps.takatak.ca";
const allowedOrigins = [...publicOrigins, mirrorOrigin];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const expectedApiSha = process.env.QMAPS_QA_EXPECTED_API_SHA ?? "";
const handle = process.env.QMAPS_QA_MERCHANT_HANDLE ?? "";
const placeId = (process.env.QMAPS_QA_PLACE_ID ?? "").toLowerCase();

assert.match(expectedApiSha, /^[a-f0-9]{40}$/, "Provide the complete expected API SHA.");
assert.ok(/^qa-[a-z0-9_-]{1,37}$/.test(handle), "Invalid configured QA account handle.");
assert.match(placeId, uuid);

let cookies;
try {
  cookies = JSON.parse(process.env.QMAPS_QA_MERCHANT_SESSIONS ?? "");
} catch {
  throw new Error("QMAPS_QA_MERCHANT_SESSIONS is not a valid JSON session map.");
}
assert.ok(cookies && typeof cookies === "object" && !Array.isArray(cookies));

const origins = Object.keys(cookies);
assert.ok(
  publicOrigins.every(origin => Object.hasOwn(cookies, origin)),
  "The existing session map must cover qmaps.ca and www.qmaps.ca, optionally qmaps.takatak.ca.",
);
assert.ok(origins.every(origin => allowedOrigins.includes(origin)));
for (const origin of origins) {
  const cookie = cookies[origin];
  assert.ok(typeof cookie === "string" && /^__Host-qmaps_session=[A-Za-z0-9_-]{43}$/.test(cookie),
    `Invalid existing session format for ${origin}.`);
}

async function get(origin, path, cookie) {
  const response = await fetch(origin + "/api/v1/browser" + path, {
    method: "GET",
    headers: { Accept: "application/json", Cookie: cookie },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  return response;
}

async function json(response, expected) {
  assert.equal(response.status, expected, `Unexpected HTTP status: expected ${expected}, got ${response.status}.`);
  assert.match(
    response.headers.get("content-type") ?? "",
    /^application\/json(?:\s*;|$)/i,
  );
  return response.json();
}

async function verifyRelease(origin, stage) {
  const releaseResponse = await fetch(origin + "/api/v1/release", {
    headers: { Accept: "application/json" },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  const release = await json(releaseResponse, 200);
  assert.equal(release.sha, expectedApiSha, `Unexpected API release SHA ${stage} authenticated reads on ${origin}.`);
}

for (const origin of origins) {
  await verifyRelease(origin, "before");

  const cookie = cookies[origin];
  const me = await json(await get(origin, "/me", cookie), 200);
  assert.ok(uuid.test(me.id));
  assert.ok(me.handle === handle, "Unexpected current merchant account.");
  assert.ok(Array.isArray(me.roles));
  assert.equal(me.roles.includes("admin"), false);

  const account = encodeURIComponent(me.id);
  const places = await json(await get(origin, "/me/places?account=" + account, cookie), 200);
  assert.ok(Array.isArray(places));
  assert.ok(places.some(place => place?.id === placeId), "The configured merchant session does not own the configured listing.");

  const route = `/places/${placeId}/owner-reviews?account=${account}`;
  const response = await get(origin, route, cookie);
  const cache = (response.headers.get("cache-control") ?? "").toLowerCase().split(",").map(x => x.trim());
  assert.ok(cache.includes("private") && cache.includes("no-store"), "Owner-review response must be private and no-store.");
  const payload = await json(response, 200);
  assert.deepEqual(Object.keys(payload).sort(), ["items", "nextAfter"].sort());
  assert.ok(Array.isArray(payload.items));
  assert.ok(payload.nextAfter === null || typeof payload.nextAfter === "string");
  // Older APIs omit reviewVersion on the whole page. A partially upgraded
  // page must not silently downgrade individual reviews to unguarded writes.
  const fields = ["id", "rating", "body", "owner_reply", "owner_replied_at", "created_at", "author", "mine"];
  const versioned = Object.hasOwn(payload.items[0] ?? {}, "reviewVersion");
  if (versioned) fields.push("reviewVersion");
  fields.sort();
  for (const item of payload.items) {
    assert.ok(item && typeof item === "object" && !Array.isArray(item));
    assert.deepEqual(Object.keys(item).sort(), fields);
    if (versioned) assert.ok(typeof item.reviewVersion === "string" && /^[a-f0-9]{64}$/.test(item.reviewVersion),
      "Invalid owner review version.");
    assert.match(item.id, uuid);
    assert.ok(Number.isInteger(item.rating) && item.rating >= 1 && item.rating <= 5);
    assert.ok(item.body === null || typeof item.body === "string");
    assert.ok(item.owner_reply === null || typeof item.owner_reply === "string");
    assert.ok(item.owner_replied_at === null || typeof item.owner_replied_at === "string");
    assert.ok(typeof item.created_at === "string" && Number.isFinite(Date.parse(item.created_at)));
    assert.ok(typeof item.author === "string");
    assert.equal(typeof item.mine, "boolean");
  }

  // Prove the exact account guard without signing in, signing out, or writing data.
  const wrongAccount = me.id.toLowerCase() === "00000000-0000-4000-8000-000000000001"
    ? "00000000-0000-4000-8000-000000000002"
    : "00000000-0000-4000-8000-000000000001";
  const refusal = await json(
    await get(origin, `/places/${placeId}/owner-reviews?account=${wrongAccount}`, cookie),
    409,
  );
  assert.deepEqual(refusal, { error: "Session modifiée" });

  await verifyRelease(origin, "after");
  console.log(`PASS ${origin}: API ${expectedApiSha}, existing merchant identity, ownership, owner-reviews page, private cache and wrong-account refusal.`);
}

console.log("PASS existing-session owner-review verification completed with GET only; no login, logout, or write was attempted.");
