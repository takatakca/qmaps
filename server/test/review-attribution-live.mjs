import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

// Hold a real attribution decision open until PostgreSQL confirms the
// customer's review is waiting on that exact transaction.
export async function verifyReviewAttribution({ localApi, owner, successor, admin, fixtureSql, startSql }) {
  assert.equal(new URL(localApi).hostname, "127.0.0.1");
  for (const claim of [true, false]) {
    const variables = { place: randomUUID(), request: randomUUID(), author: successor.user_id,
      owner: owner.user_id, reviewer: admin.user_id };
    const sql = statement => fixtureSql(variables, statement).trim();
    sql(`INSERT INTO public.businesses(id,name,address,city,status,is_active,is_claimed,owner_user_id)
      VALUES (:'place','Café des jardins','Rue des jardins','Québec','open',true,
        ${claim ? "false,NULL" : "true,:'owner'"});`);
    if (claim) {
      sql(`INSERT INTO public.business_claim_requests(id,business_id,user_id,status,contact_name,business_email)
        VALUES (:'request',:'place',:'author','pending','Recette','avis@example.invalid');`);
    } else {
      sql(`INSERT INTO public.business_owner_transfer_requests
        (id,business_id,current_owner_user_id,requested_owner_user_id,status)
        VALUES (:'request',:'place',:'owner',:'author','pending');`);
    }
    const path = (claim ? "/v1/browser/" : "/v1/") + "places/" + variables.place + "/reviews?account=" + variables.author;
    const submit = async (body, rating, expected) => {
      const res = await fetch(localApi + path, {
        method: "PUT", signal: AbortSignal.timeout(10_000), redirect: "error",
        headers: { "Content-Type": "application/json", ...(claim
          ? { Origin: "https://qmaps.ca", Cookie: "__Host-qmaps_session=" + successor.token }
          : { Authorization: "Bearer " + successor.token }) },
        body: JSON.stringify({ rating, body }),
      });
      assert.equal(res.status, expected);
      assert.match(res.headers.get("cache-control"), /no-store/);
      const receipt = await res.json();
      if (expected === 403) assert.deepEqual(receipt, { error: "Un propriétaire ne peut pas évaluer son commerce" });
      else assert.ok(receipt.id);
    };
    const snapshot = () => sql(`SELECT b.avg_rating,b.reviews_count,r.id,r.rating,r.body,r.updated_at
      FROM public.businesses b LEFT JOIN public.reviews r ON r.business_id=b.id WHERE b.id=:'place';`);

    // A rolled back decision lets the original submission through. Try the
    // same decision again with a body-only edit (no rating rollup to wait on).
    for (const approve of [false, true]) {
      const before = snapshot();
      const application = "qmaps_review_" + randomUUID();
      const operation = startSql(application, variables);
      const decision = operation.then(result => ({ result }), error => ({ error }));
      const { stdin } = operation.child;
      let inputError, pending, blocked = false;
      stdin.on("error", error => { inputError = error; });
      const decide = claim
        ? `SELECT status FROM public.qmaps_decide_reviewed_place_claim(:'request','approve',NULL,
            (SELECT "reviewVersion" FROM public.qmaps_reviewable_place_claims(:'request')));`
        : `SELECT status FROM public.qmaps_decide_standalone_owner_transfer(
            :'request',:'place',:'owner',:'author','approved',NULL);`;
      try {
        stdin.write(`BEGIN;
          SET LOCAL idle_in_transaction_session_timeout='15s';
          SET LOCAL ROLE authenticated;
          SELECT set_config('qmaps.user_id',:'reviewer',true);
          ${decide}\n`);
        const deadline = performance.now() + 7000;
        while (performance.now() < deadline) {
          const state = fixtureSql({ application }, `SELECT CASE WHEN EXISTS (
              SELECT 1 FROM pg_stat_activity w WHERE w.wait_event_type='Lock'
                AND w.query LIKE 'INSERT INTO public.reviews%' AND d.pid=ANY(pg_blocking_pids(w.pid)))
            THEN 'blocked' ELSE 'ready' END
            FROM pg_stat_activity d WHERE d.application_name=:'application'
              AND d.state='idle in transaction' AND d.query LIKE 'SELECT status FROM public.qmaps_decide_%';`).trim();
          if (state === "blocked") { blocked = true; break; }
          if (state === "ready" && !pending) {
            pending = submit(approve ? "Texte modifié" : "Avis initial", 4, approve ? 403 : 200)
              .then(() => ({}), error => ({ error }));
          }
          await delay(50);
        }
      } finally {
        stdin.end(approve && blocked ? "COMMIT;\n" : "ROLLBACK;\n");
        const [result, review] = await Promise.all([decision, pending]);
        assert.ifError(inputError);
        assert.ifError(result.error);
        assert.match(result.result.stdout, /^approved$/m);
        assert.ifError(review?.error);
        assert.ok(blocked, "Review must wait for the ownership decision");
      }
      if (approve) assert.equal(snapshot(), before, "A refused edit must preserve the review and public totals");
      else assert.match(snapshot(), /^4(?:\.0+)?\|1\|[^|]+\|4\|Avis initial\|/);
      const mine = await fetch(localApi + path.replace("reviews?", "reviews/mine?"), {
        headers: claim ? { Cookie: "__Host-qmaps_session=" + successor.token }
          : { Authorization: "Bearer " + successor.token },
        signal: AbortSignal.timeout(10_000), redirect: "error",
      });
      assert.equal(mine.status, 200);
      assert.equal(mine.headers.get("cache-control"), "private, no-store");
      const receipt = await mine.json();
      assert.equal(receipt.review.body, "Avis initial");
      assert.equal(receipt.isOwner, approve ? true : undefined);
    }
    await submit("Autre note", 2, 403);
  }
  console.log("Reviews: claim and transfer writers wait, rollback accepts the review, approval preserves it.");
}
