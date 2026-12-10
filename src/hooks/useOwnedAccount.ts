import { useQuery } from "@tanstack/react-query";
import { ownedApi, type QmapsUser } from "@/lib/ownedApi";

/**
 * Shared read-only view of the independent QMAPS browser session.
 * It never falls back to the Classic/Supabase identity.
 */
export function useOwnedAccount() {
  const account = useQuery({
    queryKey: ["qmaps-independent-account"],
    queryFn: ({ signal }) => ownedApi<QmapsUser>("me", "GET", undefined, signal),
    retry: false,
    staleTime: 15_000,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  const refresh = async () => {
    const result = await account.refetch({ cancelRefetch: false });
    return result.data ?? null;
  };
  return {
    user: account.isFetching || account.isError ? null : account.data ?? null,
    loading: account.isPending || account.isFetching,
    error: account.isError,
    refresh,
  };
}
