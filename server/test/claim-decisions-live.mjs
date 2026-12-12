import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const origin = new URL(process.env.QMAPS_TEST_ORIGIN ?? "http://127.0.0.1:3102");
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname) && origin.protocol === "http:" &&
  !origin.username && !origin.password, "Use the disposable loopback API");
const admin = { id: "f3000000-0000-4000-8000-000000000010", token: process.env.QMAPS_TEST_CLAIMS_ADMIN_TOKEN };
const other = { id: "f3000000-0000-4000-8000-000000000014", token: process.env.QMAPS_TEST_CLAIMS_OTHER_ADMIN_TOKEN };
assert.ok([admin, other].every(member => /^[A-Za-z0-9_-]{43}$/.test(member.token ?? "")) && admin.token !== other.token);
const [mode = "ready", ...extra] = process.argv.slice(2);
assert.ok(["ready", "unavailable", "baseline"].includes(mode) && !extra.length);
const api = "/v1/browser/";
const history = "console/claim-decisions";
const scope = (path, member) => path + "?" + new URLSearchParams({ account: member.id });
const fixture = n => "f3540000-0000-4000-8000-" + String(n).padStart(12,"0");

async function request(path, { member, status = 200, method = "GET", body, native = false } = {}) {
  const response = await fetch(new URL((native ? "/v1/" : api) + path, origin), {
    method, redirect: "error", signal: AbortSignal.timeout(12_000),
    headers: {
      ...(member && (native ? { Authorization: `Bearer ${member.token}` } : { Cookie: `__Host-qmaps_session=${member.token}` })),
      ...(method !== "GET" && !native && { Origin: "https://qmaps.ca" }),
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
  });
  assert.equal(response.status, status, `${method} ${path}`);
  if (path.startsWith(history) && mode !== "baseline")
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  return response.json();
}

const overview = await request(scope("console", admin), { member: admin });
assert.equal(overview.claim_decision_history_available, mode === "baseline" ? undefined : mode === "ready");
if (mode !== "ready") {
  await request(scope(history, admin), { member: admin, status: 404 });
  console.log(`Claim decisions ${mode}: no capability or private history advertised; existing console still usable.`);
} else {
  const first = await request(scope(history, admin), { member: admin });
  assert.deepEqual(Object.keys(first).sort(), ["account", "items"]);
  assert.equal(first.account, admin.id);
  assert.equal(first.items.length, 25);
  assert.deepEqual(first.items.map(row => row.id), Array.from({ length: 25 }, (_, i) => fixture(26 - i)));
  assert.ok(first.items.every(row => Object.keys(row).sort().join(",") === "id,placeId,placeName,reviewedAt,status"));
  assert.ok(first.items.every(row => Number.isFinite(Date.parse(row.reviewedAt)) && row.reviewedAt === first.items[0].reviewedAt));
  assert.deepEqual(first.items[0], { id: fixture(26), placeId: fixture(101), placeName: "Atelier de recette",
    status: "approved", reviewedAt: first.items[0].reviewedAt });
  assert.deepEqual(first.items[1], { id: fixture(25), placeId: null, placeName: null,
    status: "rejected", reviewedAt: first.items[0].reviewedAt });
  assert.deepEqual(first.items[2], { id: fixture(24), placeId: null, placeName: null,
    status: "rejected", reviewedAt: first.items[0].reviewedAt });
  assert.deepEqual(await request(scope(history, admin), { member: admin, native: true }), first);
  const second = await request(scope(history, other), { member: other });
  assert.equal(second.account, other.id);
  assert.equal(second.items[0].id, fixture(40));
  assert.equal(second.items.some(item => first.items.some(row => row.id === item.id)), false);

  const receipt = item => "console/claims/" + item.id;
  assert.deepEqual(await request(scope(receipt(first.items[0]), admin), { member: admin }),
    { id: fixture(26), status: "approved", attributionConfirmed: true, decidedByViewer: true });
  assert.deepEqual(await request(scope(receipt(first.items[1]), admin), { member: admin }),
    { id: fixture(25), status: "rejected", attributionConfirmed: false, decidedByViewer: true });
  assert.equal((await request(scope(receipt(first.items[0]), other), { member: other })).decidedByViewer, false);

  const local = await request("accounts/register", { native: true, method: "POST", status: 201,
    body: { handle: `qa-claim-history-${randomBytes(5).toString("hex")}`, password: randomBytes(24).toString("base64url") } });
  const consumer = { id: local.user_id, token: local.token };
  await request(history, { status: 401 });
  await request(history, { member: admin, status: 400 });
  await request(history + "?account=invalid", { member: admin, status: 400 });
  await request(scope(history, admin) + "&account=" + admin.id, { member: admin, status: 400 });
  await request(scope(history, admin), { member: other, status: 409 });
  await request(scope(history, consumer), { member: consumer, status: 403 });
  await request(scope(history, admin), { member: admin, method: "POST", status: 404 });
  assert.deepEqual(await request(scope(history, admin), { member: admin }), first);
  console.log("Claim decisions: 25 stable same-reviewer entries, current public listing only, exact receipts, private read and no mutation.");
}
