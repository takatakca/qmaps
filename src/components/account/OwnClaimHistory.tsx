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

export default function OwnClaimHistory({ viewer, available, onVerifySession }: {
  viewer: string; available: boolean; onVerifySession: () => void;
}) {
  const query = useInfiniteQuery<Page, Error, InfiniteData<Page, string | null>, readonly [string, string], string | null>({
    queryKey: ["qmaps-own-claim-history", viewer],
    initialPageParam: null,
    getNextPageParam: last => last.nextAfter ?? undefined,
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams({ account: viewer });
      if (pageParam !== null) params.set("after", pageParam);
      return page(await ownedApiWithDeadline<Page>("me/claims?" + params, signal), pageParam);
    },
    enabled: available,
    retry: false,
    gcTime: 0,
  });
  const code = query.error instanceof QmapsRequestError ? query.error.status : null;
  const denied = code === 401 || code === 403 || code === 409;
  const needsSession = code === 401 || (code === 409 && query.error?.message === "Session modifiée");
  const unavailable = !available || code === 404;
  const items = denied || unavailable ? [] : query.data?.pages.flatMap(part => part.items) ?? [];

  // History may be retained during a refresh or an error. Only a fresh
  // account-bound response can offer a shortcut to the merchant workspace.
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
        {query.isSuccess && !items.length && <p>Aucune demande de gestion enregistrée pour ce compte.</p>}
        {!!items.length && <ul className="space-y-3">
          {items.map(item => <li key={item.placeId} className="space-y-2 rounded-lg border p-4">
            <h3 className="font-semibold">{item.name || "Fiche indisponible dans l’annuaire"}</h3>
            <p>{item.status === "rejected" && item.reason === "withdrawn" ? "Retirée par vous" : copy[item.status]} · <time dateTime={item.createdAt}>{formattedDate.format(new Date(item.createdAt))}</time></p>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              <Link className="underline" to={ownedListingClaimUrl(item.placeId)}>Suivre cette demande</Link>
              {confirmed && item.managementAvailable === true && item.name?.trim() &&
                !exampleListingTitle({ id: item.placeId, name: item.name }) && (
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
