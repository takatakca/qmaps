import { ApiError } from "./accounts.mjs";

// The merchant workflow reads the paged feed, publishes a reply, then reads
// that exact review again. Only advertise it when those permissions exist.
export const ownerReviewsReady = `
  NOT EXISTS (
    SELECT 1 FROM (VALUES
      ('public.reviews', 'id'), ('public.reviews', 'rating'), ('public.reviews', 'body'),
      ('public.reviews', 'owner_reply'), ('public.reviews', 'owner_replied_at'),
      ('public.reviews', 'created_at'), ('public.reviews', 'user_id'),
      ('public.reviews', 'business_id'), ('public.reviews', 'moderation_status'),
      ('public.profiles', 'id'), ('public.profiles', 'display_name')
    ) AS required(relation_name, column_name)
    LEFT JOIN pg_catalog.pg_attribute AS attribute ON attribute.attrelid=to_regclass(required.relation_name)
      AND attribute.attname=required.column_name AND attribute.attnum>0 AND NOT attribute.attisdropped
    WHERE has_column_privilege('authenticated',attribute.attrelid,attribute.attnum,'SELECT') IS DISTINCT FROM true
  ) AND NOT EXISTS (
    SELECT 1 FROM (VALUES
      ('auth.uid()'),
      ('public.qmaps_can_see_publisher(uuid)'),
      ('public.qmaps_publish_owner_reply(uuid,uuid,text)')
    ) AS required(signature)
    WHERE has_function_privilege('authenticated',to_regprocedure(signature),'EXECUTE') IS DISTINCT FROM true
  )`;

const pageSize = 100;
const cursorId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const cursorTime = /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export function ownerReviewSelection(params, place, viewer) {
  const after = params.getAll("after"), exact = params.getAll("review");
  if (!after.length && !exact.length) return {};
  if (!after.length && exact.length === 1 && exact[0].length === 36 && cursorId.test(exact[0].toLowerCase())) {
    return { review: exact[0].toLowerCase() };
  }
  if (!exact.length && after.length === 1 && /^[A-Za-z0-9_-]{1,240}$/.test(after[0])) {
    try {
      const decoded = Buffer.from(after[0], "base64url");
      const data = JSON.parse(decoded.toString("utf8"));
      if (decoded.toString("base64url") === after[0] && Array.isArray(data) && data.length === 4) {
        const [cursorPlace, cursorViewer, time, id] = data;
        if (cursorPlace === place && cursorViewer === viewer && typeof id === "string" && id.length === 36 && cursorId.test(id) &&
            typeof time === "string" && time.length === 27 && cursorTime.test(time)) {
          // Check calendar/clock while retaining the exact sub-millisecond sort key.
          const ms = `${time.slice(0, 23)}Z`;
          if (new Date(ms).toISOString() === ms) return { time, id };
        }
      }
    } catch { /* Do not send invalid values to PostgreSQL casts. */ }
  }
  throw new ApiError(400, "Sélection des avis invalide");
}

export async function readOwnerReviews(db, place, viewer, { time = null, id = null, review = null }) {
  // A single statement verifies current ownership and obtains the visible rows.
  // The lateral aggregate distinguishes a non-owner from an owned, empty feed.
  const { rows: [result] } = await db.query(
    `SELECT page.items FROM public.businesses b JOIN LATERAL (
      SELECT coalesce(json_agg(q ORDER BY q.created_at DESC,q.id ASC),'[]'::json) AS items FROM (
        SELECT r.id,r.rating,r.body,r.owner_reply,r.owner_replied_at,
               encode(sha256(convert_to(jsonb_build_array(
                 r.business_id,r.id,r.rating,r.body,r.owner_reply,extract(epoch from r.owner_replied_at)
               )::text,'UTF8')),'hex') AS "reviewVersion",
               to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
               COALESCE(p.display_name,'Membre QMAPS') AS author,
               COALESCE(r.user_id=auth.uid(),false) AS mine
        FROM public.reviews r LEFT JOIN public.profiles p ON p.id=r.user_id
        WHERE r.business_id=b.id AND r.moderation_status IN ('visible','trusted')
          AND public.qmaps_can_see_publisher(r.user_id)
          AND ($3::uuid IS NULL OR r.id=$3::uuid)
          AND ($4::timestamptz IS NULL OR r.created_at < $4::timestamptz
            OR (r.created_at=$4::timestamptz AND r.id>$5::uuid))
        ORDER BY r.created_at DESC,r.id ASC LIMIT $6
      ) q
    ) page ON true WHERE b.id=$1 AND b.owner_user_id=$2 AND b.is_active`,
    [place, viewer, review, time, id, review ? 1 : pageSize + 1],
  );
  if (!result) throw new ApiError(404, "Avis introuvables");
  const last = result.items[pageSize - 1];
  const nextAfter = result.items.length > pageSize
    ? Buffer.from(JSON.stringify([place, viewer, last.created_at, last.id])).toString("base64url") : null;
  return { items: result.items.slice(0, pageSize), nextAfter };
}

const reviewConflict = () => new ApiError(409, "L’avis ou la réponse a changé depuis la lecture");

export async function publishOwnerReply(scoped, viewer, place, review, message, version) {
  async function checkReview(db) {
    const page = await readOwnerReviews(db, place, viewer, { review }).catch(error => {
      // The feed hides unowned listings. Writes retain the existing 403.
      if (error instanceof ApiError && error.status === 404) throw new ApiError(403, "Accès refusé");
      throw error;
    });
    if (!page.items.length) throw new ApiError(404, "Avis introuvable");
    if (page.items[0].reviewVersion !== version) throw reviewConflict();
  }

  // Keep the snapshot through the guarded UPDATE in migration 068. PostgreSQL
  // aborts a write to a row changed after our read, even by another owner tab.
  try {
    await scoped(viewer, async db => {
      if (version !== undefined) await checkReview(db);
      const { rows: [answer] } = await db.query(
        "SELECT public.qmaps_publish_owner_reply($1,$2,$3) AS updated", [place, review, message],
      );
      if (!answer.updated) throw new ApiError(404, "Avis introuvable");
    }, { repeatableRead: version !== undefined });
  } catch (error) {
    if (version === undefined || (error.code !== "40001" && error.code !== "40P01")) throw error;
    // A transfer or an unrelated listing update can interrupt the same locks.
    // After rollback, recheck the exact review under a fresh snapshot, never replay the write.
    await scoped(viewer, checkReview, { readOnly: true });
    throw new ApiError(409, "Publication interrompue par une modification simultanée");
  }
}
