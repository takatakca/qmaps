import { ApiError } from "./accounts.mjs";

const emailPattern = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/u;

function claimField(input, key, min, max) {
  const value = typeof input[key] === "string" ? input[key].trim() : "";
  const length = Array.from(value).length;
  if (length < min || length > max || value.includes("\0"))
    throw new ApiError(400, "Champ invalide: " + key);
  return value;
}

export function claimContact(input) {
  const contactName = claimField(input, "contactName", 1, 120);
  const email = claimField(input, "email", 3, 254);
  const message = claimField(input, "message", 12, 1000);
  if (!emailPattern.test(email)) throw new ApiError(400, "Adresse courriel invalide");
  return [contactName, email, message];
}

export function claimRequestId({ requestId }) {
  if (requestId === undefined) return undefined;
  if (typeof requestId !== "string" || requestId.length !== 36 ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId))
    throw new ApiError(400, "Référence de demande invalide");
  return requestId.toLowerCase();
}

export function claimReceiptRequestId(params) {
  const requestIds = params.getAll("requestId");
  if (requestIds.length !== 1) throw new ApiError(400, "Référence de demande invalide");
  return claimRequestId({ requestId: requestIds[0] });
}

async function claimStatus(result, expected) {
  const { rows: [{ status }] } = await result;
  if (status === "not_found") throw new ApiError(404, "Fiche ou demande introuvable");
  if (status === "conflict") throw new ApiError(409, "La demande n’est plus disponible");
  if (!expected.includes(status)) throw new Error("Unexpected QMAPS claim status");
  if (status === "superseded") return { status: "rejected", reason: "superseded" };
  return { status };
}

export async function readClaim(db, placeId) {
  const result = await db.query(
    `SELECT public.qmaps_place_claim_state($1) AS status,
      EXISTS (SELECT 1 FROM public.businesses WHERE id=$1 AND owner_user_id=auth.uid()) AS management_available`,
    [placeId],
  );
  const claim = await claimStatus(result, ["none", "pending", "approved", "rejected", "superseded"]);
  return claim.status === "approved" ? { ...claim, managementAvailable: result.rows[0].management_available === true } : claim;
}

export async function submitClaim(db, placeId, input, requestId) {
  if (requestId === undefined) return claimStatus(db.query("SELECT public.qmaps_submit_place_claim($1,$2,$3,$4) AS status",
    [placeId, ...input]), ["pending"]);
  const receipt = await claimStatus(db.query("SELECT public.qmaps_submit_place_claim_with_receipt($1,$2,$3,$4,$5) AS status",
    [placeId, ...input, requestId]), ["pending", "approved", "rejected", "superseded"]);
  return { ...receipt, requestId };
}

export async function readClaimSubmission(db, placeId, requestId) {
  const result = await db.query("SELECT public.qmaps_read_place_claim_submission($1,$2) AS status", [placeId, requestId]);
  if (result.rows[0]?.status === null) throw new ApiError(404, "Demande introuvable");
  const receipt = await claimStatus(result, ["pending", "approved", "rejected", "superseded"]);
  return { ...receipt, requestId };
}

export async function claimQueue(db) {
  return (await db.query("SELECT * FROM public.qmaps_pending_place_claims_with_availability()")).rows;
}

export async function readClaimDecision(db, claimId) {
  const { rows: [receipt] } = await db.query("SELECT * FROM public.qmaps_read_place_claim_decision($1)", [claimId]);
  if (!receipt) throw new ApiError(404, "Demande introuvable");
  return receipt;
}

export function decideClaim(db, claimId, decision) {
  return claimStatus(db.query("SELECT public.qmaps_decide_place_claim($1,$2,true) AS status",
    [claimId, decision]), ["approved", "rejected"]);
}
