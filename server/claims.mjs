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

async function claimStatus(result, expected) {
  const { rows: [{ status }] } = await result;
  if (status === "not_found") throw new ApiError(404, "Fiche ou demande introuvable");
  if (status === "conflict") throw new ApiError(409, "La demande n’est plus disponible");
  if (!expected.includes(status)) throw new Error("Unexpected QMAPS claim status");
  if (status === "superseded") return { status: "rejected", reason: "superseded" };
  return { status };
}

export function readClaim(db, placeId) {
  return claimStatus(db.query("SELECT public.qmaps_place_claim_state($1) AS status", [placeId]),
    ["none", "pending", "approved", "rejected", "superseded"]);
}

export function submitClaim(db, placeId, input) {
  return claimStatus(db.query("SELECT public.qmaps_submit_place_claim($1,$2,$3,$4) AS status",
    [placeId, ...input]), ["pending"]);
}

export async function claimQueue(db) {
  return (await db.query("SELECT * FROM public.qmaps_pending_place_claims()")).rows;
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
