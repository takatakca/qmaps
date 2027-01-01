import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyOwnReviewRead({
  localApi, place, otherPlace, reviewer, owner, observer, admin, oldestReview, reviewSql, publicIds,
}) {
  const origin = new URL(localApi);
  assert.ok(origin.protocol === "http:" && origin.hostname === "127.0.0.1", "A disposable local API is required");
  const account = (member) => new URLSearchParams({ account: member.user_id }).toString();
  const feed = (prefix, placeId = place.id) => `${prefix}/places/${placeId}/reviews`;
  const own = (prefix, member, placeId) => `${feed(prefix, placeId)}/mine?${account(member)}`;

  async function request(path, { member, headers = {}, status = 200 } = {}) {
    const browser = path.startsWith("/v1/browser/");
    const response = await fetch(new URL(path, origin), {
      redirect: "error", signal: AbortSignal.timeout(10000),
      headers: {
        ...(member && (browser ? { Cookie: `__Host-qmaps_session=${member.token}` }
          : { Authorization: `Bearer ${member.token}` })),
        ...headers,
      },
    });
    const value = await response.json();
    assert.equal(response.status, status, `GET ${path}${value?.error ? ` (${value.error})` : ""}`);
    if (path.includes("/reviews/mine")) assert.equal(response.headers.get("cache-control"), "private, no-store");
    return value;
  }

  reviewSql(`UPDATE public.reviews SET hidden_at=now(), hidden_reason='Raison privée de recette',
    owner_reply='Ancienne réponse du commerçant', owner_replied_at=now()
    WHERE business_id=:'review_place' AND user_id=:'reviewer';`);
  const review = { id: oldestReview, user_id: reviewer.user_id,
    body: "Avis visible hors de la page récente", rating: 4, status: "hidden" };
  const receipt = { placeId: place.id, review };

  for (const prefix of ["/v1", "/v1/browser"]) {
    assert.deepEqual(await request(own(prefix, reviewer), { member: reviewer }), receipt);
    const me = await request(`${prefix}/me`, { member: reviewer });
    assert.equal(me.own_review_read_available, true);
    assert.equal(me.id, reviewer.user_id);

    assert.deepEqual(await request(own(prefix, reviewer), { status: 401 }), { error: "Connexion requise" });
    assert.deepEqual(await request(own(prefix, reviewer), { member: observer, status: 409 }),
      { error: "Session modifiée" });
    assert.deepEqual(await request(own(prefix, owner), { member: owner }),
      { placeId: place.id, review: null, isOwner: true });
    for (const member of [observer, admin]) {
      assert.deepEqual(await request(own(prefix, member), { member }), { placeId: place.id, review: null });
    }
    assert.deepEqual(await request(own(prefix, admin) + `&review=${oldestReview}&user_id=${reviewer.user_id}`, { member: admin }),
      { placeId: place.id, review: null });
    for (const suffix of ["", "?account=", "?account=invalide", `?${account(reviewer)}&${account(reviewer)}`]) {
      await request(`${feed(prefix)}/mine${suffix}`, { member: reviewer, status: 400 });
    }
    assert.deepEqual(await request(own(prefix, reviewer, otherPlace.id), { member: reviewer }),
      { placeId: otherPlace.id, review: null });
    await request(own(prefix, reviewer, randomUUID()), { member: reviewer, status: 404 });
    for (const member of [undefined, reviewer, observer, admin]) {
      const publicFeed = await request(feed(prefix), { member });
      assert.ok(Array.isArray(publicFeed));
      assert.deepEqual(publicFeed.map(row => row.id), publicIds);
      assert.ok(publicFeed.every(row => row.mine === false));
    }
  }
  await request(own("/v1/browser", reviewer), { headers: { Authorization: `Bearer ${reviewer.token}` }, status: 401 });
  await request(own("/v1", reviewer), { headers: { Cookie: `__Host-qmaps_session=${reviewer.token}` }, status: 401 });
  await request(own("/v1/browser", reviewer), { headers: { Cookie: "__Host-qmaps_session=invalid" }, status: 401 });

  const readOwn = () => request(own("/v1/browser", reviewer), { member: reviewer });
  const terms = await request("/v1/browser/me/publication-terms", { member: reviewer });
  assert.equal(terms.accepted, false, "The private read does not require accepting publication terms");

  reviewSql(`UPDATE public.reviews SET body=NULL, moderation_status='needs_review'
    WHERE business_id=:'review_place' AND user_id=:'reviewer';`);
  assert.deepEqual(await readOwn(), { placeId: place.id,
    review: { ...review, body: null, status: "needs_review" } });
  assert.deepEqual((await request(feed("/v1/browser"), { member: reviewer })).map(row => row.id), publicIds);

  reviewSql(`UPDATE public.reviews SET moderation_status='trusted'
    WHERE business_id=:'review_place' AND user_id=:'reviewer';`);
  assert.deepEqual(await readOwn(), { placeId: place.id,
    review: { ...review, body: null, status: "visible" } });
  assert.deepEqual((await request(feed("/v1/browser"), { member: reviewer })).filter(row => row.mine).map(row => row.id),
    [oldestReview]);
  reviewSql(`UPDATE public.reviews SET moderation_status='visible'
    WHERE business_id=:'review_place' AND user_id=:'reviewer';`);
  assert.equal((await readOwn()).review.status, "visible");

  reviewSql(`UPDATE public.businesses SET is_active=false WHERE id=:'review_place';`);
  await request(own("/v1/browser", reviewer), { member: reviewer, status: 404 });
  reviewSql(`UPDATE public.businesses SET is_active=true WHERE id=:'review_place';
    INSERT INTO qmaps_private.publisher_blocks(viewer,publisher,label)
    SELECT :'reviewer',owner_user_id,'Recette d’avis privé' FROM public.businesses WHERE id=:'review_place';`);
  await request(own("/v1/browser", reviewer), { member: reviewer, status: 404 });
  reviewSql(`DELETE FROM qmaps_private.publisher_blocks
    WHERE viewer=:'reviewer' AND publisher=(SELECT owner_user_id FROM public.businesses WHERE id=:'review_place');`);
  assert.equal((await readOwn()).review.status, "visible");
  console.log("QMAPS own review: native and browser isolation, exact listing/account, private moderation state, public feed unchanged.");
}

export async function verifyOwnReviewUnicode({ localApi, place, reviewer, reviewId }) {
  const origin = new URL(localApi);
  assert.ok(origin.protocol === "http:" && ["127.0.0.1", "localhost"].includes(origin.hostname));
  const reviews = `/places/${place.id}/reviews`;
  const account = new URLSearchParams({ account: reviewer.user_id });
  async function request(path, { browser = true, body, status = 200 } = {}) {
    const method = body === undefined ? "GET" : "PUT";
    const response = await fetch(new URL(`/v1${browser ? "/browser" : ""}${path}?${account}`, origin), {
      method, body, redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: {
        ...(browser ? { Cookie: `__Host-qmaps_session=${reviewer.token}` } : { Authorization: `Bearer ${reviewer.token}` }),
        ...(body !== undefined && { "Content-Type": "application/json", ...(browser && { Origin: "https://qmaps.ca" }) }),
      },
    });
    const value = await response.json();
    assert.equal(response.status, status, `${method} ${path}${value?.error ? ` (${value.error})` : ""}`);
    return value;
  }

  const rawText = "🍁".repeat(4000);
  const escapedText = "🧪".repeat(4000);
  const payload = body => JSON.stringify({ rating: 5, body });
  const escaped = payload(escapedText).replace(/[\uD800-\uDFFF]/g, unit => `\\u${unit.charCodeAt(0).toString(16)}`);
  const read = () => request(`${reviews}/mine`);
  assert.deepEqual(await request(reviews, { body: payload(rawText) }), { id: reviewId });
  assert.equal((await read()).review.body, rawText);
  assert.deepEqual(await request(reviews, { body: escaped, browser: false }), { id: reviewId });
  const updated = await read();
  assert.deepEqual({ placeId: updated.placeId, id: updated.review.id, author: updated.review.user_id,
    rating: updated.review.rating, body: updated.review.body },
    { placeId: place.id, id: reviewId, author: reviewer.user_id, rating: 5, body: escapedText });
  for (const invalid of [payload(escapedText + "x"), payload(""), payload("mal\0formé"), payload("surrogate \uD800"),
    Buffer.concat([Buffer.from('{"rating":5,"body":"'), Buffer.from([0x80]), Buffer.from('"}')])]) {
    await request(reviews, { body: invalid, status: 400 });
  }
  assert.deepEqual(await read(), updated);
  console.log(`QMAPS client review: 4000 Unicode code points preserved in UTF-8 and ${Buffer.byteLength(escaped)} escaped JSON bytes; exact receipt unchanged by invalid text.`);
}
