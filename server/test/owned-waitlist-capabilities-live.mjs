import assert from "node:assert/strict";

export async function verifyOwnedWaitlistCapabilities({ localApi, place, owner, guest, setActive }) {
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
  const pending = await send(listing + "/waitlist", { member: guest, method: "POST",
    data: { name: "Client de recette", party_size: 2 }, status: 201 });
  assert.equal(pending.status, "pending");

  await setActive(false);
  try {
    assert.deepEqual(await send(settings, { member: owner, status: 404 }), { error: "Introuvable" });
    await capabilities(false);
    await send(settings, { member: owner, method: "PUT", data: { reservations: false, waitlist: false }, status: 404 });
    assert.deepEqual(await send(settings), { reservations: false, waitlist: false });
    const { requests } = await send(queue, { member: owner });
    assert.deepEqual(requests.map(({ id, status }) => ({ id, status })), [pending]);
    const receipt = queue + "/" + pending.id;
    const declined = { id: pending.id, status: "declined" };
    assert.deepEqual(await send(receipt, { member: owner, method: "PATCH",
      data: { from: "pending", to: "declined" } }), declined);
    assert.deepEqual(await send(receipt, { member: owner }), declined);
  } finally {
    await setActive(true);
  }

  await capabilities(true);
  assert.deepEqual(await send(settings, { member: owner }), publicSettings);
  console.log("Owner waitlist capabilities: inactive settings unavailable, existing queue and receipt work, saved settings return after reactivation.");
}
