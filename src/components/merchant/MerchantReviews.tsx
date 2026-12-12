import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import OwnedReviews from "@/components/account/OwnedReviews";
import { PublicationTerms } from "@/components/account/PublisherModeration";
import { Button } from "@/components/ui/button";
import { ownedApi, QmapsRequestError, type QmapsPlace } from "@/lib/ownedApi";
import { exampleListingTitle } from "@/lib/exampleListing";
import { merchantReviewsUrl, ownedListingManageUrl, ownedMerchantUrl } from "@/lib/ownedRoutes";

const placeId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export default function MerchantReviews({ viewer, onVerifySession }: { viewer: string; onVerifySession: () => void }) {
  const [params] = useSearchParams();
  const requested = params.get("fiche");
  const invalid = params.getAll("fiche").length > 1 || (requested !== null && !placeId.test(requested));
  const catalogue = useQuery({
    queryKey: ["qmaps-owned-places", viewer, "merchant-review-portal", requested],
    queryFn: async ({ signal }) => {
      const places = await ownedApi<QmapsPlace[]>("me/places?" + new URLSearchParams({ account: viewer }),
        "GET", undefined, signal);
      if (!Array.isArray(places) || places.some(place =>
        !place || typeof place.id !== "string" || !placeId.test(place.id) || typeof place.name !== "string" || !place.name.trim()) ||
        new Set(places.map(place => place.id)).size !== places.length) {
        throw new Error("Impossible de vérifier vos commerces.");
      }
      return places.filter(place => !exampleListingTitle(place));
    },
    gcTime: 0,
    refetchOnMount: "always",
    retry: false,
    enabled: !invalid,
  });

  if (invalid) return <div className="space-y-2">
    <p role="alert">Le lien vers ce commerce est invalide.</p>
    <Link className="underline" to={merchantReviewsUrl}>Choisir un commerce</Link>
  </div>;
  // An old listing cache does not prove the current session still owns the place.
  if (catalogue.isPending || !catalogue.isFetchedAfterMount)
    return <p role="status">Vérification de vos commerces…</p>;
  if (catalogue.isError) {
    const sessionRefused = catalogue.error instanceof QmapsRequestError &&
      (catalogue.error.status === 401 || catalogue.error.status === 403 ||
        (catalogue.error.status === 409 && catalogue.error.message === "Session modifiée"));
    return <div className="space-y-2">
      <p role="alert">{sessionRefused ? "Impossible de confirmer cette session QMAPS." : "Impossible de vérifier vos commerces."}</p>
      {sessionRefused
        ? <Button type="button" variant="outline" onClick={onVerifySession}>Vérifier ma connexion</Button>
        : <Button type="button" variant="outline" disabled={catalogue.isFetching}
          onClick={() => void catalogue.refetch()}>Réessayer</Button>}
    </div>;
  }
  // Even with one result, the merchant chooses a confirmed QMAPS place rather
  // than implicitly acting on the business last selected in Classic.
  const selected = requested === null ? undefined : catalogue.data.find(place => place.id === requested);
  if (requested !== null && !selected) return <div className="space-y-2">
    <p role="alert">Cette fiche ne fait pas partie des commerces que vous pouvez gérer.</p>
    <Link className="underline" to={merchantReviewsUrl}>Choisir un commerce</Link>
  </div>;
  if (!selected) return <section className="space-y-3">
    <h2 className="font-heading text-xl font-semibold">Choisir un commerce</h2>
    {catalogue.data.length === 0 ? <p>Aucun commerce à gérer avec ce compte QMAPS.</p> : (
      <ul className="space-y-2">
        {catalogue.data.map(place => <li key={place.id}>
          <Link className="underline" to={merchantReviewsUrl + "?" + new URLSearchParams({ fiche: place.id })}>
            {place.name}{place.city ? " — " + place.city : ""}
          </Link>
        </li>)}
      </ul>
    )}
    <Link className="inline-block underline" to={ownedMerchantUrl}>Mon commerce sur QMAPS</Link>
  </section>;
  const ownerPaging = selected.owner_review_paging_available === true;
  return <section className="space-y-4" aria-labelledby="merchant-reviews-place">
    <h2 id="merchant-reviews-place" className="font-heading text-xl font-semibold">{selected.name}</h2>
    <nav aria-label="Gestion de ce commerce" className="flex flex-wrap gap-3">
      <Link className="underline" to={merchantReviewsUrl}>Choisir un autre commerce</Link>
      <Link className="underline" to={ownedListingManageUrl(selected.id)}>Gérer la fiche</Link>
    </nav>
    {selected.owner_review_paging_available === false ? (
      <p>Les avis sont disponibles seulement pour les fiches publiées.</p>
    ) : (
      <>
        {ownerPaging ? <PublicationTerms key={viewer} userId={viewer} /> : (
          <p>La réponse aux avis est indisponible pour le moment.</p>
        )}
        <OwnedReviews place={selected.id} viewer={viewer} owner ownerPaging={ownerPaging}
          onVerifyOwnerSession={onVerifySession} />
      </>
    )}
  </section>;
}
