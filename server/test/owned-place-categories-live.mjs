import assert from "node:assert/strict";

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

    const retained = [a.id, b.id].sort();
    assert.deepEqual((await save(retained, inherited.category_ids)).category_ids, retained);
    assert.deepEqual((await read()).category_ids, retained);
    const published = await request(`/v1/browser/directory/${place.id}`);
    assert.deepEqual(published.business_categories.map(entry => entry.categories.id), [a.id]);

    await save([], inherited.category_ids, 409);
    assert.deepEqual((await read()).category_ids, retained);
    assert.deepEqual((await save([a.id], retained)).category_ids, [a.id]);
    await save(retained, [a.id], 400);
    assert.deepEqual((await read()).category_ids, [a.id]);
    assert.deepEqual((await save([], [a.id])).category_ids, []);
  } finally {
    setCategoryActive(b.id, true);
  }
  console.log("Owner categories section: atomic set replacement, inactive assignment retention, exact version and public projection verified.");
}
