import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";

const origin = new URL(process.env.QMAPS_TEST_ORIGIN || "http://127.0.0.1:3102");
assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use the isolated local API");
assert.ok(["http:", "https:"].includes(origin.protocol));
const adminToken = process.env.QMAPS_TEST_CLAIMS_ADMIN_TOKEN;
assert.ok(/^[A-Za-z0-9_-]{43}$/.test(adminToken ?? ""), "Local claim fixture admin session required");

const fixture = (suffix) => `f3000000-0000-4000-8000-00000000${suffix}`;
const admin = { user_id: fixture("0010"), token: adminToken };
// A separate seeded account, not the owner used by the existing claim fixtures.
const secondAdminToken = process.env.QMAPS_TEST_CLAIMS_OTHER_ADMIN_TOKEN;
assert.ok(secondAdminToken === undefined || (/^[A-Za-z0-9_-]{43}$/.test(secondAdminToken) && secondAdminToken !== adminToken),
  "A separate local reviewer session is required when requested");
const otherAdmin = secondAdminToken && { user_id: fixture("0014"), token: secondAdminToken };
const place = (suffix) => `/v1/places/${fixture(suffix)}`;
const claim = (suffix) => `${place(suffix)}/claim`;
const profile = (suffix) => `${place(suffix)}/profile`;
const queuePath = "/v1/console/claims";
const inAccount = (path, member) => `${path}?account=${member.user_id}`;
const action = (id, decision) => `${queuePath}/${id}/${decision}`;
const receiptPath = (id) => `${queuePath}/${id}`;
const submissionReceipt = (suffix, member, requestId) => `${inAccount(claim(suffix) + "/receipt", member)}&requestId=${requestId}`;

async function request(path, { method = "GET", member, data, browser = false,
  originHeader = "https://qmaps.ca", status = 200, } = {}) {
  const headers = {};
  if (browser) {
    path = path.replace("/v1/", "/v1/browser/");
    headers.Origin = originHeader;
  }
  if (member?.token) {
    if (browser) headers.Cookie = `__Host-qmaps_session=${member.token}`;
    else headers.Authorization = `Bearer ${member.token}`;
  }
  if (data !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(new URL(path, origin), {
    method, headers, redirect: "error", signal: AbortSignal.timeout(12_000),
    body: data === undefined || Buffer.isBuffer(data) ? data : JSON.stringify(data),
  });
  const expected = Array.isArray(status) ? status : [status];
  assert.ok(expected.includes(response.status), `${method} ${path}: expected ${expected.join(" / ")}, got ${response.status}`);
  const cacheDirectives = (response.headers.get("cache-control") ?? "").split(",").map(value => value.trim());
  assert.ok(cacheDirectives.includes("no-store"), "Claim responses must not be cached");
  if (method === "GET" && /^\/v1\/(?:browser\/)?console\/claims\/[a-f0-9-]{36}(?:\?|$)/.test(path)) {
    assert.ok(cacheDirectives.includes("private"), "Individual decision receipts must be private even on refusal");
  }
  if (method === "GET" && /^\/v1\/(?:browser\/)?me\/claims(?:\?|$)/.test(path)) {
    assert.ok(cacheDirectives.includes("private"), "Claim history must be private even on refusal");
  }
  if (method === "GET" && /^\/v1\/(?:browser\/)?places\/[a-f0-9-]{36}\/claim\/receipt(?:\?|$)/.test(path)) {
    assert.ok(cacheDirectives.includes("private"), "Submission receipts must be private even on refusal");
  }
  return { status: response.status, data: await response.json() };
}

const data = async (path, options) => (await request(path, options)).data;
const post = (path, member, payload, options = {}) =>
  request(inAccount(path, member), { method: "POST", member, data: payload, ...options });
const state = async (suffix, member, options = {}) => {
  const { claimId, ...value } = await data(inAccount(claim(suffix), member), { member, ...options });
  if (value.status === "pending") assert.match(claimId, /^[a-f0-9-]{36}$/);
  else assert.equal(claimId, undefined);
  return value;
};
const owns = async (member, suffix) =>
  (await data("/v1/me/places", { member })).some(({ id }) => id === fixture(suffix));
const versions = new Map();
const review = (id, decision, options = {}) => {
  const reviewVersion = versions.get(id);
  assert.match(reviewVersion, /^[a-f0-9]{64}$/);
  return post(action(id, decision), admin, { confirmed: { reviewVersion } }, options);
};
const queue = async (options = {}) => {
  const rows = await data(inAccount(queuePath, admin), { member: admin, ...options });
  for (const row of rows) versions.set(row.id, row.reviewVersion);
  return rows;
};
const fieldSet = ["approvalAvailable", "contactName", "createdAt", "email", "id", "message", "placeId", "placeName", "reviewVersion"];
async function receipt(id, expected, { member = admin, browser = false, bindAccount = true } = {}) {
  const path = receiptPath(id);
  const value = await data(bindAccount ? inAccount(path, member) : path, { member, browser });
  assert.ok(value && Object.keys(value).sort().join(",") === "attributionConfirmed,decidedByViewer,id,status",
    "The decision receipt must not contain claimant details or either account identity");
  assert.deepEqual(value, { id, ...expected });
}

const handle = `claims-ci-${randomBytes(6).toString("hex")}`;
const password = randomBytes(24).toString("base64url");
const first = await data("/v1/accounts/register", {
  method: "POST", data: { handle: `${handle}-a`, password }, status: 201,
});
const second = await data("/v1/accounts/register", {
  method: "POST", data: { handle: `${handle}-b`, password }, status: 201,
});
const primary = {
  contactName: "Élodie de recette", email: "qa-claimant-a@example.invalid",
  message: "Private claim verification details A, avec 🧰",
};
const rival = {
  contactName: "QA claimant B", email: "qa-claimant-b@example.invalid",
  message: "Private claim verification details B",
};

const initialPlace = await data(place("0001"));
assert.equal(initialPlace.claimable, true);
assert.equal(initialPlace.storefront_action, null);
assert.equal((await data(place("0001"), { browser: true })).storefront_action, null);
assert.deepEqual(initialPlace.attributes?.qmaps_directory_import, {
  source: "rbq", licence: "CC-BY-4.0", external_id: "RBQ-claim-1",
});
assert.equal(await owns(first, "0001"), false);
assert.equal(await owns(second, "0001"), false);
await request(claim("0001"), { status: 401 });
await request(claim("0001"), { method: "POST", data: primary, status: 401 });
await request(claim("0001"), { browser: true, status: 401 });
await request(queuePath, { status: 401 });
await request(inAccount(queuePath, first), { member: first, status: 403 });
await request(inAccount(queuePath, first), { member: admin, status: 409 });
await request(inAccount(claim("0001"), first), { member: second, status: 409 });
await request(inAccount(claim("0001"), first), { method: "POST", member: second, data: rival, status: 409 });
assert.deepEqual(await state("0001", first), { status: "none" });

const [wireStart, wireEnd] = JSON.stringify({ ...primary, message: "Private verification details �" }).split("�");
const invalidWireClaim = Buffer.concat([Buffer.from(wireStart), Buffer.from([0xff]), Buffer.from(wireEnd)]);
for (const browser of [false, true]) {
  const invalidRequestId = randomUUID();
  for (const [field, value] of Object.entries({
    contactName: "Élodie\uD800", email: "recette\uDFFF@example.invalid",
    message: "Private verification details \uD800",
  })) {
    assert.deepEqual((await post(claim("0001"), first, {
      ...primary, [field]: value, requestId: invalidRequestId,
    }, { browser, status: 400 })).data, { error: "Champ invalide: " + field });
  }
  assert.deepEqual((await post(claim("0001"), first, invalidWireClaim, { browser, status: 400 })).data,
    { error: "JSON invalide" });
  await request(submissionReceipt("0001", first, invalidRequestId), { member: first, browser, status: 404 });
}

for (const invalid of [
  { contactName: "   " }, { contactName: "a".repeat(121) }, { contactName: "A\0B" }, { email: "not.an.email" },
  { email: `${"a".repeat(250)}@x.com` }, { message: "    12345678901    " },
  { message: "a".repeat(1001) },
]) {
  await post(claim("0001"), first, { ...primary, ...invalid }, { status: 400 });
}
await post(claim("0001"), first, primary, { browser: true, originHeader: "https://example.invalid", status: 403 });
assert.deepEqual(await state("0001", first), { status: "none" });
assert.deepEqual((await post(claim("0001"), first, {
  ...primary, userId: second.user_id, placeId: fixture("0002"), status: "approved",
})).data, { status: "pending" });
for (const browser of [false, true]) {
  assert.deepEqual((await post(claim("0001"), first, {
    contactName: "  " + primary.contactName, email: primary.email + "  ", message: "  " + primary.message + "  ",
  }, { browser })).data, { status: "pending" });
  for (const changed of [{ contactName: "Different claimant name" }, { email: "different@example.invalid" },
    { message: "Different claim details must not be acknowledged" }]) {
    assert.deepEqual((await post(claim("0001"), first, { ...primary, ...changed }, { browser, status: 409 })).data,
      { code: "claim_submission_conflict", error: "La demande n’est plus disponible" });
  }
}
assert.deepEqual(await state("0001", first, { browser: true }), { status: "pending" });
assert.deepEqual(await state("0001", second), { status: "none" });
assert.deepEqual(await state("0002", first), { status: "none" });
assert.equal(await owns(first, "0001"), false);
assert.deepEqual(await data(place("0001")), initialPlace);

const requestsBeforeRival = (await queue({ browser: true })).filter(({ placeId }) => placeId === fixture("0001"));
assert.equal(requestsBeforeRival.length, 1, "Idempotent retry must leave one request");
const [firstRequest] = requestsBeforeRival;
assert.deepEqual(Object.keys(firstRequest).sort(), fieldSet);
assert.equal(firstRequest.placeName, initialPlace.name);
assert.equal(firstRequest.approvalAvailable, true);
assert.deepEqual((await queue()).find(({ id }) => id === firstRequest.id), firstRequest);
assert.equal(firstRequest.contactName, primary.contactName);
assert.equal(firstRequest.email, primary.email);
assert.equal(firstRequest.message, primary.message);
assert.ok(Number.isFinite(Date.parse(firstRequest.createdAt)));
console.log("QMAPS legacy claim retries confirm only identical details; changed details conflict without mutation.");

const pendingReceipt = { status: "pending", decidedByViewer: false, attributionConfirmed: false };
await receipt(firstRequest.id, pendingReceipt, { bindAccount: false });
await receipt(firstRequest.id, pendingReceipt, { browser: true });
await request(receiptPath(firstRequest.id), { status: 401 });
await request(receiptPath(firstRequest.id), { status: 401, browser: true });
await request(inAccount(receiptPath(firstRequest.id), first), { member: first, status: 403 });
await request(inAccount(receiptPath(firstRequest.id), second), { member: admin, browser: true, status: 409 });
await request(inAccount(receiptPath(fixture("0099")), admin), { member: admin, status: 404 });

await post(action(firstRequest.id, "approve"), second, { confirmed: true }, { status: 403 });
await request(inAccount(action(firstRequest.id, "reject"), first), {
  member: admin, method: "POST", data: { confirmed: true }, status: 409,
});
for (const confirmation of [false, true, "true", undefined, {}, { reviewVersion: "a".repeat(63) },
  { reviewVersion: firstRequest.reviewVersion, extra: true }]) {
  await post(action(firstRequest.id, "approve"), admin, { confirmed: confirmation }, { status: 400 });
  await post(action(firstRequest.id, "reject"), admin, { confirmed: confirmation }, { status: 400 });
}
assert.equal(await owns(first, "0001"), false);
assert.deepEqual(await state("0001", first), { status: "pending" });

// This separate, eligible claim must not be closed by the race on place 0001.
assert.deepEqual((await post(claim("0003"), second, rival)).data, { status: "pending" });
const unrelatedClaim = (await queue()).find(({ placeId, email }) => placeId === fixture("0003") && email === rival.email);
assert.ok(unrelatedClaim?.id);
assert.deepEqual((await post(claim("0001"), second, rival, { browser: true })).data, { status: "pending" });
const secondRequest = (await queue()).find(({ placeId, email }) => placeId === fixture("0001") && email === rival.email);
assert.ok(secondRequest?.id);
const decisions = await Promise.all([
  review(firstRequest.id, "approve", { status: [200, 409] }),
  review(secondRequest.id, "approve", { browser: true, status: [200, 409] }),
]);
assert.deepEqual(decisions.map(({ status }) => status).sort(), [200, 409]);
const states = await Promise.all([state("0001", first), state("0001", second)]);
const winner = decisions.findIndex(({ status }) => status === 200);
assert.deepEqual(decisions[winner].data, { status: "approved" });
assert.equal(states[winner].status, "approved");
assert.ok(["pending", "rejected"].includes(states[1 - winner].status));
assert.deepEqual(await Promise.all([owns(first, "0001"), owns(second, "0001")]), [winner === 0, winner === 1]);
const ownerSession = [first, second][winner];
const otherSession = [first, second][1 - winner];
assert.ok((await data(inAccount("/v1/me/places", ownerSession), { member: ownerSession, browser: true }))
  .some(({ id }) => id === fixture("0001")));
await request(inAccount("/v1/me/places", ownerSession), { member: otherSession, browser: true, status: 409 });
const winningRequest = [firstRequest, secondRequest][winner];
const losingRequest = [firstRequest, secondRequest][1 - winner];
const approvedReceipt = { status: "approved", decidedByViewer: true, attributionConfirmed: true };
await receipt(winningRequest.id, approvedReceipt);
await receipt(winningRequest.id, approvedReceipt, { browser: true });
await receipt(losingRequest.id, { status: "superseded", decidedByViewer: false, attributionConfirmed: false }, { browser: true });
if (otherAdmin) {
  await receipt(winningRequest.id, { ...approvedReceipt, decidedByViewer: false }, { member: otherAdmin, browser: true });
  await request(inAccount(receiptPath(winningRequest.id), admin), { member: otherAdmin, status: 409 });
}
assert.deepEqual((await review(winningRequest.id, "approve")).data, { status: "approved" });
await review(winningRequest.id, "reject", { status: 409 });
await review(losingRequest.id, "approve", { status: 409 });
const queueAfterAssignment = await queue({ browser: true });
const losingClaimEvidence = {
  native: states[1 - winner],
  browser: await state("0001", otherSession, { browser: true }),
  inAdminQueue: queueAfterAssignment.some(({ id }) => id === losingRequest.id),
  laterExplicitReject: (await review(losingRequest.id, "reject", { browser: true, status: [200, 409] })).status,
};
assert.deepEqual(await state("0003", second), { status: "pending" });
assert.deepEqual(queueAfterAssignment.find(({ id }) => id === unrelatedClaim.id), unrelatedClaim);
const approvedPlace = await data(place("0001"), { browser: true });
assert.deepEqual(approvedPlace, { ...initialPlace, claimable: false, can_block: true });
// The session can change between reading an approval and refreshing its listing.
// The public link remains usable without a session when no account is specified.
for (const browser of [true, false]) {
  const detail = place("0001");
  const bound = inAccount(detail, ownerSession);
  assert.deepEqual(await data(bound, { browser, member: otherSession, status: 409 }), { error: "Session modifiée" });
  assert.deepEqual(await data(bound, { browser, status: 401 }), { error: "Connexion requise" });
  for (const ambiguous of [detail + "?account=", detail + "?account=invalid",
    bound + "&account=" + ownerSession.user_id, bound + "&account=" + otherSession.user_id]) {
    assert.deepEqual(await data(ambiguous, { browser, member: ownerSession, status: 400 }),
      { error: "Compte de lecture invalide" });
  }
  assert.deepEqual(await data(bound, { browser, member: ownerSession }), { ...approvedPlace, can_block: false });
  assert.deepEqual(await data(inAccount(detail, otherSession), { browser, member: otherSession }), approvedPlace);
  assert.deepEqual(await data(detail, { browser }), approvedPlace);
}
for (const member of [undefined, first, second]) {
  const publicPlace = await data(place("0001"), { member });
  for (const key of ["owner_user_id", "ownerId", "claim", "claim_status", "approvalAvailable", "contactName", "createdAt", "email", "message"]) {
    assert.equal(Object.hasOwn(publicPlace, key), false, `Public place must not expose ${key}`);
  }
  for (const field of [...Object.values(primary), ...Object.values(rival), first.user_id, second.user_id]) {
    assert.equal(JSON.stringify(publicPlace).includes(field), false, "Public place leaked private verification data");
  }
}

const duplicate = await Promise.all([post(claim("0002"), second, rival), post(claim("0002"), second, rival)]);
assert.deepEqual(duplicate.map(({ data }) => data), [{ status: "pending" }, { status: "pending" }]);
const forRejection = (await queue()).filter(({ placeId }) => placeId === fixture("0002"));
assert.equal(forRejection.length, 1, "Simultaneous submissions must leave one pending request");
assert.deepEqual((await review(forRejection[0].id, "reject", { browser: true })).data, { status: "rejected" });
assert.deepEqual((await review(forRejection[0].id, "reject")).data, { status: "rejected" });
const rejectedReceipt = { status: "rejected", decidedByViewer: true, attributionConfirmed: false };
await receipt(forRejection[0].id, rejectedReceipt, { browser: true });
if (otherAdmin) await receipt(forRejection[0].id, { ...rejectedReceipt, decidedByViewer: false }, { member: otherAdmin });
assert.deepEqual(await state("0002", second), { status: "rejected" });
assert.deepEqual(await state("0002", first), { status: "none" });
assert.equal((await data(place("0002"))).claimable, true);
assert.equal(await owns(second, "0002"), false);
assert.equal((await queue()).some(({ id }) => id === forRejection[0].id), false);

await post(claim("0003"), admin, primary);
const self = (await queue()).find(({ placeId, email }) => placeId === fixture("0003") && email === primary.email);
assert.ok(self?.id);
assert.equal(self.approvalAvailable, false);
await review(self.id, "approve", { status: 403 });
assert.deepEqual(await state("0003", admin), { status: "pending" });
assert.equal(await owns(admin, "0003"), false);

// Only published announcements, not a shop action or draft, reach either
// version of the public storefront API. The seeded posts share a timestamp.
const listingPosts = place("0004") + "/posts";
const expectedPosts = [
  { id: fixture("0021"), title: "Actualité QA récente", body: "Deuxième publication.", link_url: "https://example.invalid/menu-du-jour" },
  { id: fixture("0020"), title: "Actualité QA précédente", body: "Première publication.", link_url: null },
];
assert.deepEqual(await data(listingPosts), expectedPosts);
assert.deepEqual(await data(listingPosts, { browser: true }), expectedPosts);

const alreadyOwned = await data(place("0004"));
assert.equal(alreadyOwned.claimable, false);
const storefrontAction = {
  title: "Bouton boutique QA", body: "Ce bouton n’est pas une actualité.", link_url: "https://example.invalid/store",
};
assert.deepEqual(alreadyOwned.storefront_action, storefrontAction);
assert.deepEqual((await data(place("0004"), { browser: true })).storefront_action, storefrontAction);
const occupied = (await queue()).find(({ id }) => id === fixture("0011"));
assert.equal(occupied?.placeId, fixture("0004"));
assert.equal(occupied.approvalAvailable, false);
await review(fixture("0011"), "approve", { status: 409 });
assert.deepEqual(await data(place("0004")), alreadyOwned);
assert.equal(await owns(admin, "0004"), false);
await post(claim("0004"), second, rival, { status: 409 });

// The old approval is still part of this applicant's history, but it must not
// stand in for the merchant access that is now held by a different account.
const historicalNative = await state("0004", admin);
const historicalBrowser = await state("0004", admin, { browser: true });
assert.equal(historicalNative.status, "approved");
assert.equal(historicalBrowser.status, "approved");
await request(inAccount(claim("0004"), admin), { member: first, browser: true, status: 409 });
assert.deepEqual(await state("0004", first), { status: "none" });
assert.equal((await data(inAccount("/v1/me/places", admin), { member: admin, browser: true }))
  .some(({ id }) => id === fixture("0004")), false);
await request(inAccount(profile("0004"), admin), { member: admin, status: 404 });
await request(inAccount(profile("0004"), admin), { member: admin, browser: true, status: 404 });
assert.equal((await data(inAccount(profile("0001"), ownerSession), { member: ownerSession })).id, fixture("0001"));
assert.deepEqual({
  historicalNative, historicalBrowser,
  currentNative: states[winner], currentBrowser: await state("0001", ownerSession, { browser: true }),
}, {
  historicalNative: { status: "approved", managementAvailable: false },
  historicalBrowser: { status: "approved", managementAvailable: false },
  currentNative: { status: "approved", managementAvailable: true },
  currentBrowser: { status: "approved", managementAvailable: true },
}, "Historical approval must be distinct from confirmed current management on both transports");

await request(place("0005"), { status: 404 });
await request(inAccount(claim("0005"), first), { member: first, status: 404 });
await post(claim("0005"), first, primary, { status: 404 });
const inactiveClaimId = fixture("0016");
const inactiveClaim = (await queue()).find(({ id }) => id === inactiveClaimId);
assert.equal(inactiveClaim?.placeId, fixture("0005"));
assert.equal(inactiveClaim.approvalAvailable, false);
assert.deepEqual((await queue({ browser: true })).find(({ id }) => id === inactiveClaimId), inactiveClaim);
await receipt(inactiveClaimId, pendingReceipt);
await review(inactiveClaimId, "approve", { status: 409 });
await receipt(inactiveClaimId, pendingReceipt);
assert.deepEqual((await review(inactiveClaimId, "reject", { browser: true })).data, { status: "rejected" });
await receipt(inactiveClaimId, rejectedReceipt);
assert.equal((await queue()).some(({ id }) => id === inactiveClaimId), false);
assert.equal((await data(place("0006"))).claimable, false);
await post(claim("0006"), first, primary, { status: 409 });

for (const suffix of ["0030", "0034"]) {
  for (const browser of [false, true]) {
    assert.equal((await data(place(suffix), { browser })).claimable, false);
    await request("/v1/directory/" + fixture(suffix), { browser, status: 404 });
    await request(inAccount(claim(suffix), first), { member: first, browser, status: 404 });
    await request(claim(suffix), { member: first, browser, status: 404 });
    await post(claim(suffix), first, primary, { browser, status: 404 });
    const closedAttempt = randomUUID();
    await post(claim(suffix), first, { ...primary, requestId: closedAttempt }, { browser, status: 404 });
    await request(submissionReceipt(suffix, first, closedAttempt), { member: first, browser, status: 404 });
  }
  assert.equal((await queue()).some(({ placeId }) => placeId === fixture(suffix)), false);
}

for (const suffix of ["1", "2", "3"]) {
  const example = `/v1/places/a9bf0001-0000-4000-8000-00000000000${suffix}`;
  assert.equal((await data(example)).claimable, false);
  await post(example + "/claim", first, primary, { status: 409 });
}

assert.deepEqual(losingClaimEvidence, {
  native: { status: "rejected", reason: "superseded" },
  browser: { status: "rejected", reason: "superseded" },
  inAdminQueue: false,
  laterExplicitReject: 409,
}, "The competing claimant must get a terminal result and no longer be waiting in the admin queue");

const requestId = randomUUID();
const keyedAttempt = { ...rival, message: `${rival.message} — reçu �`, requestId };
const receiptFor = (status, requestId) => ({ status, requestId });
const pendingAt = async (suffix, email) => (await queue()).filter(row => row.placeId === fixture(suffix) && row.email === email);
const sent = (await post(claim("0002"), second, keyedAttempt, { browser: true })).data;
// PostgreSQL would serialize an unpaired surrogate as the same literal
// replacement character. A malformed replay must never confirm this attempt.
const malformedReplay = { ...keyedAttempt, message: keyedAttempt.message.replace("�", "\uD800") };
assert.deepEqual((await post(claim("0002"), second, malformedReplay, { status: 400 })).data,
  { error: "Champ invalide: message" });
// The transaction has committed, but a claimant may not have received the POST
// response. Read the exact attempt with no replay and no private form fields.
assert.deepEqual(await data(submissionReceipt("0002", second, requestId), { member: second, browser: true }),
  receiptFor("pending", requestId));
assert.deepEqual(await data(submissionReceipt("0002", second, requestId.toUpperCase()), { member: second }),
  receiptFor("pending", requestId));
assert.deepEqual(await state("0002", second), { status: "pending" }, "The existing aggregate status remains unchanged");
await request(submissionReceipt("0002", second, requestId), { browser: true, status: 401 });
await request(submissionReceipt("0002", second, requestId), { member: first, browser: true, status: 409 });
for (const [suffix, member, key] of [["0002", first, requestId], ["0002", admin, requestId],
  ["0003", second, requestId], ["0099", second, requestId], ["0002", second, randomUUID()]]) {
  assert.deepEqual(await data(submissionReceipt(suffix, member, key), { member, status: 404 }),
    { error: "Demande introuvable" });
}
const submissionPath = claim("0002") + "/receipt";
for (const path of [submissionPath, submissionPath + "?requestId=" + requestId,
  submissionPath + "?account=invalid&requestId=" + requestId,
  inAccount(submissionPath, second), submissionReceipt("0002", second, "incorrect"),
  submissionReceipt("0002", second, requestId) + "&requestId=" + requestId,
  submissionReceipt("0002", second, requestId) + "&account=" + second.user_id]) {
  await request(path, { member: second, status: 400 });
}
const keyedQueue = await pendingAt("0002", rival.email);
assert.equal(keyedQueue.length, 1);
assert.deepEqual(Object.keys(keyedQueue[0]).sort(), fieldSet, "The admin queue must not expose the attempt key");
assert.equal(keyedQueue[0].message, keyedAttempt.message);
console.log("QMAPS claim receipts: malformed Unicode is refused without a receipt and valid Unicode is preserved exactly.");
await review(keyedQueue[0].id, "reject");
await receipt(keyedQueue[0].id, rejectedReceipt);

// Do not assert the first receipt shape until the late duplicate has actually
// run. An old API ignored the key and reopened the manually refused request.
const replayed = (await post(claim("0002"), second, keyedAttempt)).data;
const afterLateReplay = await pendingAt("0002", rival.email);
assert.deepEqual({ sent, replayed, pendingAfterLateReplay: afterLateReplay.length }, {
  sent: receiptFor("pending", requestId), replayed: receiptFor("rejected", requestId), pendingAfterLateReplay: 0,
}, "An exact late retry must report the terminal attempt without opening a new request");
assert.deepEqual(await state("0002", second), { status: "rejected" });
assert.deepEqual(await state("0002", first), { status: "none" });
await post(claim("0002"), second, { ...keyedAttempt, message: "Different details under the original submission key." }, { status: 409 });
await request(inAccount(claim("0002"), second), { method: "POST", member: first, data: keyedAttempt, browser: true, status: 409 });
await post(claim("0002"), second, { ...keyedAttempt, requestId: "f3000000-0000-1000-8000-000000000099" }, { status: 400 });
assert.equal((await pendingAt("0002", rival.email)).length, 0);

const newKey = randomUUID();
const newAttempt = { ...rival, message: "New application sent after a manually refused request.", requestId: newKey };
const simultaneous = await Promise.all([
  post(claim("0002"), second, newAttempt),
  post(claim("0002"), second, newAttempt, { browser: true }),
]);
assert.deepEqual(simultaneous.map(({ data }) => data), [receiptFor("pending", newKey), receiptFor("pending", newKey)]);
const nextQueue = await pendingAt("0002", rival.email);
assert.equal(nextQueue.length, 1, "Concurrent native/browser deliveries must create one request");
assert.notEqual(nextQueue[0].id, keyedQueue[0].id, "A deliberate new key is a new submission after refusal");
assert.equal(nextQueue[0].message, newAttempt.message);
assert.deepEqual(await data(submissionReceipt("0002", second, requestId), { member: second }), receiptFor("rejected", requestId));
assert.deepEqual(await data(submissionReceipt("0002", second, newKey), { member: second }), receiptFor("pending", newKey));
assert.deepEqual((await post(claim("0002"), second, keyedAttempt, { browser: true })).data, receiptFor("rejected", requestId));
assert.deepEqual((await post(claim("0002"), second, { ...newAttempt, requestId: randomUUID() }, { browser: true, status: 409 })).data,
  { code: "claim_submission_conflict", error: "La demande n’est plus disponible" });
assert.deepEqual(await state("0002", second, { browser: true }), { status: "pending" });

// The UUID is not a global lookup capability. Reusing it from a different
// authenticated account or for another listing cannot read the prior rejection.
const separateAttempt = { ...primary, requestId };
assert.deepEqual((await post(claim("0002"), first, separateAttempt, { browser: true })).data, receiptFor("pending", requestId));
const otherPlaceAttempt = { ...separateAttempt, message: "Independent claim on another listing with the same request key." };
assert.deepEqual((await post(claim("0003"), first, otherPlaceAttempt)).data, receiptFor("pending", requestId));
assert.equal((await pendingAt("0002", primary.email)).length, 1);
assert.equal((await pendingAt("0003", primary.email)).filter(({ message }) => message === otherPlaceAttempt.message).length, 1);
assert.equal((await pendingAt("0002", rival.email)).length, 1);

const ownHistory = "/v1/me/claims";
assert.equal((await data("/v1/me", { member: first })).claim_history_available, true);
await request(ownHistory, { browser: true, status: 401 });
await request(ownHistory, { member: first, status: 400 });
await request(inAccount(ownHistory, second), { member: first, browser: true, status: 409 });
await request(inAccount(ownHistory, first) + "&after=unknown", { member: first, status: 400 });
await request(inAccount(ownHistory, first) + "&after=" + fixture("0002") + "&after=" + fixture("0003"),
  { member: first, status: 400 });
// An approval can outlive management. Only the current holder should get
// the shortcut, whether the history is read from the browser or native API.
async function readHistory(member) {
  const path = inAccount(ownHistory, member);
  const history = await data(path, { member });
  assert.deepEqual(await data(path, { member, browser: true }), history);
  const expected = member === admin ? fixture("0004") : fixture("0001");
  const item = history.items.find(row => row.placeId === expected);
  assert.ok(item);
  assert.equal(item.status, member === otherSession ? "superseded" : "approved");
  assert.equal(item.managementAvailable, member === ownerSession ? true : undefined);
  assert.deepEqual(Object.keys(item).sort(), member === ownerSession
    ? ["createdAt", "managementAvailable", "name", "placeId", "status"]
    : ["createdAt", "name", "placeId", "status"]);
  return history;
}
const historyA = await readHistory(first);
await readHistory(second);
assert.equal(historyA.nextAfter, null);
assert.deepEqual(historyA.items.map(item => item.placeId), [fixture("0001"), fixture("0002"), fixture("0003")]);
for (const item of historyA.items) {
  if (item.placeId !== fixture("0001"))
    assert.deepEqual(Object.keys(item).sort(), ["createdAt", "name", "placeId", "status"]);
  assert.ok(Number.isFinite(Date.parse(item.createdAt)));
}
const decisionA = await state("0001", first);
assert.equal(historyA.items[0].status, decisionA.reason === "superseded" ? "superseded" : decisionA.status);
assert.deepEqual(await data(inAccount(ownHistory, first) + "&after=" + fixture("0002"), { member: first }),
  { items: historyA.items.slice(2), nextAfter: null });
const adminHistory = await readHistory(admin);
assert.ok(adminHistory.items.every(item => item.placeId === fixture("0003") || item.placeId === fixture("0004")),
  "An administrator sees only their own claims on the member endpoint");
console.log("QMAPS account-scoped claim history: native/browser, cursor, private projection verified");

await review(nextQueue[0].id, "approve");
assert.deepEqual(await data(submissionReceipt("0002", second, newKey), { member: second }), receiptFor("approved", newKey));
assert.deepEqual(await data(submissionReceipt("0002", second, requestId), { member: second }), receiptFor("rejected", requestId));
assert.deepEqual(await data(submissionReceipt("0002", first, requestId), { member: first }),
  { ...receiptFor("rejected", requestId), reason: "superseded" });
assert.deepEqual(await data(submissionReceipt("0003", first, requestId), { member: first }), receiptFor("pending", requestId));
console.log("QMAPS private exact submission receipts: no replay, native/browser, terminal states and scoped lookup verified");

console.log("QMAPS native and browser claim authenticity, private decision receipts, concurrent approval and keyed rejection replay verified");

for (const browser of [false, true]) {
  assert.equal((await data(place("0031"), { browser })).claimable, true);
}

const asciiJson = value => Buffer.from(JSON.stringify(value).replace(/[\u0080-\uFFFF]/g,
  unit => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0")));
// Use supplementary characters at all three field limits. Escaping the
// surrogate pairs expands this same form past the default 16 KiB JSON cap.
const fullContact = {
  contactName: "🌲".repeat(120),
  email: "𐐨".repeat(54) + "@" + ("𐐨".repeat(47) + ".").repeat(4) + "invalid",
  message: "🍁".repeat(1000),
};
const temporaryAttempt = randomUUID();
const fullAttempt = { ...fullContact, requestId: temporaryAttempt };
const escapedAttempt = asciiJson(fullAttempt);
assert.deepEqual(JSON.parse(escapedAttempt.toString()), fullAttempt);
assert.ok(asciiJson(fullContact).length > 16 * 1024);
const atLimit = Buffer.from(escapedAttempt.toString().padEnd(18 * 1024));
await post(claim("0031"), first, Buffer.concat([atLimit, Buffer.from(" ")]), { status: 413 });
await request(submissionReceipt("0031", first, temporaryAttempt), { member: first, status: 404 });

assert.deepEqual((await post(claim("0031"), first, escapedAttempt, { browser: true })).data,
  receiptFor("pending", temporaryAttempt));
for (const form of [fullAttempt, atLimit]) {
  assert.deepEqual((await post(claim("0031"), first, form)).data, receiptFor("pending", temporaryAttempt));
}
assert.deepEqual((await post(claim("0031"), first, asciiJson(fullContact))).data, { status: "pending" });
await post(claim("0031"), first, asciiJson({ ...fullAttempt, message: fullContact.message + "x" }), { status: 400 });
await post(claim("0031"), first, asciiJson({ ...fullAttempt, message: "🍂".repeat(1000) }), { status: 409 });
const matches = await pendingAt("0031", fullContact.email);
assert.equal(matches.length, 1);
const [temporaryClaim] = matches;
assert.equal(temporaryClaim.contactName, fullContact.contactName);
assert.equal(temporaryClaim.message, fullContact.message);
console.log("QMAPS claim JSON preserves one complete request across escaped and direct submissions.");
assert.equal(temporaryClaim.approvalAvailable, true);
assert.deepEqual((await review(temporaryClaim.id, "approve")).data, { status: "approved" });
assert.deepEqual(await data(submissionReceipt("0031", first, temporaryAttempt), { member: first }),
  { status: "approved", requestId: temporaryAttempt });

const approvedProfilePath = inAccount(profile("0031"), first);
const readApprovedProfile = () => data(approvedProfilePath, { member: first, browser: true });
const saveApprovedProfile = (profile, status = 200) =>
  data(approvedProfilePath, { member: first, browser: true, method: "PUT", data: profile, status });
const initialApprovedProfile = await readApprovedProfile();
const initialRevision = { name: initialApprovedProfile.name, description: initialApprovedProfile.description };
const utf8Profile = { name: "🌲".repeat(512), description: "🌲".repeat(2000) };
assert.deepEqual(await saveApprovedProfile({ ...utf8Profile, expected: initialRevision }), { id: fixture("0031"), ...utf8Profile });

const nextProfile = { name: "🍁".repeat(512), description: "🍁".repeat(2000) };
const profileChange = { ...nextProfile, expected: utf8Profile };
const escapedProfile = asciiJson(profileChange);
assert.deepEqual(JSON.parse(escapedProfile.toString("utf8")), profileChange);
assert.ok(escapedProfile.byteLength > 32 * 1024);
assert.deepEqual(await saveApprovedProfile(escapedProfile), { id: fixture("0031"), ...nextProfile });
await saveApprovedProfile(escapedProfile, 409);
await saveApprovedProfile(asciiJson({ description: nextProfile.description + "x", expected: nextProfile }), 400);
assert.deepEqual(await readApprovedProfile(), { id: fixture("0031"), ...nextProfile });
console.log("QMAPS approved owner profile accepts direct and escaped JSON at its character limits and preserves version checks.");

const addressPath = inAccount(place("0031") + "/address", first);
const readAddress = (browser = true) => data(addressPath, { member: first, browser });
const saveAddress = (input, status = 200, browser = true) =>
  data(addressPath, { member: first, browser, method: "PUT", data: input, status });
const initialAddress = await readAddress();
const addressFields = ({ address, city, region, postal_code }) => ({ address, city, region, postal_code });
const beforeAddress = addressFields(initialAddress);
const maxAddress = symbol => ({
  address: symbol.repeat(300), city: symbol.repeat(120), region: symbol.repeat(80), postal_code: symbol.repeat(20),
});
const directAddress = maxAddress("🌲");
const nextAddress = maxAddress("🍁");
const addressChange = { ...nextAddress, expected: directAddress };
const escapedAddress = asciiJson(addressChange);
assert.deepEqual(JSON.parse(escapedAddress.toString()), addressChange);
assert.ok(escapedAddress.length > 8192 && escapedAddress.length < 16384);

// Invalid bytes and unpaired surrogates must not be stored as U+FFFD.
// A rejected edit must not look like a move and clear the original map pin.
assert.equal(initialAddress.latitude, 45.476);
assert.equal(initialAddress.longitude, -75.701);
const firstEdit = { ...directAddress, expected: beforeAddress };
const invalidBytes = Buffer.from(JSON.stringify(firstEdit));
const offset = invalidBytes.indexOf("🌲");
assert.ok(offset > 0);
invalidBytes[offset] = 0xff;
await saveAddress(invalidBytes, 400);
await saveAddress({ ...firstEdit, address: "31 rue \ud800" }, 400, false);
await saveAddress({ ...firstEdit, city: "Gatineau\0" }, 400);
await saveAddress({ ...firstEdit, expected: { ...beforeAddress, address: "\udc00" } }, 400);
await saveAddress({ ...firstEdit, city: directAddress.city + "x" }, 400);
assert.deepEqual(await readAddress(false), initialAddress);

assert.deepEqual(await saveAddress(firstEdit), { id: fixture("0031"), ...directAddress, latitude: null, longitude: null });
const paddedAddress = Buffer.from(escapedAddress.toString().padEnd(16 * 1024));
await saveAddress(Buffer.concat([paddedAddress, Buffer.from(" ")]), 413);
assert.deepEqual(addressFields(await readAddress()), directAddress);
const savedAddress = await saveAddress(paddedAddress, 200, false);
assert.deepEqual(savedAddress, { id: fixture("0031"), ...nextAddress, latitude: null, longitude: null });
await saveAddress(escapedAddress, 409);
assert.deepEqual(await readAddress(), savedAddress);
console.log("QMAPS approved owner address preserves the pin on invalid input and accepts full direct and escaped revisions.");
