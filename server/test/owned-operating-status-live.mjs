import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyOwnedOperatingStatus({ localApi, owner, observer, fixtureSql, schema = "ready" }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use a disposable loopback API");
  const place = randomUUID(), other = randomUUID(), action = randomUUID();
  const demo = "a9bf0001-0000-4000-8000-000000000001";
  const path = (id = place) => `places/${id}/operating-status`;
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
    if (Array.isArray(status)) assert.ok(status.includes(response.status), `${method} ${route}: ${response.status}`);
    else assert.equal(response.status, status, `${method} ${route}`);
    if (privateCache) assert.equal(response.headers.get("cache-control"), "private, no-store");
    const result = await response.json();
    if (response.status >= 400) assert.deepEqual(Object.keys(result), ["error"]);
    return result;
  }
  const sql = statement => fixtureSql({ place, other, demo, action, owner: owner.user_id, observer: observer.user_id }, statement);
  const current = (status, isOpen = status === "open") => ({ status, isOpen });
  const payload = (expected, status) => ({ expected, status, confirmed: true });
  const envelope = (state, member = owner) => ({ account: member.user_id, placeId: place, ...state });
  const read = (member = owner, options = {}, id = place) =>
    send(bound(path(id), member), { member, privateCache: schema !== "legacy", ...options });
  const put = (data, member = owner, options = {}, id = place) => read(member, { method: "PUT", data, ...options }, id);
  const catalogue = async (id = place, browser = true) => (await send(bound("me/places", owner), { member: owner, browser })).find(row => row.id === id);
  const detail = (browser = true) => send(`places/${place}`, { browser });
  const directory = () => send(`directory/${place}`);
  const stored = () => JSON.parse(sql(`SELECT jsonb_build_object('status',status,'isOpen',is_open) FROM public.businesses WHERE id=:'place';`).trim());
  const untouched = () => sql(`SELECT to_jsonb(b)-ARRAY['status','is_open','updated_at'] FROM public.businesses b WHERE id=:'place';
    SELECT to_jsonb(c) FROM public.business_content c WHERE id=:'action';`).trim();
  sql(`INSERT INTO public.businesses(id,name,city,address,owner_user_id,is_claimed,status,is_open,hours_json,special_hours)
       VALUES (:'place','Activité de recette','Québec','Adresse de recette',:'owner',true,'open',true,
         '{"monday":{"closed":true,"blocks":[]}}','{"2099-01-01":{"closed":true,"blocks":[]}}'),
         (:'other','Autre activité de recette','Québec','Adresse de recette',:'observer',false,'open',true,'{}','{}');
       INSERT INTO public.business_content(id,business_id,kind,title,body,link_url,is_published)
       VALUES (:'action',:'place','action','Bouton intact','Contenu distinct','https://example.invalid/',true);`);
  try {
    const original = untouched();
    const actionContent = { title: "Bouton intact", body: "Contenu distinct", link_url: "https://example.invalid/" };
    const open = current("open"), closed = current("temporarily_closed"), seasonal = current("seasonal");
    const edit = payload(open, closed.status);
    if (schema !== "ready") {
      await read(owner, { status: 404 });
      await put(edit, owner, { status: 404 });
      assert.equal((await catalogue()).owner_operating_status_available, schema === "legacy" ? undefined : false);
      assert.equal((await detail()).operating_status, schema === "legacy" ? undefined : "open");
      assert.deepEqual(stored(), open);
      assert.equal(untouched(), original);
      console.log(`With ${schema} schema, operating-status is unavailable without changing the listing.`);
      return;
    }
    sql(`INSERT INTO public.business_claim_requests (business_id,user_id,status,contact_name,business_email,message,reviewed_at)
         VALUES (:'place',:'owner','approved','Contact de recette','gestion@example.invalid','Demande de recette',now());`);
    const approved = browser => send(bound(`places/${place}/claim`, owner), { member: owner, browser });
    assert.deepEqual(await approved(true), { status: "approved", managementAvailable: true });
    assert.deepEqual(await read(), envelope(open));
    assert.deepEqual(await read(owner, { browser: false }), envelope(open));
    assert.equal((await catalogue()).owner_operating_status_available, true);
    assert.equal((await catalogue()).claim_history_visible, true);
    assert.equal(await catalogue(other), undefined);
    assert.equal((await detail()).operating_status, "open");
    assert.equal(Object.hasOwn(await detail(), "isOpen"), false);
    assert.equal(Object.hasOwn(await detail(), "owner_operating_status_available"), false);
    assert.equal(Object.hasOwn(await directory(), "operating_status"), false);

    const route = bound(path(), owner);
    for (const method of ["GET", "PUT"]) {
      const data = method === "PUT" ? edit : undefined;
      for (const browser of [true, false]) {
        const options = { browser, method, data, privateCache: true };
        await send(route, { ...options, status: 401 });
        assert.deepEqual(await send(route, { ...options, member: observer, status: 409 }), { error: "Session modifiée" });
        await send(path(), { ...options, member: owner, status: 400 });
        await send(route + "&account=" + owner.user_id, { ...options, member: owner, status: 400 });
        await send(path() + "?account=invalid", { ...options, member: owner, status: 400 });
        await read(observer, { ...options, status: 404 });
        await read(owner, { ...options, status: 404 }, other);
      }
    }
    await put(edit, owner, { browserOrigin: "https://example.invalid", status: 403 });
    for (const data of [
      { ...edit, confirmed: false }, { ...edit, confirmed: undefined },
      { ...edit, expected: null }, { ...edit, expected: [] }, { ...edit, expected: { status: "open" } },
      { ...edit, expected: { ...open, isOpen: 1 } }, { ...edit, expected: { ...open, status: "hidden" } },
      { ...edit, expected: { ...open, changedAt: null } }, { ...edit, status: "hidden" },
      { ...edit, status: "permanently_closed" }, { ...edit, is_active: false },
    ]) await put(data, owner, { status: 400 });
    assert.deepEqual(stored(), open);
    assert.equal(untouched(), original);

    // An open editor can outlive a temporary loss of the write routine.
    // Keep the GET receipt available without advertising new edits.
    const reader = "public.qmaps_read_owned_operating_status(uuid)";
    const writer = "public.qmaps_set_owned_operating_status(uuid,text,boolean,text,boolean)";
    for (const routine of [writer, reader]) {
      sql(`REVOKE EXECUTE ON FUNCTION ${routine} FROM authenticated;`);
      try {
        for (const browser of [true, false]) {
          assert.equal((await catalogue(place, browser)).owner_operating_status_available, false);
          if (routine === writer) {
            assert.deepEqual(await read(owner, { browser }), envelope(open));
            await read(observer, { browser, status: 404 });
            await put(edit, observer, { browser, status: 404 });
          } else {
            await read(owner, { browser, status: 503 });
          }
          await put(edit, owner, { browser, status: 503 });
          await send(route, { browser, member: observer, status: 409, privateCache: true });
          await send(route, { browser, status: 401, privateCache: true });
          assert.deepEqual(stored(), open);
          assert.equal(untouched(), original);
        }
      } finally {
        sql(`GRANT EXECUTE ON FUNCTION ${routine} TO authenticated;`);
      }
      assert.equal((await catalogue()).owner_operating_status_available, true);
      assert.deepEqual(await read(), envelope(open));
    }

    assert.deepEqual(await put(edit), envelope(closed));
    assert.deepEqual(await read(), envelope(closed), "A repeat GET gives the exact receipt without replaying PUT");
    assert.equal((await detail()).operating_status, closed.status);
    assert.deepEqual((await detail()).storefront_action, actionContent);
    assert.equal((await catalogue(place, false)).claim_history_visible, true);
    assert.equal((await directory()).status, closed.status, "A temporarily closed listing remains in the directory");
    const conflict = { error: "Le statut d’activité a changé depuis sa lecture" };
    assert.deepEqual(await put(edit, owner, { status: 409 }), conflict);
    assert.deepEqual(await put(payload(current(closed.status, null), "open"), owner, { status: 409 }), conflict);

    // Both writers start from the same revision and request distinct states.
    const race = await Promise.all([open, seasonal].map(target => put(payload(closed, target.status), owner, {
      browser: target === open, status: [200, 409],
    })));
    assert.equal(race.filter(result => "account" in result).length, 1);
    assert.deepEqual(race.find(result => "error" in result), conflict);
    const winner = race.find(result => "account" in result);
    assert.deepEqual(await read(), winner);
    assert.deepEqual(await put(payload(winner, "seasonal"), owner, { status: 400 }),
      { error: "Statut d’activité invalide" }, "The revision is a scoped pair, not an ad hoc full receipt");
    const winningState = current(winner.status, winner.isOpen);
    assert.deepEqual(await put(payload(winningState, "seasonal")), envelope(seasonal));
    assert.equal((await detail()).operating_status, seasonal.status);
    assert.deepEqual((await detail()).storefront_action, actionContent);
    assert.equal((await directory()).status, seasonal.status);
    assert.equal((await catalogue()).claim_history_visible, true);
    assert.deepEqual(await put(payload(seasonal, "open")), envelope(open));
    assert.equal((await detail()).operating_status, open.status);
    assert.deepEqual(stored(), open);
    assert.equal(untouched(), original, "Ownership, active flag, hours, and CTA remain unchanged");

    // A legitimately assigned imported listing is eligible while live, but
    // an import withdrawal cannot be reversed through this editor.
    sql(`UPDATE public.businesses SET attributes=jsonb_build_object('qmaps_directory_import',
      jsonb_build_object('source','mtl_food','licence','CC-BY-4.0','external_id','recette')) WHERE id=:'place';`);
    assert.equal((await catalogue()).owner_operating_status_available, true);
    assert.deepEqual(await put(edit), envelope(closed));
    sql("UPDATE public.businesses SET is_active=false WHERE id=:'place';");
    const withdrawn = await catalogue();
    assert.equal(withdrawn.owner_operating_status_available, false);
    assert.equal(withdrawn.claim_history_visible, false);
    assert.deepEqual(await approved(false), { status: "approved", managementAvailable: false });
    assert.equal(withdrawn.waitlist_queue_available, true, "An import withdrawal preserves the queue");
    await read(owner, { status: 404 });
    await put(payload(closed, "open"), owner, { status: 404 });
    assert.deepEqual(stored(), closed);
    for (const status of ["hidden", "permanently_closed"]) {
      sql(status === "hidden" ? "UPDATE public.businesses SET is_active=true,status='hidden' WHERE id=:'place';"
        : "UPDATE public.businesses SET status='permanently_closed' WHERE id=:'place';");
      const unlisted = await catalogue();
      assert.equal(unlisted.owner_operating_status_available, false);
      assert.equal(unlisted.owner_storefront_action_available, false, status);
      assert.equal(unlisted.claim_history_visible, false, status);
      assert.deepEqual(await approved(true), { status: "approved", managementAvailable: false });
      assert.equal((await catalogue(place, false)).claim_history_visible, false, status);
      assert.equal((await detail()).operating_status, null);
      for (const browser of [true, false]) assert.equal((await detail(browser)).storefront_action, null, status);
      await read(owner, { status: 404 });
      await put(payload(closed, "open"), owner, { status: 404 });
      assert.equal(stored().status, status);
    }
    sql("UPDATE public.businesses SET status='open',is_open=true WHERE id=:'place';");
    for (const browser of [true, false]) assert.deepEqual((await detail(browser)).storefront_action, actionContent);
    sql("UPDATE public.businesses SET owner_user_id=:'observer' WHERE id=:'place';");
    await read(owner, { status: 404 });
    await put(edit, owner, { status: 404 });
    assert.equal(await catalogue(), undefined);
    assert.deepEqual(await read(observer), envelope(open, observer));
    const previousDemoOwner = sql("SELECT coalesce(owner_user_id::text,'') FROM public.businesses WHERE id=:'demo';").trim();
    assert.equal(previousDemoOwner, "", "Checked-in demo fixture should have no proprietor");
    sql("UPDATE public.businesses SET owner_user_id=:'owner' WHERE id=:'demo';");
    try {
      const sample = await catalogue(demo);
      assert.equal(sample.owner_operating_status_available, false);
      assert.equal(sample.claim_history_visible, false);
      assert.equal((await send(`places/${demo}`)).operating_status, null);
      await read(owner, { status: 404 }, demo);
      await put(edit, owner, { status: 404 }, demo);
    } finally {
      sql("UPDATE public.businesses SET owner_user_id=NULL WHERE id=:'demo';");
    }
    sql(`DO $grants$
      DECLARE signature text;
      BEGIN
        FOREACH signature IN ARRAY ARRAY['public.qmaps_read_owned_operating_status(uuid)',
          'public.qmaps_set_owned_operating_status(uuid,text,boolean,text,boolean)'] LOOP
          IF NOT has_function_privilege('authenticated',signature,'EXECUTE')
            OR has_function_privilege('anon',signature,'EXECUTE')
            OR has_function_privilege('qmaps_gateway',signature,'EXECUTE') THEN
            RAISE EXCEPTION 'Wrong owner operating-status grants';
          END IF;
        END LOOP;
      END
      $grants$;`);
    console.log("QMAPS operating status: exact ownership, same-revision concurrency, retained publication, and guarded withdrawal.");
  } finally {
    sql("DELETE FROM public.business_claim_requests WHERE business_id=:'place'; DELETE FROM public.business_content WHERE id=:'action'; DELETE FROM public.businesses WHERE id IN (:'place',:'other');");
  }
}
