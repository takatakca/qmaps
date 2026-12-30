import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const origin = new URL(process.env.QMAPS_TEST_ORIGIN || "http://127.0.0.1:3102");
assert.ok(["http:", "https:"].includes(origin.protocol) &&
  ["localhost", "127.0.0.1"].includes(origin.hostname), "A disposable local database is required");

async function request(path, { method = "GET", member, body, status = 200, browser = false,
  browserOrigin = "https://qmaps.ca", } = {}) {
  const headers = {};
  if (browser) {
    path = path.replace(/^\/v1\//, "/v1/browser/");
    if (browserOrigin !== null) headers.Origin = browserOrigin;
  }
  if (member?.token) {
    if (browser) headers.Cookie = `__Host-qmaps_session=${member.token}`;
    else headers.Authorization = `Bearer ${member.token}`;
  }
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(new URL(path, origin), {
    method, headers, redirect: "error", signal: AbortSignal.timeout(12_000),
    body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
  });
  const allowed = Array.isArray(status) ? status : [status];
  assert.ok(allowed.includes(response.status), `${method} ${path}: expected ${allowed.join(" / ")}, got ${response.status}`);
  const cache = response.headers.get("cache-control")?.split(",").map((directive) => directive.trim());
  assert.ok(cache?.includes("no-store"));
  if (path.includes("/waitlist/") && (method === "GET" || (method === "PATCH" && response.ok))) assert.ok(cache?.includes("private"));
  if (path.startsWith("/v1/browser/me/places?") && response.ok) assert.deepEqual(cache, ["no-store"]);
  return { status: response.status, data: response.status === 204 ? null : await response.json() };
}

const payload = async (path, options) => (await request(path, options)).data;
const identifier = randomBytes(8).toString("hex");
const password = randomBytes(24).toString("base64url");
const register = (suffix) => payload("/v1/accounts/register", {
  method: "POST", body: { handle: `queue-qa-${identifier}-${suffix}`, password }, status: 201,
});
const owner = await register("owner");
const guest = await register("guest");
const other = await register("other");

const terms = "/v1/me/publication-terms";
for (const member of [owner, other]) {
  const { version } = await payload(terms, { member });
  assert.equal((await payload(terms, { method: "PUT", member, body: { version } })).accepted, true);
}
const newPlace = (member, suffix) => payload("/v1/places", {
  method: "POST", member, status: 201,
  body: { name: `File d’attente QA ${identifier} ${suffix}`, city: "Laval", address: "Adresse de recette" },
});
const listing = await newPlace(owner, "A");
const sameOwnerListing = await newPlace(owner, "B");
const differentOwnerListing = await newPlace(other, "C");
const place = (target) => `/v1/places/${target.id}`;
const accountQuery = (member) => `?account=${member.user_id}`;
const ownedPlaces = async (member, expected) => {
  const items = await payload(`/v1/me/places${accountQuery(member)}`, { member, browser: true });
  assert.deepEqual(new Set(items.map(({ id }) => id)), new Set(expected.map(({ id }) => id)));
  for (const item of items) assert.equal(item.waitlist_queue_available, true);
};
await ownedPlaces(owner, [listing, sameOwnerListing]);
await ownedPlaces(other, [differentOwnerListing]);
await ownedPlaces(guest, []);
for (const target of [listing, sameOwnerListing, differentOwnerListing]) {
  assert.equal(Object.hasOwn(await payload(place(target)), "waitlist_queue_available"), false);
  assert.equal(Object.hasOwn(await payload(place(target), { member: owner }), "waitlist_queue_available"), false);
}
const publicList = await payload("/v1/places?city=Laval");
for (const target of [listing, sameOwnerListing, differentOwnerListing]) {
  const row = publicList.find(({ id }) => id === target.id);
  assert.ok(row);
  assert.equal(Object.hasOwn(row, "waitlist_queue_available"), false);
}

const settings = (target) => `${place(target)}/guest-settings`;
const settingsOn = { reservations: false, waitlist: true };
const settingsOff = { reservations: false, waitlist: false };
await request(settings(listing), { method: "PUT", member: owner, body: settingsOn, status: 204 });
assert.deepEqual(await payload(settings(listing)), settingsOn);
assert.deepEqual(await payload(settings(sameOwnerListing)), settingsOff);

// A waitlist-only request must not overwrite a reservation setting that
// changed after the browser read it. A retry keeps the same saved state.
const isolatedSettings = settings(differentOwnerListing);
await request(isolatedSettings, { method: "PUT", member: other,
  body: { reservations: true, waitlist: false }, status: 204 });
const changeOnlyWaitlist = { reservations: false, waitlist: true, waitlist_only: true };
for (let attempt = 0; attempt < 2; attempt++) {
  await request(isolatedSettings + accountQuery(other), { method: "PUT", member: other,
    browser: true, body: changeOnlyWaitlist, status: 204 });
  assert.deepEqual(await payload(isolatedSettings), { reservations: true, waitlist: true });
}
await request(isolatedSettings + accountQuery(owner), { method: "PUT", member: other,
  browser: true, body: { ...changeOnlyWaitlist, waitlist: false }, status: 409 });
assert.deepEqual(await payload(isolatedSettings), { reservations: true, waitlist: true });
console.log("QMAPS waitlist-only settings passed: stale reservations preserved and changed account refused");

const sendGuest = (member, name, party_size, target = listing) => payload(`${place(target)}/waitlist`, {
  method: "POST", member, body: { name, party_size }, status: 201,
});
await request(`${place(listing)}/waitlist${accountQuery(other)}`, { method: "POST", member: guest, browser: true,
  body: { name: "Changement de session", party_size: 2 }, status: 409 });
const guestName = "𠮷".repeat(80);
await request(`${place(listing)}/waitlist${accountQuery(guest)}`, { method: "POST", member: guest, browser: true,
  body: { name: guestName + "𠮷", party_size: 2 }, status: 400 });
const invalidName = Buffer.from(JSON.stringify({ name: "Client !", party_size: 2 }));
invalidName[invalidName.indexOf("!")] = 0xff;
for (const body of [invalidName, { name: "Client\uD800", party_size: 2 }, { name: "Client\0", party_size: 2 }]) {
  await request(place(listing) + "/waitlist" + accountQuery(guest), {
    method: "POST", member: guest, browser: true, body, status: 400,
  });
}
assert.deepEqual(await payload(place(listing) + "/waitlist/current" + accountQuery(guest),
  { member: guest, browser: true }), { request: null });
const waiting = await sendGuest(guest, ` ${guestName} `, 2);
const rival = await sendGuest(other, "Client de recette B", 4);
assert.deepEqual(Object.keys(waiting).sort(), ["id", "status"]);
assert.equal(waiting.status, "pending");
assert.equal(rival.status, "pending");

const current = (target, member) => `${place(target)}/waitlist/current${member ? accountQuery(member) : ""}`;
const currentRequest = (target, member, status = 200) => payload(current(target, member), { member, browser: true, status });
assert.deepEqual(await currentRequest(listing, guest), { request: waiting });
assert.deepEqual(await currentRequest(listing, other), { request: rival });
assert.deepEqual(await currentRequest(listing, owner), { request: null });
assert.deepEqual(await currentRequest(sameOwnerListing, guest), { request: null });
await request(current(listing), { browser: true, status: 401 });
await request(current(listing), { member: guest, browser: true, status: 400 });
await request(current(listing, other), { member: guest, browser: true, status: 409 });
await request(current(listing, guest) + "&account=" + guest.user_id, { member: guest, browser: true, status: 400 });
assert.deepEqual(await payload(`${place(listing)}/waitlist${accountQuery(guest)}`, {
  method: "POST", member: guest, browser: true, body: { name: "Nouvelle tentative de recette", party_size: 2 }, status: 409,
}), { error: "Une demande est déjà active" });
assert.deepEqual(await currentRequest(listing, guest), { request: waiting });
console.log("QMAPS waitlist current receipt restores the exact active request after the response is lost.");

const customerReceipt = (target, item) => `${place(target)}/waitlist/${item.id}`;
const waitingReceipt = customerReceipt(listing, waiting);
const readWaiting = (status) => payload(waitingReceipt + accountQuery(guest), { member: guest, browser: true })
  .then(data => assert.deepEqual(data, { id: waiting.id, status }));
await readWaiting("pending");
await request(waitingReceipt, { browser: true, status: 401 });
for (const member of [other, owner]) {
  await request(waitingReceipt + accountQuery(member), { member, browser: true, status: 404 });
}
await request(waitingReceipt + accountQuery(guest), { member: other, browser: true, status: 409 });
await request(customerReceipt(sameOwnerListing, waiting) + accountQuery(guest), { member: guest, browser: true, status: 404 });
assert.deepEqual(await payload(customerReceipt(listing, rival) + accountQuery(other), { member: other, browser: true }), rival);

const baseQueue = (target) => `${place(target)}/waitlist/queue`;
const listQueue = (target, member, { after, ...options } = {}) =>
  payload(baseQueue(target) + accountQuery(member) + (after === undefined ? "" : `&after=${encodeURIComponent(after)}`),
    { member, ...options });
const transition = (target, requestId, member, from, to, options = {}) =>
  request(`${baseQueue(target)}/${requestId}${accountQuery(member)}`, {
    member, method: "PATCH", body: { from, to }, ...options,
  });
const empty = { requests: [], nextCursor: null };

await request(baseQueue(listing), { status: 401 });
await request(`${baseQueue(listing)}/${waiting.id}`, {
  method: "PATCH", body: { from: "pending", to: "accepted" }, status: 401,
});
assert.deepEqual(await listQueue(sameOwnerListing, owner), empty);
assert.deepEqual(await listQueue(differentOwnerListing, other), empty);
await listQueue(listing, guest, { status: 404 }); // Guest RLS alone would let this user select their own request.
await listQueue(listing, other, { browser: true, status: 404 });
await listQueue(differentOwnerListing, owner, { status: 404 });
await request(baseQueue(listing) + accountQuery(guest), { member: owner, status: 409 });
for (const after of ["", "not/cursor=", "bm90LWEtdHlwZWQtY3Vyc29y", "a".repeat(2048)]) {
  await listQueue(listing, owner, { after, status: 400 });
}
await transition(listing, waiting.id, guest, "pending", "accepted", { status: 404 });
await transition(listing, waiting.id, other, "pending", "declined", { status: 404 });
await transition(sameOwnerListing, waiting.id, owner, "pending", "accepted", { status: 404 });
await request(`${baseQueue(listing)}/${waiting.id}${accountQuery(other)}`, {
  member: owner, method: "PATCH", body: { from: "pending", to: "accepted" }, status: 409,
});
await transition(listing, waiting.id, owner, "pending", "accepted", {
  browser: true, browserOrigin: "https://example.invalid", status: 403,
});
await transition(listing, waiting.id, owner, "pending", "accepted", {
  browser: true, browserOrigin: null, status: 403,
});
await transition(listing, waiting.id, owner, "pending", "completed", { status: 400 });
await transition(listing, waiting.id, owner, "accepted", "declined", { status: 400 });
await transition(listing, waiting.id, owner, "pending", "accepted", {
  body: { from: "pending", to: "accepted", guest_name: "Must not change" }, status: 400,
});

const queue = await listQueue(listing, owner, { browser: true });
assert.deepEqual(Object.keys(queue).sort(), ["nextCursor", "requests"]);
assert.equal(queue.nextCursor, null);
assert.equal(queue.requests.length, 2);
const waitingEntry = queue.requests.find(({ id }) => id === waiting.id);
assert.deepEqual(Object.keys(waitingEntry).sort(), ["created_at", "guest_name", "id", "party_size", "status"]);
assert.deepEqual(waitingEntry, {
  id: waiting.id, guest_name: guestName, party_size: 2, status: "pending", created_at: waitingEntry.created_at,
});
assert.ok(Number.isFinite(Date.parse(waitingEntry.created_at)));
assert.equal(queue.requests.some(({ id }) => id === rival.id), true);
console.log("QMAPS waitlist names: 80 Unicode code points are stored and read exactly; 81 are refused.");

assert.deepEqual((await transition(listing, waiting.id, owner, "pending", "accepted", { browser: true })).data,
  { id: waiting.id, status: "accepted" });
await readWaiting("accepted");
assert.equal((await listQueue(listing, owner)).requests.find(({ id }) => id === waiting.id).status, "accepted");
await transition(listing, waiting.id, guest, "accepted", "cancelled", { status: 404 }); // This transition would pass guest RLS alone.
await transition(listing, waiting.id, owner, "pending", "declined", { status: 409 });
assert.deepEqual(await payload(settings(listing)), settingsOn, "Processing the queue must not modify service settings");

// Two independent clients racing on the same prior state must not both win.
const raced = await Promise.all([
  transition(listing, rival.id, owner, "pending", "accepted", { status: [200, 409] }),
  transition(listing, rival.id, owner, "pending", "declined", { status: [200, 409] }),
]);
assert.deepEqual(raced.map(({ status }) => status).sort(), [200, 409]);
const raceWinner = raced.findIndex(({ status }) => status === 200);
assert.deepEqual(raced[raceWinner].data, { id: rival.id, status: raceWinner === 0 ? "accepted" : "declined" });
if (raceWinner === 0) {
  assert.deepEqual((await transition(listing, rival.id, owner, "accepted", "cancelled")).data,
    { id: rival.id, status: "cancelled" });
}

// Stopping new arrivals does not prevent the operator finishing an existing request.
await request(settings(listing), { method: "PUT", member: owner, body: settingsOff, status: 204 });
assert.deepEqual((await listQueue(listing, owner)).requests.map(({ id }) => id), [waiting.id]);
assert.deepEqual(await currentRequest(listing, guest), { request: { id: waiting.id, status: "accepted" } });
assert.deepEqual(await currentRequest(listing, other), { request: null });
assert.deepEqual((await transition(listing, waiting.id, owner, "accepted", "completed")).data,
  { id: waiting.id, status: "completed" });
await readWaiting("completed");
assert.deepEqual(await currentRequest(listing, guest), { request: null });
console.log("QMAPS customer sees the exact pending, accepted and terminal waitlist receipt, including after the service closes");
assert.deepEqual(await listQueue(listing, owner), empty);
// The PATCH acknowledgement might be lost. A request disappears from the
// active list once terminal, but the owner can verify its exact private state.
const receipt = baseQueue(listing) + "/" + waiting.id;
assert.deepEqual(await payload(receipt + accountQuery(owner), { member: owner, browser: true }),
  { id: waiting.id, status: "completed" });
assert.deepEqual(await payload(receipt + accountQuery(owner), { member: owner }),
  { id: waiting.id, status: "completed" });
await request(receipt, { status: 401, browser: true });
await request(receipt + accountQuery(guest), { member: guest, status: 404 });
await request(receipt + accountQuery(other), { member: owner, status: 409, browser: true });
await request(baseQueue(sameOwnerListing) + "/" + waiting.id + accountQuery(owner),
  { member: owner, status: 404 });
assert.deepEqual(await listQueue(listing, owner), empty, "A status read must not change the queue");
await transition(listing, waiting.id, owner, "accepted", "cancelled", { status: 409 });
assert.deepEqual(await payload(settings(listing)), settingsOff);

const cancellationTarget = differentOwnerListing;
const cancelAsGuest = (item, from, status = 200) => payload(customerReceipt(cancellationTarget, item) + accountQuery(guest), {
  method: "PATCH", member: guest, browser: true, body: { from, to: "cancelled" }, status,
});
const pendingCancellation = await sendGuest(guest, "Annulation avant accueil", 2, cancellationTarget);
assert.deepEqual(await cancelAsGuest(pendingCancellation, "pending"), { id: pendingCancellation.id, status: "cancelled" });
assert.equal((await payload("/v1/me" + accountQuery(guest), { member: guest, browser: true })).own_waitlist_cancellation_available, true);
assert.deepEqual(await listQueue(cancellationTarget, other), empty);
const acceptedCancellation = await sendGuest(guest, "Annulation après confirmation", 2, cancellationTarget);
await transition(cancellationTarget, acceptedCancellation.id, other, "pending", "accepted");
await request(settings(cancellationTarget), { method: "PUT", member: other, body: settingsOff, status: 204 });
const cancelledFromAccepted = { from: "accepted", to: "cancelled" };
await request(customerReceipt(cancellationTarget, acceptedCancellation) + accountQuery(guest), {
  method: "PATCH", browser: true, body: cancelledFromAccepted, status: 401 });
await request(customerReceipt(cancellationTarget, acceptedCancellation) + accountQuery(owner), {
  method: "PATCH", member: owner, browser: true, body: cancelledFromAccepted, status: 404 });
await request(customerReceipt(listing, acceptedCancellation) + accountQuery(guest), {
  method: "PATCH", member: guest, browser: true, body: cancelledFromAccepted, status: 404 });
assert.deepEqual(await payload(customerReceipt(cancellationTarget, acceptedCancellation) + accountQuery(guest), { member: guest, browser: true }),
  { id: acceptedCancellation.id, status: "accepted" });
await request(customerReceipt(cancellationTarget, acceptedCancellation), { method: "PATCH", member: guest, browser: true,
  body: { from: "accepted", to: "cancelled" }, status: 400 });
await request(customerReceipt(cancellationTarget, acceptedCancellation) + accountQuery(guest), { method: "PATCH", member: guest,
  browser: true, body: { from: "accepted", to: "completed" }, status: 400 });
await cancelAsGuest(acceptedCancellation, "pending", 409);
assert.deepEqual(await cancelAsGuest(acceptedCancellation, "accepted"), { id: acceptedCancellation.id, status: "cancelled" });
await cancelAsGuest(acceptedCancellation, "accepted", 409);
assert.deepEqual(await payload(customerReceipt(cancellationTarget, acceptedCancellation) + accountQuery(guest), { member: guest, browser: true }),
  { id: acceptedCancellation.id, status: "cancelled" });
assert.deepEqual(await listQueue(cancellationTarget, other), empty);
assert.deepEqual(await payload(settings(cancellationTarget)), settingsOff);
console.log("QMAPS customer cancellation uses only the exact active request, checks account and listing isolation, and preserves receipts after admissions close.");

await request(settings(sameOwnerListing), { method: "PUT", member: owner, body: settingsOn, status: 204 });
const waitingIds = new Set();
for (let index = 0; index < 21; index += 1) {
  const member = await register(`page-${index}`);
  const item = await sendGuest(member, `Groupe de recette ${index}`, 2, sameOwnerListing);
  waitingIds.add(item.id);
}
const pageZero = await listQueue(sameOwnerListing, owner);
assert.equal(pageZero.requests.length, 20);
assert.equal(typeof pageZero.nextCursor, "string");
assert.match(pageZero.nextCursor, /^[A-Za-z0-9_-]+$/);
const cursorParam = `&after=${encodeURIComponent(pageZero.nextCursor)}`;
await request(baseQueue(sameOwnerListing) + accountQuery(owner) + cursorParam + cursorParam, { member: owner, status: 400 });

// Removing the oldest row would shift an OFFSET page and silently lose the 21st arrival.
const firstId = pageZero.requests[0].id;
assert.deepEqual((await transition(sameOwnerListing, firstId, owner, "pending", "declined")).data,
  { id: firstId, status: "declined" });
const pageOne = await listQueue(sameOwnerListing, owner, { after: pageZero.nextCursor });
assert.equal(pageOne.nextCursor, null);
assert.equal(pageOne.requests.length, 1);
const bothPages = [...pageZero.requests, ...pageOne.requests].map(({ id }) => id);
assert.equal(new Set(bothPages).size, bothPages.length);
assert.deepEqual(new Set(bothPages), waitingIds);
const refreshed = await listQueue(sameOwnerListing, owner);
assert.equal(refreshed.requests.length, 20);
assert.equal(refreshed.nextCursor, null);
assert.equal(refreshed.requests.some(({ id }) => id === firstId), false);
assert.equal(refreshed.requests.some(({ id }) => id === pageOne.requests[0].id), true);
assert.deepEqual(await listQueue(listing, owner), empty);

console.log("QMAPS owner-only waitlist verified against disposable PostgreSQL");
