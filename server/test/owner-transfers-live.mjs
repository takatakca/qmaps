import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { withOwnerUniquenessConflict } from "./owner-uniqueness-fixture.mjs";

export async function verifyOwnerTransfers({ localApi, owner, successor, admin, otherAdmin, fixtureSql }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use a disposable loopback API");
  const queuePath = "console/owner-transfers";
  const bound = (path, member) => `${path}?${new URLSearchParams({ account: member.user_id })}`;
  async function send(path, { member, method = "GET", data, status = 200, browser = true, rolledBack = false, conflict = false,
    browserOrigin = "https://qmaps.ca" } = {}) {
    const response = await fetch(new URL(`/v1/${browser ? "browser/" : ""}${path}`, origin), {
      method, redirect: "error", signal: AbortSignal.timeout(12_000),
      headers: {
        ...(browser && { Origin: browserOrigin }),
        ...(member && (browser ? { Cookie: `__Host-qmaps_session=${member.token}` } : { Authorization: `Bearer ${member.token}` })),
        ...(data !== undefined && { "Content-Type": "application/json" }),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    assert.equal(response.status, status, `${method} ${path}`);
    if (path.startsWith(queuePath) || path.startsWith("me/claims")) {
      assert.deepEqual(response.headers.get("cache-control")?.split(",").map(value => value.trim()).sort(), ["no-store", "private"]);
    }
    const value = await response.json();
    if (status === 503 && method === "POST") {
      assert.deepEqual(value, {
        code: rolledBack ? "transfer_decision_rolled_back" : "transfer_decision_not_attempted",
        error: "Décision indisponible. Vérifiez à nouveau le transfert avant de confirmer.",
      });
    } else if (status === 409 && method === "POST" && path.startsWith("console/claims/")) {
      assert.deepEqual(value, { code: "claim_decision_conflict", error: "La demande n’est plus disponible" });
    } else if (status === 409 && method === "POST" && conflict) {
      assert.deepEqual(value, { code: "transfer_decision_conflict", error: "La demande ou le propriétaire a changé." });
    } else if (status >= 400) assert.deepEqual(Object.keys(value), ["error"]);
    return value;
  }
  const place = await send("places", { member: owner, method: "POST", status: 201,
    data: { name: "Commerce du transfert de recette", city: "Québec", address: "Adresse de recette" } });
  const transfer = randomUUID(), rejection = randomUUID(), stale = randomUUID(), legacy = randomUUID(), claim = randomUUID();
  const sql = (statement) => fixtureSql({
    place: place.id, transfer, rejection, stale, legacy, claim,
    owner: owner.user_id, successor: successor.user_id, reviewer: admin.user_id, other: otherAdmin.user_id,
  }, statement);
  sql(`INSERT INTO public.user_roles(user_id,role) VALUES (:'other','admin');
       INSERT INTO public.business_owner_transfer_requests
         (id,business_id,current_owner_user_id,requested_owner_user_id,status,reason)
       VALUES
         (:'transfer',:'place',:'owner',:'successor','pending','Motif vérifié de recette'),
         (:'rejection',:'place',:'owner',:'other','pending',NULL),
         (:'stale',:'place',:'owner',:'successor','pending',NULL),
         (:'legacy',:'place',:'owner',:'successor','approved','Ancienne décision sans reçu indépendant');
       INSERT INTO public.business_claim_requests(id,business_id,user_id,contact_name,business_email,message)
       VALUES (:'claim',:'place',:'successor','Réclamant','qa@example.invalid','Demande antérieure à l’attribution');`);

  const ids = { placeId: place.id, currentOwnerId: owner.user_id, requestedOwnerId: successor.user_id };
  const pathFor = id => `${queuePath}/${id}`;
  const get = (id, member = admin, options = {}) => send(bound(pathFor(id), member), { member, ...options });
  const queue = (member = admin, options = {}) => send(bound(queuePath, member), { member, ...options });
  const pagePath = `${queuePath}/page`;
  const page = (member = admin, options = {}) => send(bound(pagePath, member), { member, ...options });
  const post = (id, operation, data, member = admin, options = {}) =>
    send(bound(`${pathFor(id)}/${operation}`, member), { member, method: "POST", data, conflict: true, ...options });
  const profile = member => send(bound(`places/${place.id}/profile`, member), { member, status: member === owner ? 200 : 404 });
  const pending = id => ({ id, ...ids, status: "pending", decidedByViewer: false, decidedAt: null, note: null, attributionConfirmed: false });
  // No request creation is needed: begin with the exact queue GET against a
  // pre-existing request shape supported by the ordinary installed schema.
  const rows = await queue();
  const selected = rows.find(row => row.id === transfer);
  const reviewVersion = selected?.reviewVersion;
  assert.match(reviewVersion, /^[a-f0-9]{64}$/);
  const valid = { confirmed: true, note: "Pièces vérifiées.", expected: { ...ids, reviewVersion } };
  assert.deepEqual(selected, { id: transfer, ...ids, reviewVersion, placeName: place.name, createdAt: selected?.createdAt,
    reason: "Motif vérifié de recette", approvalAvailable: true });
  assert.ok(Number.isFinite(Date.parse(selected.createdAt)));
  assert.equal(rows.some(row => row.id === legacy), false);
  assert.equal((await queue(otherAdmin)).find(row => row.id === rejection)?.approvalAvailable, false);
  assert.deepEqual(await get(transfer), pending(transfer));
  assert.deepEqual(await get(transfer, otherAdmin, { browser: false }), pending(transfer));
  assert.equal((await send(bound("console", admin), { member: admin })).owner_transfers_available, true);

  // Losing the history reader between pages must not look like a lost session.
  const historyPath = bound("me/claims", successor);
  const beforeInterruption = await send(historyPath, { member: successor });
  const reader = "public.qmaps_own_place_claim_history(uuid)";
  sql(`REVOKE EXECUTE ON FUNCTION ${reader} FROM authenticated;`);
  try {
    for (const browser of [false, true]) {
      const session = { member: successor, browser };
      const me = await send("me", session);
      assert.equal(me.id, successor.user_id);
      assert.equal(me.claim_history_available, false);
      await send(historyPath, { browser, status: 401 });
      await send(bound("me/claims", owner), { ...session, status: 409 });
      await send(historyPath + "&after=invalid", { ...session, status: 400 });
      await send(historyPath + "&after=" + place.id, { ...session, status: 503 });
      await send(historyPath, { ...session, status: 503 });
    }
  } finally {
    sql(`GRANT EXECUTE ON FUNCTION ${reader} TO authenticated;`);
  }
  assert.equal((await send("me", { member: successor })).claim_history_available, true);
  assert.deepEqual(await send(historyPath, { member: successor }), beforeInterruption);

  for (const [path, method] of [[queuePath, "GET"], [pathFor(transfer), "GET"], [`${pathFor(transfer)}/approve`, "POST"]]) {
    const data = method === "POST" ? valid : undefined;
    await send(bound(path, admin), { method, data, status: 401 });
    await send(bound(path, owner), { member: owner, method, data, status: 403 });
    await send(bound(path, admin), { member: otherAdmin, method, data, status: 409 });
    for (const malformed of [path, bound(path, admin) + "&account=" + admin.user_id, path + "?account=invalid"])
      await send(malformed, { member: admin, method, data, status: 400 });
  }
  await post(transfer, "approve", valid, admin, { browserOrigin: "https://example.invalid", status: 403 });
  await get(randomUUID(), admin, { status: 404 });
  await get(legacy, admin, { status: 404 });
  await post(randomUUID(), "approve", valid, admin, { status: 404 });
  for (const data of [
    { ...valid, confirmed: false }, { ...valid, note: "x".repeat(501) }, { ...valid, note: "N\u0000L" },
    { ...valid, note: undefined }, { ...valid, expected: { ...valid.expected, placeId: "unknown" } },
    { ...valid, expected: { ...valid.expected, approved: true } }, { ...valid, expected: undefined },
    ...[undefined, null, false, "x".repeat(64), "A".repeat(64), reviewVersion + "\n"].map(value =>
      ({ ...valid, expected: { ...ids, reviewVersion: value } })),
  ]) await post(transfer, "approve", data, admin, { status: 400 });

  // The successor already has a claim on this listing. Its historical
  // outcome cannot establish or revoke ownership.
  async function checkSuccessorHistory(manages) {
    const history = await send(bound("me/claims", successor), { member: successor });
    const item = history.items.find(row => row.placeId === place.id);
    assert.ok(item);
    assert.equal(item.managementAvailable, manages ? true : undefined);
  }
  await checkSuccessorHistory(false);

  // Transferring must not relax the established no-overwrite claim action.
  const claimRows = await send(bound("console/claims", admin), { member: admin });
  const claimVersion = claimRows.find(row => row.id === claim)?.reviewVersion;
  assert.match(claimVersion, /^[0-9a-f]{64}$/);
  await send(bound(`console/claims/${claim}/approve`, admin),
    { member: admin, method: "POST", data: { confirmed: { reviewVersion: claimVersion } }, status: 409 });
  const initialProfile = await profile(owner);
  assert.equal(initialProfile.id, place.id);
  const expected = { name: initialProfile.name, description: initialProfile.description };
  await profile(successor);
  const stored = () => JSON.parse(sql(`SELECT jsonb_build_object('listing',to_jsonb(b)-'updated_at','transfer',to_jsonb(t))
    FROM public.businesses b JOIN public.business_owner_transfer_requests t ON t.business_id=b.id
    WHERE b.id=:'place' AND t.id=:'transfer';`).trim());

  // A dependency can disappear between review and confirmation. Preserve the
  // exact pending receipt and never downgrade to the previous decision routine.
  const writer = "public.qmaps_decide_reviewed_owner_transfer(uuid,uuid,uuid,uuid,text,text,text)";
  const nested = "public.qmaps_decide_standalone_owner_transfer(uuid,uuid,uuid,uuid,text,text)";
  const version = "public.qmaps_owner_transfer_review_version(uuid,uuid,uuid,uuid,text,text,timestamptz,boolean)";
  const receipt = "public.qmaps_read_owner_transfer_decision(uuid)";
  const initialState = stored();
  for (const [schema, table] of [
    ["public", "business_owner_transfer_requests"],
    ["qmaps_private", "owner_transfer_decisions"],
  ]) {
    sql(`ALTER TABLE ${schema}.${table} RENAME TO qa_transfer_paused;`);
    try {
      const consoleState = await send(bound("console", admin), { member: admin });
      assert.equal(consoleState.owner_transfers_available, false);
      assert.equal(consoleState.owner_transfer_create_available, false);
      for (const browser of [true, false]) {
        await send("health", { browser, status: 503 });
        await queue(admin, { browser, status: 404 });
        await page(admin, { browser, status: 404 });
        await get(transfer, admin, { browser, status: 503 });
        await get(transfer, owner, { browser, status: 403 });
        for (const action of ["approve", "reject"])
          await post(transfer, action, valid, admin, { browser, status: 503 });
        await post(transfer, "approve", valid, owner, { browser, status: 403 });
      }
    } finally {
      sql(`ALTER TABLE ${schema}.qa_transfer_paused RENAME TO ${table};`);
    }
    assert.deepEqual(stored(), initialState);
    assert.deepEqual(await get(transfer), pending(transfer));
    assert.deepEqual((await page()).items, await queue());
    for (const browser of [true, false]) await send("health", { browser });
  }
  console.log("Transfer storage recovery: both queues, pending receipt, health and 8 decisions stopped before dispatch.");
  // A restored table can be present while the decision writer is still
  // incomplete. Only the fields projected by each reader should affect it.
  const requests = "public.business_owner_transfer_requests";
  const decisions = "qmaps_private.owner_transfer_decisions";
  for (const [table, column, listStatus, pendingStatus] of [
    [requests, "business_id", 404, 503],
    [requests, "reason", 404, 200],
    [requests, "reviewed_at", 200, 200],
    [requests, "updated_at", 200, 200],
    [requests, null, 200, 200],
    [decisions, "transfer_id", 404, 503],
    [decisions, "note", 200, 503],
  ]) {
    const trigger = "TRIGGER trg_validate_transfer_request_status";
    sql(`ALTER TABLE ${table} ${column ? `RENAME COLUMN ${column} TO qa_paused` : `DISABLE ${trigger}`};`);
    try {
      const state = await send(bound("console", admin), { member: admin });
      assert.equal(state.owner_transfers_available, false);
      assert.equal(state.owner_transfer_paging_available, false);
      assert.equal(state.owner_transfer_create_available, false);
      for (const browser of [true, false]) {
        await send("health", { browser, status: 503 });
        const rows = await queue(admin, { browser, status: listStatus });
        const batch = await page(admin, { browser, status: listStatus });
        if (listStatus === 200) {
          assert.deepEqual(batch.items, rows);
          assert.deepEqual(rows.find(row => row.id === transfer), selected);
        }
        const result = await get(transfer, admin, { browser, status: pendingStatus });
        if (pendingStatus === 200) assert.deepEqual(result, pending(transfer));
        await get(transfer, owner, { browser, status: 403 });
        for (const action of ["approve", "reject"])
          await post(transfer, action, valid, admin, { browser, status: 503 });
      }
    } finally {
      sql(`ALTER TABLE ${table} ${column ? `RENAME COLUMN qa_paused TO ${column}` : `ENABLE ${trigger}`};`);
    }
    assert.deepEqual(stored(), initialState);
    assert.deepEqual(await get(transfer), pending(transfer));
    await send("health");
  }
  for (const [mode, signature] of [
    ["revoke", writer], ["rename", writer], ["rename", nested], ["rename", version],
    ["revoke", receipt], ["rename", receipt],
  ]) {
    const name = signature.split("(")[0];
    sql(mode === "revoke" ? `REVOKE EXECUTE ON FUNCTION ${signature} FROM authenticated;` :
      `ALTER FUNCTION ${signature} RENAME TO qa_transfer_paused;`);
    try {
      for (const browser of [true, false]) {
        if (signature === receipt) {
          await get(transfer, admin, { browser, status: 503 });
          await get(transfer, owner, { browser, status: 403 });
          assert.equal((await queue(admin, { browser })).find(row => row.id === transfer).reviewVersion, reviewVersion);
        } else {
          for (const action of ["approve", "reject"])
            await post(transfer, action, valid, admin, { browser, status: 503 });
          await post(transfer, "approve", valid, owner, { browser, status: 403 });
          await post(transfer, "approve", { ...valid, confirmed: false }, admin, { browser, status: 400 });
          assert.deepEqual(await get(transfer, admin, { browser }), pending(transfer));
        }
        assert.equal((await send("me", { member: admin, browser })).id, admin.user_id);
        assert.deepEqual(stored(), initialState);
      }
    } finally {
      sql(mode === "revoke" ? `GRANT EXECUTE ON FUNCTION ${signature} TO authenticated;` :
        `ALTER FUNCTION ${signature.replace(name, "public.qa_transfer_paused")} RENAME TO ${name.split(".")[1]};`);
    }
    assert.deepEqual(await get(transfer), pending(transfer));
    assert.equal((await queue()).find(row => row.id === transfer).reviewVersion, reviewVersion);
  }
  console.log("Owner transfer recovery: 16 decisions not attempted, 4 interrupted reads, original session and ownership intact.");

  async function verifyDecisionRollback(actions) {
    for (const browser of [true, false]) {
      for (const action of actions) {
        await post(transfer, action, valid, admin, { browser, status: 503, rolledBack: true });
        assert.deepEqual(await get(transfer, admin, { browser }), pending(transfer));
        assert.equal(sql("SELECT count(*) FROM qmaps_private.owner_transfer_decisions WHERE transfer_id=:'transfer';").trim(), "0");
        assert.deepEqual(stored(), initialState);
      }
    }
  }
  await withOwnerUniquenessConflict(fixtureSql, place.id, successor.user_id, () => verifyDecisionRollback(["approve"]));
  // The final queue update follows both the assignment and the decision receipt.
  // A failed CHECK at any stage must roll back all three writes.
  for (const table of ["public.businesses", "qmaps_private.owner_transfer_decisions", "public.business_owner_transfer_requests"]) {
    sql(`ALTER TABLE ${table} ADD CONSTRAINT qa_stop_decision CHECK (false) NOT VALID;`);
    try {
      await verifyDecisionRollback(table === "public.businesses" ? ["approve"] : ["approve", "reject"]);
    } finally {
      sql(`ALTER TABLE ${table} DROP CONSTRAINT qa_stop_decision;`);
    }
  }

  // No intervening queue refresh: the parties alone cannot identify the
  // material the administrator reviewed. Even a sub-millisecond edit counts.
  for (const [change, undo] of [
    ["UPDATE public.businesses SET name=name||' modifié' WHERE id=:'place'",
      "UPDATE public.businesses SET name='Commerce du transfert de recette' WHERE id=:'place'"],
    ["UPDATE public.business_owner_transfer_requests SET reason=NULL WHERE id=:'transfer'",
      "UPDATE public.business_owner_transfer_requests SET reason='Motif vérifié de recette' WHERE id=:'transfer'"],
    ["UPDATE public.business_owner_transfer_requests SET created_at=created_at+interval '1 microsecond' WHERE id=:'transfer'",
      "UPDATE public.business_owner_transfer_requests SET created_at=created_at-interval '1 microsecond' WHERE id=:'transfer'"],
  ]) {
    sql(change);
    const beforeAttempt = stored();
    const changed = (await queue()).find(row => row.id === transfer);
    assert.notEqual(changed.reviewVersion, reviewVersion);
    for (const operation of ["approve", "reject"]) {
      for (const browser of [true, false])
        await post(transfer, operation, valid, admin, { browser, status: 409 });
      assert.deepEqual(await get(transfer), pending(transfer));
    }
    assert.deepEqual(stored(), beforeAttempt);
    sql(undo);
    assert.equal((await queue()).find(row => row.id === transfer).reviewVersion, reviewVersion);
  }
  const original = stored();

  // Both visibility signals must allow approval, even when a legacy fixture
  // has inconsistent booleans. Read/reject remain available for triage.
  sql("UPDATE public.businesses SET status='hidden' WHERE id=:'place';");
  assert.equal((await queue()).find(row => row.id === transfer)?.approvalAvailable, false);
  await post(transfer, "approve", valid, admin, { status: 409 });
  await post(transfer, "reject", valid, admin, { status: 409 });
  assert.deepEqual(await get(transfer), pending(transfer));
  sql("UPDATE public.businesses SET status='open' WHERE id=:'place';");

  sql("UPDATE public.business_owner_transfer_requests SET requested_owner_user_id=:'other' WHERE id=:'stale';");
  await post(stale, "approve", valid, admin, { status: 409 });
  assert.equal((await get(stale)).requestedOwnerId, otherAdmin.user_id);
  const otherParties = { ...ids, requestedOwnerId: otherAdmin.user_id };
  const otherExpected = { ...otherParties, reviewVersion: rows.find(row => row.id === rejection).reviewVersion };
  await post(rejection, "approve", { ...valid, expected: otherExpected }, otherAdmin, { status: 403 });
  const rejected = await post(rejection, "reject", { confirmed: true, note: null, expected: otherExpected });
  assert.deepEqual(rejected, { id: rejection, ...otherParties, status: "rejected", decidedByViewer: true,
    decidedAt: rejected.decidedAt, note: null, attributionConfirmed: false });
  assert.ok(Number.isFinite(Date.parse(rejected.decidedAt)));
  assert.deepEqual(stored(), original);
  await post(rejection, "approve", { ...valid, expected: otherExpected }, admin, { status: 409 });

  const responses = await Promise.allSettled([admin, otherAdmin].map(member =>
    post(transfer, "approve", { ...valid, note: "  " + valid.note + "  " }, member)));
  assert.equal(responses.filter(row => row.status === "fulfilled").length, 1);
  const winner = responses.findIndex(row => row.status === "fulfilled");
  const actors = [admin, otherAdmin];
  assert.equal(responses[1 - winner].reason.actual, 409);
  const approved = responses[winner].value;
  assert.deepEqual(approved, { ...pending(transfer), status: "approved", decidedByViewer: true,
    decidedAt: approved.decidedAt, note: valid.note, attributionConfirmed: true });
  assert.ok(Number.isFinite(Date.parse(approved.decidedAt)));
  assert.deepEqual(await get(transfer, actors[winner]), approved, "Reopen an exact immutable receipt without replaying");
  assert.deepEqual(await get(transfer, actors[1 - winner]), { ...approved, decidedByViewer: false });
  await checkSuccessorHistory(true);
  assert.equal((await queue()).some(row => row.id === transfer), false);
  const reassigned = (await queue()).find(row => row.id === stale);
  assert.equal(reassigned.approvalAvailable, false);
  const otherIds = { ...otherParties, reviewVersion: reassigned.reviewVersion };
  assert.notEqual(otherIds.reviewVersion, otherExpected.reviewVersion);
  assert.equal((await send(bound(`places/${place.id}/profile`, successor), { member: successor })).id, place.id);
  await send(bound(`places/${place.id}/profile`, owner), { member: owner, status: 404 });
  await post(stale, "approve", { ...valid, expected: otherIds }, admin, { status: 409 });
  assert.deepEqual(stored().listing, { ...original.listing, owner_user_id: successor.user_id, is_claimed: true });

  const profilePath = `places/${place.id}/profile`;
  const oldForm = bound(profilePath, owner);
  const currentForm = bound(profilePath, successor);
  // Both edits were prepared by the previous holder before the decision.
  for (const data of [{ description: "Ancien brouillon", expected },
    { name: "Ancien nom", description: "Ancien brouillon", expected }]) {
    await send(oldForm, { member: owner, method: "PUT", data, status: 404 });
    await send(oldForm, { member: successor, method: "PUT", data, status: 409 });
  }

  const edit = { description: "Nouvelle description", expected };
  // A current account followed by an old binding must not authorize the draft.
  const mixed = currentForm + "&account=" + owner.user_id;
  await send(mixed, { member: successor, method: "PUT", data: edit, status: 400 });
  for (const path of [profilePath, "me/places", "me/directory-preferences"]) {
    for (const account of [owner, successor]) {
      await send(bound(path, successor) + "&account=" + account.user_id, { member: successor, status: 400 });
    }
  }
  assert.deepEqual(await send(currentForm, { member: successor }), initialProfile);
  assert.deepEqual(await send(profilePath, { member: successor, browser: false }), initialProfile);
  const saved = await send(currentForm, { member: successor, method: "PUT", data: edit });
  assert.equal(saved.description, edit.description);
  await send(currentForm, { member: successor, method: "PUT", data: { ...edit, description: "Onglet en retard" }, status: 409 });
  assert.deepEqual(await send(currentForm, { member: successor }), { ...initialProfile, description: edit.description });
  const audit = JSON.parse(sql("SELECT to_jsonb(d) FROM qmaps_private.owner_transfer_decisions d WHERE transfer_id=:'transfer';").trim());
  assert.equal(audit.actor_user_id, actors[winner].user_id);
  assert.equal(audit.status, "approved");
  assert.equal(audit.note, valid.note);
  assert.equal(new Date(audit.decided_at).toISOString(), approved.decidedAt);
  sql("UPDATE public.businesses SET owner_user_id=:'other' WHERE id=:'place';");
  assert.deepEqual(await get(transfer, actors[winner]), approved, "A later ownership change must not change the historical receipt");
  await checkSuccessorHistory(false);
  sql(`DO $grants$
       DECLARE signature text;
       BEGIN
         FOREACH signature IN ARRAY ARRAY[
           'public.qmaps_owner_transfer_review_version(uuid,uuid,uuid,uuid,text,text,timestamptz,boolean)',
           'public.qmaps_decide_reviewed_owner_transfer(uuid,uuid,uuid,uuid,text,text,text)',
           'public.qmaps_pending_owner_transfers()',
           'public.qmaps_read_owner_transfer_decision(uuid)',
           'public.qmaps_decide_standalone_owner_transfer(uuid,uuid,uuid,uuid,text,text)'
         ] LOOP
           IF NOT has_function_privilege('authenticated',signature,'EXECUTE')
             OR has_function_privilege('anon',signature,'EXECUTE')
             OR has_function_privilege('qmaps_gateway',signature,'EXECUTE') THEN
             RAISE EXCEPTION 'Incorrect owner transfer routine grants';
           END IF;
         END LOOP;
         IF has_table_privilege('authenticated','qmaps_private.owner_transfer_decisions','SELECT')
           OR has_table_privilege('qmaps_gateway','qmaps_private.owner_transfer_decisions','UPDATE')
           OR has_table_privilege('anon','qmaps_private.owner_transfer_decisions','SELECT') THEN
           RAISE EXCEPTION 'The exact decision ledger must not be directly accessible';
         END IF;
       END
       $grants$;`);

  assert.equal((await send(bound("console", admin), { member: admin })).owner_transfer_paging_available, true);
  await page(admin, { member: undefined, status: 401 });
  await page(owner, { status: 403 });
  await page(admin, { member: otherAdmin, status: 409 });
  await send(pagePath, { member: admin, status: 400 });
  for (const after of ["", "invalid"])
    await send(`${bound(pagePath, admin)}&after=${after}`, { member: admin, status: 400 });

  // A missing queue dependency must not look like a revoked admin role.
  // The legacy definer calls the page function even when callers have no
  // direct grant on it. Losing the function itself breaks both projections.
  sql("ALTER FUNCTION public.qmaps_pending_owner_transfers_page(timestamptz,uuid) RENAME TO qa_page_paused;");
  try {
    assert.equal((await send(bound("console", admin), { member: admin })).owner_transfers_available, false);
    for (const browser of [true, false]) {
      await queue(admin, { browser, status: 404 });
      await page(admin, { browser, status: 404 });
      assert.deepEqual(await get(transfer, actors[winner], { browser }), approved);
    }
  } finally {
    sql("ALTER FUNCTION public.qa_page_paused(timestamptz,uuid) RENAME TO qmaps_pending_owner_transfers_page;");
  }
  // Check both projections independently and preserve the exact receipt.
  for (const [signature, legacyStatus, pageStatus] of [
    ["qmaps_owner_transfer_review_version(uuid,uuid,uuid,uuid,text,text,timestamptz,boolean)", 404, 404],
    ["qmaps_pending_owner_transfers()", 404, 200],
    ["qmaps_pending_owner_transfers_page(timestamptz,uuid)", 200, 404],
  ]) {
    sql(`REVOKE EXECUTE ON FUNCTION public.${signature} FROM authenticated;`);
    try {
      for (const [read, status] of [[queue, legacyStatus], [page, pageStatus]]) {
        await read(admin, { status });
        await read(admin, { status, browser: false });
        await read(owner, { status: 403 });
        await read(admin, { member: otherAdmin, status: 409 });
      }
      assert.deepEqual(await get(transfer, actors[winner]), approved);
    } finally {
      sql(`GRANT EXECUTE ON FUNCTION public.${signature} TO authenticated;`);
    }
    assert.deepEqual((await page()).items, await queue());
  }

  // Put three UUIDs that sort first at the later timestamp, so the rows on
  // either side of the page boundary share the same PostgreSQL microsecond.
  const prefix = randomUUID().slice(0, 24);
  const pageId = number => `${prefix}${String(number).padStart(12, "0")}`;
  const pageIds = [...Array.from({ length: 98 }, (_, index) => pageId(index + 3)), pageId(0), pageId(1), pageId(2)];
  const pageSql = statement => fixtureSql({
    place: place.id, current_owner: otherAdmin.user_id, successor: successor.user_id,
    page_ids: JSON.stringify(pageIds), boundary: pageIds[99],
  }, statement);
  pageSql(`INSERT INTO public.business_owner_transfer_requests
      (id,business_id,current_owner_user_id,requested_owner_user_id,status,created_at)
    SELECT seed.id::uuid,:'place',:'current_owner',:'successor','pending',
      CASE WHEN seed.ordinal < 99 THEN timestamptz '2001-01-01 00:00:00.123456+00'
        ELSE timestamptz '2001-01-01 00:00:00.123457+00' END
    FROM jsonb_array_elements_text(:'page_ids'::jsonb) WITH ORDINALITY seed(id,ordinal)
    ORDER BY seed.ordinal DESC;`);
  try {
    const firstPage = await page();
    assert.deepEqual(Object.keys(firstPage).sort(), ["items", "nextCursor"]);
    assert.deepEqual(firstPage.items.map(row => row.id), pageIds.slice(0, 100));
    assert.deepEqual(await queue(), firstPage.items);
    assert.equal(typeof firstPage.nextCursor, "string");
    assert.ok(firstPage.nextCursor.length > 0);
    const after = new URLSearchParams({ after: firstPage.nextCursor });
    const continuation = `${bound(pagePath, admin)}&${after}`;
    await send(`${continuation}&${after}`, { member: admin, status: 400 });
    await send(continuation, { member: otherAdmin, status: 409 });

    pageSql("DELETE FROM public.business_owner_transfer_requests WHERE id=:'boundary';");
    await get(pageIds[99], admin, { status: 404 });
    const secondPage = await send(continuation, { member: admin });
    assert.equal(secondPage.items[0]?.id, pageIds[100]);
    assert.equal(secondPage.nextCursor, null);
    const allIds = [...firstPage.items, ...secondPage.items].map(row => row.id);
    assert.deepEqual(allIds.filter(id => id.startsWith(prefix)), pageIds);
    assert.equal(new Set(allIds).size, allIds.length);
    assert.deepEqual(await get(transfer, actors[winner]), approved);
  } finally {
    pageSql(`DELETE FROM public.business_owner_transfer_requests
      WHERE id IN (SELECT id::uuid FROM jsonb_array_elements_text(:'page_ids'::jsonb) AS seed(id));`);
  }
  console.log("QMAPS owner transfers: verified pending review, immutable exact receipt, actor audit, guarded assignment and pending queue pagination.");
}
