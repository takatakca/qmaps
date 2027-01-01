import { useInfiniteQuery, type InfiniteData } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ownedApiWithDeadline, QmapsRequestError } from "@/lib/ownedApi";
import { exampleListingTitle } from "@/lib/exampleListing";
import { ownedAccountUrl, ownedListingClaimUrl, ownedListingManageUrl } from "@/lib/ownedRoutes";

const copy = {
  pending: "En cours de vérification",
  approved: "Approuvée",
  rejected: "Non approuvée",
  superseded: "Attribution précédente à une autre personne",
} as const;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const validId = (value: unknown): value is string => typeof value === "string" && value.length === 36 && uuid.test(value);
type Item = { placeId: string; name: string | null; status: keyof typeof copy; reason?: unknown; managementAvailable?: unknown; createdAt: string };
type Page = { items: Item[]; nextAfter: string | null };
type Cursor = { after: string; checkEarlier: boolean } | null;
type Catalogue = Record<string, { name?: string | null }>;
type HistoryPage = Page & { earlierAccess?: Catalogue | null };
const formattedDate = new Intl.DateTimeFormat("fr-CA", { dateStyle: "medium", timeZone: "America/Toronto" });

function page(value: Page, after: string | null): Page {
  if (!Array.isArray(value?.items) || value.items.length > 20 ||
      (value.nextAfter !== null && (!validId(value.nextAfter) || value.items.length !== 20 ||
        value.nextAfter !== value.items.at(-1)?.placeId))) throw new Error("Suivi des demandes non confirmé");
  let previous = after;
  for (const item of value.items) {
    if (!item || !validId(item.placeId) || (previous !== null && item.placeId <= previous) ||
        !(item.name === null || typeof item.name === "string") || typeof item.status !== "string" ||
        !Object.prototype.hasOwnProperty.call(copy, item.status) ||
        typeof item.createdAt !== "string" || !Number.isFinite(Date.parse(item.createdAt))) {
      throw new Error("Suivi des demandes non confirmé");
    }
    previous = item.placeId;
  }
  return value;
}

function offersManagement(item: Item) {
  return item.managementAvailable === true && !!item.name?.trim() &&
    !exampleListingTitle({ id: item.placeId, name: item.name });
}

async function currentListings(viewer: string, signal: AbortSignal): Promise<Catalogue | null> {
  try {
    const owned = await ownedApiWithDeadline<unknown>("me/places?" + new URLSearchParams({ account: viewer }), signal);
    if (!Array.isArray(owned)) return null;
    const catalogue: Catalogue = {};
    for (const entry of owned) {
      if (!validId(entry?.id) || entry.id in catalogue) return null;
      const visible = entry.claim_history_visible;
      if (visible !== undefined && typeof visible !== "boolean") return null;
      if (visible && entry.name !== undefined && (typeof entry.name !== "string" || !entry.name.trim())) return null;
      // Older catalogues confirm ownership only. Inactive listings can
      // still appear in the owner's catalogue to manage existing queues.
      catalogue[entry.id] = visible === undefined ? {} : { name: visible ? entry.name : null };
    }
    return catalogue;
  } catch (error) {
    if (signal.aborted || (error instanceof QmapsRequestError && [401, 403, 409].includes(error.status))) throw error;
  }
  return null;
}

function historyItems(pages: HistoryPage[]): Item[] {
  const latest = pages.at(-1);
  if (!latest || pages.length === 1) return latest?.items ?? [];
  // A transfer can remove a listing from the next catalogue. Keep the
  // last explicit name or removal seen since its history row was read.
  const names = new Map<string, string | null>();
  for (const part of pages) {
    // The catalogue is fetched after the page, so its visibility also
    // applies to claims in the response that just arrived.
    for (const item of part.items) names.set(item.placeId, item.name);
    for (const [id, listing] of Object.entries(part.earlierAccess ?? {})) {
      if (listing.name !== undefined && names.has(id)) names.set(id, listing.name);
    }
  }
  const catalogue = latest.earlierAccess;
  return pages.flatMap(part => part.items.map(item => {
    // If the catalogue failed, only the page just read has fresh decisions.
    if (!catalogue && part === latest) return item;
    const managed = offersManagement(item);
    return {
      ...item,
      name: catalogue === null && managed ? null : names.get(item.placeId) ?? null,
      managementAvailable: managed && !!catalogue?.[item.placeId],
    };
  }));
}

export default function OwnClaimHistory({ viewer, available, onVerifySession }: {
  viewer: string; available: boolean; onVerifySession: () => void;
}) {
  const query = useInfiniteQuery<HistoryPage, Error, InfiniteData<HistoryPage, Cursor>, readonly [string, string], Cursor>({
    queryKey: ["qmaps-own-claim-history", viewer],
    initialPageParam: null,
    getNextPageParam: (last, pages) => last.nextAfter ? {
      after: last.nextAfter,
      checkEarlier: pages.some(part => part.items.some(offersManagement)),
    } : undefined,
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams({ account: viewer });
      if (pageParam) params.set("after", pageParam.after);
      const { items, nextAfter } = page(await ownedApiWithDeadline<Page>("me/claims?" + params, signal), pageParam?.after ?? null);
      // Loading a new page does not refresh earlier decisions. A transfer
      // can revoke a shortcut while the user is paging or retrying.
      const earlierAccess = pageParam?.checkEarlier ? await currentListings(viewer, signal) : undefined;
      return { items, nextAfter, earlierAccess };
    },
    enabled: available,
    retry: false,
    gcTime: 0,
  });
  const code = query.error instanceof QmapsRequestError ? query.error.status : null;
  const denied = code === 401 || code === 403 || code === 409;
  const needsSession = code === 401 || (code === 409 && query.error?.message === "Session modifiée");
  const unavailable = !available || code === 404;
  // History may be retained during a refresh or an error. Only a fresh
  // account-bound response can offer a shortcut to the merchant workspace.
  const latest = query.data?.pages.at(-1);
  const items = denied || unavailable ? [] : historyItems(query.data?.pages ?? []);
  const confirmed = query.isSuccess && query.isFetchedAfterMount && query.fetchStatus === "idle";

  return <section aria-labelledby="qmaps-my-claims" className="space-y-4">
    <h2 id="qmaps-my-claims" className="text-2xl font-bold">Mes demandes de gestion</h2>
    <Link to={ownedAccountUrl} className="underline">Retour à mon espace</Link>
    {unavailable ? <p role="alert">Le suivi des demandes n’est pas disponible sur cette version de QMAPS.</p>
      : denied ? <div className="space-y-2">
        <p role="alert">Reconnectez-vous au compte qui a envoyé ces demandes.</p>
        {needsSession && <Button type="button" variant="outline" onClick={onVerifySession}>
          Vérifier ma connexion
        </Button>}
      </div>
      : query.isPending ? <p role="status">Chargement de vos demandes…</p>
      : <>
        {query.isError && <div className="space-y-2">
          <p role="alert">{query.isFetchNextPageError
            ? "Impossible de charger la suite de vos demandes." : "Impossible de vérifier vos demandes."}</p>
          <Button type="button" variant="outline" disabled={query.isFetching}
            onClick={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())}>Réessayer</Button>
        </div>}
        {query.isSuccess && latest?.earlierAccess === null && <div className="space-y-2">
          <p role="alert">Impossible de vérifier les accès à la gestion des fiches des pages précédentes.</p>
          <Button type="button" variant="outline" disabled={query.isFetching}
            onClick={() => void query.refetch()}>Vérifier les accès</Button>
        </div>}
        {query.isSuccess && !items.length && <p>Aucune demande de gestion enregistrée pour ce compte.</p>}
        {!!items.length && <ul className="space-y-3">
          {items.map(item => <li key={item.placeId} className="space-y-2 rounded-lg border p-4">
            <h3 className="font-semibold">{item.name || "Fiche indisponible dans l’annuaire"}</h3>
            <p>{item.status === "rejected" && item.reason === "withdrawn" ? "Retirée par vous" : copy[item.status]} · <time dateTime={item.createdAt}>{formattedDate.format(new Date(item.createdAt))}</time></p>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              <Link className="underline" to={ownedListingClaimUrl(item.placeId)}>Suivre cette demande</Link>
              {confirmed && offersManagement(item) && (
                <Link className="underline" to={ownedListingManageUrl(item.placeId)}>Gérer cette fiche</Link>
              )}
            </div>
          </li>)}
        </ul>}
        {query.hasNextPage && !query.isError && <Button type="button" variant="outline"
          disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>
          {query.isFetchingNextPage ? "Chargement…" : "Voir les demandes suivantes"}
        </Button>}
      </>}
  </section>;
}
