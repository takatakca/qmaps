import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

function postFixtureRequest(localApi) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use a disposable loopback API");
  return async function request(path, { member, method = "GET", data, wireBody, status = 200, privateReceipt = false,
    browser = true, browserOrigin = "https://qmaps.ca", token = member?.token, signal = AbortSignal.timeout(10_000) } = {}) {
    const response = await fetch(new URL(`/v1/${browser ? "browser/" : ""}${path}`, origin), {
      method, redirect: "error", signal,
      headers: {
        ...(browser && { Origin: browserOrigin }),
        ...(token && (browser ? { Cookie: `__Host-qmaps_session=${token}` } : { Authorization: `Bearer ${token}` })),
        ...((data !== undefined || wireBody !== undefined) && { "Content-Type": "application/json" }),
      },
      body: wireBody ?? (data === undefined ? undefined : JSON.stringify(data)),
    });
    assert.equal(response.status, status, `${method} ${path}`);
    if (privateReceipt) {
      assert.deepEqual(response.headers.get("cache-control")?.split(",").map(v => v.trim()).sort(), ["no-store", "private"]);
    }
    const result = await response.json();
    if (status === 503 && method === "POST") {
      assert.deepEqual(result, { code: "post_publication_not_attempted", error: "Publication temporairement indisponible." });
    } else if (status === 503 && (method === "PUT" || method === "DELETE")) {
      assert.deepEqual(result, method === "PUT"
        ? { code: "post_edit_not_attempted", error: "Modification de l’actualité temporairement indisponible." }
        : { code: "post_withdrawal_not_attempted", error: "Retrait de l’actualité temporairement indisponible." });
    } else if (status >= 400) assert.deepEqual(Object.keys(result), ["error"]);
    return result;
  };
}

export async function verifyOwnedPostPublication({ localApi, owner, fixtureSql }) {
  const request = postFixtureRequest(localApi);
  const place = await request("places", { member: owner, method: "POST", status: 201,
    data: { name: "Création d’actualités en recette", city: "Québec", address: "Adresse de recette" } });
  const feed = `places/${place.id}/posts`;
  const scoped = `${feed}?${new URLSearchParams({ account: owner.user_id })}`;
  const publish = (data, options) => request(scoped, { member: owner, method: "POST", status: 201, data, ...options });
  const title = "𠮷".repeat(100), body = "🧪".repeat(2000);
  const requestId = randomUUID();
  const exact = { title, body, requestId };
  const expected = { id: requestId, title };
  assert.deepEqual(await publish(exact), expected);
  const escaped = JSON.stringify(exact).replace(/[\uD800-\uDFFF]/g,
    unit => "\\u" + unit.charCodeAt(0).toString(16));
  assert.ok(escaped.length > 16_384);
  assert.deepEqual(await publish(undefined, { browser: false, wireBody: escaped }), expected);

  const old = await publish({ title: "  Nouvelle ancienne  ", body: "  Texte historique.  " }, { browser: false });
  assert.deepEqual(old, { id: old.id, title: "Nouvelle ancienne" });
  for (const payload of [
    { title: title + "字", body },
    { title, body: body + "字" },
    { title: "Texte", body: "Valeur\u0000 interdite" },
    { title: "Titre\ud800", body: "Corps valide" },
  ]) await publish({ ...payload, requestId: randomUUID() }, { status: 400 });

  const posts = await request(feed);
  assert.equal(posts.length, 2);
  assert.deepEqual(posts.find(post => post.id === requestId), { id: requestId, title, body, link_url: null });
  assert.deepEqual(posts.find(post => post.id === old.id),
    { id: old.id, title: old.title, body: "Texte historique.", link_url: null });
  const sql = statement => fixtureSql({ listing: place.id }, statement);
  const count = () => sql("SELECT count(*) FROM public.business_content WHERE business_id=:'listing';").trim();
  const next = { title: "Nouvelle du jour", body: "Ouverture à 8 h.", requestId: randomUUID() };
  const columns = "(id,business_id,kind,title,body,link_url,is_published,created_at)";
  try {
    sql(`REVOKE SELECT ON public.business_content FROM anon, authenticated;
         GRANT SELECT ${columns} ON public.business_content TO anon, authenticated;`);
    for (const [grant, role] of [
      ["INSERT (id)", "authenticated"], ["INSERT (body)", "authenticated"],
      ["SELECT (body)", "authenticated"], ["SELECT (created_at)", "anon"],
    ]) {
      sql(`REVOKE ${grant} ON public.business_content FROM ${role};`);
      for (const browser of [true, false]) {
        await publish(next, { browser, token: null, status: 401 });
        await request(`${feed}?account=${randomUUID()}`, { member: owner, method: "POST", browser, data: next, status: 409 });
        await publish({ ...next, title: "" }, { browser, status: 400 });
        await publish(next, { browser, status: 503 });
        if (role === "anon") await request(feed, { browser, status: 503 });
        else assert.deepEqual(await request(feed, { browser }), posts);
      }
      assert.equal(count(), "2");
      sql(`GRANT ${grant} ON public.business_content TO ${role};`);
    }

    const visibility = "public.qmaps_can_see_publisher(uuid)";
    sql(`REVOKE EXECUTE ON FUNCTION ${visibility} FROM authenticated;`);
    try {
      for (const browser of [true, false]) {
        assert.deepEqual(await request(feed, { browser }), posts);
        await request(feed, { member: owner, browser, status: 503 });
        await request(`${feed}?account=${randomUUID()}`, { member: owner, method: "POST", browser, data: next, status: 409 });
        await publish(next, { browser, status: 503 });
      }
    } finally {
      sql(`GRANT EXECUTE ON FUNCTION ${visibility} TO authenticated;`);
    }

    // Legacy callers do not supply an id. Neither caller needs to insert a link.
    sql("REVOKE INSERT (id,link_url) ON public.business_content FROM authenticated;");
    await publish({ title: "Ancien client", body: "Sans référence." }, { browser: false });
    sql("GRANT INSERT (id) ON public.business_content TO authenticated;");
    const receipt = { id: next.requestId, title: next.title };
    assert.deepEqual(await publish(next), receipt);
    assert.deepEqual(await publish(next, { browser: false }), receipt);
    await publish({ ...next, body: "Autre texte." }, { status: 409 });
    assert.equal(count(), "4");
  } finally {
    sql(`REVOKE SELECT ${columns} ON public.business_content FROM anon, authenticated;
         GRANT SELECT ON public.business_content TO anon, authenticated;
         GRANT INSERT (id,body,link_url) ON public.business_content TO authenticated;`);
  }
  console.log("QMAPS post creation: Unicode limits, unavailable feed or insert, legacy receipt and idempotent retry.");
}

export async function verifyOwnedPostEdit({ localApi, dbContainer, owner, observer, noTermsOwner, otherListing, fixtureSql }) {
  await verifyOwnedPostPublication({ localApi, owner, fixtureSql });
  const request = postFixtureRequest(localApi);
  const place = await request("places", { member: owner, method: "POST", status: 201,
    data: { name: "Publications à modifier en recette", city: "Québec", address: "Adresse de recette" } });
  const feed = `places/${place.id}/posts`;
  const scoped = (path, member) => `${path}?${new URLSearchParams({ account: member.user_id })}`;
  const first = { requestId: randomUUID(), title: "Actualité à conserver", body: "Une autre actualité publique." };
  const target = { requestId: randomUUID(), title: "Actualité à modifier", body: "Le texte publié à corriger." };
  const action = randomUUID();
  const pathFor = (postId, listing = place.id) => `places/${listing}/posts/${postId}/content`;
  const exact = (postId, member = owner, options = {}) =>
    request(scoped(pathFor(postId), member), { member, privateReceipt: true, ...options });
  const update = (postId, data, member = owner, options = {}) =>
    exact(postId, member, { method: "PUT", data, ...options });
  const publish = (data, status = 201) => request(scoped(feed, owner), { member: owner, method: "POST", status, data });
  const sql = (statement) => fixtureSql({
    listing: place.id, first: first.requestId, target: target.requestId, action,
    owner: owner.user_id, next_owner: noTermsOwner.user_id, observer: observer.user_id,
  }, statement);
  const baseline = { title: target.title, body: target.body };
  const receipt = (value, id = target.requestId) => ({ id, placeId: place.id, ...value });
  const next = { title: "Actualité corrigée", body: "La bonne version publique." };
  const catalogue = (member) => request(scoped("me/places", member), { member });

  await publish(target);
  await publish(first);
  assert.deepEqual((await request(feed)).map(row => row.id), [first.requestId, target.requestId]);
  // The unchanged #334 route still gives a status receipt, while the new
  // contract must read the selected second item's exact editable content.
  assert.deepEqual(await request(scoped(`${feed}/${target.requestId}`, owner), { member: owner, privateReceipt: true }),
    { id: target.requestId, placeId: place.id, status: "published" });
  assert.deepEqual(await exact(target.requestId), receipt(baseline));
  assert.deepEqual(await exact(target.requestId, owner, { browser: false }), receipt(baseline));
  const ownerPlace = (await catalogue(owner)).find(row => row.id === place.id);
  assert.equal(ownerPlace?.owner_post_edit_available, true);
  assert.equal(ownerPlace?.owner_post_withdrawal_available, true);

  sql(`DO $grants$
       DECLARE signature text;
       BEGIN
         FOREACH signature IN ARRAY ARRAY[
           'public.qmaps_read_owned_post_content(uuid,uuid)',
           'public.qmaps_edit_owned_post_content_guarded(uuid,uuid,text,text,text,text)'
         ] LOOP
           IF NOT has_function_privilege('authenticated',signature,'EXECUTE')
             OR has_function_privilege('anon',signature,'EXECUTE')
             OR has_function_privilege('qmaps_gateway',signature,'EXECUTE') THEN
             RAISE EXCEPTION 'Owner post content function has incorrect grants';
           END IF;
         END LOOP;
       END
       $grants$;
       UPDATE public.business_content SET link_url='https://example.invalid/bulletin', body=body||'  '
       WHERE id=:'target';
       INSERT INTO public.business_content (id,business_id,kind,title,body,link_url,is_published)
       VALUES (:'action',:'listing','action','Action boutique','Texte inchangé','https://example.invalid/book',true);`);
  const storedBaseline = { ...baseline, body: baseline.body + "  " };
  assert.deepEqual(await exact(target.requestId), receipt(storedBaseline));
  const payload = { ...next, expected: storedBaseline };
  const withdrawal = scoped(`${feed}/${target.requestId}`, owner);
  const published = { id: target.requestId, placeId: place.id, status: "published" };
  const advertised = async (canWithdraw, canEdit) => {
    const listing = (await catalogue(owner)).find(row => row.id === place.id);
    assert.equal(listing?.owner_post_withdrawal_available, canWithdraw);
    assert.equal(listing?.owner_post_edit_available, canEdit);
  };
  const rows = () => JSON.parse(sql(`SELECT jsonb_object_agg(c.id, to_jsonb(c))
    FROM public.business_content c WHERE c.business_id=:'listing';`).trim());
  const original = rows();
  const permissions = [
    ["qmaps_read_owned_post(uuid,uuid)", "DELETE", "read"],
    ["qmaps_withdraw_owned_post(uuid,uuid)", "DELETE", "write"],
    ["qmaps_read_owned_post_content(uuid,uuid)", "PUT", "read"],
    ["qmaps_edit_owned_post_content_guarded(uuid,uuid,text,text,text,text)", "PUT", "write"],
  ];
  for (const [signature, method, outage] of permissions) {
    const editing = method === "PUT";
    const path = editing ? pathFor(target.requestId) : `${feed}/${target.requestId}`;
    const permission = `EXECUTE ON FUNCTION public.${signature}`;
    sql(`REVOKE ${permission} FROM authenticated;`);
    try {
      await advertised(editing, !editing);
      for (const browser of [false, true]) {
        assert.deepEqual(await request("health", { browser, status: 503 }), { error: "Service temporairement indisponible" });
        const options = { browser, member: owner, privateReceipt: true };
        const write = { ...options, method, data: editing ? payload : undefined };
        await request(scoped(path, owner), { ...write, member: undefined, status: 401 });
        await request(scoped(path, owner), { ...write, member: observer, status: 409 });
        if (editing) await update(target.requestId, {}, owner, { browser, status: 400 });
        if (outage === "write") {
          await request(scoped(path, observer), { ...write, member: observer, status: 404 });
        }
        await request(scoped(path, owner), { ...write, status: 503 });
        // Editing and withdrawing have independent receipts. The other
        // operation's reader must remain usable during either outage.
        for (const [route, expected] of [[withdrawal, published], [scoped(pathFor(target.requestId), owner), receipt(storedBaseline)]]) {
          if (route === scoped(path, owner) && outage === "read") {
            await request(route, { ...options, status: 503 });
          } else {
            assert.deepEqual(await request(route, options), expected);
          }
        }
        assert.deepEqual(rows(), original, "Unavailable operations leave all content untouched");
      }
    } finally {
      sql(`GRANT ${permission} TO authenticated;`);
    }
    await advertised(true, true);
  }
  for (const browser of [false, true]) await request("health", { browser });
  console.log("Owner publications: missing read or operation privileges remove only the affected capability and readiness.");

  const path = pathFor(target.requestId);
  const bound = scoped(path, owner);
  await update(target.requestId, payload, owner, { status: 403, browserOrigin: "https://example.invalid" });
  for (const method of ["GET", "PUT"]) {
    const data = method === "PUT" ? payload : undefined;
    const options = { method, data, privateReceipt: true };
    await request(bound, { ...options, status: 401 });
    await request(bound, { ...options, token: "expired-or-malformed-token", status: 401 });
    await request(bound, { ...options, member: observer, status: 409 });
    for (const malformed of [path, bound + "&account=" + owner.user_id, path + "?account=invalid"]) {
      await request(malformed, { ...options, member: owner, status: 400 });
    }
    await exact(target.requestId, observer, { ...options, status: 404 });
    await exact(action, owner, { ...options, status: 404 });
    await exact(randomUUID(), owner, { ...options, status: 404 });
    await request(scoped(pathFor(target.requestId, otherListing.id), owner), { ...options, member: owner, status: 404 });
  }
  for (const invalid of [
    next, { ...next, expected: undefined }, { ...next, expected: null }, { ...next, expected: [baseline] },
    { ...next, expected: { title: baseline.title } }, { ...next, expected: { ...baseline, body: 2000 } },
    { ...payload, is_published: true }, { ...payload, expected: { ...storedBaseline, link_url: null } },
    { ...payload, title: " " }, { ...payload, title: "a".repeat(101) },
    { ...payload, body: "a".repeat(2001) }, { ...payload, body: "a\u0000b" },
  ]) {
    await update(target.requestId, invalid, owner, { status: 400 });
  }
  assert.equal(sql(`BEGIN;
    SET LOCAL ROLE authenticated;
    SELECT set_config('qmaps.user_id', :'observer', true);
    SELECT count(*) FROM public.qmaps_read_owned_post_content(:'listing', :'target');
    SELECT count(*) FROM public.qmaps_edit_owned_post_content_guarded(:'listing', :'target','New','New','Old','Old');
    ROLLBACK;`).trim().split("\n").slice(-2).join(","), "0,0");
  sql("UPDATE public.businesses SET is_active=false WHERE id=:'listing';");
  const inactivePlace = (await catalogue(owner)).find(row => row.id === place.id);
  assert.equal(inactivePlace?.owner_post_edit_available, false);
  assert.equal(inactivePlace?.owner_post_withdrawal_available, false);
  await exact(target.requestId, owner, { status: 404 });
  await update(target.requestId, payload, owner, { status: 404 });
  sql("UPDATE public.businesses SET is_active=true WHERE id=:'listing';");
  await update(target.requestId, { ...next, expected: baseline }, owner, { status: 409 });
  assert.deepEqual(rows(), original, "Every refusal preserves all post and action columns");

  assert.deepEqual(await update(target.requestId, {
    title: " " + next.title + " ", body: "\n" + next.body + " ", expected: storedBaseline,
  }), receipt(next));
  assert.deepEqual(await exact(target.requestId), receipt(next));
  assert.deepEqual(rows(), { ...original, [target.requestId]: { ...original[target.requestId], ...next } },
    "The edit updates only title/body, leaving UUID, ordering date, link, publication, the other post and action intact");
  assert.deepEqual(await request(feed), [
    { id: first.requestId, title: first.title, body: first.body, link_url: null },
    { id: target.requestId, ...next, link_url: "https://example.invalid/bulletin" },
  ]);
  assert.deepEqual(await request(feed, { browser: false }), await request(feed));
  assert.deepEqual((await request(`places/${place.id}`)).storefront_action,
    { title: "Action boutique", body: "Texte inchangé", link_url: "https://example.invalid/book" });
  await update(target.requestId, payload, owner, { status: 409 });
  await publish(target, 409);
  assert.deepEqual(await exact(target.requestId), receipt(next), "The old publication request does not overwrite the edit");

  const unicodeLimit = { title: "🚧".repeat(100), body: "🔧".repeat(2000) };
  assert.deepEqual(await update(target.requestId, {
    title: ` ${unicodeLimit.title} `, body: ` ${unicodeLimit.body} `, expected: next,
  }), receipt(unicodeLimit));
  assert.deepEqual(await exact(target.requestId), receipt(unicodeLimit));
  assert.deepEqual(await update(target.requestId, {
    ...unicodeLimit, title: unicodeLimit.title + "a", expected: unicodeLimit,
  }, owner, { status: 400 }), { error: "Champ invalide: title" });
  assert.deepEqual(await update(target.requestId, {
    ...unicodeLimit, body: unicodeLimit.body + "a", expected: unicodeLimit,
  }, owner, { status: 400 }), { error: "Champ invalide: body" });
  assert.deepEqual(await exact(target.requestId), receipt(unicodeLimit));
  const escapedLimit = { title: "𠮷".repeat(100), body: "🧪".repeat(2000) };
  const escapedEdit = JSON.stringify({ ...escapedLimit, expected: unicodeLimit }).replace(/[\uD800-\uDFFF]/g,
    unit => "\\u" + unit.charCodeAt(0).toString(16));
  assert.ok(Buffer.byteLength(escapedEdit) > 32_768);
  assert.deepEqual(await update(target.requestId, undefined, owner, { browser: false, wireBody: escapedEdit }), receipt(escapedLimit));
  await update(target.requestId, undefined, owner, { browser: false, wireBody: escapedEdit, status: 409 });
  assert.deepEqual(await exact(target.requestId), receipt(escapedLimit));
  assert.deepEqual(await update(target.requestId, { ...next, expected: escapedLimit }), receipt(next));
  console.log(`Owner bulletin edit: two exact Unicode states round-trip in ${Buffer.byteLength(escapedEdit)} escaped JSON bytes; stale edit is refused.`);
  console.log("Owner bulletin edit: 100 title and 2000 body Unicode code points round-trip; the next code point is refused.");

  sql(`UPDATE public.business_content SET title=' '||repeat('é',100)||' ',body='' WHERE id=:'first';`);
  const inherited = { title: " " + "é".repeat(100) + " ", body: "" };
  const correctedTitle = { title: "Titre hérité corrigé", body: "" };
  const correctedBody = { title: inherited.title, body: "Texte hérité corrigé." };
  assert.deepEqual(await update(first.requestId, { ...correctedBody, expected: inherited }), receipt(correctedBody, first.requestId));
  assert.equal((await request(feed)).find(post => post.id === first.requestId)?.title, inherited.title);
  await update(first.requestId, { ...inherited, expected: correctedBody }, owner, { status: 400 });
  sql(`UPDATE public.business_content SET body='' WHERE id=:'first';`);
  assert.deepEqual(await update(first.requestId, { ...correctedTitle, expected: inherited }), receipt(correctedTitle, first.requestId));
  assert.equal((await request(feed)).find(post => post.id === first.requestId)?.body, "");
  assert.deepEqual(await update(first.requestId, { title: first.title, body: first.body, expected: correctedTitle }),
    receipt({ title: first.title, body: first.body }, first.requestId));
  console.log("QMAPS owner bulletin edit preserves unchanged inherited title and body in exact receipts and the public feed.");

  const concurrent = [{ title: "Version A", body: "Texte A" }, { title: "Version B", body: "Texte B" }];
  const response = await Promise.allSettled(concurrent.map((candidate, i) =>
    update(target.requestId, { ...candidate, expected: next }, owner, { browser: i === 0 })));
  assert.equal(response.filter(result => result.status === "fulfilled").length, 1, "Exactly one concurrent edit succeeds");
  const winner = response.findIndex(result => result.status === "fulfilled");
  assert.deepEqual(response[winner].value, receipt(concurrent[winner]));
  assert.match(response[1 - winner].reason.message, /409 !== 200/);
  assert.deepEqual(await exact(target.requestId), receipt(concurrent[winner]));

  assert.deepEqual(await request(withdrawal, { member: owner, method: "DELETE", privateReceipt: true }),
    { id: target.requestId, placeId: place.id, status: "withdrawn" });
  const afterWithdrawal = rows();
  await exact(target.requestId, owner, { status: 404 });
  await update(target.requestId, { ...next, expected: concurrent[winner] }, owner, { status: 404 });
  assert.deepEqual(rows(), afterWithdrawal);
  assert.deepEqual((await request(feed)).map(row => row.id), [first.requestId]);

  // Keep the listing locked until PostgreSQL confirms that the edit is waiting
  // on this exact transfer. Slow scheduling must not release the lock early.
  async function waitForActivity(check) {
    const deadline = performance.now() + 7_000;
    while (performance.now() < deadline) {
      const result = check();
      if (result) return result;
      await delay(50);
    }
    return null;
  }
  const transferName = "qmaps_post_edit_transfer_" + randomUUID().replaceAll("-", "");
  const transfer = promisify(execFile)("docker", [
    "exec", "-i", "-e", `PGAPPNAME=${transferName}`, dbContainer,
    "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1", "-v", `listing=${place.id}`,
    "-v", `next_owner=${noTermsOwner.user_id}`, "-f", "-",
  ], { timeout: 25_000 });
  const transferResult = transfer.then(() => null, error => error);
  const { stdin } = transfer.child;
  let inputError;
  stdin.on("error", error => { inputError = error; });
  const editController = new AbortController();
  const firstContent = { title: first.title, body: first.body };
  let formerOwner, publication;
  let commit = false;
  try {
    stdin.write(
      "BEGIN;\nSET LOCAL lock_timeout='7s';\nSET LOCAL idle_in_transaction_session_timeout='12s';\n" +
      // The approval routine locks the listing FOR UPDATE before changing its owner.
      "SELECT id FROM public.businesses WHERE id=:'listing' FOR UPDATE;\n" +
      "UPDATE public.businesses SET owner_user_id=:'next_owner' WHERE id=:'listing';\n",
    );
    const transferPid = await waitForActivity(() => Number(sql(`
      SELECT pid FROM pg_stat_activity
      WHERE application_name='${transferName}' AND state='idle in transaction'
        AND query LIKE 'UPDATE public.businesses SET owner_user_id=%';`).trim()));
    assert.ok(Number.isSafeInteger(transferPid) && transferPid > 0, "Transfer must hold the listing lock");

    formerOwner = update(first.requestId, { ...next, expected: firstContent }, owner, {
      status: 404, signal: AbortSignal.any([editController.signal, AbortSignal.timeout(10_000)]),
    }).then(() => null, error => error);
    const blocked = await waitForActivity(() => sql(`
      SELECT EXISTS (SELECT 1 FROM pg_stat_activity
      WHERE wait_event_type='Lock'
        AND query LIKE 'SELECT * FROM public.qmaps_edit_owned_post_content_guarded(%'
        AND ${transferPid} = ANY (pg_blocking_pids(pid)));`).trim() === "t");
    assert.ok(blocked, "Edit must wait for the listing lock before confirming the current owner");
    publication = request(scoped(feed, owner), {
      member: owner, method: "POST", data: { ...next, requestId: randomUUID() }, status: 403,
      signal: AbortSignal.any([editController.signal, AbortSignal.timeout(10_000)]),
    }).then(() => null, error => error);
    const inserting = await waitForActivity(() => sql(`
      SELECT EXISTS (SELECT 1 FROM pg_stat_activity
      WHERE datname=current_database() AND wait_event_type='Lock'
        AND query LIKE 'INSERT INTO public.business_content(%');`).trim() === "t");
    assert.ok(inserting, "The new post must reach its FK check while the transfer is still pending");
    commit = true;
  } finally {
    if (!commit) editController.abort();
    stdin.end(commit ? "COMMIT;\n" : "ROLLBACK;\n");
    const [transferError, editError, publicationError] = await Promise.all([transferResult, formerOwner, publication]);
    if (commit) {
      assert.ifError(inputError);
      assert.ifError(transferError);
      assert.ifError(editError);
      assert.ifError(publicationError);
    }
  }
  await exact(first.requestId, owner, { status: 404 });
  assert.equal((await catalogue(owner)).some(row => row.id === place.id), false);
  assert.equal((await catalogue(noTermsOwner)).find(row => row.id === place.id)?.owner_post_edit_available, true);
  assert.equal((await request("me/publication-terms", { member: noTermsOwner })).accepted, false);
  assert.deepEqual(await exact(first.requestId, noTermsOwner), receipt(firstContent, first.requestId));
  await update(first.requestId, { ...next, expected: firstContent }, noTermsOwner, { status: 403 });
  assert.deepEqual(rows(), afterWithdrawal, "Ownership and term refusals must not touch the other post");
  console.log("QMAPS edits: exact active-owner content, current-owner lock, stale guard, preserved row identity, public projection and withdrawal.");
}
