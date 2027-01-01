import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyOwnedStorefrontAction({ localApi, owner, observer, fixtureSql, baseline = false }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use a disposable loopback API");
  const place = randomUUID(), other = randomUUID(), post = randomUUID();
  const demo = "a9bf0001-0000-4000-8000-000000000001";
  const path = (id = place) => `places/${id}/storefront-action`;
  const bound = (route, member) => `${route}?${new URLSearchParams({ account: member.user_id })}`;
  async function send(route, { member, method = "GET", data, status = 200, browser = true,
    browserOrigin = "https://qmaps.ca", privateCache = false } = {}) {
    const response = await fetch(new URL(`/v1/${browser ? "browser/" : ""}${route}`, origin), {
      method, redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: {
        ...(browser && { Origin: browserOrigin }),
        ...(member && (browser ? { Cookie: `__Host-qmaps_session=${member.token}` } : { Authorization: `Bearer ${member.token}` })),
        ...(data !== undefined && { "Content-Type": "application/json" }),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    assert.equal(response.status, status, `${method} ${route}`);
    if (privateCache) assert.deepEqual(response.headers.get("cache-control")?.split(",").map(v => v.trim()).sort(), ["no-store", "private"]);
    const result = await response.json();
    if (status === 503 && method === "PUT") {
      assert.deepEqual(result, {
        code: "storefront_action_not_attempted", error: "Enregistrement du bouton d’action temporairement indisponible.",
      });
    } else if (status >= 400) assert.deepEqual(Object.keys(result), ["error"]);
    return result;
  }
  const sql = statement => fixtureSql({ place, other, post, demo, owner: owner.user_id, observer: observer.user_id }, statement);
  sql(`INSERT INTO public.businesses(id,name,city,address,owner_user_id)
       VALUES (:'place','Vitrine de recette','Québec','Adresse de recette',:'owner'),
         (:'other','Autre Vitrine de recette','Québec','Adresse de recette',:'observer');
       INSERT INTO public.business_content(id,business_id,kind,title,body,is_published)
       VALUES (:'post',:'place','post','Actualité intacte','Contenu distinct',true);`);
  const draft = { title: "Voir le menu", body: "", linkUrl: "https://example.invalid/menu", published: false };
  const payload = (expected, fields = draft) => ({ expected, fields, confirmed: true });
  const envelope = (action, member = owner, id = place) => ({ account: member.user_id, placeId: id, action });
  const read = (member = owner, options = {}, id = place) =>
    send(bound(path(id), member), { member, privateCache: true, ...options });
  const put = (data, member = owner, options = {}, id = place) =>
    read(member, { method: "PUT", data, ...options }, id);
  const publicAction = async (options) => (await send(`places/${place}`, options)).storefront_action;
  const catalogue = (member = owner) => send(bound("me/places", member), { member });
  const untouched = () => sql("SELECT to_jsonb(c) FROM public.business_content c WHERE id=:'post';").trim();
  const storefrontRow = () => JSON.parse(sql(`SELECT to_jsonb(c) FROM public.business_content c
    WHERE c.business_id=:'place' AND c.kind='action';`).trim() || "null");
  const originalPost = untouched();
  assert.equal(await publicAction(), null);
  if (baseline) {
    await read(owner, { status: 404, privateCache: false });
    await put(payload(null), owner, { status: 404, privateCache: false });
    assert.equal(storefrontRow(), null);
    assert.equal(untouched(), originalPost);
    console.log("Baseline refuses both owner action routes without mutating the storefront or other content.");
    return;
  }
  assert.deepEqual(await read(), envelope(null));
  assert.deepEqual(await read(owner, { browser: false }), envelope(null));
  assert.equal((await catalogue()).find(row => row.id === place)?.owner_storefront_action_available, true);
  assert.equal((await catalogue()).some(row => row.id === other), false);
  assert.equal(Object.hasOwn(await send(`places/${place}`), "owner_storefront_action_available"), false);
  const route = bound(path(), owner);
  for (const method of ["GET", "PUT"]) {
    const data = method === "PUT" ? payload(null) : undefined;
    const options = { method, data, privateCache: true };
    await send(route, { ...options, status: 401 });
    await send(route, { ...options, member: observer, status: 409 });
    await send(path(), { ...options, member: owner, status: 400 });
    await send(route + "&account=" + owner.user_id, { ...options, member: owner, status: 400 });
    await send(path() + "?account=invalid", { ...options, member: owner, status: 400 });
    await read(observer, { ...options, status: 404 });
    await read(owner, { ...options, status: 404 }, other);
  }
  await put(payload(null), owner, { browserOrigin: "https://example.invalid", status: 403 });
  const invalid = [
    { ...payload(null), confirmed: false }, { ...payload(null), expected: undefined },
    { ...payload(null), expected: {} }, { ...payload(null), kind: "post" },
    payload(null, { ...draft, id: post }), payload(null, { ...draft, published: 1 }),
    payload(null, { ...draft, title: " " }), payload(null, { ...draft, title: "🛒".repeat(51) }),
    payload(null, { ...draft, body: "a".repeat(2001) }), payload(null, { ...draft, body: "a\u0000b" }),
    ...["//example.invalid", "http://example.invalid", "javascript:alert(1)", "https:///example.invalid",
      "https://example.invalid:abc", "https://user:pass@example.invalid", "https://@example.invalid",
      "https://example.invalid/foo bar", "https://example.invalid\\menu",
      "https://example.invalid/" + "é".repeat(1000)].map(linkUrl => payload(null, { ...draft, linkUrl })),
  ];
  for (const data of invalid) await put(data, owner, { status: 400 });
  assert.equal(storefrontRow(), null);
  sql("UPDATE public.businesses SET is_active=false WHERE id=:'place';");
  assert.equal((await catalogue()).find(row => row.id === place)?.owner_storefront_action_available, false);
  await read(owner, { status: 404 });
  await put(payload(null), owner, { status: 404 });
  sql("UPDATE public.businesses SET is_active=true,status='hidden' WHERE id=:'place';");
  assert.equal((await catalogue()).find(row => row.id === place)?.owner_storefront_action_available, false);
  await put(payload(null), owner, { status: 404 });
  sql("UPDATE public.businesses SET status='seasonal' WHERE id=:'place';");
  assert.equal((await catalogue()).find(row => row.id === place)?.owner_storefront_action_available, true);
  sql("UPDATE public.businesses SET owner_user_id=:'owner' WHERE id=:'demo';");
  try {
    assert.equal((await catalogue()).find(row => row.id === demo)?.owner_storefront_action_available, false);
    await read(owner, { status: 404 }, demo);
    await put(payload(null), owner, { status: 404 }, demo);
  } finally {
    sql("UPDATE public.businesses SET owner_user_id=NULL WHERE id=:'demo';");
  }

  // A lost PUT response must be verifiable. Simulate partial availability
  // both before creation and while the listing already has a public action.
  async function verifyOutages(action) {
    const reader = "public.qmaps_read_owned_storefront_action(uuid)";
    const writer = "public.qmaps_set_owned_storefront_action(uuid,jsonb,text,text,text,boolean)";
    const before = storefrontRow(), visible = await publicAction();
    for (const routine of [reader, writer]) {
      sql(`REVOKE EXECUTE ON FUNCTION ${routine} FROM authenticated;`);
      try {
        assert.equal((await catalogue()).find(row => row.id === place)?.owner_storefront_action_available, false);
        for (const browser of [true, false]) {
          const data = payload(action);
          const options = { method: "PUT", data, browser, privateCache: true };
          await send(route, { ...options, status: 401 });
          await send(route, { ...options, member: observer, status: 409 });
          await put({ ...data, confirmed: false }, owner, { browser, status: 400 });
          if (routine === reader) {
            await read(owner, { browser, status: 503 });
          } else {
            assert.deepEqual(await read(owner, { browser }), envelope(action));
            await put(data, observer, { browser, status: 404 });
          }
          await put(data, owner, { browser, status: 503 });
          assert.deepEqual(storefrontRow(), before);
          assert.deepEqual(await publicAction({ browser }), visible);
        }
      } finally {
        sql(`GRANT EXECUTE ON FUNCTION ${routine} TO authenticated;`);
      }
      assert.deepEqual(await read(), envelope(action));
    }
  }
  await verifyOutages(null);

  // Creating a draft remains possible before the same account accepts terms.
  sql("UPDATE qmaps_private.accounts SET publication_terms=NULL WHERE user_id=:'owner';");
  assert.deepEqual(await put(payload(null, { ...draft, published: true }), owner, { status: 403 }),
    { error: "Acceptez les conditions de publication dans votre compte QMAPS." });
  const candidates = [{ ...draft, title: "   Voir le menu ", linkUrl: "https://EXAMPLE.INVALID/menu" },
    { ...draft, title: "Réserver une place", linkUrl: "https://example.invalid/reservation" }];
  const writes = await Promise.allSettled(candidates.map((fields, i) => put(payload(null, fields), owner, { browser: i === 0 })));
  assert.equal(writes.filter(item => item.status === "fulfilled").length, 1);
  const winner = writes.findIndex(item => item.status === "fulfilled");
  assert.equal(writes[1 - winner].reason.actual, 409);
  const saved = writes[winner].value;
  assert.match(saved.action.id, /^[a-f0-9-]{36}$/i);
  assert.deepEqual(saved, envelope({ id: saved.action.id, ...candidates[winner],
    title: candidates[winner].title.trim(), linkUrl: new URL(candidates[winner].linkUrl).href }));
  assert.deepEqual(await read(), saved);
  assert.equal(await publicAction(), null, "An unpublished action must remain absent publicly");
  const firstRow = storefrontRow();

  // Legacy stored text stays byte-exact for comparison. It need not pass
  // modern URL normalization to be corrected with a valid replacement.
  sql(`UPDATE public.business_content
    SET body=body||'  ',link_url='https://example.invalid:abc/legacy'
    WHERE business_id=:'place' AND kind='action';`);
  const legacy = { ...saved.action, body: saved.action.body + "  ", linkUrl: "https://example.invalid:abc/legacy" };
  assert.deepEqual(await read(), envelope(legacy));
  assert.deepEqual(await put(payload(saved.action), owner, { status: 409 }),
    { error: "Le bouton d’action a changé depuis sa lecture" });
  const terms = await send("me/publication-terms", { member: owner });
  assert.equal(terms.accepted, false);
  await send("me/publication-terms", { member: owner, method: "PUT", data: { version: terms.version } });
  const published = { ...draft, title: "Commander au commerce", body: "Sur son site.", published: true,
    linkUrl: "https://example.invalid/?service=traiteur" };
  assert.deepEqual(await put(payload(legacy, published)), envelope({ id: legacy.id, ...published }));
  assert.deepEqual(await publicAction({ browser: false }), { title: published.title, body: published.body, link_url: published.linkUrl });
  assert.equal(storefrontRow().id, firstRow.id);
  assert.equal(storefrontRow().created_at, firstRow.created_at);
  await verifyOutages({ id: legacy.id, ...published });
  assert.equal(untouched(), originalPost);

  sql("UPDATE qmaps_private.accounts SET publication_terms=NULL WHERE user_id=:'owner';");
  assert.deepEqual(await put(payload({ id: legacy.id, ...published }, draft)), envelope({ id: legacy.id, ...draft }));
  assert.deepEqual(await read(), envelope({ id: legacy.id, ...draft }));
  assert.equal(await publicAction(), null);
  // A visibility-only change must keep Classic text byte-exact, even when
  // a legacy destination would be rejected on creation or republication.
  sql(`UPDATE public.business_content
    SET title='  Commander  ',body='  Description héritée  ',link_url='https://example.invalid',is_published=true
    WHERE business_id=:'place' AND kind='action';`);
  const legacyVisible = { id: legacy.id, title: "  Commander  ", body: "  Description héritée  ",
    linkUrl: "https://example.invalid", published: true };
  const hidden = { title: legacyVisible.title, body: legacyVisible.body,
    linkUrl: legacyVisible.linkUrl, published: false };
  assert.deepEqual(await put(payload(legacyVisible, hidden)), envelope({ id: legacy.id, ...hidden }));
  assert.deepEqual(await read(), envelope({ id: legacy.id, ...hidden }));
  assert.equal(await publicAction(), null);

  sql(`UPDATE public.business_content SET link_url='https://example.invalid:abc/legacy',is_published=true
    WHERE business_id=:'place' AND kind='action';`);
  const unsupported = { ...legacyVisible, linkUrl: "https://example.invalid:abc/legacy" };
  const unsupportedHidden = { ...hidden, linkUrl: unsupported.linkUrl };
  await put(payload(unsupported, { ...unsupportedHidden, body: "Autre description" }), owner, { status: 400 });
  assert.deepEqual(await put(payload(unsupported, unsupportedHidden)), envelope({ id: legacy.id, ...unsupportedHidden }));
  await put(payload({ id: legacy.id, ...unsupportedHidden }, { ...unsupportedHidden, published: true }), owner, { status: 400 });
  assert.deepEqual(await read(), envelope({ id: legacy.id, ...unsupportedHidden }));
  assert.equal(await publicAction(), null);
  console.log("QMAPS unpublishes an inherited storefront action without altering its exact fields.");

  await send("me/publication-terms", { member: owner, method: "PUT", data: { version: terms.version } });
  sql("UPDATE public.businesses SET owner_user_id=:'observer' WHERE id=:'place';");
  await read(owner, { status: 404 });
  await put(payload({ id: legacy.id, ...draft }), owner, { status: 404 });
  assert.deepEqual(await read(observer), envelope({ id: legacy.id, ...unsupportedHidden }, observer));
  assert.equal(untouched(), originalPost);
  sql(`DO $grants$
       DECLARE signature text;
       BEGIN
         FOREACH signature IN ARRAY ARRAY[
           'public.qmaps_read_owned_storefront_action(uuid)',
           'public.qmaps_set_owned_storefront_action(uuid,jsonb,text,text,text,boolean)'
         ] LOOP
           IF NOT has_function_privilege('authenticated',signature,'EXECUTE')
             OR has_function_privilege('anon',signature,'EXECUTE')
             OR has_function_privilege('qmaps_gateway',signature,'EXECUTE') THEN
             RAISE EXCEPTION 'Incorrect storefront action routine grants';
           END IF;
         END LOOP;
       END
       $grants$;`);
  console.log("QMAPS storefront action: exact owner/draft and public receipts, URL validation, concurrent insertion, and retained identity.");
}
