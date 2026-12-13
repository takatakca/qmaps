import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export function listingReceiptFixtures() {
  return Object.fromEntries(["hidden_place", "dismissed_place", "historical_place", "rollback_place",
    "hide_report", "dismiss_report", "historical_report", "rollback_report"].map(key => [key, randomUUID()]));
}

export async function verifyListingReportReceipts({ localApi, admin, otherAdmin, reporter, fixtureSql,
  ids = listingReceiptFixtures(), phase = "candidate", seed = true }) {
  const origin = new URL(localApi);
  assert.ok(origin.protocol === "http:" && ["127.0.0.1", "localhost"].includes(origin.hostname), "Disposable local API required");
  const account = (path, actor) => `${path}?${new URLSearchParams({ account: actor.user_id })}`;
  const action = (id, type) => `console/listing-reports/${id}/${type}`;
  const receiptPath = id => action(id, "receipt");
  const sql = statement => fixtureSql({ ...ids, admin: admin.user_id, reporter: reporter.user_id }, statement);
  async function send(path, { actor, method = "GET", status = 200, browser = true, privateCache = false } = {}) {
    const response = await fetch(new URL(`/v1/${browser ? "browser/" : ""}${path}`, origin), {
      method, redirect: "error", signal: AbortSignal.timeout(10_000), headers: {
        ...(browser && { Origin: "https://qmaps.ca" }),
        ...(actor && (browser ? { Cookie: `__Host-qmaps_session=${actor.token}` } : { Authorization: `Bearer ${actor.token}` })),
      },
    });
    assert.equal(response.status, status, `${method} ${path} (browser=${browser})`);
    if (privateCache) assert.equal(response.headers.get("cache-control"), "private, no-store");
    if (status === 204) return assert.equal(await response.text(), "", "The existing moderation POST remains bodyless");
    const body = await response.json();
    if (status >= 400) assert.deepEqual(Object.keys(body), ["error"]);
    return body;
  }
  const moderate = (id, type, actor = admin, status = 204, browser = true) =>
    send(account(action(id, type), actor), { actor, method: "POST", status, browser });
  const receipt = (id, actor = admin, status = 200, browser = true) =>
    send(account(receiptPath(id), actor), { actor, status, browser, privateCache: phase !== "baseline" && phase !== "rollback" });
  const overview = () => send(account("console", admin), { actor: admin });
  const readEvidence = () => sql(`SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.report_id,r.reviewed_at),'[]')::text
    FROM qmaps_private.listing_report_receipts r WHERE r.report_id IN (:'hide_report',:'dismiss_report',:'historical_report',:'rollback_report');`).trim();
  if (seed) {
    sql(`INSERT INTO public.businesses(id,name,address,city) VALUES
      (:'hidden_place','Fiche recette à masquer','Fictif','Québec'),
      (:'dismissed_place','Fiche recette à conserver','Fictif','Québec'),
      (:'historical_place','Fiche recette historique','Fictif','Québec'),
      (:'rollback_place','Fiche recette de retour arrière','Fictif','Québec');
      INSERT INTO public.reports(id,reporter_user_id,target_type,target_id,reason,details) VALUES
        (:'hide_report',:'reporter','business',:'hidden_place','other','Signalement de recette exactement identifié'),
        (:'dismiss_report',:'reporter','business',:'dismissed_place','other','Signalement de recette distinct'),
        (:'historical_report',:'reporter','business',:'historical_place','other','Signalement historique de recette'),
        (:'rollback_report',:'reporter','business',:'rollback_place','other','Signalement pour vérifier le POST historique');`);
    if (phase === "candidate") sql(`UPDATE public.reports SET status='resolved',reviewed_by=:'admin',reviewed_at='2026-12-01T00:00:00Z'
      WHERE id=:'historical_report'; UPDATE public.businesses SET is_active=false WHERE id=:'historical_place';`);
  }
  if (phase === "baseline") {
    assert.equal((await overview()).listing_report_receipt_available, undefined);
    await moderate(ids.historical_report, "hide");
    await receipt(ids.historical_report, admin, 404);
    await receipt(ids.historical_report, admin, 404, false);
    console.log("Baseline: exact moderation POST is still 204, neither alias has a durable receipt route.");
    return;
  }
  if (phase === "rollback") {
    assert.equal((await overview()).listing_report_receipt_available, undefined);
    await receipt(ids.hide_report, admin, 404);
    await moderate(ids.rollback_report, "dismiss");
    assert.equal(JSON.parse(readEvidence()).length, 4);
    assert.equal((await send(`directory/${ids.rollback_place}`)).id, ids.rollback_place);
    console.log("Legacy API still decides with 204 on the migrated database, attaches durable evidence, and does not advertise the new read.");
    return;
  }
  if (phase === "return") {
    const proof = await receipt(ids.rollback_report);
    assert.equal(proof.account, admin.user_id);
    assert.equal(proof.reportId, ids.rollback_report);
    assert.equal(proof.decision, "dismiss");
    await receipt(ids.rollback_report, otherAdmin, 404);
    console.log("The candidate rereads the exact receipt written by the compatible legacy POST after rollback.");
    return;
  }

  assert.equal((await overview()).listing_report_receipt_available, true);
  await send("console", { actor: reporter, status: 403 });
  await receipt(ids.historical_report, admin, 404);
  await receipt(ids.hide_report, admin, 404);
  await send(account(receiptPath(ids.hide_report), admin), { status: 401, privateCache: true });
  await receipt(ids.hide_report, reporter, 403);
  await send(receiptPath(ids.hide_report), { actor: admin, status: 400, privateCache: true });
  await send(account(receiptPath(ids.hide_report), admin) + `&account=${admin.user_id}`, { actor: admin, status: 400, privateCache: true });
  await send(account(receiptPath(ids.hide_report), otherAdmin), { actor: admin, status: 409, privateCache: true });
  assert.deepEqual(JSON.parse(readEvidence()), []);

  sql(`CREATE FUNCTION qmaps_private.qmaps_qa_refuse_listing_receipt() RETURNS trigger LANGUAGE plpgsql AS $fixture$
    BEGIN RAISE EXCEPTION 'Synthetic receipt store unavailable'; END
    $fixture$;
    CREATE TRIGGER qmaps_qa_receipt_failure BEFORE INSERT ON qmaps_private.listing_report_receipts
    FOR EACH ROW WHEN (NEW.report_id=:'rollback_report'::uuid) EXECUTE FUNCTION qmaps_private.qmaps_qa_refuse_listing_receipt();`);
  try {
    await moderate(ids.rollback_report, "hide", admin, 500);
    await receipt(ids.rollback_report, admin, 404);
    assert.equal((await send(`directory/${ids.rollback_place}`)).id, ids.rollback_place);
    assert.equal(sql("SELECT status FROM public.reports WHERE id=:'rollback_report';").trim(), "open");
  } finally {
    sql(`DROP TRIGGER qmaps_qa_receipt_failure ON qmaps_private.listing_report_receipts;
      DROP FUNCTION qmaps_private.qmaps_qa_refuse_listing_receipt();`);
  }

  await moderate(ids.hide_report, "hide");
  await moderate(ids.dismiss_report, "dismiss", otherAdmin, 204, false);
  const snapshot = readEvidence();
  assert.equal(JSON.parse(snapshot).length, 2);
  for (const [id, actor, other, decision] of [[ids.hide_report, admin, otherAdmin, "hide"],
    [ids.dismiss_report, otherAdmin, admin, "dismiss"]]) {
    const saved = await receipt(id, actor);
    assert.ok(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(saved.reviewedAt));
    assert.deepEqual(saved, { account: actor.user_id, reportId: id, decision, reviewedAt: saved.reviewedAt });
    assert.deepEqual(await receipt(id, actor, 200, false), saved);
    await receipt(id, other, 404);
    await receipt(id, reporter, 403);
  }
  await receipt(ids.historical_report, admin, 404);
  await moderate(ids.hide_report, "dismiss", admin, 409);
  await moderate(ids.dismiss_report, "hide", otherAdmin, 409);
  await send(`directory/${ids.hidden_place}`, { status: 404 });
  assert.equal((await send(`directory/${ids.dismissed_place}`)).id, ids.dismissed_place);
  assert.equal(readEvidence(), snapshot, "Reading a receipt or retrying settled decisions cannot change evidence");

  const savedReceipt = await receipt(ids.hide_report);
  const moderationWriter = "public.qmaps_moderate_listing(uuid,text)";
  sql(`REVOKE EXECUTE ON FUNCTION ${moderationWriter} FROM authenticated;`);
  try {
    assert.deepEqual(await receipt(ids.hide_report), savedReceipt);
    assert.deepEqual(await receipt(ids.hide_report, admin, 200, false), savedReceipt);
    await receipt(ids.hide_report, otherAdmin, 404);
    await receipt(ids.hide_report, reporter, 403);
    assert.equal((await overview()).listing_report_receipt_available, true);
    await send("health", { status: 503 });
    await send("health", { status: 503, browser: false });
    await moderate(ids.rollback_report, "hide", admin, 403);
  } finally {
    sql(`GRANT EXECUTE ON FUNCTION ${moderationWriter} TO authenticated;`);
  }

  const moderationReader = "public.qmaps_read_listing_report_receipt(uuid)";
  sql(`REVOKE EXECUTE ON FUNCTION ${moderationReader} FROM authenticated;`);
  try {
    assert.equal((await overview()).listing_report_receipt_available, false);
    await receipt(ids.hide_report, admin, 404);
    await receipt(ids.hide_report, admin, 404, false);
    await moderate(ids.rollback_report, "hide", admin, 503);
    await moderate(ids.rollback_report, "dismiss", admin, 503, false);
    assert.equal((await send(`directory/${ids.rollback_place}`)).id, ids.rollback_place);
    assert.equal(sql("SELECT status FROM public.reports WHERE id=:'rollback_report';").trim(), "open");
    await send("health", { status: 503 });
  } finally {
    sql(`GRANT EXECUTE ON FUNCTION ${moderationReader} TO authenticated;`);
  }
  await send("health");
  assert.deepEqual(await receipt(ids.hide_report), savedReceipt);
  assert.equal(readEvidence(), snapshot);
  console.log("QMAPS listing moderation receipts stay readable without write access; new decisions require the receipt reader.");

  sql("DELETE FROM public.user_roles WHERE user_id=:'admin' AND role='admin';");
  try { await receipt(ids.hide_report, admin, 403); }
  finally { sql("INSERT INTO public.user_roles(user_id,role) VALUES (:'admin','admin');"); }
  assert.equal((await receipt(ids.hide_report)).decision, "hide");

  // Reopening in Classic can leave the old decision metadata populated.
  // It is not current evidence until a new explicit native decision finishes.
  const originalDismissal = JSON.parse(snapshot).find(row => row.report_id === ids.dismiss_report);
  sql("UPDATE public.reports SET status='reviewing' WHERE id=:'dismiss_report';");
  await receipt(ids.dismiss_report, otherAdmin, 404);
  await receipt(ids.dismiss_report, admin, 404);
  await moderate(ids.dismiss_report, "hide");
  assert.equal((await receipt(ids.dismiss_report, admin)).decision, "hide");
  await receipt(ids.dismiss_report, otherAdmin, 404);
  await send(`directory/${ids.dismissed_place}`, { status: 404 });
  const episodes = JSON.parse(readEvidence()).filter(row => row.report_id === ids.dismiss_report);
  assert.equal(episodes.length, 2);
  assert.deepEqual(episodes.find(row => row.decision === "dismiss"), originalDismissal);
  assert.equal(episodes.find(row => row.decision === "hide")?.reviewer_id, admin.user_id);
  sql(`DO $grants$
    BEGIN
      IF NOT has_function_privilege('authenticated','public.qmaps_read_listing_report_receipt(uuid)','EXECUTE')
        OR has_function_privilege('anon','public.qmaps_read_listing_report_receipt(uuid)','EXECUTE')
        OR has_function_privilege('qmaps_gateway','public.qmaps_read_listing_report_receipt(uuid)','EXECUTE')
        OR EXISTS(SELECT 1 FROM (VALUES ('anon'),('authenticated'),('qmaps_gateway')) roles(name)
          WHERE has_any_column_privilege(roles.name,'qmaps_private.listing_report_receipts','SELECT,INSERT,UPDATE,REFERENCES')
            OR has_table_privilege(roles.name,'qmaps_private.listing_report_receipts','DELETE,TRUNCATE,TRIGGER'))
      THEN RAISE EXCEPTION 'Incorrect private listing report receipt rights'; END IF;
    END
    $grants$;`);
  console.log("QMAPS 047 reports: exact same-administrator decisions, atomic receipt, historical and reopened reports unverified until a new episode, no reads mutate evidence.");
}
