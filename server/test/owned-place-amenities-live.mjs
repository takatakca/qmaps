import assert from "node:assert/strict";

const marker = { source: "mtl_food", licence: "CC-BY-4.0", external_id: "QMAPS-AMENITIES-PROVENANCE" };
export async function verifyOwnedPlaceAmenities({ localApi, place, owner, observer }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use the disposable loopback API");
  const path = `/v1/browser/places/${place.id}/amenities`;
  const guarded = `${path}?account=${owner.user_id}`;
  async function request(endpoint, { token, method = "GET", data, status = 200 } = {}) {
    const response = await fetch(new URL(endpoint, origin), {
      method, redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { Origin: "https://qmaps.ca", ...(token && { Cookie: `__Host-qmaps_session=${token}` }),
        ...(data !== undefined && { "Content-Type": "application/json" }) },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const payload = await response.text();
    assert.equal(response.status, status,
      `${method} amenities ${endpoint}: received ${response.status}, expected ${status}; ${payload.slice(0, 500)}`);
    return payload ? JSON.parse(payload) : null;
  }
  const auth = { token: owner.token };
  const read = () => request(guarded, auth);
  const save = (attributes, amenities, expected, status = 200) =>
    request(guarded, { ...auth, method: "PUT", data: { attributes, amenities, expected }, status });
  const initial = await read();
  assert.equal(initial.id, place.id);
  assert.deepEqual(initial.attributes, { boolean: {}, single: {}, multi: {} });
  assert.deepEqual(initial.amenities, []);
  await request(path, { token: observer.token, status: 404 });
  await request(path, { status: 401 });

  const next = {
    boolean: { "Wheelchair Accessible": true, "Offers Takeout": true },
    single: { wifi: "Free" },
    multi: { parking: ["Street", "Private Lot"] },
  };
  const legacy = ["Offers Takeout", "Wheelchair Accessible", "parking::Private Lot", "parking::Street", "wifi::Free"]
    .sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const saved = await save(next, legacy, { attributes: initial.attributes, amenities: initial.amenities });
  assert.equal(saved.id, place.id);
  assert.deepEqual(saved.attributes, next);
  assert.deepEqual(saved.amenities, legacy);
  assert.deepEqual(await read(), saved);

  const publicDetail = await request(`/v1/browser/directory/${place.id}`);
  assert.deepEqual(publicDetail.attributes.qmaps_directory_import, marker,
    "Owner edit must preserve and keep public directory source attribution intact");

  const version = { attributes: saved.attributes, amenities: saved.amenities };
  await save({ boolean: {}, single: {}, multi: {} }, [], { attributes: initial.attributes, amenities: initial.amenities }, 409);
  await request(`${path}?account=${observer.user_id}`, { ...auth, method: "PUT",
    data: { attributes: next, amenities: legacy, expected: version }, status: 409 });
  await request(path, { token: observer.token, method: "PUT",
    data: { attributes: next, amenities: legacy, expected: version }, status: 404 });
  await request(path, { method: "PUT", data: { attributes: next, amenities: legacy, expected: version }, status: 401 });

  await save({ ...next, boolean: { "Unknown field": true } }, legacy, version, 400);
  await save({ ...next, single: { accepted_cards: "Credit" } }, legacy, version, 400);
  await save({ ...next, multi: { parking: ["None", "Street"] } }, legacy, version, 400);
  await save(next, [...legacy, "untrusted::value"], version, 400);
  await request(guarded, { ...auth, method: "PUT",
    data: { attributes: next, amenities: legacy, expected: version, extra: true }, status: 400 });
  assert.deepEqual(await read(), saved);

  const again = await save(saved.attributes, saved.amenities, version);
  assert.deepEqual(again, saved);
  const cleared = await save({ boolean: {}, single: {}, multi: {} }, [], version);
  assert.deepEqual(cleared.attributes, { boolean: {}, single: {}, multi: {} });
  assert.deepEqual(cleared.amenities, []);
  assert.deepEqual(await read(), cleared);
  const finalPublic = await request(`/v1/browser/directory/${place.id}`);
  assert.deepEqual(finalPublic.attributes.qmaps_directory_import, marker,
    "Clearing amenities must not delete qmaps_directory_import");
  console.log("Owner amenities: whitelist, legacy mirror, provenance preservation, conflicts and isolation verified.");
}
