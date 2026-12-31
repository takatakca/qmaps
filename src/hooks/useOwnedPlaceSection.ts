import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ownedApi, QmapsRequestError, withOwnedRequestDeadline } from "@/lib/ownedApi";

export const sessionRejectedError = (error: unknown): error is QmapsRequestError =>
  error instanceof QmapsRequestError && (error.status === 401 ||
    (error.status === 409 && error.message === "Session modifiée"));

// The two editors keep their drafts mounted while a session is being verified.
// A refusal from either GET or PUT must stop passive reads until the editor
// has checked /me and refreshed this exact account and listing.
export function useOwnedPlaceSection<T>(
  section: "attributes" | "amenities", place: string, viewer: string,
  verify: (reply: unknown, place: string) => T | null, onSave?: (data: T) => void,
) {
  const cache = useQueryClient();
  const endpoint = `places/${encodeURIComponent(place)}/${section}?${new URLSearchParams({ account: viewer })}`;
  const queryKey = [`qmaps-owned-place-${section}`, viewer, place] as const;
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), [endpoint]);
  const [refusal, setRefusal] = useState<{ endpoint: string; error: QmapsRequestError } | null>(null);
  const blocked = refusal?.endpoint === endpoint ? refusal : null;
  const result = useQuery({
    queryKey,
    enabled: !blocked,
    // Re-enabling after the explicit verified read must not fetch twice.
    staleTime: Infinity,
    refetchOnMount: "always",
    refetchOnReconnect: "always",
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      try {
        const data = await withOwnedRequestDeadline(signal, bounded => ownedApi<unknown>(endpoint, "GET", undefined, bounded));
        const loaded = verify(data, place);
        if (!loaded) throw new Error("Lecture de la fiche non confirmée.");
        return loaded;
      } catch (error) {
        if (!signal.aborted && sessionRejectedError(error) && cache.getQueryData(queryKey)) {
          setRefusal({ endpoint, error });
        }
        throw error;
      }
    },
    networkMode: "always",
    retry: false,
    gcTime: 0,
  });

  async function reload(sessionVerified = false) {
    if (blocked && !sessionVerified) return null;
    const fresh = await result.refetch();
    if (sessionVerified && blocked) {
      if (fresh.isError) {
        if (fresh.error instanceof QmapsRequestError && [403, 404].includes(fresh.error.status)) {
          setRefusal({ endpoint, error: fresh.error });
        }
        throw fresh.error;
      }
      setRefusal(current => current === blocked ? null : current);
    }
    return fresh.isSuccess ? fresh.data : null;
  }

  async function save(body: unknown) {
    const request = new AbortController();
    pending.current = request;
    try {
      const reply = await withOwnedRequestDeadline(request.signal, signal => ownedApi<unknown>(endpoint, "PUT", body, signal));
      return verify(reply, place);
    } catch (error) {
      if (request.signal.aborted) throw error;
      if (error instanceof QmapsRequestError && error.status < 500 && error.status !== 408) {
        if (error.status === 403 || error.status === 404 || sessionRejectedError(error)) {
          setRefusal({ endpoint, error });
          void cache.cancelQueries({ queryKey, exact: true });
        }
        throw error;
      }
      return null;
    } finally {
      pending.current = null;
    }
  }

  async function confirm(updated: T) {
    await cache.cancelQueries({ queryKey, exact: true });
    cache.setQueryData(queryKey, updated);
    onSave?.(updated);
  }

  const error = blocked?.error ?? result.error;
  return {
    result, save, confirm, reload,
    sessionRejected: sessionRejectedError(error),
    unavailable: blocked !== null && [403, 404].includes(blocked.error.status),
    denied: error instanceof QmapsRequestError && [401, 403, 404, 409].includes(error.status),
  };
}
