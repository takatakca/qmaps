import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

export async function verifyOwnedPostWithdrawal({ localApi, dbContainer, owner, observer, noTermsOwner, otherListing, fixtureSql }) {
  const origin = new URL(localApi);
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname), "Use a disposable loopback API");
  async function request(path, { member, method = "GET", body, status = 200, receipt = false,
    browser = true, browserOrigin = "https://qmaps.ca" } = {}) {
    const response = await fetch(new URL(`/v1/${browser ? "browser/" : ""}${path}`, origin), {
      method, redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: {
        ...(browser && { Origin: browserOrigin }),
        ...(member && (browser ? { Cookie: `__Host-qmaps_session=${member.token}` } : { Authorization: `Bearer ${member.token}` })),
        ...(body !== undefined && { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.equal(response.status, status, `${method} ${path}`);
    if (receipt) assert.deepEqual(response.headers.get("cache-control")?.split(",").map(v => v.trim()).sort(), ["no-store", "private"]);
    return response.json();
  }

  const place = await request("places", { member: owner, method: "POST", status: 201,
    body: { name: "Publications de retrait de recette", city: "Québec", address: "Adresse de recette" } });
  const feed = `places/${place.id}/posts`;
  const scoped = (path, member) => `${path}?${new URLSearchParams({ account: member.user_id })}`;
  const publication = { requestId: randomUUID(), title: "Annonce à retirer", body: "Un texte privé après le retrait." };
  const remaining = { requestId: randomUUID(), title: "Annonce suivante", body: "Cette annonce reste publique." };
  const action = randomUUID();
  const receiptPath = (id, listing = place.id) => `places/${listing}/posts/${id}`;
  const exact = (id, member = owner, options = {}) =>
    request(scoped(receiptPath(id), member), { member, receipt: true, ...options });
  const expected = (id, status) => ({ id, placeId: place.id, status });
  const write = (body, status = 201, member = owner) => request(scoped(feed, member), { member, body, method: "POST", status });
  const sql = (statement) => fixtureSql({ listing: place.id, post: publication.requestId, action, next_owner: noTermsOwner.user_id }, statement);
  await write(publication);
  await write(remaining);
  assert.deepEqual((await request(feed)).map(row => row.id).sort(), [publication.requestId, remaining.requestId].sort());

  // Start with the exact owner's GET so the pre-feature server fails here, even
  // though both POST transactions and the public listing already succeeded.
  assert.deepEqual(await exact(publication.requestId), expected(publication.requestId, "published"));
  assert.deepEqual(await exact(publication.requestId, owner, { browser: false }), expected(publication.requestId, "published"));
  const catalogue = (member) => request(scoped("me/places", member), { member });
  assert.equal((await catalogue(owner)).find(row => row.id === place.id)?.owner_post_withdrawal_available, true);
  sql(`DO $grants$
       DECLARE signature text;
       BEGIN
         FOREACH signature IN ARRAY ARRAY['public.qmaps_read_owned_post(uuid,uuid)','public.qmaps_withdraw_owned_post(uuid,uuid)'] LOOP
           IF NOT has_function_privilege('authenticated',signature,'EXECUTE')
             OR has_function_privilege('anon',signature,'EXECUTE')
             OR has_function_privilege('qmaps_gateway',signature,'EXECUTE') THEN
             RAISE EXCEPTION 'Owner post function has incorrect grants';
           END IF;
         END LOOP;
       END
       $grants$;`);

  sql(`INSERT INTO public.business_content (id,business_id,kind,title,body,link_url,is_published)
       VALUES (:'action',:'listing','action','Action inchangée','Ne pas retirer','https://example.invalid/book',true);`);
  const rawPost = () => JSON.parse(sql("SELECT to_jsonb(c) FROM public.business_content c WHERE id=:'post';").trim());
  const original = rawPost();
  assert.equal(original.is_published, true);
  await exact(publication.requestId, owner, { method: "DELETE", status: 403, browserOrigin: "https://example.invalid" });

  for (const method of ["GET", "DELETE"]) {
    const bound = scoped(receiptPath(publication.requestId), owner);
    await request(bound, { method, status: 401, receipt: true });
    await request(bound, { member: observer, method, status: 409, receipt: true });
    for (const malformed of [receiptPath(publication.requestId), bound + "&account=" + owner.user_id,
      receiptPath(publication.requestId) + "?account=invalid"]) {
      await request(malformed, { member: owner, method, status: 400, receipt: true });
    }
    await exact(publication.requestId, observer, { method, status: 404 });
    await exact(action, owner, { method, status: 404 });
    await exact(randomUUID(), owner, { method, status: 404 });
    await request(scoped(receiptPath(publication.requestId, otherListing.id), owner), { member: owner, method, status: 404, receipt: true });
  }

  sql("UPDATE public.businesses SET is_active=false WHERE id=:'listing';");
  assert.equal((await catalogue(owner)).find(row => row.id === place.id)?.owner_post_withdrawal_available, false);
  await exact(publication.requestId, owner, { status: 404 });
  await exact(publication.requestId, owner, { method: "DELETE", status: 404 });
  sql("UPDATE public.businesses SET is_active=true WHERE id=:'listing';");
  assert.deepEqual(rawPost(), original, "Rejected withdrawals must not change the original content");

  const withdrawal = expected(publication.requestId, "withdrawn");
  assert.deepEqual(await Promise.all([
    exact(publication.requestId, owner, { method: "DELETE" }),
    exact(publication.requestId, owner, { method: "DELETE", browser: false }),
  ]), [withdrawal, withdrawal]);
  assert.deepEqual(await exact(publication.requestId), withdrawal, "The exact read serves as a receipt without a second DELETE");
  assert.deepEqual(rawPost(), { ...original, is_published: false }, "Only the public flag changed, with the UUID retained");
  const publicPosts = await request(feed, { browser: false });
  assert.deepEqual(publicPosts.map(row => row.id), [remaining.requestId]);
  assert.deepEqual(await request(feed), publicPosts);
  await write(publication, 409);
  await write({ ...publication, body: "Un texte différent." }, 409);
  assert.deepEqual(await request(feed), publicPosts, "Publication retries must not restore a withdrawn post");
  assert.deepEqual((await request(`places/${place.id}`)).storefront_action,
    { title: "Action inchangée", body: "Ne pas retirer", link_url: "https://example.invalid/book" });

  // Hold the listing transfer open and ensure the former owner's DELETE is
  // actually waiting for that row. It must recheck the grant after commit.
  async function waitForActivity(where) {
    for (let attempt = 0; attempt < 40; attempt++) {
      if (sql(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE ${where});`).trim() === "t") return true;
      await delay(50);
    }
    return false;
  }
  const transfer = new Promise(resolve => {
    const child = execFile("docker", ["exec", "-i", "-e", "PGAPPNAME=qmaps_post_transfer_qa", dbContainer,
      "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1", "-v", `listing=${place.id}`,
      "-v", `next_owner=${noTermsOwner.user_id}`, "-f", "-"], { timeout: 10_000 }, resolve);
    child.stdin.end(`BEGIN;
      UPDATE public.businesses SET owner_user_id=:'next_owner' WHERE id=:'listing';
      SELECT pg_sleep(3);
      COMMIT;
    `);
  });
  assert.ok(await waitForActivity("application_name='qmaps_post_transfer_qa' AND wait_event='PgSleep'"), "Transfer did not acquire the listing lock");
  const formerOwner = exact(remaining.requestId, owner, { method: "DELETE", status: 404 }).then(() => null, error => error);
  const waited = await waitForActivity("wait_event_type='Lock' AND query LIKE 'SELECT * FROM public.qmaps_withdraw_owned_post(%'");
  const [transferError, withdrawalError] = await Promise.all([transfer, formerOwner]);
  assert.ifError(transferError);
  assert.ifError(withdrawalError);
  assert.ok(waited, "Withdrawal did not wait for the competing transfer before checking the grant");
  assert.equal((await catalogue(owner)).some(row => row.id === place.id), false);
  await exact(remaining.requestId, owner, { status: 404 });
  await exact(remaining.requestId, owner, { method: "DELETE", status: 404 });
  assert.equal((await request("me/publication-terms", { member: noTermsOwner })).accepted, false);
  await write({ ...remaining, requestId: randomUUID() }, 403, noTermsOwner);
  assert.deepEqual(await exact(remaining.requestId, noTermsOwner), expected(remaining.requestId, "published"));
  assert.deepEqual(await exact(remaining.requestId, noTermsOwner, { method: "DELETE" }), expected(remaining.requestId, "withdrawn"));
  assert.deepEqual(await exact(remaining.requestId, noTermsOwner), expected(remaining.requestId, "withdrawn"));
  assert.deepEqual(await request(feed), []);
  console.log("QMAPS withdrawal: exact owner receipts, active and transferred grants, idempotence, retained content, no publication terms required.");
}
