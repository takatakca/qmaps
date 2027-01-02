import assert from "node:assert/strict";

// Owner-only founding year and business story; the pair is one guarded revision.
export async function verifyOwnedPlaceHistory({ localApi, place, owner, observer, seedLegacyHistory }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use the disposable loopback API");
  const path = `/v1/browser/places/${place.id}/history`;
  const guarded = `${path}?account=${owner.user_id}`;
  async function request(endpoint, { token, method = "GET", data,
    json = data === undefined ? undefined : JSON.stringify(data), status = 200 } = {}) {
    const response = await fetch(new URL(endpoint, origin), {
      method, redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { Origin: "https://qmaps.ca", ...(token && { Cookie: `__Host-qmaps_session=${token}` }),
        ...(json !== undefined && { "Content-Type": "application/json" }) },
      body: json,
    });
    const payload = await response.text();
    assert.equal(response.status, status,
      `${method} history ${endpoint}: received ${response.status}, expected ${status}; body=${payload.slice(0, 800)}`);
    return status === 204 || !payload ? null : JSON.parse(payload);
  }
  const auth = { token: owner.token };
  const read = () => request(guarded, auth);
  const save = (founding_year, business_history, expected, status = 200) =>
    request(guarded, { ...auth, method: "PUT", data: { founding_year, business_history, expected: { founding_year: expected.founding_year, business_history: expected.business_history } }, status });
  const initial = await read();
  assert.equal(initial.id, place.id);
  const baseline = { founding_year: initial.founding_year, business_history: initial.business_history };
  await request(path, { token: observer.token, status: 404 });
  await request(path, { status: 401 });

  const updated = await save(1985, "Fondé à Montréal.\nUne histoire locale.", baseline);
  assert.equal(updated.founding_year, 1985);
  assert.equal(updated.business_history, "Fondé à Montréal.\nUne histoire locale.");
  assert.deepEqual(await read(), updated);
  const publicDetail = await request(`/v1/browser/directory/${place.id}`);
  assert.equal(publicDetail.founding_year, 1985);
  assert.equal(publicDetail.business_history, updated.business_history);
  const canonicalDetail = `/v1/browser/places/${place.id}`;
  const canonical = await request(canonicalDetail);
  assert.equal(canonical.id, place.id);
  assert.equal(canonical.founding_year, updated.founding_year);
  assert.equal(canonical.business_history, updated.business_history);

  await save(2000, "Version périmée", baseline, 409);
  await request(`${path}?account=${observer.user_id}`, { ...auth, method: "PUT",
    data: { founding_year: 2000, business_history: "Intrusion", expected: { founding_year: updated.founding_year, business_history: updated.business_history } }, status: 409 });
  await request(path, { token: observer.token, method: "PUT",
    data: { founding_year: 2000, business_history: "Intrusion", expected: { founding_year: updated.founding_year, business_history: updated.business_history } }, status: 404 });
  await request(path, { method: "PUT", data: { founding_year: 2000, business_history: "Invité", expected: { founding_year: updated.founding_year, business_history: updated.business_history } }, status: 401 });

  await save(999, "Année trop ancienne", updated, 400);
  await save(new Date().getFullYear() + 1, "Année future", updated, 400);
  await save(1985.5, "Année fractionnaire", updated, 400);
  await save(1985, "x".repeat(2001), updated, 400);
  await save(1985, "texte\u0001interdit", updated, 400);
  await request(guarded, { ...auth, method: "PUT",
    data: { founding_year: 1985, business_history: "extra", expected: { founding_year: updated.founding_year, business_history: updated.business_history }, extra: true }, status: 400 });
  assert.deepEqual(await read(), updated);

  const same = await save(updated.founding_year, updated.business_history, updated);
  assert.deepEqual(same, updated);
  const cleared = await save(null, null, updated);
  assert.equal(cleared.founding_year, null);
  assert.equal(cleared.business_history, null);
  assert.deepEqual(await read(), cleared);
  const clearedCanonical = await request(canonicalDetail);
  assert.equal(clearedCanonical.id, place.id);
  assert.equal(clearedCanonical.founding_year, null);
  assert.equal(clearedCanonical.business_history, null);

  const inheritedStory = "Récit hérité\u0001 de recette";
  seedLegacyHistory();
  const legacy = await read();
  assert.deepEqual(legacy, { id: place.id, founding_year: 9999, business_history: inheritedStory });
  const correctedYear = await save(1985, inheritedStory, legacy);
  assert.deepEqual(correctedYear, { ...legacy, founding_year: 1985 });
  await save(1985, inheritedStory + " modifié", correctedYear, 400);
  await save(1985, "Version périmée", legacy, 409);
  assert.deepEqual(await read(), correctedYear);

  seedLegacyHistory();
  const correctedStory = await save(9999, "Récit corrigé", await read());
  assert.deepEqual(correctedStory, { ...legacy, business_history: "Récit corrigé" });
  await save(9998, correctedStory.business_history, correctedStory, 400);
  assert.deepEqual(await read(), correctedStory);
  assert.deepEqual(await save(null, null, correctedStory), cleared);

  // A genuine U+FFFD is valid text. A bad wire byte must neither turn
  // into that character nor match it in the expected revision.
  const literal = "Québec \uFFFD";
  const revision = { founding_year: 1985, business_history: literal };
  const exact = await save(1985, literal, cleared);
  assert.equal(exact.business_history, literal);
  for (const change of [
    { ...revision, business_history: "Histoire !", expected: revision },
    { ...revision, founding_year: 1986, expected: { ...revision, business_history: "Québec !" } },
  ]) {
    const json = Buffer.from(JSON.stringify(change));
    json[json.indexOf("!")] = 0xff;
    await request(guarded, { ...auth, method: "PUT", json, status: 400 });
    assert.deepEqual(await read(), exact);
    assert.equal((await request(canonicalDetail)).business_history, literal);
  }
  assert.deepEqual(await save(null, null, exact), cleared);

  const fullStory = "🍁".repeat(2000);
  const replacementStory = "🏪".repeat(2000);
  const full = await save(1985, fullStory, cleared);
  const escaped = JSON.stringify({
    founding_year: 1985,
    business_history: replacementStory,
    expected: { founding_year: full.founding_year, business_history: full.business_history },
  }).replace(/[🍁🏪]/gu, character => Array.from({ length: character.length }, (_, index) =>
    "\\u" + character.charCodeAt(index).toString(16).padStart(4, "0")).join(""));
  assert.ok(Buffer.byteLength(escaped) > 32768);
  const escapedReceipt = await request(guarded, { ...auth, method: "PUT", json: escaped });
  assert.deepEqual(escapedReceipt, { ...full, business_history: replacementStory });
  assert.deepEqual(await read(), escapedReceipt);
  assert.equal((await request(canonicalDetail)).business_history, replacementStory);
  await request(guarded, { ...auth, method: "PUT", json: escaped, status: 409 });
  await save(1985, replacementStory + "🍁", escapedReceipt, 400);
  await request(guarded, { ...auth, method: "PUT", json: escaped + " ".repeat(65536), status: 413 });
  assert.deepEqual(await read(), escapedReceipt);
  console.log(`Owner business history: both 2,000-code-point stories fit one guarded request with ${Buffer.byteLength(escaped)} JSON bytes; stale 409, longer story 400 and oversized body 413.`);
  console.log("Owner business history legacy revision: corrections preserve unchanged stored fields; stale 409 and new invalid values 400.");
  console.log("Canonical public place history reflects an owner save and clear on the disposable API.");
  console.log("Owner business history: year/story pair, public projection, conflicts, isolation and validation verified.");
}
