/**
 * Selection is only a UI preference, never an authorization credential.
 * Every consuming screen MUST query rows scoped to auth.uid() first and then
 * choose among the returned, actually-owned businesses.
 */
export function chooseMerchantBusiness<T extends { id: string }>(
  ownedBusinesses: readonly T[],
  currentBusinessId: string | null | undefined,
): T | null {
  return ownedBusinesses.find((business) => business.id === currentBusinessId)
    ?? ownedBusinesses[0]
    ?? null;
}

/** Scoped by user ID to prevent another account inheriting the previous UI choice. */
export function merchantBusinessPreferenceKey(ownerUserId: string): string {
  return `qmaps:merchant:selected-business:${ownerUserId}`;
}

export function getSavedMerchantBusinessId(ownerUserId: string): string | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    return sessionStorage.getItem(merchantBusinessPreferenceKey(ownerUserId));
  } catch {
    return null; // Session storage may be disabled (private browsing).
  }
}

export function saveMerchantBusinessId(ownerUserId: string, businessId: string): void {
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem(merchantBusinessPreferenceKey(ownerUserId), businessId);
    }
  } catch {
    // Persistence is optional: never break merchant flows if storage is blocked.
  }
}

const MERCHANT_BUSINESS_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Omission keeps the saved selection. An invalid explicit target must never select another listing. */
export function requestedMerchantBusinessId(searchParams: URLSearchParams): string | null | undefined {
  const listing = searchParams.getAll("fiche");
  if (listing.length === 0) return undefined;
  if (listing.length !== 1 || listing[0].length !== 36 || !MERCHANT_BUSINESS_ID.test(listing[0])) return null;
  return listing[0].toLowerCase();
}

export function merchantBusinessPath(path: string, businessId: string): string {
  return `${path}?${new URLSearchParams({ fiche: businessId })}`;
}
