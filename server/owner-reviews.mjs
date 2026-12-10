import { ApiError } from "./accounts.mjs";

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
