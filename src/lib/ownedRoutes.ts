import { directorySource, ownedListingPermalink } from "./ownedListingIdentity.mjs";

const merchantTab = "commerces";
const favoritesTab = "favoris";
const reviewIntent = "avis";
const photoIntent = "photo";
const waitlistIntent = "attente";
const claimIntent = "revendication";
const managementIntent = "gestion";

export const ownedAccountUrl = "/compte";
export const ownedSignupUrl = ownedAccountUrl + "?mode=inscription";
export const ownedMerchantUrl = ownedAccountUrl + "?onglet=" + merchantTab;
export const ownedFavoritesUrl = ownedAccountUrl + "?onglet=" + favoritesTab;
export const ownedReviewUrl = ownedAccountUrl + "?onglet=" + reviewIntent;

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

export function wantsOwnedListingManagement(params: URLSearchParams) {
  return params.getAll("mode").length === 1 && params.get("mode") === managementIntent &&
    params.getAll("onglet").length === 1 && wantsOwnedMerchantTab(params);
}

export function wantsOwnedClaim(params: URLSearchParams) {
  return params.getAll("mode").length === 1 && params.get("mode") === claimIntent;
}

export function ownedListingUrl(id: string) {
  return ownedListingPermalink(id);
}

export function ownedListingSearchState({ pathname, search }: { pathname: string; search: string }) {
  return pathname === "/search" ? { directorySearch: search } : undefined;
}

export function ownedListingReturnToSearch(state: unknown, city?: string) {
  const search = state && typeof state === "object" && "directorySearch" in state ? state.directorySearch : undefined;
  // A return hint is only a query string for the fixed local /search route.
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
