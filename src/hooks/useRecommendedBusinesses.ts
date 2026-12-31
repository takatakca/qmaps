import { useQuery } from "@tanstack/react-query";
import { useDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { isRedactedDismissal } from "@/lib/directoryPreferences";
import { topPlaces } from "@/lib/ownedDirectory";
import { ownedApi, withOwnedRequestDeadline, type QmapsPlace } from "@/lib/ownedApi";
import { normalizeCity, rankRecommendations } from "@/lib/recommendations";

type Preference = { id: string; city: string | null; dismissed: boolean; category_ids: string[] };

export const directoryCandidateKey = ["qmaps-recommendation-candidates"] as const;
export const directoryPreferenceKey = ["qmaps-directory-preferences"] as const;

export async function readDirectoryPreferences(accountId: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ account: accountId });
  const data = await withOwnedRequestDeadline(signal, bounded => ownedApi<Preference[]>(
    "me/directory-preferences?" + params, "GET", undefined, bounded,
  ));
  const invalid = "Réponse des préférences invalide.";
  if (!Array.isArray(data)) throw new Error(invalid);
  const seen = new Set<string>();
  for (const row of data) {
    if (typeof row?.id !== "string" || seen.has(row.id.toLowerCase()) || typeof row.dismissed !== "boolean"
        || !(row.city === null || typeof row.city === "string")
        || !Array.isArray(row.category_ids) || row.category_ids.some(id => typeof id !== "string")
        || (row.dismissed && !isRedactedDismissal(row))) throw new Error(invalid);
    seen.add(row.id.toLowerCase());
  }
  return data;
}

function mostFrequent(values: string[], limit: number) {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([value]) => value);
}

export function useRecommendedBusinesses({ city, category, limit = 8 }: {
  city?: string | null;
  category?: string;
  limit?: number;
} = {}) {
  // A different tab can change the cookie while this tab's account is fresh.
  const account = useDirectoryAccount({ revalidateOnFocus: true });
  // Paused offline checks retain cached successes, including the previous account.
  const accountConfirmed = account.isSuccess && account.fetchStatus === "idle";
  const candidates = useQuery({
    queryKey: [...directoryCandidateKey, account.data, city || "", category || ""],
    queryFn: ({ signal }) => {
      const filters = new URLSearchParams({ account: account.data ?? "" });
      if (city) filters.set("city", city);
      if (category) filters.set("category", category);
      return topPlaces(filters, 80, signal);
    },
    enabled: accountConfirmed,
    refetchOnWindowFocus: false, // Wait for the identity check before reusing this query key.
    retry: false,
  });
  const preferences = useQuery({
    queryKey: [...directoryPreferenceKey, account.data],
    queryFn: ({ signal }) => readDirectoryPreferences(account.data ?? "", signal),
    enabled: accountConfirmed && !!account.data,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const bookmarks = useQuery({
    queryKey: ["qmaps-public-bookmarks", account.data],
    queryFn: () => ownedApi<QmapsPlace[]>("me/bookmarks?account=" + account.data),
    enabled: accountConfirmed && !!account.data,
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: 15000,
  });

  const requiresPreferences = !!account.data;
  // A cached listing can leave the directory while this account stays signed in.
  const checkingCandidates = candidates.isPending || candidates.fetchStatus !== "idle";
  const checkingPreferences = requiresPreferences && (preferences.isPending || preferences.fetchStatus !== "idle");
  const failed = account.isError || candidates.isError || (requiresPreferences && preferences.isError);
  // A stale account's pending reads cannot hide a failed identity check.
  const loading = account.isPending || account.fetchStatus !== "idle" || (accountConfirmed &&
    (checkingCandidates || checkingPreferences));
  const ready = accountConfirmed && candidates.isSuccess && !checkingCandidates && !checkingPreferences
    && (!requiresPreferences || preferences.isSuccess);

  // A cached list may not include a dismissal made in a different tab.
  // Wait for the current private read, and never treat failure as no dismissals.
  // Ordinary directory search and the other public listings are independent.
  const history = ready ? preferences.data ?? [] : [];
  const viewed = history.filter(item => !item.dismissed);
  const dismissed = new Set(history.filter(item => item.dismissed).map(item => item.id));
  const businesses = (ready ? candidates.data ?? [] : []).filter(item => !dismissed.has(item.id)).map(item => ({
    ...item, category_ids: item.business_categories.map(link => link.categories.id),
  }));
  const bookmarkedBusinessIds = (bookmarks.data ?? []).map(item => item.id);
  const saved = businesses.filter(item => bookmarkedBusinessIds.includes(item.id));
  const topCategoryIds = mostFrequent([
    ...viewed.flatMap(item => item.category_ids), ...saved.flatMap(item => item.category_ids),
  ], 5);
  const context = {
    topCategoryIds,
    topCities: mostFrequent([...viewed, ...saved].map(item => normalizeCity(item.city)).filter(Boolean), 3),
    recentBusinessIds: viewed.map(item => item.id),
    bookmarkedBusinessIds,
  };
  return {
    recommended: rankRecommendations(businesses, context, limit),
    becauseYouLiked: rankRecommendations(
      businesses.filter(item => item.category_ids.some(id => topCategoryIds.includes(id))), context, limit),
    trending: businesses.filter(item => item.reviews_count >= 5)
      .sort((a, b) => b.reviews_count - a.reviews_count).slice(0, limit),
    loading,
    retryUnavailable: failed ? async () => {
      const prior = account.data;
      const verified = await account.refetch({ cancelRefetch: false });
      // A changed session starts new account-scoped queries. Never retry the old key with its cookies.
      if (!verified.isSuccess || verified.data !== prior) return;
      await Promise.all([
        candidates.isError && candidates.refetch({ cancelRefetch: false }),
        requiresPreferences && preferences.isError && preferences.refetch({ cancelRefetch: false }),
      ]);
    } : undefined,
  };
}
