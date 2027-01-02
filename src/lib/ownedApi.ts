import { isRejectedBrowserSession, type BrowserReadCredentials } from "@/lib/browserSession";

export class QmapsRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    private readonly messageOnly = false,
  ) {
    super(message);
  }

  // Only the old one-field response may identify a conflict by its wording.
  // An unknown code or extra receipt fields leave the outcome uncertain.
  isConflict(code: string, ...legacyMessages: string[]) {
    return this.status === 409 && (this.code === code || (this.messageOnly && legacyMessages.includes(this.message)));
  }
}
export type QmapsUser = {
  id: string;
  handle: string;
  roles: string[];
  claim_history_available?: boolean;
  own_review_read_available?: boolean;
  own_review_history_available?: boolean;
  messaging_available?: boolean;
  business_mail_available?: boolean;
  project_requests_available?: boolean;
  own_waitlist_cancellation_available?: boolean;
  own_waitlist_current_available?: boolean;
  publisher_block_management_available?: boolean;
};
export type QmapsPlace = {
  id: string;
  name: string;
  city: string;
  address?: string;
  description?: string;
  phone?: string | null;
  website?: string | null;
  hours_json?: unknown;
  special_hours?: unknown;
  founding_year?: number | null;
  business_history?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  claimable?: boolean;
  waitlist_queue_available?: boolean;
  waitlist_settings_available?: boolean;
  owner_review_paging_available?: boolean | null;
  owner_post_withdrawal_available?: boolean;
  owner_post_edit_available?: boolean;
  owner_storefront_action_available?: boolean;
  owner_menu_draft_available?: boolean;
  owner_menu_draft_edit_available?: boolean;
  owner_menu_availability_available?: boolean;
  owner_operating_status_available?: boolean;
  operating_status?: unknown;
  storefront_action?: unknown;
  menu_available?: boolean;
};
export async function ownedApi<T>(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
  successStatus?: number,
): Promise<T> {
  const response = await fetch("/api/v1/browser/" + path, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    ...(signal ? { signal } : {}),
    headers:
      body instanceof Blob || body === undefined
        ? {}
        : { "Content-Type": "application/json" },
    body:
      body instanceof Blob
        ? body
        : body === undefined
          ? undefined
          : JSON.stringify(body),
  });
  return parseOwnedResponse<T>(response, successStatus);
}

export async function withOwnedRequestDeadline<T>(
  signal: AbortSignal | undefined,
  perform: (signal: AbortSignal) => Promise<T>,
  timeoutMs = 8_000,
): Promise<T> {
  if (signal?.aborted) throw signal.reason;
  // Expiry cancels the bounded work without canceling its caller's operation.
  const request = new AbortController();
  const cancel = () => request.abort(signal?.reason);
  signal?.addEventListener("abort", cancel, { once: true });
  const interrupted = new Promise<never>((_, reject) => {
    request.signal.addEventListener("abort", () => reject(request.signal.reason), { once: true });
  });
  const timeout = setTimeout(() => request.abort(new QmapsRequestError(408, "Délai de réponse dépassé.")), timeoutMs);
  try {
    return await Promise.race([perform(request.signal), interrupted]);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", cancel);
  }
}

export function ownedApiWithDeadline<T>(path: string, signal: AbortSignal, method = "GET", body?: unknown, successStatus?: number) {
  return withOwnedRequestDeadline(signal, bounded => ownedApi<T>(path, method, body, bounded, successStatus));
}

async function parseOwnedResponse<T>(response: Response, successStatus?: number): Promise<T> {
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new QmapsRequestError(
      response.status,
      detail?.error || "Le service QMAPS est indisponible.",
      typeof detail?.code === "string" && typeof detail.error === "string" && detail.error.trim() &&
        Object.keys(detail).length === 2 ? detail.code : undefined,
      typeof detail?.error === "string" && Object.keys(detail).length === 1,
    );
  }
  if (successStatus !== undefined && response.status !== successStatus)
    throw new QmapsRequestError(502, "Réponse QMAPS non confirmée.");
  return response.status === 204 ? (undefined as T) : await response.json();
}
function readPublicPlace(path: string, credentials: BrowserReadCredentials, signal: AbortSignal) {
  return fetch("/api/v1/browser/places/" + path, { method: "GET", credentials, cache: "no-store", signal });
}

export async function loadPublicPlace(id: string, signal: AbortSignal): Promise<{
  place: QmapsPlace & { attributes?: unknown };
  credentials: BrowserReadCredentials;
}> {
  const path = encodeURIComponent(id);
  return withOwnedRequestDeadline(signal, async bounded => {
    const first = await readPublicPlace(path, "same-origin", bounded);
    if (await isRejectedBrowserSession(first) && !bounded.aborted) {
      return { place: await parseOwnedResponse(await readPublicPlace(path, "omit", bounded)), credentials: "omit" };
    }
    return { place: await parseOwnedResponse(first), credentials: "same-origin" };
  });
}

export async function loadPublicPlaceSection<T>(
  id: string,
  section: "photos" | "reviews" | "posts" | "guest-settings",
  credentials: BrowserReadCredentials,
  signal: AbortSignal,
  offset?: number,
): Promise<T> {
  // Keep every page in the same viewer scope as the successfully loaded detail.
  const path = encodeURIComponent(id) + "/" + section + (section === "photos" && offset !== undefined ? "?offset=" + offset : "");
  return withOwnedRequestDeadline(signal, async bounded =>
    parseOwnedResponse<T>(await readPublicPlace(path, credentials, bounded)),
  );
}
