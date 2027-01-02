import assert from "node:assert/strict";

// Section « commodités » de la fiche du propriétaire. Preuve centrale : l'édition
// des commodités (boolean/single/multi) PRÉSERVE qmaps_directory_import et toute
// autre clé d'attributes hors périmètre, contrairement au défaut Classic.
// `seedAttributes` injecte un document attributes brut (provenance incluse).
export async function verifyOwnedPlaceAmenities({ localApi, place, owner, observer, seedAttributes, seedLegacyAmenities, readAttributes }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use the disposable loopback API");
  const path = `/v1/browser/places/${place.id}/amenities`;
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
    assert.equal(response.status, status, `${method} amenities ${endpoint} (${JSON.stringify(data) ?? "sans corps"})`);
    return response.status === 204 ? null : response.json();
  }
  const usingOwner = { token: owner.token };
  const read = () => request(guardedPath, usingOwner);
  const save = (attributes, expected, status = 200) =>
    request(guardedPath, { ...usingOwner, method: "PUT", data: { attributes, expected }, status });

  // Provenance d'import semée dans attributes, hors périmètre des commodités.
  const provenance = { source: "mtl_food", licence: "CC-BY-4.0", external_id: "13552", cohort: "mtl-2026-11-27-v1", internal_note: "privé", internal: "private" };
  const privateAttributes = { qmaps_directory_import: provenance, internal_note: "do not publish", internal: { secret: "do not publish" } };
  await seedAttributes(privateAttributes);

  // Lecture propriétaire : commodités vides, projection attendue vide.
  const start = await read();
  assert.equal(start.id, place.id);
  const empty = { boolean: {}, single: {}, multi: {} };
  assert.deepEqual(start.attributes, empty);
  assert.deepEqual(start.expected, { ...empty, legacyAmenities: [] });
  await request(path, { token: observer.token, status: 404 });
  await request(path, { status: 401 });

  // Écrire des commodités ; la provenance doit survivre dans attributes.
  const chosen = { boolean: { "Wheelchair Accessible": true, "Offers Takeout": true }, single: { wifi: "Free" }, multi: { accepted_cards: ["Credit", "Debit"] } };
  const first = await save(chosen, start.expected);
  assert.deepEqual(first.attributes, chosen);
  const afterWrite = await readAttributes();
  assert.deepEqual(afterWrite.qmaps_directory_import, provenance, "La provenance doit être préservée après l'écriture des commodités");
  assert.equal(afterWrite.boolean["Wheelchair Accessible"], true);
  // Le tableau hérité amenities est mis en miroir et la projection publique
  // reflète les commodités choisies (affichage public des commodités).
  const detail = await request(`/v1/browser/directory/${place.id}`);
  assert.ok(Array.isArray(detail.amenities) && detail.amenities.includes("Wheelchair Accessible"));
  assert.equal(detail.attributes.boolean["Wheelchair Accessible"], true);
  // La provenance survit dans le document stocké (preuve autoritative en base).
  assert.deepEqual(detail.attributes.qmaps_directory_import, {
    source: "mtl_food", licence: "CC-BY-4.0", external_id: "13552", cohort: "mtl-2026-11-27-v1",
  }, "Only public source-credit fields and a validated municipal cohort may be projected.");
  assert.equal(detail.attributes.qmaps_directory_import.internal_note, undefined);
  assert.equal(detail.attributes.qmaps_directory_import.internal, undefined);
  assert.equal(detail.attributes.internal, undefined);
  assert.equal(detail.attributes.internal_note, undefined);
  assert.deepEqual(await readAttributes(), { ...privateAttributes, ...chosen },
    "Amenity edits must update only amenity keys and preserve all private metadata.");

  // Nettoyage des clés/valeurs hors schéma : une case inconnue et une valeur de
  // choix invalide sont ignorées, pas une erreur.
  const sanitizedSave = await save({ boolean: { "Wheelchair Accessible": true, "Clé inconnue": true }, single: { wifi: "Zèbre" }, multi: {} }, first.expected);
  assert.deepEqual(sanitizedSave.attributes, { boolean: { "Wheelchair Accessible": true }, single: {}, multi: {} });

  // Version périmée : 409 sans écraser. Mauvais contexte de compte : 409.
  await save(chosen, start.expected, 409);
  await request(`${path}?account=${observer.user_id}`, { ...usingOwner, method: "PUT",
    data: { attributes: chosen, expected: sanitizedSave.expected }, status: 409 });

  // Autre compte en écriture : 404. Invité : 401. Clés réservées : 400.
  await request(path, { token: observer.token, method: "PUT", data: { attributes: chosen, expected: sanitizedSave.expected }, status: 404 });
  await request(path, { method: "PUT", data: { attributes: chosen, expected: sanitizedSave.expected }, status: 401 });
  await save({ boolean: {}, single: {}, multi: {}, qmaps_directory_import: { source: "pirate" } }, sanitizedSave.expected, 400);

  // La provenance n'a pas été touchée par la tentative rejetée.
  assert.deepEqual(await readAttributes(), { ...privateAttributes, boolean: { "Wheelchair Accessible": true }, single: {}, multi: {} },
    "Rejected writes must not change the private metadata or accepted amenities.");

  // Tout retirer : commodités vides, provenance toujours là.
  const cleared = await save(empty, sanitizedSave.expected);
  assert.deepEqual(cleared.attributes, empty);
  assert.deepEqual(await readAttributes(), { ...privateAttributes, boolean: {}, single: {}, multi: {} },
    "Clearing amenities must preserve all private source metadata.");

  // A legacy edit can change the only visible amenities without updating JSON.
  const uneditable = "Commodité historique hors catalogue";
  await seedLegacyAmenities(["Wheelchair Accessible", uneditable]);
  const firstLegacy = await read();
  assert.equal(firstLegacy.attributes.boolean["Wheelchair Accessible"], true);
  assert.deepEqual(firstLegacy.expected, { ...empty, legacyAmenities: ["Wheelchair Accessible", uneditable] });
  await seedLegacyAmenities([uneditable, "Has TV"]);
  await save(empty, firstLegacy.expected, 409);
  const newLegacy = await read();
  assert.deepEqual(newLegacy.attributes.boolean, { [uneditable]: true, "Has TV": true });
  assert.deepEqual(newLegacy.expected.legacyAmenities, [uneditable, "Has TV"]);
  await save(empty, { ...newLegacy.expected, legacyAmenities: false }, 400);

  // A malformed revision must not become the empty structured revision of a
  // real legacy-only listing and silently clear its editable amenities.
  for (const invalid of [null, [], false, {}, { ...empty, boolean: null },
    { ...empty, single: [] }, { boolean: {}, single: {} }, { ...empty, unexpected: [] }]) {
    await save(empty, invalid, 400);
  }
  // A nested value or key can be valid JSON but unreadable as PostgreSQL
  // jsonb. This is a malformed snapshot, not a stale edit or a server error.
  for (const section of [
    { single: { wifi: "\ud83d" } },
    { boolean: { ["avant\0clé"]: true } },
    { multi: { parking: ["Cour\udc00"] } },
    { single: { historique: { note: "avant\0après" } } },
    { multi: { ["a\ud800b"]: ["Été"] } },
  ]) {
    assert.deepEqual(await save(empty, { ...newLegacy.expected, ...section }, 400),
      { error: "Commodités invalides" });
  }
  assert.deepEqual(await read(), newLegacy);
  console.log("Owner amenities reject malformed revisions and preserve the exact legacy snapshot.");

  const removedLegacy = await save(empty, newLegacy.expected);
  assert.deepEqual(removedLegacy, { id: place.id, attributes: { ...empty, boolean: { [uneditable]: true } },
    expected: { ...empty, legacyAmenities: [uneditable] } });
  assert.deepEqual(await read(), removedLegacy);
  assert.deepEqual((await request(`/v1/browser/directory/${place.id}`)).amenities, [uneditable]);
  assert.deepEqual(await readAttributes(), { ...privateAttributes, ...empty });

  // Old clients still accept the structured revision, and their writes retain
  // labels they cannot edit even without a legacy snapshot in the request.
  await seedLegacyAmenities(["Has TV", uneditable]);
  assert.deepEqual(await save(empty, empty), removedLegacy);

  // A structured amenity can also outlive the editor's catalogue, even
  // without its own entry in the legacy text array.
  const inherited = {
    boolean: { [uneditable]: true },
    single: { wifi: "Code invité historique", "Ancien service 🧳": "Ancienne option 🛎️" },
    multi: { parking: ["Street", "Cour intérieure", "Private Lot"], ancien_acces: ["Accès historique"] },
  };
  await seedAttributes({ ...privateAttributes, ...inherited });
  await seedLegacyAmenities([]);
  const before = await read();
  assert.deepEqual(before.expected, { ...inherited, legacyAmenities: [] });
  const updated = await save({
    boolean: { "Has TV": true, "Nouvelle clé hors catalogue": true },
    single: {},
    multi: { parking: ["Street", "Private Lot", "Nouveau choix hors catalogue"] },
  }, before.expected);
  const retained = { ...inherited, boolean: { ...inherited.boolean, "Has TV": true } };
  assert.deepEqual(await readAttributes(), { ...privateAttributes, ...retained });
  assert.deepEqual(updated.attributes, retained);
  assert.deepEqual(await read(), updated);

  // Editable choices can still be removed or replaced explicitly.
  const replaced = await save({ boolean: {}, single: { wifi: "Free" }, multi: { parking: ["Street"] } }, updated.expected);
  const revised = {
    boolean: inherited.boolean,
    single: { ...inherited.single, wifi: "Free" },
    multi: { ...inherited.multi, parking: ["Street", "Cour intérieure"] },
  };
  assert.deepEqual(replaced.attributes, revised);
  assert.deepEqual(await readAttributes(), { ...privateAttributes, ...revised });
  await save(empty, before.expected, 409);
  assert.deepEqual(await read(), replaced);
  const publicDetail = await request(`/v1/browser/directory/${place.id}`);
  assert.deepEqual(publicDetail.attributes.multi, revised.multi);
  assert.equal(publicDetail.attributes.internal, undefined);
  assert.ok(!publicDetail.amenities.includes("parking::Cour intérieure"));
  console.log("Owner amenities retain structured choices outside the current catalogue and never add unknown input choices.");
  console.log("Owner amenities section: guarded structured and legacy edits, exact receipts, provenance and public projection verified.");
}
