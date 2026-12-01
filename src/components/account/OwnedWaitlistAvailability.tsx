import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import OwnedWaitlistForm from "@/components/account/OwnedWaitlistForm";
import type { BrowserReadCredentials } from "@/lib/browserSession";
import { loadPublicPlaceSection } from "@/lib/ownedApi";
import { ownedListingWaitlistUrl } from "@/lib/ownedRoutes";

type Props = { place: string } & (
  { viewer: string; showDisabled?: boolean } | { publicCredentials: BrowserReadCredentials }
);

export default function OwnedWaitlistAvailability(props: Props) {
  const { place } = props;
  const scope = "publicCredentials" in props ? ["public", props.publicCredentials] : ["account", props.viewer];
  const availability = useQuery({
    queryKey: ["qmaps-owned-waitlist-availability", ...scope, place],
    queryFn: async ({ signal }) => {
      const credentials = "publicCredentials" in props ? props.publicCredentials : "same-origin";
      const settings = await loadPublicPlaceSection<unknown>(place, "guest-settings", credentials, signal);
      if (!settings || typeof settings !== "object" || !("waitlist" in settings) || typeof settings.waitlist !== "boolean") {
        throw new Error("Disponibilité non vérifiée");
      }
      return settings.waitlist;
    },
    retry: false,
  });

  if (availability.isPending || (availability.isFetching && (availability.isError || !availability.isFetchedAfterMount))) {
    return <p role="status" className="text-sm text-muted-foreground">Vérification de la liste d’attente…</p>;
  }
  if (availability.isError) {
    return <div className="space-y-2">
      <p role="alert">Impossible de vérifier la liste d’attente.</p>
      <Button type="button" variant="outline" onClick={() => void availability.refetch()}>
        Vérifier la liste d’attente
      </Button>
    </div>;
  }
  if (!availability.data) return "showDisabled" in props && props.showDisabled
    ? <p>Ce commerce ne propose pas de liste d’attente en ce moment.</p> : null;
  if ("publicCredentials" in props) return (
    <Button asChild variant="outline"><Link to={ownedListingWaitlistUrl(place)}>Joindre la liste d’attente</Link></Button>
  );
  return <OwnedWaitlistForm key={`${props.viewer}:${place}`} place={place} />;
}
