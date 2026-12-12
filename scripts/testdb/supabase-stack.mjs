import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { verifyLegacyClaimApproval } from "./legacy-claim-approval-http.mjs";

const config = JSON.parse(await readFile(process.argv[2], "utf8"));
const origin = new URL(config.API_URL);
const db = new URL(config.DB_URL);
for (const target of [origin, db]) {
  assert.ok(["127.0.0.1", "localhost"].includes(target.hostname), "This smoke test requires a local disposable stack");
}
const apiKey = config.ANON_KEY || config.PUBLISHABLE_KEY;
assert.ok(apiKey, "Missing public key for the local stack");

async function request(path, { method = "GET", session, body, expected = 200, single = false } = {}) {
  const endpoint = new URL(path, origin);
  assert.equal(endpoint.origin, origin.origin, "This smoke test only talks to the disposable API");
  const headers = { apikey: apiKey, "Content-Type": "application/json", Prefer: "return=representation" };
  if (single) headers.Accept = "application/vnd.pgrst.object+json";
  if (session) headers.Authorization = "Bearer " + session.access_token;
  const response = await fetch(endpoint, {
    method, headers, body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(10_000),
  });
  assert.equal(response.status, expected, method + " " + path);
  return response.json();
}

async function signInNewUser() {
  const credentials = { email: randomUUID() + "@example.test", password: randomBytes(24).toString("hex") };
  const created = await request("/auth/v1/signup", { method: "POST", body: credentials });
  const signed = await request("/auth/v1/token?grant_type=password", { method: "POST", body: credentials });
  assert.ok(signed.access_token);
  assert.equal(signed.user.id, created.user.id);
  return signed;
}

const owner = await signInNewUser();
const secondOwner = await signInNewUser();
const customer = await signInNewUser();
const business = randomUUID();
const otherBusiness = randomUUID();
// The fixture assigns existing Auth identities to two active, claimed listings. All journey writes use their sessions.
execFileSync("psql", [db.href, "-X", "-v", "ON_ERROR_STOP=1", "-v", "business=" + business,
  "-v", "second=" + otherBusiness, "-v", "owner=" + owner.user.id, "-v", "other=" + secondOwner.user.id], {
  input: "insert into public.businesses(id,name,address,owner_user_id,is_active,is_claimed) values (:'business','Restaurant de test','Rue Test',:'owner',true,true),(:'second','Autre restaurant','Rue Test',:'other',true,true);",
});
console.log("Passed account creation and password sign-in for three local users");

const table = "/rest/v1/";
const [post] = await request(table + "business_content", {
  method: "POST", expected: 201, session: owner, body: { business_id: business, kind: "post", title: "Nouvelle", is_published: false },
});
const postPath = table + "business_content?id=eq." + post.id;
assert.deepEqual(await request(postPath), []);
await request(postPath, { method: "PATCH", session: owner, body: { is_published: true } });
assert.equal((await request(postPath))[0].title, "Nouvelle");

await request(table + "guest_services", { method: "POST", expected: 201, session: owner,
  body: { business_id: business, waitlist: true } });
const [guest] = await request(table + "guest_requests", { method: "POST", expected: 201, session: customer,
  body: { business_id: business, kind: "waitlist", party_size: 2, guest_name: "Cliente de test" } });
const guestPath = table + "guest_requests?id=eq." + guest.id;
assert.deepEqual(await request(guestPath, { session: secondOwner }), []);
await request(guestPath, { method: "PATCH", session: owner, body: { status: "accepted" } });
assert.equal((await request(guestPath, { session: customer }))[0].status, "accepted");
console.log("Passed real-session listing publication and waitlist confirmation");

const file = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5+sAAAAASUVORK5CYII=", "base64");
const object = "photos/customer-media/" + customer.user.id + "/" + business + "/" + randomUUID() + ".png";
const upload = await fetch(new URL("/storage/v1/object/" + object, origin), { method: "POST",
  headers: { apikey: apiKey, Authorization: "Bearer " + customer.access_token, "Content-Type": "image/png" }, body: file });
assert.ok(upload.ok, "Storage upload returned " + upload.status);
const photo = await fetch(new URL("/storage/v1/object/public/" + object, origin));
assert.equal(photo.status, 200);
assert.ok(file.equals(Buffer.from(await photo.arrayBuffer())), "Storage bytes changed");
console.log("Passed authenticated Storage upload and public image download");

const collections = table + "collections";
const [list] = await request(collections, { method: "POST", session: customer, expected: 201,
  body: { user_id: customer.user.id, name: "Mes adresses", is_public: false } });
await request(table + "bookmarks", { method: "POST", session: customer, expected: 201,
  body: { user_id: customer.user.id, business_id: business, list_name: "saved" } });
await request(table + "collection_items", { method: "POST", session: customer, expected: 201,
  body: { collection_id: list.id, business_id: business } });
const collectionPath = collections + "?id=eq." + list.id;
const summaryPath = collectionPath + "&select=id,collection_items(count),preview:collection_items(businesses(name))&preview.limit=1";
assert.deepEqual(await request(summaryPath, { session: secondOwner }), []);
assert.deepEqual(await request(summaryPath), []);
assert.equal((await request(summaryPath, { session: customer }))[0].collection_items[0].count, 1);
await request(collectionPath, { method: "PATCH", session: customer, body: { is_public: true } });
assert.equal((await request(summaryPath))[0].preview[0].businesses.name, "Restaurant de test");
assert.deepEqual(await request(table + "bookmarks?user_id=eq." + customer.user.id, { session: secondOwner }), []);
console.log("Passed saved listing, private collection isolation, public preview and exact count");

// Classic sponsored moderation uses the same Data API representations as the web.
// Only the administrator role is assigned by the fixture; all campaign writes use real Auth sessions.
const moderator = await signInNewUser();
execFileSync("psql", [db.href, "-X", "-v", "ON_ERROR_STOP=1", "-v", "moderator=" + moderator.user.id], {
  input: "insert into public.user_roles(user_id,role) values (:'moderator','admin');",
});

const campaigns = table + "sponsored_campaigns";
const campaignPath = params => campaigns + "?" + new URLSearchParams(params);
const title = "Annonce Classic de recette";
const draft = await request(campaignPath({ select: "id,business_id,user_id,status" }), {
  method: "POST", expected: 201, session: owner, single: true,
  body: { business_id: business, user_id: owner.user.id, placement: "home", status: "draft", headline: title },
});
assert.match(draft.id, /^[0-9a-f-]{36}$/i);
assert.deepEqual(draft, { id: draft.id, business_id: business, user_id: owner.user.id, status: "draft" });
const byCampaign = { id: "eq." + draft.id };
const publicCampaign = campaignPath({
  ...byCampaign,
  select: "*,business:businesses!inner(id,name,image_url,avg_rating,reviews_count,city,address)",
  status: "eq.approved", placement: "in.(home,all)", "business.is_active": "eq.true",
  target_city: "is.null", target_category_id: "is.null", limit: "3",
});
assert.deepEqual(await request(campaignPath(byCampaign)), []);
assert.deepEqual(await request(publicCampaign), []);

assert.deepEqual(await request(campaignPath({
  ...byCampaign, business_id: "eq." + business, placement: "eq.home", status: "eq.draft", select: "id",
}), { method: "PATCH", session: owner, single: true, body: { status: "pending_review" } }), { id: draft.id });
assert.deepEqual(await request(campaignPath(byCampaign), { session: secondOwner }), []);
assert.deepEqual(await request(campaignPath(byCampaign)), []);
assert.deepEqual(await request(publicCampaign), []);

function readModeration(status) {
  return request(campaignPath({
    ...byCampaign, status: "eq." + status,
    select: "id,business_id,status,updated_at,business:businesses(id,is_active,is_claimed)",
  }), { session: moderator, single: true });
}

async function moderate(row, status, adminNote) {
  assert.equal(row.id, draft.id);
  assert.equal(row.business_id, business);
  assert.deepEqual(row.business, { id: business, is_active: true, is_claimed: true });
  assert.ok(typeof row.updated_at === "string" && row.updated_at.length > 0);
  const receipt = await request(campaignPath({
    id: "eq." + row.id, status: "eq." + row.status, updated_at: "eq." + row.updated_at,
    select: "id,status,reviewed_by,admin_note",
  }), {
    method: "PATCH", session: moderator, single: true,
    body: { status, reviewed_by: moderator.user.id, reviewed_at: new Date().toISOString(), admin_note: adminNote },
  });
  assert.deepEqual(receipt, { id: draft.id, status, reviewed_by: moderator.user.id, admin_note: adminNote });
}

await moderate(await readModeration("pending_review"), "approved", "Recette Classic approuvée");
const visible = await request(publicCampaign);
assert.equal(visible.length, 1);
assert.equal(visible[0].id, draft.id);
assert.equal(visible[0].business.id, business);
assert.equal(visible[0].headline, title);
assert.equal(visible[0].daily_budget_cents, null);

await moderate(await readModeration("approved"), "paused", "Recette Classic en pause");
await readModeration("paused");
assert.deepEqual(await request(publicCampaign), []);
assert.deepEqual(await request(campaignPath(byCampaign)), []);
console.log("Passed Classic sponsored draft, submission, approval, public eligibility and pause without payment");

// Verify the menu contract used by the browser, including the public read after a merchant edit.
const itemTable = table + "business_menu_items";
const itemPath = params => itemTable + "?" + new URLSearchParams(params);
const menuId = randomUUID();
const menuRow = await request(itemPath({ select: "id,business_id" }), {
  method: "POST", expected: 201, session: owner, single: true,
  body: { id: menuId, business_id: business, name: "Menu de recette", is_available: true, price_cents: 425 },
});
assert.equal(menuRow.id, menuId);
assert.equal(menuRow.business_id, business);
const menuIdentity = { id: "eq." + menuRow.id, business_id: "eq." + business };
const publicMenu = itemPath({ ...menuIdentity, is_available: "eq.true", select: "id,name" });
const ownerMenu = itemPath({ ...menuIdentity, select: "id,business_id,name,is_available" });
const changeMenu = itemPath({ ...menuIdentity, select: "id,business_id" });
const menuName = "Menu de recette renommé";
assert.deepEqual(await request(publicMenu), [{ id: menuRow.id, name: "Menu de recette" }]);
assert.deepEqual(await request(changeMenu, { method: "PATCH", session: owner, body: { is_available: false }, single: true }), menuRow);
assert.equal((await request(ownerMenu, { session: owner, single: true })).is_available, false);
assert.deepEqual(await request(publicMenu), []);
assert.deepEqual(await request(ownerMenu, { session: secondOwner }), []);
assert.deepEqual(await request(changeMenu, {
  method: "PATCH", session: owner, body: { name: menuName, is_available: false }, single: true,
}), menuRow);
assert.deepEqual(await request(ownerMenu, { session: owner, single: true }), { ...menuRow, name: menuName, is_available: false });
assert.deepEqual(await request(publicMenu), []);
assert.deepEqual(await request(changeMenu, { method: "DELETE", session: owner, single: true }), menuRow);
assert.deepEqual(await request(ownerMenu, { session: owner }), []);
console.log("Passed Classic menu hide, rename while hidden, owner isolation and deletion");

const unclaimedBusiness = randomUUID();
execFileSync("psql", [db.href, "-X", "-v", "ON_ERROR_STOP=1", "-v", "listing=" + unclaimedBusiness], {
  input: "insert into public.businesses (id, name, address, is_active) values (:'listing', 'Réclamation Classic de recette', 'Rue Test', true);",
});
await verifyLegacyClaimApproval({ request, moderator, customer, secondOwner, businessId: unclaimedBusiness, otherBusiness });
