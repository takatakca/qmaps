import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { ownedApiWithDeadline, QmapsRequestError, withOwnedRequestDeadline } from "@/lib/ownedApi";

const open = "La liste d’attente est ouverte.";
const closed = "La liste d’attente est fermée.";
const changedSession = "Le compte a changé. Ouvrez de nouveau la gestion de cette fiche.";

export default function OwnedWaitlistSettings({ place, viewer, checkManagement }: {
  place: string;
  viewer: string;
  checkManagement?: (refused: boolean) => Promise<boolean>;
}) {
  const cache = useQueryClient();
  const path = `places/${encodeURIComponent(place)}/guest-settings`;
  const settings = useQuery({
    queryKey: ["qmaps-owned-waitlist-settings", viewer, place],
    queryFn: async ({ signal }) => {
      const data = await ownedApiWithDeadline<unknown>(path, signal);
      if (!data || typeof data !== "object" || !("reservations" in data) || !("waitlist" in data) ||
          typeof data.reservations !== "boolean" || typeof data.waitlist !== "boolean") {
        throw new Error("Réglages non vérifiés");
      }
      return { reservations: data.reservations, waitlist: data.waitlist };
    },
    retry: false,
    networkMode: "always",
  });
  const pending = useRef(false);
  const lifecycle = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifecycle.current = controller;
    return () => controller.abort();
  }, []);

  async function update(waitlist: boolean) {
    const signal = lifecycle.current?.signal;
    if (pending.current || !signal || signal.aborted) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const fresh = await settings.refetch();
      if (!fresh.isSuccess || signal.aborted) return;
      // Settings are public. The new owner might already have made this change.
      if (fresh.data.waitlist === waitlist) {
        await checkManagement?.(false).catch(() => false);
        return;
      }
      if (await withOwnedRequestDeadline(signal, currentDirectoryAccount) !== viewer) {
        if (!signal.aborted) setError(changedSession);
        return;
      }
      if (signal.aborted) return;
      // The endpoint accepts both fields. Selecting the one-field write keeps any concurrent reservation change.
      let refused = false;
      try {
        await ownedApiWithDeadline(`${path}?${new URLSearchParams({ account: viewer })}`, signal, "PUT", {
          reservations: fresh.data.reservations, waitlist, waitlist_only: true,
        });
      } catch (cause) {
        // Only this explicit pre-write refusal is safe to retry. A public
        // reread might otherwise confirm a change made by a different owner.
        if (cause instanceof QmapsRequestError && cause.status === 503 && cause.code === "guest_settings_update_not_attempted") {
          if (!signal.aborted) setError("Le réglage n’a pas été enregistré. Vous pouvez réessayer.");
          return;
        }
        if (cause instanceof QmapsRequestError && cause.status === 409 && cause.message === "Session modifiée") {
          // This request was rejected. A public reread could show a change from another tab.
          if (!signal.aborted) setError(changedSession);
          return;
        }
        refused = cause instanceof QmapsRequestError && [401, 403, 404].includes(cause.status);
      }
      // The request can commit without returning a receipt. Never replay it automatically.
      void cache.invalidateQueries({
        predicate: ({ queryKey }) => queryKey[0] === "qmaps-owned-waitlist-availability" && queryKey[queryKey.length - 1] === place,
      });
      if (signal.aborted) return;
      // Ownership may have changed before the response, even for a successful PUT.
      if (checkManagement) {
        const managed = await checkManagement(refused).catch(() => false);
        if (signal.aborted || !managed) return;
      }
      const confirmed = await settings.refetch();
      if (!signal.aborted && refused) {
        setError("Ce compte n’est pas autorisé à modifier la liste d’attente de cette fiche.");
      } else if (!signal.aborted && confirmed.isSuccess && confirmed.data.waitlist !== waitlist) {
        setError("Le réglage demandé n’a pas été confirmé. Vérifiez l’état affiché avant de réessayer.");
      }
    } catch {
      if (!signal.aborted) setError("Impossible de vérifier le compte. Aucun changement n’a été demandé.");
    } finally {
      pending.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }

  return <section className="space-y-2 rounded-md border p-3" aria-label="Liste d’attente publique">
    <h3 className="font-semibold">Liste d’attente publique</h3>
    {settings.isPending || busy || (settings.isFetching && (settings.isError || !settings.isFetchedAfterMount)) ? (
      <p role="status">Vérification des réglages…</p>
    ) : settings.isError ? <>
      <p role="alert">Impossible de lire les réglages de la liste d’attente.</p>
      <Button type="button" variant="outline" onClick={() => { setError(null); void settings.refetch(); }}>
        Relire les réglages
      </Button>
    </> : <>
      <p role="status">{settings.data.waitlist ? open : closed}</p>
      <Button type="button" variant="outline" disabled={settings.isFetching} onClick={() => void update(!settings.data.waitlist)}>
        {settings.data.waitlist ? "Désactiver la liste d’attente" : "Activer la liste d’attente"}
      </Button>
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
