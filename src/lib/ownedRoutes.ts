import { directorySource, ownedListingPermalink } from "./ownedListingIdentity.mjs";

const merchantTab = "commerces";
const favoritesTab = "favoris";
const reviewIntent = "avis";
const reviewHistoryTab = "mes-avis";
const photoIntent = "photo";
const waitlistIntent = "attente";
const claimIntent = "revendication";
const claimHistoryTab = "revendications";
const publisherBlocksTab = "editeurs-bloques";
const conversationsTab = "conversations";
const managementIntent = "gestion";
const reviewManagementIntent = "gestion-avis";

export const ownedAccountUrl = "/compte";
export const ownedSignupUrl = ownedAccountUrl + "?mode=inscription";
export const ownedMerchantUrl = ownedAccountUrl + "?onglet=" + merchantTab;
export const ownedFavoritesUrl = ownedAccountUrl + "?onglet=" + favoritesTab;
export const ownedRecentDirectoryUrl = "/historique";
export const ownedClaimHistoryUrl = ownedAccountUrl + "?onglet=" + claimHistoryTab;
export const ownedPublisherBlocksUrl = ownedAccountUrl + "?onglet=" + publisherBlocksTab;
export const ownedConversationsUrl = ownedAccountUrl + "?onglet=" + conversationsTab;
export const ownedConversationUrl = (id: string) => ownedConversationsUrl + "&" + new URLSearchParams({ fil: id });
export const merchantReviewsUrl = "/merchant/reviews";

export function isMerchantReviewsPath(pathname: string) {
  return pathname.replace(/\/+$/, "").toLowerCase() === merchantReviewsUrl;
}

export function isClassicReviewsBookmark(pathname: string, search: string) {
  return pathname.replace(/\/+$/, "").toLowerCase() === "/merchant" && new URLSearchParams(search).get("tab") === "reviews";
}

export const ownedReviewUrl = ownedAccountUrl + "?onglet=" + reviewIntent;
export const ownedReviewHistoryUrl = ownedAccountUrl + "?onglet=" + reviewHistoryTab;

export function wantsOwnedSignup(params: URLSearchParams) {
  return params.get("mode") === "inscription";
}

export function ownedListingReviewUrl(id: string) {
  return ownedReviewUrl + "&" + new URLSearchParams({ fiche: id });
}

export function ownedListingPhotoUrl(id: string) {
  return ownedAccountUrl + "?" + new URLSearchParams({ onglet: photoIntent, fiche: id });
}

export function wantsOwnedPhoto(params: URLSearchParams) {
  return params.getAll("onglet").length === 1 && params.get("onglet") === photoIntent &&
    params.getAll("fiche").length === 1 && !params.has("mode");
}

export function ownedListingWaitlistUrl(id: string) {
  return ownedAccountUrl + "?" + new URLSearchParams({ onglet: waitlistIntent, fiche: id });
}

export function wantsOwnedWaitlist(params: URLSearchParams) {
  return params.getAll("onglet").length === 1 && params.get("onglet") === waitlistIntent &&
    params.getAll("fiche").length === 1 && !params.has("mode");
}

export function ownedListingClaimUrl(id: string) {
  return ownedAccountUrl + "?" + new URLSearchParams({ fiche: id, mode: claimIntent });
}

export function ownedListingManageUrl(id: string) {
  return ownedAccountUrl + "?" + new URLSearchParams({
    onglet: merchantTab, fiche: id, mode: managementIntent,
  });
}

export function ownedListingReviewManagementUrl(id: string) {
  return ownedAccountUrl + "?" + new URLSearchParams({
    onglet: merchantTab, fiche: id, mode: reviewManagementIntent,
  });
}

export function wantsOwnedListingReviewManagement(params: URLSearchParams) {
  return params.getAll("mode").length === 1 && params.get("mode") === reviewManagementIntent &&
    params.getAll("onglet").length === 1 && wantsOwnedMerchantTab(params) &&
    params.getAll("fiche").length === 1;
}

export function wantsOwnedListingManagement(params: URLSearchParams) {
  return params.getAll("mode").length === 1 && params.get("mode") === managementIntent &&
    params.getAll("onglet").length === 1 && wantsOwnedMerchantTab(params);
}

export function wantsOwnedClaimHistory(params: URLSearchParams) {
  return params.getAll("onglet").length === 1 && params.get("onglet") === claimHistoryTab &&
    !params.has("fiche") && !params.has("mode");
}

export function wantsOwnedReviewHistory(params: URLSearchParams) {
  return params.getAll("onglet").length === 1 && params.get("onglet") === reviewHistoryTab &&
    !params.has("fiche") && !params.has("mode");
}

export function wantsOwnedPublisherBlocks(params: URLSearchParams) {
  return params.getAll("onglet").length === 1 && params.get("onglet") === publisherBlocksTab &&
    !params.has("fiche") && !params.has("mode");
}

export function wantsOwnedConversations(params: URLSearchParams) {
  return params.getAll("onglet").length === 1 && params.get("onglet") === conversationsTab &&
    !params.has("fiche") && !params.has("mode");
}

export function wantsOwnedClaim(params: URLSearchParams) {
  return params.getAll("mode").length === 1 && params.get("mode") === claimIntent;
}

export function ownedListingUrl(id: string) {
  return ownedListingPermalink(id);
}

function directoryHubPath(value: unknown) {
  if (typeof value !== "string") return null;
  const pathname = value.replace(/\/+$/, "");
  return /^\/(?:c\/[a-z0-9-]+|city\/[a-z0-9-]+(?:\/[a-z0-9-]+)?)$/.test(pathname) ? pathname : null;
}

export function ownedListingSearchState({ pathname, search }: { pathname: string; search: string }) {
  if (pathname === "/search") return { directorySearch: search };
  const hub = directoryHubPath(pathname);
  return hub ? { directoryPath: hub } : undefined;
}

// Carry only the history destination through a claim, never the account or the listing data.
export function ownedClaimReturnState(state: unknown) {
  return ownedListingReturnToSearch(state).pathname === ownedRecentDirectoryUrl
    ? { directoryPath: ownedRecentDirectoryUrl } : undefined;
}

export function ownedListingReturnToSearch(state: unknown, city?: string) {
  const origin = state && typeof state === "object" && "directoryPath" in state ? state.directoryPath : null;
  const hub = origin === ownedRecentDirectoryUrl ? ownedRecentDirectoryUrl : directoryHubPath(origin);
  if (hub) return { pathname: hub, search: "" };
  const search = state && typeof state === "object" && "directorySearch" in state ? state.directorySearch : undefined;
  // Search state can set the query but cannot change the fixed local /search route.
  const query = typeof search === "string" && (search === "" || search.startsWith("?")) ? search
    : city ? "?" + new URLSearchParams({ city }) : "";
  return { pathname: "/search", search: query };
}

export function wantsOwnedListing(params: URLSearchParams) {
  return params.get("annuaire") === directorySource;
}

export function wantsOwnedMerchantTab(params: URLSearchParams) {
  return params.get("onglet") === merchantTab;
}

export function wantsOwnedFavoritesTab(params: URLSearchParams) {
  return params.getAll("onglet").length === 1 && params.get("onglet") === favoritesTab;
}

export function wantsOwnedReview(params: URLSearchParams) {
  return params.get("onglet") === reviewIntent;
}
