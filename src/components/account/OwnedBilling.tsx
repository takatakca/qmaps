import { useLayoutEffect, useRef, useState, type MutableRefObject } from "react";
import { useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import OwnedSubscriptionStatus, { type OwnedSubscription } from "@/components/account/OwnedSubscriptionStatus";
import { ownedApiWithDeadline, QmapsRequestError, type QmapsUser } from "@/lib/ownedApi";
import { ownedListingManageUrl } from "@/lib/ownedRoutes";
import { OWNED_BILLING_JOURNEY, billingSessionRejected, openStripeBilling, ownedBillingEndpoint, ownedBillingError,
  ownedBillingReturn, readOwnedCheckoutPlan, saveOwnedCheckoutPlan, verifiedStripeSessionUrl,
  type OwnedBillingOperation, type OwnedBillingPlan } from "@/lib/ownedBilling";

function BillingControls({ place, viewer, subscription, canOpenStripePortal, refresh, plan, setPlan, pending }: {
  place: string; viewer: string; subscription: OwnedSubscription | null; canOpenStripePortal: boolean; refresh: () => void;
  plan: OwnedBillingPlan; setPlan: (plan: OwnedBillingPlan) => void;
  pending: MutableRefObject<AbortController | null>;
}) {
  const [state, setState] = useState<{ place: string; viewer: string; busy: boolean; error?: string; blocked?: boolean } | null>(null);
  useLayoutEffect(() => {
    function restoreBillingControls(event: PageTransitionEvent) {
      if (!event.persisted || !pending.current) return;
      // Browser Back can restore the mounted page and its in-progress handoff.
      pending.current.abort();
      pending.current = null;
      setState(current => current?.place === place && current.viewer === viewer
        ? { ...current, busy: false } : current);
    }
    window.addEventListener("pageshow", restoreBillingControls);
    return () => {
      window.removeEventListener("pageshow", restoreBillingControls);
      pending.current?.abort();
      pending.current = null;
    };
  }, [pending, place, viewer]);
  const currentState = state?.place === place && state.viewer === viewer ? state : null;
  const busy = currentState?.busy === true;
  const blocked = currentState?.blocked === true;
  const canCheckout = subscription?.status !== "paused" && (!subscription || subscription.plan === "free" ||
    ["canceled", "incomplete_expired"].includes(subscription.status));

  async function launch(operation: OwnedBillingOperation) {
    if (pending.current || blocked) return;
    const request = new AbortController();
    pending.current = request;
    const isCurrent = () => pending.current === request && !request.signal.aborted;
    let handedOff = false;
    setState({ place, viewer, busy: true });
    try {
      const { id: before } = await ownedApiWithDeadline<QmapsUser>("me", request.signal);
      if (!isCurrent()) return;
      if (before !== viewer) throw new QmapsRequestError(409, "session_changed");
      // The session could already exist if its response is interrupted. Let the
      // merchant check the recorded status and decide whether to retry.
      const receipt = await ownedApiWithDeadline<unknown>(ownedBillingEndpoint(place, viewer, operation), request.signal, "POST",
        { ...(operation === "checkout" ? { plan } : {}), billingJourney: OWNED_BILLING_JOURNEY });
      if (!isCurrent()) return;
      const url = verifiedStripeSessionUrl(receipt, operation);
      // A same-origin cookie may have changed while Stripe was responding.
      // Never hand the previous account's private session URL to the next one.
      const { id: after } = await ownedApiWithDeadline<QmapsUser>("me", request.signal);
      if (!isCurrent()) return;
      if (after !== viewer) throw new QmapsRequestError(409, "session_changed");
      if (operation === "checkout") saveOwnedCheckoutPlan(place, viewer, plan);
      openStripeBilling(url);
      handedOff = true;
    } catch (error) {
      if (isCurrent()) setState({ place, viewer, busy: false,
        error: ownedBillingError(error), blocked: billingSessionRejected(error) });
    } finally {
      if (isCurrent() && !handedOff) {
        pending.current = null;
        setState(value => value?.place === place && value.viewer === viewer ? { ...value, busy: false } : value);
      }
    }
  }

  return <div className="space-y-3 border-t pt-3" aria-busy={busy}>
    <p className="text-sm text-muted-foreground">Le forfait et le montant sont à vérifier dans Stripe avant toute confirmation.</p>
    {currentState?.error && <p role="alert">{currentState.error}</p>}
    {busy && <p role="status">Vérification de la session de facturation…</p>}
    {blocked ? <a className="underline" href={ownedListingManageUrl(place)}>Rouvrir ce commerce</a> : <>
      {canCheckout && <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm"><span className="block font-medium">Forfait Stripe</span>
          <select className="rounded-md border bg-background px-3 py-2" value={plan} disabled={busy}
            onChange={event => setPlan(event.target.value as OwnedBillingPlan)}>
            <option value="starter">Starter</option><option value="pro">Pro</option><option value="premium">Premium</option>
          </select>
        </label>
        <Button type="button" disabled={busy} onClick={() => void launch("checkout")}>Continuer vers Stripe</Button>
      </div>}
      {subscription && canOpenStripePortal && <Button type="button" variant="outline" disabled={busy} onClick={() => void launch("portal")}>
        Gérer l’abonnement dans Stripe
      </Button>}
    </>}
    <Button type="button" variant="outline" disabled={busy} onClick={refresh}>Actualiser le statut</Button>
  </div>;
}

/** Uses only the independent QMAPS session, listing ownership and billing API. */
export default function OwnedBilling({ place, viewer }: { place: string; viewer: string }) {
  const { pathname, search } = useLocation();
  const returned = ownedBillingReturn(pathname, search, place);
  const checkoutCanceled = returned === "cancel";
  // The controls remount while the private subscription is rechecked on return.
  const [plan, setPlan] = useState<OwnedBillingPlan>("starter");
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    setPlan((checkoutCanceled ? readOwnedCheckoutPlan(place, viewer) : null) ?? "starter");
  }, [place, viewer, checkoutCanceled]);
  return <div className="space-y-3">
    {returned && <p role="status">Vous êtes de retour à la facturation de ce commerce.
      {" "}Ce retour ne confirme ni paiement ni modification. Consultez le statut enregistré et actualisez-le au besoin.</p>}
    <OwnedSubscriptionStatus place={place} viewer={viewer} canRefreshOnFocus={() => pending.current === null}>
      {(subscription, refresh, canOpenStripePortal) => <BillingControls key={`${viewer}:${place}`} place={place} viewer={viewer}
        subscription={subscription} canOpenStripePortal={canOpenStripePortal} refresh={refresh}
        plan={plan} setPlan={setPlan} pending={pending} />}
    </OwnedSubscriptionStatus>
  </div>;
}
