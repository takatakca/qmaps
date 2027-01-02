import { ApiError } from "./accounts.mjs";
import { encodeTimestampCursor, timestampCursor } from "./timestamp-cursor.mjs";

const pageSize = 20;
const ownerScope = "b.id=$1 AND b.owner_user_id=$2";
const requestScope = `${ownerScope} AND r.business_id=b.id AND r.id=$3 AND r.kind='waitlist'`;

export function waitlistCursor(params) {
  const message = "Curseur de liste d’attente invalide";
  if (params.has("page")) throw new ApiError(400, message);
  return timestampCursor(params, message);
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
    ? encodeTimestampCursor(last.created_at, last.id) : null;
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
  const { rows: [access] } = await db.query(
    "SELECT has_column_privilege('public.guest_requests','status','UPDATE') AS writable",
  );
  if (!access.writable) return null;
  const updated = await db.query(
    `UPDATE public.guest_requests r SET status=$5 FROM public.businesses b
     WHERE ${requestScope} AND r.status=$4`,
    [...params, from, to],
  );
  if (!updated.rowCount) throw new ApiError(409, "La demande a déjà changé");
  // UPDATE may have waited on the request while a transfer committed.
  // Read the receipt in a fresh statement before committing. A missing
  // owner rolls back the decision, even when the old snapshot allowed it.
  return ownerWaitlistStatus(db, place, viewer, request);
}
