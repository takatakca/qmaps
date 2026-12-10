import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

export async function verifyPublicReviewTotals({ localApi, dbContainer, fixtureSql }) {
  const origin = new URL(localApi);
  assert.ok(origin.protocol === "http:" && origin.hostname === "127.0.0.1", "Use the disposable loopback API");
  const source = randomUUID(), target = randomUUID(), imported = randomUUID(), label = "Recette notes publiques " + source;
  const id = { visible: randomUUID(), trusted: randomUUID(), hidden: randomUUID(), pending: randomUUID(), imported: randomUUID() };
  const user = Object.fromEntries(Object.keys(id).map(k => [k, randomUUID()]));
  const sql = text => fixtureSql({ source, target, imported, label,
    ...Object.fromEntries(Object.entries(id).map(([k, v]) => [`id_${k}`, v])),
    ...Object.fromEntries(Object.entries(user).map(([k, v]) => [`user_${k}`, v])),
  }, text);
  async function guest(path) {
    const res = await fetch(new URL(path, origin), { redirect: "error", signal: AbortSignal.timeout(10_000) });
    assert.equal(res.status, 200, path);
    return res.json();
  }
  const metrics = data => [Number(data.avg_rating), data.reviews_count];
  async function check(business, expected) {
    for (const path of [`/v1/places/${business}`, `/v1/browser/places/${business}`, `/v1/browser/directory/${business}`]) {
      const item = await guest(path);
      assert.equal(item.id, business);
      assert.deepEqual(metrics(item), expected, path);
    }
  }
  async function eligible() {
    const qs = new URLSearchParams({ q: label, rating: "4.5", sort: "rating", limit: "5" });
    const results = await guest("/v1/browser/directory/results?" + qs);
    return results.items.map(row => row.id);
  }
  async function feed(business, expected) {
    const rows = await guest(`/v1/browser/places/${business}/reviews`);
    assert.deepEqual(rows.map(row => row.id).sort(), [...expected].sort());
  }

  sql(`INSERT INTO public.businesses (id,name,city,address,avg_rating,reviews_count,updated_at) VALUES
      (:'source',:'label','Montréal','Recette',0,0,'2026-01-01T00:00:00Z'),
      (:'target','Autre fiche de notes','Montréal','Recette',0,0,'2026-01-01T00:00:00Z'),
      (:'imported','Fiche importée avec note antérieure','Montréal','Recette',4.25,23,'2026-01-01T00:00:00Z');
    INSERT INTO auth.users(id) VALUES (:'user_visible'),(:'user_trusted'),(:'user_hidden'),(:'user_pending'),(:'user_imported');
    INSERT INTO public.reviews(id,business_id,user_id,rating,moderation_status) VALUES
      (:'id_visible',:'source',:'user_visible',5,'visible'),
      (:'id_trusted',:'source',:'user_trusted',4,'trusted'),
      (:'id_hidden',:'source',:'user_hidden',1,'hidden'),
      (:'id_pending',:'source',:'user_pending',2,'needs_review');`);
  await feed(source, [id.visible, id.trusted]);
  await check(source, [4.5, 2]);
  assert.equal(sql(`SELECT NOT EXISTS (
    SELECT 1 FROM (VALUES ('anon'),('authenticated'),('qmaps_gateway'),('service_role')) r(role_name)
    WHERE has_function_privilege(r.role_name,'qmaps_private.qmaps_public_review_totals(uuid)','EXECUTE')
      OR has_function_privilege(r.role_name,'public.refresh_business_rating()','EXECUTE')
  );`).trim(), "t", "Application roles may not call the internal rating functions directly");
  assert.deepEqual(await eligible(), [source], "A nonpublic review cannot exclude the exact listing from the public rating filter");
  await check(imported, [4.25, 23]);
  sql(`INSERT INTO public.reviews(id,business_id,user_id,rating,moderation_status)
    VALUES (:'id_imported',:'imported',:'user_imported',1,'hidden');`);
  await check(imported, [4.25, 23]);
  assert.equal(sql(`SELECT updated_at='2026-01-01T00:00:00Z'::timestamptz FROM public.businesses WHERE id=:'imported';`).trim(), "t");
  await feed(imported, []);

  sql(`UPDATE public.reviews SET moderation_status='hidden' WHERE id=:'id_visible';`);
  await check(source, [4, 1]);
  await feed(source, [id.trusted]);
  assert.deepEqual(await eligible(), [], "Hiding a published review also changes the directory filter");
  const editedAt = () => sql("SELECT updated_at FROM public.businesses WHERE id=:'source';").trim();
  const beforeHiddenEdit = editedAt();
  sql(`UPDATE public.reviews SET rating=3,body='Texte hors du flux public' WHERE id=:'id_visible';
    UPDATE public.reviews SET body='Modification sans changement de note' WHERE id=:'id_trusted';`);
  await check(source, [4, 1]);
  assert.equal(editedAt(), beforeHiddenEdit, "Edits that do not change a public contribution do not churn the listing");
  sql(`UPDATE public.reviews SET moderation_status='trusted' WHERE id=:'id_pending';`);
  await check(source, [3, 2]);
  await feed(source, [id.trusted, id.pending]);
  sql(`UPDATE public.reviews SET business_id=:'target' WHERE id=:'id_trusted';`);
  await check(source, [2, 1]);
  await check(target, [4, 1]);
  sql(`DELETE FROM public.reviews WHERE id IN (:'id_trusted',:'id_pending');`);
  await check(source, [0, 0]);
  await check(target, [0, 0]);
  await feed(source, []);
  await feed(target, []);
  assert.equal(sql(`SELECT count(*) FROM public.reviews WHERE business_id=:'source' AND moderation_status='hidden';`).trim(), "2");

  function insertInTransaction(name, member, value, held = false) {
    let child;
    const complete = new Promise(resolve => {
      child = execFile("docker", ["exec", "-i", "-e", "PGAPPNAME=" + name, dbContainer,
        "psql", "-XqAt", "-U", "postgres", "-d", "qmaps", "-v", "ON_ERROR_STOP=1",
        "-v", `source=${source}`, "-v", `reviewer=${member}`, "-v", `rating=${value}`, "-f", "-"],
        { timeout: 20_000 }, resolve);
      child.stdin.on("error", () => {}); // A psql failure is returned by complete.
      child.stdin.write(`BEGIN;
        INSERT INTO public.reviews (business_id,user_id,rating) VALUES (:'source',:'reviewer',:'rating');\n`);
    });
    const commit = () => child.stdin.end("COMMIT;\n");
    if (!held) commit();
    return { commit, complete };
  }
  async function waitForActivity(name, eventColumn, value) {
    for (let attempt = 0; attempt < 55; attempt++) {
      const rows = fixtureSql({ name, value }, `SELECT EXISTS (SELECT 1 FROM pg_stat_activity
        WHERE application_name=:'name' AND ${eventColumn}=:'value');`);
      if (rows.trim() === "t") return true;
      await delay(35);
    }
    return false;
  }
  const name = "qmaps_public_rating_" + source.slice(0, 8);
  const first = insertInTransaction(name + "_first", user.trusted, 5, true);
  let firstHeld, second, secondWaited;
  try {
    firstHeld = await waitForActivity(name + "_first", "state", "idle in transaction");
    second = insertInTransaction(name + "_second", user.pending, 1);
    secondWaited = await waitForActivity(name + "_second", "wait_event_type", "Lock");
  } finally {
    first.commit();
  }
  for (const error of await Promise.all([first.complete, second?.complete])) assert.ifError(error);
  assert.ok(firstHeld && secondWaited, "The two synthetic review writes must compete on the same listing");
  await check(source, [3, 2]);
  console.log("QMAPS public review totals: moderation, directory filters, moves, concurrent inserts, last public deletion and import preservation.");
}
