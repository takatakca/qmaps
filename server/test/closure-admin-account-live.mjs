import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const api = new URL(process.env.QMAPS_TEST_ORIGIN || "http://127.0.0.1:3102");
assert.ok(["127.0.0.1", "localhost"].includes(api.hostname), "Use the disposable loopback API");
assert.ok(["http:", "https:"].includes(api.protocol));
const admins = [process.env.QMAPS_TEST_CLAIMS_ADMIN_TOKEN, process.env.QMAPS_TEST_CLAIMS_OTHER_ADMIN_TOKEN];
assert.ok(admins.every(token => /^[A-Za-z0-9_-]{43}$/.test(token ?? "")) && admins[0] !== admins[1],
  "Two distinct disposable admin sessions are required");

async function request(path, { method = "GET", token, data, native = false } = {}) {
  return fetch(new URL(`/v1/${native ? "" : "browser/"}${path}`, api), {
    method, redirect: "error", signal: AbortSignal.timeout(12_000),
    headers: {
      ...(!native && { Origin: "https://qmaps.ca" }),
      ...(token && (native ? { Authorization: `Bearer ${token}` } : { Cookie: `__Host-qmaps_session=${token}` })),
      ...(data !== undefined && { "Content-Type": "application/json" }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
}

async function expect(path, status, options) {
  const response = await request(path, options);
  assert.equal(response.status, status, `${options?.method ?? "GET"} ${path}`);
  return response;
}

const [[a, b], signup] = await Promise.all([
  Promise.all(admins.map(async token => (await expect("me", 200, { token })).json())),
  expect("accounts/register", 201, { method: "POST", native: true, data: {
    handle: "qa-close-viewer-" + randomBytes(5).toString("hex"),
    password: randomBytes(24).toString("base64url"),
  } }),
]);
assert.notEqual(a.id, b.id);
assert.ok([a, b].every(viewer => viewer.roles.includes("admin")));
const { token } = await signup.json();

const queue = "console/closures";
const scope = (path, viewer) => `${path}?account=${viewer.id}`;
const closing = async (method = "GET", data) => (await (await expect("me/closure", 200, { token, method, data })).json()).request;
try {
  const record = await closing("POST", { confirmation: "DELETE" });
  assert.equal(record.status, "pending");
  const start = `${queue}/${record.id}/start`;
  const finish = `${queue}/${record.id}/finish`;
  const sessionB = { token: admins[1] };

  // A's stale UI now carries B's browser cookie. Finish must reject before
  // parsing its deliberately missing JSON body, and start must not claim it.
  const wrongRead = await request(scope(queue, a), sessionB);
  const wrongFinish = await request(scope(finish, a), { ...sessionB, method: "POST" });
  const wrongStart = await request(scope(start, a), { ...sessionB, method: "POST" });
  assert.deepEqual({ queue: wrongRead.status, start: wrongStart.status, finish: wrongFinish.status,
    record: (await closing()).status }, { queue: 409, start: 409, finish: 409, record: "pending" });
  for (const response of [wrongRead, wrongFinish, wrongStart]) {
    assert.equal((await response.json()).error, "Session modifiée");
  }

  await expect(queue, 401);
  await expect(queue, 403, { token });
  await expect(scope(finish, b), 415, { ...sessionB, method: "POST" });
  await expect(queue, 200, { ...sessionB, native: true }); // Older clients omit the binding.
  for (const [viewer, session] of [[a, admins[0]], [b, admins[1]]]) {
    const list = await (await expect(scope(queue, viewer), 200, { token: session })).json();
    assert.equal(list.find(item => item.id === record.id)?.status, "pending");
  }
  await expect(scope(start, b), 204, { ...sessionB, method: "POST" });
  assert.equal((await closing()).status, "processing");
  console.log("Closure administration bound to the expected browser account without an unintended transition");
} finally {
  await expect("accounts/logout", 204, { token, method: "POST" });
}
