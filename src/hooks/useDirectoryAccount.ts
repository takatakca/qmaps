import { useQuery } from "@tanstack/react-query";
import { ownedApi, QmapsRequestError, withOwnedRequestDeadline, type QmapsUser } from "@/lib/ownedApi";

export const directoryAccountKey = ["qmaps-bookmark-account"] as const;

export async function currentDirectoryAccount(signal?: AbortSignal) {
  try { return (await ownedApi<QmapsUser>("me", "GET", undefined, signal)).id; }
  catch (error) {
    if (error instanceof QmapsRequestError && error.status === 401) return null;
    throw error;
  }
}

export const useDirectoryAccount = ({ revalidateOnFocus = false }: { revalidateOnFocus?: boolean } = {}) => useQuery({
  queryKey: directoryAccountKey,
  queryFn: ({ signal }) => withOwnedRequestDeadline(signal, currentDirectoryAccount),
  retry: false,
  staleTime: 15000,
  ...(revalidateOnFocus ? { refetchOnWindowFocus: "always" as const } : {}),
});
