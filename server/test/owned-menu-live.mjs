import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyOwnedMenu({ localApi, owner, observer, fixtureSql, schema = "ready" }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use a disposable loopback API");
  const place = randomUUID(), other = randomUUID(), empty = randomUUID();
  const publicItem = randomUUID(), privateItem = randomUUID(), invalidItem = randomUUID(), otherItem = randomUUID();
  const source = { owner: owner.user_id, observer: observer.user_id, place, other, empty, publicItem, privateItem, invalidItem, otherItem };
  const path = (id = place) => `places/${id}/owner-menu`;
  const bound = (route, member) => `${route}?${new URLSearchParams({ account: member.user_id })}`;
  const exact = (item = privateItem, id = place) => `${path(id)}/${item}`;
  const publicPath = `places/${place}/menu`;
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
    if (Array.isArray(status)) assert.ok(status.includes(response.status), `${method} ${route}: ${response.status}`);
    else assert.equal(response.status, status, `${method} ${route}`);
    if (privateCache) assert.equal(response.headers.get("cache-control"), "private, no-store");
    const result = await response.json();
    if (response.status >= 400) assert.deepEqual(Object.keys(result), ["error"]);
    return result;
  }
  const sql = (statement, more = {}) => fixtureSql({ ...source, ...more }, statement);
  const own = (route, options = {}, member = owner) => send(bound(route, member), { member, privateCache: schema !== "legacy", ...options });
  const list = (id = place, options = {}, member = owner) => own(path(id), options, member);
  const read = (item = privateItem, options = {}, member = owner) => own(exact(item), options, member);
  const put = (data, item = privateItem, options = {}, member = owner) => read(item, { method: "PUT", data, ...options }, member);
  const catalogue = async () => (await send(bound("me/places", owner), { member: owner })).find(row => row.id === place);
  const publicIds = async (options = {}) => (await send(publicPath, options)).items.map(item => item.id);
  const unchanged = () => sql(`SELECT to_jsonb(m)-ARRAY['is_available','updated_at'] FROM public.business_menu_items m
    WHERE m.business_id=:'place' ORDER BY m.id;
    SELECT to_jsonb(b) FROM public.businesses b WHERE b.id=:'place';`).trim();
  const payload = ({ isAvailable, revision }, next) => ({ expected: { isAvailable, revision }, isAvailable: next, confirmed: true });
  const baselineRevision = "2026-04-05T08:09:10.123456Z";
  const initial = { account: owner.user_id, placeId: place, itemId: privateItem, isAvailable: false, revision: baselineRevision };
  const originalTerms = sql("SELECT coalesce(publication_terms,'') FROM qmaps_private.accounts WHERE user_id=:'owner';").trim();
  const restoreTerms = () => sql("UPDATE qmaps_private.accounts SET publication_terms=nullif(:'value','') WHERE user_id=:'owner';", { value: originalTerms });
  sql(`INSERT INTO public.businesses(id,name,city,address,owner_user_id,is_claimed,status,is_open)
      VALUES (:'place','Menu propriétaire','Québec','Adresse de recette',:'owner',true,'open',true),
        (:'other','Autre menu','Québec','Adresse de recette',:'observer',true,'open',true),
        (:'empty','Menu vide','Québec','Adresse de recette',:'owner',true,'seasonal',false);
      INSERT INTO public.business_menu_items(id,business_id,name,description,category,price_cents,currency,photo_url,is_available,sort_order,updated_at)
      VALUES (:'publicItem',:'place','Chaudrée',null,'Entrées',0,'CAD',null,true,-1,now()),
        (:'privateItem',:'place','Recette privée','Description visible après accord.','Repas',1250,'CAD','https://example.invalid/prive.jpg',false,1,'2026-04-05T08:09:10.123456Z'),
        (:'invalidItem',:'place','   ',replace('contrôle#photo','#',chr(1)),repeat('a',121),-1,'??','https://example.invalid/ne-pas-transmettre',false,3,now()),
        (:'otherItem',:'other','Autre article',null,null,null,'CAD',null,false,1,now());
      INSERT INTO public.business_menu_items(business_id,name,is_available,sort_order)
      SELECT :'place','Hors carte '||n,false,1 FROM generate_series(1,51) n;`);
  try {
    const original = unchanged(), publish = payload(initial, true);
    assert.deepEqual(await publicIds(), [publicItem]);
    if (schema !== "ready") {
      await list(place, { status: 404 });
      await read(privateItem, { status: 404 });
      await put(publish, privateItem, { status: 404 });
      assert.equal((await catalogue()).owner_menu_availability_available, schema === "legacy" ? undefined : false);
      assert.equal(unchanged(), original);
      assert.deepEqual(await publicIds(), [publicItem]);
      console.log(`With ${schema} schema, private menu management is unavailable; public #359 remains filtered.`);
      return;
    }

    assert.deepEqual(await list(empty), { account: owner.user_id, placeId: empty, items: [], nextCursor: null });
    assert.equal((await catalogue()).owner_menu_availability_available, true);
    assert.deepEqual(await read(), initial);
    assert.deepEqual(await read(privateItem, { browser: false }), initial);
    const writer = "public.qmaps_set_owned_menu_availability(uuid,uuid,boolean,text,boolean,boolean,text)";
    const reader = "public.qmaps_read_owned_menu_availability(uuid,uuid)";
    const listing = "public.qmaps_list_owned_menu(uuid,integer,uuid)";
    const before = await list();
    for (const routine of [writer, reader, listing]) {
      sql(`REVOKE EXECUTE ON FUNCTION ${routine} FROM authenticated;`);
      try {
        assert.equal((await catalogue()).owner_menu_availability_available, false);
        for (const browser of [true, false]) {
          await put(publish, privateItem, { browser, status: 503 });
          if (routine === reader) {
            await read(privateItem, { browser, status: 503 });
          } else {
            assert.deepEqual(await read(privateItem, { browser }), initial);
            await read(privateItem, { browser, status: 404 }, observer);
            await put(publish, privateItem, { browser, status: 404 }, observer);
          }
          if (routine === listing) await list(place, { browser, status: 503 });
          else assert.deepEqual(await list(place, { browser }), before);
          const attempt = { browser, method: "PUT", data: publish, privateCache: true };
          await send(bound(exact(), owner), { ...attempt, status: 401 });
          await send(bound(exact(), owner), { ...attempt, member: observer, status: 409 });
        }
        assert.equal(unchanged(), original);
        assert.deepEqual(await publicIds(), [publicItem]);
      } finally {
        sql(`GRANT EXECUTE ON FUNCTION ${routine} TO authenticated;`);
      }
      assert.deepEqual(await read(), initial);
      assert.equal((await catalogue()).owner_menu_availability_available, true);
    }
    const first = await list();
    assert.deepEqual(Object.keys(first).sort(), ["account", "items", "nextCursor", "placeId"]);
    assert.equal(first.account, owner.user_id);
    assert.equal(first.placeId, place);
    assert.equal(first.items.length, 50);
    assert.match(first.nextCursor, /^[a-z0-9_-]+$/i);
    const page = bound(path(), owner) + "&cursor=" + encodeURIComponent(first.nextCursor);
    const second = await send(page, { member: owner, privateCache: true, browser: false });
    assert.equal(second.nextCursor, null);
    const items = first.items.concat(second.items);
    assert.deepEqual(items.map(item => item.itemId), sql("SELECT id FROM public.business_menu_items WHERE business_id=:'place' ORDER BY sort_order,id;").trim().split("\n"));
    assert.deepEqual(items.find(item => item.itemId === privateItem), { itemId: privateItem, name: "Recette privée", category: "Repas",
      description: "Description visible après accord.", priceCents: 1250, currency: "CAD", isAvailable: false, revision: baselineRevision });
    const invalid = await read(invalidItem);
    assert.deepEqual(items.find(item => item.itemId === invalidItem), { itemId: invalidItem, name: null, category: null,
      description: null, priceCents: null, currency: null, isAvailable: false, revision: invalid.revision });
    assert.deepEqual(await publicIds({ member: owner }), [publicItem], "Even the public menu as owner contains no private items");
    assert.equal(Object.hasOwn(await send(`places/${place}`), "owner_menu_availability_available"), false);

    const adminAdded = sql(`INSERT INTO public.user_roles(user_id,role) VALUES(:'observer','admin') ON CONFLICT DO NOTHING RETURNING 'added';`).trim();
    try {
      for (const [route, method, data] of [[path(), "GET"], [exact(), "GET"], [exact(), "PUT", publish]]) {
        const options = { method, data, privateCache: true };
        await send(bound(route, owner), { ...options, status: 401 });
        for (const browser of [true, false]) {
          assert.deepEqual(await send(bound(route, owner), { ...options, member: observer, browser, status: 409 }), { error: "Session modifiée" });
          await send(route, { ...options, member: owner, browser, status: 400 });
          await send(bound(route, owner) + "&account=" + owner.user_id, { ...options, member: owner, browser, status: 400 });
          await send(bound(route, observer), { ...options, member: observer, browser, status: 404 });
        }
      }
    } finally {
      if (adminAdded === "added") sql("DELETE FROM public.user_roles WHERE user_id=:'observer' AND role='admin';");
    }
    await own(exact(otherItem), { status: 404 });
    await own(exact(privateItem, empty), { status: 404 });
    await put(publish, otherItem, { status: 404 });
    await put(publish, privateItem, { browserOrigin: "https://example.invalid", status: 403 });
    for (const cursor of ["", ".", "a".repeat(81), first.nextCursor + "=", first.nextCursor + "&cursor=" + first.nextCursor]) {
      await send(bound(path(), owner) + "&cursor=" + cursor, { member: owner, status: 400, privateCache: true });
    }
    for (const data of [{ ...publish, confirmed: false }, { ...publish, name: "changed" }, { ...publish, isAvailable: 1 },
      { ...publish, expected: { ...publish.expected, revision: "2026-04-05T08:09:10.123Z" } },
      { ...publish, expected: { revision: baselineRevision } }, { ...publish, expected: initial }])
      await put(data, privateItem, { status: 400 });
    assert.equal(unchanged(), original);

    sql("UPDATE qmaps_private.accounts SET publication_terms='suspended' WHERE user_id=:'owner';");
    assert.deepEqual(await put(publish, privateItem, { status: 403 }), { error: "Publication suspendue" });
    const soup = await read(publicItem);
    const race = await Promise.all([false, true].map(browser => put(payload(soup, false), publicItem, { browser, status: [200, 409] })));
    const conflict = { error: "La disponibilité de cet article a changé depuis sa lecture" };
    assert.deepEqual(race.find(receipt => receipt.error), conflict);
    assert.equal(race.filter(receipt => receipt.isAvailable === false).length, 1);
    assert.deepEqual(await read(publicItem), race.find(receipt => receipt.isAvailable === false));
    assert.equal(Object.hasOwn(await send(`places/${place}`), "menu_available"), false);
    assert.deepEqual(await publicIds(), []);
    sql("UPDATE qmaps_private.accounts SET publication_terms=NULL WHERE user_id=:'owner';");
    assert.deepEqual(await put(publish, privateItem, { status: 403 }), { error: "Acceptez les conditions de publication dans votre compte QMAPS." });
    const terms = await send("me/publication-terms", { member: owner });
    await send("me/publication-terms", { member: owner, method: "PUT", data: { version: terms.version } });
    assert.deepEqual(await put(payload(invalid, true), invalidItem, { status: 400 }), { error: "Le nom de cet article ne peut pas être publié." });

    // A concurrent Classic content edit must not silently publish unseen text.
    sql("UPDATE public.business_menu_items SET description='Description modifiée en Classic.' WHERE id=:'privateItem';");
    assert.deepEqual(await put(publish, privateItem, { status: 409 }), conflict);
    assert.deepEqual(await publicIds(), []);
    const latest = await read();
    assert.equal(latest.isAvailable, false);
    assert.notEqual(latest.revision, baselineRevision);
    const afterClassic = unchanged();
    const saved = await put(payload(latest, true), privateItem, { browser: false });
    assert.deepEqual(await read(), saved, "A separate GET proves the exact write after an uncertain response");
    assert.deepEqual(saved, { ...latest, isAvailable: true, revision: saved.revision });
    assert.notEqual(saved.revision, latest.revision);
    assert.deepEqual((await send(publicPath)).items, [{ id: privateItem, name: "Recette privée", category: "Repas",
      description: "Description modifiée en Classic.", price_cents: 1250, currency: "CAD" }]);
    assert.equal((await send(`places/${place}`)).menu_available, true);
    assert.equal(unchanged(), afterClassic, "Only the exact item's availability and automatic timestamp may change");
    assert.deepEqual(await put(payload(saved, false)), await read());
    assert.deepEqual(await publicIds(), []);

    sql("UPDATE public.businesses SET status='hidden' WHERE id=:'place';");
    assert.equal((await catalogue()).owner_menu_availability_available, false);
    await list(place, { status: 404 });
    await read(privateItem, { status: 404 });
    await put(publish, privateItem, { status: 404 });
    sql("UPDATE public.businesses SET status='open',is_active=false WHERE id=:'place';");
    await put(publish, privateItem, { status: 404 });
    sql("UPDATE public.businesses SET is_active=true,owner_user_id=:'observer' WHERE id=:'place';");
    assert.equal(await catalogue(), undefined);
    await list(place, { status: 404 });
    await read(privateItem, { status: 404 });
    await put(publish, privateItem, { status: 404 });
    assert.equal((await read(privateItem, {}, observer)).account, observer.user_id);
    sql(`DO $grants$
      DECLARE signature text;
      BEGIN
        FOREACH signature IN ARRAY ARRAY['public.qmaps_list_owned_menu(uuid,integer,uuid)',
          'public.qmaps_read_owned_menu_availability(uuid,uuid)',
          'public.qmaps_set_owned_menu_availability(uuid,uuid,boolean,text,boolean,boolean,text)'] LOOP
          IF NOT has_function_privilege('authenticated',signature,'EXECUTE')
            OR has_function_privilege('anon',signature,'EXECUTE')
            OR has_function_privilege('qmaps_gateway',signature,'EXECUTE') THEN RAISE EXCEPTION 'Wrong private menu grants'; END IF;
        END LOOP;
        IF EXISTS (SELECT 1 FROM (VALUES ('anon'),('authenticated'),('qmaps_gateway')) roles(name)
          WHERE has_any_column_privilege(roles.name,'public.business_menu_items','SELECT,INSERT,UPDATE,REFERENCES')
            OR has_table_privilege(roles.name,'public.business_menu_items','DELETE,TRUNCATE,TRIGGER'))
          THEN RAISE EXCEPTION 'Owner API granted direct menu-table access'; END IF;
      END
      $grants$;`);
    console.log("QMAPS owner menu: exact private paging and write, microsecond revision, concurrent 409, unchanged public filtering and withdrawal guards.");
  } finally {
    restoreTerms();
    sql("DELETE FROM public.businesses WHERE id IN (:'place',:'other',:'empty');");
  }
}
