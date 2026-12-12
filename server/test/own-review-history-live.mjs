import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const demo = "a9bf0001-0000-4000-8000-000000000001";
const ordinal = value => String(value).padStart(12, "0");

export async function verifyOwnReviewHistory({ localApi, viewer, other, emptyViewer, fixtureSql,
  key = `${randomUUID().slice(0, 8)}-f048-4000-8000-`, seed = true, phase = "candidate" }) {
  const local = new URL(localApi);
  assert.ok(local.protocol === "http:" && ["127.0.0.1", "localhost"].includes(local.hostname), "Disposable local API required");
  const placeId = position => position === 23 ? demo : key + ordinal(position);
  const reviewId = position => key + ordinal(100 + position);
  const sql = statement => fixtureSql({ fixture_prefix: key, viewer: viewer.user_id, other: other.user_id, demo }, statement);
  const scoped = (path, actor) => `${path}?${new URLSearchParams({ account: actor.user_id })}`;

  async function request(path, { actor, browser = true, status = 200, privateCache = false } = {}) {
    const response = await fetch(new URL(`/v1/${browser ? "browser/" : ""}${path}`, local), {
      redirect: "error", signal: AbortSignal.timeout(10_000), headers: {
        ...(actor && (browser ? { Cookie: `__Host-qmaps_session=${actor.token}` } : { Authorization: `Bearer ${actor.token}` })),
      },
    });
    assert.equal(response.status, status, `GET ${path} (browser=${browser})`);
    assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/i);
    if (privateCache) assert.equal(response.headers.get("cache-control"), "private, no-store");
    return response.json();
  }
  const history = (actor, options) => request(scoped("me/reviews", actor), { actor, privateCache: phase === "candidate", ...options });

  if (seed) {
    sql(`INSERT INTO public.businesses(id,name,address,city,owner_user_id,is_active,status)
      SELECT (:'fixture_prefix'||lpad(n::text,12,'0'))::uuid,
        case n when 19 then repeat('é',501) when 18 then '   ' else 'Fiche avis recette '||n end,'Adresse fictive','Québec',
        case when n=24 then :'other'::uuid end,n<>26,
        case when n=25 then 'hidden' when n=22 then 'seasonal' else 'open' end
      FROM generate_series(1,27) n WHERE n<>23;
      INSERT INTO qmaps_private.publisher_blocks(viewer,publisher,label)
      VALUES (:'viewer',:'other','Éditeur bloqué de recette') ON CONFLICT(viewer,publisher) DO NOTHING;
      INSERT INTO public.reviews(id,business_id,user_id,rating,body,moderation_status,hidden_reason,owner_reply,owner_replied_at,created_at,updated_at)
      SELECT (:'fixture_prefix'||lpad((100+n)::text,12,'0'))::uuid,
        case when n=23 then :'demo'::uuid else (:'fixture_prefix'||lpad(n::text,12,'0'))::uuid end,
        :'viewer',case when n=25 then 1 else 5 end,
        case n when 27 then repeat('🍁',4001) when 21 then null when 20 then repeat('é',4000) else 'Texte de recette '||n end,
        case n when 27 then 'trusted' when 26 then 'hidden' when 25 then 'needs_review' else 'visible' end,
        'Note de modération privée','Réponse de commerce privée pour cet historique','2026-02-01T00:00:00Z',
        '2026-01-01T00:00:00Z'::timestamptz + least(n,26)*interval '1 day', '2026-02-02T00:00:00Z'
      FROM generate_series(1,27) n;
      INSERT INTO public.reviews(id,business_id,user_id,rating,body,created_at,updated_at) VALUES
        ((:'fixture_prefix'||'000000000201')::uuid,(:'fixture_prefix'||'000000000027')::uuid,:'other',3,'Autre compte de recette',
          '2026-02-03T00:00:00Z','2026-02-03T00:00:00Z');`);
  }

  const stableRows = () => sql(`SELECT md5(coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.id)::text,''))
    FROM public.reviews r WHERE r.id::text LIKE :'fixture_prefix'||'%';`).trim();
  const before = stableRows();
  if (phase !== "candidate") {
    for (const browser of [false, true]) {
      assert.equal((await request("me", { actor: viewer, browser })).own_review_history_available, undefined);
      await history(viewer, { browser, status: 404 });
      const existing = await request(scoped(`places/${placeId(27)}/reviews/mine`, viewer), { actor: viewer, browser });
      assert.equal(existing.review.id, reviewId(27));
    }
    assert.equal(stableRows(), before);
    console.log(`${phase}: both old API aliases have no history route, but the exact existing single-review read is unchanged.`);
    return;
  }

  for (const browser of [false, true]) {
    assert.equal((await request("me", { actor: viewer, browser })).own_review_history_available, true);
    const owner = await history(viewer, { browser });
    assert.deepEqual(Object.keys(owner).sort(), ["account", "items", "truncated"]);
    assert.equal(owner.account, viewer.user_id);
    assert.equal(owner.truncated, true);
    assert.deepEqual(owner.items.map(row => row.reviewId), Array.from({ length: 25 }, (_, at) => reviewId(27 - at)));
    assert.deepEqual(owner.items[0], { reviewId: reviewId(27), placeId: placeId(27), placeName: "Fiche avis recette 27",
      status: "visible", createdAt: "2026-01-27T00:00:00.000Z", updatedAt: "2026-02-02T00:00:00.000Z",
      rating: 5, body: "🍁".repeat(4000), bodyTruncated: true });
    for (const position of [26, 25, 24, 23]) {
      assert.deepEqual(owner.items.find(row => row.reviewId === reviewId(position)), {
        reviewId: reviewId(position), placeId: null, placeName: null,
        status: position === 26 ? "hidden" : position === 25 ? "needs_review" : "visible",
        createdAt: `2026-01-${position + 1}T00:00:00.000Z`, updatedAt: "2026-02-02T00:00:00.000Z",
        rating: position === 25 ? 1 : 5, body: `Texte de recette ${position}`, bodyTruncated: false,
      });
    }
    assert.equal(owner.items.find(row => row.reviewId === reviewId(22)).placeId, placeId(22));
    assert.equal(owner.items.find(row => row.reviewId === reviewId(21)).body, null);
    assert.equal(owner.items.find(row => row.reviewId === reviewId(21)).bodyTruncated, false);
    assert.equal(owner.items.find(row => row.reviewId === reviewId(20)).body, "é".repeat(4000));
    assert.equal(owner.items.find(row => row.reviewId === reviewId(20)).bodyTruncated, false);
    assert.equal(owner.items.find(row => row.reviewId === reviewId(19)).placeName, "é".repeat(500));
    assert.equal(owner.items.find(row => row.reviewId === reviewId(19)).placeId, placeId(19));
    assert.equal(owner.items.find(row => row.reviewId === reviewId(18)).placeName, null);
    assert.equal(owner.items.find(row => row.reviewId === reviewId(18)).placeId, null);
    assert.deepEqual(await history(other, { browser }), { account: other.user_id, truncated: false, items: [{
      reviewId: key + "000000000201", placeId: placeId(27), placeName: "Fiche avis recette 27", status: "visible",
      createdAt: "2026-02-03T00:00:00.000Z", updatedAt: "2026-02-03T00:00:00.000Z", rating: 3,
      body: "Autre compte de recette", bodyTruncated: false,
    }] });
    assert.deepEqual(await history(emptyViewer, { browser }), { account: emptyViewer.user_id, items: [], truncated: false });
    assert.deepEqual(await history(viewer, { actor: undefined, status: 401, browser }), { error: "Connexion requise" });
    assert.deepEqual(await history(viewer, { actor: other, status: 409, browser }), { error: "Session modifiée" });
    for (const suffix of ["", "?account=", "?account=invalide", `?account=${viewer.user_id}&account=${viewer.user_id}`]) {
      await request(`me/reviews${suffix}`, { actor: viewer, status: 400, browser, privateCache: true });
    }
  }
  assert.equal(stableRows(), before, "Reading history must not change any fixture review or its moderation state");
  sql(`DO $grants$
    BEGIN
      IF NOT has_function_privilege('authenticated','public.qmaps_own_review_history()','EXECUTE')
        OR has_function_privilege('anon','public.qmaps_own_review_history()','EXECUTE')
        OR has_function_privilege('qmaps_gateway','public.qmaps_own_review_history()','EXECUTE')
        OR has_column_privilege('authenticated','public.reviews','hidden_reason','SELECT')
      THEN RAISE EXCEPTION 'Incorrect own review history grants'; END IF;
    END
    $grants$;`);
  console.log("QMAPS 048: private own reviews across both aliases, stable top 25, hidden place redaction, payload bounds, isolation and no writes verified.");
}
