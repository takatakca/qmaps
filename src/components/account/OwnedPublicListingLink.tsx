import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ownedListingUrl } from "@/lib/ownedRoutes";
import { Button } from "@/components/ui/button";

export default function OwnedPublicListingLink({ place, viewer }: { place: string; viewer: string }) {
  const publicListing = useQuery({
    queryKey: ["qmaps-owned-public-listing", viewer, place],
    queryFn: async ({ signal }) => {
      // Owning a listing does not make it public. Probe the actual storefront
      // endpoint as a guest so an unpublished listing never gains a preview link.
      const response = await fetch("/api/v1/browser/places/" + encodeURIComponent(place), {
        method: "GET",
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        headers: { Accept: "application/json" },
        signal,
      });
      if (response.status !== 200 ||
        response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
        return false;
      const data: { id?: unknown } | null = await response.json();
      return data?.id === place;
    },
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
  });
  if (!publicListing.isFetchedAfterMount || !publicListing.isSuccess || publicListing.data !== true) return null;
  return <Button asChild variant="outline">
    <Link to={ownedListingUrl(place)} target="_blank" rel="noopener noreferrer">
      Voir la fiche publique <span className="sr-only">(nouvel onglet)</span>
    </Link>
  </Button>;
}
