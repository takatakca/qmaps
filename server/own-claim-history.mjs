import { ApiError } from "./accounts.mjs";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const pageSize = 20;

export function ownClaimHistoryCursor(params) {
  if (params.getAll("account").length !== 1 || !params.get("account"))
    throw new ApiError(400, "Compte de suivi requis");
  const after = params.getAll("after");
  if (!after.length) return null;
  if (after.length !== 1 || after[0].length !== 36 || !uuid.test(after[0]))
    throw new ApiError(400, "Curseur de suivi invalide");
  return after[0].toLowerCase();
}

export async function ownClaimHistory(db, after) {
  const { rows } = await db.query("SELECT * FROM public.qmaps_own_place_claim_history($1)", [after]);
  const items = rows.slice(0, pageSize);
  return { items, nextAfter: rows.length > pageSize ? items.at(-1).placeId : null };
}
