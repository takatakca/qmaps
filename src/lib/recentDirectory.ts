import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { exampleListingTitle } from "@/lib/exampleListing";
import { ownedApi, QmapsRequestError, type QmapsPlace } from "@/lib/ownedApi";

type HistoryPlace = Pick<QmapsPlace, "id" | "name" | "city" | "address">;
export type HistoryTarget = { account: string; id: string };
type History = { account: string; places: HistoryPlace[]; confirmedDismissal?: string } | null;
type Preference = { id?: unknown; dismissed?: unknown; city?: unknown; category_ids?: unknown };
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

export async function recentDirectory(signal: AbortSignal, target?: HistoryTarget | null): Promise<History> {
  const account = await currentDirectoryAccount(signal);
  if (signal.aborted) throw signal.reason;
  if (!account) return null;
  const params = new URLSearchParams({ account });
  let preferences: Preference[];
  try {
    preferences = await ownedApi("me/directory-preferences?" + params, "GET", undefined, signal);
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (error instanceof QmapsRequestError && error.status === 401 && !await historySessionStillActive(account, signal)) return null;
    throw error;
  }
  if (signal.aborted) throw signal.reason;
  if (!Array.isArray(preferences)) throw new Error("Réponse de l’historique invalide.");
  const ids = [...new Set(preferences.flatMap(row =>
    row?.dismissed === false && typeof row.id === "string" && uuid.test(row.id) ? [row.id] : [],
  ))].slice(0, recentPlaceLimit);
  const details = await Promise.all(ids.map(id => readPublicDetail(id, signal)));
  // The preferences read or public detail reads can finish after a session change.
  // An empty history belongs to the original account too.
  if (signal.aborted) throw signal.reason;
  const places = details.filter((item): item is HistoryPlace => item !== null);
  if (!await historySessionStillActive(account, signal)) return null;

  // Absence from the limited history is not a receipt. Only a unique, redacted
  // preference can confirm a dismissal, even after a lost write response.
  if (target?.account === account) {
    const matches = preferences.filter(row => row?.id === target.id);
    const [receipt] = matches;
    if (matches.length === 1 && receipt.dismissed === true && receipt.city === null &&
        Array.isArray(receipt.category_ids) && receipt.category_ids.length === 0) {
      return { account, places, confirmedDismissal: target.id };
    }
  }
  return { account, places };
}
