import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyOwnedMenuDraftContent({ localApi, owner, observer, fixtureSql, baseline = false }) {
  const origin = new URL(localApi);
  assert.ok(origin.protocol === "http:" && ["localhost", "127.0.0.1"].includes(origin.hostname), "Use a disposable loopback API");
  const place = randomUUID(), other = randomUUID(), draft = randomUUID(), visible = randomUUID(), legacy = randomUUID(), foreign = randomUUID();
  const path = (p = place, i = draft) => `places/${p}/owner-menu/${i}/draft-content`;
  const bind = (endpoint, account) => `${endpoint}?${new URLSearchParams({ account })}`;
  const bound = bind(path(), owner.user_id);
  const scoped = endpoint => bind(endpoint, owner.user_id);
  const revision = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/;
  async function send(endpoint, { member, method = "GET", data, status = 200, browser = true, privateCache = true } = {}) {
    const response = await fetch(new URL(`/v1/${browser ? "browser/" : ""}${endpoint}`, origin), {
      method, redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: {
        ...(browser && { Origin: "https://qmaps.ca" }),
        ...(member && (browser ? { Cookie: `__Host-qmaps_session=${member.token}` } : { Authorization: `Bearer ${member.token}` })),
        ...(data !== undefined && { "Content-Type": "application/json" }),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    assert.equal(response.status, status, `${method} ${endpoint}`);
    if (privateCache) assert.deepEqual(response.headers.get("cache-control")?.split(",").map(value => value.trim()).sort(), ["no-store", "private"]);
    const result = await response.json();
    if (status === 503 && method === "PUT") {
      assert.equal(result.code, "menu_draft_content_not_attempted");
      assert.equal(typeof result.error, "string");
      assert.deepEqual(Object.keys(result).sort(), ["code", "error"]);
    } else if (status >= 400) assert.deepEqual(Object.keys(result), ["error"]);
    return result;
  }
  const sql = statement => fixtureSql({ place, other, draft, visible, legacy, foreign, owner: owner.user_id,
    observer: observer.user_id }, statement);
  sql(`INSERT INTO public.businesses(id,name,city,address,owner_user_id)
    VALUES (:'place','Menu à corriger en recette','Québec','Adresse de recette',:'owner'),
           (:'other','Menu séparé de recette','Québec','Adresse de recette',:'observer');
    INSERT INTO public.business_menu_items(id,business_id,name,description,category,price_cents,currency,is_available,sort_order,photo_url)
    VALUES (:'draft',:'place','Soupe initiale','Ancien texte','Entrées',700,'CAD',false,73,'https://example.invalid/fixture.jpg'),
           (:'visible',:'place','Plat déjà publié',null,null,4100,'CAD',true,-1,null),
           (:'legacy',:'place','Brouillon devise héritée',null,null,1800,'USD',false,3,null),
           (:'foreign',:'other','Plat privé séparé',null,null,503,'CAD',false,0,null);`);
  const raw = () => JSON.parse(sql(`SELECT jsonb_object_agg(m.id,to_jsonb(m)) FROM public.business_menu_items m
    WHERE m.business_id IN (:'place',:'other');`).trim());
  const catalogue = () => send("me/places", { member: owner, privateCache: false });
  const publicMenu = () => send(`places/${place}/menu`);
  const available = (item = draft) => send(scoped(`places/${place}/owner-menu/${item}`), { member: owner });
  const read = (p = place, i = draft, options = {}) => send(scoped(path(p, i)), { member: owner, ...options });
  const update = (data, p = place, i = draft, options = {}) => read(p, i, { method: "PUT", data, ...options });
  const snapshot = raw();
  const publicBefore = await publicMenu();
  const initialAvailability = await available();
  assert.deepEqual(publicBefore.items.map(item => item.id), [visible]);
  const oldFields = { name: "Soupe initiale", description: "Ancien texte", category: "Entrées", priceCents: 700, currency: "CAD" };
  const nextFields = { name: " 🍲 Soupe du marché ", description: " Description\nDeuxième ligne ", category: " ", priceCents: 0, currency: "CAD" };
  const normalized = { name: "🍲 Soupe du marché", description: "Description\nDeuxième ligne", category: null, priceCents: 0, currency: "CAD" };
  const input = { expectedRevision: initialAvailability.revision, fields: nextFields, confirmed: true };
  const catalogueEntry = (await catalogue()).find(item => item.id === place);
  if (baseline) {
    assert.equal(catalogueEntry.owner_menu_draft_edit_available, undefined);
    await read(place, draft, { status: 404, privateCache: false });
    await update(input, place, draft, { status: 404, privateCache: false });
    assert.deepEqual(raw(), snapshot);
    assert.deepEqual(await publicMenu(), publicBefore);
    console.log("Baseline menu draft content: exact browser GET and PUT absent (404), no rows changed.");
    return;
  }

  assert.equal(catalogueEntry.owner_menu_draft_edit_available, true);
  assert.equal(catalogueEntry.owner_menu_availability_available, true);
  assert.equal(Object.hasOwn(await send(`places/${place}`, { privateCache: false }), "owner_menu_draft_edit_available"), false);
  const exact = { account: owner.user_id, placeId: place, itemId: draft, ...oldFields, isAvailable: false, revision: initialAvailability.revision };
  assert.match(exact.revision, revision);
  assert.deepEqual(await read(), exact);
  assert.deepEqual(await read(place, draft, { browser: false }), exact);
  // An in-flight editor needs the exact receipt even when the catalogue
  // has stopped offering new edits. A partial menu must stay read-only.
  const writer = "public.qmaps_set_owned_menu_draft_content(uuid,uuid,text,text,text,text,integer,boolean)";
  const reader = "public.qmaps_read_owned_menu_draft_content(uuid,uuid)";
  const availabilityGrant = "public.qmaps_set_owned_menu_availability(uuid,uuid,boolean,text,boolean,boolean,text)";
  for (const routine of [writer, reader, availabilityGrant]) {
    sql(`REVOKE EXECUTE ON FUNCTION ${routine} FROM authenticated;`);
    try {
      assert.equal((await catalogue()).find(item => item.id === place)?.owner_menu_draft_edit_available, false);
      for (const browser of [true, false]) {
        await update(input, place, draft, { browser, status: 503 });
        if (routine === reader) {
          await read(place, draft, { browser, status: 503 });
        } else {
          assert.deepEqual(await read(place, draft, { browser }), exact);
          await read(place, foreign, { browser, status: 404 });
          await update(input, place, foreign, { browser, status: 404 });
        }
        const attempt = { method: "PUT", data: input, browser };
        await send(bound, { ...attempt, status: 401 });
        await send(bound, { ...attempt, member: observer, status: 409 });
        await update({ ...input, confirmed: false }, place, draft, { browser, status: 400 });
      }
      assert.deepEqual(raw(), snapshot);
      assert.deepEqual(await publicMenu(), publicBefore);
    } finally {
      sql(`GRANT EXECUTE ON FUNCTION ${routine} TO authenticated;`);
    }
    assert.deepEqual(await read(), exact);
    assert.equal((await catalogue()).find(item => item.id === place)?.owner_menu_draft_edit_available, true);
  }
  const transferError = { error: "Le brouillon a changé depuis sa lecture" };
  for (const [endpoint, options] of [
    [bound, { status: 401 }], [bound, { member: observer, status: 409 }],
    [path(), { member: owner, status: 400 }], [`${bound}&account=${owner.user_id}`, { member: owner, status: 400 }],
    [bind(path(), observer.user_id), { member: observer, status: 404 }],
    [scoped(path(other, foreign)), { member: owner, status: 404 }],
    [scoped(path(place, foreign)), { member: owner, status: 404 }],
  ]) {
    await send(endpoint, options);
    await send(endpoint, { ...options, method: "PUT", data: input });
  }
  await read(place, legacy, { status: 404 });
  await update(input, place, legacy, { status: 404 });
  await read(place, visible, { status: 404 });
  await update({ ...input, expectedRevision: (await available(visible)).revision }, place, visible, { status: 404 });
  for (const bad of [
    { ...input, confirmed: false }, { ...input, expectedRevision: "non" }, { ...input, revision: input.expectedRevision },
    ...[{ name: " " }, { name: "🍲".repeat(161) }, { description: "x".repeat(1501) }, { category: "a\nb" },
      { currency: "USD" }, { priceCents: -1 }, { priceCents: 1.5 }, { priceCents: 2147483648 },
      { isAvailable: true }, { sortOrder: 5 }, { photoUrl: "https://example.invalid/nothing" }]
      .map(fields => ({ ...input, fields: { ...nextFields, ...fields } })),
  ]) await update(bad, place, draft, { status: 400 });
  assert.deepEqual(raw(), snapshot, "Refusals cannot change any menu row");

  const changed = await update(input, place, draft, { browser: false });
  assert.match(changed.revision, revision);
  assert.notEqual(changed.revision, exact.revision);
  assert.deepEqual(changed, { ...exact, ...normalized, revision: changed.revision });
  assert.deepEqual(await read(), changed);
  assert.deepEqual(await available(), { ...initialAvailability, revision: changed.revision });
  assert.deepEqual(await update(input, place, draft, { status: 409 }), transferError);
  assert.deepEqual(await update({ ...input, expectedRevision: changed.revision }), changed, "No-op keeps the shared revision");
  const stored = raw();
  for (const untouched of [visible, legacy, foreign]) assert.deepEqual(stored[untouched], snapshot[untouched]);
  assert.deepEqual(stored[draft], { ...snapshot[draft], name: normalized.name, description: normalized.description,
    category: normalized.category, price_cents: normalized.priceCents, updated_at: stored[draft].updated_at });
  assert.deepEqual(await publicMenu(), publicBefore, "Editing the hidden row never changes the public menu");

  // The same optimistic revision prevents writing after a concurrent publish.
  const terms = await send("me/publication-terms", { member: owner, privateCache: false });
  const beforeTerms = sql("SELECT coalesce(publication_terms,'') FROM qmaps_private.accounts WHERE user_id=:'owner';").trim();
  const setAvailability = (state, isAvailable) => send(scoped(`places/${place}/owner-menu/${draft}`), { member: owner,
    method: "PUT", data: { expected: { isAvailable: state.isAvailable, revision: state.revision }, isAvailable, confirmed: true } });
  try {
    await send("me/publication-terms", { member: owner, method: "PUT", data: { version: terms.version }, privateCache: false });
    const published = await setAvailability(changed, true);
    const publishedRows = raw();
    await read(place, draft, { status: 404 });
    assert.deepEqual(await update({ ...input, expectedRevision: changed.revision }, place, draft, { status: 409 }), transferError);
    await update({ ...input, expectedRevision: published.revision }, place, draft, { status: 404 });
    assert.deepEqual(raw(), publishedRows);
    const publishedMenu = await publicMenu();
    assert.deepEqual(publishedMenu.items.find(item => item.id === draft), { id: draft, name: normalized.name,
      description: normalized.description, category: null, price_cents: 0, currency: "CAD" });
    const hidden = await setAvailability(published, false);
    assert.deepEqual(await read(), { ...changed, revision: hidden.revision });
    assert.deepEqual(await publicMenu(), publicBefore);
  } finally {
    fixtureSql({ owner: owner.user_id, value: beforeTerms },
      "UPDATE qmaps_private.accounts SET publication_terms=nullif(:'value','') WHERE user_id=:'owner';");
  }

  sql("UPDATE public.businesses SET is_active=false WHERE id=:'place';");
  assert.equal((await catalogue()).find(item => item.id === place)?.owner_menu_draft_edit_available, false);
  await read(place, draft, { status: 404 });
  await update(input, place, draft, { status: 404 });
  sql("UPDATE public.businesses SET is_active=true,status='hidden' WHERE id=:'place';");
  await read(place, draft, { status: 404 });
  sql("UPDATE public.businesses SET status='seasonal',owner_user_id=:'observer' WHERE id=:'place';");
  await read(place, draft, { status: 404 });
  await update(input, place, draft, { status: 404 });
  assert.equal((await send(bind(path(), observer.user_id), { member: observer })).name, changed.name);
  assert.deepEqual(await publicMenu(), publicBefore);
  sql(`DO $grants$
      DECLARE signature text;
      BEGIN
        FOREACH signature IN ARRAY ARRAY['public.qmaps_read_owned_menu_draft_content(uuid,uuid)',
          'public.qmaps_set_owned_menu_draft_content(uuid,uuid,text,text,text,text,integer,boolean)'] LOOP
          IF NOT has_function_privilege('authenticated',signature,'EXECUTE')
            OR has_function_privilege('anon',signature,'EXECUTE') OR has_function_privilege('qmaps_gateway',signature,'EXECUTE')
          THEN RAISE EXCEPTION 'Incorrect draft content routine grants'; END IF;
        END LOOP;
        IF EXISTS (SELECT 1 FROM (VALUES ('authenticated'),('anon'),('qmaps_gateway')) roles(name)
          WHERE has_any_column_privilege(roles.name,'public.business_menu_items','SELECT,INSERT,UPDATE,REFERENCES')
          OR has_table_privilege(roles.name,'public.business_menu_items','DELETE,TRUNCATE,TRIGGER'))
        THEN RAISE EXCEPTION 'Draft content routines must not grant menu table access'; END IF;
      END
      $grants$;`);
  console.log("QMAPS 046 menu draft content: same revision as 044, no publication, currency/owner guards, stale edit read-back, ACLs and unchanged menu verified.");
}
