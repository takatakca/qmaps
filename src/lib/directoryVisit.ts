import type { QueryClient } from "@tanstack/react-query";
import { directoryPreferenceKey } from "@/hooks/useRecommendedBusinesses";
import { ownedApi } from "@/lib/ownedApi";

/** Record one explicit consultation in its captured account without recovery or replay. */
export async function recordDirectoryVisit(cache: QueryClient, id: string, accountId: string, signal: AbortSignal) {
  if (signal.aborted) return;
  try {
    const receipt = await ownedApi<unknown>("me/directory-preferences/" + encodeURIComponent(id), "PUT", { action: "view", accountId }, signal);
    if (receipt === undefined && !signal.aborted) await cache.invalidateQueries({ queryKey: [...directoryPreferenceKey, accountId] });
  } catch { /* Consultation history must never interrupt reading a listing. */ }
}
