import assert from "node:assert/strict";

// Section « contact » de la fiche du propriétaire : téléphone et site web.
// Les valeurs héritées sont semées par la fixture isolée; les écritures
// ci-dessous passent par l'autorisation réelle et la version attendue.
export async function verifyOwnedPlaceContact({ localApi, place, owner, observer, seedContact, setListingStatus }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use the disposable loopback API");
  const path = `/v1/browser/places/${place.id}/contact`;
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
    assert.equal(response.status, status, `${method} contact ${endpoint} (${JSON.stringify(data) ?? "sans corps"})`);
    return response.status === 204 ? null : response.json();
  }
  const usingOwner = { token: owner.token };
  const read = () => request(guardedPath, usingOwner);
  const save = (data, status = 200) => request(guardedPath, { ...usingOwner, method: "PUT", data, status });
  const readCanonicalContact = async () => {
    const { id, phone, website } = await request(`/v1/browser/places/${place.id}`);
    return { id, phone, website };
  };

  // Lecture : propriétaire seulement. Un autre compte reçoit 404, un invité 401.
  assert.deepEqual(await read(), { id: place.id, phone: null, website: null });
  await request(path, { token: observer.token, status: 404 });
  await request(path, { status: 401 });

  // Écriture intentionnelle : téléphone taillé, site normalisé comme l'éditeur
  // Classic (domaine nu accepté), reçu exact puis relecture identique.
  const expectedEmpty = { phone: null, website: null };
  const saved = await save({ phone: " 514 555-0123 ", website: "exemple-qmaps.ca", expected: expectedEmpty });
  assert.deepEqual(saved, { id: place.id, phone: "514 555-0123", website: "https://exemple-qmaps.ca/" });
  assert.deepEqual(await read(), saved);
  const current = { phone: saved.phone, website: saved.website };

  // La projection publique de l'annuaire reflète les coordonnées enregistrées.
  const publicDetail = await request(`/v1/browser/directory/${place.id}`);
  assert.equal(publicDetail.phone, saved.phone);
  assert.equal(publicDetail.website, saved.website);
  assert.deepEqual(await readCanonicalContact(), saved);

  // A canonical link may still resolve while the active flag and the
  // directory status disagree. Its contact must follow directory visibility.
  try {
    await setListingStatus("permanently_closed");
    await request(`/v1/browser/directory/${place.id}`, { status: 404 });
    assert.deepEqual(await readCanonicalContact(), { id: place.id, phone: null, website: null });
  } finally {
    await setListingStatus("open");
  }
  assert.deepEqual(await readCanonicalContact(), saved);

  // Version périmée : 409 sans écraser. Mauvais contexte de compte : 409.
  await save({ phone: "418 555-0199", website: saved.website, expected: expectedEmpty }, 409);
  assert.deepEqual(await read(), saved);
  await request(`${path}?account=${observer.user_id}`, { ...usingOwner, method: "PUT",
    data: { phone: null, website: null, expected: current }, status: 409 });

  // Un autre compte ne peut pas écrire : 404 sans fuite du contenu.
  await request(path, { token: observer.token, method: "PUT",
    data: { phone: null, website: null, expected: current }, status: 404 });

  // Nouvelles valeurs invalides : refusées avant toute écriture.
  await save({ phone: "x".repeat(41), website: saved.website, expected: current }, 400);
  await save({ phone: saved.phone, website: "pas une adresse", expected: current }, 400);
  await save({ phone: saved.phone, website: saved.website, autre: true, expected: current }, 400);
  await save({ phone: saved.phone, website: saved.website }, 400);
  assert.deepEqual(await read(), saved);

  // Valeurs héritées hors limites, semées par la fixture : la lecture les
  // retourne verbatim et une écriture qui les resoumet inchangées les préserve,
  // pendant qu'un seul champ change réellement.
  const legacyPhone = "  Ancien numéro hérité de recette qui dépasse largement la limite actuelle  ";
  await seedContact(legacyPhone, "ftp://ancien-site-herite");
  const legacy = await read();
  assert.equal(legacy.phone, legacyPhone);
  assert.equal(legacy.website, "ftp://ancien-site-herite");
  const kept = await save({ phone: legacyPhone, website: "https://exemple-qmaps.ca/menu",
    expected: { phone: legacyPhone, website: "ftp://ancien-site-herite" } });
  assert.deepEqual(kept, { id: place.id, phone: legacyPhone, website: "https://exemple-qmaps.ca/menu" });

  // Effacement : champ vide → null, reçu exact.
  const cleared = await save({ phone: "", website: "", expected: { phone: kept.phone, website: kept.website } });
  assert.deepEqual(cleared, { id: place.id, phone: null, website: null });
  assert.deepEqual(await read(), cleared);
  assert.deepEqual(await readCanonicalContact(), cleared);
  console.log("Owner contact section: guarded writes, verbatim legacy preservation and public projection verified.");
  console.log("QMAPS canonical contact: exact owner save and clear, with no contacts outside directory visibility.");
}
