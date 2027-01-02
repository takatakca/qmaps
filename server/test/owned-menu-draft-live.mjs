import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyOwnedMenuDraft({ localApi, owner, observer, fixtureSql, baseline = false }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use a disposable loopback API");
  const place = randomUUID(), other = randomUUID(), publicItem = randomUUID(), foreignItem = randomUUID(), code = randomUUID();
  const demo = "a9bf0001-0000-4000-8000-000000000001";
  const drafts = (id = place) => `places/${id}/owner-menu/drafts`;
  const scoped = (path, member) => `${path}?${new URLSearchParams({ account: member.user_id })}`;
  async function send(path, { member, method = "GET", data, status = 200, browser = true,
    browserOrigin = "https://qmaps.ca", privateCache = false } = {}) {
    const response = await fetch(new URL(`/v1/${browser ? "browser/" : ""}${path}`, origin), {
      method, redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: {
        ...(browser && { Origin: browserOrigin }),
        ...(member && (browser ? { Cookie: `__Host-qmaps_session=${member.token}` } : { Authorization: `Bearer ${member.token}` })),
        ...(data !== undefined && { "Content-Type": "application/json" }),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    assert.equal(response.status, status, `${method} ${path}`);
    if (privateCache) assert.deepEqual(response.headers.get("cache-control")?.split(",").map(v => v.trim()).sort(), ["no-store", "private"]);
    const result = await response.json();
    if (status === 503 && method === "POST") {
      assert.equal(result.code, "menu_draft_not_attempted");
      assert.ok(result.error);
    } else if (status >= 400) assert.deepEqual(Object.keys(result), ["error"]);
    return result;
  }
  const sql = statement => fixtureSql({ place, other, public_item: publicItem, foreign_item: foreignItem, code,
    demo, owner: owner.user_id, observer: observer.user_id }, statement);
  sql(`INSERT INTO public.businesses(id,name,city,address,owner_user_id)
       VALUES (:'place','Menu de recette','Québec','Adresse de recette',:'owner'),
         (:'other','Autre menu de recette','Québec','Adresse de recette',:'observer');
       INSERT INTO public.business_menu_items(id,business_id,name,is_available)
       VALUES (:'public_item',:'place','Article public intact',true),
         (:'foreign_item',:'other','Article masqué étranger',false);`);
  const raw = () => JSON.parse(sql(`SELECT jsonb_object_agg(m.id,to_jsonb(m))
    FROM public.business_menu_items m WHERE m.business_id IN (:'place',:'other');`).trim());
  const publicMenu = () => send(`places/${place}/menu`);
  const original = raw();
  const originallyPublic = await publicMenu();
  assert.deepEqual(originallyPublic.items.map(row => row.id), [publicItem]);
  const fields = { name: "Soupe du jour", description: "Maison\nSelon le marché.", category: null, priceCents: 0, currency: "CAD" };
  const input = { requestId: code, fields, confirmed: true };
  const create = (data = input, member = owner, options = {}, id = place) =>
    send(scoped(drafts(id), member), { member, method: "POST", data, privateCache: true, status: 201, ...options });
  const exact = (requestId = code, member = owner, options = {}, id = place) =>
    send(scoped(`${drafts(id)}/${requestId}`, member), { member, privateCache: true, ...options });
  const catalogue = () => send(scoped("me/places", owner), { member: owner });
  if (baseline) {
    await create(input, owner, { status: 404, privateCache: false });
    await exact(code, owner, { status: 404, privateCache: false });
    assert.deepEqual(raw(), original);
    assert.deepEqual(await publicMenu(), originallyPublic);
    console.log("Baseline refuses both owner draft routes without changing the public menu or any row.");
    return;
  }

  assert.equal((await catalogue()).find(row => row.id === place)?.owner_menu_draft_available, true);
  assert.equal((await catalogue()).find(row => row.id === place)?.owner_menu_availability_available, true);
  assert.equal((await catalogue()).some(row => row.id === other), false);
  assert.equal(Object.hasOwn(await send(`places/${place}`), "owner_menu_draft_available"), false);
  await exact(code, owner, { status: 404 });
  await exact(publicItem, owner, { status: 404 });
  await exact(foreignItem, owner, { status: 404 });
  await exact(foreignItem, owner, { status: 404 }, other);
  await exact(foreignItem, observer, {}, other);
  for (const [path, method] of [[drafts(), "POST"], [`${drafts()}/${code}`, "GET"]]) {
    const options = { method, data: method === "POST" ? input : undefined, privateCache: true };
    const bound = scoped(path, owner);
    await send(bound, { ...options, status: 401 });
    await send(bound, { ...options, member: observer, status: 409 });
    await send(path, { ...options, member: owner, status: 400 });
    await send(bound + "&account=" + owner.user_id, { ...options, member: owner, status: 400 });
    await send(path + "?account=invalide", { ...options, member: owner, status: 400 });
    await send(scoped(path, observer), { ...options, member: observer, status: 404 });
  }
  await create(input, owner, { status: 403, browserOrigin: "https://example.invalid" });
  for (const data of [
    { ...input, confirmed: false }, { ...input, requestId: undefined }, { ...input, requestId: "invalid" },
    { ...input, itemId: code }, { ...input, fields: null },
    ...[
      { name: " " }, { name: "é".repeat(161) }, { name: "a\nb" }, { description: "x".repeat(1501) },
      { description: "a\u0000b" }, { category: "a\rb" }, { category: "⛰".repeat(121) },
      { currency: "USD" }, { priceCents: 2147483648 }, { priceCents: -1 }, { priceCents: 1.5 },
      { priceCents: "0" }, { photoUrl: "https://example.invalid" }, { isAvailable: true },
    ].map(changed => ({ ...input, fields: { ...fields, ...changed } })),
  ]) await create(data, owner, { status: 400 });
  await create({ ...input, requestId: publicItem }, owner, { status: 409 });
  await create({ ...input, requestId: foreignItem }, owner, { status: 409 });
  assert.deepEqual(raw(), original, "Rejected attempts never change the colliding record");

  sql("UPDATE public.businesses SET is_active=false WHERE id=:'place';");
  assert.equal((await catalogue()).find(row => row.id === place)?.owner_menu_draft_available, false);
  await create(input, owner, { status: 404 });
  sql("UPDATE public.businesses SET is_active=true,status='hidden' WHERE id=:'place';");
  await create(input, owner, { status: 404 });
  sql("UPDATE public.businesses SET status='seasonal' WHERE id=:'place';");
  sql("UPDATE public.businesses SET owner_user_id=:'owner' WHERE id=:'demo';");
  try {
    assert.equal((await catalogue()).find(row => row.id === demo)?.owner_menu_draft_available, false);
    await create(input, owner, { status: 404 }, demo);
  } finally {
    sql("UPDATE public.businesses SET owner_user_id=NULL WHERE id=:'demo';");
  }
  assert.equal((await send("me/publication-terms", { member: owner })).accepted, false);
  const draft = { ...input, fields: { ...fields, name: "  Soupe du jour ", category: " " } };
  const reader = "public.qmaps_read_owned_menu_draft(uuid,uuid)";
  const writer = "public.qmaps_create_owned_menu_draft(uuid,uuid,text,text,text,integer)";
  async function interrupted(routine, check) {
    sql(`REVOKE EXECUTE ON FUNCTION ${routine} FROM authenticated;`);
    try {
      assert.equal((await catalogue()).find(row => row.id === place)?.owner_menu_draft_available, false);
      for (const browser of [true, false]) await check(browser);
    } finally {
      sql(`GRANT EXECUTE ON FUNCTION ${routine} TO authenticated;`);
    }
  }
  for (const routine of [writer, reader]) {
    await interrupted(routine, async browser => {
      await create(draft, owner, { browser, status: 503 });
      await exact(code, owner, { browser, status: routine === reader ? 503 : 404 });
      const options = { browser, method: "POST", data: draft, privateCache: true };
      await send(scoped(drafts(), owner), { ...options, status: 401 });
      await send(scoped(drafts(), owner), { ...options, member: observer, status: 409 });
      await create({ ...draft, confirmed: false }, owner, { browser, status: 400 });
      assert.deepEqual(raw(), original);
    });
  }
  assert.equal((await catalogue()).find(row => row.id === place)?.owner_menu_draft_available, true);
  const receipts = await Promise.allSettled([false, true].map(browser => create(draft, owner, { browser })));
  assert.equal(receipts.filter(item => item.status === "fulfilled").length, 1);
  assert.equal(receipts.find(item => item.status === "rejected").reason.actual, 409);
  const expected = { account: owner.user_id, placeId: place, requestId: code, itemId: code, ...fields, isAvailable: false };
  assert.deepEqual(receipts.find(item => item.status === "fulfilled").value, expected);
  assert.deepEqual(await exact(), expected);
  assert.deepEqual(await exact(code, owner, { browser: false }), expected);
  await create(input, owner, { status: 409 });
  await exact(code, observer, { status: 404 });
  await exact(code, observer, { status: 404 }, other);
  assert.deepEqual(await publicMenu(), originallyPublic, "The food, its price and reference stay out of the public menu");
  const stored = raw();
  assert.deepEqual(stored[publicItem], original[publicItem]);
  assert.deepEqual(stored[foreignItem], original[foreignItem]);
  assert.equal(stored[code].photo_url, null);
  assert.equal(stored[code].is_available, false);
  assert.equal(stored[code].sort_order, 0);
  assert.equal(stored[code].price_cents, 0);
  // A lost confirmation must remain readable even during a later writer outage.
  await interrupted(writer, async browser => {
    assert.deepEqual(await exact(code, owner, { browser }), expected);
    await exact(code, observer, { browser, status: 404 });
  });
  await interrupted(reader, browser => exact(code, owner, { browser, status: 503 }));
  assert.deepEqual(await exact(), expected);
  assert.deepEqual(raw(), stored);
  assert.deepEqual(await publicMenu(), originallyPublic);

  // 045 creates only a private row. Its UUID is the exact 044 item, and only
  // that separately confirmed change can add it to the 043 public projection.
  const availabilityPath = scoped(`places/${place}/owner-menu/${code}`, owner);
  const availability = (options = {}) => send(availabilityPath, { member: owner, privateCache: true, ...options });
  const setAvailability = ({ isAvailable, revision }, next, options = {}) => availability({
    method: "PUT", data: { expected: { isAvailable, revision }, isAvailable: next, confirmed: true }, ...options,
  });
  const privateItem = await availability();
  assert.deepEqual(privateItem, { account: owner.user_id, placeId: place, itemId: code, isAvailable: false, revision: privateItem.revision });
  assert.match(privateItem.revision, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/);
  assert.deepEqual(await setAvailability(privateItem, true, { status: 403 }),
    { error: "Acceptez les conditions de publication dans votre compte QMAPS." });
  assert.deepEqual(await publicMenu(), originallyPublic);
  const terms = await send("me/publication-terms", { member: owner });
  const acceptedBefore = sql("SELECT coalesce(publication_terms,'') FROM qmaps_private.accounts WHERE user_id=:'owner';").trim();
  try {
    await send("me/publication-terms", { member: owner, method: "PUT", data: { version: terms.version } });
    const live = await setAvailability(privateItem, true, { browser: false });
    assert.deepEqual(live, { ...privateItem, isAvailable: true, revision: live.revision });
    assert.notEqual(live.revision, privateItem.revision);
    await exact(code, owner, { status: 404 });
    const visible = await publicMenu();
    assert.deepEqual(visible.items.find(item => item.id === code), { id: code, name: fields.name,
      description: fields.description, category: fields.category, price_cents: 0, currency: "CAD" });
    assert.deepEqual(visible.items.filter(item => item.id !== code), originallyPublic.items);
    assert.equal((await setAvailability(live, false)).isAvailable, false);
    assert.deepEqual(await exact(), expected);
    assert.deepEqual(await publicMenu(), originallyPublic);
  } finally {
    fixtureSql({ owner: owner.user_id, value: acceptedBefore },
      "UPDATE qmaps_private.accounts SET publication_terms=nullif(:'value','') WHERE user_id=:'owner';");
  }
  console.log("Owner menu 043→045: same draft UUID stays private, publishes at zero CAD only through 044, then returns to private exact receipt.");

  const noPrice = { ...fields, name: "É".repeat(160), description: null, category: "Menu", priceCents: null };
  const noPriceId = randomUUID();
  assert.deepEqual(await create({ ...input, requestId: noPriceId, fields: noPrice }), {
    ...expected, ...noPrice, requestId: noPriceId, itemId: noPriceId,
  });
  assert.deepEqual(await publicMenu(), originallyPublic);
  sql("UPDATE public.businesses SET owner_user_id=:'observer' WHERE id=:'place';");
  await exact(code, owner, { status: 404 });
  await create({ ...input, requestId: randomUUID() }, owner, { status: 404 });
  assert.deepEqual(await exact(code, observer), { ...expected, account: observer.user_id });
  assert.deepEqual(await publicMenu(), originallyPublic);
  sql(`DO $grants$
       DECLARE signature text;
       BEGIN
         FOREACH signature IN ARRAY ARRAY[
           'public.qmaps_read_owned_menu_draft(uuid,uuid)',
           'public.qmaps_create_owned_menu_draft(uuid,uuid,text,text,text,integer)'
         ] LOOP
           IF NOT has_function_privilege('authenticated',signature,'EXECUTE')
             OR has_function_privilege('anon',signature,'EXECUTE')
             OR has_function_privilege('qmaps_gateway',signature,'EXECUTE') THEN
             RAISE EXCEPTION 'Incorrect owner menu draft routine grants';
           END IF;
         END LOOP;
         IF EXISTS (SELECT 1 FROM (VALUES ('authenticated'),('anon'),('qmaps_gateway')) roles(name)
           WHERE has_any_column_privilege(roles.name,'public.business_menu_items','SELECT,INSERT,UPDATE,REFERENCES')
             OR has_table_privilege(roles.name,'public.business_menu_items','DELETE,TRUNCATE,TRIGGER')) THEN
           RAISE EXCEPTION 'Menu draft routines must not grant table access';
         END IF;
       END
       $grants$;`);
  console.log("QMAPS owner menu drafts: no publication terms, exact owner-only receipt, stable collisions, public menu unchanged.");
}
