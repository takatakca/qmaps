import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const api = new URL(process.env.QMAPS_TEST_ORIGIN || "http://127.0.0.1:3102");
assert.ok(["127.0.0.1", "localhost"].includes(api.hostname), "Disposable local API required");
const adminToken = process.env.QMAPS_TEST_PHOTO_ADMIN_TOKEN;
assert.match(adminToken ?? "", /^[A-Za-z0-9_-]{43}$/, "Disposable admin fixture required");

async function request(path, { method = "GET", token, json, image, status = 200 } = {}) {
  const headers = {
    ...(token && (path.startsWith("/v1/browser/")
      ? { Cookie: "__Host-qmaps_session=" + token, Origin: "https://qmaps.ca" } : { Authorization: "Bearer " + token })),
    ...(json && { "Content-Type": "application/json" }),
    ...(image && { "Content-Type": "image/png" }),
  };
  const response = await fetch(new URL(path, api), {
    method, headers, body: image ?? (json ? JSON.stringify(json) : undefined), redirect: "error",
  });
  assert.equal(response.status, status, `${method} ${path}`);
  return response;
}

const sessions = [];
const register = async () => {
  const member = await (await request("/v1/accounts/register", {
    method: "POST", status: 201,
    json: { handle: "qa-photo-" + randomBytes(6).toString("hex"), password: randomBytes(24).toString("base64url") },
  })).json();
  sessions.push(member.token);
  const terms = await (await request("/v1/me/publication-terms", { token: member.token })).json();
  await request("/v1/me/publication-terms", { token: member.token, method: "PUT", json: { version: terms.version } });
  return member;
};

try {
  const admin = await (await request("/v1/browser/me", { token: adminToken })).json();
  assert.ok(admin.roles.includes("admin"));
  const owner = await register(), visitor = await register();
  const place = await (await request("/v1/places", {
    method: "POST", token: owner.token, status: 201,
    json: { name: "Commerce de modération de recette", city: "Montréal", address: "1 rue Fictive" },
  })).json();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5+sAAAAASUVORK5CYII=", "base64");
  const { id } = await (await request(`/v1/places/${place.id}/photos`, {
    method: "POST", token: owner.token, image: png, status: 201,
  })).json();
  const photo = `/v1/photos/${id}`;
  const presence = `/v1/browser/me/places/${place.id}/photos/${id}`;
  const ownerPresence = presence + "?account=" + owner.user_id;
  async function checkPresence(path, token, present, placeId = place.id) {
    const response = await request(path, { token });
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await response.json(), { id, placeId, present });
  }
  const preview = `/v1/browser/console/photo-reports/${id}/preview`;
  const account = `?account=${admin.id}`;
  assert.deepEqual(Buffer.from(await (await request(photo)).arrayBuffer()), png);
  await checkPresence(ownerPresence, owner.token, true);
  const otherPlace = "10000000-0000-4000-8000-000000000000";
  await checkPresence(ownerPresence.replace(place.id, otherPlace), owner.token, false, otherPlace);
  await checkPresence(presence + "?account=" + visitor.user_id, visitor.token, false);
  await request(ownerPresence, { token: visitor.token, status: 409 });
  await request(presence, { token: owner.token, status: 400 });
  await request(ownerPresence + "&account=" + owner.user_id, { token: owner.token, status: 400 });
  await request(ownerPresence, { status: 401 });
  await request(preview + account, { token: adminToken, status: 404 });
  await request(photo + "/report", { method: "POST", token: visitor.token, status: 204 });
  await request(`/v1/places/${place.id}/report`, {
    method: "POST", token: visitor.token, status: 204,
    json: { subject: "business", details: "Signalement de recette sur une fiche jetable." },
  });
  const report = (await (await request("/v1/console/listing-reports", { token: adminToken })).json())
    .find(item => item.target_id === place.id);
  assert.ok(report);
  await request(`/v1/console/listing-reports/${report.id}/hide`, { method: "POST", token: adminToken, status: 204 });
  const queue = await (await request("/v1/console/photo-reports", { token: adminToken })).json();
  assert.deepEqual(queue.find(item => item.id === id), { id, name: "Fiche masquée", reports: 1 });
  await request(photo, { status: 404 });
  await checkPresence(ownerPresence, owner.token, true);

  const anonymous = await request(preview, { status: 401 });
  assert.equal(anonymous.headers.get("cache-control"), "private, no-store");
  await request(preview + `?account=${visitor.user_id}`, { token: visitor.token, status: 403 });
  await request(preview + `?account=${visitor.user_id}`, { token: adminToken, status: 409 });
  await request(`/v1/console/photo-reports/${id}/PREVIEW`, { method: "POST", token: adminToken, status: 404 });
  const image = await request(preview + account, { token: adminToken });
  assert.equal(image.headers.get("content-type"), "image/png");
  assert.equal(image.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);

  // A console mounted for another account must not read the queue or
  // dismiss a report using the administrator cookie now in the browser.
  const browserQueue = "/v1/browser/console/photo-reports";
  const wrongAccount = `?account=${visitor.user_id}`;
  const dismissal = `${browserQueue}/${id}/dismiss`;
  await request(browserQueue + wrongAccount, { token: adminToken, status: 409 });
  await request(dismissal + wrongAccount, { method: "POST", token: adminToken, status: 409 });
  const scopedQueue = await (await request(browserQueue + account, { token: adminToken })).json();
  assert.deepEqual(scopedQueue.find(item => item.id === id), queue.find(item => item.id === id));
  await request(preview + account, { token: adminToken });
  await request(dismissal + account, { method: "POST", token: adminToken, status: 204 });
  await request(dismissal + account, { method: "POST", token: adminToken, status: 404 });
  assert.ok(!(await (await request(browserQueue + account, { token: adminToken })).json()).some(item => item.id === id));
  await request(preview + account, { token: adminToken, status: 404 });
  await request(photo, { status: 404 });
  await request(photo, { method: "DELETE", token: owner.token, status: 204 });
  await checkPresence(ownerPresence, owner.token, false);

  const [origin, sibling] = await Promise.all(["A", "B"].map(async label => (await (await request("/v1/places", {
    method: "POST", token: owner.token, status: 201,
    json: { name: `Fiche de recette ${label}`, city: "Montréal", address: `${label} rue Fictive` },
  })).json())));
  const listingQueue = "/v1/browser/console/listing-reports";
  const originDetails = "Motif de recette depuis la fiche A.";
  const reportPublisher = (listing, token, details) => request(`/v1/browser/places/${listing.id}/report`, {
    method: "POST", token, json: { subject: "user", details }, status: 204,
  });
  await reportPublisher(origin, visitor.token, originDetails);
  await reportPublisher(sibling, visitor.token, "Nouvelle tentative depuis la fiche B.");
  const secondVisitor = await register();
  await reportPublisher(sibling, secondVisitor.token, "Autre signalement depuis la fiche B.");

  await request(listingQueue, { status: 401 });
  await request(listingQueue, { token: visitor.token, status: 403 });
  await request(listingQueue, { token: owner.token, status: 403 });
  const publisherReports = (await (await request(listingQueue, { token: adminToken })).json())
    .filter(item => item.target_type === "user" && item.target_id === owner.user_id);
  assert.equal(publisherReports.length, 2, "Deduplication by reporter and publisher is unchanged");
  const fromOrigin = publisherReports.find(item => item.details === originDetails);
  const fromSibling = publisherReports.find(item => item.details === "Autre signalement depuis la fiche B.");
  assert.equal(fromOrigin?.source_business_id, origin.id, "A duplicate must keep the first report's origin");
  assert.equal(fromSibling?.source_business_id, sibling.id);
  assert.equal(report.source_business_id, null, "A business report already identifies its listing as the target");
  assert.equal("reporter_user_id" in fromOrigin, false);

  const wrongListingQueue = await request(listingQueue + wrongAccount, { token: adminToken, status: 409 });
  assert.deepEqual(await wrongListingQueue.json(), { error: "Session modifiée" });
  const listingHide = `${listingQueue}/${fromOrigin.id}/hide`;
  const wrongListingDecision = await request(listingHide + wrongAccount, { method: "POST", token: adminToken, status: 409 });
  assert.deepEqual(await wrongListingDecision.json(), { error: "Session modifiée" });
  await request(listingQueue + wrongAccount, { token: visitor.token, status: 403 });
  const afterRefusal = await (await request(listingQueue + account, { token: adminToken })).json();
  assert.deepEqual(afterRefusal.filter(item => item.target_type === "user" && item.target_id === owner.user_id), publisherReports);

  await request(`${listingQueue}/${fromSibling.id}/dismiss${account}`, { method: "POST", token: adminToken, status: 204 });
  for (const listing of [origin, sibling]) {
    const publicPlace = await (await request(`/v1/browser/directory/${listing.id}`)).json();
    assert.equal(publicPlace.id, listing.id);
    assert.equal("source_business_id" in publicPlace, false);
  }
  await request(listingHide + account, { method: "POST", token: adminToken, status: 204 });
  for (const listing of [origin, sibling]) await request(`/v1/browser/directory/${listing.id}`, { status: 404 });
  console.log("Reported photo preview verified with a hidden listing and a disposable QMAPS administrator");
  console.log("Publisher report origins, administrator account scope, and unchanged publisher-wide moderation verified on disposable listings");
} finally {
  for (const token of sessions) await request("/v1/accounts/logout", { method: "POST", token, status: 204 });
}
