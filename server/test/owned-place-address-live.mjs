import assert from "node:assert/strict";

// Section « adresse » de la fiche du propriétaire : adresse, ville, province,
// code postal, avec la règle de repère (un déplacement réel retire les
// coordonnées ; une correction de forme ne les touche pas). Les coordonnées de
// départ sont semées par la fixture isolée; les écritures passent par
// l'autorisation réelle, la version attendue et la décision serveur du repère.
export async function verifyOwnedPlaceAddress({ localApi, place, owner, observer, seed }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use the disposable loopback API");
  const path = `/v1/browser/places/${place.id}/address`;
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
    assert.equal(response.status, status, `${method} address ${endpoint} (${JSON.stringify(data) ?? "sans corps"})`);
    return response.status === 204 ? null : response.json();
  }
  const usingOwner = { token: owner.token };
  const read = () => request(guardedPath, usingOwner);
  const save = (data, status = 200) => request(guardedPath, { ...usingOwner, method: "PUT", data, status });
  const expectedFrom = (a) => ({ address: a.address, city: a.city, region: a.region, postal_code: a.postal_code });

  // Lecture : propriétaire seulement. Autre compte 404, invité 401.
  const start = await read();
  assert.equal(start.id, place.id);
  await request(path, { token: observer.token, status: 404 });
  await request(path, { status: 401 });

  // Donner un point de départ connu, puis une adresse complète.
  await seed({ latitude: 45.5088, longitude: -73.5878 });
  const seeded = await read();
  assert.equal(seeded.latitude, 45.5088);
  assert.equal(seeded.longitude, -73.5878);
  const first = await save({ address: "1000 rue Sainte-Catherine O", city: "Montréal", region: "Québec",
    postal_code: "H3B 4W5", expected: expectedFrom(seeded) });
  assert.deepEqual(expectedFrom(first),
    { address: "1000 rue Sainte-Catherine O", city: "Montréal", region: "Québec", postal_code: "H3B 4W5" });
  // Le point de départ a été semé avant la première adresse : écrire une
  // adresse différente est un déplacement, donc les coordonnées sont retirées.
  assert.equal(first.latitude, null);
  assert.equal(first.longitude, null);
  assert.deepEqual(await read(), first);

  // Projection publique de l'annuaire : adresse, ville, province, code postal.
  const detail = await request(`/v1/browser/directory/${place.id}`);
  assert.equal(detail.address, first.address);
  assert.equal(detail.city, first.city);
  assert.equal(detail.region, first.region);
  assert.equal(detail.postal_code, first.postal_code);
  assert.equal(detail.latitude, null);

  // Redonner un repère, puis prouver qu'une correction de FORME ne le retire pas.
  await seed({ latitude: 45.5000, longitude: -73.5700 });
  const pinned = await read();
  assert.equal(pinned.latitude, 45.5);
  const reformatted = await save({ address: "1000  rue   Sainte-Catherine O", city: "  Montréal ",
    region: "Québec", postal_code: "h3b4w5", expected: expectedFrom(pinned) });
  // La forme change mais l'adresse comparable est identique (espaces, casse,
  // code postal) : le repère est conservé.
  assert.equal(reformatted.latitude, 45.5);
  assert.equal(reformatted.longitude, -73.57);

  // QC et Québec sont équivalents : changer l'étiquette ne déplace pas.
  const qcKept = await save({ address: reformatted.address, city: reformatted.city, region: "QC",
    postal_code: reformatted.postal_code, expected: expectedFrom(reformatted) });
  assert.equal(qcKept.latitude, 45.5);
  assert.equal(qcKept.region, "QC");

  // L’éditeur plie le complément dans l’adresse. L’ajout ou le remplacement
  // d’une unité n’altère pas le repère de l’entrée du même bâtiment.
  const withSuite = await save({ ...expectedFrom(qcKept), address: qcKept.address + ", Ste 200", expected: expectedFrom(qcKept) });
  assert.deepEqual(withSuite, { ...qcKept, address: qcKept.address + ", Ste 200" });
  const withUnit = await save({ ...expectedFrom(withSuite), address: qcKept.address + ", Unité #12-B", expected: expectedFrom(withSuite) });
  assert.deepEqual(withUnit, { ...qcKept, address: qcKept.address + ", Unité #12-B" });
  const pinnedDetail = await request("/v1/browser/directory/" + place.id);
  assert.equal(pinnedDetail.address, withUnit.address);
  assert.equal(pinnedDetail.latitude, withUnit.latitude);
  assert.equal(pinnedDetail.longitude, withUnit.longitude);
  await save({ ...expectedFrom(withUnit), expected: expectedFrom(withSuite) }, 409);
  assert.deepEqual(await read(), withUnit);

  // Changer l’adresse civique retire le repère, même avec la même unité.
  const newStreet = await save({ ...expectedFrom(withUnit), address: "2000 rue Sainte-Catherine O, Unité #12-B",
    expected: expectedFrom(withUnit) });
  assert.equal(newStreet.latitude, null);
  assert.equal(newStreet.longitude, null);

  // Réattester un repère sur la fiche de recette avant le changement de ville.
  await seed({ latitude: 45.5, longitude: -73.57 });
  const moved = await save({ ...expectedFrom(newStreet), city: "Laval", expected: expectedFrom(newStreet) });
  assert.equal(moved.city, "Laval");
  assert.equal(moved.latitude, null);
  assert.equal(moved.longitude, null);

  // Version périmée : 409 sans écraser. Mauvais contexte de compte : 409.
  await save({ address: "Autre", city: "Autre", region: "QC", postal_code: null, expected: expectedFrom(seeded) }, 409);
  assert.deepEqual(await read(), moved);
  await request(`${path}?account=${observer.user_id}`, { ...usingOwner, method: "PUT",
    data: { ...expectedFrom(moved), expected: expectedFrom(moved) }, status: 409 });

  // Autre compte en écriture : 404. Invité : 401.
  await request(path, { token: observer.token, method: "PUT",
    data: { ...expectedFrom(moved), expected: expectedFrom(moved) }, status: 404 });
  await request(path, { method: "PUT", data: { ...expectedFrom(moved), expected: expectedFrom(moved) }, status: 401 });

  // Champs requis manquants et dépassements : refusés avant écriture.
  await save({ address: "   ", city: moved.city, region: moved.region, postal_code: moved.postal_code, expected: expectedFrom(moved) }, 400);
  await save({ address: moved.address, city: "", region: moved.region, postal_code: moved.postal_code, expected: expectedFrom(moved) }, 400);
  await save({ address: "x".repeat(301), city: moved.city, region: moved.region, postal_code: moved.postal_code, expected: expectedFrom(moved) }, 400);
  await save({ address: moved.address, city: moved.city, region: moved.region, postal_code: "y".repeat(21), expected: expectedFrom(moved) }, 400);
  await save({ address: moved.address, city: moved.city, region: moved.region, postal_code: moved.postal_code, autre: 1, expected: expectedFrom(moved) }, 400);
  assert.deepEqual(await read(), moved);

  // Fold imported whitespace before comparing the location. Changing one of
  // these labels should preserve the existing pin and its public projection.
  const pin = { latitude: 45.5, longitude: -73.57 };
  for (const [field, inherited, normalized] of [
    ["region", "\tQC\t", "Québec"],
    ["region", "\t ", "Québec"],
    ["city", "\tLaval\t", "Laval"],
  ]) {
    await seed({ [field]: inherited, ...pin });
    const before = await read();
    assert.equal(before[field], inherited);
    const corrected = await save({ ...expectedFrom(before), [field]: normalized, expected: expectedFrom(before) });
    const label = `Formatting correction for inherited ${field} ${JSON.stringify(inherited)}`;
    assert.equal(corrected[field], normalized, label);
    assert.deepEqual({ latitude: corrected.latitude, longitude: corrected.longitude }, pin, label);
    assert.deepEqual(await read(), corrected);
    const publicAddress = await request(`/v1/browser/directory/${place.id}`);
    assert.equal(publicAddress[field], normalized, label);
    assert.equal(publicAddress.latitude, pin.latitude, label);
    assert.equal(publicAddress.longitude, pin.longitude, label);
  }
  console.log("Owner address preserves the public pin after whitespace-only corrections to inherited city and province labels.");

  const formattedAddress = {
    address: "2000 rue Sainte-Catherine O, Unité #12-B",
    city: "Laval",
    region: "QC",
    postal_code: "H7N 2J4",
  };
  const inheritedAddress = {
    address: "2000\u00a0rue Sainte-Catherine O,\u202fUnité #12-B",
    city: "\u00a0Laval\u202f",
    region: "\u202fQC\u00a0",
    postal_code: "H7N\u20072J4",
  };
  for (const field of Object.keys(formattedAddress)) {
    await seed({ ...formattedAddress, [field]: inheritedAddress[field], ...pin });
    const before = await read();
    assert.equal(before[field], inheritedAddress[field]);
    const corrected = await save({ ...formattedAddress, expected: expectedFrom(before) });
    const label = `Non-breaking whitespace correction for ${field}`;
    assert.deepEqual(corrected, { id: place.id, ...formattedAddress, ...pin }, label);
    assert.deepEqual(await read(), corrected, label);
    const publicAddress = await request(`/v1/browser/directory/${place.id}`);
    assert.equal(publicAddress[field], formattedAddress[field], label);
    assert.equal(publicAddress.latitude, pin.latitude, label);
    assert.equal(publicAddress.longitude, pin.longitude, label);
  }
  console.log("Owner address preserves its public pin after non-breaking whitespace corrections in street, city, province, and postal code.");

  // An imported trailing separator must not hide the unit from the entrance comparison.
  const updatedUnit = { ...formattedAddress, address: "2000 rue Sainte-Catherine O, Unité #12-C" };
  for (const space of ["\u00a0", "\u2007", "\u202f"]) {
    const imported = { ...formattedAddress, address: space + formattedAddress.address + space };
    await seed({ ...imported, ...pin });
    const before = await read();
    assert.deepEqual(expectedFrom(before), imported);
    const edited = await save({ ...updatedUnit, expected: expectedFrom(before) });
    const label = `Unit edit with inherited U+${space.codePointAt(0).toString(16).toUpperCase()} at the edges`;
    assert.deepEqual(edited, { id: place.id, ...updatedUnit, ...pin }, label);
    const publicAddress = await request(`/v1/browser/directory/${place.id}`);
    assert.equal(publicAddress.address, updatedUnit.address, label);
    assert.equal(publicAddress.latitude, pin.latitude, label);
    assert.equal(publicAddress.longitude, pin.longitude, label);
  }
  const importedMove = { ...formattedAddress, address: formattedAddress.address + "\u00a0" };
  await seed({ ...importedMove, ...pin });
  const movedEntrance = await save({ ...formattedAddress,
    address: "2100 rue Sainte-Catherine O, Unité #12-B", expected: importedMove });
  assert.deepEqual(await read(), movedEntrance);
  assert.equal(movedEntrance.latitude, null);
  assert.equal(movedEntrance.longitude, null);
  const publicMove = await request(`/v1/browser/directory/${place.id}`);
  assert.equal(publicMove.address, movedEntrance.address);
  assert.equal(publicMove.latitude, null);
  assert.equal(publicMove.longitude, null);
  console.log("Owner address preserves the public pin when changing an inherited unit with trailing non-breaking space and clears it after a street move.");

  // Valeur héritée hors limites, semée par la fixture : lecture verbatim, et un
  // changement d'un autre champ la préserve sans la revalider.
  const legacyRegion = "Province héritée dont le nom dépasse de beaucoup la limite actuelle fixée par le contrat serveur";
  await seed({ region: legacyRegion });
  const legacy = await read();
  assert.equal(legacy.region, legacyRegion);
  const keptLegacy = await save({ address: legacy.address, city: "Longueuil", region: legacyRegion,
    postal_code: legacy.postal_code, expected: expectedFrom(legacy) });
  assert.equal(keptLegacy.region, legacyRegion);
  assert.equal(keptLegacy.city, "Longueuil");
  console.log("Owner address section: move/no-move pin rule, guarded writes, verbatim legacy and public projection verified.");
}
