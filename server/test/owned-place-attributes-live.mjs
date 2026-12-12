import assert from "node:assert/strict";

// Section « attributs » de la fiche du propriétaire : modes de paiement,
// langues, accessibilité (colonnes text[] dédiées, listes fermées). Version
// attendue comparée comme des ensembles, nettoyage au référentiel, projection
// publique.
export async function verifyOwnedPlaceAttributes({ localApi, place, owner, observer, seedLegacyPayment }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use the disposable loopback API");
  const path = `/v1/browser/places/${place.id}/attributes`;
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
    assert.equal(response.status, status, `${method} attributes ${endpoint} (${JSON.stringify(data) ?? "sans corps"})`);
    return response.status === 204 ? null : response.json();
  }
  const usingOwner = { token: owner.token };
  const read = () => request(guardedPath, usingOwner);
  const expectedFrom = (a) => ({ payment_methods: a.payment_methods, languages: a.languages, accessibility: a.accessibility });
  const save = (payload, expected, status = 200) =>
    request(guardedPath, { ...usingOwner, method: "PUT", data: { ...payload, expected }, status });

  // Lecture propriétaire : listes vides au départ. Autre compte 404, invité 401.
  const start = await read();
  assert.equal(start.id, place.id);
  assert.deepEqual(start, { id: place.id, payment_methods: [], languages: [], accessibility: [] });
  await request(path, { token: observer.token, status: 404 });
  await request(path, { status: 401 });

  // Écrire les trois listes ; nettoyage au référentiel et ordre canonique.
  const first = await save(
    { payment_methods: ["Débit", "Espèces", "Pièces d'or"], languages: ["Anglais", "Français"], accessibility: ["Toilettes accessibles"] },
    expectedFrom(start));
  assert.deepEqual(first.payment_methods, ["Espèces", "Débit"]); // « Pièces d'or » rejeté, ordre du référentiel
  assert.deepEqual(first.languages, ["Français", "Anglais"]);
  assert.deepEqual(first.accessibility, ["Toilettes accessibles"]);
  assert.deepEqual(await read(), first);

  // Projection publique : les trois listes reflétées.
  const detail = await request(`/v1/browser/directory/${place.id}`);
  assert.deepEqual(detail.payment_methods, first.payment_methods);
  assert.deepEqual(detail.languages, first.languages);
  assert.deepEqual(detail.accessibility, first.accessibility);

  // Version attendue insensible à l'ordre : réécrire avec attendu dans un autre
  // ordre réussit.
  const second = await save(
    { payment_methods: ["Carte de crédit"], languages: first.languages, accessibility: [] },
    { payment_methods: ["Débit", "Espèces"], languages: ["Anglais", "Français"], accessibility: ["Toilettes accessibles"] });
  assert.deepEqual(second.payment_methods, ["Carte de crédit"]);
  assert.deepEqual(second.accessibility, []);

  // Version périmée : 409 sans écraser. Mauvais contexte de compte : 409.
  await save({ payment_methods: [], languages: [], accessibility: [] }, expectedFrom(start), 409);
  assert.deepEqual(await read(), second);
  await request(`${path}?account=${observer.user_id}`, { ...usingOwner, method: "PUT",
    data: { ...expectedFrom(second), expected: expectedFrom(second) }, status: 409 });

  // Autre compte en écriture : 404. Invité : 401.
  await request(path, { token: observer.token, method: "PUT", data: { ...expectedFrom(second), expected: expectedFrom(second) }, status: 404 });
  await request(path, { method: "PUT", data: { ...expectedFrom(second), expected: expectedFrom(second) }, status: 401 });

  // Entrées invalides : type incorrect, clé en trop, expected incomplet.
  await save({ payment_methods: "Débit", languages: [], accessibility: [] }, expectedFrom(second), 400);
  await request(guardedPath, { ...usingOwner, method: "PUT", data: { ...expectedFrom(second), expected: expectedFrom(second), autre: 1 }, status: 400 });
  await request(guardedPath, { ...usingOwner, method: "PUT", data: { payment_methods: [], languages: [], accessibility: [], expected: { payment_methods: [] } }, status: 400 });
  assert.deepEqual(await read(), second);

  // Idempotence et vidage complet.
  assert.deepEqual((await save(expectedFrom(second), expectedFrom(second))).payment_methods, second.payment_methods);
  const cleared = await save({ payment_methods: [], languages: [], accessibility: [] }, expectedFrom(second));
  assert.deepEqual(cleared, { id: place.id, payment_methods: [], languages: [], accessibility: [] });

  seedLegacyPayment("Mode historique");
  const legacy = await read();
  assert.deepEqual(legacy.payment_methods, ["Espèces", "Mode historique"]);
  const requested = { ...expectedFrom(legacy), payment_methods: ["Espèces", "Interac"] };
  const saved = await save(requested, expectedFrom(legacy));
  assert.deepEqual(saved.payment_methods, ["Espèces", "Interac", "Mode historique"]);
  assert.deepEqual(await read(), saved);
  assert.deepEqual((await request(`/v1/browser/directory/${place.id}`)).payment_methods, saved.payment_methods);

  // An intervening legacy change must invalidate the whole expected snapshot.
  seedLegacyPayment("Ancienne carte");
  await save(requested, expectedFrom(saved), 409);
  assert.deepEqual((await read()).payment_methods, ["Espèces", "Ancienne carte"]);

  seedLegacyPayment(null);
  const inherited = await read();
  assert.deepEqual(inherited.payment_methods, ["Espèces", null]);
  const languageChange = { payment_methods: ["Espèces"], languages: ["Français"], accessibility: [] };
  const receipt = await save(languageChange, expectedFrom(inherited));
  assert.deepEqual(receipt, { id: place.id, ...languageChange, payment_methods: inherited.payment_methods });
  assert.deepEqual(await read(), receipt);
  const editedDetail = await request(`/v1/browser/directory/${place.id}`);
  assert.deepEqual(editedDetail.payment_methods, receipt.payment_methods);
  assert.deepEqual(editedDetail.languages, receipt.languages);
  await save(languageChange, languageChange, 409);
  await save({ ...languageChange, languages: ["Français", null] }, expectedFrom(receipt), 400);
  assert.deepEqual(await read(), receipt);
  console.log("Owner attributes preserve inherited null entries in the exact revision and receipt without accepting new null selections.");
  console.log("Owner attributes section: closed-list sanitisation, legacy preservation, set-version guard and public projection verified.");
}
