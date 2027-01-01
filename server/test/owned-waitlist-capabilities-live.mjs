import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

export async function verifyOwnedWaitlistCapabilities({ localApi, place, owner, guest, fixtureSql, startSql }) {
  const origin = new URL(localApi);
  assert.ok(origin.protocol === "http:" && ["127.0.0.1", "localhost"].includes(origin.hostname),
    "Use the disposable loopback API");
  const listing = "places/" + place.id;
  const settings = listing + "/guest-settings";
  const queue = listing + "/waitlist/queue";
  const publicSettings = { reservations: true, waitlist: true };

  async function send(path, { member, method = "GET", data, status = 200 } = {}) {
    const url = new URL("/v1/browser/" + path, origin);
    if (member) url.searchParams.set("account", member.user_id);
    const response = await fetch(url, {
      method, redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: {
        Origin: "https://qmaps.ca",
        ...(member && { Cookie: "__Host-qmaps_session=" + member.token }),
        ...(data && { "Content-Type": "application/json" }),
      },
      body: data && JSON.stringify(data),
    });
    assert.equal(response.status, status, method + " " + path);
    return status === 204 ? null : response.json();
  }

  async function capabilities(available) {
    const row = (await send("me/places", { member: owner })).find(item => item.id === place.id);
    assert.ok(row, "The listing must remain in the owner's catalogue");
    assert.equal(row.waitlist_settings_available, available);
    assert.equal(row.waitlist_queue_available, true);
  }

  await capabilities(true);
  await send(settings, { member: owner, method: "PUT", data: publicSettings, status: 204 });
  assert.deepEqual(await send(settings, { member: owner }), publicSettings);
  const change = { member: owner, method: "PUT", data: { reservations: false, waitlist: false } };
  for (const [role, permission] of [["anon", "SELECT"], ["authenticated", "UPDATE(waitlist)"],
    ["authenticated", "INSERT(reservations)"]]) {
    fixtureSql(`REVOKE ${permission} ON public.guest_services FROM ${role};`);
    try {
      if (role === "anon") {
        assert.deepEqual(Object.keys(await send(settings, { status: 503 })), ["error"]);
      } else {
        assert.deepEqual(await send(settings), publicSettings);
      }
      const refusal = await send(settings, { ...change, status: 503 });
      assert.equal(refusal.code, "guest_settings_update_not_attempted");
      if (permission === "INSERT(reservations)") {
        // Toggling just the waitlist must not require or overwrite reservations.
        await send(settings, { ...change, data: { ...change.data, waitlist_only: true }, status: 204 });
        assert.deepEqual(await send(settings), { reservations: true, waitlist: false });
        await send(settings, { ...change, data: { ...publicSettings, waitlist_only: true }, status: 204 });
      }
    } finally {
      fixtureSql(`GRANT ${permission} ON public.guest_services TO ${role};`);
    }
    assert.deepEqual(await send(settings), publicSettings);
  }
  const waitlist = listing + "/waitlist";
  const signup = { member: guest, method: "POST", data: { name: "Client de recette", party_size: 2 } };
  const current = waitlist + "/current";
  fixtureSql("REVOKE INSERT(guest_name) ON public.guest_requests FROM authenticated;");
  try {
    const refusal = await send(waitlist, { ...signup, status: 503 });
    assert.equal(refusal.code, "waitlist_signup_not_attempted");
    assert.deepEqual(await send(current, { member: guest }), { request: null });
  } finally {
    fixtureSql("GRANT INSERT(guest_name) ON public.guest_requests TO authenticated;");
  }

  // Hold an uncommitted closure while INSERT sees the previous open setting.
  // Wait for the actual blocker rather than assuming a particular HTTP timing.
  const application = "waitlist_closure_" + randomUUID();
  const operation = startSql(application, { place: place.id });
  const closure = operation.then(() => ({}), error => ({ error }));
  const { stdin } = operation.child;
  let inputError, joining, blocked = false;
  stdin.on("error", error => { inputError = error; });
  async function observed(condition) {
    const deadline = performance.now() + 7_000;
    while (performance.now() < deadline) {
      if (fixtureSql(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity holder
        WHERE holder.application_name=:'application' AND holder.state='idle in transaction'
          AND ${condition});`, { application }).trim() === "t") return true;
      await delay(50);
    }
    return false;
  }
  try {
    stdin.write(`BEGIN;
      SET LOCAL idle_in_transaction_session_timeout='15s';
      SELECT business_id FROM public.guest_services WHERE business_id=:'place' FOR UPDATE;
      UPDATE public.guest_services SET waitlist=false WHERE business_id=:'place';\n`);
    assert.ok(await observed("holder.query LIKE 'UPDATE public.guest_services%'"), "Closure must hold the service row");
    joining = send(waitlist, { ...signup, status: 403 }).then(result => ({ result }), error => ({ error }));
    blocked = await observed(`EXISTS (SELECT 1 FROM pg_stat_activity waiter
      WHERE waiter.query LIKE 'INSERT INTO public.guest_requests%'
        AND holder.pid=ANY(pg_blocking_pids(waiter.pid)))`);
    assert.ok(blocked, "The guest must be waiting on this closure");
  } finally {
    stdin.end(blocked ? "COMMIT;\n" : "ROLLBACK;\n");
    const [transaction, response] = await Promise.all([closure, joining]);
    assert.ifError(inputError);
    assert.ifError(transaction.error);
    if (blocked) {
      assert.ifError(response.error);
      assert.deepEqual(response.result, { error: "Accès refusé" });
    }
  }
  assert.deepEqual(await send(current, { member: guest }), { request: null });
  assert.deepEqual((await send(queue, { member: owner })).requests, []);
  await send(settings, { member: owner, method: "PUT", data: publicSettings, status: 204 });
  const pending = await send(waitlist, { ...signup, status: 201 });
  assert.equal(pending.status, "pending");

  const exact = waitlist + "/" + pending.id;
  const cancel = { member: guest, method: "PATCH", data: { from: "pending", to: "cancelled" } };
  const receipt = queue + "/" + pending.id;
  const decision = { member: owner, method: "PATCH", data: { from: "pending", to: "declined" } };
  for (const permission of ["UPDATE(status)", "SELECT"]) {
    fixtureSql(`REVOKE ${permission} ON public.guest_requests FROM authenticated;`);
    try {
      const cancellation = await send(exact, { ...cancel, status: 503 });
      assert.equal(cancellation.code, "waitlist_cancellation_not_attempted");
      if (permission === "SELECT") {
        for (const path of [current, exact]) {
          assert.deepEqual(Object.keys(await send(path, { member: guest, status: 503 })), ["error"]);
        }
        for (const path of [queue, receipt]) {
          assert.deepEqual(Object.keys(await send(path, { member: owner, status: 503 })), ["error"]);
        }
      } else {
        assert.deepEqual(await send(current, { member: guest }), { request: pending });
        assert.deepEqual(await send(exact, { member: guest }), pending);
        await send(exact, { ...cancel, member: owner, status: 404 });
        await send(exact, { ...cancel, data: { from: "accepted", to: "cancelled" }, status: 409 });
        assert.deepEqual(await send(receipt, { member: owner }), pending);
        assert.equal((await send(queue, { member: owner })).requests[0].id, pending.id);
      }
      const refusal = await send(receipt, { ...decision, status: 503 });
      assert.equal(refusal.code, "waitlist_decision_not_attempted");
    } finally {
      fixtureSql(`GRANT ${permission} ON public.guest_requests TO authenticated;`);
    }
    assert.deepEqual(await send(receipt, { member: owner }), pending);
  }

  fixtureSql("UPDATE public.businesses SET is_active=false WHERE id=:'place'::uuid;");
  try {
    assert.deepEqual(await send(settings, { member: owner, status: 404 }), { error: "Introuvable" });
    await capabilities(false);
    await send(settings, { member: owner, method: "PUT", data: { reservations: false, waitlist: false }, status: 404 });
    assert.deepEqual(await send(settings), { reservations: false, waitlist: false });
    const { requests } = await send(queue, { member: owner });
    assert.deepEqual(requests.map(({ id, status }) => ({ id, status })), [pending]);
    const declined = { id: pending.id, status: "declined" };
    assert.deepEqual(await send(receipt, decision), declined);
    assert.deepEqual(await send(receipt, { member: owner }), declined);
  } finally {
    fixtureSql("UPDATE public.businesses SET is_active=true WHERE id=:'place'::uuid;");
  }

  await capabilities(true);
  assert.deepEqual(await send(settings, { member: owner }), publicSettings);
  const next = await send(waitlist, { ...signup, status: 201 });
  await send(settings, { member: owner, method: "PUT", data: { ...publicSettings, waitlist: false }, status: 204 });
  assert.deepEqual(await send(current, { member: guest }), { request: next });
  assert.deepEqual(await send(waitlist + "/" + next.id, cancel), { id: next.id, status: "cancelled" });
  await send(waitlist + "/" + next.id, { ...cancel, status: 409 });
  assert.deepEqual(await send(current, { member: guest }), { request: null });
  await send(settings, { member: owner, method: "PUT", data: publicSettings, status: 204 });
  console.log("Guest waitlist: late signup rolled back, earlier request still cancellable after closure.");
  console.log("Owner waitlist capabilities: inactive settings unavailable, existing queue and receipt work, saved settings return after reactivation.");
}
