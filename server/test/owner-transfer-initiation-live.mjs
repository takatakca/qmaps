import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyOwnerTransferInitiation({
  localApi, owner, successor, admin, otherAdmin, fixtureSql, baseline = false,
}) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use a disposable loopback API");
  const path = "console/owner-transfers";
  const bound = (route, member) => `${route}?${new URLSearchParams({ account: member.user_id })}`;
  async function send(route, { member, method = "GET", body, status = 200, browser = true, rolledBack = false, conflict = false,
    browserOrigin = "https://qmaps.ca", privateCache = true } = {}) {
    const response = await fetch(new URL(`/v1/${browser ? "browser/" : ""}${route}`, origin), {
      method, redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: {
        ...(browser && { Origin: browserOrigin }),
        ...(member && (browser ? { Cookie: `__Host-qmaps_session=${member.token}` } : { Authorization: `Bearer ${member.token}` })),
        ...(body !== undefined && { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.equal(response.status, status, `${method} ${route}`);
    if (privateCache) assert.deepEqual(response.headers.get("cache-control")?.split(",").map(v => v.trim()).sort(), ["no-store", "private"]);
    const result = await response.json();
    if (method === "POST" && status === 503) {
      assert.deepEqual(result, {
        code: rolledBack ? "transfer_creation_rolled_back" : "transfer_creation_not_attempted",
        error: "Création indisponible. Vérifiez à nouveau le transfert avant de confirmer.",
      });
    } else if (status === 409 && method === "POST" && conflict) {
      assert.deepEqual(result, { code: "transfer_creation_conflict", error: "Le transfert ne peut pas être enregistré dans cet état." });
    } else if (status >= 400) assert.deepEqual(Object.keys(result), ["error"]);
    return result;
  }
  const place = randomUUID(), competing = randomUUID(), ineligible = randomUUID(), historical = randomUUID();
  const priorTransfer = randomUUID();
  const sql = (statement, variables = {}) => fixtureSql({
    place, competing, ineligible, historical, prior_transfer: priorTransfer,
    owner: owner.user_id, successor: successor.user_id, actor: admin.user_id, ...variables,
  }, statement);
  sql(`INSERT INTO public.businesses(id,name,city,address,owner_user_id,status,is_active)
       VALUES (:'place','Commerce à transférer','Québec','Adresse de recette',:'owner','open',true),
         (:'competing','Commerce à examiner','Québec','Adresse de recette',:'owner','seasonal',true),
         (:'ineligible','Commerce masqué','Québec','Adresse de recette',:'owner','hidden',true),
         (:'historical','Commerce avec demande existante','Québec','Adresse de recette',:'owner','open',true);
       INSERT INTO public.business_owner_transfer_requests (id,business_id,current_owner_user_id,requested_owner_user_id)
       VALUES (:'prior_transfer',:'historical',:'owner',:'successor');`);
  const identities = { placeId: place, currentOwnerId: owner.user_id, requestedOwnerId: successor.user_id };
  const input = { requestId: randomUUID(), ...identities, confirmed: true, reason: "Motif de recette vérifié." };
  const create = (body = input, member = admin, options = {}) =>
    send(bound(path, member), { member, method: "POST", body, status: 201, conflict: true, ...options });
  const exactRead = (key = input.requestId, member = admin, options = {}) =>
    send(bound(`${path}/requests/${key}`, member), { member, ...options });
  const businessOwner = () => sql("SELECT owner_user_id FROM public.businesses WHERE id=:'place';").trim();
  const pendingCount = (id) => sql(`SELECT count(*) FROM public.business_owner_transfer_requests
    WHERE business_id=:'id' AND status='pending';`, { id }).trim();
  const queue = (browser = true) => send(bound(path, admin), { member: admin, browser });
  assert.equal(businessOwner(), owner.user_id);
  if (baseline) {
    await create(input, admin, { status: 404 });
    await exactRead(input.requestId, admin, { status: 404 });
    assert.equal(pendingCount(place), "0");
    assert.equal(businessOwner(), owner.user_id);
    assert.equal((await queue()).some(row => row.placeId === place), false);
    console.log("Baseline refuses the new intake and exact receipt routes without inserting a transfer or changing ownership.");
    return;
  }

  const options = { method: "POST", body: input };
  await send(bound(path, admin), { ...options, status: 401 });
  await create(input, owner, { status: 403 });
  await send(bound(path, admin), { ...options, member: otherAdmin, status: 409 });
  await send(path, { ...options, member: admin, status: 400 });
  await send(bound(path, admin) + "&account=" + admin.user_id, { ...options, member: admin, status: 400 });
  await create(input, admin, { browserOrigin: "https://example.invalid", status: 403 });
  for (const invalid of [
    { confirmed: false }, { requestId: undefined }, { requestId: "invalid" }, { reason: "x".repeat(501) },
    { reason: "bad\u0000text" }, { reason: undefined }, { extra: true }, { currentOwnerId: successor.user_id },
  ]) await create({ ...input, ...invalid }, admin, { status: 400 });
  for (const blocked of [
    { placeId: ineligible }, { placeId: historical }, { requestedOwnerId: randomUUID() },
    { currentOwnerId: successor.user_id, requestedOwnerId: owner.user_id }, { placeId: randomUUID() },
  ]) for (const browser of [true, false])
    await create({ ...input, ...blocked }, admin, { browser, status: 409 });
  sql("UPDATE auth.users SET deleted_at=now() WHERE id=:'successor';");
  await create(input, admin, { status: 409 });
  sql("UPDATE auth.users SET deleted_at=NULL WHERE id=:'successor';");
  assert.equal(pendingCount(place), "0");
  assert.equal(pendingCount(historical), "1", "An existing #344 pending request is never silently replaced");
  assert.equal((await send(bound("console", admin), { member: admin, privateCache: false })).owner_transfer_create_available, true);
  await exactRead(input.requestId, admin, { status: 404 });

  const writer = "public.qmaps_create_owner_transfer_initiation(uuid,uuid,uuid,uuid,text)";
  const reader = "public.qmaps_read_owner_transfer_initiation(uuid)";
  const available = async () => (await send(bound("console", admin), {
    member: admin, privateCache: false,
  })).owner_transfer_create_available;
  async function interrupted(signature, check) {
    const [name, args] = signature.split("(");
    for (const [disable, restore] of [
      [`REVOKE EXECUTE ON FUNCTION ${signature} FROM authenticated;`,
        `GRANT EXECUTE ON FUNCTION ${signature} TO authenticated;`],
      [`ALTER FUNCTION ${signature} RENAME TO qa_paused_initiation;`,
        `ALTER FUNCTION public.qa_paused_initiation(${args} RENAME TO ${name.slice(7)};`],
    ]) {
      sql(disable);
      try {
        assert.equal(await available(), false);
        for (const browser of [true, false]) await check(browser);
      } finally {
        sql(restore);
      }
      assert.equal(await available(), true);
    }
  }
  await interrupted(writer, async browser => {
    await create(input, admin, { browser, status: 503 });
    await create(input, owner, { browser, status: 403 });
    await create({ ...input, confirmed: false }, admin, { browser, status: 400 });
    await exactRead(input.requestId, admin, { browser, status: 404 });
    assert.equal(pendingCount(place), "0");
    assert.equal(businessOwner(), owner.user_id);
    assert.equal((await queue()).some(row => row.placeId === historical), true);
  });

  // A restored rule can reject the request itself or the subsequent receipt.
  for (const table of ["public.business_owner_transfer_requests", "qmaps_private.owner_transfer_initiations"]) {
    sql(`ALTER TABLE ${table} ADD CONSTRAINT qa_stop_creation CHECK (false) NOT VALID;`);
    try {
      for (const browser of [true, false]) {
        await create(input, admin, { browser, status: 503, rolledBack: true });
        await create({ ...input, confirmed: false }, admin, { browser, status: 400 });
        await exactRead(input.requestId, admin, { browser, status: 404 });
        assert.equal(pendingCount(place), "0");
        assert.equal(businessOwner(), owner.user_id);
      }
    } finally {
      sql(`ALTER TABLE ${table} DROP CONSTRAINT qa_stop_creation;`);
    }
  }

  const [creation, concurrentReplay] = await Promise.all([
    create({ ...input, reason: " " + input.reason + " ", requestedOwnerId: successor.user_id.toUpperCase() },
      admin, { browser: false }),
    create(input),
  ]);
  assert.deepEqual(concurrentReplay, creation);
  await interrupted(reader, async browser => {
    await exactRead(input.requestId, admin, { browser, status: 503 });
    await exactRead(input.requestId, owner, { browser, status: 403 });
    assert.equal((await queue()).filter(row => row.id === creation.id).length, 1);
    assert.equal(pendingCount(place), "1");
    assert.equal(businessOwner(), owner.user_id);
  });
  await interrupted(writer, async browser => {
    assert.deepEqual(await exactRead(input.requestId, admin, { browser }), creation);
  });
  assert.match(creation.id, /^[a-f0-9-]{36}$/);
  assert.notEqual(creation.id, input.requestId);
  assert.ok(Number.isFinite(Date.parse(creation.createdAt)));
  assert.deepEqual(creation, { id: creation.id, requestId: input.requestId, ...identities,
    createdAt: creation.createdAt, reason: input.reason });
  assert.deepEqual(await exactRead(), creation);
  assert.deepEqual(await exactRead(input.requestId, admin, { browser: false }), creation);
  await exactRead(input.requestId, otherAdmin, { status: 404 });
  await exactRead(input.requestId, successor, { status: 403 });
  await send(bound(`${path}/requests/${input.requestId}`, admin), { status: 401 });
  await send(bound(`${path}/requests/${input.requestId}`, admin), { member: otherAdmin, status: 409 });
  await create(input, otherAdmin, { status: 409 });
  await create({ ...input, reason: null }, admin, { status: 409 });
  await create({ ...input, requestedOwnerId: otherAdmin.user_id }, admin, { status: 409 });
  await create({ ...input, requestId: randomUUID() }, admin, { status: 409 });
  assert.deepEqual(await create(input), creation);
  assert.equal(businessOwner(), owner.user_id);
  assert.equal(pendingCount(place), "1");
  assert.equal(sql("SELECT count(*) FROM public.business_claim_requests WHERE business_id=:'place';").trim(), "0");
  const listed = (await queue()).find(row => row.placeId === place);
  assert.match(listed.reviewVersion, /^[0-9a-f]{64}$/);
  assert.deepEqual(listed, { reviewVersion: listed.reviewVersion, id: creation.id, ...identities, placeName: "Commerce à transférer",
    createdAt: creation.createdAt, reason: input.reason, approvalAvailable: true });

  // A second intake must stop before dispatch if its receipt or queue is
  // missing. The first intake receipt is independent of decision storage.
  for (const [schema, table] of [
    ["qmaps_private", "owner_transfer_initiations"],
    ["qmaps_private", "owner_transfer_decisions"],
    ["public", "business_owner_transfer_requests"],
  ]) {
    sql(`ALTER TABLE ${schema}.${table} RENAME TO qa_intake_paused;`);
    try {
      assert.equal(await available(), false);
      for (const browser of [true, false]) {
        await send("health", { browser, privateCache: false, status: 503 });
        await create({ ...input, placeId: competing, requestId: randomUUID() }, admin, { browser, status: 503 });
        if (table === "owner_transfer_initiations") {
          await exactRead(input.requestId, admin, { browser, status: 503 });
          assert.equal((await send(bound(path, admin), { member: admin, browser })).some(t => t.id === creation.id), true);
        } else {
          assert.deepEqual(await exactRead(input.requestId, admin, { browser }), creation);
        }
      }
    } finally {
      sql(`ALTER TABLE ${schema}.qa_intake_paused RENAME TO ${table};`);
    }
    assert.equal(pendingCount(competing), "0");
    assert.equal(businessOwner(), owner.user_id);
    assert.deepEqual(await exactRead(), creation);
  }
  console.log("Transfer intake recovery: 6 creations stopped before dispatch, first receipt and owner preserved.");

  const requests = "public.business_owner_transfer_requests";
  const initiations = "qmaps_private.owner_transfer_initiations";
  for (const [table, column] of [
    [initiations, "actor_user_id"], [requests, "created_at"], [requests, "updated_at"],
    ["qmaps_private.owner_transfer_decisions", "transfer_id"], [requests, null],
  ]) {
    const trigger = "TRIGGER trg_validate_transfer_request_status";
    sql(`ALTER TABLE ${table} ${column ? `RENAME COLUMN ${column} TO qa_paused` : `DISABLE ${trigger}`};`);
    try {
      assert.equal(await available(), false);
      for (const browser of [true, false]) {
        await send("health", { browser, privateCache: false, status: 503 });
        await create({ ...input, placeId: competing, requestId: randomUUID() }, admin, { browser, status: 503 });
        if (table === initiations) {
          await exactRead(input.requestId, admin, { browser, status: 503 });
          await exactRead(input.requestId, owner, { browser, status: 403 });
          assert.deepEqual((await queue(browser)).find(row => row.id === creation.id), listed);
        } else {
          assert.deepEqual(await exactRead(input.requestId, admin, { browser }), creation);
        }
      }
    } finally {
      sql(`ALTER TABLE ${table} ${column ? `RENAME COLUMN qa_paused TO ${column}` : `ENABLE ${trigger}`};`);
    }
    assert.equal(pendingCount(competing), "0");
    assert.equal(businessOwner(), owner.user_id);
    assert.deepEqual(await exactRead(), creation);
  }

  const attempts = [admin, otherAdmin].map(member => ({ member,
    body: { ...input, requestId: randomUUID(), placeId: competing, reason: null },
  }));
  const results = await Promise.allSettled(attempts.map(({ member, body }) => create(body, member)));
  const successes = results.filter(item => item.status === "fulfilled");
  assert.equal(successes.length, 1);
  const winner = results.findIndex(item => item.status === "fulfilled");
  assert.equal(results[1 - winner].reason.actual, 409);
  assert.equal(pendingCount(competing), "1");
  const winnerReceipt = successes[0].value;
  assert.deepEqual(await exactRead(attempts[winner].body.requestId, attempts[winner].member), winnerReceipt);
  await exactRead(attempts[1 - winner].body.requestId, attempts[1 - winner].member, { status: 404 });

  // #344 still requires the separately confirmed review before ownership
  // changes. Its decision cannot replace the initiation receipt or timestamp.
  const decision = await send(bound(`${path}/${creation.id}/approve`, otherAdmin), {
    member: otherAdmin, method: "POST", body: { confirmed: true, expected: { ...identities, reviewVersion: listed.reviewVersion }, note: null },
  });
  assert.equal(decision.id, creation.id);
  assert.equal(decision.status, "approved");
  // An archived decision does not need the live queue to answer.
  sql(`ALTER TABLE ${requests} RENAME COLUMN status TO qa_paused;`);
  try {
    for (const browser of [true, false]) {
      assert.deepEqual(await send(bound(`${path}/${creation.id}`, otherAdmin), { member: otherAdmin, browser }), decision);
      await send(bound(`${path}/${winnerReceipt.id}`, otherAdmin), { member: otherAdmin, browser, status: 503 });
    }
  } finally {
    sql(`ALTER TABLE ${requests} RENAME COLUMN qa_paused TO status;`);
  }
  sql("ALTER TABLE public.business_owner_transfer_requests RENAME TO qa_archived_queue;");
  try {
    assert.deepEqual(await send(bound(`${path}/${creation.id}`, otherAdmin), { member: otherAdmin }), decision);
  } finally {
    sql("ALTER TABLE public.qa_archived_queue RENAME TO business_owner_transfer_requests;");
  }
  assert.equal(businessOwner(), successor.user_id);
  assert.equal(pendingCount(place), "0");
  assert.deepEqual(await exactRead(), creation);
  assert.deepEqual(await create(input), creation, "Same-actor replay confirms original creation, not decision");
  assert.equal(pendingCount(place), "0");
  const archived = JSON.parse(sql(`SELECT to_jsonb(i) FROM qmaps_private.owner_transfer_initiations i
    WHERE i.request_id=:'key';`, { key: input.requestId }).trim());
  assert.equal(archived.actor_user_id, admin.user_id);
  assert.equal(archived.transfer_id, creation.id);
  assert.equal(archived.reason, input.reason);
  assert.equal(new Date(archived.created_at).toISOString(), creation.createdAt);
  sql(`DO $grants$
       DECLARE signature text;
       BEGIN
         FOREACH signature IN ARRAY ARRAY[
           'public.qmaps_read_owner_transfer_initiation(uuid)',
           'public.qmaps_create_owner_transfer_initiation(uuid,uuid,uuid,uuid,text)'
         ] LOOP
           IF NOT has_function_privilege('authenticated',signature,'EXECUTE')
             OR has_function_privilege('anon',signature,'EXECUTE')
             OR has_function_privilege('qmaps_gateway',signature,'EXECUTE') THEN
             RAISE EXCEPTION 'Incorrect owner transfer intake routine grants';
           END IF;
         END LOOP;
         IF has_table_privilege('authenticated','qmaps_private.owner_transfer_initiations','SELECT')
           OR has_table_privilege('qmaps_gateway','qmaps_private.owner_transfer_initiations','UPDATE') THEN
           RAISE EXCEPTION 'Intake ledger must not be directly accessible';
         END IF;
       END
       $grants$;`);
  console.log("QMAPS owner transfer initiation: exact actor receipt, locked eligible parties, isolated pending queue and separate approval.");
}
