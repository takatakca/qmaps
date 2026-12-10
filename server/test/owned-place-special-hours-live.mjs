import assert from "node:assert/strict";

// Date-keyed owner overrides: closed dates, multiple periods, overnight close,
// optimistic version conflicts, strict date validation and owner isolation.
export async function verifyOwnedPlaceSpecialHours({ localApi, place, owner, observer }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use the disposable loopback API");
  const path = `/v1/browser/places/${place.id}/special-hours`;
  const guarded = `${path}?account=${owner.user_id}`;
  async function request(endpoint, { token, method = "GET", data, status = 200 } = {}) {
    const response = await fetch(new URL(endpoint, origin), {
      method, redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { Origin: "https://qmaps.ca", ...(token && { Cookie: `__Host-qmaps_session=${token}` }),
        ...(data !== undefined && { "Content-Type": "application/json" }) },
      body: data === undefined ? undefined : JSON.stringify(data),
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

  const again = await save(first.special_hours, first.special_hours);
  assert.deepEqual(again.special_hours, first.special_hours);
  const cleared = await save(null, first.special_hours);
  assert.equal(cleared.special_hours, null);
  assert.equal((await read()).special_hours, null);
  console.log("Owner special hours: date exceptions, closed day, two periods, overnight, version and isolation verified.");
}
