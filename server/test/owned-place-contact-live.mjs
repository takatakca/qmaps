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
      body: data === undefined || Buffer.isBuffer(data) ? data : JSON.stringify(data),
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
  const saved = await save({ phone: " 514 555-0123 ", website: "exemple-qmaps.ca/🍁", expected: expectedEmpty });
  assert.deepEqual(saved, { id: place.id, phone: "514 555-0123", website: "https://exemple-qmaps.ca/%F0%9F%8D%81" });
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
  assert.deepEqual(await save({ ...current, phone: "514\uD800555-0123", expected: current }, 400),
    { error: "Coordonnées du commerce invalides" });
  assert.deepEqual(await save({ ...current, website: "https://exemple-qmaps.ca/\uD800", expected: current }, 400),
    { error: "Coordonnées du commerce invalides" });
  assert.deepEqual(await save({ ...current, expected: { ...current, website: "https://exemple-qmaps.ca/\uD800" } }, 400),
    { error: "Version de la fiche invalide" });
  const [prefix, suffix] = JSON.stringify({ ...current, phone: "514\uFFFD555-0123", expected: current }).split("\uFFFD");
  const invalidWire = Buffer.concat([Buffer.from(prefix), Buffer.from([0xff]), Buffer.from(suffix)]);
  assert.deepEqual(await save(invalidWire, 400), { error: "JSON invalide" });
  await save({ phone: saved.phone, website: saved.website, autre: true, expected: current }, 400);
  await save({ phone: saved.phone, website: saved.website }, 400);
  assert.deepEqual(await read(), saved);
  assert.deepEqual(await readCanonicalContact(), saved);

  // Valeurs héritées hors limites, semées par la fixture : la lecture les
  // retourne verbatim et une écriture qui les resoumet inchangées les préserve,
  // pendant qu'un seul champ change réellement.
  const legacyPhone = "  Ancien numéro hérité de recette � qui dépasse largement la limite actuelle  ";
  await seedContact(legacyPhone, "ftp://ancien-site-herite");
  const legacy = await read();
  assert.equal(legacy.phone, legacyPhone);
  assert.equal(legacy.website, "ftp://ancien-site-herite");
  const kept = await save({ phone: legacyPhone, website: "https://exemple-qmaps.ca/menu",
    expected: { phone: legacyPhone, website: "ftp://ancien-site-herite" } });
  assert.deepEqual(kept, { id: place.id, phone: legacyPhone, website: "https://exemple-qmaps.ca/menu" });

  // Classic accepted a URL within its input limit before percent-encoding it.
  // An unchanged copy can exceed the standalone API's current field limit.
  const urlPrefix = "https://commerce.example.invalid/catalogue?q=";
  const classicInput = urlPrefix + "河".repeat(2048 - urlPrefix.length);
  const classicWebsite = new URL(classicInput).href;
  await seedContact("514 555-0100", classicWebsite);
  const longContact = await read();
  assert.deepEqual(longContact, { id: place.id, phone: "514 555-0100", website: classicWebsite });
  const phoneEdit = { phone: "514 555-0199", website: classicWebsite,
    expected: { phone: longContact.phone, website: classicWebsite } };
  assert.ok(Buffer.byteLength(JSON.stringify(phoneEdit)) > 32 * 1024);
  await save({ ...phoneEdit, expected: { ...phoneEdit.expected, phone: "514 555-0111" } }, 409);
  assert.deepEqual(await read(), longContact);
  const withNewPhone = await save(phoneEdit);
  assert.deepEqual(withNewPhone, { ...longContact, phone: phoneEdit.phone });
  assert.deepEqual(await read(), withNewPhone);
  const refreshed = { phone: withNewPhone.phone, website: withNewPhone.website };
  await save({ ...refreshed, website: classicInput.replace("catalogue", "produits"), expected: refreshed }, 400);
  await save({ ...refreshed, website: "a".repeat(48 * 1024), expected: refreshed }, 413);
  assert.deepEqual(await read(), withNewPhone);

  // Effacement : champ vide → null, reçu exact.
  const cleared = await save({ phone: "", website: "", expected: refreshed });
  assert.deepEqual(cleared, { id: place.id, phone: null, website: null });
  assert.deepEqual(await read(), cleared);
  assert.deepEqual(await readCanonicalContact(), cleared);
  console.log("Owner contact rejects malformed wire and field text without altering private or public details.");
  console.log("Owner contact section: guarded writes, verbatim legacy preservation and public projection verified.");
  console.log("QMAPS canonical contact: exact owner save and clear, with no contacts outside directory visibility.");
}
