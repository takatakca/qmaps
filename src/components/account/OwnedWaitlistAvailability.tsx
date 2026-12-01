import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import OwnedWaitlistForm from "@/components/account/OwnedWaitlistForm";
import { ownedApi } from "@/lib/ownedApi";

export default function OwnedWaitlistAvailability({ place, viewer }: { place: string; viewer: string }) {
  const availability = useQuery({
    queryKey: ["qmaps-owned-waitlist-availability", viewer, place],
    queryFn: async ({ signal }) => {
      const settings = await ownedApi<unknown>(`places/${encodeURIComponent(place)}/guest-settings`, "GET", undefined, signal);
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
  return availability.data === true ? <OwnedWaitlistForm key={`${viewer}:${place}`} place={place} /> : null;
}
