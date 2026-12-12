import { QmapsRequestError } from "@/lib/ownedApi";
import { ownedAccountUrl, wantsOwnedListingManagement } from "@/lib/ownedRoutes";

export const OWNED_BILLING_JOURNEY = "qmaps-account-v1" as const;
export type OwnedBillingPlan = "starter" | "pro" | "premium";
export type OwnedBillingOperation = "checkout" | "portal";

const ownedCheckoutPlanKey = (place: string, viewer: string) => `qmaps:owned-checkout-plan:${viewer}:${place}`;

export function saveOwnedCheckoutPlan(place: string, viewer: string, plan: OwnedBillingPlan) {
  try { sessionStorage.setItem(ownedCheckoutPlanKey(place, viewer), plan); }
  catch { /* Checkout can still open when browser storage is unavailable. */ }
}

export function readOwnedCheckoutPlan(place: string, viewer: string): OwnedBillingPlan | null {
  try {
    const plan = sessionStorage.getItem(ownedCheckoutPlanKey(place, viewer));
    return plan === "starter" || plan === "pro" || plan === "premium" ? plan : null;
  } catch { return null; }
}

export function ownedBillingEndpoint(place: string, viewer: string, operation: OwnedBillingOperation) {
  return "places/" + encodeURIComponent(place) + "/billing/" + operation + "?" +
    new URLSearchParams({ account: viewer });
}

/** A query string is navigation context only; it is never evidence of a payment. */
export function ownedBillingReturn(pathname: string, search: string, place: string) {
  const params = new URLSearchParams(search);
  if (pathname !== ownedAccountUrl || !wantsOwnedListingManagement(params) ||
      params.getAll("fiche").length !== 1 || params.get("fiche") !== place ||
      params.getAll("facturation").length !== 1) return null;
  const value = params.get("facturation");
  return value === "success" || value === "cancel" || value === "portal" ? value : null;
}

export function verifiedStripeSessionUrl(receipt: unknown, operation: OwnedBillingOperation): string {
  if (!receipt || typeof receipt !== "object" || !("url" in receipt) || typeof receipt.url !== "string" ||
      !("billingJourney" in receipt) || receipt.billingJourney !== OWNED_BILLING_JOURNEY)
    throw new Error("Session de facturation non confirmée.");
  const url = new URL(receipt.url);
  const expectedHost = operation === "checkout" ? "checkout.stripe.com" : "billing.stripe.com";
  const confirmedPath = operation === "checkout"
    ? "id" in receipt && typeof receipt.id === "string" &&
      /^\/(?:c\/)?pay\/(cs_[A-Za-z0-9_]+)\/?$/.exec(url.pathname)?.[1] === receipt.id
    : /^\/p\/session\/[^/]+/.test(url.pathname);
  if (url.protocol !== "https:" || url.hostname !== expectedHost || url.username || url.password || url.port ||
      !confirmedPath) throw new Error("Destination de facturation non confirmée.");
  return url.href;
}

// Separate boundary so the component can exercise a real response without
// navigating the test browser or exposing a private provider URL in its UI.
export function openStripeBilling(url: string) { window.location.assign(url); }

export function billingSessionRejected(error: unknown) {
  return error instanceof QmapsRequestError && (error.status === 401 ||
    (error.status === 409 && ["session_changed", "Session modifiée"].includes(error.message)));
}

export function ownedBillingError(error: unknown) {
  if (billingSessionRejected(error)) return "Votre connexion a changé ou a expiré. Rouvrez ce commerce avant de continuer.";
  if (error instanceof QmapsRequestError) {
    const messages: Record<string, string> = {
      provider_not_configured: "La facturation Stripe n’est pas encore disponible.",
      provider_mode_mismatch: "La facturation Stripe n’est pas disponible pour cet environnement.",
      price_not_configured: "Ce forfait n’est pas encore disponible dans Stripe.",
      price_unverified: "Le tarif Stripe n’a pas pu être confirmé. Réessayez plus tard.",
      subscription_exists: "Un abonnement est déjà associé à ce commerce. Actualisez le statut puis ouvrez sa gestion dans Stripe.",
      billing_owner_mismatch: "La facturation de cette fiche doit être vérifiée par l’assistance QMAPS.",
      subscription_unverified: "Impossible de confirmer l’abonnement existant. Actualisez le statut avant de continuer.",
      checkout_pending: "Une tentative de paiement doit être vérifiée. Consultez le statut puis contactez l’assistance QMAPS si son résultat reste inconnu.",
      checkout_in_progress: "Une tentative est en cours pour cette fiche. Reprenez le même forfait sur la même adresse ou attendez son expiration.",
      no_customer: "Aucun compte Stripe ne peut être géré pour cette fiche.",
      return_origin_not_allowed: "Cette adresse n’est pas autorisée pour la facturation QMAPS.",
    };
    if (messages[error.message]) return messages[error.message];
    if (error.status === 403) return "La facturation n’est pas autorisée pour ce compte et cette fiche.";
    if (error.status === 404) return "La facturation Stripe n’est pas disponible pour cette fiche.";
  }
  return "La session de facturation n’a pas pu être confirmée. Vérifiez le statut avant de réessayer.";
}
