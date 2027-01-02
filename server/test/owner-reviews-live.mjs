import assert from "node:assert/strict";

export async function verifyOwnerReviewPaging({ localApi, owner, observer, otherOwner, place, second, other, seed }) {
  const origin = new URL(localApi);
  assert.ok(origin.protocol === "http:" && origin.hostname === "127.0.0.1", "A disposable local API is required");
  const route = (listing, params = {}) => `/v1/browser/places/${listing.id}/owner-reviews?${new URLSearchParams(params)}`;
  const scope = (member) => ({ account: member.user_id });
  const reviewId = (number) => `${place.id.slice(0, 24)}${number.toString(16).padStart(12, "0")}`;

  async function request(path, { member, method = "GET", body,
    json = body === undefined ? undefined : JSON.stringify(body), status = 200 } = {}) {
    const url = new URL(path, origin);
    const response = await fetch(url, {
      method, redirect: "error", signal: AbortSignal.timeout(10000),
      headers: {
        ...(member ? { Cookie: `__Host-qmaps_session=${member.token}` } : {}),
        ...(json === undefined ? {} : { "Content-Type": "application/json", Origin: "https://qmaps.ca" }),
      },
      body: json,
    });
    if (Array.isArray(status)) assert.ok(status.includes(response.status), method + " " + url.pathname + " " + response.status);
    else assert.equal(response.status, status, method + " " + url.pathname);
    if (url.pathname.endsWith("/owner-reviews")) {
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.match(response.headers.get("content-type") ?? "", /^application\/json(?:;|$)/i);
    }
    const payload = response.status === 204 ? null : await response.json();
    return Array.isArray(status) ? { status: response.status, payload } : payload;
  }

  // Match the public routing checks before any account or review data is supplied.
  for (const base of ["/v1", "/v1/browser"]) {
    const path = `${base}/places/${place.id}/owner-reviews`;
    assert.deepEqual(await request(path, { status: 401 }), { error: "Connexion requise" });
  }

  await seed(`WITH fixtures AS MATERIALIZED (
    SELECT n,gen_random_uuid() AS author FROM generate_series(1,105) n
  ), authors AS (
    INSERT INTO auth.users(id) SELECT author FROM fixtures RETURNING id
  ) INSERT INTO public.reviews(id,business_id,user_id,rating,body,created_at,moderation_status)
    SELECT (left(:'first_place',24) || lpad(to_hex(f.n),12,'0'))::uuid,
      CASE WHEN f.n=105 THEN :'second_place'::uuid ELSE :'first_place'::uuid END,
      authors.id, 4, 'Avis de recette ' || f.n,
      '2026-11-01T00:00:00Z'::timestamptz +
        (CASE WHEN f.n < 100 THEN 22 WHEN f.n <= 101 THEN 21 WHEN f.n = 102 THEN 20 ELSE 23 END) * interval '1 microsecond',
      CASE WHEN f.n=103 THEN 'hidden' WHEN f.n=104 THEN 'needs_review' ELSE 'visible' END
    FROM fixtures f JOIN authors ON authors.id=f.author;`);

  const catalogue = async () => {
    const list = await request(`/v1/browser/me/places?${new URLSearchParams(scope(owner))}`, { member: owner });
    return Object.fromEntries(list.map(item => [item.id, item.owner_review_paging_available]));
  };
  assert.equal((await catalogue())[place.id], true);
  const publicDetail = await request(`/v1/browser/places/${place.id}`);
  assert.ok(!("owner_review_paging_available" in publicDetail));
  assert.deepEqual(await request(route(place, scope(owner)), { status: 401 }), { error: "Connexion requise" });
  assert.deepEqual(await request(route(place, scope(owner)), { member: observer, status: 409 }), { error: "Session modifiée" });
  for (const member of [observer, otherOwner]) {
    assert.deepEqual(await request(route(place, scope(member)), { member, status: 404 }), { error: "Avis introuvables" });
    assert.deepEqual(await request(route(place, { ...scope(member), review: reviewId(101) }), { member, status: 404 }),
      { error: "Avis introuvables" });
  }
  await request(route(place), { member: owner, status: 400 });
  await request(route(place, scope(owner)) + `&account=${owner.user_id}`, { member: owner, status: 400 });

  const first = await request(route(place, scope(owner)), { member: owner });
  const ids = (page) => page.items.map((item) => item.id);
  assert.deepEqual(ids(first), Array.from({ length: 100 }, (_, i) => reviewId(i + 1)));
  assert.match(first.nextAfter, /^[A-Za-z0-9_-]+$/);
  assert.equal(first.items.at(-1).created_at, "2026-11-01T00:00:00.000021Z");
  const next = await request(route(place, { ...scope(owner), after: first.nextAfter }), { member: owner });
  assert.deepEqual(ids(next), [reviewId(101), reviewId(102)]);
  assert.deepEqual(next.items.map((item) => item.created_at), [
    "2026-11-01T00:00:00.000021Z", "2026-11-01T00:00:00.000020Z",
  ]);
  assert.equal(next.nextAfter, null);
  assert.equal(new Set([...ids(first), ...ids(next)]).size, 102);
  for (const item of [...first.items, ...next.items]) assert.match(item.reviewVersion, /^[a-f0-9]{64}$/);
  const publicFeed = await request(`/v1/browser/places/${place.id}/reviews`);
  assert.ok(Array.isArray(publicFeed));
  assert.deepEqual(publicFeed.map((item) => item.id), ids(first));
  assert.ok(publicFeed.every(item => !Object.hasOwn(item, "reviewVersion")));

  const invalid = Buffer.from(JSON.stringify([place.id, owner.user_id, "2026-02-30T00:00:00.000021Z", reviewId(100)])).toString("base64url");
  for (const after of ["", invalid, first.nextAfter + "="]) {
    await request(route(place, { ...scope(owner), after }), { member: owner, status: 400 });
  }
  await request(route(second, { ...scope(owner), after: first.nextAfter }), { member: owner, status: 400 });
  await request(route(other, { ...scope(otherOwner), after: first.nextAfter }), { member: otherOwner, status: 400 });
  await request(route(place, { ...scope(owner), after: first.nextAfter, review: reviewId(101) }), { member: owner, status: 400 });

  const exactReview = (review) => request(route(place, { ...scope(owner), review }), { member: owner });
  for (const excluded of [reviewId(103), reviewId(104), reviewId(105)]) {
    assert.deepEqual(await exactReview(excluded), { items: [], nextAfter: null });
  }
  assert.deepEqual(await request(route(other, scope(otherOwner)), { member: otherOwner }), { items: [], nextAfter: null });

  // The author can edit the same review without changing its ID. Neither a
  // stale draft nor a second tab should overwrite what the merchant just read.
  const original = next.items[1];
  const current = async () => (await exactReview(original.id)).items[0];
  const target = `/v1/browser/places/${place.id}/reviews/${original.id}/reply?${new URLSearchParams(scope(owner))}`;
  const publish = (reviewVersion, body, status) => request(target, {
    member: owner, method: "PUT", body: { reply: { body, reviewVersion } }, status,
  });
  const conflict = { error: "L’avis ou la réponse a changé depuis la lecture" };
  const change = fields => seed(`UPDATE public.reviews SET ${fields}
    WHERE business_id=:'first_place' AND id=(left(:'first_place',24) || lpad(to_hex(102),12,'0'))::uuid;`);
  assert.deepEqual(await current(), original);
  for (const invalid of [undefined, null, 1, "", "a".repeat(63), "A".repeat(64), "g".repeat(64), "a".repeat(65)]) {
    await publish(invalid, "Réponse sans version valide", 400);
  }
  assert.deepEqual(await current(), original);
  try {
    await change("body='Avis de recette modifié'");
    const edited = await current();
    assert.equal(edited.body, "Avis de recette modifié");
    assert.notEqual(edited.reviewVersion, original.reviewVersion);
    assert.deepEqual(await publish(original.reviewVersion, "Réponse à un ancien texte", 409), conflict);
    assert.deepEqual(await current(), edited);
    await change("rating=2");
    const rerated = await current();
    assert.equal(rerated.rating, 2);
    assert.notEqual(rerated.reviewVersion, edited.reviewVersion);
    assert.deepEqual(await publish(edited.reviewVersion, "Réponse à une ancienne note", 409), conflict);
    assert.deepEqual(await current(), rerated);

    const tabs = ["Réponse du premier onglet", "Réponse du second onglet"];
    const results = await Promise.all(tabs.map(message => publish(rerated.reviewVersion, message, [204, 409])));
    const winner = results.findIndex(result => result.status === 204);
    assert.notEqual(winner, -1);
    assert.deepEqual(results[1 - winner], { status: 409, payload: conflict });
    const published = await current();
    assert.equal(published.owner_reply, tabs[winner]);
    assert.notEqual(published.reviewVersion, rerated.reviewVersion);
    assert.deepEqual(await publish(rerated.reviewVersion, "Nouvel envoi périmé", 409), conflict);
    assert.deepEqual(await current(), published);
    await publish(published.reviewVersion, "Réponse après relecture", 204);
    assert.equal((await current()).owner_reply, "Réponse après relecture");
  } finally {
    await change("body='Avis de recette 102',rating=4,owner_reply=NULL,owner_replied_at=NULL");
  }
  assert.deepEqual(await current(), original);
  console.log("Owner review versions: author edits and stale replies refused, one concurrent reply published and reread.");

  const older = reviewId(101);
  const reply = `/v1/browser/places/${place.id}/reviews/${older}/reply?${new URLSearchParams(scope(owner))}`;
  const body = { body: "Réponse de recette à un avis ancien." };
  assert.equal((await exactReview(older)).items[0].owner_reply, null);
  await request(reply, { method: "PUT", body, status: 401 });
  await request(reply, { member: otherOwner, method: "PUT", body, status: 409 });
  const otherReply = `/v1/browser/places/${place.id}/reviews/${older}/reply?${new URLSearchParams(scope(otherOwner))}`;
  const guarded = { reply: { ...body, reviewVersion: next.items[0].reviewVersion } };
  await request(reply.split("?")[0], { member: owner, method: "PUT", body: guarded, status: 400 });
  await request(reply, { member: owner, method: "PUT", body: guarded.reply, status: 400 });
  await request(reply, { member: owner, method: "PUT", body: { ...body, ...guarded }, status: 400 });
  assert.deepEqual(await request(reply, { member: otherOwner, method: "PUT", body: guarded, status: 409 }),
    { error: "Session modifiée" });
  assert.deepEqual(await request(otherReply, { member: otherOwner, method: "PUT", body: guarded, status: 403 }),
    { error: "Accès refusé" });
  // This fixture accepted publication terms. SQL rejects the ownership check
  // with 42501, which the HTTP boundary projects to a generic 403.
  assert.deepEqual(await request(otherReply, { member: otherOwner, method: "PUT", body, status: 403 }),
    { error: "Accès refusé" });
  assert.equal((await exactReview(older)).items[0].owner_reply, null);
  await request(reply, { member: owner, method: "PUT", body, status: 204 });
  const exact = await exactReview(older);
  assert.deepEqual(ids(exact), [older]);
  assert.equal(exact.items[0].owner_reply, body.body);
  assert.equal(exact.nextAfter, null);
  assert.deepEqual(ids(await request(route(place, { ...scope(owner), after: first.nextAfter }), { member: owner })), ids(next));

  // Moderation may hide a review after its editor opened. The empty exact
  // result is distinct from losing the business, and must not hide its neighbour.
  const setVisibility = visible => seed(`UPDATE public.reviews SET moderation_status='${visible ? "visible" : "hidden"}'
    WHERE business_id=:'first_place' AND id=(left(:'first_place',24) || lpad(to_hex(101),12,'0'))::uuid;`);
  await setVisibility(false);
  try {
    assert.deepEqual(await request(reply, { member: owner, method: "PUT", body: guarded, status: 404 }),
      { error: "Avis introuvable" });
    assert.deepEqual(await request(reply, { member: owner, method: "PUT", body: { body: "Réponse tardive" }, status: 404 }),
      { error: "Avis introuvable" });
    assert.deepEqual(await exactReview(older), { items: [], nextAfter: null });
    assert.deepEqual(ids(await request(route(place, { ...scope(owner), after: first.nextAfter }), { member: owner })), [reviewId(102)]);
  } finally {
    await setVisibility(true);
  }
  assert.deepEqual(await exactReview(older), exact);
  console.log("Owner reviews: hidden review refused, neighbour retained and prior reply unchanged after restoration.");

  // A block made in a different session can hide the author after the editor
  // opens. Keep the exact read and write in sync, including on older pages.
  const blockedReview = `FROM public.businesses b JOIN public.reviews r ON r.business_id=b.id
    WHERE b.id=:'first_place' AND r.id=(left(:'first_place',24) || lpad(to_hex(101),12,'0'))::uuid`;
  await seed(`INSERT INTO qmaps_private.publisher_blocks(viewer,publisher,label)
    SELECT b.owner_user_id,r.user_id,'Auteur de recette' ${blockedReview};`);
  try {
    assert.deepEqual(await exactReview(older), { items: [], nextAfter: null });
    assert.deepEqual(ids(await request(route(place, { ...scope(owner), after: first.nextAfter }), { member: owner })), [reviewId(102)]);
    assert.deepEqual(await request(reply, { member: owner, method: "PUT", body: { body: "Réponse après blocage" }, status: 404 }),
      { error: "Avis introuvable" });
  } finally {
    await seed(`DELETE FROM qmaps_private.publisher_blocks
      WHERE (viewer,publisher) IN (SELECT b.owner_user_id,r.user_id ${blockedReview});`);
  }
  assert.deepEqual(await exactReview(older), exact);
  console.log("Owner reviews: blocked author excluded from replies and exact reads, prior reply and neighbour retained.");

  // Exercise the capability through both the catalogue and health rather
  // than mistaking a healthy, active listing for a working scoped workflow.
  const setSecondActive = active => seed(`UPDATE public.businesses SET is_active=${active} WHERE id=:'second_place';`);
  await setSecondActive(false);
  try {
    const permissions = [
      ["SELECT (owner_reply) ON public.reviews", route(place, scope(owner))],
      ["SELECT (display_name) ON public.profiles", route(place, scope(owner))],
      ["EXECUTE ON FUNCTION public.qmaps_can_see_publisher(uuid)", route(place, scope(owner))],
      ["EXECUTE ON FUNCTION public.qmaps_publish_owner_reply(uuid,uuid,text)", reply],
    ];
    for (const [permission, path] of permissions) {
      await seed(`REVOKE ${permission} FROM authenticated;`);
      try {
        const capabilities = await catalogue();
        assert.equal(capabilities[place.id], null, permission);
        assert.equal(capabilities[second.id], false);
        for (const health of ["/v1/health", "/v1/browser/health"]) {
          assert.deepEqual(await request(health, { status: 503 }), { error: "Service temporairement indisponible" });
        }
        const operation = path === reply ? { method: "PUT", body } : {};
        assert.deepEqual(await request(path, { member: owner, status: 403, ...operation }), { error: "Accès refusé" });
      } finally {
        await seed(`GRANT ${permission} TO authenticated;`);
      }
      assert.equal((await catalogue())[place.id], true);
      assert.deepEqual(await exactReview(older), exact);
    }
  } finally {
    await setSecondActive(true);
  }
  for (const health of ["/v1/health", "/v1/browser/health"]) await request(health);
  const fullReply = "🍁".repeat(2000);
  await request(reply, { member: owner, method: "PUT", body: { body: fullReply }, status: 204 });
  assert.equal((await exactReview(older)).items[0].owner_reply, fullReply);
  const replacement = "🏪".repeat(2000);
  const escaped = JSON.stringify({ body: replacement }).replaceAll("🏪", "\\ud83c\\udfea");
  assert.ok(Buffer.byteLength(escaped) > 16384);
  await request(reply, { member: owner, method: "PUT", json: escaped, status: 204 });
  const unicodeReceipt = await exactReview(older);
  assert.equal(unicodeReceipt.items[0].owner_reply, replacement);
  for (const invalid of [replacement + "🍁", "   ", "aucun\u0000texte", "unicode\ud83c"]) {
    await request(reply, { member: owner, method: "PUT", body: { body: invalid }, status: 400 });
  }
  assert.deepEqual(await exactReview(older), unicodeReceipt);
  console.log(`Owner review reply preserves 2,000 Unicode code points in raw UTF-8 and ${Buffer.byteLength(escaped)} escaped JSON bytes; invalid replies leave the exact receipt intact.`);
  console.log("Owner reviews: 102 visible rows, stable microsecond tie, old public array, scoped older reply and exact receipt verified.");
  console.log("Owner reviews: missing read or publication privileges remove the active capability and readiness until restored.");
}
