import assert from "node:assert/strict";

export async function verifyLegacyClaimApproval({ request, moderator, customer, secondOwner, businessId, otherBusiness }) {
  const table = "/rest/v1/";
  const claimFields = "id,business_id,user_id,status,updated_at";
  async function submit(session) {
    return request(table + "business_claims?select=" + claimFields, {
      method: "POST", expected: 201, session, single: true,
      body: { business_id: businessId, user_id: session.user.id, updated_at: "2026-01-02T03:04:05.123456Z" },
    });
  }
  const pending = await submit(customer);
  const rival = await submit(secondOwner);
  const adminClaim = await submit(moderator);
  assert.equal(pending.business_id, businessId);
  assert.equal(pending.user_id, customer.user.id);
  assert.equal(pending.status, "pending");
  assert.match(pending.updated_at, /\.123456(?:Z|[+-]00:00)$/);

  function approvalArgs(claim) {
    return {
      p_claim_id: claim.id,
      p_business_id: claim.business_id,
      p_user_id: claim.user_id,
      p_expected_updated_at: claim.updated_at,
    };
  }
  const args = approvalArgs(pending);
  const approve = (session, body = args, expected = 200) => request(table + "rpc/qmaps_approve_legacy_business_claim", {
    method: "POST", session, body, expected,
  });
  const readClaim = (claim, session) => request(table + "business_claims?id=eq." + claim.id + "&select=" + claimFields,
    { session, single: true });
  const readListing = () => request(table + "businesses?id=eq." + businessId + "&select=id,owner_user_id,is_claimed",
    { single: true });
  const readMerchantRoles = session => request(table + "user_roles?user_id=eq." + session.user.id + "&role=eq.merchant&select=user_id,role",
    { session });

  assert.equal((await approve(undefined, args, 401)).code, "42501");
  assert.equal((await approve(customer, args, 403)).code, "42501");
  assert.equal((await approve(moderator, approvalArgs(adminClaim), 403)).code, "42501");
  assert.deepEqual(await readClaim(adminClaim, moderator), adminClaim);
  assert.equal((await approve(moderator, { ...args, p_expected_updated_at: null }, 400)).code, "22023");
  assert.equal((await approve(moderator, { ...args, p_business_id: otherBusiness }, 409)).code, "PT409");
  assert.equal((await approve(moderator, { ...args, p_user_id: rival.user_id }, 409)).code, "PT409");
  const stale = pending.updated_at.replace(".123456", ".123455");
  assert.equal((await approve(moderator, { ...args, p_expected_updated_at: stale }, 409)).code, "PT409");
  assert.deepEqual(await readClaim(pending, customer), pending);
  assert.deepEqual(await readListing(), { id: businessId, owner_user_id: null, is_claimed: false });
  assert.deepEqual(await readMerchantRoles(customer), []);

  const [approved, replay] = await Promise.all([approve(moderator), approve(moderator)]);
  assert.deepEqual(replay, approved);
  const decided = await readClaim(pending, customer);
  assert.notEqual(decided.updated_at, pending.updated_at);
  assert.deepEqual(approved, {
    claim_id: pending.id, business_id: businessId, user_id: customer.user.id,
    status: "approved", owner_user_id: customer.user.id, is_claimed: true, merchant: true,
    updated_at: decided.updated_at,
  });
  assert.deepEqual(decided, { ...pending, status: "approved", updated_at: approved.updated_at });
  assert.deepEqual(await readListing(), { id: businessId, owner_user_id: customer.user.id, is_claimed: true });
  assert.deepEqual(await readMerchantRoles(customer), [{ user_id: customer.user.id, role: "merchant" }]);

  assert.equal((await approve(moderator, approvalArgs(decided), 409)).code, "PT409");
  assert.equal((await approve(moderator, approvalArgs(rival), 409)).code, "PT409");
  assert.deepEqual(await readClaim(rival, secondOwner), rival);
  assert.deepEqual(await readMerchantRoles(secondOwner), []);
  console.log("Passed Classic legacy claim approval, scoped conflicts, concurrent replay and committed role over HTTP");
}
