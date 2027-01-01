import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";

const publicOrigins = [
  "https://qmaps.ca",
  "https://www.qmaps.ca",
];
const origins = [...publicOrigins, "https://qmaps.takatak.ca"];
const privateApiBases = origins.map(origin => origin + "/api/v1/browser").concat("https://api.qmaps.ca/v1");
const needsSession = (body) => body?.error === "Connexion requise";
const healthCheck = {
  path: "/api/v1/health",
  status: 200,
  matches: (body) => body?.service === "QMAPS" && body.database === "PostgreSQL",
};
const directApiHealth = "https://api.qmaps.ca/v1/health";
const checks = [
  healthCheck,
  {
    path: "/api/v1/browser/directory?limit=1",
    status: 200,
    matches: (body) => Array.isArray(body?.items) &&
      (body.next === null || typeof body.next === "string"),
  },
  { path: "/api/v1/browser/me", status: 401 },
  { path: "/api/v1/browser/me/directory-preferences", status: 401 },
];

const responseType = response => response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
const guestGet = (url, request, accept) => request(url, {
  method: "GET", credentials: "omit", redirect: "manual", signal: AbortSignal.timeout(8000),
  headers: { Accept: accept, "Cache-Control": "no-cache" },
});

// An unread body can already be in error. Cleanup must not hide the HTTP
// response or the size limit that caused us to stop reading.
async function discard(stream) {
  try {
    await stream?.cancel();
  } catch {
    // Keep the original diagnostic and omit any transport details.
  }
}

async function readBounded(response, limit) {
  if (Number(response.headers.get("content-length")) > limit) {
    await discard(response.body);
    return null;
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await discard(reader);
        return null;
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, size);
  } finally {
    reader.releaseLock();
  }
}

async function readJson(url, status, request, maxBytes) {
  let response;
  try {
    response = await guestGet(url, request, "application/json");
  } catch {
    return { error: "Aucune réponse HTTP reçue" };
  }
  const type = responseType(response);
  const received = `HTTP ${response.status}, ${type || "type absent"}`;
  if (response.status !== status || type !== "application/json") {
    await discard(response.body);
    return { error: `${received} (attendu HTTP ${status} JSON)` };
  }
  const cacheControl = response.headers.get("cache-control");
  try {
    if (maxBytes === undefined) return { body: await response.json(), cacheControl };
    const bytes = await readBounded(response, maxBytes);
    if (bytes === null) return { error: `${received} — Le corps dépasse la taille attendue` };
    return { body: JSON.parse(bytes.toString("utf8")), cacheControl };
  } catch (error) {
    const reason = error?.name === "SyntaxError" ? "JSON invalide" : "Lecture du JSON impossible";
    return { error: `${received} — ${reason}` };
  }
}

async function verify(url, check, request) {
  if (check.status === 401) return verifyGuestRefusal(url, request);
  const { body, error } = await readJson(url, check.status, request);
  return error ?? (check.matches(body) ? null : "Le JSON ne correspond pas au contrat de l’API");
}

export async function verifyLiveRouting(request = fetch) {
  return Promise.all(origins.flatMap(origin => checks.map(async check => {
    const url = origin + check.path;
    return { url, error: await verify(url, check, request) };
  })));
}

const smokePageSize = 12;
const idShape = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// Protected receipt routes require a session before resolving the record.
const anonymousProbeId = "00000000-0000-4000-8000-000000000000";
const cursorShape = /^[A-Za-z0-9_-]{1,512}$/;
const inMontreal = (value) => typeof value === "string" &&
  value.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase() === "montreal";
const opaqueCursor = (value) => typeof value === "string" && cursorShape.test(value);
const pageMatches = (body) => Array.isArray(body?.items) && body.items.length > 0 &&
  body.items.length <= smokePageSize && body.items.every(row => typeof row?.id === "string" &&
    idShape.test(row.id) && inMontreal(row.city)) &&
  (body.next === null || opaqueCursor(body.next));

function requireListingId(placeId) {
  if (typeof placeId !== "string" || placeId.length !== 36 || !idShape.test(placeId))
    throw new TypeError("Un UUID complet de fiche publique est requis pour vérifier la route.");
}

// Only proves that the deployed QMAPS browser routes exist and refuse guests.
// A protected route is not an authenticated claim, edit, or moderation receipt.
export async function verifyClaimRouting(placeId, request = fetch) {
  requireListingId(placeId);
  // All checks are anonymous, read-only and must be protected by QMAPS itself.
  // Verify the independently deployed API as well as the public proxies.
  // A successful proxy check must not hide an outdated API returning 404.
  const protectedPaths = [
    "/places/" + placeId + "/claim",
    "/places/" + placeId + "/profile",
    "/console/claims",
    "/me/claims",
  ];
  return Promise.all(privateApiBases.flatMap(base => protectedPaths.map(async path => {
    const url = base + path;
    return { url, error: await verifyGuestRefusal(url, request) };
  })));
}

async function verifyGuestRefusal(url, request, requirePrivate = false) {
  const { body, error, cacheControl } = await readJson(url, 401, request, 1024);
  if (error) return error;
  if (!needsSession(body) || Object.keys(body).length !== 1)
    return "Le refus JSON QMAPS attendu est absent ou contient des champs supplémentaires";
  const directives = (cacheControl ?? "").toLowerCase().split(",").map(value => value.trim());
  const uncached = directives.includes("no-store") && !directives.includes("public");
  if (uncached && (!requirePrivate || directives.includes("private"))) return null;
  return requirePrivate ? "Le refus doit être privé et interdit de mise en cache" : "Le refus doit interdire la mise en cache";
}

async function verifyPrivateListingRoute(placeId, suffix, request) {
  return Promise.all(privateApiBases.map(async base => {
    const url = `${base}/places/${placeId}/${suffix}`;
    return { url, error: await verifyGuestRefusal(url, request, true) };
  }));
}

const ownerEditorSections = ["profile", "contact", "address", "categories", "hours", "special-hours", "history", "amenities", "attributes"];

// This proves routing and the anonymous refusal, not a successful owner read or write.
export async function verifyOwnerReviewsRouting(placeId, request = fetch) {
  requireListingId(placeId);
  return Promise.all(privateApiBases.map(async base => {
    const url = base + "/places/" + placeId + "/owner-reviews";
    return { url, error: await verifyGuestRefusal(url, request, true) };
  }));
}

async function verifyOwnershipConsole(request) {
  // These routes require a session before looking up the account or record.
  // A fixture UUID stands in for any receipt or account identifier.
  const paths = [
    `/console/claims/${anonymousProbeId}`,
    "/console/claim-decisions",
    "/console/owner-transfers",
    "/console/owner-transfers/page",
    `/console/owner-transfers/requests/${anonymousProbeId}`,
    `/console/owner-transfers/${anonymousProbeId}`,
    `/console/photo-reports/page?account=${anonymousProbeId}`,
    `/console/listing-reports/${anonymousProbeId}/receipt?account=${anonymousProbeId}`,
  ];
  return Promise.all(privateApiBases.flatMap(base => paths.map(async path => {
    const url = base + path;
    return { url, error: await verifyGuestRefusal(url, request, true) };
  })));
}

async function verifyOwnerEditorRoutes(placeId, request) {
  return Promise.all(privateApiBases.flatMap(base => ownerEditorSections.map(async section => ({
    url: `${base}/places/[fiche-publique]/${section}`,
    error: await verifyGuestRefusal(`${base}/places/${placeId}/${section}`, request),
  }))));
}

function requireMediaIds(placeId, photoId) {
  if (![placeId, photoId].every(id => typeof id === "string" && id.length === 36 && idShape.test(id)))
    throw new TypeError("Deux UUID complets sont requis pour la fiche et la photo publiques.");
}

const pngHeader = Buffer.from("89504e470d0a1a0a", "hex");
const pngEnd = Buffer.from("0000000049454e44ae426082", "hex");
function imageMatches(type, bytes) {
  if (type === "image/png") return bytes.length >= 45 && bytes.subarray(0, 8).equals(pngHeader) &&
    bytes.subarray(12, 16).toString("ascii") === "IHDR" && bytes.subarray(-12).equals(pngEnd);
  return bytes.length >= 5 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 &&
    bytes.at(-2) === 255 && bytes.at(-1) === 217;
}

// Opt-in read of one already public fixture. Keep bytes and fingerprints out
// of diagnostics. An empty gallery, unrelated photo or HTML is not proof.
export async function verifyPublicMedia(placeId, photoId, request = fetch) {
  requireMediaIds(placeId, photoId);
  const place = placeId.toLowerCase(), photo = photoId.toLowerCase();
  const media = await Promise.all(publicOrigins.map(async origin => {
    const base = origin + "/api/v1/browser";
    const url = base + "/photos/[référence-publique]";
    const gallery = await readJson(base + `/places/${place}/photos`, 200, request, 32 * 1024);
    if (gallery.error) return { url, error: `Galerie — ${gallery.error}` };
    const rows = gallery.body?.photos;
    if (!Array.isArray(rows) || rows.length > 24 ||
        !rows.some(row => typeof row?.id === "string" && row.id.toLowerCase() === photo))
      return { url, error: "La photo de référence n’est pas sur la première page de la galerie publique" };

    try {
      const response = await guestGet(base + `/photos/${photo}`, request, "image/png, image/jpeg");
      const type = responseType(response);
      if (response.status !== 200 || !["image/png", "image/jpeg"].includes(type)) {
        await discard(response.body);
        return { url, error: `Photo — HTTP ${response.status}, ${type || "type absent"} (attendu HTTP 200 PNG ou JPEG)` };
      }
      const bytes = await readBounded(response, 3 * 1024 * 1024);
      if (bytes === null) return { url, error: "La photo dépasse 3 Mio" };
      if (!imageMatches(type, bytes)) return { url, error: "Le contenu de la photo ne correspond pas au format annoncé" };
      return { url, error: null, identity: type + ":" + createHash("sha256").update(bytes).digest("hex") };
    } catch {
      return { url, error: "La requête ou la lecture de la photo a échoué" };
    }
  }));
  const different = media.every(result => result.identity) && media[0].identity !== media[1].identity;
  return media.map(({ url, error }) => ({ url, error: different ? "Les deux domaines servent des photos différentes" : error }));
}

// This stricter opt-in check never treats the legacy catalogue as evidence
// that pagination is deployed. Montréal currently has more than 12 listings.
export async function verifyDirectoryPages(request = fetch) {
  const targets = origins.flatMap(origin => [
    origin + "/api/v1/browser/directory/results",
    origin + "/api/v1/directory/results",
  ]).concat("https://api.qmaps.ca/v1/directory/results");
  return Promise.all(targets.map(async path => {
    const filters = new URLSearchParams({ city: "Montréal", sort: "recommended", limit: String(smokePageSize) });
    const url = path + "?" + filters;
    const first = await readJson(url, 200, request);
    if (first.error) return { url, error: `Première page — ${first.error}` };
    if (!pageMatches(first.body)) return { url, error: "Première page invalide ou hors de Montréal" };
    if (first.body.items.length !== smokePageSize || !opaqueCursor(first.body.next))
      return { url, error: "Le catalogue ne permet pas de confirmer une deuxième page" };

    filters.set("after", first.body.next);
    const second = await readJson(path + "?" + filters, 200, request);
    if (second.error) return { url, error: `Deuxième page — ${second.error}` };
    if (!pageMatches(second.body) || second.body.next === first.body.next)
      return { url, error: "Deuxième page invalide, hors de Montréal ou curseur sans progression" };
    const ids = [...first.body.items, ...second.body.items].map(row => row.id.toLowerCase());
    return { url, error: new Set(ids).size !== ids.length ? "Identifiants répétés dans les deux pages" : null };
  }));
}

const fullGitSha = /^[0-9a-f]{40}$/;
const javascriptTypes = ["text/javascript", "application/javascript", "application/x-javascript"];
const webEntry = /^\/assets\/index-[\w-]+\.js$/;
const webModules = new Map([
  ["/compte", "OwnedWorkspace"],
  ["/historique", "RecentDirectory"],
  ["/merchant", "MerchantDashboard"],
  ["/merchant/guest-manager", "MerchantGuestManager"],
  ["/admin/businesses", "AdminBusinesses"],
]);
const localImport = /\bimport\s*\(\s*["']\.\/([\w-]+\.js)["']\s*\)/g;

function entryIn(html) {
  const sources = [...html.matchAll(/<script\b[^>]*>/gi)]
    .filter(([tag]) => /\s+type\s*=\s*(["'])module\1/i.test(tag))
    .map(([tag]) => /\s+src\s*=\s*(["'])([^"'\s<>]+)\1/i.exec(tag)?.[2])
    .filter(Boolean);
  return sources.length === 1 && webEntry.test(sources[0]) ? sources[0] : null;
}

async function readWebText(url, request, types, limit) {
  try {
    const response = await guestGet(url, request, types.join(", "));
    const type = responseType(response);
    if (response.status !== 200 || !types.includes(type)) {
      await discard(response.body);
      return { error: `HTTP ${response.status}, ${type || "type absent"} (attendu HTTP 200 ${types[0]})` };
    }
    const bytes = await readBounded(response, limit);
    if (bytes === null) return { error: "Le fichier Web dépasse la taille attendue" };
    const content = bytes.toString("utf8").trim();
    if (!content) return { error: "Le fichier Web est vide" };
    const javascript = types === javascriptTypes;
    if (javascript && content.startsWith("<"))
      return { error: "Le fichier annoncé comme JavaScript contient du balisage" };
    return { content, error: null, digest: javascript ? createHash("sha256").update(bytes).digest("hex") : null };
  } catch {
    return { error: "La requête ou la lecture du fichier Web a échoué" };
  }
}

async function verifyWebAssets(origin, request) {
  const pages = await Promise.all(["/", ...webModules.keys()].map(async path => {
    const url = origin + path;
    const { content, error } = await readWebText(url, request, ["text/html"], 1024 * 1024);
    const entry = error ? null : entryIn(content);
    return { url, entry, error: error ?? (entry ? null : "Entrée JavaScript locale absente du HTML") };
  }));
  const entry = pages[0].entry;
  for (const page of pages.slice(1)) {
    if (entry && !page.error && page.entry !== entry)
      page.error = "L’accueil et cette page référencent des entrées Web différentes";
  }
  const rows = pages.map(({ url, error }) => ({ url, error }));
  if (rows.some(row => row.error)) return rows;

  const url = origin + entry;
  const bundle = await readWebText(url, request, javascriptTypes, 4 * 1024 * 1024);
  if (bundle.error) return [...rows, { url, error: bundle.error }];
  const imports = [...new Set([...bundle.content.matchAll(localImport)].map(match => match[1]))];
  const modules = await Promise.all([...webModules].map(async ([page, module]) => {
    const matches = imports.filter(filename => filename.startsWith(module + "-"));
    if (matches.length !== 1) return { url: origin + page, error: "Le module JavaScript de cette page n’est pas identifiable" };
    const asset = "/assets/" + matches[0];
    const url = origin + asset;
    const { error, digest } = await readWebText(url, request, javascriptTypes, 4 * 1024 * 1024);
    return { url, error, key: page, identity: error ? null : `${asset}:${digest}` };
  }));
  return [...rows, { url, error: null, key: "/", identity: `${entry}:${bundle.digest}` }, ...modules];
}

// Read public code, without executing it or assuming an authenticated route.
export async function verifyWebRelease(expectedSha, request = fetch) {
  return verifyWebAndRoutes(expectedSha, request, async () => []);
}

// A slow API response may outlive the last asset fetch. Only sample the final
// Web revision after both have finished, without adding extra manifest reads.
async function verifyWebAndRoutes(expectedSha, request, checkRoutes) {
  if (typeof expectedSha !== "string" || !fullGitSha.test(expectedSha))
    throw new TypeError("Un SHA Git Web complet de 40 caractères hexadécimaux minuscules est requis.");
  const releases = phase => Promise.all(publicOrigins.map(async origin => {
    const url = origin + "/qmaps-release.json";
    const { body, error } = await readJson(url, 200, request, 1024);
    const received = typeof body?.sha === "string" && fullGitSha.test(body.sha) ? body.sha : null;
    return { url, phase, error: error ??
      (received === expectedSha ? null : received
        ? `SHA Web reçu ${received} (attendu ${expectedSha})`
        : "Le JSON ne prouve pas la révision Web QMAPS") };
  }));
  const before = await releases("avant les fichiers Web");
  // Even on a Web mismatch, keep diagnosing the independently deployed API.
  if (before.some(row => row.error)) return [...before, ...await checkRoutes()];
  const [sites, routes] = await Promise.all([
    Promise.all(publicOrigins.map(origin => verifyWebAssets(origin, request))),
    checkRoutes(),
  ]);
  const [primary, mirror] = sites.map(rows => rows.filter(row => row.identity));
  const primaryIdentities = new Map(primary.map(asset => [asset.key, asset.identity]));
  for (const asset of mirror) {
    if (primaryIdentities.has(asset.key) && asset.identity !== primaryIdentities.get(asset.key))
      asset.error = "Les fichiers JavaScript servis par les deux domaines sont différents";
  }
  const assets = sites.flat().map(({ url, error }) => ({ url, error }));
  return [...before, ...assets, ...routes, ...await releases("après les fichiers Web")];
}

export async function verifyApiRelease(expectedSha, request = fetch) {
  if (typeof expectedSha !== "string" || !fullGitSha.test(expectedSha))
    throw new TypeError("Un SHA Git API complet de 40 caractères hexadécimaux minuscules est requis.");
  const targets = origins.map(origin => origin + "/api/v1/release")
    .concat("https://api.qmaps.ca/v1/release");
  return Promise.all(targets.map(async url => {
    const { body, error, cacheControl } = await readJson(url, 200, request);
    if (error) return { url, error };
    if (body?.service !== "QMAPS" || body.component !== "api" ||
        typeof body.sha !== "string" || !fullGitSha.test(body.sha))
      return { url, error: "Le JSON ne prouve pas la révision de l’image API QMAPS" };
    if (!cacheControl?.split(",").some(value => value.trim().toLowerCase() === "no-store"))
      return { url, error: "Le manifeste API n’interdit pas sa mise en cache" };
    return { url, error: body.sha === expectedSha ? null : `SHA API reçu ${body.sha} (attendu ${expectedSha})` };
  }));
}

export async function runCli(args, request = fetch) {
  let pages = false;
  let ownershipConsole = false;
  let sha, webSha;
  let claimPlace, claimReceiptPlace, claimWithdrawalPlace, subscriptionPlace, ownerEditorPlace, ownerReviewsPlace;
  let mediaPlace, mediaPhoto;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--directory-pages" && !pages) pages = true;
    else if (args[i] === "--api-sha" && sha === undefined) sha = args[++i] ?? "";
    else if (args[i] === "--web-sha" && webSha === undefined) webSha = args[++i] ?? "";
    else if (args[i] === "--claim-routes" && claimPlace === undefined) claimPlace = args[++i] ?? "";
    else if (args[i] === "--claim-receipt-route" && claimReceiptPlace === undefined) claimReceiptPlace = args[++i] ?? "";
    else if (args[i] === "--claim-withdrawal-route" && claimWithdrawalPlace === undefined) claimWithdrawalPlace = args[++i] ?? "";
    else if (args[i] === "--subscription-route" && subscriptionPlace === undefined) subscriptionPlace = args[++i] ?? "";
    else if (args[i] === "--owner-editor-routes" && ownerEditorPlace === undefined) ownerEditorPlace = args[++i] ?? "";
    else if (args[i] === "--owner-reviews" && ownerReviewsPlace === undefined) ownerReviewsPlace = args[++i] ?? "";
    else if (args[i] === "--ownership-console" && !ownershipConsole) ownershipConsole = true;
    else if (args[i] === "--media-place" && mediaPlace === undefined) mediaPlace = args[++i] ?? "";
    else if (args[i] === "--media-photo" && mediaPhoto === undefined) mediaPhoto = args[++i] ?? "";
    else throw new TypeError("Usage: node scripts/verify-live-routing.mjs [--directory-pages] [--api-sha SHA] [--web-sha SHA] [--claim-routes UUID] [--claim-receipt-route UUID] [--claim-withdrawal-route UUID] [--subscription-route UUID] [--owner-editor-routes UUID] [--owner-reviews UUID] [--ownership-console] [--media-place UUID --media-photo UUID]");
  }
  // Reject malformed operator input before sending any requests.
  if (sha !== undefined && !fullGitSha.test(sha))
    throw new TypeError("Un SHA Git API complet de 40 caractères hexadécimaux minuscules est requis.");
  if (webSha !== undefined && !fullGitSha.test(webSha))
    throw new TypeError("Un SHA Git Web complet de 40 caractères hexadécimaux minuscules est requis.");
  if (claimPlace !== undefined) requireListingId(claimPlace);
  if (claimReceiptPlace !== undefined) {
    if (sha === undefined) throw new TypeError("La vérification de la route de reçu exige --api-sha.");
    requireListingId(claimReceiptPlace);
  }
  if (claimWithdrawalPlace !== undefined) {
    if (sha === undefined) throw new TypeError("La vérification du reçu de retrait exige --api-sha.");
    requireListingId(claimWithdrawalPlace);
  }
  if (subscriptionPlace !== undefined) {
    if (sha === undefined) throw new TypeError("La vérification de la route d’abonnement exige --api-sha.");
    requireListingId(subscriptionPlace);
  }
  if (ownerEditorPlace !== undefined) {
    if (sha === undefined) throw new TypeError("La vérification des routes de gestion exige --api-sha.");
    requireListingId(ownerEditorPlace);
  }
  if (ownerReviewsPlace !== undefined) {
    if (sha === undefined) throw new TypeError("La vérification des avis propriétaires exige --api-sha.");
    requireListingId(ownerReviewsPlace);
  }
  if (ownershipConsole && sha === undefined) throw new TypeError("La vérification de la console de gestion exige --api-sha.");
  const media = mediaPlace !== undefined || mediaPhoto !== undefined;
  if (media) {
    if (sha === undefined) throw new TypeError("La vérification des médias exige --api-sha.");
    requireMediaIds(mediaPlace, mediaPhoto);
  }
  // A Web publication is useful evidence even when the independent API has a
  // different release. With no API option, probe the Web only.
  if (webSha !== undefined && !pages && sha === undefined && claimPlace === undefined &&
      subscriptionPlace === undefined && ownerEditorPlace === undefined && ownerReviewsPlace === undefined && !media) return verifyWebRelease(webSha, request);
  const readRelease = async phase => (await verifyApiRelease(sha, request))
    .map(result => ({ ...result, phase }));
  // A manifest fetched alongside the route probes can still show the previous
  // replica even if the release changed during the observations.
  const before = sha === undefined ? [] : await readRelease("avant les contrôles");
  const checkRoutes = async () => (await Promise.all([
    verifyLiveRouting(request),
    // The independent native API can serve its image manifest before PostgreSQL
    // is ready. Its readiness must be inside the same exact-SHA observation.
    sha === undefined ? [] : verify(directApiHealth, healthCheck, request)
      .then(error => [{ url: directApiHealth, error }]),
    pages ? verifyDirectoryPages(request) : [],
    claimPlace === undefined ? [] : verifyClaimRouting(claimPlace, request),
    claimReceiptPlace === undefined ? [] : verifyPrivateListingRoute(claimReceiptPlace, "claim/receipt", request),
    claimWithdrawalPlace === undefined ? [] : verifyPrivateListingRoute(claimWithdrawalPlace, `claim/withdrawals/${anonymousProbeId}`, request),
    subscriptionPlace === undefined ? [] : verifyPrivateListingRoute(subscriptionPlace, "billing/subscription", request),
    ownerEditorPlace === undefined ? [] : verifyOwnerEditorRoutes(ownerEditorPlace, request),
    ownerReviewsPlace === undefined ? [] : verifyOwnerReviewsRouting(ownerReviewsPlace, request),
    ownershipConsole ? verifyOwnershipConsole(request) : [],
    media ? verifyPublicMedia(mediaPlace, mediaPhoto, request) : [],
  ])).flat();
  const routes = webSha === undefined ? await checkRoutes() : await verifyWebAndRoutes(webSha, request, checkRoutes);
  const after = sha === undefined ? [] : await readRelease("après les contrôles");
  return [...before, ...routes, ...after];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const results = await runCli(process.argv.slice(2));
    for (const { url, error, phase } of results) {
      const label = phase ? `${url} (${phase})` : url;
      console.log(error ? `ÉCHEC ${label} — ${error}` : `OK ${label}`);
    }
    if (results.some(result => result.error)) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
