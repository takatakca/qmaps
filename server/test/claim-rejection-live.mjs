import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withOwnerUniquenessConflict } from "./owner-uniqueness-fixture.mjs";

export async function verifyClaimRejectionCode({ localApi, applicant, unrelated, admin, otherAdmin, fixtureSql, baseline = false }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use a disposable loopback API");
  const place = randomUUID(), legacyPlace = randomUUID(), rivalPlace = randomUUID();
  const privateNote = "Secret de recette réservé au personnel.";
  const code = "relationship_evidence_missing", otherCode = "contact_unverified";
  const scoped = (path, member) => `${path}?${new URLSearchParams({ account: member.user_id })}`;
  const latest = id => `places/${id}/claim`;
  const exact = (id, requestId, member) => scoped(latest(id) + "/receipt", member) +
    "&" + new URLSearchParams({ requestId });
  const queuePath = "console/claims";
  const adminReceipt = id => `${queuePath}/${id}`;
  const sql = (statement, variables = {}) => fixtureSql({
    place, legacy: legacyPlace, rival: rivalPlace, private_note: privateNote, ...variables,
  }, statement);
  async function send(path, { member, method = "GET", data, status = 200, privateCache = false,
    browser = true, rolledBack = false, conflictCode, browserOrigin = "https://qmaps.ca" } = {}) {
    const response = await fetch(new URL(`/v1/${browser ? "browser/" : ""}${path}`, origin), {
      method, redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: {
        ...(browser && { Origin: browserOrigin }),
        ...(member && (browser ? { Cookie: `__Host-qmaps_session=${member.token}` } : { Authorization: `Bearer ${member.token}` })),
        ...(data !== undefined && { "Content-Type": "application/json" }),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    assert.equal(response.status, status, `${method} ${path}`);
    if (privateCache) {
      assert.deepEqual(response.headers.get("cache-control")?.split(",").map(v => v.trim()).sort(), ["no-store", "private"]);
    }
    const result = await response.json();
    if (status === 503 && method === "POST" && path.startsWith("console/claims/")) {
      assert.deepEqual(result, {
        error: "Décision indisponible. Vérifiez à nouveau la demande avant de confirmer.",
        code: rolledBack ? "claim_decision_rolled_back" : "claim_decision_not_attempted",
      });
    } else if (status === 503 && method === "POST" && path.includes("/claim/withdrawals/")) {
      assert.deepEqual(result, {
        code: rolledBack ? "claim_withdrawal_rolled_back" : "claim_withdrawal_not_attempted",
        error: "Retrait indisponible. Vérifiez la demande avant de confirmer à nouveau.",
      });
    } else if (status === 503 && method === "POST" && path.split("?")[0].endsWith("/claim")) {
      assert.deepEqual(result, {
        code: rolledBack ? "claim_submission_rolled_back" : "claim_submission_not_attempted",
        error: "Dépôt indisponible. Vérifiez votre demande avant de réessayer.",
      });
    } else if (conflictCode) {
      assert.equal(status, 409);
      assert.deepEqual(Object.keys(result).sort(), ["code", "error"]);
      assert.equal(result.code, conflictCode);
      assert.ok(result.error.trim());
    } else if (status >= 400) assert.deepEqual(Object.keys(result), ["error"]);
    assert.ok(!JSON.stringify(result).includes(privateNote), "Internal notes never appear on these routes");
    return result;
  }
  const contact = { contactName: "Équipe de recette", email: "recette@example.invalid", message: "Pièces de vérification de recette." };
  const submit = (id, member, details = contact) => {
    const requestId = randomUUID();
    return send(scoped(latest(id), member), { member, method: "POST", data: { ...details, requestId } });
  };
  const replay = (id, requestId, options = {}) => send(scoped(latest(id), applicant), {
    member: applicant, method: "POST", data: { ...contact, requestId }, privateCache: true, ...options,
  });
  const readState = (id, member = applicant, options = {}) =>
    send(scoped(latest(id), member), { member, privateCache: true, ...options });
  const readExact = (id, requestId, member = applicant, options = {}) =>
    send(exact(id, requestId, member), { member, privateCache: true, ...options });
  const readDecision = (id, member = admin, options = {}) =>
    send(scoped(adminReceipt(id), member), { member, privateCache: true, ...options });
  const versions = new Map();
  const decide = (id, direction, data, member = admin, options = {}) =>
    send(scoped(adminReceipt(id) + "/" + direction, member),
      { member, method: "POST", data: { ...data, confirmed: baseline ? true : { reviewVersion: versions.get(id) } },
        privateCache: true, ...options });
  const codeBody = { rejectionCode: code };
  const decisionConflict = { status: 409, conflictCode: "claim_decision_conflict" };
  const findClaim = async (id, email = contact.email) => {
    const rows = await send(scoped(queuePath, admin), { member: admin });
    const row = rows.find(row => row.placeId === id && row.email === email);
    assert.ok(row, "Expected exact pending fixture");
    if (!baseline) assert.match(row.reviewVersion, /^[0-9a-f]{64}$/);
    versions.set(row.id, row.reviewVersion);
    return row.id;
  };
  sql(`INSERT INTO public.businesses(id,name,city,address)
       VALUES (:'place','Demande avec motif','Québec','Adresse de recette'),
         (:'legacy','Demande sans motif','Québec','Adresse de recette'),
         (:'rival','Demandes concurrentes','Québec','Adresse de recette');`);
  const initial = await submit(place, applicant);
  const exactId = await findClaim(place);
  sql("UPDATE public.business_claim_requests SET admin_note=:'private_note' WHERE id=:'claim';", { claim: exactId });
  const rejected = { status: "rejected", rejectionCode: code };
  if (baseline) {
    await decide(exactId, "reject-with-reason", codeBody, admin, { browser: false, status: 404, privateCache: false });
    assert.deepEqual(await send(scoped(latest(place), applicant), { member: applicant }), { status: "pending" });
    assert.equal(sql(`SELECT status || ',' || (reviewed_by IS NULL)::text || ',' || (reviewed_at IS NULL)::text
      FROM public.business_claim_requests WHERE id=:'claim';`, { claim: exactId }).trim(), "pending,true,true");
    console.log("Baseline refuses the coded route and leaves the claim and reviewer state unchanged.");
    return;
  }
  // An unavailable writer is not a revoked admin session. Nothing may fall
  // back to an unversioned decision, even if the legacy routine is present.
  const writer = "public.qmaps_decide_reviewed_place_claim(uuid,text,text,text)";
  const pendingSnapshot = () => sql(`SELECT row_to_json(r) FROM public.business_claim_requests r WHERE id=:'id';
    SELECT row_to_json(b) FROM public.businesses b WHERE id=:'place';`, { id: exactId });
  const untouched = pendingSnapshot();
  for (const [disable, restore] of [
    [`REVOKE EXECUTE ON FUNCTION ${writer} FROM authenticated`, `GRANT EXECUTE ON FUNCTION ${writer} TO authenticated`],
    [`ALTER FUNCTION ${writer} RENAME TO paused_decision`,
      "ALTER FUNCTION public.paused_decision(uuid,text,text,text) RENAME TO qmaps_decide_reviewed_place_claim"],
    ["ALTER FUNCTION public.qmaps_reviewable_place_claims(uuid) RENAME TO paused_review",
      "ALTER FUNCTION public.paused_review(uuid) RENAME TO qmaps_reviewable_place_claims"],
  ]) {
    sql(disable);
    try {
      for (const browser of [false, true]) {
        await decide(exactId, "approve", {}, applicant, { browser, status: 403 });
        await decide(exactId, "approve", {}, admin, { browser, member: otherAdmin, status: 409 });
        await decide(exactId, "approve", {}, admin, { browser, member: undefined, status: 401 });
        await decide(exactId, "approve", {}, admin, { browser, data: { confirmed: true }, status: 400 });
        await decide(exactId, "reject-with-reason", { rejectionCode: "invalid" }, admin, { browser, status: 400 });
        for (const action of ["approve", "reject", "reject-with-reason"]) {
          await decide(exactId, action, action === "reject-with-reason" ? codeBody : {}, admin, { browser, status: 503 });
          assert.equal((await readDecision(exactId, admin, { browser })).status, "pending");
          assert.ok(pendingSnapshot() === untouched, "Decision outage must leave the request and listing unchanged");
        }
      }
    } finally {
      sql(restore);
    }
    assert.equal(await findClaim(place), exactId);
  }
  console.log("Claim decisions: 18 interruptions before execution, admin session preserved, no implicit write.");
  // A restored constraint can reject a valid decision even with the full writer installed.
  sql("ALTER TABLE public.business_claim_requests ADD CONSTRAINT qa_pending CHECK (status='pending') NOT VALID;");
  try {
    for (const browser of [true, false]) {
      await decide(exactId, "reject-with-reason", { rejectionCode: "invalid" }, admin, { browser, status: 400 });
      for (const action of ["approve", "reject", "reject-with-reason"]) {
        await decide(exactId, action, action === "reject-with-reason" ? codeBody : {}, admin,
          { browser, status: 503, rolledBack: true });
        assert.equal((await readDecision(exactId, admin, { browser })).status, "pending");
        assert.ok(pendingSnapshot() === untouched, "No decision or attribution survives the rollback");
      }
    }
  } finally {
    sql("ALTER TABLE public.business_claim_requests DROP CONSTRAINT qa_pending;");
  }
  await decide(exactId, "reject", codeBody, admin, { status: 400 });
  assert.deepEqual(await readState(place), { status: "pending" });
  assert.deepEqual(await decide(exactId, "reject-with-reason", codeBody, admin, { browser: false }), rejected);
  const decision = { id: exactId, ...rejected, decidedByViewer: true, attributionConfirmed: false };
  assert.deepEqual(await readDecision(exactId), decision);
  assert.deepEqual(await readDecision(exactId, otherAdmin, { browser: false }), { ...decision, decidedByViewer: false });
  assert.equal((await send(scoped("console", admin), { member: admin })).claim_rejection_reason_available, true);
  assert.deepEqual(await readState(place), rejected);
  assert.deepEqual(await readState(place, applicant, { browser: false }), rejected);
  assert.deepEqual(await readExact(place, initial.requestId), { ...rejected, requestId: initial.requestId });
  assert.deepEqual(await readExact(place, initial.requestId, applicant, { browser: false }),
    { ...rejected, requestId: initial.requestId });
  assert.deepEqual(await replay(place, initial.requestId), { ...rejected, requestId: initial.requestId });
  assert.deepEqual(await replay(place, initial.requestId, { browser: false }), { ...rejected, requestId: initial.requestId });
  assert.deepEqual(await send(latest(place), { member: applicant, method: "POST",
    data: { ...contact, requestId: initial.requestId } }), { status: "rejected", requestId: initial.requestId });
  await replay(place, initial.requestId, { status: 409, conflictCode: "claim_submission_conflict",
    data: { ...contact, requestId: initial.requestId, email: "different@example.invalid" } });
  await replay(place, initial.requestId, { member: unrelated, status: 409 });
  assert.deepEqual(await send(latest(place), { member: applicant, privateCache: true }), { status: "rejected" });
  assert.deepEqual(await readState(place, unrelated), { status: "none" });
  await send(scoped(latest(place), applicant), { member: unrelated, status: 409, privateCache: true });
  await readExact(place, initial.requestId, unrelated, { status: 404 });
  await readExact(legacyPlace, initial.requestId, applicant, { status: 404 });
  await send(exact(place, initial.requestId, applicant), { status: 401, privateCache: true });
  await readDecision(exactId, applicant, { status: 403 });

  const dossier = () => JSON.parse(sql(`SELECT jsonb_build_object('reviewer',reviewed_by,'reviewed',reviewed_at,
    'code',applicant_rejection_code,'private',admin_note)
    FROM public.business_claim_requests WHERE id=:'claim';`, { claim: exactId }).trim());
  const saved = dossier();
  assert.deepEqual(saved, { reviewer: admin.user_id, reviewed: saved.reviewed, code, private: privateNote });
  assert.ok(Number.isFinite(Date.parse(saved.reviewed)));
  assert.deepEqual(await decide(exactId, "reject-with-reason", codeBody), rejected, "The same actor and exact stored code can be acknowledged");
  await decide(exactId, "reject-with-reason", { ...codeBody, rejectionCode: otherCode }, admin, decisionConflict);
  await decide(exactId, "reject-with-reason", codeBody, otherAdmin, decisionConflict);
  await decide(exactId, "approve", {}, admin, decisionConflict);
  assert.deepEqual(dossier(), saved, "No replay alters the persisted reason, actor, time or private note");

  // A lost response can hide a decision already made. A service interruption
  // must not look like a definitive denial or turn a replay into a new claim.
  const originalReceipt = { ...rejected, requestId: initial.requestId };
  const claimPath = scoped(latest(place), applicant);
  const retry = { method: "POST", data: { ...contact, requestId: initial.requestId } };
  for (const [routine, signature, path, request] of [
    ["qmaps_place_claim_state", "uuid", claimPath, {}],
    ["qmaps_read_place_claim_submission", "uuid,uuid", exact(place, initial.requestId, applicant), {}],
    ["qmaps_submit_place_claim_with_receipt", "uuid,text,text,text,uuid", claimPath, retry],
    ["qmaps_submit_place_claim", "uuid,text,text,text", claimPath, { method: "POST", data: contact }],
  ]) {
    const original = `public.${routine}(${signature})`;
    for (const [disable, restore] of [
      [`REVOKE EXECUTE ON FUNCTION ${original} FROM authenticated`, `GRANT EXECUTE ON FUNCTION ${original} TO authenticated`],
      [`ALTER FUNCTION ${original} RENAME TO paused_claim`, `ALTER FUNCTION public.paused_claim(${signature}) RENAME TO ${routine}`],
    ]) {
      sql(disable);
      try {
        for (const browser of [false, true]) {
          const options = { ...request, browser, privateCache: true };
          await send(path, { ...options, status: 401 });
          await send(path, { ...options, member: unrelated, status: 409 });
          await send(path + "&account=" + applicant.user_id, { ...options, member: applicant, status: 400 });
          await send(path, { ...options, member: applicant, status: 503 });
          if (request === retry) {
            // A refusal covers just this POST, including on a replay. The
            // earlier receipt must remain readable and a new ID stay absent.
            const fresh = randomUUID();
            await replay(place, fresh, { browser, status: 503 });
            await readExact(place, fresh, applicant, { browser, status: 404 });
            await replay(place, fresh, { browser, status: 400, data: { ...contact, requestId: fresh, message: "" } });
          }
          if (path === claimPath) {
            await send(latest(place), { ...options, member: applicant, status: 503 });
            assert.deepEqual(await readExact(place, initial.requestId, applicant, { browser }), originalReceipt);
          }
          if (path !== claimPath || request.method)
            assert.deepEqual(await readState(place, applicant, { browser }), rejected);
          if (request !== retry)
            assert.deepEqual(await replay(place, initial.requestId, { browser }), originalReceipt);
        }
      } finally {
        sql(restore);
      }
      assert.deepEqual(await replay(place, initial.requestId), originalReceipt);
      assert.deepEqual(dossier(), saved);
      assert.equal(sql("SELECT count(*) FROM public.business_claim_requests WHERE business_id=:'place';").trim(), "1");
    }
  }
  console.log("Claim applicant: four independent interruptions recovered without duplicating the original request.");
  console.log("Claim submission: first sends and replays stopped before dispatch, only the original receipt exists.");

  // The refusal only covers this insert. Replaying a prior request must still return its decision.
  sql("ALTER TABLE public.business_claim_requests ADD CONSTRAINT qa_no_new CHECK (status<>'pending') NOT VALID;");
  try {
    for (const browser of [true, false]) {
      const fresh = randomUUID();
      await replay(place, fresh, { browser, data: { ...contact, requestId: fresh, message: "" }, status: 400 });
      await replay(place, fresh, { browser, status: 503, rolledBack: true });
      await replay(place, fresh, { browser, data: contact, status: 503, rolledBack: true });
      await readExact(place, fresh, applicant, { browser, status: 404 });
      assert.deepEqual(await replay(place, initial.requestId, { browser }), originalReceipt);
      assert.deepEqual(dossier(), saved);
      assert.equal(sql("SELECT count(*) FROM public.business_claim_requests WHERE business_id=:'place';").trim(), "1");
    }
  } finally {
    sql("ALTER TABLE public.business_claim_requests DROP CONSTRAINT qa_no_new;");
  }

  const followup = await submit(place, applicant);
  const followupId = await findClaim(place);
  // A pending resubmission must stay separate from the first decision.
  // Lose each reader independently without losing the administrator's role.
  const queue = await send(scoped(queuePath, admin), { member: admin, privateCache: true });
  const receiptPath = adminReceipt(exactId);
  for (const [reader, path, expected, unaffected, preserved] of [
    ["qmaps_reviewable_place_claims", queuePath, queue, receiptPath, decision],
    ["qmaps_read_place_claim_decision", receiptPath, decision, queuePath, queue],
  ]) {
    sql(`REVOKE EXECUTE ON FUNCTION public.${reader}(uuid) FROM authenticated;`);
    try {
      for (const browser of [false, true]) {
        const options = { browser, privateCache: true };
        await send(path, { ...options, status: 401 });
        await send(scoped(path, applicant), { ...options, member: applicant, status: 403 });
        await send(scoped(path, admin), { ...options, member: otherAdmin, status: 409 });
        await send(scoped(path, admin) + "&account=" + admin.user_id, { ...options, member: admin, status: 400 });
        await send(scoped(path, admin), { ...options, member: admin, status: 503 });
        await send(path, { ...options, member: admin, status: 503 });
        assert.deepEqual(await send(scoped(unaffected, admin), { ...options, member: admin }), preserved);
      }
    } finally {
      sql(`GRANT EXECUTE ON FUNCTION public.${reader}(uuid) TO authenticated;`);
    }
    assert.deepEqual(await send(scoped(path, admin), { member: admin, privateCache: true }), expected);
    assert.deepEqual(dossier(), saved);
  }
  console.log("Claim console: independent queue and receipt interruptions recovered with the same admin session.");
  // SQL routines can be installed before their backing data is restored.
  // Keep the first refusal distinct from the newer pending application.
  const withdrawal = scoped(latest(place) + "/withdrawals/" + followupId, applicant);
  const linked = withdrawal + "&requestId=" + followup.requestId;
  const stateBefore = () => sql(`SELECT row_to_json(r) FROM public.business_claim_requests r
    WHERE business_id=:'place' ORDER BY id;
    SELECT row_to_json(b) FROM public.businesses b WHERE id=:'place';`);
  const beforeOutage = stateBefore();
  for (const field of [null, "resolution_reason", "submission_id", "applicant_rejection_code"]) {
    const table = "ALTER TABLE public.business_claim_requests";
    sql(field ? `${table} RENAME COLUMN ${field} TO paused_field` : `${table} RENAME TO paused_claims`);
    try {
      const hasTable = field !== null;
      const hasResolution = hasTable && field !== "resolution_reason";
      const canReadSubmission = hasResolution && field !== "submission_id";
      const hasReason = hasTable && field !== "applicant_rejection_code";
      for (const browser of [false, true]) {
        const client = { member: applicant, browser, privateCache: true };
        const staff = { member: admin, browser, privateCache: true };
        const stopped = { browser, status: 503 };
        await send("health", stopped);
        const capabilities = await send(scoped("console", admin), { browser, member: admin });
        assert.equal(capabilities.claim_rejection_reason_available, false);
        assert.equal(capabilities.claim_decision_history_available, hasResolution);
        assert.equal((await send("me", { member: applicant, browser })).claim_history_available, hasResolution);
        await send(scoped(queuePath, applicant), { ...client, status: 403 });
        await readExact(place, initial.requestId, applicant, { browser, member: unrelated, status: 409 });
        await send(scoped("console/claim-decisions", admin), { ...staff, status: hasResolution ? 200 : 503 });
        await send(scoped("me/claims", applicant), { ...client, status: hasResolution ? 200 : 503 });
        // The pending queue projects no resolution. Keep it readable, but never
        // decide a pending claim if the final status cannot be recorded or read.
        if (hasTable) assert.deepEqual(await send(scoped(queuePath, admin), staff), queue);
        else await send(scoped(queuePath, admin), { ...staff, status: 503 });
        await decide(followupId, "reject-with-reason", codeBody, admin, stopped);
        if (!hasResolution) {
          await readDecision(exactId, admin, stopped);
          await readState(place, applicant, stopped);
          await send(withdrawal, { ...client, status: 503 });
          await send(scoped(latest(place), applicant), { ...client, method: "POST", data: contact, status: 503 });
          for (const action of ["approve", "reject"]) await decide(followupId, action, {}, admin, stopped);
        } else {
          assert.deepEqual(await readState(place, applicant, { browser }),
            canReadSubmission ? { status: "pending", claimId: followupId } : { status: "pending" });
          assert.deepEqual(await readDecision(exactId, admin, { browser }), hasReason
            ? decision : { id: exactId, status: "rejected", decidedByViewer: true, attributionConfirmed: false });
          assert.equal((await send(withdrawal, client)).status, "pending");
        }
        if (!canReadSubmission) {
          await readExact(place, initial.requestId, applicant, stopped);
          await replay(place, initial.requestId, stopped);
          await send(linked, { ...client, status: 503 });
          await send(withdrawal, { ...client, method: "POST", data: { confirmed: true }, status: 503 });
        } else {
          const base = { status: "rejected", requestId: initial.requestId };
          assert.deepEqual(await readExact(place, initial.requestId, applicant, { browser }), base);
          assert.deepEqual(await replay(place, initial.requestId, { browser }), base);
          assert.equal((await send(linked, client)).status, "pending");
        }
      }
    } finally {
      sql(field ? `${table} RENAME COLUMN paused_field TO ${field}` :
        "ALTER TABLE public.paused_claims RENAME TO business_claim_requests");
    }
    assert.ok(stateBefore() === beforeOutage, "Both claims and the unassigned listing must be unchanged");
    assert.deepEqual(await readExact(place, initial.requestId), originalReceipt);
    assert.deepEqual(await readDecision(exactId), decision);
    assert.equal((await send(linked, { member: applicant })).status, "pending");
    for (const browser of [false, true]) await send("health", { browser });
  }
  // Restore the same pending application and earlier refusal each time.
  // A missing optional context must not take down the exact receipt.
  const table = "ALTER TABLE public.business_claim_requests";
  for (const field of ["id", "business_id", "user_id", "status", "created_at", "contact_name",
    "business_email", "message", "reviewed_by", "reviewed_at", "admin_note", "updated_at", "trigger"]) {
    const subject = ["business_id", "user_id", "status"].includes(field);
    const request = subject || field === "id";
    const timeline = request || field === "created_at";
    const queueOffline = timeline || ["contact_name", "business_email", "message"].includes(field);
    const review = request || field === "reviewed_by" || field === "reviewed_at";
    const writeOffline = field === "updated_at" || field === "trigger";
    const intakeOffline = writeOffline || queueOffline;
    const decisionOffline = intakeOffline || review;
    const withdrawalOffline = writeOffline || timeline || review || field === "admin_note";
    const sqlChange = field === "trigger" ? ["DISABLE TRIGGER trg_bcr_validate", "ENABLE TRIGGER trg_bcr_validate"] :
      [`RENAME COLUMN ${field} TO paused_field`, `RENAME COLUMN paused_field TO ${field}`];
    sql(table + " " + sqlChange[0]);
    try {
      for (const browser of [false, true]) {
        const client = { member: applicant, browser, privateCache: true };
        const staff = { member: admin, browser, privateCache: true };
        const stopped = { browser, status: 503 };
        await send("health", stopped);
        const capabilities = await send(scoped("console", admin), { browser, member: admin });
        const historyOffline = review && field !== "user_id";
        assert.equal(capabilities.claim_decision_history_available, !historyOffline);
        assert.equal(capabilities.claim_rejection_reason_available, !decisionOffline);
        assert.equal((await send("me", { member: applicant, browser })).claim_history_available, !timeline);
        await send(scoped("console/claim-decisions", admin), { ...staff, status: historyOffline ? 503 : 200 });
        await send(scoped("me/claims", applicant), { ...client, status: timeline ? 503 : 200 });
        await send(scoped(queuePath, applicant), { ...client, status: 403 });
        if (queueOffline) await send(scoped(queuePath, admin), { ...staff, status: 503 });
        else assert.deepEqual(await send(scoped(queuePath, admin), staff), queue);
        if (review) await readDecision(exactId, admin, stopped);
        else assert.deepEqual(await readDecision(exactId, admin, { browser }), decision);
        if (timeline) await readState(place, applicant, stopped);
        else assert.deepEqual(await readState(place, applicant, { browser }),
          withdrawalOffline ? { status: "pending" } : { status: "pending", claimId: followupId });
        if (subject) await readExact(place, initial.requestId, applicant, stopped);
        else assert.deepEqual(await readExact(place, initial.requestId, applicant, { browser }),
          timeline ? { status: "rejected", requestId: initial.requestId } : originalReceipt);
        for (const path of [withdrawal, linked])
          await send(path, { ...client, status: request ? 503 : 200 });
        if (intakeOffline) {
          await send(scoped(latest(place), applicant), { ...client, method: "POST", data: contact, status: 503 });
          await replay(place, initial.requestId, stopped);
        }
        if (withdrawalOffline)
          await send(withdrawal, { ...client, method: "POST", data: { confirmed: true }, status: 503 });
        if (decisionOffline || field === "admin_note") await decide(followupId, "approve", {}, admin, stopped);
        if (decisionOffline) {
          await decide(followupId, "reject", {}, admin, stopped);
          await decide(followupId, "reject-with-reason", codeBody, admin, stopped);
        }
      }
    } finally {
      sql(table + " " + sqlChange[1]);
    }
    assert.ok(stateBefore() === beforeOutage, `No change during restoration of ${field}`);
    assert.deepEqual(await readExact(place, initial.requestId), originalReceipt);
    assert.deepEqual(await readDecision(exactId), decision);
    assert.equal((await readState(place)).claimId, followupId);
    await send("health");
  }
  console.log("Claim storage recovery: both histories, exact receipts and pending claim restored without a second decision.");
  // Only the exact, account-bound pending read can authorize a withdrawal.
  assert.deepEqual(await readState(place), { status: "pending", claimId: followupId });
  assert.deepEqual(await send(latest(place), { member: applicant, privateCache: true }), { status: "pending" });
  assert.deepEqual(await readExact(place, initial.requestId), { ...rejected, requestId: initial.requestId });
  await decide(followupId, "reject-with-reason", codeBody, applicant, { status: 403 });
  await decide(followupId, "reject-with-reason", {}, admin, { status: 400 });
  await decide(followupId, "reject-with-reason", { ...codeBody, rejectionCode: "private free text" }, admin, { status: 400 });
  await decide(followupId, "reject-with-reason", { ...codeBody, rejectionCode: null }, admin, { status: 400 });
  await decide(followupId, "reject-with-reason", codeBody, admin, { browserOrigin: "https://example.invalid", status: 403 });
  await send(adminReceipt(followupId) + "/reject-with-reason",
    { member: admin, method: "POST", data: { ...codeBody, confirmed: { reviewVersion: versions.get(followupId) } }, status: 400, privateCache: true });
  const candidates = [{ member: admin, code: otherCode }, { member: otherAdmin, code: "business_mismatch" }];
  const decisions = await Promise.allSettled(candidates.map(({ member, code: rejectionCode }, i) =>
    decide(followupId, "reject-with-reason", { rejectionCode }, member, { browser: i === 0 })));
  assert.equal(decisions.filter(result => result.status === "fulfilled").length, 1);
  const winner = decisions.findIndex(result => result.status === "fulfilled");
  assert.equal(decisions[1 - winner].reason.actual, 409);
  assert.deepEqual(await readExact(place, followup.requestId), {
    status: "rejected", rejectionCode: candidates[winner].code, requestId: followup.requestId,
  });
  assert.deepEqual(await readExact(place, initial.requestId), { ...rejected, requestId: initial.requestId });

  assert.deepEqual(await replay(place, initial.requestId), { ...rejected, requestId: initial.requestId },
    "A replay must not project the code of the newer rejection");
  assert.deepEqual(await replay(place, followup.requestId), {
    status: "rejected", rejectionCode: candidates[winner].code, requestId: followup.requestId,
  });

  const legacy = await submit(legacyPlace, unrelated);
  const legacyId = await findClaim(legacyPlace);
  assert.deepEqual(await decide(legacyId, "reject", {}), { status: "rejected" });
  await decide(legacyId, "reject-with-reason", codeBody, admin, decisionConflict);
  const legacyReceipt = { status: "rejected", requestId: legacy.requestId };
  assert.deepEqual(await readExact(legacyPlace, legacy.requestId, unrelated), legacyReceipt);
  assert.deepEqual(await send(scoped(latest(legacyPlace), unrelated), { member: unrelated, method: "POST",
    data: { ...contact, requestId: legacy.requestId } }), legacyReceipt);
  const pending = await submit(legacyPlace, unrelated);
  const pendingId = await findClaim(legacyPlace);
  const current = { status: "rejected", rejectionCode: candidates[winner].code };
  const latestDecision = { id: followupId, ...current, decidedByViewer: true, attributionConfirmed: false };
  const decisionMaker = candidates[winner].member;
  const optional = [
    { applicant: true, routine: "qmaps_applicant_claim_rejection_code", signature: "uuid,uuid" },
    { applicant: false, routine: "qmaps_admin_claim_rejection_code", signature: "uuid" },
  ];
  for (const { applicant: applicantCode, routine, signature } of optional) {
    const original = `public.${routine}(${signature})`;
    const unavailable = `public.${routine}_fixture_unavailable(${signature})`;
    for (const [disable, restore] of [
      [`REVOKE EXECUTE ON FUNCTION ${original} FROM authenticated`, `GRANT EXECUTE ON FUNCTION ${original} TO authenticated`],
      [`ALTER FUNCTION ${original} RENAME TO ${routine}_fixture_unavailable`, `ALTER FUNCTION ${unavailable} RENAME TO ${routine}`],
    ]) {
      sql(disable);
      try {
        assert.equal((await send(scoped("console", admin), { member: admin })).claim_rejection_reason_available, false);
        const base = { status: "rejected" };
        const state = applicantCode ? base : current;
        assert.deepEqual(await readState(place), state);
        assert.deepEqual(await readExact(place, followup.requestId, applicant, { browser: false }),
          { ...state, requestId: followup.requestId });
        assert.deepEqual(await send(latest(place), { member: applicant, privateCache: true }), base);
        assert.deepEqual(await readDecision(followupId, decisionMaker), applicantCode ? latestDecision :
          { id: followupId, ...base, decidedByViewer: true, attributionConfirmed: false });
        assert.deepEqual(await readState(legacyPlace, unrelated), { status: "pending", claimId: pendingId });
        await readExact(place, followup.requestId, unrelated, { status: 404 });
        await readDecision(followupId, unrelated, { status: 403 });
        await decide(pendingId, "reject-with-reason", codeBody, admin, { status: 404 });
        assert.deepEqual(await readExact(legacyPlace, pending.requestId, unrelated),
          { status: "pending", requestId: pending.requestId });
      } finally {
        sql(restore);
      }
      assert.deepEqual(await readExact(place, followup.requestId), { ...current, requestId: followup.requestId });
      assert.deepEqual(await readDecision(followupId, decisionMaker), latestDecision);
    }
  }
  sql("REVOKE EXECUTE ON FUNCTION public.qmaps_admin_claim_rejection_code(uuid) FROM authenticated");
  try {
    assert.deepEqual(await decide(pendingId, "reject", {}), { status: "rejected" });
    assert.deepEqual(await readDecision(pendingId), {
      id: pendingId, status: "rejected", decidedByViewer: true, attributionConfirmed: false,
    });
  } finally {
    sql("GRANT EXECUTE ON FUNCTION public.qmaps_admin_claim_rejection_code(uuid) TO authenticated");
  }
  console.log("QMAPS claim receipts remain readable without optional reason routines; coded rejection stays unavailable until both readers are restored.");

  const rival = await submit(rivalPlace, applicant);
  const winnerContact = { ...contact, email: "another@example.invalid" };
  await submit(rivalPlace, unrelated, winnerContact);
  const rivalId = await findClaim(rivalPlace);
  const winningId = await findClaim(rivalPlace, winnerContact.email);
  // The last update closes competing requests. Even a failure there must undo
  // the earlier listing assignment and the winning request's approval.
  const contenders = () => sql(`SELECT row_to_json(r) FROM public.business_claim_requests r
      WHERE business_id=:'rival' ORDER BY id;
    SELECT row_to_json(b) FROM public.businesses b WHERE id=:'rival';`);
  const beforeApproval = contenders();
  async function verifyApprovalRollback() {
    for (const browser of [true, false]) {
      await decide(winningId, "approve", {}, admin, { browser, status: 503, rolledBack: true });
      assert.ok(contenders() === beforeApproval, "Both requests and the listing must stay unchanged");
      assert.equal((await readDecision(winningId, admin, { browser })).status, "pending");
      assert.equal((await readDecision(rivalId, admin, { browser })).status, "pending");
    }
  }
  await withOwnerUniquenessConflict(fixtureSql, rivalPlace, unrelated.user_id, verifyApprovalRollback);
  for (const [table, rule] of [
    ["businesses", "owner_user_id IS NULL"],
    ["business_claim_requests", "resolution_reason <> 'superseded'"],
  ]) {
    sql(`ALTER TABLE public.${table} ADD CONSTRAINT qa_no_approval CHECK (${rule}) NOT VALID;`);
    try {
      await verifyApprovalRollback();
    } finally {
      sql(`ALTER TABLE public.${table} DROP CONSTRAINT qa_no_approval;`);
    }
  }
  // A stale rejection field must not approve the listing or close its rival.
  for (const browser of [true, false]) {
    await decide(winningId, "approve", codeBody, admin, { browser, status: 400 });
    await decide(winningId, "approve", { rejectionCode: null }, admin, { browser, status: 400 });
  }
  assert.deepEqual(await readState(rivalPlace), { status: "pending", claimId: rivalId });
  assert.deepEqual(await readState(rivalPlace, unrelated), { status: "pending", claimId: winningId });
  assert.equal(sql(`SELECT (owner_user_id IS NULL AND NOT is_claimed)::text
    FROM public.businesses WHERE id=:'rival';`).trim(), "true");
  assert.deepEqual(await decide(winningId, "approve", {}), { status: "approved" });
  await decide(rivalId, "reject-with-reason", codeBody, admin, decisionConflict);
  const superseded = { status: "rejected", reason: "superseded" };
  assert.deepEqual(await readState(rivalPlace), superseded);
  assert.deepEqual(await readExact(rivalPlace, rival.requestId), { ...superseded, requestId: rival.requestId });
  assert.deepEqual(await replay(rivalPlace, rival.requestId), { ...superseded, requestId: rival.requestId });

  const withdrawn = { status: "rejected", reason: "withdrawn" };
  const withdrawnAttempt = await submit(legacyPlace, applicant);
  const withdrawnId = (await readState(legacyPlace)).claimId;
  const withdrawalPath = id => `${latest(legacyPlace)}/withdrawals/${id}`;
  const withdrawalReceipt = { account: applicant.user_id, placeId: legacyPlace, claimId: withdrawnId, status: "withdrawn" };
  const readWithdrawal = (member = applicant, options = {}) =>
    send(scoped(withdrawalPath(withdrawnId), member), { member, privateCache: true, ...options });
  const withdraw = (id, status = 200, options = {}) => send(scoped(withdrawalPath(id), applicant), {
    member: applicant, method: "POST", data: { confirmed: true }, status, privateCache: true, ...options,
  });
  const verifyHistoricalContext = async (placeId, reason, status) => {
    let after;
    do {
      const history = await send(scoped("me/claims", applicant) + (after ? `&after=${after}` : ""), { member: applicant });
      const item = history.items.find(row => row.placeId === placeId);
      if (item) {
        assert.equal(item.status, status);
        assert.equal(item.reason, reason);
        return;
      }
      assert.notEqual(history.nextAfter, after);
      after = history.nextAfter;
    } while (after);
    assert.fail("Expected the claim in the applicant's own history");
  };
  assert.deepEqual(await withdraw(withdrawnId), withdrawalReceipt);
  // The linked reader is required for a complete release. Losing it must
  // not disable the original withdrawal receipt or the separate claim read.
  const linkedRoutine = "public.qmaps_read_place_claim_withdrawal_by_submission(uuid,uuid,uuid)";
  const linkedPath = scoped(withdrawalPath(withdrawnId), applicant) +
    "&" + new URLSearchParams({ requestId: withdrawnAttempt.requestId });
  sql(`REVOKE EXECUTE ON FUNCTION ${linkedRoutine} FROM authenticated`);
  try {
    for (const browser of [true, false]) {
      await send(linkedPath, { member: applicant, browser, status: 404, privateCache: true });
      assert.deepEqual(await readWithdrawal(applicant, { browser }), withdrawalReceipt);
      assert.deepEqual(await readExact(legacyPlace, withdrawnAttempt.requestId, applicant, { browser }),
        { ...withdrawn, requestId: withdrawnAttempt.requestId });
    }
  } finally {
    sql(`GRANT EXECUTE ON FUNCTION ${linkedRoutine} TO authenticated`);
  }
  assert.deepEqual(await send(linkedPath, { member: applicant, privateCache: true }),
    { ...withdrawalReceipt, requestId: withdrawnAttempt.requestId });
  const writeRoutine = "public.qmaps_withdraw_place_claim(uuid,uuid,boolean)";
  let nextAttempt;
  sql(`REVOKE EXECUTE ON FUNCTION ${writeRoutine} FROM authenticated`);
  try {
    assert.deepEqual(await readWithdrawal(), withdrawalReceipt);
    assert.deepEqual(await readWithdrawal(applicant, { browser: false }), withdrawalReceipt);
    await readWithdrawal(unrelated, { status: 404 });
    assert.deepEqual(await readState(legacyPlace), withdrawn);
    assert.deepEqual(await readExact(legacyPlace, withdrawnAttempt.requestId), { ...withdrawn, requestId: withdrawnAttempt.requestId });
    assert.deepEqual(await replay(legacyPlace, withdrawnAttempt.requestId), { ...withdrawn, requestId: withdrawnAttempt.requestId });
    await verifyHistoricalContext(legacyPlace, "withdrawn", "rejected");
    await withdraw(withdrawnId, 503);
    assert.deepEqual(await readWithdrawal(), withdrawalReceipt);
    nextAttempt = await submit(legacyPlace, applicant);
    assert.deepEqual(await readState(legacyPlace), { status: "pending" });
    assert.deepEqual(await readExact(legacyPlace, nextAttempt.requestId), { status: "pending", requestId: nextAttempt.requestId });
  } finally {
    sql(`GRANT EXECUTE ON FUNCTION ${writeRoutine} TO authenticated`);
  }
  const pendingWithdrawal = await readState(legacyPlace);
  assert.equal(pendingWithdrawal.status, "pending");
  assert.notEqual(pendingWithdrawal.claimId, withdrawnId);
  const pendingIdToWithdraw = pendingWithdrawal.claimId;
  const snapshot = () => sql(`SELECT row_to_json(r) FROM public.business_claim_requests r WHERE id=:'id';
    SELECT row_to_json(b) FROM public.businesses b WHERE id=:'legacy';`, { id: pendingIdToWithdraw });
  const beforeWithdrawal = snapshot();
  // Existing receipts can survive restoration of a rule that rejects new withdrawals.
  sql(`ALTER TABLE public.business_claim_requests ADD CONSTRAINT qa_no_withdrawal
    CHECK (resolution_reason <> 'withdrawn') NOT VALID;`);
  try {
    for (const browser of [true, false]) {
      await withdraw(pendingIdToWithdraw, 400, { browser, data: { confirmed: false } });
      await withdraw(pendingIdToWithdraw, 503, { browser, rolledBack: true });
      assert.deepEqual(await send(scoped(withdrawalPath(pendingIdToWithdraw), applicant),
        { member: applicant, browser, privateCache: true }),
        { ...withdrawalReceipt, claimId: pendingIdToWithdraw, status: "pending" });
      assert.ok(snapshot() === beforeWithdrawal, "A rolled-back withdrawal must preserve the claim and listing");
    }
  } finally {
    sql("ALTER TABLE public.business_claim_requests DROP CONSTRAINT qa_no_withdrawal;");
  }
  const reader = "public.qmaps_read_place_claim_withdrawal(uuid,uuid)";
  for (const routine of [writeRoutine, "public.qmaps_applicant_claim_withdrawal_context(uuid,uuid)", reader]) {
    const originalName = routine.slice("public.".length, routine.indexOf("("));
    const args = routine.slice(routine.indexOf("("));
    for (const [disable, restore] of [
      [`REVOKE EXECUTE ON FUNCTION ${routine} FROM authenticated`, `GRANT EXECUTE ON FUNCTION ${routine} TO authenticated`],
      [`ALTER FUNCTION ${routine} RENAME TO paused_withdrawal`,
        `ALTER FUNCTION public.paused_withdrawal${args} RENAME TO ${originalName}`],
    ]) {
      sql(disable);
      try {
        for (const browser of [true, false]) {
          await withdraw(pendingIdToWithdraw, 401, { browser, member: undefined });
          await withdraw(pendingIdToWithdraw, 409, { browser, member: unrelated });
          await withdraw(pendingIdToWithdraw, 400, { browser, data: { confirmed: false } });
          await withdraw(pendingIdToWithdraw, 503, { browser });
          assert.deepEqual(await readState(legacyPlace, applicant, { browser }), { status: "pending" });
          assert.deepEqual(await readExact(legacyPlace, nextAttempt.requestId, applicant, { browser }),
            { status: "pending", requestId: nextAttempt.requestId });
          if (routine === reader) await readWithdrawal(applicant, { browser, status: 404 });
          else assert.deepEqual(await readWithdrawal(applicant, { browser }), withdrawalReceipt);
          assert.ok(snapshot() === beforeWithdrawal, "An unavailable withdrawal cannot change the claim or listing");
        }
      } finally {
        sql(restore);
      }
      assert.deepEqual(await readState(legacyPlace), pendingWithdrawal);
      assert.deepEqual(await send(scoped(withdrawalPath(pendingIdToWithdraw), applicant),
        { member: applicant, privateCache: true }), { ...withdrawalReceipt, claimId: pendingIdToWithdraw, status: "pending" });
    }
  }
  console.log("Claim withdrawal: 12 interruptions before execution, pending receipt preserved, no implicit write.");
  assert.deepEqual(await withdraw(pendingWithdrawal.claimId), { ...withdrawalReceipt, claimId: pendingWithdrawal.claimId });
  console.log("QMAPS claim withdrawal receipts stay readable without write access; incomplete withdrawal actions remain unavailable.");

  // A claim keeps its ID while the directory, evidence or applicant changes.
  // Review each successive snapshot, then try all three actions with that
  // previous version. Never expose the applicant's user ID in the queue.
  const reviewPlace = randomUUID();
  sql("INSERT INTO public.businesses(id,name,city,address) VALUES (:'target','Atelier','Québec','Adresse de recette');",
    { target: reviewPlace });
  await submit(reviewPlace, applicant);
  const reviewId = await findClaim(reviewPlace);
  const changes = [
    "UPDATE public.businesses SET name='Autre atelier' WHERE id=:'target'",
    "UPDATE public.business_claim_requests SET contact_name='Direction' WHERE id=:'claim'",
    "UPDATE public.business_claim_requests SET business_email='atelier@example.invalid' WHERE id=:'claim'",
    "UPDATE public.business_claim_requests SET message='Coordonnées mises à jour.' WHERE id=:'claim'",
    "UPDATE public.business_claim_requests SET created_at=created_at+interval '1 microsecond' WHERE id=:'claim'",
    "UPDATE public.business_claim_requests SET user_id=:'other' WHERE id=:'claim'",
    "UPDATE public.businesses SET is_active=false WHERE id=:'target'",
  ];
  for (const [i, change] of changes.entries()) {
    const previous = versions.get(reviewId);
    sql(change + ";", { target: reviewPlace, claim: reviewId, other: unrelated.user_id });
    for (const action of ["approve", "reject", "reject-with-reason"]) {
      const failure = await decide(reviewId, action, action === "reject-with-reason" ? codeBody : {}, admin,
        { ...decisionConflict, browser: i % 2 === 0 });
      assert.match(failure.error, /dossier a changé/);
    }
    assert.equal(sql(`SELECT (r.status='pending' AND r.reviewed_by IS NULL AND r.reviewed_at IS NULL
      AND r.applicant_rejection_code IS NULL AND b.owner_user_id IS NULL AND NOT b.is_claimed)::text
      FROM public.business_claim_requests r JOIN public.businesses b ON b.id=r.business_id
      WHERE r.id=:'claim';`, { claim: reviewId }).trim(), "true");
    const fresh = (await send(scoped(queuePath, admin), { member: admin })).find(row => row.id === reviewId);
    assert.match(fresh.reviewVersion, /^[0-9a-f]{64}$/);
    assert.notEqual(fresh.reviewVersion, previous);
    assert.ok(!JSON.stringify(fresh).includes(unrelated.user_id));
    versions.set(reviewId, fresh.reviewVersion);
  }
  assert.deepEqual(await decide(reviewId, "reject-with-reason", codeBody), rejected);
  console.log("Claim review: 21 stale decisions refused, new confirmation accepted after re-reading.");

  sql(`DO $grants$
       DECLARE signature text;
       BEGIN
         FOREACH signature IN ARRAY ARRAY[
           'public.qmaps_reviewable_place_claims(uuid)',
           'public.qmaps_decide_reviewed_place_claim(uuid,text,text,text)',
           'public.qmaps_reject_place_claim_with_code(uuid,text)',
           'public.qmaps_applicant_claim_rejection_code(uuid,uuid)',
           'public.qmaps_admin_claim_rejection_code(uuid)'
         ] LOOP
           IF NOT has_function_privilege('authenticated',signature,'EXECUTE')
             OR has_function_privilege('anon',signature,'EXECUTE')
             OR has_function_privilege('qmaps_gateway',signature,'EXECUTE') THEN
             RAISE EXCEPTION 'Incorrect claimant rejection routine grants';
           END IF;
         END LOOP;
         IF has_any_column_privilege('authenticated','public.business_claim_requests','SELECT') THEN
           RAISE EXCEPTION 'Claim rows must not be directly accessible';
         END IF;
       END
       $grants$;`);
  console.log("QMAPS claim rejection codes: same-account latest/exact receipts, audited atomic decisions, legacy and superseded compatibility.");
  return winningId;
}
