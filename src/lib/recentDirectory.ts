import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { hasConfirmedDismissal, type DirectoryPreferenceRow } from "@/lib/directoryPreferences";
import { exampleListingTitle } from "@/lib/exampleListing";
import { ownedApi, QmapsRequestError, type QmapsPlace } from "@/lib/ownedApi";

export type HistoryPlace = Pick<QmapsPlace, "id" | "name" | "city" | "address">;
export type HistoryTarget = { account: string; id: string };
type History = { account: string; places: HistoryPlace[]; confirmedDismissal?: string; detailsUnavailable?: boolean } | null;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const recentPlaceLimit = 10;

async function readPublicDetail(id: string, signal: AbortSignal): Promise<HistoryPlace | null> {
  // History IDs are private. Place details come from the existing public directory
  // and must never be populated with another account's private/session-specific reads.
  const response = await fetch("/api/v1/browser/directory/" + encodeURIComponent(id), {
    cache: "no-store", credentials: "omit", signal,
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Une fiche de l’historique n’a pas pu être chargée.");
  const place = await response.json();
  if (place?.id !== id || typeof place.name !== "string" || !place.name.trim() || typeof place.city !== "string")
    throw new Error("Réponse de l’annuaire invalide.");
  if (exampleListingTitle(place)) return null;
  return { id, name: place.name, city: place.city, address: typeof place.address === "string" ? place.address : undefined };
}

async function historySessionStillActive(account: string, signal: AbortSignal) {
  const current = await currentDirectoryAccount(signal);
  if (current && current !== account) throw new QmapsRequestError(409, "Session modifiée");
  return current === account;
}

async function readPreferences(account: string, signal: AbortSignal) {
  const params = new URLSearchParams({ account });
  let preferences: DirectoryPreferenceRow[];
  try {
    preferences = await ownedApi("me/directory-preferences?" + params, "GET", undefined, signal);
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (error instanceof QmapsRequestError && error.status === 401 && !await historySessionStillActive(account, signal)) return null;
    throw error;
  }
  if (signal.aborted) throw signal.reason;
  if (!Array.isArray(preferences)) throw new Error("Réponse de l’historique invalide.");
  return preferences;
}

function recentVisits(preferences: DirectoryPreferenceRow[]) {
  // A contradictory visit must not trigger a detail read for a dismissed listing.
  const dismissed = new Set<string>();
  for (const row of preferences) {
    if (row?.dismissed === true && typeof row.id === "string") dismissed.add(row.id.toLowerCase());
  }
  const visits = new Map<string, unknown>();
  for (const row of preferences) {
    if (row?.dismissed === false && typeof row.id === "string" && uuid.test(row.id) && !dismissed.has(row.id.toLowerCase()))
      visits.set(row.id, row.city);
    if (visits.size === recentPlaceLimit) break;
  }
  return [...visits];
}

// Both endpoints read the same stored city. Older preferences may omit it.
function matchesCity(place: HistoryPlace, city: unknown) {
  return typeof city !== "string" || !city.trim() || place.city === city;
}

export async function recentDirectory(signal: AbortSignal, target?: HistoryTarget | null): Promise<History> {
  const account = await currentDirectoryAccount(signal);
  if (signal.aborted) throw signal.reason;
  if (!account) return null;
  const initial = await readPreferences(account, signal);
  if (!initial) return null;
  // A failed public detail cannot decide the outcome of a private withdrawal.
  // Keep the final preference and account checks even when another card fails.
  const unavailable = new Set<string>();
  const readDetail = async (id: string) => {
    try {
      return await readPublicDetail(id, signal);
    } catch (error) {
      if (signal.aborted || target?.account !== account) throw error;
      unavailable.add(id);
      return null;
    }
  };
  // Keep null results so missing and demo listings are never requested twice.
  const loaded = new Map(await Promise.all(recentVisits(initial).map(async ([id]) =>
    [id, await readDetail(id)] as const)));
  if (signal.aborted) throw signal.reason;

  // Anonymous details cannot reflect a dismissal in another window or transfer
  // to a blocked publisher. Check visibility once more before showing any card.
  let preferences = loaded.size ? await readPreferences(account, signal) : initial;
  if (!preferences) return null;
  let visits = recentVisits(preferences);
  // Allow one more batch for newly visited places and changes of city.
  // The final preference read can still remove a listing, but never starts another batch.
  const needsRefresh = ([id, city]: [string, unknown]) => {
    const place = loaded.get(id);
    return place === undefined || (place !== null && !matchesCity(place, city));
  };
  const refresh = visits.filter(needsRefresh);
  if (refresh.length) {
    await Promise.all(refresh.map(async ([id]) => {
      loaded.set(id, await readDetail(id));
    }));
    if (signal.aborted) throw signal.reason;
    preferences = await readPreferences(account, signal);
    if (!preferences) return null;
    visits = recentVisits(preferences);
  }
  const places = visits.flatMap(([id, city]) => {
    const place = loaded.get(id);
    return place && matchesCity(place, city) ? [place] : [];
  });
  // An empty history belongs to the original account too.
  if (!await historySessionStillActive(account, signal)) return null;

  // Absence from the limited history is not a receipt. Only a unique, redacted
  // preference can confirm a dismissal, even after a lost write response.
  const confirmed = target?.account === account && hasConfirmedDismissal(preferences, target.id);
  if (visits.some(([id]) => unavailable.has(id)) || (!places.length && visits.some(needsRefresh))) {
    if (!confirmed) throw new Error("Historique indisponible ou modifié pendant la lecture.");
    return { account, places: [], confirmedDismissal: target.id, detailsUnavailable: true };
  }
  return confirmed ? { account, places, confirmedDismissal: target.id } : { account, places };
}
