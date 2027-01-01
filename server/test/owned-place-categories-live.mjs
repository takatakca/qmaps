import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

// Section « catégories » de la fiche du propriétaire : remplacement atomique
// de l'ensemble des associations, version attendue comparée comme un ensemble,
// catalogue lu depuis l'API, projection publique via la vue effective.
export async function verifyOwnedPlaceCategories({ localApi, place, owner, observer, setCategoryActive }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use the disposable loopback API");
  const path = `/v1/browser/places/${place.id}/categories`;
  const guardedPath = `${path}?account=${owner.user_id}`;
  async function request(endpoint, { token, method = "GET", data, status = 200 } = {}) {
    const response = await fetch(new URL(endpoint, origin), {
      method, redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: {
        Origin: "https://qmaps.ca",
        ...(token && { Cookie: `__Host-qmaps_session=${token}` }),
        ...(data !== undefined && { "Content-Type": "application/json" }),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    assert.equal(response.status, status, `${method} categories ${endpoint} (${JSON.stringify(data) ?? "sans corps"})`);
    return response.status === 204 ? null : response.json();
  }
  const usingOwner = { token: owner.token };
  const read = () => request(guardedPath, usingOwner);
  const save = (category_ids, expected, status = 200) =>
    request(guardedPath, { ...usingOwner, method: "PUT", data: { category_ids, expected }, status });

  // Lecture propriétaire : ensemble vide au départ + catalogue actif.
  const start = await read();
  assert.equal(start.id, place.id);
  assert.deepEqual(start.category_ids, []);
  assert.ok(Array.isArray(start.catalogue) && start.catalogue.length >= 2, "Catalogue de catégories insuffisant");
  const [a, b] = start.catalogue.slice(0, 2);
  await request(path, { token: observer.token, status: 404 });
  await request(path, { status: 401 });

  // Poser une catégorie, puis deux ; reçu exact et relecture cohérente.
  const one = await save([a.id], []);
  assert.deepEqual(one.category_ids, [a.id]);
  assert.deepEqual((await read()).category_ids, [a.id]);
  const detail = await request(`/v1/browser/directory/${place.id}`);
  assert.ok(detail.business_categories.some((entry) => entry.categories.slug === a.slug),
    "La catégorie posée doit apparaître dans la projection publique");

  const two = await save([a.id, b.id], [a.id]);
  assert.deepEqual([...two.category_ids].sort(), [a.id, b.id].sort());

  // Version attendue insensible à l'ordre : retirer a en donnant [b,a] attendu.
  const dropped = await save([b.id], [b.id, a.id]);
  assert.deepEqual(dropped.category_ids, [b.id]);

  // Version périmée : 409 sans écraser. Mauvais contexte de compte : 409.
  await save([a.id], [], 409);
  assert.deepEqual((await read()).category_ids, [b.id]);
  await request(`${path}?account=${observer.user_id}`, { ...usingOwner, method: "PUT",
    data: { category_ids: [], expected: [b.id] }, status: 409 });

  // Autre compte en écriture : 404. Invité : 401.
  await request(path, { token: observer.token, method: "PUT", data: { category_ids: [], expected: [b.id] }, status: 404 });
  await request(path, { method: "PUT", data: { category_ids: [], expected: [b.id] }, status: 401 });

  // Entrées invalides : non-uuid, catégorie inconnue, clé en trop.
  await save(["pas-un-uuid"], [b.id], 400);
  await request(guardedPath, { ...usingOwner, method: "PUT",
    data: { category_ids: ["00000000-0000-4000-8000-000000000000"], expected: [b.id] }, status: 400 });
  await request(guardedPath, { ...usingOwner, method: "PUT",
    data: { category_ids: [b.id], expected: [b.id], autre: 1 }, status: 400 });
  assert.deepEqual((await read()).category_ids, [b.id]);

  // Idempotence : resoumettre le même ensemble ne change rien.
  assert.deepEqual((await save([b.id], [b.id])).category_ids, [b.id]);

  // Tout retirer : ensemble vide confirmé.
  const cleared = await save([], [b.id]);
  assert.deepEqual(cleared.category_ids, []);
  assert.deepEqual((await read()).category_ids, []);

  assert.deepEqual((await save([b.id], [])).category_ids, [b.id]);
  try {
    setCategoryActive(b.id, false);
    const inherited = await read();
    assert.deepEqual(inherited.category_ids, [b.id]);
    assert.equal(inherited.catalogue.some(category => category.id === b.id), false);
    assert.deepEqual(inherited.inactive_assigned, [{ id: b.id, name: b.name }]);
    await request(path, { token: observer.token, status: 404 });
    await request(`${path}?account=${observer.user_id}`, { ...usingOwner, status: 409 });
    await request(path, { status: 401 });

    const retained = [a.id, b.id].sort();
    assert.deepEqual((await save(retained, inherited.category_ids)).category_ids, retained);
    const retainedCategories = await read();
    assert.deepEqual(retainedCategories.category_ids, retained);
    assert.deepEqual(retainedCategories.inactive_assigned, inherited.inactive_assigned);
    const published = await request(`/v1/browser/directory/${place.id}`);
    assert.deepEqual(published.business_categories.map(entry => entry.categories.id), [a.id]);

    await save([], inherited.category_ids, 409);
    assert.deepEqual((await read()).category_ids, retained);
    assert.deepEqual((await save([a.id], retained)).category_ids, [a.id]);
    assert.deepEqual((await read()).inactive_assigned, []);
    await save(retained, [a.id], 400);
    assert.deepEqual((await read()).category_ids, [a.id]);
    assert.deepEqual((await save([], [a.id])).category_ids, []);
  } finally {
    setCategoryActive(b.id, true);
  }
  console.log("Owner categories section: atomic set replacement, inactive assignment retention, exact version and public projection verified.");
}

export async function verifyOwnedCategoryTransferReceipt({ localApi, owner, successor, admin, guest, fixtureSql, startSql }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use the disposable loopback API");
  async function request(path, member, { method = "GET", data, status = 200,
    signal = AbortSignal.timeout(12_000) } = {}) {
    const response = await fetch(new URL(`/v1/browser/${path}`, origin), {
      method, signal, redirect: "error", headers: {
        Origin: "https://qmaps.ca", Cookie: `__Host-qmaps_session=${member.token}`,
        ...(data && { "Content-Type": "application/json" }),
      }, body: data && JSON.stringify(data),
    });
    const receipt = response.status === 204 ? null : await response.json();
    assert.equal(response.status, status, `${method} ${path} returned ${JSON.stringify(receipt)}`);
    return receipt;
  }
  const place = await request("places", owner, { method: "POST", status: 201,
    data: { name: "Commerce de transfert de catégories", city: "Québec", address: "Adresse de recette" } });
  const path = member => `places/${place.id}/categories?account=${member.user_id}`;
  const write = (member, category_ids, expected, options = {}) =>
    request(path(member), member, { method: "PUT", data: { category_ids, expected }, ...options });
  const { catalogue: [category] } = await request(path(owner), owner);
  assert.deepEqual(await write(owner, [category.id], []), { id: place.id, category_ids: [category.id] });

  // A decision and a settings change can block on different rows while
  // the ownership transfer holds the listing lock.
  const settings = `places/${place.id}/guest-settings`;
  const setServices = (member, waitlist, options = {}) => request(
    settings + "?account=" + member.user_id, member, { method: "PUT", status: 204,
      data: { waitlist, reservations: waitlist }, ...options });
  await setServices(owner, true);
  const pending = await request(`places/${place.id}/waitlist`, guest, { method: "POST", status: 201,
    data: { name: "Client de recette", party_size: 2 } });
  const receipt = member => `places/${place.id}/waitlist/queue/${pending.id}?account=${member.user_id}`;
  const accept = (member, options) => request(receipt(member), member, { method: "PATCH",
    data: { from: "pending", to: "accepted" }, ...options });
  const variables = { transfer: randomUUID(), place: place.id, owner: owner.user_id, request: pending.id,
    successor: successor.user_id, admin: admin.user_id, first: randomUUID(), late: randomUUID(), next: randomUUID() };
  const gallery = member => request(`places/${place.id}/photos?account=${member.user_id}`, member);
  const choose = (photo, member, options = {}) => request(`photos/${photo}/cover?account=${member.user_id}`,
    member, { method: "PUT", status: 204, ...options });
  fixtureSql(variables, `INSERT INTO qmaps_private.media(id,business_id,user_id,mime,data)
    SELECT photo, :'place', author, 'image/png',
      decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5+sAAAAASUVORK5CYII=', 'base64')
    FROM (VALUES (:'first'::uuid,:'owner'::uuid), (:'late',:'owner'), (:'next',:'successor')) AS photos(photo,author);`);
  await choose(variables.first, owner);
  assert.equal((await gallery(owner)).photos[0].id, variables.first);
  for (const permission of ["UPDATE", "SELECT"]) {
    fixtureSql({}, `REVOKE ${permission} ON qmaps_private.gallery_covers FROM qmaps_gateway;`);
    try {
      const result = await choose(variables.late, owner, { status: 503 });
      assert.equal(result.code, "gallery_cover_not_attempted");
      if (permission === "UPDATE") assert.equal((await gallery(owner)).photos[0].id, variables.first);
      else assert.deepEqual(Object.keys(await request(`places/${place.id}/photos`, owner, { status: 503 })), ["error"]);
    } finally {
      fixtureSql({}, `GRANT ${permission} ON qmaps_private.gallery_covers TO qmaps_gateway;`);
    }
  }
  const storedCover = () => fixtureSql(variables,
    "SELECT photo_id FROM qmaps_private.gallery_covers WHERE business_id=:'place';").trim();
  assert.equal(storedCover(), variables.first);
  // An unchanged owner or an aborted handoff must not clear a valid choice.
  assert.equal(fixtureSql(variables, `BEGIN;
    UPDATE public.businesses SET owner_user_id=:'owner' WHERE id=:'place';
    SELECT photo_id FROM qmaps_private.gallery_covers WHERE business_id=:'place';
    UPDATE public.businesses SET owner_user_id=:'successor' WHERE id=:'place';
    SELECT count(*) FROM qmaps_private.gallery_covers WHERE business_id=:'place';
    ROLLBACK;`).trim(), `${variables.first}\n0`);
  assert.equal(storedCover(), variables.first);
  fixtureSql(variables, `INSERT INTO public.business_owner_transfer_requests
    (id,business_id,current_owner_user_id,requested_owner_user_id,status)
    VALUES (:'transfer',:'place',:'owner',:'successor','pending');`);
  const application = `qmaps_category_transfer_${randomUUID().replaceAll("-", "")}`;
  const operation = startSql(application, variables);
  const transfer = operation.then(result => ({ result }), error => ({ error }));
  const { stdin } = operation.child;
  let inputError;
  stdin.on("error", error => { inputError = error; });
  const controller = new AbortController();
  let oldOwner, queuedDecision, queuedSettings, queuedCover;
  let commit = false;
  async function waitFor(check) {
    const deadline = performance.now() + 7_000;
    while (performance.now() < deadline) {
      const result = check();
      if (result) return result;
      await delay(50);
    }
  }
  try {
    stdin.write(`BEGIN;
      SET LOCAL lock_timeout='7s';
      SET LOCAL idle_in_transaction_session_timeout='15s';
      SELECT id FROM public.guest_requests WHERE id=:'request' FOR UPDATE;
      SELECT business_id FROM public.guest_services WHERE business_id=:'place' FOR UPDATE;
      SET LOCAL ROLE authenticated;
      SELECT set_config('qmaps.user_id',:'admin',true);
      SELECT status FROM public.qmaps_decide_standalone_owner_transfer(
        :'transfer',:'place',:'owner',:'successor','approved','Contrôle de recette');\n`);
    const pid = await waitFor(() => Number(fixtureSql({ application }, `SELECT pid FROM pg_stat_activity
      WHERE application_name=:'application' AND state='idle in transaction'
        AND query LIKE 'SELECT status FROM public.qmaps_decide_standalone_owner_transfer(%';`).trim()));
    assert.ok(Number.isSafeInteger(pid) && pid > 0, "The approved transfer must hold the listing lock");
    oldOwner = write(owner, [], [category.id], { status: 404,
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) })
      .then(receipt => ({ receipt }), error => ({ error }));
    const categoryPid = await waitFor(() => Number(fixtureSql({ pid }, `SELECT pid FROM pg_stat_activity
      WHERE wait_event_type='Lock' AND query LIKE 'SELECT * FROM public.qmaps_set_owned_place_categories_guarded(%'
        AND :'pid'::int=ANY(pg_blocking_pids(pid));`).trim()));
    assert.ok(Number.isSafeInteger(categoryPid) && categoryPid > 0,
      "The category edit must wait on this exact transfer before returning a receipt");
    queuedDecision = accept(owner, { status: 404,
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) })
      .then(receipt => ({ receipt }), error => ({ error }));
    assert.ok(await waitFor(() => fixtureSql({ pid }, `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
      WHERE wait_event_type='Lock' AND query LIKE 'UPDATE public.guest_requests %'
        AND :'pid'::int=ANY(pg_blocking_pids(pid)));`).trim() === "t"),
    "The old owner's decision must be waiting on the locked request before transfer commit");
    queuedSettings = setServices(owner, false, { status: 403,
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) })
      .then(receipt => ({ receipt }), error => ({ error }));
    assert.ok(await waitFor(() => fixtureSql({ pid }, `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
      WHERE wait_event_type='Lock' AND query LIKE 'INSERT INTO public.guest_services%'
        AND :'pid'::int=ANY(pg_blocking_pids(pid)));`).trim() === "t"),
    "The settings change must wait on this transfer before completing");
    queuedCover = choose(variables.late, owner, { status: 403,
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) })
      .then(receipt => ({ receipt }), error => ({ error }));
    // The category writer can hold the tuple lock while waiting on the
    // transfer's transaction. The cover then queues on that same writer.
    assert.ok(await waitFor(() => fixtureSql({ pid, categoryPid }, `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
      WHERE wait_event_type='Lock' AND query LIKE 'INSERT INTO qmaps_private.gallery_covers%'
        AND pg_blocking_pids(pid) && ARRAY[:'pid'::int, :'categoryPid'::int]);`).trim() === "t"),
    "The former owner's cover replacement must wait for this transfer");
    commit = true;
  } finally {
    if (!commit) controller.abort();
    stdin.end(commit ? "COMMIT;\n" : "ROLLBACK;\n");
    const [decision, edit, queued, services, cover] = await Promise.all([
      transfer, oldOwner, queuedDecision, queuedSettings, queuedCover,
    ]);
    if (commit) {
      assert.ifError(inputError);
      assert.ifError(decision.error);
      assert.match(decision.result.stdout, /^approved$/m);
      assert.ifError(edit.error);
      assert.ifError(queued.error);
      assert.ifError(services.error);
      assert.ifError(cover.error);
      assert.deepEqual(cover.receipt, { error: "Une photo de votre commerce est requise" });
      assert.deepEqual(edit.receipt, { error: "Fiche introuvable" });
    }
  }
  // The previous API trusts the stored link even when merchant_photo is false.
  assert.equal(storedCover(), "");
  for (const member of [owner, successor, guest]) {
    const { photos } = await gallery(member);
    assert.equal(photos.length, 3);
    assert.ok(photos.every(photo => !photo.cover && photo.merchant_photo === (photo.id === variables.next)));
  }
  await choose(variables.first, successor, { status: 403 });
  await choose(variables.next, successor);
  const { photos } = await gallery(guest);
  assert.equal(photos[0].id, variables.next);
  assert.deepEqual(photos.filter(photo => photo.cover), [photos[0]]);
  assert.equal(storedCover(), variables.next);
  console.log("Gallery: stale link cleared, delayed choice refused, photos retained, successor's cover first.");
  assert.deepEqual(await request(settings, successor), { reservations: true, waitlist: true });
  await setServices(successor, false);
  assert.deepEqual(await request(settings, guest), { reservations: false, waitlist: false });
  console.log("Guest settings: both values preserved on transfer, successor closes intake.");
  await request(receipt(owner), owner, { status: 404 });
  assert.deepEqual(await request(receipt(successor), successor), pending);
  assert.deepEqual(await accept(successor), { id: pending.id, status: "accepted" });
  await accept(successor, { status: 409 });
  console.log("Owner waitlist: transfer rolls back the waiting decision, successor accepts exactly once.");
  await request(path(owner), owner, { status: 404 });
  assert.deepEqual((await request(path(successor), successor)).category_ids, [category.id]);
  const empty = { id: place.id, category_ids: [] };
  assert.deepEqual(await write(successor, [], [category.id]), empty);
  assert.deepEqual(await write(successor, [], []), empty);
  await write(successor, [], [category.id], { status: 409 });
  assert.deepEqual((await request(path(successor), successor)).category_ids, []);
  console.log("Owner categories: genuine empty receipt, conflict and replay after an exact ownership transfer.");
}
