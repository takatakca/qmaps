import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const origin = new URL(process.env.QMAPS_TEST_ORIGIN ?? "http://127.0.0.1:3102");
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname) && origin.protocol === "http:" &&
  !origin.username && !origin.password, "Use the disposable loopback API");
const [mode = "ready", ...extra] = process.argv.slice(2);
assert.ok(["ready", "baseline", "unavailable", "unavailable-resolved", "rollback"].includes(mode) && !extra.length);
const applicant = { id: "f3000000-0000-4000-8000-000000000013", token: process.env.QMAPS_TEST_CLAIM_WITHDRAWAL_APPLICANT_TOKEN };
const admin = { id: "f3000000-0000-4000-8000-000000000010", token: process.env.QMAPS_TEST_CLAIMS_ADMIN_TOKEN };
assert.ok([applicant, admin].every(member => /^[A-Za-z0-9_-]{43}$/.test(member.token ?? "")) && applicant.token !== admin.token);
const fixture = n => "f3570000-0000-4000-8000-" + String(n).padStart(12, "0");
const place = n => "places/" + fixture(n);
const claim = n => place(n) + "/claim";
const withdrawal = (n, id) => claim(n) + "/withdrawals/" + id;
const scoped = (path, member = applicant) => path + "?" + new URLSearchParams({ account: member.id });
const firstId = fixture(101);
const firstReceipt = withdrawal(1, firstId);
const body = { confirmed: true };

async function request(path, { member, status = 200, method = "GET", payload, native = false } = {}) {
  const response = await fetch(new URL((native ? "/v1/" : "/v1/browser/") + path, origin), {
    method, redirect: "error", signal: AbortSignal.timeout(12_000),
    headers: {
      ...(member && (native ? { Authorization: `Bearer ${member.token}` } : { Cookie: `__Host-qmaps_session=${member.token}` })),
      ...(method !== "GET" && !native && { Origin: "https://qmaps.ca" }),
      ...(payload && { "Content-Type": "application/json" }),
    },
    body: payload && JSON.stringify(payload),
  });
  assert.ok([status].flat().includes(response.status), `${method} ${path}: ${response.status} !== ${status}`);
  if (path.includes("/claim/withdrawals/") && (mode === "ready" || mode.startsWith("unavailable")))
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  return { status: response.status, data: await response.json() };
}

const data = async (path, options) => (await request(path, options)).data;
const own = (path, options = {}) => data(scoped(path), { member: applicant, ...options });
const withdraw = (path, options = {}) => request(scoped(path), { method: "POST", member: applicant, payload: body, ...options });
const receipt = (n, id, status) => ({ account: applicant.id, placeId: fixture(n), claimId: id, status });
const pending = n => own(claim(n));
const details = { contactName: "Demandeur de recette", email: "withdrawal@example.invalid", message: "Lien attesté avec le commerce de recette." };

if (mode !== "ready") {
  assert.deepEqual(await pending(1), { status: ["rollback", "unavailable-resolved"].includes(mode) ? "rejected" : "pending" });
  await own(firstReceipt, { status: 404 });
  if (mode.startsWith("unavailable")) {
    const result = await withdraw(firstReceipt, { status: 503 });
    assert.equal(result.data.code, "claim_withdrawal_not_attempted");
  } else await withdraw(firstReceipt, { status: 404 });
  console.log(`Claim withdrawal ${mode}: exact route absent or disabled, legacy status remains usable.`);
} else {
  const review = async id => {
    const rows = await data(scoped("console/claims", admin), { member: admin });
    const reviewVersion = rows.find(row => row.id === id)?.reviewVersion;
    assert.match(reviewVersion, /^[a-f0-9]{64}$/);
    return { confirmed: { reviewVersion } };
  };
  const initialReview = await review(firstId);
  assert.deepEqual(await pending(1), { status: "pending", claimId: firstId });
  assert.deepEqual(await data(claim(1), { member: applicant, native: true }), { status: "pending" });
  assert.deepEqual(await own(firstReceipt), receipt(1, firstId, "pending"));
  await request(firstReceipt, { status: 401 });
  await request(firstReceipt, { member: applicant, status: 400 });
  await request(scoped(firstReceipt), { member: admin, status: 409 });
  await request(scoped(firstReceipt, admin), { member: admin, status: 404 });
  await own(withdrawal(2, firstId), { status: 404 });
  await own(withdrawal(1, fixture(999)), { status: 404 });
  await withdraw(firstReceipt, { payload: { confirmed: false }, status: 400 });
  await withdraw(firstReceipt, { payload: { confirmed: true, status: "approved" }, status: 400 });
  assert.deepEqual(await own(firstReceipt), receipt(1, firstId, "pending"));

  assert.deepEqual((await withdraw(firstReceipt)).data, receipt(1, firstId, "withdrawn"));
  assert.deepEqual(await own(firstReceipt, { native: true }), receipt(1, firstId, "withdrawn"));
  assert.deepEqual((await withdraw(firstReceipt, { status: 409 })).data,
    { code: "claim_withdrawal_conflict", error: "La demande n’est plus en attente" });
  assert.deepEqual(await pending(1), { status: "rejected", reason: "withdrawn" });
  assert.deepEqual(await data(claim(1), { member: applicant, native: true }), { status: "rejected" });
  const history = await own("me/claims");
  const historical = history.items.find(row => row.placeId === fixture(1));
  assert.equal(historical?.status, "rejected");
  assert.equal(historical?.reason, "withdrawn");
  assert.deepEqual(Object.keys(historical).sort(), ["createdAt", "name", "placeId", "reason", "status"]);
  const queue = await data(scoped("console/claims", admin), { member: admin });
  assert.equal(queue.some(row => row.id === firstId), false);
  for (const decision of ["approve", "reject", "reject-with-reason"]) {
    const conflict = await request(scoped(`console/claims/${firstId}/${decision}`, admin), { member: admin, method: "POST", status: 409,
      payload: decision === "reject-with-reason" ? { ...initialReview, rejectionCode: "contact_unverified" } : initialReview });
    assert.equal(conflict.data.code, "claim_decision_conflict");
  }
  assert.deepEqual(await data(scoped(`console/claims/${firstId}`, admin), { member: admin }),
    { id: firstId, status: "rejected", decidedByViewer: false, attributionConfirmed: false });
  assert.equal((await data(scoped("console/claim-decisions", admin), { member: admin })).items.some(item => item.id === firstId), false);
  assert.equal((await data(place(1))).claimable, true);

  const requestId = randomUUID();
  assert.deepEqual(await own(claim(1), { method: "POST", payload: { ...details, requestId } }), { status: "pending", requestId });
  const newer = await pending(1);
  assert.equal(newer.status, "pending");
  assert.notEqual(newer.claimId, firstId);
  assert.deepEqual((await withdraw(firstReceipt, { status: 409 })).data,
    { code: "claim_withdrawal_conflict", error: "La demande n’est plus en attente" });
  assert.deepEqual((await withdraw(firstReceipt, { status: 409, native: true })).data,
    { code: "claim_withdrawal_conflict", error: "La demande n’est plus en attente" });
  assert.deepEqual(await pending(1), newer);
  assert.deepEqual((await withdraw(withdrawal(1, newer.claimId))).data, receipt(1, newer.claimId, "withdrawn"));
  const withdrawn = { status: "rejected", reason: "withdrawn", requestId };
  assert.deepEqual(await data(scoped(claim(1) + "/receipt") + "&requestId=" + requestId, { member: applicant }), withdrawn);
  assert.deepEqual(await own(claim(1), { method: "POST", payload: { ...details, requestId } }), withdrawn);
  assert.deepEqual(await own(claim(1), { method: "POST", payload: { ...details, requestId }, native: true }), withdrawn);
  assert.deepEqual(await data(claim(1), { method: "POST", member: applicant, payload: { ...details, requestId } }),
    { status: "rejected", requestId }, "An account-unbound legacy replay keeps its original response");

  // A repeated binding must never select the legacy contract, hide the
  // withdrawal reason or silently create a new application.
  const duplicate = scoped(claim(1)) + "&account=" + applicant.id;
  await request(duplicate, { member: applicant, status: 400 });
  await request(duplicate, { native: true, member: applicant, method: "POST", payload: { ...details, requestId }, status: 400 });
  // Both requests below have a real withdrawn receipt on the same account
  // and listing. Only the original pair must match, even after resubmission.
  const secondRequest = randomUUID();
  await own(claim(1), { method: "POST", payload: { ...details, requestId: secondRequest } });
  const second = (await pending(1)).claimId;
  assert.notEqual(second, newer.claimId);
  const linked = (id, key, member = applicant) => scoped(withdrawal(1, id), member) + "&requestId=" + key;
  const secondPath = linked(second, secondRequest);
  await request(secondPath, { member: applicant, method: "POST", payload: body, status: 400 });
  assert.deepEqual(await pending(1), { status: "pending", claimId: second });
  await withdraw(withdrawal(1, second));
  for (const native of [true, false]) {
    const viewer = { member: applicant, native };
    const original = linked(newer.claimId, requestId.toUpperCase());
    assert.deepEqual(await data(original, viewer), { ...receipt(1, newer.claimId, "withdrawn"), requestId });
    assert.deepEqual(await data(secondPath, viewer), { ...receipt(1, second, "withdrawn"), requestId: secondRequest });
    for (const path of [linked(newer.claimId, secondRequest), linked(second, requestId), linked(firstId, requestId)])
      await request(path, { ...viewer, status: 404 });
    for (const key of ["", "invalid", requestId + "&requestId=" + requestId])
      await request(linked(newer.claimId, key), { ...viewer, status: 400 });
    await request(original, { native, status: 401 });
    await request(original, { member: admin, native, status: 409 });
    await request(linked(newer.claimId, requestId, admin), { member: admin, native, status: 404 });
  }
  assert.deepEqual(await own(withdrawal(1, newer.claimId)), receipt(1, newer.claimId, "withdrawn"));

  const refusedSubmission = { ...details, requestId: randomUUID() };
  await request(scoped(claim(1)) + "&account=" + admin.id, {
    member: applicant, method: "POST", payload: refusedSubmission, status: 400,
  });
  assert.deepEqual(await pending(1), { status: "rejected", reason: "withdrawn" });
  assert.deepEqual(await own(claim(1), { method: "POST", payload: refusedSubmission }),
    { status: "pending", requestId: refusedSubmission.requestId });
  const refusedId = (await pending(1)).claimId;
  const refusedReview = await review(refusedId);
  const decision = `console/claims/${refusedId}`;
  await request(scoped(decision, admin) + "&account=" + admin.id, { member: admin, native: true, status: 400 });
  await request(scoped(decision + "/reject", admin) + "&account=" + applicant.id, {
    member: admin, method: "POST", payload: refusedReview, status: 400,
  });
  assert.deepEqual(await pending(1), { status: "pending", claimId: refusedId });
  assert.deepEqual(await data(scoped(`console/claims/${refusedId}/reject`, admin), {
    member: admin, method: "POST", payload: refusedReview,
  }), { status: "rejected" });
  assert.deepEqual(await own(claim(1), { method: "POST", payload: refusedSubmission }),
    { status: "rejected", requestId: refusedSubmission.requestId }, "An actual administrator refusal is not a withdrawal");

  assert.deepEqual(await pending(3), { status: "pending", claimId: fixture(103) });
  await request(place(3), { status: 404 });
  assert.deepEqual((await withdraw(withdrawal(3, fixture(103)))).data, receipt(3, fixture(103), "withdrawn"));
  assert.deepEqual(await own(withdrawal(3, fixture(103))), receipt(3, fixture(103), "withdrawn"));

  await own(claim(2), { method: "POST", payload: { ...details, requestId: randomUUID() } });
  const racing = await pending(2);
  const raceReceipt = withdrawal(2, racing.claimId);
  const racingReview = await review(racing.claimId);
  const [applicantDecision, adminDecision] = await Promise.all([
    withdraw(raceReceipt, { status: [200, 409] }),
    request(scoped(`console/claims/${racing.claimId}/approve`, admin), { member: admin, method: "POST", payload: racingReview, status: [200, 409] }),
  ]);
  assert.deepEqual([applicantDecision.status, adminDecision.status].sort(), [200, 409]);
  const winner = applicantDecision.status === 200 ? "withdrawn" : "approved";
  assert.deepEqual(await own(raceReceipt), receipt(2, racing.claimId, winner));
  assert.equal((await own("me/places")).some(listing => listing.id === fixture(2)), winner === "approved");
  console.log("Claim withdrawal: exact own receipt, private legacy/history context, no late admin rejection, and one winner against concurrent approval.");
}
