import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { verifyDirectoryPreferenceReconnect } from "./directory-preferences-reconnect-live.mjs";
import { verifyPlaceCreationReceipt } from "./place-creation-receipt-live.mjs";
import { verifyOwnReviewUnicode } from "./own-review-live.mjs";
const api = (process.env.QMAPS_TEST_ORIGIN || "http://127.0.0.1:3102").replace(
  /\/$/,
  "",
);
if (!["localhost", "127.0.0.1"].includes(new URL(api).hostname))
  throw Error("A disposable local database is required");
async function request(path, method = "GET", token, body, status = 200) {
  const headers = {};
  if (path.startsWith("/v1/browser/") && method !== "GET") headers.Origin = "https://qmaps.ca";
  if (token) {
    if (path.startsWith("/v1/browser/")) headers.Cookie = "__Host-qmaps_session=" + token;
    else headers.Authorization = "Bearer " + token;
  }
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const r = await fetch(api + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "error",
  });
  assert.equal(r.status, status, method + " " + path);
  if (path.startsWith("/v1/browser/me/publisher-blocks")) assert.equal(r.headers.get("cache-control"), "private, no-store");
  return r.status === 204 ? null : r.json();
}
const password = randomBytes(24).toString("base64url"),
  handle = "qa-" + randomUUID().slice(0, 12);
const owner = await request(
  "/v1/accounts/register",
  "POST",
  null,
  { handle, password },
  201,
);
const customer = await request(
  "/v1/accounts/register",
  "POST",
  null,
  { handle: "c-" + handle, password },
  201,
);
assert.equal(
  (await request("/v1/accounts/login", "POST", null, { handle, password }))
    .user_id,
  owner.user_id,
);
assert.equal((await request("/v1/places?city=Montreal")).length, 2);
await request(
  "/v1/places",
  "POST",
  owner.token,
  { name: "Refusé", city: "Laval", address: "Test" },
  403,
);
const browserTerms = "/v1/browser/me/publication-terms";
const ownerTerms = browserTerms + "?account=" + owner.user_id;
const customerTerms = browserTerms + "?account=" + customer.user_id;
const termsBefore = await request(ownerTerms, "GET", owner.token);
assert.equal(termsBefore.accepted, false);
assert.deepEqual(
  await request(ownerTerms, "GET", customer.token, undefined, 409),
  { error: "Session modifiée" },
);
assert.deepEqual(
  await request(ownerTerms, "PUT", customer.token, { version: termsBefore.version }, 409),
  { error: "Session modifiée" },
);
assert.deepEqual(await request(customerTerms, "GET", customer.token), termsBefore);
for (const member of [owner, customer]) {
  assert.equal(
    (await request("/v1/me/publication-terms", "GET", member.token)).accepted,
    false,
  );
  await request(
    "/v1/me/publication-terms",
    "PUT",
    member.token,
    { version: "ancienne" },
    400,
  );
  assert.equal(
    (
      await request(
        member === owner ? ownerTerms : "/v1/me/publication-terms",
        "PUT",
        member.token,
        { version: termsBefore.version },
      )
    ).accepted,
    true,
  );
}
console.log("QMAPS publication terms keep displayed and authenticated accounts bound.");
const place = await request(
  "/v1/places",
  "POST",
  owner.token,
  { name: "QMAPS test", city: "Laval", address: "Adresse fictive" },
  201,
);
const montreal = await request("/v1/directory?city=Montreal");
assert.equal(montreal.items.length, 2);
assert.equal(montreal.next, null);
const firstPage = await request("/v1/directory?city=Montr%C3%A9al&limit=1");
const lastPage = await request("/v1/directory?city=Montreal&limit=1&after=" + firstPage.next);
assert.deepEqual([...firstPage.items, ...lastPage.items], montreal.items);
assert.equal(lastPage.next, null);
const bistro = montreal.items.find(row => row.name.includes("Bistro"));
const restaurant = bistro.business_categories.find(link => link.categories.slug === "restaurants").categories;
const publicBistro = await request("/v1/browser/places/" + bistro.id);
assert.ok(publicBistro.business_categories.some(link => link.categories.id === restaurant.id));
assert.equal((await request("/v1/directory?category=restaurants&city=Laval")).items.length, 0);
assert.equal((await request("/v1/directory?city=Montreal&price=2&category=restaurants")).items[0].id, bistro.id);
assert.equal((await request("/v1/directory?q=tables&match=" + restaurant.id)).items.length, 2);
assert.deepEqual((await request("/v1/directory?q=%25")).items, []);
const catalogRow = await request("/v1/directory/" + place.id);
assert.equal(catalogRow.name, place.name);
assert.equal("owner_user_id" in catalogRow, false);
const nearPoint = new URLSearchParams({ lat: String(bistro.latitude), lng: String(bistro.longitude) });
const nearbyPath = "/v1/directory/nearby?" + nearPoint;
const nearby = await request(nearbyPath);
assert.equal(nearby.next, null);
assert.deepEqual(nearby.items.map(row => row.id), [
  bistro.id, ...montreal.items.filter(row => row.id !== bistro.id).map(row => row.id),
]);
const { distance_meters, ...closest } = nearby.items[0];
assert.deepEqual(closest, bistro);
assert.equal(distance_meters, 0);
assert.ok(nearby.items[1].distance_meters > 0 && nearby.items[1].distance_meters <= 10000);
assert.deepEqual(await request(nearbyPath + "&limit=1"), { items: [nearby.items[0]], next: null });
assert.deepEqual(await request("/v1/browser/directory/nearby?" + nearPoint), nearby);
assert.deepEqual(await request(nearbyPath + "&account=" + owner.user_id, "GET", owner.token), nearby);
await request(nearbyPath + "&account=" + owner.user_id, "GET", customer.token, undefined, 409);
for (const invalid of [
  "lat=45", "lat=&lng=-73", "lat=NaN&lng=-73", "lat=1e400&lng=-73",
  "lat=91&lng=-73", "lat=45&lng=-181", "lat=0x2d&lng=-73",
  nearPoint + "&lat=45", nearPoint + "&limit=0", nearPoint + "&limit=25",
  nearPoint + "&limit=1.5", nearPoint + "&limit=2&limit=3",
]) await request("/v1/directory/nearby?" + invalid, "GET", null, undefined, 400);
if (process.env.QMAPS_TEST_RESULTS_FIXTURE === "1") {
  const { verifyDirectoryResults } = await import("./directory-results-live.mjs");
  await verifyDirectoryResults(request, owner, customer);
}
const preferencePath = "/v1/me/directory-preferences";
const preference = preferencePath + "/" + bistro.id;
const signal = { action: "view", accountId: customer.user_id };
await request(preference, "PUT", null, signal, 401);
await request(preference, "PUT", owner.token, signal, 409);
await request(preference, "PUT", customer.token, { ...signal, action: "unsupported" }, 400);
await request(preferencePath + "/" + randomUUID(), "PUT", customer.token, signal, 404);
await request(preference, "PUT", customer.token, signal, 204);
const history = await request(preferencePath, "GET", customer.token);
assert.equal(history[0].id, bistro.id);
assert.equal(history[0].dismissed, false);
assert.ok(history[0].category_ids.includes(restaurant.id));
assert.deepEqual(await request(preferencePath, "GET", owner.token), []);
await request(preferencePath + "?account=" + customer.user_id, "GET", owner.token, undefined, 409);
await request(preference, "PUT", customer.token, { ...signal, action: "dismiss" }, 204);
await request(preference, "PUT", customer.token, signal, 204);
assert.deepEqual(await request(preferencePath, "GET", customer.token), [
  { id: bistro.id, city: null, dismissed: true, category_ids: [] },
]);
const cats = await request("/v1/directory/categories?limit=1");
assert.equal(cats.items.length, 1);
assert.notEqual((await request("/v1/directory/categories?limit=1&after=" + cats.next)).items[0].id, cats.items[0].id);
for (const bad of ["after=no", "match=no", "price=6", "rating=NaN", "limit=0", "limit=251"])
  await request("/v1/directory?" + bad, "GET", null, undefined, 400);
const safety = "/v1/places/" + place.id;
await request(
  safety + "/report",
  "POST",
  null,
  { subject: "business", details: "Essai" },
  401,
);
await request(
  safety + "/report",
  "POST",
  owner.token,
  { subject: "user", details: "Essai" },
  404,
);
for (const subject of ["business", "user"]) {
  await request(
    safety + "/report",
    "POST",
    customer.token,
    { subject, details: "Essai de modération" },
    204,
  );
}
await request(
  safety + "/block-publisher",
  "PUT",
  customer.token,
  undefined,
  204,
);
await request(
  safety + "/block-publisher",
  "PUT",
  customer.token,
  undefined,
  204,
);
assert.equal(
  (await request("/v1/places?city=Laval", "GET", customer.token)).some(
    (p) => p.id === place.id,
  ),
  false,
);
assert.equal(
  (await request("/v1/places?city=Laval", "GET", owner.token)).some(
    (p) => p.id === place.id,
  ),
  true,
);
await request(safety, "GET", customer.token, undefined, 404);
const accountDirectory = "/v1/directory?city=Laval&account=" + customer.user_id;
assert.equal((await request(accountDirectory, "GET", customer.token)).items.some(row => row.id === place.id), false);
await request(accountDirectory, "GET", owner.token, undefined, 409);
const resultsLaval = "/v1/directory/results?city=Laval&account=";
assert.equal((await request(resultsLaval + customer.user_id, "GET", customer.token)).items.some(row => row.id === place.id), false);
assert.equal((await request(resultsLaval + owner.user_id, "GET", owner.token)).items.some(row => row.id === place.id), true);
await request(resultsLaval + owner.user_id, "GET", customer.token, undefined, 409);
await request("/v1/directory?account=", "GET", customer.token, undefined, 409);
await request("/v1/me/bookmarks?account=" + customer.user_id, "GET", owner.token, undefined, 409);
await request("/v1/directory/" + place.id, "GET", customer.token, undefined, 404);
assert.equal((await request("/v1/directory/" + place.id, "GET", owner.token)).id, place.id);
await request(safety + "/posts", "GET", customer.token, undefined, 404);
const top = await request("/v1/directory?city=Montreal&limit=1&order=rating");
assert.equal(top.items.length, 1);
assert.equal(top.next, null);
await request("/v1/directory?order=rating&after=" + place.id, "GET", null, undefined, 400);
const blocks = await request(
  "/v1/me/blocked-publishers",
  "GET",
  customer.token,
);
assert.equal(blocks.length, 1);
await request(
  "/v1/me/blocked-publishers/" + blocks[0].id,
  "DELETE",
  owner.token,
  undefined,
  204,
);
assert.equal(
  (await request("/v1/me/blocked-publishers", "GET", customer.token)).length,
  1,
);
await request(
  "/v1/me/blocked-publishers/" + blocks[0].id,
  "DELETE",
  customer.token,
  undefined,
  204,
);
await request(safety, "GET", customer.token);
await request(safety + "/block-publisher", "PUT", customer.token, undefined, 204);
const webBlocks = "/v1/browser/me/publisher-blocks";
const webScope = "?account=" + customer.user_id;
const webReceipt = await request(webBlocks + webScope, "GET", customer.token);
assert.equal(webReceipt.account, customer.user_id);
assert.equal(webReceipt.items.length, 1);
const webBlock = webReceipt.items[0];
assert.deepEqual(Object.keys(webBlock).sort(), ["id", "label"]);
assert.equal((await request("/v1/browser/me", "GET", customer.token)).publisher_block_management_available, true);
await request(webBlocks, "GET", null, undefined, 401);
await request(webBlocks, "GET", customer.token, undefined, 400);
await request(webBlocks + webScope + webScope.replace("?", "&"), "GET", customer.token, undefined, 400);
await request(webBlocks + webScope, "GET", owner.token, undefined, 409);
assert.deepEqual(await request(webBlocks + "/" + webBlock.id + webScope, "DELETE", customer.token),
  { account: customer.user_id, id: webBlock.id, status: "unblocked" });
await request(webBlocks + "/" + webBlock.id + webScope, "DELETE", customer.token, undefined, 404);
assert.deepEqual(await request(webBlocks + webScope, "GET", customer.token), { account: customer.user_id, items: [] });
await request(safety, "GET", customer.token);
console.log("Native blocked-publisher compatibility and account-bound Web unblock receipts verified against disposable PostgreSQL.");
await request(
  "/v1/console/listing-reports",
  "GET",
  customer.token,
  undefined,
  403,
);
const closure = "/v1/me/closure";
await request(closure, "GET", null, undefined, 401);
assert.equal((await request(closure, "GET", customer.token)).request, null);
await request(closure, "POST", customer.token, { confirmation: "" }, 400);
const attempts = await Promise.all(
  [1, 2].map(() =>
    request(closure, "POST", customer.token, { confirmation: "DELETE" }),
  ),
);
assert.equal(attempts[0].request.id, attempts[1].request.id);
assert.equal(attempts[0].request.status, "pending");
assert.equal((await request(closure, "GET", owner.token)).request, null);
const browserClosure = (member) => "/v1/browser/me/closure?account=" + member.user_id;
assert.equal((await request(browserClosure(customer), "GET", customer.token)).request.id, attempts[0].request.id);
for (const method of ["GET", "POST", "DELETE"]) {
  const mismatch = await request(browserClosure(owner), method, customer.token,
    method === "POST" ? { confirmation: "DELETE" } : undefined, 409);
  assert.deepEqual(mismatch, { error: "Session modifiée" });
}
assert.equal((await request(browserClosure(owner), "GET", owner.token)).request, null);
assert.equal((await request(browserClosure(customer), "GET", customer.token)).request.status, "pending");
await request("/v1/console/closures", "GET", customer.token, undefined, 403);
await request(
  "/v1/console/closures/" + attempts[0].request.id + "/start",
  "POST",
  customer.token,
  undefined,
  403,
);
await request(closure, "DELETE", owner.token, undefined, 409);
assert.equal((await request(browserClosure(customer), "DELETE", customer.token)).request.status, "canceled");
for (let retry = 0; retry < 2; retry++)
  assert.equal(
    (await request(closure, "DELETE", customer.token)).request.status,
    "canceled",
  );
const next = await request(browserClosure(customer), "POST", customer.token, {
  confirmation: "DELETE",
});
assert.notEqual(next.request.id, attempts[0].request.id);
console.log("Client closure receipt uses the exact browser account without changing either account on a mismatched session");
const reviewsPath = "/v1/places/" + place.id + "/reviews";
await request(
  reviewsPath,
  "PUT",
  owner.token,
  { rating: 5, body: "Mon commerce" },
  403,
);
const review = await request(reviewsPath, "PUT", customer.token, {
  rating: 4,
  body: "Essai client",
});
assert.equal((await request(reviewsPath))[0].mine, false);
assert.equal((await request(reviewsPath, "GET", customer.token))[0].mine, true);
const browserReviews = (member) => `/v1/browser/places/${place.id}/reviews?account=${member.user_id}`;
for (const method of ["GET", "PUT", "DELETE"]) {
  assert.deepEqual(await request(browserReviews(owner), method, customer.token,
    method === "PUT" ? { rating: 1, body: "Édition de recette au mauvais compte" } : undefined, 409),
  { error: "Session modifiée" });
}
const scopedReview = (await request(browserReviews(customer), "GET", customer.token))[0];
assert.deepEqual({ id: scopedReview.id, rating: scopedReview.rating, body: scopedReview.body, mine: scopedReview.mine },
  { id: review.id, rating: 4, body: "Essai client", mine: true });
console.log("Client review GET, PUT and DELETE reject a mismatched browser account without changing the saved review");
await verifyOwnReviewUnicode({ localApi: api, place, reviewer: customer, reviewId: review.id });
assert.equal(
  (
    await request(reviewsPath, "PUT", customer.token, {
      rating: 5,
      body: "Essai modifié",
    })
  ).id,
  review.id,
);
await request(
  reviewsPath + "/" + review.id + "/reply",
  "PUT",
  customer.token,
  { body: "Réponse" },
  403,
);
const ownerReplyPath = reviewsPath + "/" + review.id + "/reply?account=";
const mismatchedOwnerReply = await request(ownerReplyPath + customer.user_id, "PUT", owner.token,
  { body: "Réponse à ne pas publier" }, 409);
assert.deepEqual(mismatchedOwnerReply, { error: "Session modifiée" });
assert.equal((await request(reviewsPath))[0].owner_reply, null);
await request(ownerReplyPath + owner.user_id, "PUT", owner.token, { body: "Merci de votre visite" }, 204);
assert.equal(
  (await request(reviewsPath))[0].owner_reply,
  "Merci de votre visite",
);
await request(reviewsPath, "DELETE", customer.token, undefined, 204);
assert.deepEqual(await request(reviewsPath), []);
await request(
  "/v1/places/" + place.id + "/posts",
  "POST",
  owner.token,
  { title: "Annonce", body: "Démo" },
  201,
);
await request(
  "/v1/places/" + place.id + "/posts",
  "POST",
  customer.token,
  { title: "Autre", body: "Essai" },
  403,
);
assert.equal(
  (await request("/v1/places/" + place.id + "/posts"))[0].title,
  "Annonce",
);
const postPath = "/v1/places/" + place.id + "/posts";
const publication = { requestId: randomUUID(), title: "Réouverture de recette", body: "Horaire du samedi" };
const scopedPostPath = postPath + "?account=" + owner.user_id;
const postReceipt = { id: publication.requestId, title: publication.title };
const receipts = await Promise.all([
  request(scopedPostPath, "POST", owner.token, publication, 201),
  request(scopedPostPath, "POST", owner.token, publication, 201),
]);
assert.deepEqual(receipts, [postReceipt, postReceipt]);
assert.deepEqual(await request(scopedPostPath, "POST", owner.token, publication, 201), postReceipt);
await request(scopedPostPath, "POST", owner.token, { ...publication, body: "Un autre texte" }, 409);
await request(scopedPostPath, "POST", owner.token, { ...publication, title: "Un autre titre" }, 409);
await request(scopedPostPath, "POST", owner.token,
  { ...publication, requestId: "aaaaaaaa-aaaa-1aaa-aaaa-aaaaaaaaaaaa" }, 400);
await request(scopedPostPath, "POST", owner.token, { ...publication, requestId: publication.requestId + "\n" }, 400);
await request(scopedPostPath, "POST", owner.token, { ...publication, requestId: null }, 400);
await request(postPath + "?account=" + customer.user_id, "POST", owner.token,
  { ...publication, requestId: randomUUID() }, 409);
const publicPosts = await request(postPath);
assert.deepEqual(publicPosts.filter(post => post.id === publication.requestId), [
  { ...postReceipt, body: publication.body, link_url: null },
]);
assert.equal(publicPosts.length, 2, "An actual retry must leave one publication plus the legacy post");
console.log("QMAPS owner-post request ID replay: concurrent retry, exact receipt and one public row verified");
await request(
  "/v1/places/" + place.id + "/guest-settings",
  "PUT",
  owner.token,
  { reservations: false, waitlist: true },
  204,
);
assert.equal(
  (
    await request(
      "/v1/places/" + place.id + "/waitlist",
      "POST",
      customer.token,
      { party_size: 2, name: "Fictif" },
      201,
    )
  ).status,
  "pending",
);
await request(
  "/v1/places/" + place.id + "/bookmark",
  "PUT",
  customer.token,
  undefined,
  204,
);
assert.equal(
  (await request("/v1/me/bookmarks", "GET", customer.token))[0].id,
  place.id,
);
const bookmarkPath = "/v1/places/" + place.id + "/bookmark?account=";
await request(bookmarkPath + customer.user_id, "PUT", owner.token, undefined, 409);
await request(bookmarkPath + owner.user_id, "DELETE", customer.token, undefined, 409);
assert.deepEqual(await request("/v1/me/bookmarks", "GET", owner.token), []);
assert.equal((await request("/v1/me/bookmarks", "GET", customer.token))[0].id, place.id);
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5+sAAAAASUVORK5CYII=",
  "base64",
);
const upload = await fetch(api + "/v1/places/" + place.id + "/photos", {
  method: "POST",
  headers: {
    Authorization: "Bearer " + customer.token,
    "Content-Type": "image/png",
  },
  body: png,
});
assert.equal(upload.status, 201);
const visitorPhoto = (await upload.json()).id;
const photoPath = "/v1/photos/" + visitorPhoto;
const galleryPath = "/v1/places/" + place.id + "/photos";
const browserGallery = galleryPath.replace("/v1/", "/v1/browser/");
const browserPhoto = photoPath.replace("/v1/", "/v1/browser/");
const ownerGalleryScope = "?account=" + owner.user_id;
const customerGalleryScope = "?account=" + customer.user_id;
for (const [path, method, token] of [
  [browserGallery + ownerGalleryScope, "GET", customer.token],
  [browserPhoto + ownerGalleryScope, "DELETE", customer.token],
  [browserPhoto + "/report" + customerGalleryScope, "POST", owner.token],
]) {
  assert.deepEqual(await request(path, method, token, undefined, 409), { error: "Session modifiée" });
}
const rejectedUpload = await fetch(api + browserGallery + ownerGalleryScope, {
  method: "POST",
  headers: {
    Cookie: "__Host-qmaps_session=" + customer.token,
    Origin: "https://qmaps.ca",
    "Content-Type": "image/png",
  },
  body: png,
});
assert.equal(rejectedUpload.status, 409);
assert.deepEqual(await rejectedUpload.json(), { error: "Session modifiée" });
assert.deepEqual((await request(galleryPath)).photos.map(photo => photo.id), [visitorPhoto]);
const image = await fetch(api + photoPath);
assert.equal(image.status, 200);
assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
assert.equal((await request(galleryPath)).photos[0].mine, false);
assert.equal(
  (await request(browserGallery + customerGalleryScope, "GET", customer.token)).photos[0].mine,
  true,
);
await request(photoPath, "DELETE", owner.token, undefined, 404);
await request(photoPath + "/cover", "PUT", owner.token, undefined, 403);
await request(photoPath + "/report", "POST", owner.token, undefined, 204);
await request(photoPath + "/report", "POST", owner.token, undefined, 204);
await request("/v1/console/photo-reports", "GET", owner.token, undefined, 403);
await request(
  "/v1/console/photo-reports/" + visitorPhoto + "/remove",
  "POST",
  owner.token,
  undefined,
  403,
);
const ownerUpload = await fetch(api + browserGallery + ownerGalleryScope, {
  method: "POST",
  headers: {
    Cookie: "__Host-qmaps_session=" + owner.token,
    Origin: "https://qmaps.ca",
    "Content-Type": "image/png",
  },
  body: png,
});
assert.equal(ownerUpload.status, 201);
const ownerPhoto = (await ownerUpload.json()).id;
const ownerBrowserCover = "/v1/browser/photos/" + ownerPhoto + "/cover";
assert.deepEqual(
  await request(ownerBrowserCover + customerGalleryScope, "PUT", owner.token, undefined, 409),
  { error: "Session modifiée" },
);
assert.ok((await request(galleryPath)).photos.every(photo => !photo.cover));
await request(
  ownerBrowserCover + ownerGalleryScope,
  "PUT",
  owner.token,
  undefined,
  204,
);
const gallery = await request(galleryPath);
assert.equal(gallery.photos[0].id, ownerPhoto);
assert.equal(gallery.photos[0].cover, true);
assert.equal(gallery.photos[0].merchant_photo, true);
await request(photoPath, "DELETE", customer.token, undefined, 204);
console.log("QMAPS owned media requests reject a changed account without changing the gallery.");
// A signed-in merchant can personalize its own existing listing, not change
// ownership, location, visibility, or another merchant's listing.
const profilePath = `/v1/places/${place.id}/profile`;
const ownerIdentity = (await request("/v1/me", "GET", owner.token)).id;
const profileQuery = `${profilePath}?account=${ownerIdentity}`;
const edits = { name: "Librairie QMAPS de recette", description: "Une description choisie par le propriétaire." };
await request(profilePath, "GET", null, undefined, 401);
await request(profilePath, "GET", customer.token, undefined, 404);
await request(profilePath, "PUT", customer.token, edits, 404);
await request(profileQuery, "PUT", customer.token, edits, 409);
await request(profileQuery, "PUT", owner.token, { ...edits, is_active: false }, 400);
assert.equal((await request(profileQuery, "GET", owner.token)).id, place.id);
assert.deepEqual(await request(profileQuery, "PUT", owner.token, edits), { id: place.id, ...edits });
const editedPublic = await request(`/v1/places/${place.id}`);
assert.equal(editedPublic.id, place.id);
assert.equal(editedPublic.name, edits.name);
assert.equal(editedPublic.description, edits.description);
assert.equal(editedPublic.city, place.city);

// Two editors for the same owner can read the same baseline. A delayed save
// must not overwrite an intervening description even when it edits the name.
const profileFields = ({ name, description }) => ({ name, description });
const readOwnerProfile = () => request(profileQuery, "GET", owner.token);
const guardedSave = (fields, expected, status = 200) =>
  request(profileQuery, "PUT", owner.token, { ...fields, expected }, status);
assert.deepEqual(await guardedSave({ name: edits.name, description: "" }, edits), {
  id: place.id, name: edits.name, description: null,
});
const firstEditor = profileFields(await readOwnerProfile());
const secondEditor = profileFields(await readOwnerProfile());
assert.deepEqual(firstEditor, { name: edits.name, description: null });
assert.deepEqual(secondEditor, firstEditor);
const descriptionEdit = { name: secondEditor.name, description: "Description enregistrée dans le deuxième onglet." };
assert.deepEqual(await guardedSave(descriptionEdit, secondEditor), { id: place.id, ...descriptionEdit });
const nameEdit = { name: "Librairie de quartier", description: "" };
const staleProfile = { error: "La fiche a changé depuis sa lecture" };
assert.deepEqual(await guardedSave(nameEdit, firstEditor, 409), staleProfile);
assert.deepEqual(await readOwnerProfile(), { id: place.id, ...descriptionEdit });
assert.deepEqual(profileFields(await request(`/v1/places/${place.id}`)), descriptionEdit);

for (const malformedExpectation of [
  null, [], "version", {}, { description: null }, { name: descriptionEdit.name },
  { name: false, description: null }, { name: descriptionEdit.name, description: 12 },
]) {
  await guardedSave(nameEdit, malformedExpectation, 400);
}
assert.deepEqual(await readOwnerProfile(), { id: place.id, ...descriptionEdit });
assert.deepEqual(profileFields(await request(`/v1/places/${place.id}`)), descriptionEdit);

const refreshedEditor = profileFields(await readOwnerProfile());
const refreshedEdit = { name: nameEdit.name, description: refreshedEditor.description };
assert.deepEqual(await guardedSave(refreshedEdit, refreshedEditor), { id: place.id, ...refreshedEdit });
assert.deepEqual(profileFields(await request(`/v1/places/${place.id}`)), refreshedEdit);

// Race two ordinary saves against one baseline. Which one reaches PostgreSQL
// first is irrelevant; only its exact content can remain visible.
const sharedBaseline = profileFields(await readOwnerProfile());
const alternatives = [
  { ...sharedBaseline, name: "Librairie rayon nord" },
  { ...sharedBaseline, description: "Rayon jeunesse agrandi." },
];
const outcomes = await Promise.all(alternatives.map(async fields => {
  const response = await fetch(api + profileQuery, {
    method: "PUT",
    headers: { Authorization: "Bearer " + owner.token, "Content-Type": "application/json" },
    body: JSON.stringify({ ...fields, expected: sharedBaseline }),
    redirect: "error", signal: AbortSignal.timeout(10_000),
  });
  return { status: response.status, result: await response.json(), fields };
}));
assert.deepEqual(outcomes.map(({ status }) => status).sort((a, b) => a - b), [200, 409]);
const winner = outcomes.find(outcome => outcome.status === 200);
const loser = outcomes.find(outcome => outcome.status === 409);
assert.deepEqual(winner.result, { id: place.id, ...winner.fields });
assert.deepEqual(loser.result, staleProfile);
assert.deepEqual(await readOwnerProfile(), { id: place.id, ...winner.fields });
assert.deepEqual(profileFields(await request(`/v1/places/${place.id}`)), winner.fields);
console.log("Guarded merchant profile edits preserve intervening saves and confirm one winner for concurrent saves.");

await request(
  "/v1/photos/" + ownerPhoto,
  "DELETE",
  owner.token,
  undefined,
  204,
);
assert.deepEqual((await request(galleryPath)).photos, []);
const recovery = await request("/v1/accounts/recover", "POST", null, {
  handle,
  password: password + "xx",
  recovery_code: owner.recovery_code,
});
assert.notEqual(recovery.recovery_code, owner.recovery_code);
await request("/v1/me", "GET", owner.token, undefined, 401);
await request(
  "/v1/accounts/recover",
  "POST",
  null,
  { handle, password: password + "zz", recovery_code: owner.recovery_code },
  401,
);
await request("/v1/accounts/logout", "POST", recovery.token, undefined, 204);
await request("/v1/me", "GET", recovery.token, undefined, 401);
console.log(
  "Independent account lifecycle, customer and merchant permissions, catalogue and media passed.",
);

const origin = "https://qmaps.ca";
const browserHandle = "web-" + handle;
const browserPath = api + "/v1/browser";
const anonymousLogout = (originHeader) =>
  fetch(browserPath + "/accounts/logout", {
    method: "POST",
    headers: originHeader ? { Origin: originHeader } : {},
  });
for (const host of [origin, "https://www.qmaps.ca", "https://qmaps.takatak.ca"]) {
  const accepted = await anonymousLogout(host);
  assert.equal(accepted.status, 204, host);
  const expired = accepted.headers.get("set-cookie") ?? "";
  assert.match(expired, /^__Host-qmaps_session=;/);
  assert.match(expired, /; Max-Age=0$/);
  assert.doesNotMatch(expired, /;\s*Domain=/i);
}
for (const host of [undefined, "https://takatak.ca", "https://qmaps.takatak.ca.example.invalid"]) {
  const refused = await anonymousLogout(host);
  assert.equal(refused.status, 403, host);
  assert.equal(refused.headers.get("set-cookie"), null);
}
const attempt = (originHeader) =>
  fetch(browserPath + "/accounts/register", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: originHeader },
    body: JSON.stringify({ handle: browserHandle, password }),
  });
assert.equal((await attempt("https://example.invalid")).status, 403);
const registered = await attempt(origin);
assert.equal(registered.status, 201);
const cookies = registered.headers.get("set-cookie");
assert.match(cookies, /HttpOnly/);
assert.match(cookies, /Secure/);
assert.match(cookies, /SameSite=Strict/);
assert.equal((await registered.json()).token, undefined);
const cookie = cookies.split(";")[0];
assert.equal(
  (await fetch(browserPath + "/me", { headers: { Cookie: cookie } })).status,
  200,
);
assert.equal(
  (await fetch(browserPath + "/console", { headers: { Cookie: cookie } }))
    .status,
  403,
);
assert.equal((await fetch(browserPath + "/console")).status, 401);
assert.equal(
  (
    await fetch(browserPath + "/accounts/logout", {
      method: "POST",
      headers: { Origin: origin, Cookie: cookie },
    })
  ).status,
  204,
);
assert.equal(
  (await fetch(browserPath + "/me", { headers: { Cookie: cookie } })).status,
  401,
);
console.log(
  "Independent browser sessions, CSRF, role checks and logout passed.",
);

await verifyDirectoryPreferenceReconnect(api, {
  handle: browserHandle, password, first: bistro.id, second: place.id, categoryId: restaurant.id,
});

await verifyPlaceCreationReceipt(request);
