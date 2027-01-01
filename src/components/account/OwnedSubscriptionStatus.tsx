import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ownedApiWithDeadline, QmapsRequestError } from "@/lib/ownedApi";
import { OWNED_BILLING_JOURNEY } from "@/lib/ownedBilling";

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
export default function OwnedSubscriptionStatus({ place, viewer, canRefreshOnFocus, children }: {
  place: string;
  viewer: string;
  canRefreshOnFocus?: () => boolean;
  children?: (subscription: OwnedSubscription | null, refresh: () => void, canOpenStripePortal: boolean) => ReactNode;
}) {
  const result = useQuery({
    queryKey: ["qmaps-owned-subscription", viewer, place, "journey-v1"] as const,
    queryFn: async ({ signal }) => {
      const endpoint = "places/" + encodeURIComponent(place) +
        "/billing/subscription?" + new URLSearchParams({ account: viewer });
      const receipt = await ownedApiWithDeadline<unknown>(endpoint, signal);
      const subscription = verifiedSubscription(receipt, place);
      const billingJourney = receipt && typeof receipt === "object" && "billingJourney" in receipt &&
        receipt.billingJourney === OWNED_BILLING_JOURNEY ? OWNED_BILLING_JOURNEY : null;
      const canOpenStripePortal = typeof receipt === "object" && receipt !== null &&
        "canOpenStripePortal" in receipt && receipt.canOpenStripePortal === true;
      return { subscription, billingJourney, canOpenStripePortal };
    },
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    // A focus refresh would unmount the controls during their explicit request.
    refetchOnWindowFocus: canRefreshOnFocus,
  });
  const error = result.error;
  const subscription = result.data?.subscription;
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
      subscription === null ? <p>Aucun abonnement enregistré pour cette fiche.</p> :
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div><dt className="font-medium">Forfait</dt><dd>{subscription.plan}</dd></div>
        <div><dt className="font-medium">Statut enregistré</dt>
          <dd>{subscription.status === "paused" ? "En pause dans Stripe" : subscription.status}</dd>
        </div>
        {subscription.currentPeriodStart && <div>
          <dt className="font-medium">Début de période</dt>
          <dd>{periodDate(subscription.currentPeriodStart)}</dd>
        </div>}
        {subscription.currentPeriodEnd && <div>
          <dt className="font-medium">Fin de période</dt>
          <dd>{periodDate(subscription.currentPeriodEnd)}</dd>
        </div>}
        {subscription.cancelAtPeriodEnd && <p className="sm:col-span-2">
          Annulation à la fin de la période indiquée dans le dossier.
        </p>}
      </dl>}
    {result.isSuccess && !result.isFetching && children && (result.data.billingJourney === OWNED_BILLING_JOURNEY
      ? children(result.data.subscription, () => { void result.refetch(); }, result.data.canOpenStripePortal)
      : <div className="space-y-2 border-t pt-3">
        <p role="status">La gestion de la facturation Stripe n’est pas disponible pour le moment.</p>
        <Button type="button" variant="outline" onClick={() => void result.refetch()}>Actualiser le statut</Button>
      </div>)}
  </section>;
}
