import assert from "node:assert/strict";

// Seed pre-existing source text through the isolated fixture only. Application
// writes below use the real owner authorization and guarded version check.
export async function verifyLegacyProfileDescription({ localApi, place, owner, observer, seedDescription }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use the disposable loopback API");
  const path = `/v1/browser/places/${place.id}/profile`;
  const guardedPath = `${path}?account=${owner.user_id}`;
  async function request(endpoint, { token, method = "GET", data, rawBody, status = 200 } = {}) {
    const response = await fetch(new URL(endpoint, origin), {
      method, redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: {
        Origin: "https://qmaps.ca",
        ...(token && { Cookie: `__Host-qmaps_session=${token}` }),
        ...((data !== undefined || rawBody !== undefined) && { "Content-Type": "application/json" }),
      },
      body: rawBody ?? (data === undefined ? undefined : JSON.stringify(data)),
    });
    assert.equal(response.status, status, `${method} legacy profile (${JSON.stringify(data?.expected?.description?.length) ?? "no text baseline"})`);
    return response.json();
  }
  const usingOwner = { token: owner.token };
  const read = async () => request(guardedPath, usingOwner);
  const save = (data, status = 200) => request(guardedPath, { ...usingOwner, method: "PUT", data, status });
  const long = "é".repeat(2001);
  for (const [i, description] of [long, "  Description héritée\n ", "", null].entries()) {
    await seedDescription(description);
    const { name, description: savedDescription } = await read();
    assert.equal(savedDescription, description);
    const expected = { name, description };
    const rename = { name: `Fiche héritée de recette ${i}`, description, expected };
    assert.deepEqual(await save(rename), { id: place.id, name: rename.name, description });
    assert.deepEqual(await read(), { id: place.id, name: rename.name, description });
    assert.equal((await request(`/v1/browser/directory/${place.id}`)).description, description);
    await save({ ...rename, name: "Nom périmé" }, 409);
    await request(path, { token: observer.token, method: "PUT", data: rename, status: 404 });
    await save({ ...rename, expected: { name: rename.name, description }, description: "x".repeat(2001) }, 400);
    if (description === null) {
      const legacyWire = { name: "Fiche sans description", description: "", expected: { name: rename.name, description: null } };
      assert.deepEqual(await save(legacyWire), { id: place.id, name: legacyWire.name, description: null });
    }
    if (description === long || description === null) {
      await request(path, { ...usingOwner, method: "PUT", data: { name: "Rejeté", description }, status: 400 });
    }
  }
  const { name, description } = await read();
  const changed = await save({ name, description: "  Nouvelle description  ", expected: { name, description } });
  assert.equal(changed.description, "Nouvelle description");
  const unicode = { name: "🍎".repeat(512), description: "🍎".repeat(2000) };
  const expected = { name, description: changed.description };
  assert.deepEqual(await save({ ...unicode, expected }), { id: place.id, ...unicode });
  assert.deepEqual(await read(), { id: place.id, ...unicode });
  await save({ name: unicode.name + "x", description: unicode.description, expected: unicode }, 400);
  await save({ description: unicode.description + "x", expected: unicode }, 400);
  assert.deepEqual(await read(), { id: place.id, ...unicode });

  const profileBeforeInvalidText = await read();
  const exactVersion = { name: profileBeforeInvalidText.name, description: profileBeforeInvalidText.description };
  await save({ name: "Fiche interrompue \uD800", description: "Texte de recette", expected: exactVersion }, 400);
  await save({ description: "Description interrompue \uDC00", expected: exactVersion }, 400);
  await save({ description: "Nouvelle description", expected: { ...exactVersion, name: "Version interrompue \uD800" } }, 400);
  await save({ description: "Nouvelle description", expected: { ...exactVersion, description: "Version interrompue \uDC00" } }, 400);
  await request(path, { ...usingOwner, method: "PUT", data: { name: "Nom hérité", description: "Texte interrompu \uD800" }, status: 400 });
  const [prefix, suffix] = JSON.stringify({ description: "TEXTE_DE_RECETTE", expected: exactVersion }).split("TEXTE_DE_RECETTE");
  const rawBody = Buffer.concat([Buffer.from(prefix), Buffer.from([0xc3, 0x28]), Buffer.from(suffix)]);
  await request(guardedPath, { ...usingOwner, method: "PUT", rawBody, status: 400 });
  assert.deepEqual(await read(), profileBeforeInvalidText);
  const publicProfile = await request(`/v1/browser/directory/${place.id}`);
  assert.deepEqual({ name: publicProfile.name, description: publicProfile.description }, exactVersion);

  // Restore the fixture for downstream merchant tests.
  await save({ ...expected, expected: unicode });
  console.log("Owner profile accepts Unicode character caps without truncation and rejects the next character.");
  console.log("Guarded renames preserve exact legacy descriptions (including 2,001 characters, empty and NULL)");
  console.log("Owner profile rejects invalid text encodings without changing its private or public projection.");
}
