import { ApiError } from "./accounts.mjs";
import { directoryListedStatus } from "./directory.mjs";

// Both queries already restrict b to the current owner. Publisher blocks
// cannot target oneself (004), so no publisher lookup is needed here.
export const ownedClaimVisible = `b.is_active IS TRUE AND ${directoryListedStatus}
  AND NOT public.qmaps_is_demo_place(b.id,b.name)`;

const emailPattern = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/u;
const rejectionCodes = new Set(["relationship_evidence_missing", "contact_unverified", "business_mismatch"]);

function claimField(input, key, min, max) {
  const value = typeof input[key] === "string" ? input[key].trim() : "";
  const length = Array.from(value).length;
  if (length < min || length > max || !value.isWellFormed() || value.includes("\0"))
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

function rejectionDetails(rejectionCode, withdrawn) {
  if (withdrawn === true) return { reason: "withdrawn" };
  return rejectionCodes.has(rejectionCode) ? { rejectionCode } : {};
}

// Only an explicit refusal from a claim writer identifies the failed operation.
// Throw inside the transaction so its rollback still precedes the HTTP response.
export class ClaimConflict extends ApiError {
  constructor(code, message) {
    super(409, message);
    this.conflictCode = code;
  }
}

async function claimStatus(result, expected, conflictCode) {
  const { rows: [{ status, rejection_code: rejectionCode, withdrawn }] } = await result;
  if (status === "not_found") throw new ApiError(404, "Fiche ou demande introuvable");
  if (status === "stale" || status === "conflict") {
    const message = status === "stale" ? "Le dossier a changé. Relisez la demande et confirmez à nouveau."
      : "La demande n’est plus disponible";
    if (conflictCode) throw new ClaimConflict(conflictCode, message);
    throw new ApiError(409, message);
  }
  if (!expected.includes(status)) throw new Error("Unexpected QMAPS claim status");
  if (status === "superseded") return { status: "rejected", reason: "superseded" };
  if (status === "rejected") return { status, ...rejectionDetails(rejectionCode, withdrawn) };
  return { status };
}

// A CASE expression still resolves its routine at parse time. Omit unavailable
// reason readers from SQL so the older receipt can still be read.
export async function readClaim(db, placeId, {
  includeRejectionCode = false, includeWithdrawal = false, canWithdraw = false,
} = {}) {
  const code = includeRejectionCode ? "public.qmaps_applicant_claim_rejection_code($1,NULL)" : "NULL";
  const result = await db.query(
    `SELECT public.qmaps_place_claim_state($1) AS status,
      ${code} AS rejection_code,
      EXISTS (SELECT 1 FROM public.businesses b WHERE b.id=$1 AND b.owner_user_id=auth.uid()
        AND ${ownedClaimVisible}) AS management_available` +
    (includeWithdrawal ? `, context."claimId" AS claim_id,context.withdrawn
      FROM (VALUES (true)) snapshot(present)
      LEFT JOIN public.qmaps_applicant_claim_withdrawal_context($1,NULL) context ON true` : ""),
    [placeId],
  );
  const claim = await claimStatus(result, ["none", "pending", "approved", "rejected", "superseded"]);
  if (claim.status === "pending" && canWithdraw && typeof result.rows[0].claim_id === "string")
    return { ...claim, claimId: result.rows[0].claim_id };
  return claim.status === "approved" ? { ...claim, managementAvailable: result.rows[0].management_available === true } : claim;
}

export async function submitClaim(db, placeId, input, requestId, { rejectedReplayCapabilities } = {}) {
  if (requestId === undefined) return claimStatus(db.query("SELECT public.qmaps_submit_place_claim($1,$2,$3,$4) AS status",
    [placeId, ...input]), ["pending"], "claim_submission_conflict");
  const receipt = await claimStatus(db.query("SELECT public.qmaps_submit_place_claim_with_receipt($1,$2,$3,$4,$5) AS status",
    [placeId, ...input, requestId]), ["pending", "approved", "rejected", "superseded"], "claim_submission_conflict");
  // The submission holds the listing lock until commit. Read the private
  // details of this exact rejected attempt after the replay verifies its body.
  if (receipt.status === "rejected" && receipt.reason === undefined && rejectedReplayCapabilities) {
    const { includeRejectionCode, includeWithdrawal } = await rejectedReplayCapabilities();
    if (includeRejectionCode || includeWithdrawal) {
      const code = includeRejectionCode ? "public.qmaps_applicant_claim_rejection_code($1,$2)" : "NULL";
      const withdrawal = includeWithdrawal
        ? "(SELECT withdrawn FROM public.qmaps_applicant_claim_withdrawal_context($1,$2))" : "false";
      const { rows: [{ rejection_code: rejectionCode, withdrawn }] } = await db.query(
        `SELECT ${code} AS rejection_code, ${withdrawal} AS withdrawn`, [placeId, requestId],
      );
      return { ...receipt, ...rejectionDetails(rejectionCode, withdrawn), requestId };
    }
  }
  return { ...receipt, requestId };
}

export async function readClaimSubmission(db, placeId, requestId, { includeRejectionCode = false, includeWithdrawal = false } = {}) {
  const code = includeRejectionCode ? "public.qmaps_applicant_claim_rejection_code($1,$2)" : "NULL";
  const result = await db.query(
    `SELECT public.qmaps_read_place_claim_submission($1,$2) AS status,
      ${code} AS rejection_code` +
    (includeWithdrawal ? `, context.withdrawn FROM (VALUES (true)) snapshot(present)
      LEFT JOIN public.qmaps_applicant_claim_withdrawal_context($1,$2) context ON true` : ""),
    [placeId, requestId],
  );
  if (result.rows[0]?.status === null) throw new ApiError(404, "Demande introuvable");
  const receipt = await claimStatus(result, ["pending", "approved", "rejected", "superseded"]);
  return { ...receipt, requestId };
}

export async function claimWithdrawal(db, { account, placeId, claimId, requestId }, write = false) {
  const linked = !write && requestId !== undefined;
  const query = write ? "SELECT public.qmaps_withdraw_place_claim($1,$2,true) AS status" :
    linked ? "SELECT public.qmaps_read_place_claim_withdrawal_by_submission($1,$2,$3) AS status" :
    "SELECT public.qmaps_read_place_claim_withdrawal($1,$2) AS status";
  const { rows: [{ status }] } = await db.query(query, linked ? [placeId, claimId, requestId] : [placeId, claimId]);
  if (status === null || status === "not_found") throw new ApiError(404, "Demande introuvable");
  if (status === "conflict") {
    const message = "La demande n’est plus en attente";
    if (write) throw new ClaimConflict("claim_withdrawal_conflict", message);
    throw new ApiError(409, message);
  }
  if (!(write ? ["withdrawn"] : ["pending", "approved", "rejected", "superseded", "withdrawn"]).includes(status))
    throw new Error("Unexpected QMAPS claim withdrawal status");
  return { account, placeId, claimId, status, ...(linked ? { requestId } : {}) };
}

export async function claimQueue(db) {
  return (await db.query("SELECT * FROM public.qmaps_reviewable_place_claims(NULL)")).rows;
}

export async function recentClaimDecisions(db) {
  return (await db.query("SELECT * FROM public.qmaps_recent_place_claim_decisions()")).rows;
}

export async function readClaimDecision(db, claimId, includeRejectionCode = false) {
  const code = includeRejectionCode ? "public.qmaps_admin_claim_rejection_code($1)" : "NULL";
  const { rows: [receipt] } = await db.query(
    `SELECT d.*,${code} AS rejection_code
      FROM public.qmaps_read_place_claim_decision($1) d`,
    [claimId],
  );
  if (!receipt) throw new ApiError(404, "Demande introuvable");
  const { rejection_code: rejectionCode, ...decision } = receipt;
  return receipt.status === "rejected" && rejectionCodes.has(rejectionCode)
    ? { ...decision, rejectionCode } : decision;
}

export function decideClaim(db, claimId, decision, confirmed, { available, rejectionCode }) {
  // A versioned object also fails closed on a previous API expecting literal true.
  const version = confirmed?.reviewVersion;
  if (typeof version !== "string" || !/^[0-9a-f]{64}$/.test(version) || Object.keys(confirmed).length !== 1)
    throw new ApiError(400, "Actualisez la console et confirmez la version examinée de la demande.");
  if (rejectionCode !== undefined && (decision !== "reject" || !rejectionCodes.has(rejectionCode)))
    throw new ApiError(400, "Motif de refus invalide");
  // Only a refusal before the SQL call proves that no write was attempted.
  // The route handles confirmed transaction rollbacks separately.
  if (!available) return null;
  return claimStatus(db.query(
    "SELECT * FROM public.qmaps_decide_reviewed_place_claim($1,$2,$3,$4)",
    [claimId, decision, rejectionCode ?? null, version],
  ), [decision === "approve" ? "approved" : "rejected"], "claim_decision_conflict");
}
