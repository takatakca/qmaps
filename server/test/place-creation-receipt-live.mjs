import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";

export async function verifyPlaceCreationReceipt(request) {
  const owner = await request("/v1/accounts/register", "POST", null, {
    handle: "creation-ci-" + randomBytes(6).toString("hex"),
    password: randomBytes(24).toString("base64url"),
  }, 201);
  const createPath = "/v1/me/place-creations?account=" + owner.user_id;
  const legacyPath = "/v1/places";
  const browserCreatePath = createPath.replace("/v1/", "/v1/browser/");
  const listPath = "/v1/me/places?account=" + owner.user_id;
  const original = { name: "Commerce natif de recette", city: "Ville de recette", address: "1 rue de recette" };
  const attempt = { ...original, requestId: randomUUID() };
  const create = (data, status = 201, path = createPath) => request(path, "POST", owner.token, data, status);
  await create(attempt, 403);
  await request("/v1/me/publication-terms", "PUT", owner.token, { version: "2026-11-21" });
  // Treat the first acknowledgement as lost. Real PostgreSQL must still
  // return one identical receipt upon a concurrent native/browser replay.
  const discardedResponse = await create(attempt);
  const replayed = await Promise.all([
    create(attempt),
    create({ ...attempt, name: ` ${original.name} `, requestId: attempt.requestId.toUpperCase() }, 201, browserCreatePath),
  ]);
  assert.match(discardedResponse.id, /^[0-9a-f-]{36}$/);
  const receipt = { id: discardedResponse.id, name: original.name, city: original.city, requestId: attempt.requestId };
  const receiptPath = "/v1/browser/me/place-creations/" + attempt.requestId + "?account=" + owner.user_id;
  assert.deepEqual(await request(receiptPath, "GET", owner.token), receipt);
  assert.deepEqual(replayed, [receipt, receipt]);
  assert.equal((await request(listPath, "GET", owner.token)).length, 1);
  await create({ ...attempt, address: "2 rue de recette" }, 409);
  await create({ ...attempt, requestId: attempt.requestId + "\n" }, 400);
  await create({ ...attempt, requestId: null }, 400);
  for (let index = 0; index < 9; index++) {
    await create({ ...original, name: original.name + " " + index }, 201, legacyPath);
  }
  assert.deepEqual(await create(attempt), receipt, "A replay is not a new listing and cannot consume quota");
  await create({ ...attempt, requestId: randomUUID() }, 429);
  assert.equal((await request(listPath, "GET", owner.token)).length, 10);
  assert.equal((await request("/v1/me", "GET", owner.token)).place_creation_request_available, true);
  await request("/v1/accounts/logout", "POST", owner.token, undefined, 204);
  console.log("QMAPS place creation replay: one native/browser receipt, preserved quota and legacy support");
}
