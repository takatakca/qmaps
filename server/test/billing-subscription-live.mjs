import assert from "node:assert/strict";

export async function verifyBillingSubscriptionReads({ localApi, owner, otherOwner, nonOwner, first, second, empty, transferred }) {
  const local = new URL(localApi);
  assert.ok(["127.0.0.1", "localhost"].includes(local.hostname), "Use the disposable loopback API");

  for (const browser of [false, true]) {
    async function read(placeId, { member, account = member?.user_id, status = 200 } = {}) {
      const path = `/v1/${browser ? "browser/" : ""}places/${placeId}/billing/subscription`;
      const url = new URL(path, local);
      if (account) url.searchParams.set("account", account);
      const headers = !member ? {} : browser
        ? { Cookie: `__Host-qmaps_session=${member.token}` }
        : { Authorization: `Bearer ${member.token}` };
      const response = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(10_000) });
      assert.equal(response.status, status, `${browser ? "Browser" : "Native"} billing GET (expected ${status})`);
      assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/i);
      assert.match(response.headers.get("cache-control") ?? "", /\bprivate\b/i);
      assert.match(response.headers.get("cache-control") ?? "", /\bno-store\b/i);
      return response.json();
    }

    assert.deepEqual(await read(first.id, { member: owner }), {
      placeId: first.id, billingJourney: "qmaps-account-v1", canOpenStripePortal: true,
      subscription: { plan: "pro", status: "active", cancelAtPeriodEnd: true,
        currentPeriodStart: "2026-11-01T00:00:00.000Z", currentPeriodEnd: "2026-12-01T00:00:00.000Z" },
    });
    assert.deepEqual(await read(second.id, { member: otherOwner }), {
      placeId: second.id, billingJourney: "qmaps-account-v1", canOpenStripePortal: false,
      subscription: { plan: "starter", status: "incomplete", cancelAtPeriodEnd: false,
        currentPeriodStart: null, currentPeriodEnd: null },
    });
    assert.deepEqual(await read(empty.id, { member: owner }), {
      placeId: empty.id, subscription: null, billingJourney: "qmaps-account-v1", canOpenStripePortal: false,
    });
    assert.deepEqual(await read(transferred.id, { member: owner, status: 409 }), { error: "Facturation à vérifier pour cette fiche" });
    assert.deepEqual(await read(transferred.id, { member: otherOwner, status: 404 }), { error: "Introuvable" });
    assert.deepEqual(await read(second.id, { member: owner, status: 404 }), { error: "Introuvable" });
    assert.deepEqual(await read(first.id, { member: otherOwner, status: 404 }), { error: "Introuvable" });
    assert.deepEqual(await read(first.id, { member: nonOwner, status: 404 }), { error: "Introuvable" });
    assert.deepEqual(await read(first.id, { status: 401 }), { error: "Connexion requise" });
    assert.deepEqual(await read(first.id, { member: owner, account: otherOwner.user_id, status: 409 }),
      { error: "Session modifiée" });
  }
  console.log("QMAPS billing subscription: native/browser owner reads, qualified portal option, empty state and separate accounts verified.");
}
