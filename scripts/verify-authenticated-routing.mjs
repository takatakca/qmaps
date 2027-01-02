import { pathToFileURL } from "node:url";

const publicOrigins = ["https://qmaps.ca", "https://www.qmaps.ca"];
const mirrorOrigin = "https://qmaps.takatak.ca";
const origins = [...publicOrigins, mirrorOrigin];
const scopes = {
  full: ["CLIENT", "OBSERVER", "MERCHANT", "ADMIN"],
  client: ["CLIENT", "OBSERVER"],
  "claim-withdrawal": ["CLIENT"],
  merchant: ["MERCHANT"],
  "owner-editor": ["MERCHANT"],
  "approved-claim": ["MERCHANT"],
  "claim-receipt": ["MERCHANT"],
  admin: ["ADMIN"],
  "admin-approval": ["ADMIN"],
  "admin-moderation": ["ADMIN"],
};
const preferences = "/me/directory-preferences";
const ownClaimsPath = "/me/claims";
const decisionHistoryPath = "/console/claim-decisions";
const transferPagePath = "/console/owner-transfers/page";
const existingSessionsFlag = "--existing-sessions";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const isUuid = value => typeof value === "string" && value.length === 36 && uuid.test(value);
const unrelatedAccount = id => id === "00000000-0000-4000-8000-000000000001"
  ? "00000000-0000-4000-8000-000000000002" : "00000000-0000-4000-8000-000000000001";
const isNullableText = value => value === null || typeof value === "string";
const isCity = isNullableText;
const isBookmark = row => isUuid(row?.id) && typeof row.name === "string" && isCity(row.city);
const isClaimQueueRow = row => isUuid(row?.id) && isUuid(row.placeId) &&
  typeof row.placeName === "string" && row.placeName.trim().length > 0 &&
  typeof row.createdAt === "string" && Number.isFinite(Date.parse(row.createdAt)) &&
  typeof row.approvalAvailable === "boolean" &&
  (!Object.hasOwn(row, "reviewVersion") || (typeof row.reviewVersion === "string" && /^[0-9a-f]{64}$/.test(row.reviewVersion)));
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const exactFields = (row, fields) => isRecord(row) && Object.keys(row).length === fields.length &&
  fields.every(field => Object.hasOwn(row, field));
const hasNoStore = (response, requirePrivate = false) => {
  const cache = response.headers.get("cache-control")?.toLowerCase().split(",").map(value => value.trim()) ?? [];
  return (!requirePrivate || cache.includes("private")) && cache.includes("no-store") && !cache.includes("public");
};
const hasPrivateCache = response => hasNoStore(response, true);
const isCanonicalId = value => isUuid(value) && value === value.toLowerCase();
const isQueueTimestamp = value => typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value);
function isOwnClaimPage(page, after) {
  if (!exactFields(page, ["items", "nextAfter"]) || !Array.isArray(page.items) || page.items.length > 20)
    return false;
  let previous = after;
  for (const row of page.items) {
    if (!isRecord(row)) return false;
    const fields = ["placeId", "name", "status", "createdAt"];
    if (row.reason === "withdrawn" && row.status === "rejected") fields.push("reason");
    // A transfer can grant management independently of a past claim decision.
    if (row.managementAvailable === true && row.name !== null) fields.push("managementAvailable");
    if (!exactFields(row, fields) || !isCanonicalId(row.placeId) || (previous && row.placeId <= previous) ||
        !isNullableText(row.name) || !["pending", "approved", "rejected", "superseded"].includes(row.status) ||
        !isQueueTimestamp(row.createdAt) || !Number.isFinite(Date.parse(row.createdAt))) return false;
    previous = row.placeId;
  }
  return page.nextAfter === null || (page.items.length === 20 && page.nextAfter === previous);
}
function isDecisionHistory(page, account, approvedClaimId) {
  if (!exactFields(page, ["account", "items"]) || page.account !== account ||
      !Array.isArray(page.items) || page.items.length > 25) return false;
  const seen = new Set();
  let previous = Infinity;
  for (const row of page.items) {
    if (!exactFields(row, ["id", "placeId", "placeName", "status", "reviewedAt"]) ||
        !isCanonicalId(row.id) || seen.has(row.id) || !["approved", "rejected"].includes(row.status) ||
        (row.id === approvedClaimId && row.status !== "approved")) return false;
    const named = isCanonicalId(row.placeId) && typeof row.placeName === "string" && row.placeName.trim().length > 0;
    if (!named && (row.placeId !== null || row.placeName !== null)) return false;
    if (!isQueueTimestamp(row.reviewedAt)) return false;
    const time = Date.parse(row.reviewedAt);
    if (!Number.isFinite(time) || time > previous) return false;
    previous = time;
    seen.add(row.id);
  }
  // A full page may omit an older approval. Its exact receipt is checked separately.
  return !approvedClaimId || seen.has(approvedClaimId) || page.items.length === 25;
}
function isTransferPage(page, account, previous) {
  if (!exactFields(page, ["items", "nextCursor"]) || !Array.isArray(page.items) || page.items.length > 100) return false;
  const cursor = page.nextCursor;
  if (cursor !== null && (page.items.length !== 100 || typeof cursor !== "string" ||
      !/^[A-Za-z0-9_-]{1,160}$/.test(cursor) || cursor === previous?.nextCursor)) return false;
  const seen = new Set(previous?.items.map(row => row.id));
  // The cursor retains microseconds. Different database times can share a JSON millisecond.
  let last = previous ? Date.parse(previous.items.at(-1).createdAt) : -Infinity;
  for (const row of page.items) {
    if (!exactFields(row, ["id", "placeId", "placeName", "currentOwnerId", "requestedOwnerId", "createdAt",
      "reason", "approvalAvailable", "reviewVersion"]) ||
      ![row.id, row.placeId, row.currentOwnerId, row.requestedOwnerId].every(isCanonicalId) || seen.has(row.id) ||
      row.currentOwnerId === row.requestedOwnerId || typeof row.approvalAvailable !== "boolean" ||
      (row.approvalAvailable && row.requestedOwnerId === account.toLowerCase()) ||
      typeof row.placeName !== "string" || !row.placeName.trim() || !isNullableText(row.reason) ||
      typeof row.reviewVersion !== "string" || !/^[0-9a-f]{64}$/.test(row.reviewVersion) ||
      !isQueueTimestamp(row.createdAt)) return false;
    const time = Date.parse(row.createdAt);
    if (!Number.isFinite(time) || time < last) return false;
    last = time;
    seen.add(row.id);
  }
  return true;
}
const isPhotoReportPage = page => exactFields(page, ["items", "nextCursor"]) &&
  Array.isArray(page.items) && page.items.length <= 50 &&
  page.items.every(row => exactFields(row, ["id", "name", "reports"]) && isUuid(row.id) &&
    typeof row.name === "string" && Number.isSafeInteger(row.reports) && row.reports > 0) &&
  (page.nextCursor === null || (page.items.length === 50 && typeof page.nextCursor === "string" &&
    /^[A-Za-z0-9_-]{1,160}$/.test(page.nextCursor)));
const isModerationReceipt = (row, account, reportId) =>
  exactFields(row, ["account", "reportId", "decision", "reviewedAt"]) &&
  row.account === account && row.reportId === reportId && ["hide", "dismiss"].includes(row.decision) &&
  typeof row.reviewedAt === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(row.reviewedAt) &&
  Number.isFinite(Date.parse(row.reviewedAt));
const isPreference = row => exactFields(row, ["id", "city", "dismissed", "category_ids"]) &&
  isUuid(row.id) && isCity(row.city) && typeof row.dismissed === "boolean" &&
  Array.isArray(row.category_ids) && row.category_ids.every(isUuid) &&
  (!row.dismissed || (row.city === null && row.category_ids.length === 0));
const isTextList = value => Array.isArray(value) && value.every(item => typeof item === "string");
const isNullableNumber = value => value === null || Number.isFinite(value);
const isNullableRecord = value => value === null || isRecord(value);
const isProfile = (row, placeId) => row?.id === placeId &&
  typeof row.name === "string" && row.name.trim().length > 0 && isNullableText(row.description);
const amenityGroups = ["boolean", "single", "multi"];
const hasAmenityGroups = (value, fields = amenityGroups) =>
  exactFields(value, fields) && amenityGroups.every(group => isRecord(value[group]));
const hasAmenityRevision = value => hasAmenityGroups(value) || (
  hasAmenityGroups(value, [...amenityGroups, "legacyAmenities"]) &&
  (value.legacyAmenities === null || (Array.isArray(value.legacyAmenities) && value.legacyAmenities.every(isNullableText)))
);
function isInactiveCategoryAssignmentList(row) {
  if (!Object.hasOwn(row, "inactive_assigned")) return true; // Older API revisions omit this list.
  if (!Array.isArray(row.inactive_assigned)) return false;
  const assigned = new Set(row.category_ids);
  const active = new Set(row.catalogue.map(category => category.id));
  const seen = new Set();
  return row.inactive_assigned.every(category => {
    if (!exactFields(category, ["id", "name"]) || !isUuid(category.id) ||
        typeof category.name !== "string" || !assigned.has(category.id) || active.has(category.id) || seen.has(category.id))
      return false;
    seen.add(category.id);
    return true;
  });
}
const ownerSections = [
  ["profile", ["name", "description"], (row, placeId) => isProfile(row, placeId)],
  ["contact", ["phone", "website"], row => isNullableText(row.phone) && isNullableText(row.website)],
  ["address", ["address", "city", "region", "postal_code", "latitude", "longitude"], row =>
    [row.address, row.city, row.region, row.postal_code].every(isNullableText) &&
    [row.latitude, row.longitude].every(isNullableNumber)],
  ["categories", ["category_ids", "catalogue"], row =>
    Array.isArray(row.category_ids) && row.category_ids.every(isUuid) && Array.isArray(row.catalogue) &&
    row.catalogue.every(category => exactFields(category, ["id", "slug", "name", "icon"]) && isUuid(category.id) &&
      typeof category.slug === "string" && typeof category.name === "string" && isNullableText(category.icon)) &&
    isInactiveCategoryAssignmentList(row)],
  ["hours", ["hours_json", "hours"], row => isNullableRecord(row.hours_json) && isNullableText(row.hours)],
  ["special-hours", ["special_hours"], row => isNullableRecord(row.special_hours)],
  ["history", ["founding_year", "business_history"], row =>
    (row.founding_year === null || Number.isInteger(row.founding_year)) && isNullableText(row.business_history)],
  ["amenities", ["attributes", "expected"], row =>
    hasAmenityRevision(row.expected) && hasAmenityGroups(row.attributes) &&
    Object.values(row.attributes.boolean).every(value => typeof value === "boolean") &&
    Object.values(row.attributes.single).every(value => typeof value === "string") &&
    Object.values(row.attributes.multi).every(isTextList)],
  ["attributes", ["payment_methods", "languages", "accessibility"], row =>
    [row.payment_methods, row.languages, row.accessibility].every(list => Array.isArray(list) && list.every(isNullableText))],
];

function must(condition, message) {
  if (!condition) throw new Error(message);
}

export function readLiveQaScope(args) {
  const flag = args[1];
  const validLength = args.length === 2 || (args.length === 3 && args[2] === existingSessionsFlag);
  must(validLength && args[0] === "--live-qa" &&
    ["--client-only", "--claim-withdrawal-only", "--merchant-only", "--owner-editor-only", "--admin-only", "--approved-claim-only", "--claim-receipt-only",
      "--admin-approval-only", "--admin-moderation-only"].includes(flag),
    "En production, choisir --live-qa avec --client-only, --claim-withdrawal-only, --merchant-only, --owner-editor-only, --approved-claim-only, --claim-receipt-only, --admin-only, --admin-approval-only ou --admin-moderation-only. Le parcours avec écritures est réservé à la CI isolée.");
  must(flag !== "--admin-moderation-only" || args[2] === existingSessionsFlag,
    "La modération exige des sessions existantes.");
  must(flag !== "--claim-withdrawal-only" || args[2] === existingSessionsFlag,
    "La relecture du retrait exige des sessions existantes.");
  must(flag !== "--claim-receipt-only" || args[2] === existingSessionsFlag,
    "Le reçu de dépôt exige des sessions existantes.");
  return flag.slice(2, -5);
}

function readQaCookies(env, key) {
  const name = `${key}_SESSIONS`;
  const error = `${name} doit fournir un cookie de session QMAPS pour qmaps.ca et www.qmaps.ca, et éventuellement qmaps.takatak.ca.`;
  let cookies;
  try { cookies = JSON.parse(env[name]); }
  catch { throw new Error(error); }
  const cookieOrigins = isRecord(cookies) && Object.hasOwn(cookies, mirrorOrigin) ? origins : publicOrigins;
  must(exactFields(cookies, cookieOrigins) && cookieOrigins.every(origin => {
    const cookie = cookies[origin];
    return typeof cookie === "string" && cookie === cookie.trim() &&
      /^__Host-qmaps_session=[A-Za-z0-9_-]{43}$/.test(cookie);
  }), error);
  return cookies;
}

export function readQaFixture(env, scope = "full", { existingSessions = false } = {}) {
  must(Object.hasOwn(scopes, scope), "Mode de recette inconnu.");
  must(!existingSessions || scope !== "full", "Les sessions existantes exigent un parcours en lecture seule.");
  must(scope !== "admin-moderation" || existingSessions, "La modération exige des sessions existantes.");
  must(scope !== "claim-withdrawal" || existingSessions, "La relecture du retrait exige des sessions existantes.");
  must(scope !== "claim-receipt" || existingSessions, "Le reçu de dépôt exige des sessions existantes.");
  const roles = scopes[scope];
  const accounts = Object.fromEntries(roles.map(role => {
    const key = `QMAPS_QA_${role}`;
    const handle = env[`${key}_HANDLE`];
    must(/^qa-[a-z0-9_-]{1,37}$/.test(handle ?? ""), `${key}_HANDLE doit désigner un compte de test qa-.`);
    if (existingSessions) return [role, { handle, cookies: readQaCookies(env, key) }];
    const password = env[`${key}_PASSWORD`];
    must(typeof password === "string" && password.length >= 12 && Buffer.byteLength(password) <= 256,
      `${key}_PASSWORD absent ou invalide.`);
    return [role, { handle, password }];
  }));
  must(new Set(Object.values(accounts).map(account => account.handle)).size === roles.length,
    roles.length === 4 ? "Quatre comptes de test distincts sont requis." : "Les comptes de test doivent être distincts.");
  let selectedOrigins = origins;
  if (existingSessions) {
    const cookieSets = Object.values(accounts).map(account => account.cookies);
    const includesMirror = Object.hasOwn(cookieSets[0], mirrorOrigin);
    must(cookieSets.every(cookies => Object.hasOwn(cookies, mirrorOrigin) === includesMirror),
      "Les sessions de recette doivent couvrir les mêmes domaines pour chaque rôle.");
    const cookies = cookieSets.flatMap(Object.values);
    must(new Set(cookies).size === cookies.length, "Les sessions doivent être distinctes par rôle et par domaine.");
    if (!includesMirror || scope === "claim-withdrawal" || scope === "claim-receipt") selectedOrigins = publicOrigins;
  }
  let placeId;
  if (roles.includes("MERCHANT")) {
    must(uuid.test(env.QMAPS_QA_PLACE_ID ?? ""), "QMAPS_QA_PLACE_ID doit désigner la fiche du commerçant de test.");
    placeId = env.QMAPS_QA_PLACE_ID.toLowerCase();
  }
  let withdrawnClaimId;
  if (scope === "claim-withdrawal") {
    must(isUuid(env.QMAPS_QA_PLACE_ID), "QMAPS_QA_PLACE_ID doit désigner la fiche de la revendication retirée.");
    must(isUuid(env.QMAPS_QA_WITHDRAWN_CLAIM_ID), "QMAPS_QA_WITHDRAWN_CLAIM_ID doit désigner une revendication déjà retirée par ce compte.");
    placeId = env.QMAPS_QA_PLACE_ID.toLowerCase();
    withdrawnClaimId = env.QMAPS_QA_WITHDRAWN_CLAIM_ID.toLowerCase();
  }
  let claimRequestId;
  const requestKey = scope === "claim-withdrawal" ? "QMAPS_QA_WITHDRAWN_REQUEST_ID" : "QMAPS_QA_CLAIM_REQUEST_ID";
  if (scope === "claim-receipt" || (scope === "claim-withdrawal" && env[requestKey] !== undefined)) {
    const value = env[requestKey];
    must(isUuid(value) && value[14] === "4" && /[89ab]/i.test(value[19]),
      `${requestKey} doit désigner la référence UUID v4 du dépôt à relire.`);
    claimRequestId = value.toLowerCase();
  }
  let approvedClaimId;
  if (scope === "admin-approval") {
    must(isUuid(env.QMAPS_QA_APPROVED_CLAIM_ID), "QMAPS_QA_APPROVED_CLAIM_ID doit désigner une revendication déjà approuvée.");
    approvedClaimId = env.QMAPS_QA_APPROVED_CLAIM_ID.toLowerCase();
  }
  let listingReportId;
  if (scope === "admin-moderation") {
    must(isUuid(env.QMAPS_QA_LISTING_REPORT_ID), "QMAPS_QA_LISTING_REPORT_ID doit désigner un signalement déjà traité par cet administrateur.");
    listingReportId = env.QMAPS_QA_LISTING_REPORT_ID.toLowerCase();
  }
  return { accounts, placeId, approvedClaimId, claimRequestId, withdrawnClaimId, listingReportId, selectedOrigins };
}

export async function verifyAuthenticatedRouting(env, request = fetch, report = console.log, scope = "full",
  { existingSessions = false } = {}) {
  const { accounts, placeId, approvedClaimId, claimRequestId, withdrawnClaimId, listingReportId, selectedOrigins } = readQaFixture(env, scope, { existingSessions });
  must(scope !== "full" || request !== fetch, "Le parcours complet exige un transport de recette isolé.");
  const verifyMerchantClaim = scope === "approved-claim" || scope === "claim-receipt";
  const roles = Object.keys(accounts);
  const opened = [];

  async function call(origin, path, status, { method = "GET", cookie, body } = {}) {
    must(method === "GET" || (!existingSessions && (scope === "full" ||
      (method === "POST" && ["/accounts/login", "/accounts/logout"].includes(path)))),
      "Une vérification en ligne ne peut pas modifier les données de recette.");
    const route = path.split("?", 1)[0];
    const safePath = route
      .replace(/^\/console\/claims\/[^/]+$/, "/console/claims/{id}")
      .replace(/^\/console\/listing-reports\/[^/]+\/receipt$/, "/console/listing-reports/{id}/receipt")
      .replace(/^(\/places\/[^/]+\/claim\/withdrawals\/)[^/]+$/, "$1{id}")
      .replace(/^\/places\/[^/]+(?=\/|$)/, "/places/{id}");
    const label = `${origin} ${method} ${safePath}`;
    const headers = { Accept: "application/json" };
    if (method !== "GET") headers.Origin = origin;
    if (cookie) headers.Cookie = cookie;
    if (body) headers["Content-Type"] = "application/json";
    let response;
    try {
      response = await request(origin + "/api/v1/browser" + path, {
        method, headers, redirect: "error", cache: "no-store",
        signal: AbortSignal.timeout(10000), body: body && JSON.stringify(body),
      });
    } catch {
      throw new Error(`${label} — requête échouée ou redirigée.`);
    }
    must(response.status === status, `${label} — HTTP ${response.status}, attendu ${status}.`);
    if (route === ownClaimsPath)
      must(hasPrivateCache(response), `${origin} — le suivi des demandes exige une réponse privée sans mise en cache.`);
    if (route === transferPagePath)
      must(hasPrivateCache(response), `${origin} — la file des transferts exige une réponse privée sans mise en cache.`);
    if (route === decisionHistoryPath)
      must(hasPrivateCache(response), `${origin} — historique des décisions requis en réponse privée sans mise en cache.`);
    return response;
  }

  async function json(response) {
    must(response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json",
      "Réponse JSON requise.");
    try { return await response.json(); }
    catch { throw new Error("Réponse JSON invalide."); }
  }

  async function readIdentity(origin, role, cookie) {
    const me = await json(await call(origin, "/me", 200, { cookie }));
    must(isUuid(me?.id) && me.handle === accounts[role].handle &&
      Array.isArray(me.roles) && me.roles.includes("admin") === (role === "ADMIN"),
      `${origin} — identité ou rôle de recette inattendu (${role}).`);
    if (verifyMerchantClaim && role === "MERCHANT")
      must(me.claim_history_available === true, `${origin} — suivi des demandes indisponible pour ce compte.`);
    return { origin, cookie, id: me.id };
  }

  async function signIn(origin, role) {
    const response = await call(origin, "/accounts/login", 200, { method: "POST", body: accounts[role] });
    const header = response.headers.get("set-cookie") ?? "";
    const cookie = /^(__Host-qmaps_session=[A-Za-z0-9_-]{43})(?:;|$)/.exec(header)?.[1];
    if (cookie) opened.push({ origin, cookie });
    must(cookie && !/;\s*Domain=/i.test(header) && /;\s*Path=\/(?:;|$)/i.test(header) &&
      /;\s*Secure(?:;|$)/i.test(header) && /;\s*HttpOnly(?:;|$)/i.test(header) &&
      /;\s*SameSite=Strict(?:;|$)/i.test(header), `${origin} — cookie de session inattendu.`);
    const result = await json(response);
    const session = await readIdentity(origin, role, cookie);
    must(session.id === result?.user_id && result.token === undefined,
      `${origin} — identité ou rôle de recette inattendu (${role}).`);
    return session;
  }

  async function revokeSession({ origin, cookie }) {
    await call(origin, "/accounts/logout", 204, { method: "POST", cookie });
    const response = await call(origin, "/me", 401, { cookie });
    const noStore = response.headers.get("cache-control")?.split(",")
      .some(directive => directive.trim().toLowerCase() === "no-store");
    must(noStore && (await json(response))?.error === "Session expirée",
      "Refus QMAPS non confirmé après la déconnexion.");
  }

  const get = async (session, path, status = 200) =>
    json(await call(session.origin, path, status, { cookie: session.cookie }));
  const list = async (session, path, acceptsRow) => {
    const data = await get(session, path);
    must(Array.isArray(data) && (!acceptsRow || data.every(acceptsRow)),
      `${session.origin} — liste inattendue (${path.split("?", 1)[0]}).`);
    return data;
  };
  const verifyConsoleRefusal = async session => {
    const refused = await get(session, "/console", 403);
    must(refused?.error === "Accès propriétaire requis", `${session.origin} — l’API QMAPS ne confirme pas le refus de la console.`);
  };
  async function verifyOwnClaim(session) {
    const other = new URLSearchParams({ account: unrelatedAccount(session.id) });
    const refusal = await get(session, `${ownClaimsPath}?${other}`, 409);
    must(exactFields(refusal, ["error"]) && refusal.error === "Session modifiée",
      `${session.origin} — le suivi des demandes ne confirme pas le refus du contexte de compte différent.`);
    // Pages are strictly ordered by listing UUID. Stop at the target's page,
    // even when the approved listing is absent from that page.
    let after = null;
    do {
      const params = new URLSearchParams({ account: session.id });
      if (after) params.set("after", after);
      const page = await get(session, `${ownClaimsPath}?${params}`);
      must(isOwnClaimPage(page, after), `${session.origin} — page de suivi des demandes incohérente.`);
      after = page.nextAfter;
      if (after === null || after >= placeId) {
        const item = page.items.find(row => row.placeId === placeId);
        must(item?.status === "approved" && item.managementAvailable === true && item.name.trim(),
          `${session.origin} — approbation et gestion non confirmées dans le suivi des demandes.`);
        return;
      }
    } while (after);
  }
  async function verifyTransfers(session) {
    const read = async previous => {
      const params = new URLSearchParams({ account: session.id });
      if (previous) params.set("after", previous.nextCursor);
      const page = await get(session, `${transferPagePath}?${params}`);
      must(isTransferPage(page, session.id, previous), `${session.origin} — file des transferts incohérente.`);
      return page;
    };
    // Sample one continuation only. Another reviewer may have emptied it since the first read.
    const first = await read();
    if (first.nextCursor !== null) await read(first);
  }
  async function verifyModeration(session) {
    const photoPagePath = "/console/photo-reports/page";
    const receiptPath = `/console/listing-reports/${listingReportId}/receipt`;
    const scopedPath = (path, account) => `${path}?${new URLSearchParams({ account })}`;
    const readPrivate = async (path, account, status = 200) => {
      const response = await call(session.origin, scopedPath(path, account), status, { cookie: session.cookie });
      must(hasPrivateCache(response),
        `${session.origin} — réponse privée de modération sans mise en cache requise.`);
      return json(response);
    };
    const page = await readPrivate(photoPagePath, session.id);
    must(isPhotoReportPage(page), `${session.origin} — Page de photos signalées inattendue.`);
    const receipt = await readPrivate(receiptPath, session.id);
    must(isModerationReceipt(receipt, session.id, listingReportId),
      `${session.origin} — Reçu exact de modération non confirmé pour cet administrateur.`);
    for (const path of [photoPagePath, receiptPath]) {
      const refusal = await readPrivate(path, unrelatedAccount(session.id), 409);
      must(exactFields(refusal, ["error"]) && refusal.error === "Session modifiée",
        `${session.origin} — la modération ne confirme pas le refus du contexte de compte différent.`);
    }
  }
  const submissionPath = `/places/${placeId}/claim/receipt`;
  async function verifyClaimReceipt(session) {
    const read = async (account, status) => {
      const query = new URLSearchParams({ account, requestId: claimRequestId });
      const response = await call(session.origin, `${submissionPath}?${query}`, status, { cookie: session.cookie });
      must(hasPrivateCache(response), `${session.origin} — reçu de dépôt privé sans mise en cache requis.`);
      return json(response);
    };
    const receipt = await read(session.id, 200);
    const withdrawn = scope === "claim-withdrawal";
    const expected = withdrawn ? ["requestId", "status", "reason"] : ["requestId", "status"];
    must(exactFields(receipt, expected) && receipt.requestId === claimRequestId &&
      (withdrawn ? receipt.status === "rejected" && receipt.reason === "withdrawn" : receipt.status === "approved"),
      `${session.origin} — reçu de dépôt ${withdrawn ? "retiré" : "approuvé"} non confirmé pour cette référence.`);
    const refused = await read(unrelatedAccount(session.id), 409);
    must(exactFields(refused, ["error"]) && refused.error === "Session modifiée",
      `${session.origin} — le reçu de dépôt ne confirme pas le refus du contexte de compte différent.`);
  }

  const withdrawalPath = `/places/${placeId}/claim/withdrawals/${withdrawnClaimId}`;
  async function verifyClaimWithdrawal(session) {
    const readPrivate = async (account, status) => {
      const query = new URLSearchParams({ account });
      if (claimRequestId) query.set("requestId", claimRequestId);
      const response = await call(session.origin, `${withdrawalPath}?${query}`, status, { cookie: session.cookie });
      must(hasPrivateCache(response), `${session.origin} — réponse privée de retrait sans mise en cache requise.`);
      return json(response);
    };
    const receipt = await readPrivate(session.id, 200);
    // Older APIs ignore requestId. Never certify two independent receipts
    // for different submissions on the same listing as a matched pair.
    const fields = ["account", "placeId", "claimId", "status"];
    if (claimRequestId) fields.push("requestId");
    must(exactFields(receipt, fields) && receipt.requestId === claimRequestId &&
      receipt.account === session.id && receipt.placeId === placeId && receipt.claimId === withdrawnClaimId &&
      receipt.status === "withdrawn", `${session.origin} — Reçu exact de retrait non confirmé pour ce compte.`);
    const refusal = await readPrivate(unrelatedAccount(session.id), 409);
    must(exactFields(refusal, ["error"]) && refusal.error === "Session modifiée",
      `${session.origin} — le retrait ne confirme pas le refus du contexte de compte différent.`);
  }
  async function readPreferences(session) {
    const query = new URLSearchParams({ account: session.id });
    const rows = await list(session, preferences + "?" + query, isPreference);
    // Only visible visits count towards the limit. A dismissal and a visit
    // for the same listing must never certify each other by array order.
    const ids = new Set();
    let visits = 0;
    for (const row of rows) {
      const id = row.id.toLowerCase();
      if (!row.dismissed) visits++;
      must(!ids.has(id) && visits <= 25, `${session.origin} — liste inattendue (${preferences}).`);
      ids.add(id);
    }
    return rows;
  }
  const preference = async session => (await readPreferences(session)).find(item => item.id.toLowerCase() === placeId);
  const write = (session, action) => call(session.origin, `${preferences}/${placeId}`, 204, {
    method: "PUT", cookie: session.cookie, body: { action, accountId: session.id },
  });

  let completed = false;
  try {
    const anonymousPaths = [];
    if (withdrawnClaimId) anonymousPaths.push(withdrawalPath);
    if (claimRequestId) anonymousPaths.push(submissionPath);
    if (!anonymousPaths.length) {
      const entry = roles[0] === "ADMIN" ? "/console" : "/me/places";
      anonymousPaths.push(roles.length === 1 ? entry : preferences);
    }
    if (verifyMerchantClaim) anonymousPaths.push(ownClaimsPath);
    if (roles.includes("ADMIN") && scope !== "admin-moderation") anonymousPaths.push(decisionHistoryPath, transferPagePath);
    const sessions = [];
    for (const origin of selectedOrigins) {
      for (const path of anonymousPaths) {
        const response = await call(origin, path, 401);
        const anon = await json(response);
        const privateReceipt = path === submissionPath || path === withdrawalPath;
        must(hasNoStore(response, privateReceipt) && exactFields(anon, ["error"]) && anon.error === "Connexion requise",
          `${origin} — l’API anonyme ne confirme pas l’absence de session sans mise en cache.`);
      }
      const current = {};
      for (const role of roles) {
        current[role] = existingSessions
          ? await readIdentity(origin, role, accounts[role].cookies[origin])
          : await signIn(origin, role);
      }
      const { CLIENT: client, MERCHANT: merchant, ADMIN: admin } = current;
      must(new Set(roles.map(role => current[role].id)).size === roles.length,
        `${origin} — comptes de recette non distincts.`);
      const canonical = sessions[0];
      must(!canonical || roles.every(role => current[role].id === canonical[role].id),
        `${origin} — comptes différents du domaine principal.`);
      if (merchant) {
        const query = new URLSearchParams({ account: merchant.id });
        const checkSections = scope === "owner-editor" || scope === "claim-receipt";
        const mine = checkSections ? "/me/places?" + query : "/me/places";
        must((await list(merchant, mine)).some(item => item?.id === placeId),
          `${origin} — le commerçant de test ne possède pas la fiche configurée.`);
        const scopedProfile = account => `/places/${placeId}/profile?` + new URLSearchParams({ account });
        if (checkSections) {
          for (const [section, fields, matches] of ownerSections) {
            const row = await get(merchant, `/places/${placeId}/${section}?` + query);
            const expectedFields = section === "categories" && isRecord(row) && Object.hasOwn(row, "inactive_assigned")
              ? [...fields, "inactive_assigned"] : fields;
            must(exactFields(row, ["id", ...expectedFields]) && row.id === placeId && matches(row, placeId),
              `${origin} — lecture exacte non confirmée pour la section ${section}.`);
          }
        } else {
          const profile = await get(merchant, scopedProfile(merchant.id));
          must(isProfile(profile, placeId), `${origin} — le profil exact de la fiche de recette n’a pas été confirmé.`);
        }
        const refusal = await get(merchant, scopedProfile(unrelatedAccount(merchant.id)), 409);
        must(refusal?.error === "Session modifiée", `${origin} — le profil n’a pas confirmé le refus du contexte de compte différent.`);
        if (scope === "claim-receipt") await verifyClaimReceipt(merchant);
        await verifyConsoleRefusal(merchant);
        if (verifyMerchantClaim) {
          await verifyOwnClaim(merchant);
          const claimPath = `/places/${placeId}/claim`;
          const otherAccount = new URLSearchParams({ account: unrelatedAccount(merchant.id) });
          const refusedClaim = await get(merchant, `${claimPath}?${otherAccount}`, 409);
          must(exactFields(refusedClaim, ["error"]) && refusedClaim.error === "Session modifiée",
            `${origin} — la revendication ne confirme pas le refus du contexte de compte différent.`);
          // The original submission stays approved after a transfer. Read the
          // current right last, after the receipt and the refusal checks.
          const claim = await get(merchant, `${claimPath}?${query}`);
          must(exactFields(claim, ["status", "managementAvailable"]) && claim.status === "approved" && claim.managementAvailable === true,
            `${origin} — revendication approuvée et droit de gestion actuel non confirmés.`);
        }
      }
      if (scope === "admin-moderation") await verifyModeration(admin);
      else if (admin) {
        const account = new URLSearchParams({ account: admin.id });
        const otherAccount = new URLSearchParams({ account: unrelatedAccount(admin.id) });
        const consolePath = "/console";
        const queuePath = "/console/claims";
        const receiptPath = approvedClaimId ? `${queuePath}/${approvedClaimId}` : null;
        async function verifyConsole() {
          const adminConsole = await get(admin, `${consolePath}?${account}`);
          must(adminConsole?.api === "QMAPS" && adminConsole.database === "PostgreSQL / PostGIS" &&
            [adminConsole.places, adminConsole.accounts, adminConsole.media].every(count => Number.isSafeInteger(count) && count >= 0),
            `${origin} — console QMAPS inattendue.`);
          must(adminConsole.claim_decision_history_available === true,
            `${origin} — historique des décisions indisponible dans la console.`);
          must(adminConsole.owner_transfers_available === true && adminConsole.owner_transfer_paging_available === true,
            `${origin} — file paginée des transferts indisponible dans la console.`);
          must(adminConsole.owner_transfer_create_available === true,
            `${origin} — création de transferts indisponible dans la console.`);
          must(adminConsole.claim_rejection_reason_available === true,
            `${origin} — refus motivé indisponible dans la console.`);
        }
        async function verifyApproval() {
          const receipt = await get(admin, `${receiptPath}?${account}`);
          must(receipt?.id === approvedClaimId && receipt.status === "approved" &&
            receipt.decidedByViewer === true && receipt.attributionConfirmed === true && Object.keys(receipt).length === 4,
            `${origin} — reçu exact, décision de cet administrateur et attribution actuelle non confirmés.`);
        }
        await verifyConsole();
        if (receiptPath) await verifyApproval();
        const history = await get(admin, `${decisionHistoryPath}?${account}`);
        must(isDecisionHistory(history, admin.id, approvedClaimId),
          `${origin} — historique des décisions incohérent pour cet administrateur.`);
        // Read the queue after the history. A pending claim may be resolved between two reads.
        const queue = await list(admin, `${queuePath}?${account}`, isClaimQueueRow);
        must(!approvedClaimId || !queue.some(row => row.id.toLowerCase() === approvedClaimId),
          `${origin} — demande approuvée encore en attente dans la file.`);
        must(!queue.some(row => history.items.some(item => item.id === row.id.toLowerCase())),
          `${origin} — une décision de l’historique figure encore dans la file.`);
        await verifyTransfers(admin);
        const protectedReads = [consolePath, queuePath, decisionHistoryPath, transferPagePath];
        if (receiptPath) protectedReads.push(receiptPath);
        for (const path of protectedReads) {
          const refusal = await get(admin, `${path}?${otherAccount}`, 409);
          must(exactFields(refusal, ["error"]) && refusal.error === "Session modifiée",
            `${origin} — la console ne confirme pas le refus du contexte de compte différent.`);
        }
        // The queues can stay readable while a restore suspends one operation.
        await verifyConsole();
        // A transfer during the queue read leaves the claim approved and
        // absent from the queue. Confirm its attribution again before reporting.
        if (receiptPath) await verifyApproval();
      }
      if (scope === "client") {
        const observer = current.OBSERVER;
        for (const [session, peer] of [[client, observer], [observer, client]]) {
          const account = new URLSearchParams({ account: session.id });
          const otherAccount = new URLSearchParams({ account: peer.id });
          await readPreferences(session);
          await list(session, "/me/bookmarks?" + account, isBookmark);
          for (const path of [preferences, "/me/bookmarks"]) {
            const refusal = await get(session, path + "?" + otherAccount, 409);
            must(exactFields(refusal, ["error"]) && refusal.error === "Session modifiée",
              `${origin} — l’API ne confirme pas le refus du contexte de compte différent (${path}).`);
          }
          await verifyConsoleRefusal(session);
        }
      } else if (scope === "claim-withdrawal") {
        await verifyClaimWithdrawal(client);
        if (claimRequestId) await verifyClaimReceipt(client);
      } else if (client) {
        must(!(await list(client, "/me/places")).some(item => item?.id === placeId),
          `${origin} — la fiche commerçant apparaît dans les fiches du client.`);
        await verifyConsoleRefusal(client);
        must((await get(client, `/directory/${placeId}`))?.id === placeId,
          `${origin} — la fiche de recette n’est pas accessible au client.`);
      }
      sessions.push(current);
      const result = scope === "admin-approval" ? "file des transferts, historique et reçu exact relus, approbation de cet administrateur et attribution actuelle confirmées" :
        scope === "admin-moderation" ? "page photo et reçu exact de modération relus, contexte de compte différent refusé" :
        scope === "admin" ? "console, historique des décisions, revendications et transferts lisibles, aucune décision envoyée" :
        scope === "claim-receipt" ? "reçu de dépôt approuvé, suivi, gestion actuelle et neuf sections confirmés" :
        scope === "approved-claim" ? "revendication approuvée, suivi et profil propriétaire relus pour la même fiche" :
        scope === "owner-editor" ? "neuf sections propriétaires relues sur la même fiche, aucune écriture métier" :
        scope === "merchant" ? "fiche et profil exacts, compte différent et console refusés" :
        scope === "claim-withdrawal" && claimRequestId ? "retrait rattaché au dépôt initial et deux reçus relus" :
        scope === "claim-withdrawal" ? "reçu exact de retrait relu par le demandeur, contexte de compte différent refusé" :
        scope === "client" ? "deux comptes clients, préférences et favoris lisibles, contexte de compte différent et console refusés" :
        "sessions, fiche du commerçant et accès console";
      report(`OK ${origin} — ${result}.`);
    }

    if (scope !== "full") {
      completed = true;
      return;
    }

    for (const { CLIENT: client, OBSERVER: observer } of sessions) {
      must(!(await preference(client)) && !(await preference(observer)),
        "La fiche est déjà dans les préférences de recette. Choisir une nouvelle fiche de test.");
    }
    const { CLIENT: client } = sessions[0];
    await write(client, "view");
    for (const { CLIENT: reader, OBSERVER: control } of sessions) {
      must((await preference(reader))?.dismissed === false && !(await preference(control)),
        `${reader.origin} — consultation non enregistrée ou non isolée.`);
    }
    await write(client, "dismiss");
    for (const { CLIENT: reader, OBSERVER: control } of sessions) {
      must((await preference(reader))?.dismissed === true && !(await preference(control)),
        `${reader.origin} — le retrait n’est pas persistant ou isolé.`);
      report(`OK ${reader.origin} — retrait conservé et isolé du deuxième compte.`);
    }
    completed = true;
  } finally {
    const cleanup = await Promise.allSettled(opened.map(revokeSession));
    const failures = cleanup.filter(result => result.status === "rejected").length;
    if (failures) {
      const message = `Révocation non confirmée pour ${failures} session(s) de recette.`;
      if (completed) throw new Error(message);
      report(message);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    const scope = readLiveQaScope(args);
    await verifyAuthenticatedRouting(process.env, fetch, console.log, scope,
      { existingSessions: args[2] === existingSessionsFlag });
  } catch (error) {
    console.error(`ÉCHEC — ${error.message}`);
    process.exitCode = 1;
  }
}
