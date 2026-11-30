type BillingSessionReply = { url?: string; error?: string; message?: string };

const objectPayload = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;

/** The gateway may reject an expired session before a billing function can return its JSON error. */
export async function readBillingSessionReply(data: unknown, error: unknown): Promise<BillingSessionReply> {
  const response = (error as { context?: Response } | null)?.context;
  if (response?.status === 401) return { error: "unauthorized" };

  let payload = objectPayload(data);
  if (error && !payload && typeof response?.json === "function") {
    try {
      payload = objectPayload(await response.json());
    } catch {
      // A gateway or transport failure may not have a JSON response.
    }
  }
  const code = typeof payload?.error === "string" ? payload.error : undefined;
  return {
    error: code,
    message: typeof payload?.message === "string" ? payload.message : undefined,
    url: !error && !code && typeof payload?.url === "string" ? payload.url : undefined,
  };
}
