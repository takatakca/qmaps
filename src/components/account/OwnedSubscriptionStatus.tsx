import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

export type OwnedSubscription = {
  plan: string;
  status: string;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
};

const allowedFields = new Set([
  "plan", "status", "currentPeriodStart", "currentPeriodEnd", "cancelAtPeriodEnd",
]);
const isPeriod = (value: unknown): value is string | null =>
  value === null || (typeof value === "string" && Number.isFinite(Date.parse(value)));

function verifiedSubscription(value: unknown, place: string): OwnedSubscription | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Reçu d’abonnement invalide.");
  const receipt = value as Record<string, unknown>;
  if (receipt.placeId !== place || !Object.prototype.hasOwnProperty.call(receipt, "subscription"))
    throw new Error("Reçu d’abonnement de cette fiche non confirmé.");
  if (receipt.subscription === null) return null;
  const raw = receipt.subscription;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Reçu d’abonnement invalide.");
  const row = raw as Record<string, unknown>;
  if (Object.keys(row).some(key => !allowedFields.has(key)) ||
      typeof row.plan !== "string" || !row.plan.trim() ||
      typeof row.status !== "string" || !row.status.trim() ||
      !isPeriod(row.currentPeriodStart) || !isPeriod(row.currentPeriodEnd) ||
      typeof row.cancelAtPeriodEnd !== "boolean") {
    // Provider/customer identifiers never belong in the owner-visible projection.
    throw new Error("Reçu d’abonnement invalide.");
  }
  return {
    plan: row.plan,
    status: row.status,
    currentPeriodStart: row.currentPeriodStart,
    currentPeriodEnd: row.currentPeriodEnd,
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
  };
}

function periodDate(value: string) {
  return new Intl.DateTimeFormat("fr-CA", {
    day: "numeric", month: "long", year: "numeric", timeZone: "America/Toronto",
  }).format(new Date(value));
}

function errorMessage(error: unknown) {
  if (error instanceof QmapsRequestError) {
    if (error.status === 401) return "Connectez-vous de nouveau pour consulter l’abonnement.";
    if (error.status === 404) return "Statut d’abonnement indisponible pour cette fiche.";
    if (error.status === 409) return error.message === "Facturation à vérifier pour cette fiche"
      ? error.message
      : "La session a changé. Ouvrez de nouveau votre commerce.";
  }
  return "Impossible de vérifier l’abonnement de ce commerce.";
}

/** Read-only state. Optional controls mount only after a successful, current owner-scoped read. */
export default function OwnedSubscriptionStatus({ place, viewer, children }: {
  place: string;
  viewer: string;
  children?: (subscription: OwnedSubscription | null, refresh: () => void) => ReactNode;
}) {
  const result = useQuery({
    queryKey: ["qmaps-owned-subscription", viewer, place] as const,
    queryFn: async ({ signal }) => {
      const endpoint = "places/" + encodeURIComponent(place) +
        "/billing/subscription?" + new URLSearchParams({ account: viewer });
      return verifiedSubscription(await ownedApi<unknown>(endpoint, "GET", undefined, signal), place);
    },
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
  });
  const error = result.error;
  const retryable = !(error instanceof QmapsRequestError) ||
    error.status === 404 || error.status === 408 || error.status === 429 || error.status >= 500;

  return <section aria-label="Abonnement QMAPS" className="space-y-3 rounded-xl border p-4">
    <h3 className="font-semibold">Abonnement de ce commerce</h3>
    {result.isPending || result.isFetching ? <p role="status">Vérification de l’abonnement…</p> :
      result.isError ? <div className="space-y-2">
        <p role="alert">{errorMessage(error)}</p>
        {retryable && <Button type="button" variant="outline" onClick={() => void result.refetch()}>
          Réessayer de vérifier
        </Button>}
      </div> :
      result.data === null ? <p>Aucun abonnement enregistré pour cette fiche.</p> :
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div><dt className="font-medium">Forfait</dt><dd>{result.data.plan}</dd></div>
        <div><dt className="font-medium">Statut enregistré</dt><dd>{result.data.status}</dd></div>
        {result.data.currentPeriodStart && <div>
          <dt className="font-medium">Début de période</dt>
          <dd>{periodDate(result.data.currentPeriodStart)}</dd>
        </div>}
        {result.data.currentPeriodEnd && <div>
          <dt className="font-medium">Fin de période</dt>
          <dd>{periodDate(result.data.currentPeriodEnd)}</dd>
        </div>}
        {result.data.cancelAtPeriodEnd && <p className="sm:col-span-2">
          Annulation à la fin de la période indiquée dans le dossier.
        </p>}
      </dl>}
    {result.isSuccess && !result.isFetching && children?.(result.data, () => { void result.refetch(); })}
  </section>;
}
