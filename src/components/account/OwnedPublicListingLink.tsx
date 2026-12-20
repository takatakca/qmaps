import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ownedListingUrl } from "@/lib/ownedRoutes";
import { Button } from "@/components/ui/button";
import { withOwnedRequestDeadline } from "@/lib/ownedApi";

export default function OwnedPublicListingLink({ place, viewer }: { place: string; viewer: string }) {
  const publicListing = useQuery({
    queryKey: ["qmaps-owned-public-listing", viewer, place],
    queryFn: ({ signal }) => withOwnedRequestDeadline(signal, async bounded => {
      // Owning a listing does not make it public. Probe the actual storefront
      // endpoint as a guest so an unpublished listing never gains a preview link.
      const response = await fetch("/api/v1/browser/places/" + encodeURIComponent(place), {
        method: "GET",
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        headers: { Accept: "application/json" },
        signal: bounded,
      });
      if (response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
        throw new Error("Unexpected storefront response");
      const data: { id?: unknown; error?: unknown } | null = await response.json();
      if (response.status === 200 && data?.id === place) return "public";
      if (response.status === 404 && data?.error === "Introuvable") return "not-public";
      throw new Error("Unconfirmed storefront response");
    }),
    networkMode: "always",
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
  });
  if (!publicListing.isFetchedAfterMount || publicListing.isFetching) return <p className="text-sm text-muted-foreground" role="status">
    Vérification de la fiche publique…
  </p>;
  if (publicListing.data !== "public" || !publicListing.isSuccess) {
    const nonpublic = publicListing.isSuccess && publicListing.data === "not-public";
    return <div className="space-y-2 text-sm">
      {nonpublic ? <p role="status">Cette fiche n’est pas accessible au public.</p>
        : <p role="alert">La visibilité publique de cette fiche n’a pas pu être vérifiée.</p>}
      <Button type="button" variant="outline" onClick={() => void publicListing.refetch()}>
        Vérifier de nouveau la fiche publique
      </Button>
    </div>;
  }
  return <Button asChild variant="outline">
    <Link to={ownedListingUrl(place)} target="_blank" rel="noopener noreferrer">
      Voir la fiche publique <span className="sr-only">(nouvel onglet)</span>
    </Link>
  </Button>;
}
