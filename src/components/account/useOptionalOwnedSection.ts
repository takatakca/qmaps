import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useState } from "react";
import { ownedApiWithDeadline, QmapsRequestError } from "@/lib/ownedApi";

export function useOptionalOwnedSection<T>({ endpoint, queryKey, checkManagement, verify, invalid }: {
  endpoint: string;
  queryKey: QueryKey;
  checkManagement?: () => Promise<boolean>;
  verify: (value: unknown) => T | null;
  invalid: string;
}) {
  const cache = useQueryClient();
  const [missingFor, setMissingFor] = useState<string | null>(null);
  const missing = missingFor === endpoint;

  async function request(signal: AbortSignal, method: "GET" | "PUT", body?: unknown) {
    try {
      return await ownedApiWithDeadline<unknown>(endpoint, signal, method, body);
    } catch (error) {
      if (signal.aborted || !(error instanceof QmapsRequestError) || error.status !== 404) throw error;
      // An older API may never have offered this section. Only a verified
      // section disappearing warrants a fresh ownership check.
      if (method === "GET" && !cache.getQueryData(queryKey)) throw error;
      // A GET started before the transfer cannot re-enable editing.
      if (method === "PUT") await cache.cancelQueries({ queryKey, exact: true });
      if (!signal.aborted) {
        setMissingFor(endpoint);
        // Explicit retries already checked the catalogue before reading.
        // Keep the section locked if that catalogue is temporarily unavailable.
        if (!missing) await canRetry(signal);
      }
      throw error;
    }
  }

  async function read(signal: AbortSignal) {
    const data = verify(await request(signal, "GET"));
    if (!data) throw new Error(invalid);
    if (!signal.aborted) setMissingFor(current => current === endpoint ? null : current);
    return data;
  }

  async function canRetry(signal: AbortSignal) {
    const managed = !checkManagement || await checkManagement().catch(() => false);
    return managed && !signal.aborted;
  }

  return { missing, read, canRetry, write: (signal: AbortSignal, body: unknown) => request(signal, "PUT", body) };
}
