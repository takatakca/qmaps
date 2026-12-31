import assert from "node:assert/strict";

// Date-keyed owner overrides: closed dates, multiple periods, overnight close,
// optimistic version conflicts, strict date validation and owner isolation.
export async function verifyOwnedPlaceSpecialHours({ localApi, place, owner, observer }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use the disposable loopback API");
  const path = `/v1/browser/places/${place.id}/special-hours`;
  const guarded = `${path}?account=${owner.user_id}`;
  async function request(endpoint, { token, method = "GET", data,
    json = data === undefined ? undefined : JSON.stringify(data), status = 200 } = {}) {
    const response = await fetch(new URL(endpoint, origin), {
      method, redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { Origin: "https://qmaps.ca", ...(token && { Cookie: `__Host-qmaps_session=${token}` }),
        ...(json !== undefined && { "Content-Type": "application/json" }) },
      body: json,
    });
    assert.equal(response.status, status, `${method} special hours ${endpoint}`);
    return status === 204 ? null : response.json();
  }
  const auth = { token: owner.token };
  const read = () => request(guarded, auth);
  const save = (special_hours, expected, status = 200) =>
    request(guarded, { ...auth, method: "PUT", data: { special_hours, expected }, status });
  const closed = { closed: true, blocks: [] };
  const open = (open, close, note) => ({ closed: false, blocks: [{ open, close }], ...(note ? { note } : {}) });

  const initial = await read();
  assert.equal(initial.id, place.id);
  assert.equal(initial.special_hours, null);
  await request(path, { token: observer.token, status: 404 });
  await request(path, { status: 401 });

  const first = await save({
    "2026-12-25": closed,
    "2026-12-31": open("18:00", "03:00", "Réveillon"),
    "2027-01-01": { closed: false, blocks: [{ open: "10:00", close: "12:00" }, { open: "13:00", close: "17:00" }] },
  }, null);
  assert.equal(first.special_hours["2026-12-25"].closed, true);
  assert.equal(first.special_hours["2026-12-31"].blocks[0].close, "03:00");
  assert.equal(first.special_hours["2026-12-31"].note, "Réveillon");
  assert.equal(first.special_hours["2027-01-01"].blocks.length, 2);
  assert.deepEqual((await read()).special_hours, first.special_hours);
  const publicDetail = await request(`/v1/browser/directory/${place.id}`);
  assert.deepEqual(publicDetail.special_hours, first.special_hours, "L'annuaire public expose les exceptions datées");

  await save({ "2026-12-25": closed }, null, 409);
  await request(`${path}?account=${observer.user_id}`, { ...auth, method: "PUT",
    data: { special_hours: first.special_hours, expected: first.special_hours }, status: 409 });
  await request(path, { token: observer.token, method: "PUT",
    data: { special_hours: first.special_hours, expected: first.special_hours }, status: 404 });
  await request(path, { method: "PUT", data: { special_hours: first.special_hours, expected: first.special_hours }, status: 401 });

  await save({ "2026-02-30": closed }, first.special_hours, 400);
  await save({ "2026-12-25": { closed: false, blocks: [{ open: "09:00", close: "09:00" }] } }, first.special_hours, 400);
  await save({ "2026-12-25": { closed: false, blocks: [{ open: "09:00", close: "10:00" }, { open: "11:00", close: "12:00" }, { open: "13:00", close: "14:00" }] } }, first.special_hours, 400);
  await save({ "2026-12-25": { closed: false, blocks: [{ open: "9h", close: "17:00" }] } }, first.special_hours, 400);
  await save({ "2026-12-25": { closed: false, blocks: [{ open: "09:00", close: "17:00" }], unexpected: true } }, first.special_hours, 400);
  await request(guarded, { ...auth, method: "PUT",
    data: { special_hours: first.special_hours, expected: first.special_hours, extra: true }, status: 400 });
  assert.deepEqual((await read()).special_hours, first.special_hours);

  // A code-unit boundary can cut a supplementary character in half.
  const withNote = note => ({ "2027-01-01": { ...closed, note } });
  const intact = withNote("é".repeat(98) + "🚲");
  const clipped = withNote(("é".repeat(99) + "🚲").slice(0, 100));
  assert.deepEqual((await save(intact, first.special_hours)).special_hours, intact);
  const invalid = { error: "Heures spéciales invalides" };
  assert.deepEqual(await save(clipped, intact, 400), invalid);
  assert.deepEqual(await save(null, clipped, 400), invalid);
  assert.deepEqual(await save(null, withNote("\0"), 400), invalid);
  assert.deepEqual(await save(null, { "\uDC00": closed }, 400), invalid);
  assert.deepEqual((await read()).special_hours, intact);
  assert.deepEqual((await request("/v1/browser/directory/" + place.id)).special_hours, intact);
  assert.deepEqual((await save(first.special_hours, intact)).special_hours, first.special_hours);

  const again = await save(first.special_hours, first.special_hours);
  assert.deepEqual(again.special_hours, first.special_hours);
  const cleared = await save(null, first.special_hours);
  assert.equal(cleared.special_hours, null);
  assert.equal((await read()).special_hours, null);

  const dateAt = (index) => new Date(Date.UTC(2027, 0, index + 1)).toISOString().slice(0, 10);
  const note = "Changement d’horaire prévu pendant la saison. ".repeat(2).trim();
  const season = Object.fromEntries(Array.from({ length: 96 }, (_, i) => [dateAt(i), open("09:00", "17:00", note)]));
  const seasonReceipt = await save(season, null);
  assert.deepEqual(seasonReceipt.special_hours, season);
  const adjusted = { ...season, [dateAt(0)]: open("10:00", "17:00", note) };
  const exact = await save(adjusted, seasonReceipt.special_hours);
  assert.deepEqual(exact.special_hours, adjusted);
  await save(season, seasonReceipt.special_hours, 409);
  assert.deepEqual((await read()).special_hours, adjusted);

  const twoPeriods = { closed: false, blocks: [{ open: "09:00", close: "12:00" }, { open: "13:00", close: "17:00" }],
    note: "é".repeat(100) };
  const complete = Object.fromEntries(Array.from({ length: 366 }, (_, i) => [dateAt(i), twoPeriods]));
  const completeReceipt = await save(complete, adjusted);
  assert.deepEqual(completeReceipt.special_hours, complete);
  const lastDay = { ...twoPeriods, blocks: [{ open: "10:00", close: "12:00" }, twoPeriods.blocks[1]] };
  const updated = { ...complete, [dateAt(365)]: lastDay };
  const escaped = JSON.stringify({ special_hours: updated, expected: completeReceipt.special_hours }).replaceAll("é", "\\u00e9");
  const largeReceipt = await request(guarded, { ...auth, method: "PUT", json: escaped });
  assert.deepEqual(largeReceipt.special_hours, updated);
  assert.deepEqual((await read()).special_hours, updated);
  await save({ ...updated, [dateAt(366)]: closed }, updated, 400);
  await request(guarded, { ...auth, method: "PUT", json: escaped + " ".repeat(64 * 1024), status: 413 });
  assert.deepEqual((await read()).special_hours, updated);
  assert.equal((await save(null, updated)).special_hours, null);
  console.log(`Owner special hours body: 366 dates verified with ${Buffer.byteLength(escaped)} escaped bytes, stale 409 and oversized 413.`);
  console.log("Owner special hours: date exceptions, closed day, two periods, overnight, version and isolation verified.");
}
