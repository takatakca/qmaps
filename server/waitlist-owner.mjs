import { ApiError } from "./accounts.mjs";

const pageSize = 20;
const ownerScope = "b.id=$1 AND b.owner_user_id=$2";
const requestScope = `${ownerScope} AND r.business_id=b.id AND r.id=$3 AND r.kind='waitlist'`;
const cursorId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const cursorTime = /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export function waitlistCursor(params) {
  const after = params.getAll("after");
  if (!after.length && !params.has("page")) return [null, null];
  if (after.length === 1 && !params.has("page") && /^[A-Za-z0-9_-]{1,160}$/.test(after[0])) {
    try {
      const encoded = Buffer.from(after[0], "base64url");
      const dateAndId = JSON.parse(encoded.toString("utf8"));
      if (encoded.toString("base64url") === after[0] && Array.isArray(dateAndId) && dateAndId.length === 2) {
        const [time, id] = dateAndId;
        if (typeof id === "string" && cursorId.test(id) && typeof time === "string" && cursorTime.test(time)) {
          // Validate the clock/calendar without rounding the microsecond used by PostgreSQL.
          const ms = `${time.slice(0, 23)}Z`;
          if (new Date(ms).toISOString() === ms) return [time, id];
        }
      }
    } catch { /* Invalid cursors never reach a database cast. */ }
  }
  throw new ApiError(400, "Curseur de liste d’attente invalide");
}

export function waitlistTransition(input) {
  const { from, to } = input;
  const allowed = (from === "pending" && ["accepted", "declined"].includes(to)) ||
    (from === "accepted" && ["completed", "cancelled"].includes(to));
  if (!allowed || Object.keys(input).length !== 2)
    throw new ApiError(400, "Décision de liste d’attente invalide");
  return { from, to };
}

export async function ownerWaitlist(db, place, viewer, [afterTime, afterId]) {
  // Requesters may read their own rows via RLS. The owner predicate is still
  // necessary on this private desk and even when the queue is empty.
  const { rows } = await db.query(
    `SELECT queue.requests FROM public.businesses b JOIN LATERAL (
       SELECT coalesce(json_agg(q ORDER BY q.created_at,q.id),'[]'::json) AS requests FROM (
         SELECT r.id,r.guest_name,r.party_size,r.status,
                to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
         FROM public.guest_requests r
         WHERE r.business_id=b.id AND r.kind='waitlist' AND r.status IN ('pending','accepted')
           AND ($3::timestamptz IS NULL OR (r.created_at,r.id) > ($3::timestamptz,$4::uuid))
         ORDER BY r.created_at,r.id LIMIT $5
       ) q
     ) queue ON true WHERE ${ownerScope}`,
    [place, viewer, afterTime, afterId, pageSize + 1],
  );
  if (!rows.length) throw new ApiError(404, "Liste d’attente introuvable");
  const { requests } = rows[0];
  const last = requests[pageSize - 1];
  const nextCursor = requests.length > pageSize
    ? Buffer.from(JSON.stringify([last.created_at, last.id])).toString("base64url") : null;
  return { requests: requests.slice(0, pageSize), nextCursor };
}

export async function ownerWaitlistStatus(db, place, viewer, request) {
  const { rows: [row] } = await db.query(
    `SELECT r.id,r.status FROM public.guest_requests r, public.businesses b WHERE ${requestScope}`,
    [place, viewer, request],
  );
  if (!row) throw new ApiError(404, "Demande de liste d’attente introuvable");
  return row;
}

export async function decideWaitlist(db, place, viewer, request, { from, to }) {
  const params = [place, viewer, request];
  const current = await ownerWaitlistStatus(db, place, viewer, request);
  if (current.status !== from) throw new ApiError(409, "La demande a déjà changé");
  const updated = await db.query(
    `UPDATE public.guest_requests r SET status=$5 FROM public.businesses b
     WHERE ${requestScope} AND r.status=$4 RETURNING r.id,r.status`,
    [...params, from, to],
  );
  if (!updated.rowCount) throw new ApiError(409, "La demande a déjà changé");
  return updated.rows[0];
}
