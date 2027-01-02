import { handleMessagingRoute, messagingReady } from "./messaging.mjs";
import { businessMailReady, handleBusinessMailRoute } from "./business-mail.mjs";
import { handleProjectRequestsRoute, projectRequestsReady } from "./project-requests.mjs";
import { creationRequestId, createPlaceWithReceipt, readPlaceCreation } from "./place-creation.mjs";
import {
  directoryCategories, directoryCategoryProjection, directoryDetail, directoryListedStatus, directoryNearby, directoryPreferences,
  directoryPreferenceKeyReady, directoryResults, directorySearch, requireDirectoryDetail, saveDirectoryPreference,
} from "./directory.mjs";
import {
  blockPublisher,
  publishingTerms,
  termsVersion,
} from "./publishers.mjs";
import { isUtf8 } from "node:buffer";
import { createServer } from "node:http";
import { listVisibleReviews, readOwnReview } from "./review-list.mjs";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { listPhotos, changePhoto } from "./gallery.mjs";
import { readReleaseSha } from "./release.mjs";
import { publicDirectoryImport } from "./directory-credit.mjs";
import { ClaimConflict, claimContact, claimQueue, claimReceiptRequestId, claimRequestId, claimWithdrawal, decideClaim, readClaim, readClaimDecision, readClaimSubmission, recentClaimDecisions, ownedClaimVisible, submitClaim } from "./claims.mjs";
import { ownClaimHistory, ownClaimHistoryCursor } from "./own-claim-history.mjs";
import { encodeTimestampCursor, timestampCursor } from "./timestamp-cursor.mjs";
import { ownerReviewsReady, ownerReviewSelection, publishOwnerReply, readOwnerReviews } from "./owner-reviews.mjs";
import { allowedBrowserOrigin } from "./browser-origin.mjs";
import { normalizeBusinessWebsite } from "./contact.mjs";
import { canonicalWeeklyHours, summarizeWeeklyHours, weeklyHoursBodyLimit } from "./hours.mjs";
import {
  editableLegacyAmenities, parseAmenityRevision, parseAttributes, rawAmenityProjection,
  retainUneditableAmenityValues, sanitizeAttributes, toLegacyAmenities,
} from "./attributes.mjs";
import { ATTRIBUTE_LISTS, sanitizeAttributeList } from "./place-attributes.mjs";
import { canonicalSpecialHours, specialHoursBodyLimit } from "./special-hours.mjs";
import { canonicalBusinessHistory } from "./history.mjs";
import { storefrontActionUpdate } from "./storefront-action.mjs";
import { menuDraftContentInput, menuDraftInput } from "./menu-draft.mjs";
import { encodeOwnerMenuCursor, ownerMenuAvailabilityFields, ownerMenuCursor } from "./owner-menu.mjs";
import { createStripeBillingRouter, QMAPS_BILLING_JOURNEY } from "./stripe-billing-http.mjs";
import { createPgStripeBillingStore } from "./stripe-billing-pg.mjs";
import { decideWaitlist, ownerWaitlist, ownerWaitlistStatus, waitlistCursor, waitlistTransition } from "./waitlist-owner.mjs";
import {
  account,
  ApiError,
  logout,
  transaction,
  userFor,
} from "./accounts.mjs";

const pool = new pg.Pool({
  max: 12,
  connectionTimeoutMillis: 4000,
  statement_timeout: 8000,
});
pool.on("error", () => console.error("QMAPS database connection closed"));
const stripeBilling = createStripeBillingRouter({ pool });
const release = { service: "QMAPS", component: "api", sha: readReleaseSha() };
const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const uuidValue = new RegExp("^" + uuid + "$", "i");
const publicMenuSignature = "public.qmaps_public_place_menu(uuid,boolean)";
const placeRoute = new RegExp(
  "^/v1/places/(" +
    uuid +
    ")(?:/(bookmark|guest-settings|waitlist|photos|posts|reviews|report|block-publisher|menu))?$",
  "i",
);
const ownerReplyRoute = new RegExp("^/v1/places/(" + uuid + ")/reviews/(" + uuid + ")/reply$", "i");
const ownerReviewsRoute = new RegExp("^/v1/places/(" + uuid + ")/owner-reviews$", "i");
const ownReviewRoute = new RegExp("^/v1/places/(" + uuid + ")/reviews/mine$", "i");
// Definer routines may be restored before the fields they use. Check only
// the columns needed for this operation, without reading private rows.
// All identifiers and types below come from fixed application projections.
// The scoped role has no USAGE on qmaps_private, so look up the schema by OID.
function fieldsReady(schema, table, fields) {
  const pairs = Object.entries(fields).map(([name, type]) => `('${name}','${type}'::regtype)`);
  return `(SELECT count(*)=${pairs.length}
    FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid=a.attrelid
    WHERE c.relnamespace=to_regnamespace('${schema}') AND c.relname='${table}' AND c.relkind='r'
      AND a.attnum>0 AND NOT a.attisdropped AND (a.attname,a.atttypid) IN (${pairs.join(",")}))`;
}
// Both request tables depend on an unconditional BEFORE ROW trigger to
// validate the status and maintain updated_at on INSERT and UPDATE.
function validationTriggerReady(table, routine) {
  return `EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger
    WHERE tgrelid=to_regclass('public.${table}')
      AND tgfoid=to_regprocedure('public.${routine}()')
      AND tgenabled IN ('O','A') AND (tgtype & 23)=23 -- ROW (1), BEFORE (2), INSERT (4), UPDATE (16)
      AND tgqual IS NULL AND tgattr=''::int2vector)`;
}
const claimTypes = {
  id: "uuid", business_id: "uuid", user_id: "uuid", status: "text", created_at: "timestamptz",
  contact_name: "text", business_email: "text", message: "text", updated_at: "timestamptz",
  reviewed_by: "uuid", reviewed_at: "timestamptz", admin_note: "text", resolution_reason: "text",
  submission_id: "uuid", applicant_rejection_code: "text",
};
function claimFieldsReady(...names) {
  return fieldsReady("public", "business_claim_requests", Object.fromEntries(names.map(name => [name, claimTypes[name]])));
}
// The queue has no terminal outcome. The applicant's exact receipt needs
// neither the contact fields nor the ordering columns used by the history.
const claimSubject = ["business_id", "user_id", "status"];
const claimOutcome = [...claimSubject, "resolution_reason"];
const claimTimeline = [...claimOutcome, "id", "created_at"];
const claimQueueFields = [...claimSubject, "id", "created_at", "contact_name", "business_email", "message"];
const claimReview = ["reviewed_by", "reviewed_at"];
const claimIntake = [...claimQueueFields, "resolution_reason"];
const claimDecision = [...claimIntake, ...claimReview];
const claimWriteReady = `${claimFieldsReady("updated_at")} AND
  ${validationTriggerReady("business_claim_requests", "validate_business_claim_request")}`;
const claimHistoryStore = claimFieldsReady(...claimTimeline);
const claimReviewHistoryStore = claimFieldsReady("id", "business_id", "status", "resolution_reason", ...claimReview);
const withdrawalReceiptStore = claimFieldsReady(...claimOutcome, "id");
const linkedWithdrawalReceiptStore = claimFieldsReady(...claimOutcome, "id", "submission_id");
const ownClaimHistoryReady = `${claimHistoryStore} AND
  has_function_privilege('authenticated',to_regprocedure('public.qmaps_own_place_claim_history(uuid)'),'EXECUTE') IS TRUE`;
const ownReviewHistoryReady = `
  has_function_privilege('authenticated',to_regprocedure('public.qmaps_own_review_history()'),'EXECUTE') IS TRUE`;
const ownConversationThreadRoute = new RegExp('^/v1/me/conversations/(' + uuid + ')$', 'i');
const ownConversationMessagesRoute = new RegExp('^/v1/me/conversations/(' + uuid + ')/messages$', 'i');
const ownConversationMessageReceiptRoute = new RegExp('^/v1/me/conversations/(' + uuid + ')/messages/(' + uuid + ')$', 'i');
const ownConversationReadRoute = new RegExp('^/v1/me/conversations/(' + uuid + ')/read$', 'i');
const ownNotificationReadRoute = new RegExp('^/v1/me/notifications/(' + uuid + ')/read$', 'i');
const ownerPostRoute = new RegExp("^/v1/places/(" + uuid + ")/posts/(" + uuid + ")$", "i");
const ownerPostContentRoute = /^\/v1\/places\/([^/]+)\/posts\/([^/]+)\/content$/i;
const postStatusReader = "public.qmaps_read_owned_post(uuid,uuid)";
const postWithdrawalWriter = "public.qmaps_withdraw_owned_post(uuid,uuid)";
const postContentReader = "public.qmaps_read_owned_post_content(uuid,uuid)";
const postEditWriter = "public.qmaps_edit_owned_post_content_guarded(uuid,uuid,text,text,text,text)";
const ownerPostWithdrawalReady = `
  has_function_privilege('authenticated',to_regprocedure('${postStatusReader}'),'EXECUTE') IS TRUE
  AND has_function_privilege('authenticated',to_regprocedure('${postWithdrawalWriter}'),'EXECUTE') IS TRUE`;
const ownerPostEditReady = `
  has_function_privilege('authenticated',to_regprocedure('${postContentReader}'),'EXECUTE') IS TRUE
  AND has_function_privilege('authenticated',to_regprocedure('${postEditWriter}'),'EXECUTE') IS TRUE`;
const ownerMenuRoute = /^\/v1\/places\/([^/]+)\/owner-menu(?:\/([^/]+))?$/i;
// Keep NULL (migration absent) distinct from false (temporarily unavailable).
const menuGrant = signature => `has_function_privilege('authenticated',to_regprocedure('${signature}'),'EXECUTE')`;
const menuListGrant = menuGrant("public.qmaps_list_owned_menu(uuid,integer,uuid)");
const menuReadGrant = menuGrant("public.qmaps_read_owned_menu_availability(uuid,uuid)");
const menuWriteGrant = menuGrant("public.qmaps_set_owned_menu_availability(uuid,uuid,boolean,text,boolean,boolean,text)");
const ownerMenuReady = `${menuListGrant} IS TRUE AND ${menuReadGrant} IS TRUE AND ${menuWriteGrant} IS TRUE`;
const ownerOperatingStatusRoute = /^\/v1\/places\/([^/]+)\/operating-status$/i;
const operatingStatusReader = "public.qmaps_read_owned_operating_status(uuid)";
const operatingStatusWriter = "public.qmaps_set_owned_operating_status(uuid,text,boolean,text,boolean)";
const ownerOperatingStatusReady = `
  has_function_privilege('authenticated',to_regprocedure('${operatingStatusReader}'),'EXECUTE') IS TRUE
  AND has_function_privilege('authenticated',to_regprocedure('${operatingStatusWriter}'),'EXECUTE') IS TRUE`;
const ownerStorefrontActionRoute = /^\/v1\/places\/([^/]+)\/storefront-action$/i;
const ownerMenuDraftRoute = /^\/v1\/places\/([^/]+)\/owner-menu\/drafts(?:\/([^/]+))?$/i;
const ownerMenuDraftEditRoute = /^\/v1\/places\/([^/]+)\/owner-menu\/([^/]+)\/draft-content$/i;
const draftReadGrant = menuGrant("public.qmaps_read_owned_menu_draft_content(uuid,uuid)");
const draftWriteGrant = menuGrant("public.qmaps_set_owned_menu_draft_content(uuid,uuid,text,text,text,text,integer,boolean)");
const ownerMenuDraftEditReady = `${draftReadGrant} IS TRUE AND ${draftWriteGrant} IS TRUE`;
const menuDraftReader = "public.qmaps_read_owned_menu_draft(uuid,uuid)";
const menuDraftWriter = "public.qmaps_create_owned_menu_draft(uuid,uuid,text,text,text,integer)";
const ownerMenuDraftReady = `
  has_function_privilege('authenticated',to_regprocedure('${menuDraftReader}'),'EXECUTE') IS TRUE
  AND has_function_privilege('authenticated',to_regprocedure('${menuDraftWriter}'),'EXECUTE') IS TRUE`;
const storefrontActionReader = "public.qmaps_read_owned_storefront_action(uuid)";
const storefrontActionWriter = "public.qmaps_set_owned_storefront_action(uuid,jsonb,text,text,text,boolean)";
const ownerStorefrontActionReady = `
  has_function_privilege('authenticated',to_regprocedure('${storefrontActionReader}'),'EXECUTE') IS TRUE
  AND has_function_privilege('authenticated',to_regprocedure('${storefrontActionWriter}'),'EXECUTE') IS TRUE`;
const placeClaimRoute = new RegExp("^/v1/places/(" + uuid + ")/claim$", "i");
const placeClaimSubmissionRoute = new RegExp("^/v1/places/(" + uuid + ")/claim/receipt$", "i");
const placeClaimWithdrawalRoute = new RegExp("^/v1/places/(" + uuid + ")/claim/withdrawals/(" + uuid + ")$", "i");
const ownerSubscriptionRoute = new RegExp("^/v1/places/(" + uuid + ")/billing/subscription$", "i");
const ownWaitlistRoute = new RegExp("^/v1/places/(" + uuid + ")/waitlist/(" + uuid + ")$", "i");
const currentWaitlistRoute = new RegExp("^/v1/places/(" + uuid + ")/waitlist/current$", "i");
const ownerWaitlistRoute = new RegExp("^/v1/places/(" + uuid + ")/waitlist/queue(?:/(" + uuid + "))?$", "i");
const consoleClaimRoute = new RegExp(
  "^/v1/console/claims(?:/(" + uuid + ")(?:/(approve|reject|reject-with-reason))?)?$",
  "i",
);
const claimStateReady = `${claimHistoryStore} AND has_function_privilege('authenticated',
  to_regprocedure('public.qmaps_place_claim_state(uuid)'),'EXECUTE') IS TRUE`;
const claimSubmissionReceiptReady = `${claimFieldsReady(...claimOutcome, "submission_id")} AND has_function_privilege('authenticated',
  to_regprocedure('public.qmaps_read_place_claim_submission(uuid,uuid)'),'EXECUTE') IS TRUE`;
const claimSubmissionReady = `${claimFieldsReady(...claimIntake, "submission_id")} AND has_function_privilege('authenticated',
  to_regprocedure('public.qmaps_submit_place_claim_with_receipt(uuid,text,text,text,uuid)'),'EXECUTE') IS TRUE`;
const legacyClaimSubmissionReady = `${claimFieldsReady(...claimIntake)} AND has_function_privilege('authenticated',
  to_regprocedure('public.qmaps_submit_place_claim(uuid,text,text,text)'),'EXECUTE') IS TRUE`;
// Even with a NULL request ID, both optional applicant readers resolve
// submission_id. The admin reason reader only needs the reason column.
const claimReasonStore = claimFieldsReady(...claimTimeline, "submission_id", "applicant_rejection_code");
// Approval also closes competing requests with no internal note (066).
const claimDecisionStores = {
  approve: claimFieldsReady(...claimDecision, "admin_note"),
  reject: claimFieldsReady(...claimDecision),
  "reject-with-reason": claimFieldsReady(...claimDecision, "submission_id", "applicant_rejection_code"),
};
const applicantClaimRejectionCodeReady = `${claimReasonStore} AND has_function_privilege('authenticated',
  to_regprocedure('public.qmaps_applicant_claim_rejection_code(uuid,uuid)'),'EXECUTE') IS TRUE`;
const adminClaimRejectionCodeReady = `${claimFieldsReady("applicant_rejection_code")} AND has_function_privilege('authenticated',
  to_regprocedure('public.qmaps_admin_claim_rejection_code(uuid)'),'EXECUTE') IS TRUE`;
const claimRejectionReady = `(${applicantClaimRejectionCodeReady}) AND (${adminClaimRejectionCodeReady})
  AND has_function_privilege('authenticated',
    to_regprocedure('public.qmaps_reject_place_claim_with_code(uuid,text)'),'EXECUTE') IS TRUE`;
// The pending queue does not read terminal outcomes.
const claimQueueReady = `${claimFieldsReady(...claimQueueFields)} AND
  has_function_privilege('authenticated',to_regprocedure('public.qmaps_reviewable_place_claims(uuid)'),'EXECUTE') IS TRUE`;
const claimDecisionReady = `has_function_privilege('authenticated',
  to_regprocedure('public.qmaps_decide_reviewed_place_claim(uuid,text,text,text)'),'EXECUTE') IS TRUE`;
const claimDecisionReceiptReady = `${claimFieldsReady(...claimOutcome, "id", ...claimReview)} AND
  has_function_privilege('authenticated',to_regprocedure('public.qmaps_read_place_claim_decision(uuid)'),'EXECUTE') IS TRUE`;
const claimDecisionHistoryReady = `
  has_function_privilege('authenticated',to_regprocedure('public.qmaps_recent_place_claim_decisions()'),'EXECUTE') IS TRUE`;
const claimWithdrawalContextReady = `${claimFieldsReady(...claimTimeline, "submission_id", ...claimReview, "admin_note")}
  AND has_function_privilege('authenticated',
  to_regprocedure('public.qmaps_applicant_claim_withdrawal_context(uuid,uuid)'),'EXECUTE') IS TRUE`;
const claimWithdrawalReceiptReady = `has_function_privilege('authenticated',
  to_regprocedure('public.qmaps_read_place_claim_withdrawal(uuid,uuid)'),'EXECUTE') IS TRUE`;
const linkedClaimWithdrawalReady = `(${claimWithdrawalReceiptReady}) AND has_function_privilege('authenticated',
  to_regprocedure('public.qmaps_read_place_claim_withdrawal_by_submission(uuid,uuid,uuid)'),'EXECUTE') IS TRUE`;
const claimWithdrawalReady = `${claimWriteReady} AND (${claimWithdrawalContextReady}) AND (${claimWithdrawalReceiptReady})
  AND has_function_privilege('authenticated',
    to_regprocedure('public.qmaps_withdraw_place_claim(uuid,uuid,boolean)'),'EXECUTE') IS TRUE`;
const listingReportReceiptRoute = new RegExp("^/v1/console/listing-reports/(" + uuid + ")/receipt$", "i");
const listingReportReceiptStoreReady = `
  EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='qmaps_private' AND c.relname='listing_report_receipts' AND c.relkind='r')`;
const listingReportReceiptReaderReady = `has_function_privilege('authenticated',
  to_regprocedure('public.qmaps_read_listing_report_receipt(uuid)'),'EXECUTE') IS TRUE`;
const listingReportReceiptReady = `(${listingReportReceiptStoreReady}) AND (${listingReportReceiptReaderReady})`;
const listingReportModerationReady = `(${listingReportReceiptReady})
  AND has_function_privilege('authenticated',to_regprocedure('public.qmaps_moderate_listing(uuid,text)'),'EXECUTE') IS TRUE`;
const ownerTransferRoute = /^\/v1\/console\/owner-transfers(?:\/([^/]+)(?:\/([^/]+))?)?$/i;
const ownerTransferPageSize = 100;
const transferProjection = `
  q.*, public.qmaps_owner_transfer_review_version(q.id, q."placeId", q."currentOwnerId", q."requestedOwnerId",
    q."placeName", q.reason, q."createdAt", q."approvalAvailable") AS "reviewVersion"`;
const transferVersion = "public.qmaps_owner_transfer_review_version(uuid,uuid,uuid,uuid,text,text,timestamptz,boolean)";
const transferLegacyDecision = "public.qmaps_decide_standalone_owner_transfer(uuid,uuid,uuid,uuid,text,text)";
const transferPage = "public.qmaps_pending_owner_transfers_page(timestamptz,uuid)";
const transferDetails = {
  business_id: "uuid", current_owner_user_id: "uuid", requested_owner_user_id: "uuid",
  created_at: "timestamptz", reason: "text",
};
const transferIntakeStore = fieldsReady("qmaps_private", "owner_transfer_initiations", {
  ...transferDetails, request_id: "uuid", transfer_id: "uuid", actor_user_id: "uuid",
});
const transferReceiptStore = fieldsReady("qmaps_private", "owner_transfer_decisions", {
  transfer_id: "uuid", business_id: "uuid", previous_owner_user_id: "uuid", requested_owner_user_id: "uuid",
  actor_user_id: "uuid", status: "text", decided_at: "timestamptz", note: "text",
});
// Listing and intake only use the decision key to exclude resolved requests.
const transferRequests = fields => fieldsReady("public", "business_owner_transfer_requests", fields);
const transferQueueFields = { ...transferDetails, id: "uuid", status: "text" };
const transferQueueStore = `${transferRequests(transferQueueFields)} AND
  ${fieldsReady("qmaps_private", "owner_transfer_decisions", { transfer_id: "uuid" })}`;
const transferWriteReady = `${transferRequests({ updated_at: "timestamptz" })} AND
  ${validationTriggerReady("business_owner_transfer_requests", "validate_transfer_request_status")}`;
const transferDecisionStore = `${transferWriteReady} AND ${transferReceiptStore} AND
  ${transferRequests({ ...transferQueueFields, reviewed_by: "uuid", reviewed_at: "timestamptz", admin_note: "text" })}`;
const transferVersionReady = `has_function_privilege('authenticated',to_regprocedure('${transferVersion}'),'EXECUTE') IS TRUE`;
// Since 063 the legacy list calls the page function as its definer. Only
// a direct page request requires the caller's EXECUTE grant on that function.
const transferListReady = `has_function_privilege('authenticated',
  to_regprocedure('public.qmaps_pending_owner_transfers()'), 'EXECUTE') IS TRUE
  AND to_regprocedure('${transferPage}') IS NOT NULL`;
const transferReceiptReady = `has_function_privilege('authenticated',
  to_regprocedure('public.qmaps_read_owner_transfer_decision(uuid)'), 'EXECUTE') IS TRUE`;
// Only the versioned entry point runs as the caller. The two routines it
// invokes as its definer must exist, even when the queue was loaded earlier.
const transferDecisionReady = `has_function_privilege('authenticated',
    to_regprocedure('public.qmaps_decide_reviewed_owner_transfer(uuid,uuid,uuid,uuid,text,text,text)'), 'EXECUTE') IS TRUE
  AND to_regprocedure('${transferVersion}') IS NOT NULL
  AND to_regprocedure('${transferLegacyDecision}') IS NOT NULL`;
const ownerTransferReady = `
  (${transferVersionReady}) AND (${transferListReady}) AND (${transferReceiptReady}) AND (${transferDecisionReady})
  AND (${transferDecisionStore})
  AND has_function_privilege('authenticated',to_regprocedure('${transferLegacyDecision}'),'EXECUTE') IS TRUE`;
const ownerTransferPagingReady = `has_function_privilege('authenticated',
  to_regprocedure('${transferPage}'), 'EXECUTE') IS TRUE`;
const transferCreationReady = `has_function_privilege('authenticated',
  to_regprocedure('public.qmaps_create_owner_transfer_initiation(uuid,uuid,uuid,uuid,text)'), 'EXECUTE') IS TRUE`;
const transferCreationReceiptReady = `has_function_privilege('authenticated',
  to_regprocedure('public.qmaps_read_owner_transfer_initiation(uuid)'), 'EXECUTE') IS TRUE`;
const ownerTransferInitiationReady = `
  (${transferIntakeStore})
  AND (${transferCreationReady}) AND (${transferCreationReceiptReady})`;
const moderationRoute = new RegExp(
  "^/v1/console/photo-reports(?:/(" + uuid + ")/(dismiss|remove|preview))?$",
  "i",
);
const photoReportPageSize = 50;
const photoRoute = new RegExp(
  "^/v1/photos/(" + uuid + ")(?:/(cover|report))?$",
  "i",
);
const ownPhotoRoute = new RegExp("^/v1/me/places/(" + uuid + ")/photos/(" + uuid + ")$", "i");
// Collections (Classic parity): public reads are anon-or-owner (RLS keeps them
// to public-or-owned rows); owner routes create collections and add/remove items.
const publicCollectionRoute = new RegExp("^/v1/collections/(" + uuid + ")$", "i");
const publicCollectionItemsRoute = new RegExp("^/v1/collections/(" + uuid + ")/items$", "i");
const ownedCollectionRoute = new RegExp("^/v1/me/collections/(" + uuid + ")$", "i");
const ownedCollectionItemsRoute = new RegExp("^/v1/me/collections/(" + uuid + ")/items$", "i");
const ownedCollectionItemRoute = new RegExp("^/v1/me/collections/(" + uuid + ")/items/(" + uuid + ")$", "i");
const DEFAULT_COLLECTION_NAME = "Want to go";
const catalogue =
  "id,name,city,address,description,latitude,longitude,price_level,avg_rating,reviews_count,hours_json,special_hours,founding_year,business_history";
function reply(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(value === undefined ? undefined : JSON.stringify(value));
}
function replyPhoto(res, value) {
  res.writeHead(200, {
    "Content-Type": value.mime,
    "Content-Security-Policy": "default-src 'none'",
    "Content-Length": value.data.length,
  });
  return res.end(value.data);
}
async function read(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new ApiError(413, "Fichier trop volumineux");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function body(req, limit = 16384) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json")
    throw new ApiError(415, "JSON requis");
  let obj;
  try {
    const payload = await read(req, limit);
    // Reject invalid bytes before decoding can silently change a value or its expected revision.
    if (!isUtf8(payload)) throw new ApiError(400, "JSON invalide");
    obj = JSON.parse(payload.toString("utf8"));
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(400, "JSON invalide");
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj))
    throw new ApiError(400, "Objet requis");
  return obj;
}
const codePointLength = (value) => Array.from(value).length;
function field(data, name, maximum, measure = (value) => value.length) {
  const x = data[name];
  const clean = typeof x === "string" ? x.trim() : "";
  if (!clean || measure(clean) > maximum)
    throw new ApiError(400, "Champ invalide: " + name);
  return clean;
}
function requireUser(id) {
  if (!id) throw new ApiError(401, "Connexion requise");
  return id;
}
// Older clients may omit the account. Never pick one of several bindings.
function checkExpectedAccount(params, id, duplicateError = "Compte de la session invalide") {
  const accounts = params.getAll("account");
  if (accounts.length > 1) throw new ApiError(400, duplicateError);
  if (accounts.length && accounts[0] !== (id ?? ""))
    throw new ApiError(409, "Session modifiée");
}
function hasExactAccount(params, id) {
  return params.getAll("account").length === 1 && params.get("account") === id;
}
function requireBoundAccount(params, id) {
  const accounts = params.getAll("account");
  if (accounts.length !== 1 || accounts[0].length !== 36 || !uuidValue.test(accounts[0]))
    throw new ApiError(400, "Compte de lecture invalide");
  checkExpectedAccount(params, id);
}
async function requirePublishingTerms(id) {
  if (!(await publishingTerms(pool, requireUser(id))).accepted)
    throw new ApiError(
      403,
      "Acceptez les conditions de publication dans votre compte QMAPS.",
    );
}
// Keep the values compared by PostgreSQL identical to the decoded text.
// JSON escapes can still encode an unpaired surrogate or a NUL in valid UTF-8.
const storableText = (value) => typeof value === "string" && value.isWellFormed() && !value.includes("\0");
const nullablePlaceText = (value) => value === null || storableText(value);

// Compare the original snapshot, including legacy fields and longer notes.
// Reject only text that PostgreSQL cannot represent in jsonb.
function jsonbRevision(expected, invalid) {
  if (expected === null) return null;
  return JSON.stringify(expected, (key, value) => {
    if (!storableText(key) || (typeof value === "string" && !storableText(value))) invalid();
    return value;
  });
}

function placeCreationFields(data) {
  const fields = [field(data, "name", 100), field(data, "city", 100), field(data, "address", 250)];
  if (!fields.every(storableText)) throw new ApiError(400, "Texte de la fiche invalide");
  return fields;
}

const postContentBodyLimit = 32_768;
// An edit carries both the proposed and previously read content, which may use JSON escapes.
const postEditBodyLimit = 65_536;
const postField = (data, name) => field(data, name, name === "title" ? 100 : 2000, codePointLength);

function ownedPostContentFields(data) {
  const { expected } = data;
  if (Object.keys(data).length !== 3 || !Object.hasOwn(data, "title") || !Object.hasOwn(data, "body") ||
      !Object.hasOwn(data, "expected") || !expected || typeof expected !== "object" || Array.isArray(expected) ||
      Object.keys(expected).length !== 2 || !Object.hasOwn(expected, "title") || !Object.hasOwn(expected, "body") ||
      ![data.title, data.body, expected.title, expected.body].every(storableText))
    throw new ApiError(400, "Contenu de publication invalide");
  // Preserve unchanged historical content while validating each new value.
  const title = data.title === expected.title ? expected.title : postField(data, "title");
  const text = data.body === expected.body ? expected.body : postField(data, "body");
  return [title, text, expected.title, expected.body];
}
function ownedOperatingStatusFields(data) {
  const allowed = ["open", "temporarily_closed", "seasonal"];
  const { expected, status, confirmed } = data;
  if (Object.keys(data).length !== 3 || confirmed !== true || !allowed.includes(status) ||
    !expected || typeof expected !== "object" || Array.isArray(expected) || Object.keys(expected).length !== 2 ||
    !allowed.includes(expected.status) || (expected.isOpen !== null && typeof expected.isOpen !== "boolean"))
    throw new ApiError(400, "Statut d’activité invalide");
  return [expected.status, expected.isOpen, status];
}
async function transferAvailable(db, required) {
  const { rows: [access] } = await db.query(
    `SELECT public.has_role(auth.uid(),'admin') AS allowed, (${required}) AS available`,
  );
  if (!access.allowed) throw new ApiError(403, "Accès administrateur requis");
  return access.available;
}

function ownerTransferDecision(data) {
  const { confirmed, note, expected } = data;
  if (expected && !Object.hasOwn(expected, "reviewVersion"))
    throw new ApiError(400, "Actualisez la console pour vérifier la version de cette demande.");
  if (Object.keys(data).length !== 3 || confirmed !== true ||
    !expected || typeof expected !== "object" || Array.isArray(expected) || Object.keys(expected).length !== 4 ||
    typeof expected.reviewVersion !== "string" || expected.reviewVersion.length !== 64 ||
    !/^[0-9a-f]{64}$/.test(expected.reviewVersion) ||
    ![expected.placeId, expected.currentOwnerId, expected.requestedOwnerId]
      .every(value => typeof value === "string" && value.length === 36 && uuidValue.test(value)) ||
    (note !== null && (typeof note !== "string" || !note.isWellFormed() || note.includes("\u0000") ||
      codePointLength(note.trim()) > 500))) {
    throw new ApiError(400, "Confirmez cette demande et les parties au transfert.");
  }
  return [expected.placeId, expected.currentOwnerId, expected.requestedOwnerId, note?.trim() || null, expected.reviewVersion];
}
function ownerTransferInitiation(data) {
  const { placeId, currentOwnerId, requestedOwnerId, reason, confirmed } = data;
  const requestId = claimRequestId(data);
  if (Object.keys(data).length !== 6 || confirmed !== true || !requestId ||
      ![placeId, currentOwnerId, requestedOwnerId]
        .every(value => typeof value === "string" && value.length === 36 && uuidValue.test(value)) ||
      currentOwnerId.toLowerCase() === requestedOwnerId.toLowerCase() ||
      (reason !== null && (typeof reason !== "string" || !reason.isWellFormed() || reason.includes("\u0000") ||
        codePointLength(reason.trim()) > 500))) {
    throw new ApiError(400, "Confirmez la fiche et les deux comptes du transfert.");
  }
  return [requestId, placeId, currentOwnerId, requestedOwnerId, reason?.trim() || null];
}
function first(result) {
  if (!result.rowCount) throw new ApiError(404, "Introuvable");
  return result.rows[0];
}
// The collection contents view asks for one extra row to decide whether to show
// "Voir plus"; cap the fetch so a crafted limit cannot scan an entire table.
function collectionLimit(param) {
  const n = Number.parseInt(param ?? "", 10);
  return Number.isInteger(n) && n > 0 ? Math.min(n, 200) : 26;
}
function scoped(id, fn, options) {
  return transaction(pool, async (db) => {
    await db.query(id ? "SET LOCAL ROLE authenticated" : "SET LOCAL ROLE anon");
    await db.query("SELECT set_config('qmaps.user_id',$1,true)", [id || ""]);
    return fn(db);
  }, options);
}

// scoped() propagates the database error only after ROLLBACK completes.
// Bare check_violation exceptions used for input validation have no constraint.
const constraintRolledBack = Symbol("constraintRolledBack");
function onConstraintRollback(...tables) {
  return error => {
    const table = `${error?.schema}.${error?.table}`;
    // Only approvals include the listing. One merchant can own several
    // listings, so a unique index blocking assignment is a storage failure.
    // Leave duplicate requests, receipts and stale reviews on their 409 path.
    const assignmentBlocked = error?.code === "23505" && table === "public.businesses";
    if ((error?.code === "23514" || assignmentBlocked) && error.constraint && tables.includes(table))
      return constraintRolledBack;
    throw error;
  };
}

// Each pair was installed in a single migration. Keep the old 404 on
// earlier schemas and distinguish unavailable routines from missing receipts.
async function editorRoutines(db, reader, writer) {
  const { rows: [access] } = await db.query(`
    SELECT has_function_privilege(to_regprocedure($1),'EXECUTE') AS readable,
           has_function_privilege(to_regprocedure($2),'EXECUTE') AS writable`,
  [reader, writer]);
  if (access.readable === null && access.writable === null) throw new ApiError(404, "Introuvable");
  return access;
}

// Only a missing dependency for this specific editor is temporary. Keep
// ownership checks in the original queries and never reinterpret a real 403.
async function canReadOwnedFields(db, columns, related = {}, routine = null) {
  const fields = { businesses: ["id", "owner_user_id", ...columns], ...related };
  const names = Object.entries(fields).flatMap(([table, keys]) => keys.map(() => "public." + table));
  const { rows: [reader] } = await db.query(`
    SELECT count(*) = cardinality($1::text[])
      AND bool_and(has_column_privilege(a.attrelid,a.attnum,'SELECT'))
      AND ($3::text IS NULL OR has_function_privilege(to_regprocedure($3),'EXECUTE') IS TRUE) AS available
    FROM unnest($1::text[],$2::text[]) AS required(relation,field)
    JOIN pg_catalog.pg_attribute a ON a.attrelid = to_regclass(required.relation)
      AND a.attname = required.field AND a.attnum > 0 AND NOT a.attisdropped`,
  [names, Object.values(fields).flat(), routine]);
  return reader.available;
}

function settingsNotAttempted(res) {
  return reply(res, 503, {
    code: "guest_settings_update_not_attempted", error: "Modification des réglages temporairement indisponible.",
  });
}

// Both the public listing and the merchant confirm settings as anon.
// A waitlist-only change never writes the independent reservation flag.
async function guestSettingsAvailable(db, changed = []) {
  const { rows: [access] } = await db.query(`
    SELECT NOT EXISTS (
      SELECT 1 FROM (VALUES
        ('anon','businesses','SELECT',ARRAY['id','is_active']),
        ('anon','guest_services','SELECT',ARRAY['business_id','reservations','waitlist']),
        ('authenticated','guest_services','SELECT',array_prepend('business_id',$1::text[])),
        ('authenticated','guest_services','INSERT',array_prepend('business_id',$1::text[])),
        ('authenticated','guest_services','UPDATE',$1::text[])
      ) AS required(role_name,relation_name,privilege_name,fields)
      CROSS JOIN LATERAL unnest(required.fields) AS needed(field)
      LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid=to_regclass('public.' || required.relation_name)
        AND a.attname=needed.field AND a.attnum>0 AND NOT a.attisdropped
      WHERE (required.role_name='anon' OR cardinality($1::text[])>0)
        AND has_column_privilege(required.role_name,a.attrelid,a.attnum,required.privilege_name) IS DISTINCT FROM true
    ) AS available`, [changed]);
  return access.available;
}

function postNotAttempted(res) {
  return reply(res, 503, {
    code: "post_publication_not_attempted", error: "Publication temporairement indisponible.",
  });
}

// The Web client confirms an interrupted publication through the public feed.
// A keyed retry also reads the original row as the owner. RETURNING alone
// needs only id and title for legacy clients without a request identifier.
async function postAvailable(db, operation) {
  const { rows: [access] } = await db.query(`
    SELECT NOT EXISTS (
      SELECT 1 FROM (VALUES
        ('anon', 'business_content', 'SELECT', ARRAY['id','business_id','kind','title','body','link_url','is_published','created_at']),
        ('anon', 'businesses', 'SELECT', ARRAY['id','is_active']),
        ('authenticated', 'business_content', 'SELECT', CASE WHEN $1 = 'keyed'
          THEN ARRAY['id','business_id','kind','title','body','is_published'] ELSE ARRAY['id','title'] END),
        ('authenticated', 'business_content', 'INSERT', CASE WHEN $1 = 'keyed'
          THEN ARRAY['id','business_id','kind','title','body','is_published'] ELSE ARRAY['business_id','kind','title','body','is_published'] END)
      ) AS required(role_name,relation_name,privilege_name,fields)
      CROSS JOIN LATERAL unnest(required.fields) AS needed(field)
      LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid=to_regclass('public.' || required.relation_name)
        AND a.attname=needed.field AND a.attnum>0 AND NOT a.attisdropped
      WHERE (required.role_name='anon' OR $1 <> 'feed')
        AND has_column_privilege(required.role_name,a.attrelid,a.attnum,required.privilege_name) IS DISTINCT FROM true
    ) AS available`, [operation]);
  return access.available;
}

// The history routine resolves the listing status itself. Only current
// claim state and the private catalogue project ownedClaimVisible directly.
function canReadManagement(db, extra = []) {
  return canReadOwnedFields(db, ["name", "is_active", ...extra], {}, "public.qmaps_is_demo_place(uuid,text)");
}

async function readOwnedFields(viewer, place, columns, unavailable, statement, related) {
  return scoped(viewer, async db => {
    if (!await canReadOwnedFields(db, columns, related)) throw new ApiError(503, unavailable);
    return db.query(statement, [place, viewer]);
  }, { readOnly: true });
}

async function writeOwnedSection(res, viewer, code, signature, write, { dependency = null, receipt } = {}) {
  const result = await scoped(viewer, async db => {
    const { rows: [writer] } = await db.query(`
      SELECT has_function_privilege(to_regprocedure($1),'EXECUTE')
        AND ($2::text IS NULL OR to_regprocedure($2) IS NOT NULL) AS available`,
    [signature, dependency]);
    if (!writer.available) return null;
    // Some guarded calls need a second SELECT to verify the receipt.
    if (receipt && !await canReadOwnedFields(db, receipt.columns, receipt.related)) return null;
    return write(db);
  });
  // Once the write has started, an uncertain outcome requires a fresh read.
  if (result === null) return reply(res, 503, {
    code, error: "Enregistrement indisponible. Réessayez dans quelques instants.",
  });
  return reply(res, 200, result);
}

function saveOwnedFields(res, viewer, code, signature, statement, values, dependency) {
  return writeOwnedSection(res, viewer, code, signature,
    async db => first(await db.query(statement, values)), { dependency });
}

// Check only the requested operation. A 403 would tell the client to
// abandon the request ID even when the original submission may have landed.
async function applicantClaimCapabilities(db, required, includeDetails) {
  const details = includeDetails ? `,
      (${applicantClaimRejectionCodeReady}) AS "includeRejectionCode",
      (${claimWithdrawalContextReady}) AS "includeWithdrawal",
      (${claimWithdrawalReady}) AS "canWithdraw"` : "";
  const { rows: [capabilities] } = await db.query(`SELECT (${required}) AS available${details}`);
  return capabilities;
}
async function claimReadCapabilities(db, required, includeDetails) {
  const capabilities = await applicantClaimCapabilities(db, required, includeDetails);
  if (!capabilities.available) throw new ApiError(503, "Service de revendication temporairement indisponible");
  return includeDetails ? capabilities : undefined;
}
async function publicPlaceMenuAvailable(db) {
  const { rows: [{ ready }] } = await db.query(`SELECT has_function_privilege(
    current_user, to_regprocedure('${publicMenuSignature}'), 'EXECUTE') IS TRUE AS ready`);
  return ready;
}
function signupNotAttempted(res) {
  return reply(res, 503, {
    code: "waitlist_signup_not_attempted", error: "Inscription temporairement indisponible.",
  });
}

// Reading or cancelling an existing receipt doesn't require intake to be open.
async function ownWaitlistAvailable(db, operation = "read") {
  const related = { guest_requests: ["id", "business_id", "user_id", "kind", "status"] };
  if (operation === "signup") related.guest_services = ["business_id", "waitlist", "reservations"];
  if (!await canReadOwnedFields(db, [], related)) {
    if (operation !== "read") return false;
    throw new ApiError(503, "Lecture de la demande temporairement indisponible.");
  }
  if (operation !== "signup") return true;
  const { rows: [access] } = await db.query(`
    SELECT count(*)=4 AND bool_and(has_column_privilege(attrelid,attnum,'INSERT')) AS available
    FROM pg_catalog.pg_attribute
    WHERE attrelid=to_regclass('public.guest_requests') AND NOT attisdropped
      AND attname IN ('business_id','kind','party_size','guest_name')`);
  return access.available;
}

async function ownWaitlistStatus(db, place, viewer, request) {
  // Merchant access to this table must not broaden this customer-side read.
  const { rows: [row] } = await db.query(
    `SELECT id,status FROM public.guest_requests
     WHERE business_id=$1 AND user_id=$2 AND id=$3 AND kind='waitlist'`,
    [place, viewer, request],
  );
  if (!row) throw new ApiError(404, "Demande de liste d’attente introuvable");
  return row;
}

async function cancelOwnWaitlist(db, place, viewer, request, expected) {
  if (!await ownWaitlistAvailable(db, "cancel")) return null;
  const { rows: [access] } = await db.query(
    "SELECT has_column_privilege('public.guest_requests','status','UPDATE') AS available",
  );
  if (!access.available) {
    const current = await ownWaitlistStatus(db, place, viewer, request);
    if (current.status !== expected) throw new ApiError(409, "La demande a déjà changé");
    return null;
  }
  const { rows: [row] } = await db.query(
    `UPDATE public.guest_requests SET status='cancelled'
     WHERE business_id=$1 AND user_id=$2 AND id=$3 AND kind='waitlist' AND status=$4
     RETURNING id,status`,
    [place, viewer, request, expected],
  );
  if (row) return row;
  await ownWaitlistStatus(db, place, viewer, request);
  throw new ApiError(409, "La demande a déjà changé");
}

function imageType(buf) {
  if (
    buf.length >= 24 &&
    buf.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
  )
    return "image/png";
  if (
    buf.length >= 4 &&
    buf[0] === 255 &&
    buf[1] === 216 &&
    buf[2] === 255 &&
    buf.at(-2) === 255 &&
    buf.at(-1) === 217
  )
    return "image/jpeg";
  throw new ApiError(415, "Image PNG ou JPEG requise");
}
async function route(req, res) {
  const url = new URL(req.url, "http://localhost"),
    browser = url.pathname.startsWith("/v1/browser/"),
    path = browser
      ? url.pathname.replace("/v1/browser/", "/v1/")
      : url.pathname,
    method = req.method;
  const moderation = moderationRoute.exec(path);
  const photoOperation = moderation?.[2]?.toLowerCase();
  const photoPreview = photoOperation === "preview";
  const photoReportsPage = path === "/v1/console/photo-reports/page";
  const ownerPost = (method === "GET" || method === "DELETE") && ownerPostRoute.exec(path);
  const ownerPostContent = ownerPostContentRoute.exec(path);
  const ownerMenu = ownerMenuRoute.exec(path);
  const ownerOperatingStatus = ownerOperatingStatusRoute.exec(path);
  const ownerStorefrontAction = ownerStorefrontActionRoute.exec(path);
  const ownerMenuDraft = ownerMenuDraftRoute.exec(path);
  const ownerMenuDraftEdit = ownerMenuDraftEditRoute.exec(path);
  const ownerTransfer = ownerTransferRoute.exec(path);
  const ownReview = method === "GET" && ownReviewRoute.exec(path);
  const ownPhoto = method === "GET" && ownPhotoRoute.exec(path);
  const ownReviewHistory = path === "/v1/me/reviews";
  const ownConversations = path === "/v1/me/conversations";
  const ownMessageRecipients = path === "/v1/me/message-recipients";
  const ownNotifications = path === "/v1/me/notifications";
  const ownNotificationsReadAll = path === "/v1/me/notifications/read";
  const ownUnreadCounts = path === "/v1/me/unread-counts";
  const ownConversationThread = ownConversationThreadRoute.exec(path);
  const ownConversationMessages = ownConversationMessagesRoute.exec(path);
  const ownConversationMessageReceipt = ownConversationMessageReceiptRoute.exec(path);
  const ownConversationRead = ownConversationReadRoute.exec(path);
  const ownNotificationRead = ownNotificationReadRoute.exec(path);
  const placeClaim = placeClaimRoute.exec(path);
  const claimSubmission = method === "GET" && placeClaimSubmissionRoute.exec(path);
  const placeClaimWithdrawal = placeClaimWithdrawalRoute.exec(path);
  const consoleClaim = consoleClaimRoute.exec(path);
  const claimDecisionHistory = path === "/v1/console/claim-decisions";
  const listingReportReceipt = listingReportReceiptRoute.exec(path);
  const place = placeRoute.exec(path);
  if (photoPreview || photoReportsPage || ownerPost || ownerPostContent || ownerMenuDraft || ownerMenuDraftEdit || ownerMenu || ownerOperatingStatus || ownerStorefrontAction ||
      ownerTransfer || ownReview || ownPhoto || ownReviewHistory || ownConversations || ownMessageRecipients || ownNotifications ||
      ownNotificationsReadAll || ownUnreadCounts || ownConversationThread || ownConversationMessages ||
      ownConversationMessageReceipt || ownConversationRead || ownNotificationRead ||
      placeClaim || claimSubmission || placeClaimWithdrawal || consoleClaim || claimDecisionHistory || listingReportReceipt ||
      place?.[2]?.toLowerCase() === "menu")
    res.setHeader("Cache-Control", "private, no-store");
  if (method === "GET" && path === "/v1/release")
    return reply(res, release.sha === null ? 503 : 200, release);
  const cookieName = "__Host-qmaps_session";
  const writeCookie = (value, age) =>
    res.setHeader(
      "Set-Cookie",
      cookieName +
        "=" +
        value +
        "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" +
        age,
    );
  const cookie = (req.headers.cookie || "")
    .split(";")
    .map((v) => v.trim())
    .find((v) => v.startsWith(cookieName + "="))
    ?.slice(cookieName.length + 1);
  const authorization = browser
    ? cookie
      ? "Bearer " + cookie
      : undefined
    : req.headers.authorization;
  if (await stripeBilling(req, res, { url, path, browser, authorization })) return;
  if (browser && !["GET", "HEAD"].includes(method) && !allowedBrowserOrigin(req.headers.origin))
    throw new ApiError(403, "Origine non autorisée");
  if (path === "/v1/health" && method === "GET") {
    // A reachable database is not ready if ownership operations, receipts,
    // public rating totals or private billing operations are missing.
    // Do not expose schema details.
    const { rows: [schema] } = await pool.query(`
      WITH dependencies AS (
        SELECT to_regclass('qmaps_private.accounts') AS accounts,
               to_regclass('public.businesses') AS businesses
      )
      SELECT coalesce(has_schema_privilege(to_regnamespace('qmaps_private'), 'USAGE')
        AND has_table_privilege(accounts, 'SELECT')
        -- Login locks the account FOR SHARE. The console counts media rows.
        -- Both operations accept a grant on any one column.
        AND has_any_column_privilege(accounts, 'UPDATE')
        AND has_any_column_privilege(to_regclass('qmaps_private.media'), 'SELECT')
        AND has_table_privilege(to_regclass('qmaps_private.sessions'), 'DELETE')
        AND has_table_privilege(to_regclass('qmaps_private.attempts'), 'DELETE')
        AND to_regprocedure('qmaps_private.qmaps_public_review_totals(uuid)') IS NOT NULL
        AND (${ownerMenuReady})
        AND (${ownerOperatingStatusReady})
        AND (${ownerStorefrontActionReady})
        AND (${ownerMenuDraftReady})
        AND (${ownerMenuDraftEditReady})
        AND (${ownerTransferReady})
        -- The previous API can read this same database during rollback.
        -- Both triggers must be active for ordinary application writes.
        AND EXISTS (
          SELECT 1 FROM pg_catalog.pg_trigger
          WHERE tgrelid=businesses AND tgname='qmaps_clear_transferred_cover'
            AND tgfoid=to_regprocedure('qmaps_private.clear_transferred_cover()')
            AND tgenabled IN ('O','A')
        )
        AND EXISTS (
          SELECT 1 FROM pg_catalog.pg_trigger
          WHERE tgrelid=to_regclass('qmaps_private.gallery_covers') AND tgname='qmaps_check_cover_owner'
            AND tgfoid=to_regprocedure('qmaps_private.check_cover_owner()')
            AND tgenabled IN ('O','A')
        )
        AND EXISTS (
          SELECT 1 FROM pg_catalog.pg_trigger
          WHERE tgrelid=to_regclass('public.reviews') AND tgname='qmaps_check_review_attribution'
            AND tgfoid=to_regprocedure('qmaps_private.check_review_attribution()')
            AND tgenabled IN ('O','A')
        )
        AND (${ownerTransferPagingReady})
        AND (${ownerTransferInitiationReady})
        AND (${ownerReviewsReady})
        AND (${ownerPostWithdrawalReady})
        AND (${ownerPostEditReady})
        AND (${directoryPreferenceKeyReady})
        AND (${claimStateReady})
        AND (${claimSubmissionReceiptReady})
        AND (${claimSubmissionReady})
        AND (${legacyClaimSubmissionReady})
        AND (${claimRejectionReady})
        AND (${claimQueueReady})
        AND (${claimDecisionReady})
        AND (${claimDecisionReceiptReady})
        AND (${claimDecisionHistoryReady})
        AND (${listingReportModerationReady})
        AND (${ownClaimHistoryReady})
        AND (${ownReviewHistoryReady})
        AND (${messagingReady})
        -- Withdrawal readiness includes the validation trigger shared by all claim writers.
        AND (${claimWithdrawalReady})
        AND (${linkedClaimWithdrawalReady})
        AND has_function_privilege('anon',to_regprocedure('${publicMenuSignature}'),'EXECUTE') IS TRUE
        AND has_function_privilege('authenticated',to_regprocedure('${publicMenuSignature}'),'EXECUTE') IS TRUE
        AND has_function_privilege('authenticated',
          to_regprocedure('public.qmaps_show_verified_restaurant_category(uuid,text,text)'),'EXECUTE') IS TRUE
        -- A public listing and a scoped claim decision resolve these
        -- functions under different roles, independently of the gateway.
        AND NOT EXISTS (
          SELECT 1 FROM (VALUES ('anon'::name), ('authenticated'::name)) AS scoped(role_name)
          WHERE has_schema_privilege(role_name,to_regnamespace('auth'),'USAGE') IS DISTINCT FROM true
             OR has_function_privilege(role_name,to_regprocedure('public.qmaps_is_demo_place(uuid,text)'),'EXECUTE') IS DISTINCT FROM true
             OR has_function_privilege(role_name,to_regprocedure('public.qmaps_can_see_publisher(uuid)'),'EXECUTE') IS DISTINCT FROM true
             OR has_function_privilege(role_name,to_regprocedure('auth.uid()'),'EXECUTE') IS DISTINCT FROM true
             OR has_function_privilege(role_name,to_regprocedure('public.has_role(uuid,public.app_role)'),'EXECUTE') IS DISTINCT FROM true
        )
        AND NOT EXISTS (
          -- Session and console queries use the gateway. Scoped queries
          -- switch to authenticated, which has separate column grants.
          SELECT 1 FROM (VALUES
            (current_user, 'qmaps_private.sessions', 'SELECT', ARRAY['token_hash','user_id','expires_at']),
            (current_user, 'qmaps_private.sessions', 'INSERT', ARRAY['token_hash','user_id','expires_at']),
            (current_user, 'qmaps_private.attempts', 'SELECT', ARRAY['key','expires_at','attempts']),
            (current_user, 'qmaps_private.attempts', 'INSERT', ARRAY['key','expires_at','attempts']),
            (current_user, 'qmaps_private.attempts', 'UPDATE', ARRAY['attempts']),
            (current_user, 'public.businesses', 'SELECT', ARRAY['is_active']),
            -- Both creation routes write the listing as its owner. The keyed
            -- route reads and records the receipt under the gateway role.
            ('authenticated', 'public.businesses', 'INSERT', ARRAY['name','city','address','owner_user_id']),
            (current_user, 'qmaps_private.place_creation_requests', 'SELECT', ARRAY['user_id','request_id','place_id','payload_hash','name','city']),
            (current_user, 'qmaps_private.place_creation_requests', 'INSERT', ARRAY['user_id','request_id','place_id','payload_hash','name','city']),
            ('authenticated', 'public.user_roles', 'SELECT', ARRAY['user_id','role']),
            -- Both listing views read the storefront action. Only the anonymous
            -- feed orders by created_at. Idempotent owner posts also supply id.
            ('anon', 'public.business_content', 'SELECT', ARRAY['id','business_id','kind','title','body','link_url','is_published','created_at']),
            ('authenticated', 'public.business_content', 'SELECT', ARRAY['id','business_id','kind','title','body','link_url','is_published']),
            ('authenticated', 'public.business_content', 'INSERT', ARRAY['id','business_id','kind','title','body','is_published']),
            -- GET settings uses anon. The join policy also reads settings as the requester.
            ('anon', 'public.guest_services', 'SELECT', ARRAY['business_id','reservations','waitlist']),
            ('authenticated', 'public.guest_services', 'SELECT', ARRAY['business_id','reservations','waitlist']),
            ('authenticated', 'public.guest_services', 'INSERT', ARRAY['business_id','reservations','waitlist']),
            ('authenticated', 'public.guest_services', 'UPDATE', ARRAY['reservations','waitlist']),
            ('authenticated', 'public.guest_requests', 'SELECT', ARRAY['id','business_id','user_id','kind','guest_name','party_size','status','created_at']),
            ('authenticated', 'public.guest_requests', 'INSERT', ARRAY['business_id','kind','guest_name','party_size']),
            ('authenticated', 'public.guest_requests', 'UPDATE', ARRAY['status']),
            ('authenticated', 'public.categories', 'SELECT', ARRAY['id','slug','name','icon','sort_order','is_active']),
            ('authenticated', 'public.business_categories', 'SELECT', ARRAY['business_id','category_id']),
            ('authenticated', 'public.qmaps_effective_directory_categories', 'SELECT', ARRAY['business_id','category_id']),
            ('authenticated', 'public.qmaps_verified_restaurant_categories', 'SELECT', ARRAY['business_id','category_id']),
            ('authenticated', 'public.qmaps_directory_preferences', 'SELECT', ARRAY['user_id','business_id','viewed_at','dismissed']),
            ('authenticated', 'public.qmaps_directory_preferences', 'INSERT', ARRAY['user_id','business_id','viewed_at','dismissed']),
            ('authenticated', 'public.qmaps_directory_preferences', 'UPDATE', ARRAY['viewed_at','dismissed'])
          ) AS required(role_name,relation_name,privilege_name,columns_needed)
          CROSS JOIN LATERAL unnest(required.columns_needed) AS needed(column_name)
          LEFT JOIN pg_catalog.pg_attribute AS a ON a.attrelid=to_regclass(required.relation_name)
            AND a.attname=needed.column_name AND a.attnum>0 AND NOT a.attisdropped
          WHERE has_column_privilege(required.role_name,a.attrelid,a.attnum,required.privilege_name) IS DISTINCT FROM true
        )
        AND NOT EXISTS (
          -- Both roles open listings and search the directory (including
          -- nearby). These reads also cover the owner's direct editor columns.
          SELECT 1 FROM (VALUES ('id'), ('name'), ('city'), ('owner_user_id'), ('description'),
            ('is_active'), ('status'), ('phone'), ('website'), ('address'), ('region'),
            ('postal_code'), ('latitude'), ('longitude'), ('hours_json'), ('hours'), ('special_hours'),
            ('founding_year'), ('business_history'), ('attributes'), ('amenities'), ('payment_methods'),
            ('languages'), ('accessibility'), ('is_claimed'), ('price_level'), ('avg_rating'),
            ('reviews_count'), ('is_open'), ('image_url'), ('photos'), ('created_at'), ('location')
          ) AS needed(column_name)
          CROSS JOIN (VALUES ('anon'::name), ('authenticated'::name)) AS scoped(role_name)
          LEFT JOIN pg_catalog.pg_attribute AS attribute ON attribute.attrelid=businesses
            AND attribute.attname=needed.column_name AND attribute.attnum>0 AND NOT attribute.attisdropped
          WHERE has_column_privilege(scoped.role_name,businesses,attribute.attnum,'SELECT') IS DISTINCT FROM true
        )
        AND NOT EXISTS (
          SELECT 1 FROM (VALUES
            ('public.qmaps_pending_place_claims_with_availability()'),
            ('public.qmaps_decide_place_claim(uuid,text,boolean)'),
            ('public.qmaps_edit_owned_place_profile(uuid,text,text)'),
            ('public.qmaps_edit_owned_place_profile_guarded(uuid,text,text,text,text)'),
            ('public.qmaps_edit_owned_place_description_guarded(uuid,text,text,text)'),
            ('public.qmaps_edit_owned_place_contact_guarded(uuid,text,text,text,text)'),
            ('public.qmaps_edit_owned_place_address_guarded(uuid,text,text,text,text,text,text,text,text)'),
            ('public.qmaps_set_owned_place_categories_guarded(uuid,uuid[],uuid[])'),
            ('public.qmaps_set_owned_place_hours_guarded(uuid,jsonb,text,jsonb)'),
            ('public.qmaps_set_owned_place_special_hours_guarded(uuid,jsonb,jsonb)'),
            ('public.qmaps_set_owned_place_history_guarded(uuid,integer,text,integer,text)'),
            ('public.qmaps_set_owned_place_attributes_guarded(uuid,text[],text[],text[],text[],text[],text[])'),
            ('public.qmaps_set_owned_place_amenities_guarded(uuid,jsonb,text[],jsonb,jsonb,text[])'),
            ('public.qmaps_read_owned_place_subscription(uuid)')
          ) AS required(signature)
          WHERE has_function_privilege('authenticated',to_regprocedure(signature),'EXECUTE') IS DISTINCT FROM true
        )
        AND NOT EXISTS (
          SELECT 1 FROM (VALUES
            ('qmaps_private.billing_read_business(uuid,uuid)'),
            ('qmaps_private.billing_read_subscription(uuid,uuid)'),
            ('qmaps_private.billing_claim_checkout(uuid,uuid,text,text,text,text,jsonb,text,uuid,text,text)'),
            ('qmaps_private.billing_attach_checkout(uuid,uuid,uuid,text,text)'),
            ('qmaps_private.billing_stripe_receipt_exists(text)'),
            ('qmaps_private.billing_apply_stripe_event(text,text,uuid,uuid,jsonb,jsonb,boolean)')
          ) AS required(signature)
          WHERE has_function_privilege(to_regprocedure(signature),'EXECUTE') IS DISTINCT FROM true
        ), false) AS ready
      FROM dependencies
    `).catch(error => {
      // Schema lookup itself can fail if the gateway loses USAGE.
      if (error.code === "42501") return { rows: [] };
      throw error;
    });
    if (schema?.ready !== true) throw new ApiError(503, "Service temporairement indisponible");
    return reply(res, 200, {
      service: "QMAPS",
      database: "PostgreSQL",
      version: 1,
    });
  }
  if (
    /^\/v1\/accounts\/(register|login|recover)$/.test(path) &&
    method === "POST"
  ) {
    const action = path.split("/").pop();
    const result = await account(
      pool,
      action,
      await body(req),
      req.socket.remoteAddress || "local",
    );
    if (browser) {
      writeCookie(result.token, result.expires_in);
      const { token: unused, ...safe } = result;
      return reply(res, action === "register" ? 201 : 200, safe);
    }
    return reply(res, action === "register" ? 201 : 200, result);
  }
  if (path === "/v1/accounts/logout" && method === "POST") {
    if (browser) writeCookie("", 0);
    if (authorization) {
      try {
        await logout(pool, authorization);
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 401)) throw error;
      }
    }
    return reply(res, 204);
  }
  const id = await userFor(pool, authorization);
  if (await handleMessagingRoute({ req, res, url, path, method, id, pool, body, ApiError, reply, scoped })) return;
  if (await handleBusinessMailRoute({ req, res, url, path, method, id, body, ApiError, reply, scoped })) return;
  if (await handleProjectRequestsRoute({ req, res, url, path, method, id, body, ApiError, reply, scoped })) return;
  if (ownerMenuDraftEdit && (method === "GET" || method === "PUT")) {
    const viewer = requireUser(id);
    const accounts = url.searchParams.getAll("account");
    if (accounts.length !== 1 || accounts[0].length !== 36 || !uuidValue.test(accounts[0]))
      throw new ApiError(400, "Compte de gestion invalide");
    checkExpectedAccount(url.searchParams, viewer);
    const [, placeId, itemId] = ownerMenuDraftEdit;
    if (![placeId, itemId].every(value => value.length === 36 && uuidValue.test(value)))
      throw new ApiError(404, "Introuvable");
    const change = method === "PUT" ? menuDraftContentInput(await body(req, 32768)) : null;
    try {
      const result = await scoped(viewer, async db => {
        const { rows: [access] } = await db.query(`SELECT ${draftReadGrant} AS readable,
          ${draftWriteGrant} AS writable, (${ownerMenuReady}) AS ready`);
        if (access.readable === null && access.writable === null) throw new ApiError(404, "Introuvable");
        if (!access.readable) {
          if (change) return null;
          throw new ApiError(503, "Lecture du brouillon temporairement indisponible.");
        }
        if (!change || !access.writable || !access.ready) {
          // The receipt also checks current ownership, visibility and currency.
          const receipt = await db.query("SELECT * FROM public.qmaps_read_owned_menu_draft_content($1,$2)", [placeId, itemId]);
          return change && receipt.rowCount ? null : receipt;
        }
        return db.query("SELECT * FROM public.qmaps_set_owned_menu_draft_content($1,$2,$3,$4,$5,$6,$7,true)",
          [placeId, itemId, ...change]);
      }, { readOnly: method === "GET" });
      // Only the preflight can prove no mutation was attempted. A failure
      // during the write must still be reconciled by reading its receipt.
      if (result === null) return reply(res, 503, {
        code: "menu_draft_content_not_attempted", error: "Modification du brouillon temporairement indisponible.",
      });
      return reply(res, 200, first(result));
    } catch (error) {
      if (error?.code === "P4090") throw new ApiError(409, "Le brouillon a changé depuis sa lecture");
      throw error;
    }
  }
  if (ownerMenuDraft && (method === "GET" || method === "POST")) {
    const viewer = requireUser(id);
    const accounts = url.searchParams.getAll("account");
    if (accounts.length !== 1 || accounts[0].length !== 36 || !uuidValue.test(accounts[0]))
      throw new ApiError(400, "Compte de gestion invalide");
    checkExpectedAccount(url.searchParams, viewer);
    const [, placeId, exactRequest] = ownerMenuDraft;
    if (placeId.length !== 36 || !uuidValue.test(placeId)) throw new ApiError(404, "Introuvable");
    if (method === "GET" && exactRequest) {
      const requestId = claimRequestId({ requestId: exactRequest });
      const result = await scoped(viewer, async db => {
        const { readable } = await editorRoutines(db, menuDraftReader, menuDraftWriter);
        if (!readable) throw new ApiError(503, "Lecture du reçu du brouillon temporairement indisponible.");
        return db.query("SELECT * FROM public.qmaps_read_owned_menu_draft($1,$2)", [placeId, requestId]);
      }, { readOnly: true });
      return reply(res, 200, first(result));
    }
    if (method === "POST" && !exactRequest) {
      const values = menuDraftInput(await body(req, 32768));
      try {
        const result = await scoped(viewer, async db => {
          // Do not create an item if its receipt cannot be checked after a lost response.
          const { readable, writable } = await editorRoutines(db, menuDraftReader, menuDraftWriter);
          if (!readable || !writable) return null;
          return db.query("SELECT * FROM public.qmaps_create_owned_menu_draft($1,$2,$3,$4,$5,$6)", [placeId, ...values]);
        });
        // Only the preflight can prove this POST never reached the writer.
        if (result === null) return reply(res, 503, {
          code: "menu_draft_not_attempted", error: "Création du brouillon temporairement indisponible.",
        });
        return reply(res, 201, first(result));
      } catch (error) {
        if (error?.code === "P4090") throw new ApiError(409, "La référence du brouillon est déjà utilisée.");
        throw error;
      }
    }
    throw new ApiError(404, "Introuvable");
  }
  if (ownerMenu && (method === "GET" || (method === "PUT" && ownerMenu[2]))) {
    const viewer = requireUser(id);
    const accounts = url.searchParams.getAll("account");
    if (accounts.length !== 1 || accounts[0].length !== 36 || !uuidValue.test(accounts[0]))
      throw new ApiError(400, "Compte de gestion invalide");
    checkExpectedAccount(url.searchParams, viewer);
    const [, place, item] = ownerMenu;
    if (![place, ...(item ? [item] : [])].every(value => value.length === 36 && uuidValue.test(value)))
      throw new ApiError(404, "Introuvable");
    const cursor = item ? null : ownerMenuCursor(url.searchParams);
    const change = method === "PUT" ? ownerMenuAvailabilityFields(await body(req)) : null;
    try {
      const result = await scoped(viewer, async db => {
        const { rows: [access] } = await db.query(`SELECT ${menuListGrant} AS listable,
          ${menuReadGrant} AS readable, ${menuWriteGrant} AS writable`);
        if (access.listable === null && access.readable === null && access.writable === null)
          throw new ApiError(404, "Introuvable");
        if (cursor) {
          if (!access.listable) throw new ApiError(503, "Lecture du menu temporairement indisponible.");
          return db.query("SELECT * FROM public.qmaps_list_owned_menu($1,$2,$3)", [place, ...cursor]);
        }
        if (!access.readable) throw new ApiError(503, "Lecture de la disponibilité temporairement indisponible.");
        if (!change || !access.writable || !access.listable) {
          const receipt = await db.query("SELECT * FROM public.qmaps_read_owned_menu_availability($1,$2)", [place, item]);
          if (!change || !receipt.rowCount) return receipt;
          throw new ApiError(503, "Modification de la disponibilité temporairement indisponible.");
        }
        return db.query("SELECT * FROM public.qmaps_set_owned_menu_availability($1,$2,$3,$4,$5,true,$6)",
          [place, item, ...change, termsVersion]);
      }, { readOnly: method === "GET" });
      const { nextSortOrder, nextItemId, ...row } = first(result);
      return reply(res, 200, cursor
        ? { ...row, nextCursor: nextItemId ? encodeOwnerMenuCursor(nextSortOrder, nextItemId) : null }
        : row);
    } catch (error) {
      if (error?.code === "P4090") throw new ApiError(409, "La disponibilité de cet article a changé depuis sa lecture");
      if (error?.code === "P4031") throw new ApiError(403, "Publication suspendue");
      if (error?.code === "P4032") throw new ApiError(403, "Acceptez les conditions de publication dans votre compte QMAPS.");
      if (error?.code === "P4001") throw new ApiError(400, "Le nom de cet article ne peut pas être publié.");
      throw error;
    }
  }
  if (ownerOperatingStatus && (method === "GET" || method === "PUT")) {
    const viewer = requireUser(id);
    const accounts = url.searchParams.getAll("account");
    if (accounts.length !== 1 || accounts[0].length !== 36 || !uuidValue.test(accounts[0]))
      throw new ApiError(400, "Compte de gestion invalide");
    checkExpectedAccount(url.searchParams, viewer);
    const place = ownerOperatingStatus[1];
    if (place.length !== 36 || !uuidValue.test(place)) throw new ApiError(404, "Introuvable");
    const change = method === "PUT" ? ownedOperatingStatusFields(await body(req)) : null;
    try {
      const result = await scoped(viewer, async db => {
        // The catalogue and health checks require both routines. An editor
        // already open can still verify the receipt when only the writer is down.
        const { readable, writable } = await editorRoutines(db, operatingStatusReader, operatingStatusWriter);
        if (!readable) throw new ApiError(503, "Lecture du statut d’activité temporairement indisponible.");
        if (!change || !writable) {
          const receipt = await db.query("SELECT * FROM public.qmaps_read_owned_operating_status($1)", [place]);
          if (!change || !receipt.rowCount) return receipt;
          throw new ApiError(503, "Modification du statut d’activité temporairement indisponible.");
        }
        return db.query("SELECT * FROM public.qmaps_set_owned_operating_status($1,$2,$3,$4,true)", [place, ...change]);
      }, { readOnly: method === "GET" });
      return reply(res, 200, first(result));
    } catch (error) {
      if (error?.code === "P4090") throw new ApiError(409, "Le statut d’activité a changé depuis sa lecture");
      throw error;
    }
  }
  if (ownerStorefrontAction && (method === "GET" || method === "PUT")) {
    const viewer = requireUser(id);
    const accounts = url.searchParams.getAll("account");
    if (accounts.length !== 1 || accounts[0].length !== 36 || !uuidValue.test(accounts[0]))
      throw new ApiError(400, "Compte de gestion invalide");
    checkExpectedAccount(url.searchParams, viewer);
    const place = ownerStorefrontAction[1];
    if (place.length !== 36 || !uuidValue.test(place)) throw new ApiError(404, "Introuvable");
    const change = method === "PUT" ? storefrontActionUpdate(await body(req, 65536)) : null;
    let termsError;
    if (change?.published) {
      try {
        await requirePublishingTerms(viewer);
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 403)) throw error;
        termsError = error;
      }
    }
    try {
      const result = await scoped(viewer, async db => {
        const { readable, writable } = await editorRoutines(db, storefrontActionReader, storefrontActionWriter);
        if (!readable) {
          if (change) return null;
          throw new ApiError(503, "Lecture du bouton d’action temporairement indisponible.");
        }
        if (!change || !writable || termsError) {
          // Check ownership before reporting a refusal. Keep receipts readable
          // even when this editor is no longer offered in the catalogue.
          const receipt = await db.query("SELECT * FROM public.qmaps_read_owned_storefront_action($1)", [place]);
          if (!change || !receipt.rowCount) return receipt;
          if (termsError) throw termsError;
          return null;
        }
        return db.query("SELECT * FROM public.qmaps_set_owned_storefront_action($1,$2,$3,$4,$5,$6)",
          [place, change.expected, change.title, change.body, change.linkUrl, change.published]);
      }, { readOnly: method === "GET" || !!termsError });
      // Never tell the client a retry is safe after dispatching the write.
      if (result === null) return reply(res, 503, {
        code: "storefront_action_not_attempted", error: "Enregistrement du bouton d’action temporairement indisponible.",
      });
      return reply(res, 200, first(result));
    } catch (error) {
      if (error?.code === "P4090") throw new ApiError(409, "Le bouton d’action a changé depuis sa lecture");
      throw error;
    }
  }
  if (ownerTransfer) {
    const viewer = requireUser(id);
    const accounts = url.searchParams.getAll("account");
    if (accounts.length !== 1 || accounts[0].length !== 36 || !uuidValue.test(accounts[0]))
      throw new ApiError(400, "Compte de gestion invalide");
    checkExpectedAccount(url.searchParams, viewer);
    const [, target, rawDecision] = ownerTransfer;
    const decision = rawDecision?.toLowerCase();
    if (method === "GET" && target?.toLowerCase() === "requests" && rawDecision) {
      const requestId = claimRequestId({ requestId: rawDecision });
      const result = await scoped(viewer, async db => {
        if (!await transferAvailable(db, `(${transferIntakeStore}) AND (${transferCreationReceiptReady})`))
          throw new ApiError(503, "Reçu de création temporairement indisponible");
        return db.query("SELECT * FROM public.qmaps_read_owner_transfer_initiation($1)", [requestId]);
      }, { readOnly: true });
      return reply(res, 200, first(result));
    }
    if (method === "POST" && !target) {
      try {
        const result = await scoped(viewer, async db => {
          const available = await transferAvailable(db,
            `(${transferQueueStore}) AND (${transferWriteReady}) AND (${transferIntakeStore}) AND (${transferCreationReady})`);
          const fields = ownerTransferInitiation(await body(req));
          if (!available) return null;
          return db.query("SELECT * FROM public.qmaps_create_owner_transfer_initiation($1,$2,$3,$4,$5)", fields);
        }).catch(onConstraintRollback("public.business_owner_transfer_requests", "qmaps_private.owner_transfer_initiations"));
        if (result === null || result === constraintRolledBack) return reply(res, 503, {
          code: result === null ? "transfer_creation_not_attempted" : "transfer_creation_rolled_back",
          error: "Création indisponible. Vérifiez à nouveau le transfert avant de confirmer.",
        });
        return reply(res, 201, first(result));
      } catch (error) {
        if (error?.code === "P4090") return reply(res, 409, {
          code: "transfer_creation_conflict",
          error: "Le transfert ne peut pas être enregistré dans cet état.",
        });
        throw error;
      }
    }
    const paged = target?.toLowerCase() === "page";
    if (method === "GET" && !decision && (!target || paged)) {
      // A missing queue function is not a change in the viewer's role.
      // Keep the other projection and the individual receipt independent.
      const queueReady = paged ? ownerTransferPagingReady : transferListReady;
      const result = await scoped(viewer, async db => {
        if (!await transferAvailable(db, `(${transferQueueStore}) AND (${transferVersionReady}) AND (${queueReady})`))
          throw new ApiError(404, "Introuvable");
        if (!paged)
          return db.query(`SELECT ${transferProjection} FROM public.qmaps_pending_owner_transfers() q ORDER BY q."createdAt",q.id`);
        const cursor = timestampCursor(url.searchParams, "Curseur de transfert invalide");
        return db.query(`SELECT ${transferProjection} FROM public.qmaps_pending_owner_transfers_page($1,$2) q ORDER BY q."createdAt",q.id`, cursor);
      }, { readOnly: true });
      if (!paged) return reply(res, 200, result.rows);
      const items = result.rows.slice(0, ownerTransferPageSize).map(({ cursorTime, ...row }) => row);
      const last = result.rows[ownerTransferPageSize - 1];
      const nextCursor = result.rows.length > ownerTransferPageSize ? encodeTimestampCursor(last.cursorTime, last.id) : null;
      return reply(res, 200, { items, nextCursor });
    }
    if (target && (target.length !== 36 || !uuidValue.test(target)))
      throw new ApiError(404, "Demande introuvable");
    if (method === "GET" && !decision) {
      const result = await scoped(viewer, async db => {
        const unavailable = "Reçu du transfert temporairement indisponible";
        if (!await transferAvailable(db, `(${transferReceiptStore}) AND (${transferReceiptReady})`))
          throw new ApiError(503, unavailable);
        // The reader returns an archived decision before consulting the live
        // queue. A missing table, column or incompatible projection in the
        // fallback must not prevent reading a decision already archived.
        try {
          return await db.query("SELECT * FROM public.qmaps_read_owner_transfer_decision($1)", [target]);
        } catch (error) {
          if (["42P01", "42703", "42804", "42883"].includes(error?.code)) throw new ApiError(503, unavailable);
          throw error;
        }
      }, { readOnly: true });
      return reply(res, 200, first(result));
    }
    if (method === "POST" && target && ["approve", "reject"].includes(decision)) {
      const [place, previousOwner, successor, note, reviewVersion] = ownerTransferDecision(await body(req));
      try {
        const result = await scoped(viewer, async db => {
          if (!await transferAvailable(db, `(${transferDecisionStore}) AND (${transferDecisionReady})`)) return null;
          return db.query(
            "SELECT * FROM public.qmaps_decide_reviewed_owner_transfer($1,$2,$3,$4,$5,$6,$7)",
            [target, place, previousOwner, successor, decision === "approve" ? "approved" : "rejected", note, reviewVersion],
          );
        }).catch(onConstraintRollback(
          "public.business_owner_transfer_requests", "qmaps_private.owner_transfer_decisions",
          ...(decision === "approve" ? ["public.businesses"] : []),
        ));
        if (result === null || result === constraintRolledBack) return reply(res, 503, {
          code: result === null ? "transfer_decision_not_attempted" : "transfer_decision_rolled_back",
          error: "Décision indisponible. Vérifiez à nouveau le transfert avant de confirmer.",
        });
        return reply(res, 200, first(result));
      } catch (error) {
        if (error?.code === "P4090") return reply(res, 409, {
          code: "transfer_decision_conflict",
          error: "La demande ou le propriétaire a changé.",
        });
        throw error;
      }
    }
    throw new ApiError(404, "Introuvable");
  }
  if (ownReview) {
    const viewer = requireUser(id);
    const accounts = url.searchParams.getAll("account");
    if (accounts.length !== 1 || accounts[0].length !== 36 || !uuidValue.test(accounts[0]))
      throw new ApiError(400, "Compte de lecture invalide");
    checkExpectedAccount(url.searchParams, viewer);
    const result = await scoped(viewer, db => readOwnReview(db, ownReview[1], viewer), { readOnly: true });
    // The private receipt and the ownership hint come from the same snapshot.
    // Keep the existing customer receipt unchanged on unassigned listings too.
    const { isOwner, ...receipt } = first(result);
    return reply(res, 200, isOwner ? { ...receipt, isOwner: true } : receipt);
  }
  if (ownReviewHistory && method === "GET") {
    const viewer = requireUser(id);
    const accounts = url.searchParams.getAll("account");
    if (accounts.length !== 1 || accounts[0].length !== 36 || !uuidValue.test(accounts[0]))
      throw new ApiError(400, "Compte de lecture invalide");
    checkExpectedAccount(url.searchParams, viewer);
    const history = await scoped(viewer, async db => {
      const { rows: [{ available }] } = await db.query(`SELECT (${ownReviewHistoryReady}) AS available`);
      if (!available) throw new ApiError(404, "Introuvable");
      return db.query("SELECT * FROM public.qmaps_own_review_history()");
    }, { readOnly: true });
    return reply(res, 200, { account: viewer, items: history.rows.slice(0, 25), truncated: history.rows.length > 25 });
  }
  if (ownerPost || (ownerPostContent && (method === "GET" || method === "PUT"))) {
    const viewer = requireUser(id);
    const accounts = url.searchParams.getAll("account");
    if (accounts.length !== 1 || accounts[0].length !== 36 || !uuidValue.test(accounts[0]))
      throw new ApiError(400, "Compte de gestion invalide");
    checkExpectedAccount(url.searchParams, viewer);
    const targets = (ownerPostContent || ownerPost).slice(1);
    if (targets.some(value => value.length !== 36 || !uuidValue.test(value)))
      throw new ApiError(404, "Introuvable");
    const readOnly = method === "GET";
    let fields, termsError;
    if (method === "PUT") {
      try {
        await requirePublishingTerms(viewer);
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 403)) throw error;
        termsError = error;
      }
      if (!termsError) fields = ownedPostContentFields(await body(req, postEditBodyLimit));
    }
    try {
      const result = await scoped(viewer, async db => {
        // Content disappears on withdrawal. The separate status receipt
        // survives it, so an outage must affect only its own pair of routines.
        const { readable, writable } = ownerPostContent
          ? await editorRoutines(db, postContentReader, postEditWriter)
          : await editorRoutines(db, postStatusReader, postWithdrawalWriter);
        if (!readable) {
          if (!readOnly) return null;
          throw new ApiError(503, "Lecture de l’actualité temporairement indisponible.");
        }
        if (readOnly || !writable || termsError) {
          // Check the exact owner and publication before reporting a refusal.
          const receipt = await db.query(ownerPostContent
            ? "SELECT * FROM public.qmaps_read_owned_post_content($1,$2)"
            : "SELECT * FROM public.qmaps_read_owned_post($1,$2)", targets);
          if (readOnly || !receipt.rowCount) return receipt;
          if (termsError) throw termsError;
          return null;
        }
        if (method === "DELETE") return db.query("SELECT * FROM public.qmaps_withdraw_owned_post($1,$2)", targets);
        return db.query("SELECT * FROM public.qmaps_edit_owned_post_content_guarded($1,$2,$3,$4,$5,$6)",
          [...targets, ...fields]);
      }, { readOnly: readOnly || !!termsError });
      // Only the preflight can prove the writer was never called.
      if (result === null) return reply(res, 503, ownerPostContent
        ? { code: "post_edit_not_attempted", error: "Modification de l’actualité temporairement indisponible." }
        : { code: "post_withdrawal_not_attempted", error: "Retrait de l’actualité temporairement indisponible." });
      return reply(res, 200, first(result));
    } catch (error) {
      if (method === "PUT" && error?.code === "P4090") throw new ApiError(409, "La publication a changé depuis sa lecture");
      throw error;
    }
  }
  const ownerReviews = ownerReviewsRoute.exec(path);
  if (ownerReviews && method === "GET") {
    res.setHeader("Cache-Control", "private, no-store");
    const viewer = requireUser(id);
    if (url.searchParams.getAll("account").length !== 1 || !url.searchParams.get("account"))
      throw new ApiError(400, "Compte de gestion requis");
    checkExpectedAccount(url.searchParams, viewer);
    const placeId = ownerReviews[1].toLowerCase();
    const selection = ownerReviewSelection(url.searchParams, placeId, viewer);
    return reply(res, 200, await scoped(viewer, db => readOwnerReviews(db, placeId, viewer, selection), { readOnly: true }));
  }
  const currentWaitlist = currentWaitlistRoute.exec(path);
  if (currentWaitlist && method === "GET") {
    res.setHeader("Cache-Control", "private, no-store");
    const viewer = requireUser(id);
    requireBoundAccount(url.searchParams, viewer);
    const { rows: [request] } = await scoped(viewer, async db => {
      await ownWaitlistAvailable(db);
      return db.query(
        `SELECT id,status FROM public.guest_requests
         WHERE business_id=$1 AND user_id=$2 AND kind='waitlist'
         AND status IN ('pending','accepted')`,
        [currentWaitlist[1], viewer],
      );
    }, { readOnly: true });
    return reply(res, 200, { request: request ?? null });
  }
  const ownRequest = ownWaitlistRoute.exec(path);
  if (ownRequest && ["GET", "PATCH"].includes(method)) {
    res.setHeader("Cache-Control", "private, no-store");
    const viewer = requireUser(id);
    checkExpectedAccount(url.searchParams, viewer);
    if (method === "GET") return reply(res, 200, await scoped(viewer, async db => {
      await ownWaitlistAvailable(db);
      return ownWaitlistStatus(db, ownRequest[1], viewer, ownRequest[2]);
    }, { readOnly: true }));
    if (url.searchParams.getAll("account").length !== 1 || !url.searchParams.get("account"))
      throw new ApiError(400, "Compte de la demande requis");
    const change = await body(req, 1024);
    if (Object.keys(change).length !== 2 || !["pending", "accepted"].includes(change.from) || change.to !== "cancelled")
      throw new ApiError(400, "Annulation de liste d’attente invalide");
    const result = await scoped(viewer,
      db => cancelOwnWaitlist(db, ownRequest[1], viewer, ownRequest[2], change.from));
    if (result === null) return reply(res, 503, {
      code: "waitlist_cancellation_not_attempted", error: "Annulation temporairement indisponible.",
    });
    return reply(res, 200, result);
  }
  const waitlist = ownerWaitlistRoute.exec(path);
  if (waitlist && (method === "GET" || (waitlist[2] && method === "PATCH"))) {
    res.setHeader("Cache-Control", "private, no-store");
    const viewer = requireUser(id);
    checkExpectedAccount(url.searchParams, viewer);
    const [, place, request] = waitlist;
    const cursor = !request && waitlistCursor(url.searchParams);
    const transition = method === "PATCH" && waitlistTransition(await body(req));
    const result = await scoped(viewer, async db => {
      // A receipt needs neither the guest's details nor write access.
      const fields = ["id", "business_id", "kind", "status"];
      if (!request) fields.push("guest_name", "party_size", "created_at");
      if (!await canReadOwnedFields(db, [], { guest_requests: fields })) {
        if (transition) return null;
        throw new ApiError(503, "Lecture de la liste d’attente temporairement indisponible.");
      }
      if (!request) return ownerWaitlist(db, place, viewer, cursor);
      if (!transition) return ownerWaitlistStatus(db, place, viewer, request);
      return decideWaitlist(db, place, viewer, request, transition);
    }, { readOnly: method === "GET" });
    if (result === null) return reply(res, 503, {
      code: "waitlist_decision_not_attempted", error: "Décision temporairement indisponible.",
    });
    return reply(res, 200, result);
  }
  if (path === "/v1/me/claims" && method === "GET") {
    res.setHeader("Cache-Control", "private, no-store");
    const viewer = requireUser(id);
    const after = ownClaimHistoryCursor(url.searchParams);
    checkExpectedAccount(url.searchParams, viewer);
    return reply(res, 200, await scoped(viewer, async db => {
      const { rows: [capability] } = await db.query(
        `SELECT (${ownClaimHistoryReady}) AS available, (${claimWithdrawalContextReady}) AS withdrawals`,
      );
      // A reader can become unavailable between pages without invalidating the session.
      if (!capability.available || !await canReadManagement(db))
        throw new ApiError(503, "Suivi des demandes temporairement indisponible");
      return ownClaimHistory(db, after, hasExactAccount(url.searchParams, viewer) && capability.withdrawals);
    }, { readOnly: true }));
  }
  if (placeClaimWithdrawal && ["GET", "POST"].includes(method)) {
    const viewer = requireUser(id);
    checkExpectedAccount(url.searchParams, viewer);
    if (!hasExactAccount(url.searchParams, viewer)) throw new ApiError(400, "Compte de suivi invalide");
    const [, place, claim] = placeClaimWithdrawal;
    const subject = { account: viewer, placeId: place.toLowerCase(), claimId: claim.toLowerCase() };
    const write = method === "POST";
    if (url.searchParams.has("requestId")) {
      if (write) throw new ApiError(400, "Référence de dépôt réservée à la lecture");
      subject.requestId = claimReceiptRequestId(url.searchParams);
    }
    if (write) {
      const data = await body(req, 1024);
      if (Object.keys(data).length !== 1 || data.confirmed !== true)
        throw new ApiError(400, "Confirmation du retrait requise");
    }
    const result = await scoped(viewer, async db => {
      const readiness = write ? claimWithdrawalReady :
        subject.requestId ? linkedClaimWithdrawalReady : claimWithdrawalReceiptReady;
      const storage = subject.requestId ? linkedWithdrawalReceiptStore : withdrawalReceiptStore;
      const { rows: [capability] } = await db.query(
        `SELECT (${readiness}) AS available, (${storage}) AS "storageReady"`,
      );
      if (!capability.available || !capability.storageReady) {
        if (write) return null;
        if (!capability.storageReady) throw new ApiError(503, "Lecture du retrait temporairement indisponible");
        throw new ApiError(404, "Retrait des demandes indisponible");
      }
      return claimWithdrawal(db, subject, write);
    }, { readOnly: !write }).catch(write ? onConstraintRollback("public.business_claim_requests") : undefined);
    if (result === null || result === constraintRolledBack) return reply(res, 503, {
      code: result === null ? "claim_withdrawal_not_attempted" : "claim_withdrawal_rolled_back",
      error: "Retrait indisponible. Vérifiez la demande avant de confirmer à nouveau.",
    });
    return reply(res, 200, result);
  }
  if (claimSubmission) {
    const viewer = requireUser(id);
    const accounts = url.searchParams.getAll("account");
    if (accounts.length !== 1 || accounts[0].length !== 36 || !uuidValue.test(accounts[0]))
      throw new ApiError(400, "Compte de suivi invalide");
    checkExpectedAccount(url.searchParams, viewer);
    const requestId = claimReceiptRequestId(url.searchParams);
    return reply(res, 200, await scoped(viewer, async db =>
      readClaimSubmission(db, claimSubmission[1], requestId,
        await claimReadCapabilities(db, claimSubmissionReceiptReady, true)), { readOnly: true }));
  }
  if (placeClaim && ["GET", "POST"].includes(method)) {
    requireUser(id);
    checkExpectedAccount(url.searchParams, id, "Compte de revendication invalide");
    const placeId = placeClaim[1];
    const bound = hasExactAccount(url.searchParams, id);
    if (method === "GET") {
      return reply(res, 200, await scoped(id, async db => {
        if (!await canReadManagement(db, ["status"]))
          throw new ApiError(503, "Service de revendication temporairement indisponible");
        return readClaim(db, placeId, await claimReadCapabilities(db, claimStateReady, bound));
      }, { readOnly: true }));
    }
    // Each of the 120 + 254 + 1,000 code points may need 12 bytes in
    // escaped JSON. Leave room for the field names and optional request ID.
    const input = await body(req, 18 * 1024);
    const contact = claimContact(input);
    const requestId = claimRequestId(input);
    const result = await scoped(id, async db => {
      const required = requestId ? claimSubmissionReady : legacyClaimSubmissionReady;
      const includeDetails = bound && requestId !== undefined;
      const capabilities = await applicantClaimCapabilities(db, `${claimWriteReady} AND (${required})`, includeDetails);
      if (!capabilities.available) return null;
      return submitClaim(db, placeId, contact, requestId, {
        rejectedReplayCapabilities: includeDetails ? () => capabilities : undefined,
      });
    }).catch(onConstraintRollback("public.business_claim_requests"));
    // Neither outcome rules out a committed receipt for an earlier POST
    // under the same reference.
    if (result === null || result === constraintRolledBack) return reply(res, 503, {
      code: result === null ? "claim_submission_not_attempted" : "claim_submission_rolled_back",
      error: "Dépôt indisponible. Vérifiez votre demande avant de réessayer.",
    });
    return reply(res, 200, result);
  }
  if (claimDecisionHistory && method === "GET") {
    const viewer = requireUser(id);
    const accounts = url.searchParams.getAll("account");
    if (accounts.length !== 1 || accounts[0].length !== 36 || !uuidValue.test(accounts[0]))
      throw new ApiError(400, "Compte de gestion invalide");
    checkExpectedAccount(url.searchParams, viewer);
    return reply(res, 200, await scoped(viewer, async db => {
      const { rows: [access] } = await db.query(
        `SELECT public.has_role(auth.uid(),'admin') AS allowed,
          (${claimDecisionHistoryReady}) AS available, (${claimReviewHistoryStore}) AS "storageReady"`,
      );
      if (!access.allowed) throw new ApiError(403, "Accès administrateur requis");
      if (!access.storageReady) throw new ApiError(503, "Historique des décisions temporairement indisponible");
      if (!access.available) throw new ApiError(404, "Historique des décisions indisponible");
      return { account: viewer, items: await recentClaimDecisions(db) };
    }, { readOnly: true }));
  }
  if (consoleClaim && (consoleClaim[2] ? method === "POST" : method === "GET")) {
    requireUser(id);
    checkExpectedAccount(url.searchParams, id, "Compte de revendication invalide");
    if (method === "GET") return reply(res, 200, await scoped(id, async db => {
      const claimId = consoleClaim[1];
      const withReason = claimId && hasExactAccount(url.searchParams, id);
      // A reader outage must not look like a revoked role or block the other read.
      const { rows: [access] } = await db.query(`
        SELECT public.has_role(auth.uid(),'admin') AS allowed,
          (${claimId ? claimDecisionReceiptReady : claimQueueReady}) AS available,
          (${withReason ? adminClaimRejectionCodeReady : "false"}) AS reason`);
      if (!access.allowed) throw new ApiError(403, "Accès refusé");
      if (!access.available) throw new ApiError(503, "Lecture des demandes temporairement indisponible");
      return claimId ? readClaimDecision(db, claimId, access.reason) : claimQueue(db);
    }, { readOnly: true }));
    const decision = consoleClaim[2].toLowerCase();
    const coded = decision === "reject-with-reason";
    const result = await scoped(id, async db => {
      // The versioned writer rechecks the queue under lock. Its internal
      // calls run as the definer, so only their existence is needed here.
      const { rows: [access] } = await db.query(`
        SELECT public.has_role(auth.uid(),'admin') AS allowed,
          (${claimWriteReady}) AND (${claimDecisionStores[decision]}) AS "storageReady",
          (${claimDecisionReady})
            AND to_regprocedure('public.qmaps_reviewable_place_claims(uuid)') IS NOT NULL
            AND ${coded ? "true" : "to_regprocedure('public.qmaps_decide_place_claim(uuid,text,boolean)') IS NOT NULL"} AS available,
          (${coded ? claimRejectionReady : "false"}) AS reason`);
      if (!access.allowed) throw new ApiError(403, "Accès administrateur requis");
      const data = await body(req);
      // Older APIs must refuse the explicit operation rather than turning a
      // coded rejection into an irreversible legacy rejection without a code.
      if (coded) {
        if (!hasExactAccount(url.searchParams, id))
          throw new ApiError(400, "Compte de gestion invalide");
        if (!Object.hasOwn(data, "rejectionCode")) throw new ApiError(400, "Motif de refus requis");
        if (access.storageReady && !access.reason) throw new ApiError(404, "Motif de refus indisponible");
      } else if (Object.hasOwn(data, "rejectionCode")) {
        throw new ApiError(400, "Motif de refus inattendu");
      }
      return decideClaim(db, consoleClaim[1], coded ? "reject" : decision, data.confirmed, {
        available: access.storageReady && access.available, rejectionCode: data.rejectionCode,
      });
    }).catch(decision === "approve"
      ? onConstraintRollback("public.business_claim_requests", "public.businesses")
      : onConstraintRollback("public.business_claim_requests"));
    if (result === null || result === constraintRolledBack) return reply(res, 503, {
      code: result === null ? "claim_decision_not_attempted" : "claim_decision_rolled_back",
      error: "Décision indisponible. Vérifiez à nouveau la demande avant de confirmer.",
    });
    return reply(res, 200, result);
  }
  if (method === "GET" && path === "/v1/directory") {
    checkExpectedAccount(url.searchParams, id);
    return reply(res, 200, await scoped(id, db => directorySearch(db, url.searchParams)));
  }
  if (method === "GET" && path === "/v1/directory/nearby") {
    checkExpectedAccount(url.searchParams, id);
    return reply(res, 200, await scoped(id, db => directoryNearby(db, url.searchParams)));
  }
  if (method === "GET" && path === "/v1/directory/results") {
    res.setHeader("Cache-Control", "private, no-store");
    checkExpectedAccount(url.searchParams, id);
    return reply(res, 200, await scoped(id,
      db => directoryResults(db, url.searchParams, id), { readOnly: true }));
  }
  if (method === "GET" && path === "/v1/directory/categories")
    return reply(res, 200, await scoped(id, db => directoryCategories(db, url.searchParams)));
  const publicCollection = publicCollectionRoute.exec(path);
  if (publicCollection && method === "GET") {
    checkExpectedAccount(url.searchParams, id);
    // RLS returns the row only when it is public or owned by the viewer; any
    // other case is indistinguishable from a missing collection.
    const row = (await scoped(id, db => db.query(
      "SELECT c.id,c.name,c.user_id,c.is_public FROM public.collections c WHERE c.id=$1",
      [publicCollection[1]],
    ), { readOnly: true })).rows[0];
    if (!row) throw new ApiError(404, "Collection introuvable");
    return reply(res, 200, row);
  }
  const publicCollectionItems = publicCollectionItemsRoute.exec(path);
  if (publicCollectionItems && method === "GET") {
    checkExpectedAccount(url.searchParams, id);
    // collection_items RLS already limits rows to public-or-owned collections;
    // the business name is hidden for inactive or unseeable publishers so the
    // client renders "Fiche indisponible" without leaking a moderated listing.
    return reply(res, 200, (await scoped(id, db => db.query(
      `SELECT i.business_id,
         (SELECT b.name FROM public.businesses b
          WHERE b.id=i.business_id AND b.is_active
            AND public.qmaps_can_see_publisher(b.owner_user_id)) AS name
       FROM public.collection_items i
       WHERE i.collection_id=$1
       ORDER BY i.created_at DESC, i.business_id
       LIMIT $2`,
      [publicCollectionItems[1], collectionLimit(url.searchParams.get("limit"))],
    ), { readOnly: true })).rows);
  }
  if (path === "/v1/collections" && method === "GET") {
    // Public collections shown to any visitor; a signed-in viewer's own lists
    // are excluded so they only appear under /v1/me/collections.
    checkExpectedAccount(url.searchParams, id);
    return reply(res, 200, (await scoped(id, (db) => db.query(
      `SELECT c.id,c.name,c.is_public,
          (SELECT count(*)::int FROM public.collection_items i WHERE i.collection_id=c.id) AS items_count,
          (SELECT b.image_url FROM public.collection_items i JOIN public.businesses b ON b.id=i.business_id
           WHERE i.collection_id=c.id AND b.is_active AND public.qmaps_can_see_publisher(b.owner_user_id)
           ORDER BY i.created_at DESC, i.business_id LIMIT 1) AS preview_image
       FROM public.collections c
       WHERE c.is_public AND c.name <> $2 AND ($1::uuid IS NULL OR c.user_id <> $1)
       ORDER BY c.created_at DESC, c.id LIMIT 8`,
      [id ?? null, DEFAULT_COLLECTION_NAME],
    ), { readOnly: true })).rows);
  }
  if (path === "/v1/me/directory-preferences" && method === "GET") {
    requireUser(id);
    checkExpectedAccount(url.searchParams, id);
    return reply(res, 200, await scoped(id, db => directoryPreferences(db, id), { readOnly: true }));
  }
  const preferencePlace = new RegExp("^/v1/me/directory-preferences/(" + uuid + ")$", "i").exec(path);
  if (preferencePlace && method === "PUT") {
    requireUser(id);
    checkExpectedAccount(url.searchParams, id);
    const { action, accountId } = await body(req);
    if (accountId !== id) throw new ApiError(409, "Session modifiée");
    const saved = await scoped(id, db => saveDirectoryPreference(db, id, preferencePlace[1], action))
      .catch(onConstraintRollback("public.qmaps_directory_preferences"));
    if (saved === false || saved === constraintRolledBack) return reply(res, 503, {
      code: saved === false ? "directory_preference_not_attempted" : "directory_preference_rolled_back",
      error: "Enregistrement indisponible. Réessayez dans quelques instants.",
    });
    return reply(res, 204);
  }
  const directoryPlace = new RegExp("^/v1/directory/(" + uuid + ")$", "i").exec(path);
  if (method === "GET" && directoryPlace) {
    checkExpectedAccount(url.searchParams, id);
    return reply(res, 200, await scoped(id, db => directoryDetail(db, directoryPlace[1])));
  }
  if (path === "/v1/me/publication-terms" && ["GET", "PUT"].includes(method)) {
    requireUser(id);
    checkExpectedAccount(url.searchParams, id);
    if (method === "PUT" && (await body(req)).version !== termsVersion)
      throw new ApiError(400, "Version des conditions incorrecte");
    return reply(res, 200, await publishingTerms(pool, id, method === "PUT"));
  }
  // A separate browser route prevents an older, unbound native endpoint from
  // being mistaken for an account-scoped read during a rolling deployment.
  const webPublisherBlock = browser && new RegExp("^/v1/me/publisher-blocks(?:/(" + uuid + "))?$", "i").exec(path);
  if (webPublisherBlock) {
    res.setHeader("Cache-Control", "private, no-store");
    const viewer = requireUser(id);
    const accounts = url.searchParams.getAll("account");
    if (accounts.length !== 1 || accounts[0].length !== 36 || !uuidValue.test(accounts[0]))
      throw new ApiError(400, "Compte des éditeurs bloqués requis");
    checkExpectedAccount(url.searchParams, viewer);
    if (!webPublisherBlock[1] && method === "GET") {
      const { rows } = await pool.query("SELECT id,label FROM qmaps_private.publisher_blocks WHERE viewer=$1 ORDER BY label,id", [viewer]);
      return reply(res, 200, { account: viewer, items: rows });
    }
    if (webPublisherBlock[1] && method === "DELETE") {
      const { rows: [removed] } = await pool.query(
        "DELETE FROM qmaps_private.publisher_blocks WHERE viewer=$1 AND id=$2 RETURNING id", [viewer, webPublisherBlock[1]],
      );
      if (!removed) throw new ApiError(404, "Blocage introuvable");
      return reply(res, 200, { account: viewer, id: removed.id, status: "unblocked" });
    }
    throw new ApiError(404, "Introuvable");
  }
  const blocked = new RegExp(
    "^/v1/me/blocked-publishers(?:/(" + uuid + "))?$",
    "i",
  ).exec(path);
  if (blocked) {
    requireUser(id);
    if (!blocked[1] && method === "GET")
      return reply(
        res,
        200,
        (
          await pool.query(
            "SELECT id,label FROM qmaps_private.publisher_blocks WHERE viewer=$1 ORDER BY label,id",
            [id],
          )
        ).rows,
      );
    if (blocked[1] && method === "DELETE") {
      await pool.query(
        "DELETE FROM qmaps_private.publisher_blocks WHERE viewer=$1 AND id=$2",
        [id, blocked[1]],
      );
      return reply(res, 204);
    }
    throw new ApiError(404, "Introuvable");
  }
  if (place?.[2] === "reviews" && ["GET", "PUT", "DELETE"].includes(method)) {
    if (method !== "GET") requireUser(id);
    checkExpectedAccount(url.searchParams, id);
  }
  if (place?.[2] === "photos" && ["GET", "POST"].includes(method)) {
    if (method === "POST") requireUser(id);
    checkExpectedAccount(url.searchParams, id);
  }
  const ownerReply = ownerReplyRoute.exec(path);
  if (ownerReply && method === "PUT") checkExpectedAccount(url.searchParams, requireUser(id));
  const keyedPlaceCreation = path === "/v1/me/place-creations" && method === "POST";
  const legacyPlaceCreation = path === "/v1/places" && method === "POST";
  if (keyedPlaceCreation || legacyPlaceCreation) checkExpectedAccount(url.searchParams, requireUser(id));
  const publishing =
    keyedPlaceCreation || legacyPlaceCreation ||
    (method === "PUT" &&
      path.startsWith("/v1/places/") &&
      path.endsWith("/reply")) ||
    (placeRoute.test(path) &&
      ((method === "POST" && /\/(photos|posts)$/.test(path)) ||
        (method === "PUT" && path.endsWith("/reviews"))));
  if (publishing) await requirePublishingTerms(id);
  const listingReport = new RegExp(
    "^/v1/console/listing-reports(?:/(" + uuid + ")/(dismiss|hide))?$",
    "i",
  ).exec(path);
  if (listingReportReceipt && method === "GET") {
    const viewer = requireUser(id);
    const accounts = url.searchParams.getAll("account");
    if (accounts.length !== 1 || accounts[0].length !== 36 || !uuidValue.test(accounts[0]))
      throw new ApiError(400, "Compte de modération invalide");
    checkExpectedAccount(url.searchParams, viewer);
    const result = await scoped(viewer, async db => {
      const { rows: [{ allowed, available }] } = await db.query(`SELECT
        public.has_role(auth.uid(),'admin') IS TRUE AS allowed, (${listingReportReceiptReady}) AS available`);
      if (!allowed) throw new ApiError(403, "Accès propriétaire requis");
      if (!available) throw new ApiError(404, "Introuvable");
      return db.query("SELECT * FROM public.qmaps_read_listing_report_receipt($1)", [listingReportReceipt[1]]);
    }, { readOnly: true });
    return reply(res, 200, first(result));
  }
  if (path === "/v1/me/closure" && ["GET", "POST", "DELETE"].includes(method)) {
    requireUser(id);
    checkExpectedAccount(url.searchParams, id);
    if (method === "POST" && (await body(req)).confirmation !== "DELETE")
      throw new ApiError(400, "Saisissez DELETE pour confirmer la demande");
    const operation = { GET: "read", POST: "request", DELETE: "cancel" }[
      method
    ];
    try {
      const result = await scoped(id, (db) =>
        db.query("SELECT * FROM public.qmaps_account_closure($1)", [operation]),
      );
      return reply(res, 200, { request: result.rows[0] || null });
    } catch (error) {
      if (error.code === "P0001")
        throw new ApiError(409, "La demande ne peut plus être annulée");
      throw error;
    }
  }
  const closures = new RegExp(
    "^/v1/console/closures(?:/(" + uuid + ")/(start|finish))?$",
    "i",
  ).exec(path);
  if (
    (path === "/v1/console" && method === "GET") ||
    moderation ||
    photoReportsPage ||
    closures ||
    listingReport
  ) {
    requireUser(id);
    if (photoReportsPage) requireBoundAccount(url.searchParams, id);
    else checkExpectedAccount(url.searchParams, id);
    const roles = await scoped(id, (db) =>
      db.query(
        "SELECT 1 FROM public.user_roles WHERE user_id=$1 AND role='admin'",
        [id],
      ),
    );
    if (!roles.rowCount) throw new ApiError(403, "Accès propriétaire requis");
    if (listingReport) {
      if (!listingReport[1] && method === "GET") {
        const entries = await scoped(id, (db) => db.query("SELECT * FROM public.qmaps_console_listing_reports()"),
          { readOnly: true });
        return reply(res, 200, entries.rows);
      }
      if (listingReport[1] && method === "POST") {
        const result = await scoped(id, async (db) => {
          // Upgraded moderation writes a durable receipt. Only accept a new
          // decision if that receipt can be read back on the upgraded schema.
          const { rows: [{ receiptUnavailable }] } = await db.query(`SELECT
            (${listingReportReceiptStoreReady}) AND NOT (${listingReportReceiptReaderReady}) AS "receiptUnavailable"`);
          if (receiptUnavailable) throw new ApiError(503, "Confirmation de modération indisponible");
          return db.query("SELECT public.qmaps_moderate_listing($1,$2) AS changed", listingReport.slice(1));
        });
        if (!result.rows[0].changed)
          throw new ApiError(409, "Signalement déjà traité");
        return reply(res, 204);
      }
      throw new ApiError(404, "Introuvable");
    }
    if (closures) {
      if (method === "GET" && !closures[1]) {
        const result = await scoped(id, (db) =>
          db.query(
            "SELECT id,user_id,status,requested_at FROM public.account_deletion_requests WHERE status IN ('pending','processing') ORDER BY requested_at,id",
          ),
        );
        return reply(res, 200, result.rows);
      }
      if (method === "POST" && closures[2] === "finish") {
        if ((await body(req)).confirmation !== closures[1])
          throw new ApiError(400, "Confirmez le numéro de la demande");
        const result = await scoped(id, (db) =>
          db.query("SELECT public.qmaps_finish_closure($1) AS outcome", [
            closures[1],
          ]),
        );
        const outcome = result.rows[0].outcome;
        if (outcome !== "completed")
          throw new ApiError(
            409,
            outcome === "review_required"
              ? "Des données liées doivent être traitées selon la politique de conservation avant la suppression."
              : "Ce compte ou ce dossier ne peut pas être fermé dans son état actuel.",
          );
        return reply(res, 204);
      }
      if (method === "POST" && closures[2] === "start") {
        const result = await scoped(id, (db) =>
          db.query("SELECT public.qmaps_start_closure($1) AS started", [
            closures[1],
          ]),
        );
        if (!result.rows[0].started)
          throw new ApiError(409, "La demande a déjà changé de statut");
        return reply(res, 204);
      }
      throw new ApiError(404, "Introuvable");
    }
    if (moderation || photoReportsPage) {
      if (photoPreview) {
        if (method !== "GET") throw new ApiError(404, "Introuvable");
        const value = first(await pool.query(
          `SELECT m.mime,m.data FROM qmaps_private.media m WHERE m.id=$1
           AND EXISTS (SELECT 1 FROM qmaps_private.gallery_reports r WHERE r.photo_id=m.id)`,
          [moderation[1]],
        ));
        return replyPhoto(res, value);
      }
      if (method === "GET" && !moderation?.[1]) {
        const cursor = photoReportsPage
          ? timestampCursor(url.searchParams, "Curseur des photos signalées invalide")
          : [null, null];
        const flagged = await pool.query(
          // A hidden listing may no longer be readable by the gateway role.
          // Keep its report reviewable without granting access to its names.
          `SELECT r.photo_id AS id,coalesce(b.name,'Fiche masquée') AS name,count(*)::int AS reports,
             to_char(min(r.created_at) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "cursorTime"
           FROM qmaps_private.gallery_reports r JOIN qmaps_private.media m ON m.id=r.photo_id
           LEFT JOIN public.businesses b ON b.id=m.business_id GROUP BY r.photo_id,b.name
           HAVING $1::timestamptz IS NULL OR (min(r.created_at),r.photo_id) > ($1::timestamptz,$2::uuid)
           ORDER BY min(r.created_at),r.photo_id LIMIT $3`,
          [...cursor, photoReportPageSize + Number(photoReportsPage)],
        );
        const items = flagged.rows.slice(0, photoReportPageSize).map(({ id, name, reports }) => ({ id, name, reports }));
        if (!photoReportsPage) return reply(res, 200, items);
        const last = flagged.rows[photoReportPageSize - 1];
        const nextCursor = flagged.rows.length > photoReportPageSize ? encodeTimestampCursor(last.cursorTime, last.id) : null;
        return reply(res, 200, { items, nextCursor });
      }
      if (method === "POST" && moderation?.[1]) {
        await transaction(pool, async (db) => {
          // Lock the photo before resolving reports so concurrent decisions serialize.
          first(
            await db.query(
              "SELECT id FROM qmaps_private.media WHERE id=$1 FOR UPDATE",
              [moderation[1]],
            ),
          );
          const reports = await db.query(
            "DELETE FROM qmaps_private.gallery_reports WHERE photo_id=$1 RETURNING photo_id",
            [moderation[1]],
          );
          first(reports);
          if (photoOperation === "remove")
            await db.query("DELETE FROM qmaps_private.media WHERE id=$1", [
              moderation[1],
            ]);
        });
        return reply(res, 204);
      }
      throw new ApiError(404, "Introuvable");
    }
    const stats = await pool.query(
      `SELECT (SELECT count(*)::int FROM public.businesses WHERE is_active) AS places,
        (SELECT count(*)::int FROM qmaps_private.accounts) AS accounts,
        (SELECT count(*)::int FROM qmaps_private.media) AS media,
        (${ownerTransferReady}) AS owner_transfers_available,
        ((${ownerTransferReady}) AND (${ownerTransferPagingReady})) AS owner_transfer_paging_available,
        ((${ownerTransferReady}) AND (${ownerTransferInitiationReady})) AS owner_transfer_create_available,
        (${claimWriteReady}) AND (${claimDecisionStores["reject-with-reason"]})
          AND (${claimRejectionReady}) AS claim_rejection_reason_available,
        (${claimReviewHistoryStore}) AND (${claimDecisionHistoryReady}) AS claim_decision_history_available,
        true AS photo_report_paging_available,
        (${listingReportReceiptReady}) AS listing_report_receipt_available`,
    );
    return reply(res, 200, {
      ...stats.rows[0],
      database: "PostgreSQL / PostGIS",
      api: "QMAPS",
      source: "https://github.com/takatakca/qmaps",
    });
  }
  if (path === "/v1/me" && method === "GET") {
    requireUser(id);
    const result = await pool.query(
      `SELECT handle, (${ownClaimHistoryReady}) AS claim_history_available,
        (${ownReviewHistoryReady}) AS own_review_history_available,
        (${messagingReady}) AS messaging_available,
        (${businessMailReady}) AS business_mail_available,
        (${projectRequestsReady}) AS project_requests_available
        FROM qmaps_private.accounts WHERE user_id=$1`,
      [id],
    );
    const roles = await scoped(id, (db) =>
      db.query("SELECT role FROM public.user_roles WHERE user_id=$1", [id]),
    );
    return reply(res, 200, {
      id,
      handle: first(result).handle,
      roles: roles.rows.map((r) => r.role),
      place_creation_request_available: true,
      claim_history_available: first(result).claim_history_available,
      own_review_read_available: true,
      own_review_history_available: first(result).own_review_history_available,
      messaging_available: first(result).messaging_available,
      business_mail_available: first(result).business_mail_available,
      project_requests_available: first(result).project_requests_available,
      own_waitlist_cancellation_available: true,
      own_waitlist_current_available: true,
      publisher_block_management_available: true,
    });
  }
  if (path === "/v1/places" && method === "GET") {
    const city = (url.searchParams.get("city") || "").slice(0, 120),
      q = (url.searchParams.get("q") || "").slice(0, 150);
    const result = await scoped(id, (db) =>
      db.query(
        `SELECT ${catalogue} FROM public.businesses WHERE is_active AND public.qmaps_can_see_publisher(owner_user_id) AND ($1='' OR lower(unaccent(city))=lower(unaccent($1))) AND ($2='' OR strpos(lower(unaccent(name)),lower(unaccent($2)))>0) ORDER BY name,id LIMIT 100`,
        [city, q],
      ),
    );
    return reply(res, 200, result.rows);
  }
  if (keyedPlaceCreation) {
    const viewer = id;
    const data = await body(req);
    const key = creationRequestId(data.requestId);
    const fields = placeCreationFields(data);
    return reply(res, 201, await createPlaceWithReceipt(pool, viewer, key, fields));
  }
  const placeCreationReceipt = new RegExp("^/v1/me/place-creations/(" + uuid + ")$", "i").exec(path);
  if (placeCreationReceipt && method === "GET") {
    const viewer = requireUser(id);
    checkExpectedAccount(url.searchParams, viewer);
    const key = creationRequestId(placeCreationReceipt[1]);
    return reply(res, 200, await readPlaceCreation(pool, viewer, key));
  }
  if (legacyPlaceCreation) {
    const [name, city, address] = placeCreationFields(await body(req));
    const result = await scoped(id, async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [id]);
      const owned = await db.query(
        "SELECT 1 FROM public.businesses WHERE owner_user_id=$1 LIMIT 10",
        [id],
      );
      if (owned.rowCount >= 10)
        throw new ApiError(429, "Limite de fiches atteinte");
      return db.query(
        "INSERT INTO public.businesses(name,city,address,owner_user_id) VALUES($1,$2,$3,$4) RETURNING id,name,city",
        [name, city, address, id],
      );
    });
    return reply(res, 201, first(result));
  }
  if (path === "/v1/me/places" && method === "GET") {
    requireUser(id);
    checkExpectedAccount(url.searchParams, id);
    return reply(
      res,
      200,
      (
        await scoped(id, async db => {
          if (!await canReadManagement(db, ["city", "status"]))
            throw new ApiError(503, "Lecture de vos commerces temporairement indisponible.");
          return db.query(
            `SELECT id,name,city,true AS waitlist_queue_available,
                (${ownedClaimVisible}) IS TRUE AS claim_history_visible,
                is_active IS TRUE AS waitlist_settings_available,
                CASE WHEN is_active IS FALSE THEN false WHEN is_active AND (${ownerReviewsReady}) THEN true END
                  AS owner_review_paging_available,
                (is_active AND (${ownerPostWithdrawalReady})) AS owner_post_withdrawal_available,
                (is_active AND (${ownerPostEditReady})) AS owner_post_edit_available,
                (is_active AND ${directoryListedStatus} AND NOT public.qmaps_is_demo_place(b.id,b.name)
                  AND (${ownerStorefrontActionReady})) AS owner_storefront_action_available,
                (is_active IS TRUE AND ${directoryListedStatus} AND NOT public.qmaps_is_demo_place(b.id,b.name)
                  AND (${ownerOperatingStatusReady})) AS owner_operating_status_available,
                (is_active IS TRUE AND ${directoryListedStatus} AND NOT public.qmaps_is_demo_place(b.id,b.name)
                  AND (${ownerMenuDraftReady})) AS owner_menu_draft_available,
                (is_active IS TRUE AND ${directoryListedStatus} AND NOT public.qmaps_is_demo_place(b.id,b.name)
                  AND (${ownerMenuDraftEditReady}) AND (${ownerMenuReady})) AS owner_menu_draft_edit_available,
                (is_active IS TRUE AND ${directoryListedStatus} AND NOT public.qmaps_is_demo_place(b.id,b.name)
                  AND (${ownerMenuReady})) AS owner_menu_availability_available
              FROM public.businesses b WHERE owner_user_id=$1 ORDER BY name`,
            [id],
          );
        }, { readOnly: true })
      ).rows,
    );
  }
  const ownerSubscription = ownerSubscriptionRoute.exec(path);
  if (ownerSubscription && method === "GET") {
    res.setHeader("Cache-Control", "private, no-store");
    const viewer = requireUser(id);
    checkExpectedAccount(url.searchParams, viewer);
    const { row, canOpenStripePortal } = await scoped(viewer, async (db) => {
      const row = first(await db.query(
        "SELECT * FROM public.qmaps_read_owned_place_subscription($1)", [ownerSubscription[1]],
      ));
      if (row.requires_review) throw new ApiError(409, "Facturation à vérifier pour cette fiche");
      if (row.plan === null) return { row, canOpenStripePortal: false };
      // The owner projection and the existing gateway-only Stripe read share
      // this read-only snapshot. Reset only this transaction's temporary role.
      await db.query("SET LOCAL ROLE NONE");
      const canOpenStripePortal = await createPgStripeBillingStore(db).canOpenStripePortal({ userId: viewer }, row.place_id);
      return { row, canOpenStripePortal };
    }, { readOnly: true });
    const subscription = row.plan === null ? null : {
      plan: row.plan,
      status: row.status,
      currentPeriodStart: row.current_period_start,
      currentPeriodEnd: row.current_period_end,
      cancelAtPeriodEnd: row.cancel_at_period_end,
    };
    return reply(res, 200, { placeId: row.place_id, subscription, billingJourney: QMAPS_BILLING_JOURNEY, canOpenStripePortal });
  }
  const profileRoute = new RegExp("^/v1/places/(" + uuid + ")/profile$", "i").exec(path);
  if (profileRoute && (method === "GET" || method === "PUT")) {
    res.setHeader("Cache-Control", "private, no-store");
    const viewer = requireUser(id);
    checkExpectedAccount(url.searchParams, viewer);
    if (method === "GET") {
      const result = await readOwnedFields(viewer, profileRoute[1],
        ["name", "description"], "Lecture du profil temporairement indisponible.",
        "SELECT id,name,description FROM public.businesses WHERE id=$1 AND owner_user_id=$2");
      return reply(res, 200, first(result));
    }
    // Allow both the new values and the expected revision at their limits.
    // A JSON-escaped supplementary code point can take 12 bytes.
    const data = await body(req, 64 * 1024);
    if (Object.keys(data).some((key) => !["name", "description", "expected"].includes(key))) {
      throw new ApiError(400, "Profil du commerce invalide");
    }
    const { expected } = data;
    if (expected !== undefined && (!expected || typeof expected !== "object" || Array.isArray(expected) ||
        Object.keys(expected).some((key) => !["name", "description"].includes(key)) ||
        !storableText(expected.name) || (expected.description !== null && !storableText(expected.description)))) {
      throw new ApiError(400, "Version de la fiche invalide");
    }
    // Clients that submit the complete snapshot may echo the unedited name.
    // Compare it before trimming and leave the stored value intact under lock.
    const descriptionOnly = expected !== undefined && (!Object.hasOwn(data, "name") || data.name === expected.name);
    const name = descriptionOnly ? null : field(data, "name", 512, codePointLength);
    if (name !== null && (!storableText(name) || /\p{Cc}/u.test(name))) {
      throw new ApiError(400, "Profil du commerce invalide");
    }
    const legacy = "public.qmaps_edit_owned_place_profile(uuid,text,text)";
    const [signature, statement] = expected === undefined
      ? [legacy, "SELECT * FROM public.qmaps_edit_owned_place_profile($1,$2,$3)"]
      : descriptionOnly
        ? ["public.qmaps_edit_owned_place_description_guarded(uuid,text,text,text)",
          "SELECT * FROM public.qmaps_edit_owned_place_description_guarded($1,$2,$3,$4)"]
        : ["public.qmaps_edit_owned_place_profile_guarded(uuid,text,text,text,text)",
          "SELECT * FROM public.qmaps_edit_owned_place_profile_guarded($1,$2,$3,$4,$5)"];
    // The guarded function checks the revision and ownership before it can
    // preserve a verbatim legacy value (including NULL or overlong text).
    const keepDescription = expected !== undefined && data.description === expected.description;
    const description = keepDescription ? data.description :
      typeof data.description === "string" ? data.description.trim() : null;
    if (!keepDescription && (!storableText(description) || codePointLength(description) > 2000)) {
      throw new ApiError(400, "Profil du commerce invalide");
    }
    const values = descriptionOnly ? [profileRoute[1], description] : [profileRoute[1], name, description];
    if (expected !== undefined) values.push(expected.name, expected.description);
    try {
      // Only a combined edit delegates to the legacy function under its definer.
      const combined = expected !== undefined && !descriptionOnly && description !== expected.description;
      return await saveOwnedFields(res, viewer, "profile_update_not_attempted",
        signature, statement, values, combined ? legacy : null);
    } catch (error) {
      if (error?.code === "P4090") throw new ApiError(409, "La fiche a changé depuis sa lecture");
      throw error;
    }
  }
  // Section « contact » de la fiche du propriétaire. Contrat distinct du
  // profil nom/description (conservé tel quel pour les anciens clients) :
  // écriture de section complète avec version attendue et reçu exact.
  const contactRoute = new RegExp("^/v1/places/(" + uuid + ")/contact$", "i").exec(path);
  if (contactRoute && (method === "GET" || method === "PUT")) {
    res.setHeader("Cache-Control", "private, no-store");
    const viewer = requireUser(id);
    checkExpectedAccount(url.searchParams, viewer);
    if (method === "GET") {
      const result = await readOwnedFields(viewer, contactRoute[1],
        ["phone", "website"], "Lecture des coordonnées temporairement indisponible.",
        "SELECT id,phone,website FROM public.businesses WHERE id=$1 AND owner_user_id=$2");
      return reply(res, 200, first(result));
    }
    // Classic could percent-encode a 2,048-unit website after validating its
    // input length. Each UTF-16 unit can expand to nine bytes. Allow both
    // copies of that legacy URL in the revision envelope, plus the phone fields.
    const data = await body(req, 48 * 1024);
    const invalidContact = () => { throw new ApiError(400, "Coordonnées du commerce invalides"); };
    if (Object.keys(data).some((key) => !["phone", "website", "expected"].includes(key)) ||
        !Object.hasOwn(data, "phone") || !Object.hasOwn(data, "website")) invalidContact();
    const { expected } = data;
    if (!expected || typeof expected !== "object" || Array.isArray(expected) ||
        !Object.hasOwn(expected, "phone") || !Object.hasOwn(expected, "website") ||
        Object.keys(expected).some((key) => !["phone", "website"].includes(key)) ||
        ![expected.phone, expected.website].every(nullablePlaceText)) {
      throw new ApiError(400, "Version de la fiche invalide");
    }
    if (!nullablePlaceText(data.phone) || !nullablePlaceText(data.website)) invalidContact();
    // The guarded function preserves a verbatim legacy value the client
    // resubmits unchanged (including NULL or text outside current limits).
    const keepPhone = data.phone === expected.phone;
    let phone = data.phone;
    if (!keepPhone) {
      phone = typeof phone === "string" ? phone.trim() : null;
      if (phone === "") phone = null;
      if (phone !== null && (codePointLength(phone) > 40 || /\p{Cc}/u.test(phone))) invalidContact();
    }
    const keepWebsite = data.website === expected.website;
    let website = data.website;
    if (!keepWebsite) {
      website = typeof website === "string" ? normalizeBusinessWebsite(website) : null;
      if (typeof data.website === "string" && data.website.trim() && website === null) invalidContact();
    }
    try {
      return await saveOwnedFields(res, viewer, "contact_update_not_attempted",
        "public.qmaps_edit_owned_place_contact_guarded(uuid,text,text,text,text)",
        "SELECT * FROM public.qmaps_edit_owned_place_contact_guarded($1,$2,$3,$4,$5)",
        [contactRoute[1], phone, website, expected.phone, expected.website],
      );
    } catch (error) {
      if (error?.code === "P4090") throw new ApiError(409, "La fiche a changé depuis sa lecture");
      if (error?.code === "23514") invalidContact();
      throw error;
    }
  }
  // Section « adresse » de la fiche du propriétaire. Un déplacement réel
  // (décidé par le serveur à partir de l'état enregistré) retire le repère.
  const addressRoute = new RegExp("^/v1/places/(" + uuid + ")/address$", "i").exec(path);
  if (addressRoute && (method === "GET" || method === "PUT")) {
    res.setHeader("Cache-Control", "private, no-store");
    const viewer = requireUser(id);
    checkExpectedAccount(url.searchParams, viewer);
    if (method === "GET") {
      const result = await readOwnedFields(viewer, addressRoute[1],
        ["address", "city", "region", "postal_code", "latitude", "longitude"], "Lecture de l’adresse temporairement indisponible.",
        "SELECT id,address,city,region,postal_code,latitude,longitude FROM public.businesses WHERE id=$1 AND owner_user_id=$2");
      return reply(res, 200, first(result));
    }
    // The edit and its expected snapshot each carry up to 520 code points.
    // An escaped supplementary character occupies 12 bytes in JSON.
    const data = await body(req, 16 * 1024);
    const invalidAddress = () => { throw new ApiError(400, "Adresse du commerce invalide"); };
    const addressFields = ["address", "city", "region", "postal_code"];
    if (Object.keys(data).some((key) => ![...addressFields, "expected"].includes(key)) ||
        !addressFields.every((key) => Object.hasOwn(data, key))) invalidAddress();
    const { expected } = data;
    if (!expected || typeof expected !== "object" || Array.isArray(expected) ||
        !addressFields.every((key) => Object.hasOwn(expected, key)) ||
        Object.keys(expected).some((key) => !addressFields.includes(key)) ||
        !addressFields.every((key) => nullablePlaceText(expected[key]))) {
      throw new ApiError(400, "Version de la fiche invalide");
    }
    // A field left exactly as read resubmits the stored value verbatim (no
    // validation, so inherited values outside current limits are preserved);
    // only an intentional change is trimmed, length-checked and, for address
    // and city, required to be non-empty.
    const resolve = (key, { required, max }) => {
      if (data[key] === expected[key]) return expected[key];
      let value = data[key];
      if (!nullablePlaceText(value)) invalidAddress();
      value = typeof value === "string" ? value.trim() : null;
      if (value === "") value = required ? invalidAddress() : null;
      if (value !== null && codePointLength(value) > max) invalidAddress();
      return value;
    };
    const address = resolve("address", { required: true, max: 300 });
    const city = resolve("city", { required: true, max: 120 });
    const region = resolve("region", { required: false, max: 80 });
    const postal = resolve("postal_code", { required: false, max: 20 });
    try {
      return await saveOwnedFields(res, viewer, "address_update_not_attempted",
        "public.qmaps_edit_owned_place_address_guarded(uuid,text,text,text,text,text,text,text,text)",
        "SELECT * FROM public.qmaps_edit_owned_place_address_guarded($1,$2,$3,$4,$5,$6,$7,$8,$9)",
        [addressRoute[1], address, city, region, postal,
          expected.address, expected.city, expected.region, expected.postal_code],
      );
    } catch (error) {
      if (error?.code === "P4090") throw new ApiError(409, "La fiche a changé depuis sa lecture");
      if (error?.code === "23514") invalidAddress();
      throw error;
    }
  }
  // Section « catégories » de la fiche du propriétaire. Remplacement atomique
  // de l'ensemble des associations ; l'overlay vérifié (009) n'est pas touché.
  const categoriesRoute = new RegExp("^/v1/places/(" + uuid + ")/categories$", "i").exec(path);
  if (categoriesRoute && (method === "GET" || method === "PUT")) {
    res.setHeader("Cache-Control", "private, no-store");
    const viewer = requireUser(id);
    checkExpectedAccount(url.searchParams, viewer);
    if (method === "GET") {
      // Reading the mappings also evaluates the category visibility policy on businesses.is_active.
      const result = await readOwnedFields(viewer, categoriesRoute[1], ["is_active"], "Lecture des catégories temporairement indisponible.", `
        SELECT ARRAY(
          SELECT bc.category_id FROM public.business_categories bc
          WHERE bc.business_id=b.id ORDER BY bc.category_id
        ) AS category_ids,
        coalesce((
          SELECT jsonb_agg(jsonb_build_object('id',c.id,'slug',c.slug,'name',c.name,'icon',c.icon)
            ORDER BY c.sort_order NULLS LAST,c.name)
          FROM public.categories c WHERE c.is_active
        ),'[]'::jsonb) AS catalogue,
        coalesce((
          SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.name) ORDER BY c.name,c.id)
          FROM public.business_categories bc JOIN public.categories c ON c.id=bc.category_id
          WHERE bc.business_id=b.id AND c.is_active IS NOT TRUE
        ),'[]'::jsonb) AS inactive_assigned
        FROM public.businesses b WHERE b.id=$1 AND b.owner_user_id=$2
      `, {
        business_categories: ["business_id", "category_id"],
        categories: ["id", "slug", "name", "icon", "is_active", "sort_order"],
      });
      if (!result.rowCount) throw new ApiError(404, "Fiche introuvable");
      return reply(res, 200, { id: categoriesRoute[1], ...first(result) });
    }
    const data = await body(req, 16384);
    const invalidCategories = () => { throw new ApiError(400, "Catégories invalides"); };
    const isUuidList = (value) => Array.isArray(value) && value.length <= 100
      && value.every((item) => typeof item === "string" && new RegExp("^" + uuid + "$", "i").test(item));
    if (Object.keys(data).some((key) => !["category_ids", "expected"].includes(key)) ||
        !isUuidList(data.category_ids) || !isUuidList(data.expected)) invalidCategories();
    try {
      return await writeOwnedSection(res, viewer, "categories_update_not_attempted",
        "public.qmaps_set_owned_place_categories_guarded(uuid,uuid[],uuid[])", async db => {
          const written = await db.query(
            "SELECT * FROM public.qmaps_set_owned_place_categories_guarded($1,$2,$3)",
            [categoriesRoute[1], data.category_ids, data.expected]);
          if (written.rowCount) return { id: categoriesRoute[1], category_ids: written.rows.map(r => r.category_id) };
          // The same empty set can mean an actual clear or loss of ownership
          // while waiting for the lock. Confirm the empty result after the
          // guarded call, which keeps the listing locked on success.
          const { rows: [listing] } = await db.query(
            `SELECT NOT EXISTS (SELECT 1 FROM public.business_categories bc WHERE bc.business_id=b.id) AS empty
             FROM public.businesses b WHERE b.id=$1 AND b.owner_user_id=$2`, [categoriesRoute[1], viewer]);
          if (!listing) throw new ApiError(404, "Fiche introuvable");
          if (!listing.empty || data.category_ids.length) throw new ApiError(409, "La fiche a changé depuis sa lecture");
          return { id: categoriesRoute[1], category_ids: [] };
        }, { receipt: { columns: ["is_active"], related: { business_categories: ["business_id"] } } });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error?.code === "P4090") throw new ApiError(409, "La fiche a changé depuis sa lecture");
      if (error?.code === "23514") invalidCategories();
      throw error;
    }
  }
  // Section « horaires » de la fiche du propriétaire : hours_json structuré et
  // son résumé texte, calculé côté serveur pour rester en phase avec l'affichage.
  const hoursRoute = new RegExp("^/v1/places/(" + uuid + ")/hours$", "i").exec(path);
  if (hoursRoute && (method === "GET" || method === "PUT")) {
    res.setHeader("Cache-Control", "private, no-store");
    const viewer = requireUser(id);
    checkExpectedAccount(url.searchParams, viewer);
    if (method === "GET") {
      const result = await readOwnedFields(viewer, hoursRoute[1],
        ["hours_json", "hours"], "Lecture des horaires temporairement indisponible.",
        "SELECT id,hours_json,hours FROM public.businesses WHERE id=$1 AND owner_user_id=$2");
      return reply(res, 200, first(result));
    }
    const data = await body(req, weeklyHoursBodyLimit);
    const invalidHours = () => { throw new ApiError(400, "Heures invalides"); };
    if (Object.keys(data).some((key) => !["hours_json", "expected"].includes(key)) ||
        !Object.hasOwn(data, "hours_json") || !Object.hasOwn(data, "expected")) invalidHours();
    // The canonical week also validates every active block and the ≤2-blocks rule.
    const week = canonicalWeeklyHours(data.hours_json, data.expected);
    if (!week) invalidHours();
    const expected = jsonbRevision(data.expected, invalidHours);
    const summary = summarizeWeeklyHours(week);
    try {
      return await writeOwnedSection(res, viewer, "hours_update_not_attempted",
        "public.qmaps_set_owned_place_hours_guarded(uuid,jsonb,text,jsonb)", async db => {
          const result = await db.query(
            "SELECT * FROM public.qmaps_set_owned_place_hours_guarded($1,$2,$3,$4)",
            [hoursRoute[1], JSON.stringify(week), summary, expected],
          );
          if (!result.rowCount) throw new ApiError(404, "Fiche introuvable");
          return first(result);
        });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error?.code === "P4090") throw new ApiError(409, "La fiche a changé depuis sa lecture");
      throw error;
    }
  }
  // Date-keyed special-hour overrides. Each exception replaces that
  // Québec civil day; overnight ranges remain valid just like weekly hours.
  const specialHoursRoute = new RegExp("^/v1/places/(" + uuid + ")/special-hours$", "i").exec(path);
  if (specialHoursRoute && (method === "GET" || method === "PUT")) {
    res.setHeader("Cache-Control", "private, no-store");
    const viewer = requireUser(id);
    checkExpectedAccount(url.searchParams, viewer);
    if (method === "GET") {
      const result = await readOwnedFields(viewer, specialHoursRoute[1],
        ["special_hours"], "Lecture des heures spéciales temporairement indisponible.",
        "SELECT id,special_hours FROM public.businesses WHERE id=$1 AND owner_user_id=$2");
      return reply(res, 200, first(result));
    }
    const data = await body(req, specialHoursBodyLimit);
    const invalidSpecialHours = () => { throw new ApiError(400, "Heures spéciales invalides"); };
    if (Object.keys(data).some((key) => !["special_hours", "expected"].includes(key)) ||
        !Object.hasOwn(data, "special_hours") || !Object.hasOwn(data, "expected")) invalidSpecialHours();
    const special = canonicalSpecialHours(data.special_hours);
    if (special === undefined) invalidSpecialHours();
    const expected = jsonbRevision(data.expected, invalidSpecialHours);
    try {
      return await writeOwnedSection(res, viewer, "special_hours_update_not_attempted",
        "public.qmaps_set_owned_place_special_hours_guarded(uuid,jsonb,jsonb)", async db => {
          const result = await db.query(
            "SELECT * FROM public.qmaps_set_owned_place_special_hours_guarded($1,$2,$3)",
            [specialHoursRoute[1], special === null ? null : JSON.stringify(special), expected],
          );
          if (!result.rowCount) throw new ApiError(404, "Fiche introuvable");
          return first(result);
        });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error?.code === "P4090") throw new ApiError(409, "La fiche a changé depuis sa lecture");
      throw error;
    }
  }
  // Public-facing business history, edited by the current owner as one
  // guarded pair (founding year + story) with an exact optimistic revision.
  const historyRoute = new RegExp("^/v1/places/(" + uuid + ")/history$", "i").exec(path);
  if (historyRoute && (method === "GET" || method === "PUT")) {
    res.setHeader("Cache-Control", "private, no-store");
    const viewer = requireUser(id);
    checkExpectedAccount(url.searchParams, viewer);
    if (method === "GET") {
      const result = await readOwnedFields(viewer, historyRoute[1],
        ["founding_year", "business_history"], "Lecture de l’histoire temporairement indisponible.",
        "SELECT id,founding_year,business_history FROM public.businesses WHERE id=$1 AND owner_user_id=$2");
      if (!result.rowCount) throw new ApiError(404, "Fiche introuvable");
      return reply(res, 200, first(result));
    }
    // A guarded write includes the new story and the stored story. Each can
    // contain 2,000 code points that take 12 JSON bytes when escaped.
    const data = await body(req, 64 * 1024);
    const invalidHistory = () => { throw new ApiError(400, "Historique invalide"); };
    if (Object.keys(data).some((key) => !["founding_year", "business_history", "expected"].includes(key)) ||
        !Object.hasOwn(data, "founding_year") || !Object.hasOwn(data, "business_history") ||
        !data.expected || typeof data.expected !== "object" || Array.isArray(data.expected) ||
        Object.keys(data.expected).some((key) => !["founding_year", "business_history"].includes(key)) ||
        !Object.hasOwn(data.expected, "founding_year") || !Object.hasOwn(data.expected, "business_history")) invalidHistory();
    const { expected } = data;
    const next = canonicalBusinessHistory(data.founding_year, data.business_history, expected);
    if (!next) invalidHistory();
    const history = next.business_history !== expected.business_history && typeof next.business_history === "string" && next.business_history.trim() === ""
      ? null : next.business_history;
    try {
      return await writeOwnedSection(res, viewer, "history_update_not_attempted",
        "public.qmaps_set_owned_place_history_guarded(uuid,integer,text,integer,text)", async db => {
          const saved = await db.query(
            "SELECT * FROM public.qmaps_set_owned_place_history_guarded($1::uuid,$2::integer,$3::text,$4::integer,$5::text)",
            [historyRoute[1], next.founding_year, history, expected.founding_year, expected.business_history],
          );
          if (!saved.rowCount) throw new ApiError(404, "Fiche introuvable");
          // Return a fresh row projection from the table rather than relying on
          // the function's RETURN QUERY column labels across pg driver versions.
          const result = await db.query(
            "SELECT id,founding_year,business_history FROM public.businesses WHERE id=$1 AND owner_user_id=$2",
            [historyRoute[1], viewer],
          );
          if (!result.rowCount) throw new ApiError(404, "Fiche introuvable");
          return first(result);
        }, { receipt: { columns: ["founding_year", "business_history"] } });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error?.code === "P4090") throw new ApiError(409, "La fiche a changé depuis sa lecture");
      throw error;
    }
  }
  // Section « commodités » de la fiche du propriétaire : édite boolean/single/
  // multi et préserve toute autre clé d'attributes (dont la provenance).
  const amenitiesRoute = new RegExp("^/v1/places/(" + uuid + ")/amenities$", "i").exec(path);
  if (amenitiesRoute && (method === "GET" || method === "PUT")) {
    res.setHeader("Cache-Control", "private, no-store");
    const viewer = requireUser(id);
    checkExpectedAccount(url.searchParams, viewer);
    const projectRow = (row) => ({
      id: row.id,
      // The legacy fallback is visible to the owner and part of the revision.
      attributes: parseAttributes({ attributes: row.attributes, amenities: row.amenities }),
      expected: { ...rawAmenityProjection(row.attributes), legacyAmenities: row.amenities },
    });
    if (method === "GET") {
      const result = await readOwnedFields(viewer, amenitiesRoute[1],
        ["attributes", "amenities"], "Lecture des commodités temporairement indisponible.",
        "SELECT id,attributes,amenities FROM public.businesses WHERE id=$1 AND owner_user_id=$2");
      if (!result.rowCount) throw new ApiError(404, "Fiche introuvable");
      return reply(res, 200, projectRow(first(result)));
    }
    const data = await body(req, 32768);
    const invalidAmenities = () => { throw new ApiError(400, "Commodités invalides"); };
    if (Object.keys(data).some((key) => !["attributes", "expected"].includes(key)) ||
        !Object.hasOwn(data, "attributes") || !Object.hasOwn(data, "expected")) invalidAmenities();
    const sanitized = sanitizeAttributes(data.attributes);
    const expected = parseAmenityRevision(data.expected);
    if (!sanitized || !expected) invalidAmenities();
    const expectedJson = jsonbRevision(expected.structured, invalidAmenities);
    const amenityJson = JSON.stringify(retainUneditableAmenityValues(sanitized, expected.structured));
    const legacy = toLegacyAmenities(sanitized);
    try {
      return await writeOwnedSection(res, viewer, "amenities_update_not_attempted",
        "public.qmaps_set_owned_place_amenities_guarded(uuid,jsonb,text[],jsonb,jsonb,text[])", async db => {
          const result = await db.query(
            "SELECT * FROM public.qmaps_set_owned_place_amenities_guarded($1,$2,$3,$4,$5,$6)",
            [amenitiesRoute[1], amenityJson, legacy, expectedJson,
              expected.legacy === undefined ? null : JSON.stringify(expected.legacy), editableLegacyAmenities],
          );
          if (!result.rowCount) throw new ApiError(404, "Fiche introuvable");
          return projectRow(first(result));
        });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error?.code === "P4090") throw new ApiError(409, "La fiche a changé depuis sa lecture");
      throw error;
    }
  }
  // Section « attributs » de la fiche du propriétaire : modes de paiement,
  // langues parlées, accessibilité (colonnes text[] dédiées, listes fermées).
  const attributesRoute = new RegExp("^/v1/places/(" + uuid + ")/attributes$", "i").exec(path);
  if (attributesRoute && (method === "GET" || method === "PUT")) {
    res.setHeader("Cache-Control", "private, no-store");
    const viewer = requireUser(id);
    checkExpectedAccount(url.searchParams, viewer);
    if (method === "GET") {
      const result = await readOwnedFields(viewer, attributesRoute[1],
        ["payment_methods", "languages", "accessibility"], "Lecture des attributs temporairement indisponible.",
        "SELECT id,payment_methods,languages,accessibility FROM public.businesses WHERE id=$1 AND owner_user_id=$2");
      if (!result.rowCount) throw new ApiError(404, "Fiche introuvable");
      return reply(res, 200, first(result));
    }
    const data = await body(req, 16384);
    const invalidAttrs = () => { throw new ApiError(400, "Attributs invalides"); };
    const keys = ["payment_methods", "languages", "accessibility"];
    if (Object.keys(data).some((key) => ![...keys, "expected"].includes(key)) ||
        !keys.every((key) => Object.hasOwn(data, key)) ||
        !data.expected || typeof data.expected !== "object" || Array.isArray(data.expected) ||
        Object.keys(data.expected).some((key) => !keys.includes(key)) ||
        !keys.every((key) => Object.hasOwn(data.expected, key))) invalidAttrs();
    const next = {}, expected = {};
    for (const key of keys) {
      const allowed = ATTRIBUTE_LISTS[key];
      const value = sanitizeAttributeList(data[key], allowed);
      const snapshot = data.expected[key];
      if (!value || !Array.isArray(snapshot) || !snapshot.every(item =>
        item === null || (typeof item === "string" && item.isWellFormed() && !item.includes("\0")))) invalidAttrs();
      // The guarded SQL update validates the entire snapshot against the
      // stored row under lock. Keep existing legacy choices, including nulls,
      // from that snapshot and accept edits only to current options.
      const legacy = new Set(snapshot.filter(item => !allowed.includes(item)));
      next[key] = [...value, ...legacy];
      expected[key] = snapshot;
    }
    try {
      return await writeOwnedSection(res, viewer, "attributes_update_not_attempted",
        "public.qmaps_set_owned_place_attributes_guarded(uuid,text[],text[],text[],text[],text[],text[])", async db => {
          const result = await db.query(
            "SELECT * FROM public.qmaps_set_owned_place_attributes_guarded($1,$2,$3,$4,$5,$6,$7)",
            [attributesRoute[1], next.payment_methods, next.languages, next.accessibility,
              expected.payment_methods, expected.languages, expected.accessibility],
          );
          if (!result.rowCount) throw new ApiError(404, "Fiche introuvable");
          return first(result);
        });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error?.code === "P4090") throw new ApiError(409, "La fiche a changé depuis sa lecture");
      throw error;
    }
  }
  if (path === "/v1/me/collections" && method === "GET") {
    requireUser(id);
    checkExpectedAccount(url.searchParams, id);
    return reply(res, 200, await scoped(id, async (db) => {
      // items_count counts every saved listing; the preview and names hide
      // inactive or unseeable publishers so a moderated listing never leaks.
      const projection = `c.id,c.name,c.is_public,
          (SELECT count(*)::int FROM public.collection_items i WHERE i.collection_id=c.id) AS items_count,
          (SELECT b.image_url FROM public.collection_items i JOIN public.businesses b ON b.id=i.business_id
           WHERE i.collection_id=c.id AND b.is_active AND public.qmaps_can_see_publisher(b.owner_user_id)
           ORDER BY i.created_at DESC, i.business_id LIMIT 1) AS preview_image`;
      const own = (await db.query(
        `SELECT ${projection} FROM public.collections c
         WHERE c.user_id=$1 AND c.name <> $2 ORDER BY c.created_at DESC, c.id`,
        [id, DEFAULT_COLLECTION_NAME],
      )).rows;
      const bookmark = (await db.query(
        `SELECT count(*)::int AS count,
           (SELECT b.image_url FROM public.bookmarks m2 JOIN public.businesses b ON b.id=m2.business_id
            WHERE m2.user_id=$1 AND m2.list_name='saved' AND b.is_active
              AND public.qmaps_can_see_publisher(b.owner_user_id)
            ORDER BY m2.created_at DESC LIMIT 1) AS preview
         FROM public.bookmarks m WHERE m.user_id=$1 AND m.list_name='saved'`,
        [id],
      )).rows[0];
      return { bookmarkCount: bookmark.count, bookmarkPreview: bookmark.preview, own };
    }, { readOnly: true }));
  }
  if (path === "/v1/me/collections" && method === "POST") {
    requireUser(id);
    checkExpectedAccount(url.searchParams, id);
    const data = await body(req);
    const { id: collectionId, isPublic } = data;
    if (typeof collectionId !== "string" || !uuidValue.test(collectionId) || typeof isPublic !== "boolean")
      throw new ApiError(400, "Collection invalide");
    const name = field(data, "name", 80, codePointLength);
    try {
      return reply(res, 200, first(await scoped(id, (db) => db.query(
        "INSERT INTO public.collections(id,user_id,name,is_public) VALUES($1,$2,$3,$4) RETURNING id,user_id,name,is_public",
        [collectionId, id, name, isPublic],
      ))));
    } catch (error) {
      if (error?.code === "23505") throw new ApiError(409, "Vous avez déjà une collection de ce nom.");
      throw error;
    }
  }
  if (path === "/v1/me/collection-names" && method === "GET") {
    requireUser(id);
    checkExpectedAccount(url.searchParams, id);
    return reply(res, 200, (await scoped(id, (db) => db.query(
      "SELECT id,name FROM public.collections WHERE user_id=$1 AND name <> $2 ORDER BY name",
      [id, DEFAULT_COLLECTION_NAME],
    ), { readOnly: true })).rows);
  }
  const ownedCollection = ownedCollectionRoute.exec(path);
  if (ownedCollection && method === "GET") {
    requireUser(id);
    checkExpectedAccount(url.searchParams, id);
    return reply(res, 200, first(await scoped(id, (db) => db.query(
      "SELECT id,user_id,name,is_public FROM public.collections WHERE id=$1 AND user_id=$2",
      [ownedCollection[1], id],
    ), { readOnly: true })));
  }
  const ownedCollectionItems = ownedCollectionItemsRoute.exec(path);
  if (ownedCollectionItems && method === "POST") {
    requireUser(id);
    checkExpectedAccount(url.searchParams, id);
    const businessId = field(await body(req), "businessId", 36);
    if (!uuidValue.test(businessId)) throw new ApiError(400, "Commerce invalide");
    await scoped(id, async (db) => {
      // Confirm the collection is the viewer's before inserting; RLS would also
      // reject a foreign collection, but an explicit check returns a clean 404.
      first(await db.query("SELECT id FROM public.collections WHERE id=$1 AND user_id=$2",
        [ownedCollectionItems[1], id]));
      try {
        await db.query(
          "INSERT INTO public.collection_items(collection_id,business_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
          [ownedCollectionItems[1], businessId],
        );
      } catch (error) {
        // business_id has a NOT NULL FK to public.businesses; a well-formed but
        // unknown id is a clean 404, not an unhandled 500.
        if (error?.code === "23503") throw new ApiError(404, "Commerce introuvable");
        throw error;
      }
    });
    return reply(res, 204);
  }
  const ownedCollectionItem = ownedCollectionItemRoute.exec(path);
  if (ownedCollectionItem && method === "DELETE") {
    requireUser(id);
    checkExpectedAccount(url.searchParams, id);
    await scoped(id, async (db) => {
      first(await db.query("SELECT id FROM public.collections WHERE id=$1 AND user_id=$2",
        [ownedCollectionItem[1], id]));
      await db.query("DELETE FROM public.collection_items WHERE collection_id=$1 AND business_id=$2",
        [ownedCollectionItem[1], ownedCollectionItem[2]]);
    });
    return reply(res, 204);
  }
  if (path === "/v1/me/bookmarks" && method === "GET") {
    requireUser(id);
    checkExpectedAccount(url.searchParams, id);
    return reply(
      res,
      200,
      (
        await scoped(id, (db) =>
          db.query(
            "SELECT b.id,b.name,b.city FROM public.bookmarks m JOIN public.businesses b ON b.id=m.business_id WHERE m.user_id=$1 AND b.is_active AND public.qmaps_can_see_publisher(b.owner_user_id) ORDER BY b.name",
            [id],
          ),
        )
      ).rows,
    );
  }
  if (ownerReply && method === "PUT") {
    requireUser(id);
    // Up to 2,000 code points, including 12-byte JSON-escaped characters.
    const data = await body(req, 32 * 1024);
    // Older servers require a top-level body. A nested reply cannot silently
    // fall back to an unconditional write during a rolling deployment.
    const versioned = Object.hasOwn(data, "reply");
    if (Object.keys(data).length !== 1) throw new ApiError(400, "Réponse invalide");
    if (versioned) {
      requireBoundAccount(url.searchParams, id);
      const version = data.reply?.reviewVersion;
      if (typeof version !== "string" || !/^[0-9a-f]{64}$/.test(version) || Object.keys(data.reply).length !== 2)
        throw new ApiError(400, "Version de l’avis invalide");
    }
    const message = field(versioned ? data.reply : data, "body", 2000, codePointLength);
    if (!message.isWellFormed() || message.includes("\0")) throw new ApiError(400, "Réponse invalide");
    await publishOwnerReply(scoped, id, ownerReply[1], ownerReply[2], message, data.reply?.reviewVersion);
    return reply(res, 204);
  }
  if (ownPhoto) {
    const viewer = requireUser(id);
    requireBoundAccount(url.searchParams, viewer);
    const [, placeId, photoId] = ownPhoto;
    const { rows: [result] } = await pool.query(
      "SELECT EXISTS (SELECT 1 FROM qmaps_private.media WHERE id=$1 AND business_id=$2 AND user_id=$3) AS present",
      [photoId, placeId, viewer],
    );
    return reply(res, 200, { id: photoId, placeId, present: result.present });
  }
  const photo = photoRoute.exec(path);
  if (
    photo &&
    ((method === "DELETE" && !photo[2]) ||
      (method === "PUT" && photo[2] === "cover") ||
      (method === "POST" && photo[2] === "report"))
  ) {
    checkExpectedAccount(url.searchParams, requireUser(id));
    const changed = await changePhoto(pool, photo[1], id, photo[2] || "delete");
    if (changed === false) return reply(res, 503, {
      code: "gallery_cover_not_attempted", error: "Choix de la couverture temporairement indisponible.",
    });
    return reply(res, 204);
  }
  if (photo && !photo[2] && method === "GET") {
    const value = first(
      await pool.query(
        "SELECT m.mime,m.data FROM qmaps_private.media m JOIN public.businesses b ON b.id=m.business_id AND b.is_active WHERE m.id=$1",
        [photo[1]],
      ),
    );
    return replyPhoto(res, value);
  }
  if (!place) throw new ApiError(404, "Introuvable");
  const [, business, action] = place;
  if (action === "report" && method === "POST") {
    requireUser(id);
    const data = await body(req);
    if (!["business", "user"].includes(data.subject))
      throw new ApiError(400, "Sujet de signalement invalide");
    const reason = field(data, "details", 1000);
    if (reason.length < 3) throw new ApiError(400, "Précisez le motif");
    const result = await scoped(id, (db) =>
      db.query("SELECT public.qmaps_report_listing($1,$2,$3) AS reported", [
        business,
        data.subject,
        reason,
      ]),
    );
    if (!result.rows[0].reported)
      throw new ApiError(404, "Signalement indisponible");
    return reply(res, 204);
  }
  if (action === "block-publisher" && method === "PUT") {
    requireUser(id);
    await blockPublisher(pool, id, business);
    return reply(res, 204);
  }
  if (action === "menu" && method === "GET") {
    const menu = await scoped(id, async db => {
      if (!await publicPlaceMenuAvailable(db)) throw new ApiError(404, "Introuvable");
      return first(await db.query(
        'SELECT "placeId",items FROM public.qmaps_public_place_menu($1,false)', [business],
      ));
    }, { readOnly: true });
    return reply(res, 200, menu);
  }
  if (id && action) {
    const publishingPost = action === "posts" && method === "POST";
    const savingSettings = action === "guest-settings" && method === "PUT";
    const signingUp = action === "waitlist" && method === "POST";
    if (publishingPost || savingSettings || signingUp) checkExpectedAccount(url.searchParams, id);
    const visible = await scoped(id, async db => {
      if ((action === "posts" || action === "guest-settings" || signingUp) && !await canReadOwnedFields(db, ["is_active"], {}, "public.qmaps_can_see_publisher(uuid)"))
        return null;
      return db.query(
        "SELECT id FROM public.businesses WHERE id=$1 AND is_active AND public.qmaps_can_see_publisher(owner_user_id)",
        [business],
      );
    });
    if (visible === null) {
      if (publishingPost) return postNotAttempted(res);
      if (savingSettings) return settingsNotAttempted(res);
      if (signingUp) return signupNotAttempted(res);
      if (action === "guest-settings") throw new ApiError(503, "Lecture des réglages temporairement indisponible.");
      throw new ApiError(503, "Lecture des actualités temporairement indisponible.");
    }
    first(visible);
  }
  if (!action && method === "GET") {
    // Public links omit account. A claim refresh must still match its original viewer.
    if (url.searchParams.has("account")) requireBoundAccount(url.searchParams, requireUser(id));
    // The canonical link can resolve a listing that is no longer in the
    // directory. Project contact and the storefront action only for listed places.
    const publicContact = `${directoryListedStatus} AND NOT public.qmaps_is_demo_place(b.id,b.name)`;
    const { directory_import, menu_available, ...place } = await scoped(id, async db => {
      await requireDirectoryDetail(db);
      const menuColumn = await publicPlaceMenuAvailable(db)
        ? ', (SELECT "menuAvailable" FROM public.qmaps_public_place_menu(b.id,true)) AS menu_available'
        : "";
      return first(await db.query(
        `SELECT ${catalogue}, CASE WHEN ${publicContact} THEN b.phone END AS phone,
          CASE WHEN ${publicContact} THEN b.website END AS website,
          CASE WHEN ${publicContact} THEN b.status END AS operating_status,
          owner_user_id IS NOT NULL AND owner_user_id IS DISTINCT FROM auth.uid() AS can_block,
          (${directoryListedStatus} AND owner_user_id IS NULL AND NOT is_claimed
            AND NOT public.qmaps_is_demo_place(b.id,b.name)) IS TRUE AS claimable,
          attributes->'qmaps_directory_import' AS directory_import,
          (SELECT json_build_object('title', c.title, 'body', c.body, 'link_url', c.link_url)
            FROM public.business_content c
            WHERE c.business_id=b.id AND c.kind='action' AND c.is_published
              AND ${publicContact}) AS storefront_action,
          ${directoryCategoryProjection}${menuColumn}
      FROM public.businesses b WHERE b.id=$1 AND b.is_active AND public.qmaps_can_see_publisher(b.owner_user_id)`,
        [business],
      ));
    }, { readOnly: true });
    const provenance = publicDirectoryImport(directory_import);
    return reply(res, 200, {
      ...place,
      ...(menu_available === true ? { menu_available: true } : {}),
      ...(provenance ? { attributes: { qmaps_directory_import: provenance } } : {}),
    });
  }
  if (action === "photos" && method === "GET")
    return reply(
      res,
      200,
      await listPhotos(
        pool,
        business,
        id,
        Number(url.searchParams.get("offset") || "0"),
      ),
    );
  if (action === "reviews" && method === "GET") {
    return reply(res, 200, await scoped(id, db => listVisibleReviews(db, business, id), { readOnly: true }));
  }
  if (action === "reviews" && method === "PUT") {
    requireUser(id);
    // A 4,000-code-point review can require up to 48,000 bytes in JSON escapes.
    const data = await body(req, 64 * 1024);
    if (!Number.isInteger(data.rating) || data.rating < 1 || data.rating > 5)
      throw new ApiError(400, "Note de 1 à 5 requise");
    const message = field(data, "body", 4000, codePointLength);
    if (!message.isWellFormed() || message.includes("\0")) throw new ApiError(400, "Avis invalide");
    const review = await scoped(id, async (db) => {
      const place = first(
        await db.query(
          "SELECT owner_user_id=$2 AS own FROM public.businesses WHERE id=$1 AND is_active",
          [business, id],
        ),
      );
      const ownListing = () => new ApiError(403, "Un propriétaire ne peut pas évaluer son commerce");
      if (place.own) throw ownListing();
      try {
        return first(await db.query(
          `INSERT INTO public.reviews(business_id,user_id,rating,body) VALUES ($1,$2,$3,$4)
           ON CONFLICT(business_id,user_id) DO UPDATE SET rating=excluded.rating,body=excluded.body RETURNING id`,
          [business, id, data.rating, message],
        ));
      } catch (error) {
        // A claim or transfer can finish between the read and the upsert.
        if (error.code === "42501" && error.constraint === "qmaps_review_own_listing") throw ownListing();
        throw error;
      }
    });
    return reply(res, 200, review);
  }
  if (action === "reviews" && method === "DELETE") {
    requireUser(id);
    await scoped(id, (db) =>
      db.query(
        "DELETE FROM public.reviews WHERE business_id=$1 AND user_id=$2",
        [business, id],
      ),
    );
    return reply(res, 204);
  }
  if (action === "posts" && method === "GET") {
    const posts = await scoped(null, async db => {
      if (!await postAvailable(db, "feed")) throw new ApiError(503, "Lecture des actualités temporairement indisponible.");
      return db.query(
        "SELECT id,title,body,link_url FROM public.business_content WHERE business_id=$1 AND kind='post' AND is_published ORDER BY created_at DESC,id DESC",
        [business],
      );
    }, { readOnly: true });
    return reply(res, 200, posts.rows);
  }
  if (action === "guest-settings" && method === "GET") {
    const settings = await scoped(null, async db => {
      if (!await guestSettingsAvailable(db)) throw new ApiError(503, "Lecture des réglages temporairement indisponible.");
      const { rows } = await db.query(
        "SELECT reservations,waitlist FROM public.guest_services WHERE business_id=$1", [business],
      );
      return rows[0] ?? { reservations: false, waitlist: false };
    }, { readOnly: true });
    return reply(res, 200, settings);
  }
  requireUser(id);
  if (action === "bookmark" && ["PUT", "DELETE"].includes(method)) {
    checkExpectedAccount(url.searchParams, id);
    await scoped(id, async (db) => {
      if (method === "PUT") {
        first(
          await db.query(
            "SELECT id FROM public.businesses WHERE id=$1 AND is_active",
            [business],
          ),
        );
        await db.query(
          "INSERT INTO public.bookmarks(user_id,business_id,list_name) VALUES($1,$2,'saved') ON CONFLICT DO NOTHING",
          [id, business],
        );
      } else
        await db.query(
          "DELETE FROM public.bookmarks WHERE user_id=$1 AND business_id=$2",
          [id, business],
        );
    });
    return reply(res, 204);
  }
  if (action === "posts" && method === "POST") {
    const obj = await body(req, postContentBodyLimit);
    if (![obj.title, obj.body].every(storableText))
      throw new ApiError(400, "Contenu de publication invalide");
    const values = [business, postField(obj, "title"), postField(obj, "body")];
    const { requestId } = obj;
    if (requestId !== undefined && (typeof requestId !== "string" || requestId.length !== 36 ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId))) {
      throw new ApiError(400, "Référence de publication invalide");
    }
    const post = await scoped(id, async (db) => {
      if (!await postAvailable(db, requestId === undefined ? "legacy" : "keyed")) return null;
      const inserted = requestId === undefined
        ? await db.query(
          "INSERT INTO public.business_content(business_id,kind,title,body,is_published) VALUES($1,'post',$2,$3,true) RETURNING id,title",
          values,
        )
        : await db.query(
          `INSERT INTO public.business_content(id,business_id,kind,title,body,is_published)
           VALUES($4,$1,'post',$2,$3,true) ON CONFLICT (id) DO NOTHING RETURNING id,title`,
          [...values, requestId],
        );
      if (inserted.rowCount) {
        // The FK check waits for a transfer's FOR UPDATE lock, but INSERT's
        // policy saw the previous owner. Read a fresh snapshot while the FK
        // still holds KEY SHARE. Throwing rolls back the unpublished row.
        const owner = await db.query(
          "SELECT id FROM public.businesses WHERE id=$1 AND owner_user_id=$2 AND is_active", [business, id],
        );
        if (!owner.rowCount) throw new ApiError(403, "Accès refusé");
        return inserted.rows[0];
      }
      // Use a fresh statement in the same transaction: a racing insert may
      // have committed after the INSERT statement's snapshot was taken.
      const existing = await db.query(
        `SELECT c.id,c.title FROM public.business_content c
         JOIN public.businesses b ON b.id=c.business_id
         WHERE c.business_id=$1 AND c.title=$2 AND c.body=$3 AND c.id=$4
           AND c.kind='post' AND c.is_published AND b.is_active AND b.owner_user_id=$5`,
        [...values, requestId, id],
      );
      if (!existing.rowCount) throw new ApiError(409, "Référence déjà utilisée pour une autre publication");
      return existing.rows[0];
    });
    // Only the preflight can say this attempt did not reach INSERT.
    if (post === null) return postNotAttempted(res);
    return reply(res, 201, post);
  }
  if (action === "guest-settings" && method === "PUT") {
    const obj = await body(req);
    if (
      typeof obj.waitlist !== "boolean" ||
      typeof obj.reservations !== "boolean"
    )
      throw new ApiError(400, "Choix des services requis");
    if (obj.waitlist_only !== undefined && typeof obj.waitlist_only !== "boolean")
      throw new ApiError(400, "Choix des services requis");
    const saved = await scoped(id, async db => {
      const requireOwner = async () => {
        const owner = await db.query(
          "SELECT id FROM public.businesses WHERE id=$1 AND owner_user_id=$2 AND is_active", [business, id],
        );
        if (!owner.rowCount) throw new ApiError(403, "Accès refusé");
      };
      await requireOwner();
      const only = obj.waitlist_only === true;
      if (!await guestSettingsAvailable(db, only ? ["waitlist"] : ["waitlist", "reservations"])) return false;
      if (only) {
        await db.query(
          "INSERT INTO public.guest_services(business_id,waitlist) VALUES($1,$2) ON CONFLICT(business_id) DO UPDATE SET waitlist=excluded.waitlist",
          [business, obj.waitlist],
        );
      } else {
        await db.query(
          "INSERT INTO public.guest_services(business_id,waitlist,reservations) VALUES($1,$2,$3) ON CONFLICT(business_id) DO UPDATE SET waitlist=excluded.waitlist,reservations=excluded.reservations",
          [business, obj.waitlist, obj.reservations],
        );
      }
      // The upsert may have waited on guest_services during a transfer.
      // A fresh snapshot here rolls back either form of the stale edit.
      await requireOwner();
      return true;
    });
    return saved ? reply(res, 204) : settingsNotAttempted(res);
  }
  if (action === "waitlist" && method === "POST") {
    const obj = await body(req);
    if (
      !Number.isInteger(obj.party_size) ||
      obj.party_size < 1 ||
      obj.party_size > 30
    )
      throw new ApiError(400, "Nombre de personnes invalide");
    const name = field(obj, "name", 80, codePointLength);
    if (!storableText(name)) throw new ApiError(400, "Nom invalide");
    try {
      const result = await scoped(id, async db => {
        if (!await ownWaitlistAvailable(db, "signup")) return null;
        const inserted = await db.query(
          "INSERT INTO public.guest_requests(business_id,kind,party_size,guest_name) VALUES($1,'waitlist',$2,$3) RETURNING id,status",
          [business, obj.party_size, name],
        );
        // INSERT can wait behind a settings change or another active request.
        // Recheck on a fresh statement snapshot and roll back any late arrival.
        const open = await db.query(
          `SELECT s.business_id FROM public.guest_services s JOIN public.businesses b ON b.id=s.business_id
           WHERE s.business_id=$1 AND s.waitlist AND b.is_active AND public.qmaps_can_see_publisher(b.owner_user_id)`,
          [business],
        );
        if (!open.rowCount) throw new ApiError(403, "Accès refusé");
        return inserted;
      });
      if (result === null) return signupNotAttempted(res);
      return reply(res, 201, first(result));
    } catch (error) {
      if (error?.code === "23505" && error.constraint === "guest_one_open_request")
        throw new ApiError(409, "Une demande est déjà active");
      throw error;
    }
  }
  if (action === "photos" && method === "POST") {
    const data = await read(req, 3 * 1024 * 1024),
      mime = imageType(data),
      photoId = randomUUID();
    await scoped(id, (db) =>
      db
        .query("SELECT id FROM public.businesses WHERE id=$1 AND is_active", [
          business,
        ])
        .then(first),
    );
    await transaction(pool, async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [id]);
      const used = await db.query(
        "SELECT coalesce(sum(octet_length(data)),0)::int AS bytes FROM qmaps_private.media WHERE user_id=$1",
        [id],
      );
      if (used.rows[0].bytes + data.length > 20 * 1024 * 1024)
        throw new ApiError(413, "Quota de médias atteint");
      await db.query(
        "INSERT INTO qmaps_private.media(id,business_id,user_id,mime,data) VALUES($1,$2,$3,$4,$5)",
        [photoId, business, id, mime, data],
      );
    });
    return reply(res, 201, { id: photoId });
  }
  throw new ApiError(404, "Introuvable");
}
const server = createServer(
  { requestTimeout: 30000, headersTimeout: 15000 },
  async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    try {
      await route(req, res);
    } catch (err) {
      const dbError = { 23505: 409, 23503: 409, 23514: 400, 42501: 403, P0002: 404 };
      const status =
        err instanceof ApiError ? err.status : dbError[err.code] || 500;
      if (status === 500)
        console.error("QMAPS request failed", err.code || err.name);
      if (!res.headersSent)
        reply(res, status, {
          ...(err instanceof ClaimConflict && { code: err.conflictCode }),
          error:
            err instanceof ApiError
              ? err.message
              : status === 403
                ? "Accès refusé"
                : status === 409
                  ? "Conflit"
                  : "Requête impossible",
        });
    }
  },
);
server.listen(Number(process.env.PORT || 3000), "0.0.0.0");
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => server.close(() => pool.end()));
