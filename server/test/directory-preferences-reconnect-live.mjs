import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

export async function verifyDirectoryPreferenceReconnect(api, fixture) {
  const origin = new URL(api);
  assert.ok(origin.protocol === "http:" && ["127.0.0.1", "localhost"].includes(origin.hostname),
    "Use an isolated local QMAPS API");
  const preference = "/me/directory-preferences";
  const writesOrigin = "https://qmaps.ca";
  const opened = new Set();

  async function call(path, status, { method = "GET", cookie, body } = {}) {
    const headers = { Accept: "application/json" };
    if (cookie) headers.Cookie = cookie;
    if (method !== "GET") headers.Origin = writesOrigin;
    if (body) headers["Content-Type"] = "application/json";
    const response = await fetch(origin.origin + "/v1/browser" + path, {
      method, headers, body: body && JSON.stringify(body),
      redirect: "error", signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, status, method + " " + path);
    return response;
  }
  async function signIn(action, account) {
    const response = await call("/accounts/" + action, action === "register" ? 201 : 200, {
      method: "POST", body: account,
    });
    const cookie = /^(__Host-qmaps_session=[A-Za-z0-9_-]{43})(?:;|$)/.exec(response.headers.get("set-cookie") ?? "")?.[1];
    assert.ok(cookie, "Browser account issued a session cookie");
    opened.add(cookie);
    const { id } = await (await call("/me", 200, { cookie })).json();
    assert.ok(id);
    return { cookie, id };
  }
  const read = async (viewer, status = 200, expectedAccount = viewer.id) => {
    const response = await call(preference + "?account=" + expectedAccount, status, { cookie: viewer.cookie });
    assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/);
    return response.json();
  };
  const write = (viewer, id, action, status = 204, accountId = viewer.id) =>
    call(preference + "/" + id, status, {
      method: "PUT", cookie: viewer.cookie, body: { action, accountId },
    });
  async function signOut(viewer) {
    await call("/accounts/logout", 204, { method: "POST", cookie: viewer.cookie });
    opened.delete(viewer.cookie);
  }
  const account = { handle: fixture.handle, password: fixture.password };
  const { first, second, categoryId } = fixture;
  const ids = rows => rows.map(item => item.id);
  const dismissed = { id: first, city: null, dismissed: true, category_ids: [] };

  try {
    await call(preference, 401);
    const viewer = await signIn("login", account);
    const observer = await signIn("register", {
      handle: "qa-observe-" + randomBytes(8).toString("hex"),
      password: randomBytes(24).toString("base64url"),
    });
    assert.notEqual(viewer.id, observer.id);
    assert.deepEqual(await read(viewer), []);
    assert.deepEqual(await read(observer), []);

    await write(viewer, first, "view");
    await write(viewer, second, "view");
    assert.deepEqual(ids(await read(viewer)), [second, first], "Newest consultation first");
    await write(viewer, first, "view");
    const before = await read(viewer);
    assert.deepEqual(ids(before), [first, second], "Revisiting moves the consultation first");
    assert.ok(before[0].category_ids.includes(categoryId));
    assert.deepEqual(Object.keys(before[0]).sort(), ["category_ids", "city", "dismissed", "id"]);
    assert.deepEqual(await read(observer), []);

    // An optional URL binding cannot contradict the account in the session or body.
    const dismissal = { method: "PUT", cookie: viewer.cookie, body: { accountId: viewer.id, action: "dismiss" } };
    const target = preference + "/" + first + "?account=";
    await call(target + viewer.id + "&account=" + observer.id, 400, dismissal);
    await call(target + observer.id, 409, dismissal);
    await read(viewer, 400, viewer.id + "&account=" + observer.id);
    await read(observer, 409, viewer.id);
    await write(observer, first, "dismiss", 409, viewer.id);
    assert.deepEqual(await read(observer), []);
    assert.deepEqual(await read(viewer), before);

    await signOut(viewer);
    await read(viewer, 401);
    await write(viewer, first, "dismiss", 401);
    const renewed = await signIn("login", account);
    assert.equal(renewed.id, viewer.id);
    assert.ok(renewed.cookie !== viewer.cookie, "A new consultation session is required");
    assert.deepEqual(await read(renewed), before);

    await write(renewed, first, "dismiss");
    await write(renewed, first, "view");
    assert.deepEqual(await read(renewed), [before[1], dismissed]);
    await write(observer, first, "view");
    assert.deepEqual(await read(observer), [before[0]]);

    await signOut(renewed);
    await read(renewed, 401);
    const again = await signIn("login", account);
    assert.ok(again.cookie !== renewed.cookie, "A new dismissal session is required");
    assert.equal(again.id, viewer.id);
    assert.deepEqual(await read(again), [before[1], dismissed]);
    assert.deepEqual(await read(observer), [before[0]]);
  } finally {
    await Promise.all([...opened].map(cookie =>
      call("/accounts/logout", 204, { method: "POST", cookie })));
  }
  console.log("Browser consultation order and dismissal persist across reconnect; a second account stays isolated.");
}
