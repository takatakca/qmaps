import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { QmapsRequestError } from "@/lib/ownedApi";
import { throwIfUpdateNotAttempted, useOptionalOwnedSection } from "@/components/account/useOptionalOwnedSection";

export const sessionRejectedError = (error: unknown): error is QmapsRequestError =>
  error instanceof QmapsRequestError && (error.status === 401 ||
    (error.status === 409 && error.message === "Session modifiée"));

// The two editors keep their drafts mounted while a session is being verified.
// A refusal from either GET or PUT must stop passive reads until the editor
// has checked /me and refreshed this exact account and listing.
export function useOwnedPlaceSection<T>(
  section: "attributes" | "amenities", place: string, viewer: string,
  verify: (reply: unknown, place: string) => T | null, onSave?: (data: T) => void,
  onManagementMissing?: () => Promise<boolean>,
) {
  const cache = useQueryClient();
  const endpoint = `places/${encodeURIComponent(place)}/${section}?${new URLSearchParams({ account: viewer })}`;
  const queryKey = [`qmaps-owned-place-${section}`, viewer, place] as const;
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), [endpoint]);
  const [refusal, setRefusal] = useState<{ endpoint: string; error: QmapsRequestError } | null>(null);
  const blocked = refusal?.endpoint === endpoint ? refusal : null;
  const { missing, read, write, canRetry } = useOptionalOwnedSection({
    endpoint, queryKey, verify: value => verify(value, place), invalid: "Lecture de la fiche non confirmée.",
    checkManagement: onManagementMissing,
  });
  const result = useQuery({
    queryKey,
    enabled: !blocked && !missing,
    // Re-enabling after the explicit verified read must not fetch twice.
    staleTime: Infinity,
    refetchOnMount: "always",
    refetchOnReconnect: "always",
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      try {
        if (missing && !await canRetry(signal)) throw new Error("Gestion non confirmée.");
        return await read(signal);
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
      if (fresh.isError && !(onManagementMissing && fresh.error instanceof QmapsRequestError && fresh.error.status === 404)) {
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
      const reply = await write(request.signal, body);
      return verify(reply, place);
    } catch (error) {
      if (request.signal.aborted) throw error;
      throwIfUpdateNotAttempted(error, section);
      if (error instanceof QmapsRequestError && error.status < 500 && error.status !== 408) {
        if (error.status === 403 || (error.status === 404 && !onManagementMissing) || sessionRejectedError(error)) {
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
    missing: !!onManagementMissing && !!result.data && (missing ||
      (result.error instanceof QmapsRequestError && result.error.status === 404)),
    sessionRejected: sessionRejectedError(error),
    unavailable: blocked !== null && [403, 404].includes(blocked.error.status),
    denied: error instanceof QmapsRequestError && [401, 403, 409].includes(error.status),
  };
}
