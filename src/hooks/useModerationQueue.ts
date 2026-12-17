import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ownedAdminQueryKey } from "@/lib/ownedAdminQueries";
import { QmapsRequestError } from "@/lib/ownedApi";

export function isModerationAccessRefusal(error: unknown): error is QmapsRequestError {
  return error instanceof QmapsRequestError &&
    ([401, 403].includes(error.status) || (error.status === 409 && error.message === "Session modifiée"));
}

export function useModerationQueue<T>({ userId, name, cursor, read, onVerifySession, onRefused, onRecovered,
  readFailureMessage = "Impossible de vérifier la file de modération.",
}: {
  userId: string;
  name: "photo-reports" | "listing-reports" | "closures" | "claims" | "owner-transfers";
  cursor?: string | null;
  read: (signal: AbortSignal) => Promise<T>;
  onVerifySession?: (signal: AbortSignal) => Promise<boolean>;
  onRefused: () => void;
  onRecovered?: () => void;
  readFailureMessage?: string;
}) {
  const cache = useQueryClient();
  const queueKey = [...ownedAdminQueryKey(userId), name] as const;
  const key = cursor === undefined ? queueKey : [...queueKey, cursor] as const;
  const refusedAccess = useRef<QmapsRequestError | null>(null);
  const recovery = useRef<AbortController | null>(null);
  const [refusal, setRefusal] = useState<QmapsRequestError | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [recoveryError, setRecoveryError] = useState("");
  useEffect(() => () => recovery.current?.abort(), []);

  function refuse(error: QmapsRequestError) {
    refusedAccess.current = error;
    setRefusal(error);
    onRefused();
  }

  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      if (refusedAccess.current) throw refusedAccess.current;
      try {
        return await read(signal);
      } catch (error) {
        if (!signal.aborted && isModerationAccessRefusal(error)) refuse(error);
        throw error;
      }
    },
    refetchOnWindowFocus: () => !refusedAccess.current,
    refetchOnReconnect: () => !refusedAccess.current,
    networkMode: "always",
    retry: false,
    gcTime: 0,
  });

  async function verifyAccess() {
    if (!onVerifySession || !refusedAccess.current || recovery.current) return;
    const request = new AbortController();
    const { signal } = request;
    recovery.current = request;
    setVerifying(true);
    setRecoveryError("");
    let sameAdmin = false;
    try {
      sameAdmin = await onVerifySession(signal);
      if (!sameAdmin || signal.aborted) return;
      // A refresh or previously cached success cannot reopen this queue.
      // Only a new account-scoped read after identity verification can do so.
      const rows = await read(signal);
      if (signal.aborted) return;
      await cache.cancelQueries({ queryKey: key, exact: true });
      if (signal.aborted) return;
      cache.setQueryData(key, rows);
      refusedAccess.current = null;
      setRefusal(null);
      onRecovered?.();
    } catch (error) {
      if (signal.aborted) return;
      if (isModerationAccessRefusal(error)) refuse(error);
      else setRecoveryError(sameAdmin ? readFailureMessage : "Impossible de vérifier votre connexion.");
    } finally {
      recovery.current = null;
      if (!signal.aborted) setVerifying(false);
    }
  }

  return { query, refuse, refusal, verifying, recoveryError, verifyAccess };
}
