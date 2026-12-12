// Phase 7C — Stripe test-mode checklist (developer reference, not user-facing):
//   1. Add secrets: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET,
//      STRIPE_STARTER_PRICE_ID, STRIPE_PRO_PRICE_ID, STRIPE_PREMIUM_PRICE_ID
//   2. Deploy edge functions (checkout, portal, webhook)
//   3. Configure Stripe webhook endpoint -> /functions/v1/stripe-webhook
//   4. Create test prices in Stripe (test mode) and copy IDs into the secrets above
//   5. From /merchant/billing/plans click "Choisir ce plan"
//   6. Complete checkout with test card 4242 4242 4242 4242
//   7. Verify a row appears/updates in merchant_subscriptions for the business
//   8. Verify a row appears in merchant_billing_events with provider_event_id
//   9. Open billing portal via "Gérer l'abonnement"
//  10. Cancel subscription in Stripe portal — verify cancel_at_period_end + status
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import MerchantPageHeader from "@/components/merchant/layout/MerchantPageHeader";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, CreditCard, Smartphone, Mail, HelpCircle, ExternalLink, Sparkles, ChevronRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ToastAction } from "@/components/ui/toast";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { chooseMerchantBusiness, getSavedMerchantBusinessId } from "@/lib/merchantSelection";
import { supabase } from "@/integrations/supabase/client";
import { useMerchantSubscription } from "@/hooks/useMerchantSubscription";
import { planLabel, statusLabel } from "@/lib/billing";
import { readBillingSessionReply } from "@/lib/merchantBillingSession";
import { stripePortalCustomerId } from "../../supabase/functions/_shared/stripe-portal-customer";
import type { Tables } from "@/integrations/supabase/types";

type BillingBusinessRead = { attempt: number } & (
  | { state: "ready"; businessId: string | null }
  | { state: "error" }
);

type BillingEvent = Tables<"merchant_billing_events">;
type BillingHistoryScope = { businessId: string; attempt: number };
type BillingHistoryRead = BillingHistoryScope & (
  | { state: "ready"; events: BillingEvent[]; hasMore: boolean; older: "idle" | "loading" | "error" }
  | { state: "error" }
);

type BillingHistoryReady = Extract<BillingHistoryRead, { state: "ready" }>;

const historyPageSize = 10;
const eventId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const eventTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

async function readHistoryPage(businessId: string, previous?: BillingEvent) {
  let query = supabase.from("merchant_billing_events").select("*").eq("business_id", businessId);
  if (previous) {
    // A receipt can share its timestamp with other events. The ID breaks ties.
    if (!eventId.test(previous.id) || !eventTime.test(previous.created_at))
      throw new Error("Curseur de facturation non confirmé");
    query = query.or(`created_at.lt.${previous.created_at},and(created_at.eq.${previous.created_at},id.lt.${previous.id})`);
  }
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(historyPageSize + 1);
  if (error || !Array.isArray(data)) throw new Error("Lecture de l’historique non confirmée");
  return { events: data.slice(0, historyPageSize), hasMore: data.length > historyPageSize };
}

const MerchantBilling = () => {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const returnedFromCheckout = searchParams.get("checkout") === "success";
  return <MerchantBillingForViewer key={`${user?.id ?? "guest"}:${returnedFromCheckout}`}
    user={user} returnedFromCheckout={returnedFromCheckout} />;
};

const MerchantBillingForViewer = ({ user, returnedFromCheckout }: {
  user: ReturnType<typeof useAuth>["user"];
  returnedFromCheckout: boolean;
}) => {
  const navigate = useNavigate();
  const ownerId = user?.id;
  const { toast } = useToast();
  const [portalLoading, setPortalLoading] = useState(false);
  const portalRequest = useRef<AbortController | null>(null);
  const olderHistoryRequest = useRef<BillingHistoryScope | null>(null);

  useLayoutEffect(() => () => {
    portalRequest.current?.abort();
    portalRequest.current = null;
    olderHistoryRequest.current = null;
  }, []);

  const [businessRead, setBusinessRead] = useState<BillingBusinessRead | null>(null);
  const [businessAttempt, setBusinessAttempt] = useState(0);
  const currentBusinessRead = businessRead?.attempt === businessAttempt ? businessRead : null;
  const businessId = currentBusinessRead?.state === "ready" ? currentBusinessRead.businessId : null;
  const businessLoading = Boolean(user && !currentBusinessRead);
  const checkoutBusinessUnavailable = returnedFromCheckout && currentBusinessRead?.state === "ready" && !businessId;
  const [history, setHistory] = useState<BillingHistoryRead | null>(null);
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const currentHistory = history?.businessId === businessId && history.attempt === historyAttempt ? history : null;
  const { subscription, plan, status, isFree, loading: subLoading, error: subscriptionError, refresh: refreshSubscription } = useMerchantSubscription(businessId);

  useEffect(() => {
    if (!ownerId) return;
    let cancelled = false;
    void (async () => {
      try {
        const { data, error } = await supabase
          .from("businesses")
          .select("id")
          .eq("owner_user_id", ownerId)
          .order("name", { ascending: true });
        if (cancelled) return;
        if (error || !Array.isArray(data)) throw new Error("Lecture des commerces non confirmée");
        const savedBusinessId = getSavedMerchantBusinessId(ownerId);
        const selected = returnedFromCheckout ? data.find(business => business.id === savedBusinessId)
          : chooseMerchantBusiness(data, savedBusinessId);
        setBusinessRead({ attempt: businessAttempt, state: "ready", businessId: selected?.id ?? null });
      } catch {
        if (!cancelled) setBusinessRead({ attempt: businessAttempt, state: "error" });
      }
    })();
    return () => { cancelled = true; };
  }, [ownerId, businessAttempt, returnedFromCheckout]);

  useEffect(() => {
    if (!businessId) return;
    let cancelled = false;
    const scope = { businessId, attempt: historyAttempt };
    void (async () => {
      try {
        const page = await readHistoryPage(businessId);
        if (!cancelled) setHistory({ ...scope, state: "ready", ...page, older: "idle" });
      } catch {
        if (!cancelled) setHistory({ ...scope, state: "error" });
      }
    })();
    return () => { cancelled = true; };
  }, [businessId, historyAttempt]);

  const refreshHistory = () => {
    olderHistoryRequest.current = null;
    setHistoryAttempt(attempt => attempt + 1);
  };
  const loadOlderHistory = async () => {
    if (currentHistory?.state !== "ready" || !currentHistory.hasMore || olderHistoryRequest.current) return;
    const last = currentHistory.events.at(-1);
    if (!last) return;

    const { businessId, attempt } = currentHistory;
    const request = { businessId, attempt };
    olderHistoryRequest.current = request;
    const updateHistory = (update: (previous: BillingHistoryReady) => BillingHistoryReady) => {
      if (olderHistoryRequest.current !== request) return;
      setHistory(previous => previous?.state === "ready" && previous.businessId === businessId && previous.attempt === attempt
        ? update(previous) : previous);
    };
    updateHistory(previous => ({ ...previous, older: "loading" }));
    try {
      const page = await readHistoryPage(businessId, last);
      updateHistory(previous => ({ ...previous, events: [...previous.events, ...page.events], hasMore: page.hasMore, older: "idle" }));
    } catch {
      updateHistory(previous => ({ ...previous, older: "error" }));
    } finally {
      if (olderHistoryRequest.current === request) olderHistoryRequest.current = null;
    }
  };
  const verifyCheckoutRecords = () => {
    refreshHistory();
    void refreshSubscription();
  };


  const periodEnd = subscription?.current_period_end
    ? new Date(subscription.current_period_end).toLocaleDateString("fr-CA")
    : null;
  const subscriptionInactive = status === "canceled";
  // A transferred listing can still have the Stripe row of its previous billing owner.
  const selectedSubscription = businessId !== null && subscription?.business_id === businessId;
  const confirmedBillingOwner = selectedSubscription && Boolean(user?.id && subscription?.user_id === user.id);
  const portalCustomer = stripePortalCustomerId(subscription?.provider, subscription?.provider_customer_id);
  const billingOwnerNeedsReview = selectedSubscription && !confirmedBillingOwner && Boolean(portalCustomer);
  const hasRecordedStripeSubscription = confirmedBillingOwner &&
    subscription?.provider === "stripe" && Boolean(subscription.provider_subscription_id) &&
    (status === "active" || status === "trialing");
  // The subscription read determines whether the Checkout return is still pending.
  const awaitingCheckout = returnedFromCheckout && !hasRecordedStripeSubscription;
  const canOpenPortal = Boolean(confirmedBillingOwner && !subLoading && !subscriptionError && !isFree && portalCustomer);

  const openPortal = async () => {
    if (portalRequest.current || !businessId || !canOpenPortal) return;
    const request = new AbortController();
    portalRequest.current = request;
    setPortalLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke(
        "create-merchant-billing-portal-session",
        { body: { business_id: businessId }, signal: request.signal }
      );
      const payload = await readBillingSessionReply(data, error);
      if (request.signal.aborted) return;
      if (payload?.url) {
        window.location.href = payload.url;
        return;
      }
      const code = payload?.error;
      if (code === "provider_not_configured") {
        toast({ title: "Bientôt disponible", description: payload?.message });
      } else if (code === "no_customer") {
        toast({
          title: "Portail Stripe indisponible",
          description: payload?.message || "Aucun compte Stripe associé à cette fiche.",
        });
        navigate("/merchant/billing/plans");
      } else if (code === "unauthorized") {
        toast({
          title: "Connexion requise",
          description: "Veuillez vous reconnecter.",
          variant: "destructive",
          action: <ToastAction altText="Se reconnecter" onClick={() => navigate("/auth?role=merchant")}>Se reconnecter</ToastAction>,
        });
      } else if (code === "forbidden") {
        toast({
          title: "Accès refusé",
          description: "Cette entreprise ne vous appartient pas.",
          variant: "destructive",
        });
      } else {
        toast({
          title: "Impossible d'ouvrir le portail",
          description: payload?.message || "Veuillez réessayer plus tard.",
          variant: "destructive",
        });
      }
    } catch {
      if (request.signal.aborted) return;
      toast({
        title: "Impossible d'ouvrir le portail",
        description: "Veuillez réessayer plus tard.",
        variant: "destructive",
      });
    } finally {
      if (portalRequest.current === request) {
        portalRequest.current = null;
        setPortalLoading(false);
      }
    }
  };

  return (
    <div className="min-h-screen bg-background max-w-lg mx-auto">
      {/* Header */}
      <MerchantPageHeader title="Facturation" subtitle="Paiements sécurisés par Stripe" back={-1} />

      <div className="p-4 space-y-4">
        {returnedFromCheckout && !checkoutBusinessUnavailable && (
          <section aria-labelledby="checkout-return-title" className="space-y-2 rounded-xl border border-primary/30 bg-card p-4">
            <h2 id="checkout-return-title" className="font-heading font-semibold">
              {awaitingCheckout ? "Confirmation de l’abonnement en attente" : "Retour de Checkout"}
            </h2>
            <p className="text-sm text-muted-foreground" role="status">
              {awaitingCheckout
                ? "Le retour de Checkout ne confirme pas à lui seul un paiement. Vérifiez l’état de l’abonnement avant de choisir un autre plan."
                : "L’abonnement affiché est celui enregistré pour ce commerce. Il ne confirme pas le paiement de cette session Checkout."}
            </p>
            {businessId && !subscriptionError && (
              <Button type="button" size="sm" variant="outline" disabled={subLoading}
                onClick={verifyCheckoutRecords}>
                Vérifier l’abonnement
              </Button>
            )}
          </section>
        )}

        {/* Current plan */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-bold flex items-center gap-2">
              {!businessId ? "Abonnement" : awaitingCheckout ? "État enregistré" : subscriptionInactive ? "Dernier abonnement" : "Plan actuel"}
              <Sparkles size={16} className="text-primary" />
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {businessLoading ? (
              <p role="status" className="text-sm text-muted-foreground">Chargement de vos commerces…</p>
            ) : currentBusinessRead?.state === "error" ? (
              <div role="alert" className="space-y-2 text-sm text-destructive">
                <p>Impossible de vérifier vos commerces.</p>
                <Button type="button" variant="outline" size="sm" onClick={() => setBusinessAttempt(attempt => attempt + 1)}>
                  Réessayer les commerces
                </Button>
              </div>
            ) : checkoutBusinessUnavailable ? (
              <div className="space-y-2 text-sm">
                <p role="alert">Impossible de confirmer la fiche de ce retour Checkout.</p>
                <Button asChild variant="outline" size="sm">
                  <Link to="/merchant/billing">Voir la facturation de mes commerces</Link>
                </Button>
              </div>
            ) : !businessId ? (
              <p className="text-sm text-muted-foreground">Aucune fiche confirmée pour consulter la facturation.</p>
            ) : subLoading ? (
              <p className="text-sm text-muted-foreground">Chargement...</p>
            ) : subscriptionError ? (
              <div role="alert" className="space-y-2 text-sm text-destructive">
                <p>Impossible de vérifier votre abonnement : {subscriptionError}</p>
                <Button variant="outline" size="sm" onClick={returnedFromCheckout ? verifyCheckoutRecords : () => void refreshSubscription()}>Réessayer</Button>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2">
                  <span className="text-lg font-semibold text-foreground">{planLabel(plan)}</span>
                  <Badge variant={isFree || subscriptionInactive ? "secondary" : "default"}>{statusLabel(status)}</Badge>
                </div>
                {!subscriptionInactive && periodEnd && (
                  <p className="text-xs text-muted-foreground">
                    Période en cours jusqu'au {periodEnd}
                    {subscription?.cancel_at_period_end ? " — annulation prévue" : ""}
                  </p>
                )}
                {isFree && !awaitingCheckout && (
                  <p className="text-xs text-muted-foreground">
                    Vous êtes sur le plan gratuit. Découvrez ce que les plans payants offrent.
                  </p>
                )}
                {billingOwnerNeedsReview && (
                  <p className="text-xs text-muted-foreground">
                    La facturation de cette fiche n’est pas rattachée à ce compte. Contactez l’assistance QMAPS.
                  </p>
                )}
                {canOpenPortal && (
                  <Button
                    type="button"
                    className="w-full justify-between rounded-full"
                    disabled={portalLoading}
                    onClick={openPortal}
                  >
                    <span>{portalLoading ? "Ouverture..." : "Gérer l'abonnement"}</span>
                    {portalLoading ? <Loader2 size={16} className="animate-spin" /> : <ChevronRight size={16} />}
                  </Button>
                )}
                {!awaitingCheckout && (!canOpenPortal || subscriptionInactive || status === "incomplete") && (
                  <Button
                    variant="outline"
                    className="w-full justify-between rounded-full"
                    onClick={() => navigate("/merchant/billing/plans")}
                  >
                    <span>Voir les plans</span>
                    <ChevronRight size={16} />
                  </Button>
                )}
              </>
            )}
          </CardContent>
        </Card>

        {/* Billing Summary */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-bold">Résumé de facturation</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p className="text-muted-foreground">
              Le solde et les factures détaillées ne sont pas synchronisés dans ce tableau de bord.
              Consultez votre portail de paiement pour connaître les montants exacts.
            </p>
            {subscription && periodEnd && (
              <p className="text-foreground">Fin de période enregistrée : {periodEnd}</p>
            )}
          </CardContent>
        </Card>

        {/* Billing events */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-bold">Historique de facturation</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {!businessId ? (
              <p className="text-sm text-muted-foreground">Aucun commerce confirmé pour afficher l’historique.</p>
            ) : !currentHistory ? (
              <p role="status" className="text-sm text-muted-foreground">Chargement de l’historique…</p>
            ) : currentHistory.state === "error" ? (
              <div role="alert" className="space-y-2 text-sm text-destructive">
                <p>Impossible de charger l’historique.</p>
                <Button type="button" variant="outline" size="sm" onClick={refreshHistory}>
                  Réessayer l’historique
                </Button>
              </div>
            ) : currentHistory.events.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Aucun événement de facturation enregistré pour ce commerce.
              </p>
            ) : (
              <>
                {currentHistory.events.map((e) => (
                  <div key={e.id} className="flex justify-between text-sm">
                    <span className="text-foreground">{e.event_type}</span>
                    <span className="text-muted-foreground">
                      {new Date(e.created_at).toLocaleDateString("fr-CA")}
                    </span>
                  </div>
                ))}
                {currentHistory.older === "error" && (
                  <p role="alert" className="text-sm text-destructive">Impossible de charger les événements précédents.</p>
                )}
                {currentHistory.hasMore && (
                  <Button type="button" variant="outline" size="sm" disabled={currentHistory.older === "loading"}
                    onClick={() => void loadOlderHistory()}>
                    {currentHistory.older === "loading" ? "Chargement des événements…" : "Événements précédents"}
                  </Button>
                )}
              </>
            )}
          </CardContent>
        </Card>

        <Card className="bg-secondary/50 border-primary/20">
          <CardContent className="flex items-center gap-3 py-4">
            <Smartphone size={28} className="text-primary shrink-0" />
            <div className="flex-1">
              <p className="text-sm font-semibold text-foreground">Gérez votre page QMAPS en déplacement</p>
            </div>
            <Button size="sm" className="rounded-full shrink-0" onClick={() => navigate("/merchant")}>
              Ouvrir l'application
            </Button>
          </CardContent>
        </Card>

        {/* Payment Methods */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-bold">Méthodes de paiement</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {!awaitingCheckout && canOpenPortal && (
              <Button
                type="button"
                variant="outline"
                className="w-full justify-center gap-2"
                disabled={portalLoading}
                onClick={openPortal}
              >
                <CreditCard size={16} />
                Gérer les méthodes de paiement
              </Button>
            )}
            <p className="text-xs text-muted-foreground">
              Les paiements sont gérés de façon sécurisée via notre fournisseur (Stripe). QMAPS ne collecte jamais directement votre numéro de carte.
            </p>
          </CardContent>
        </Card>

        {/* Your Products */}
        <Card>
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-base font-bold">Vos produits</CardTitle>
            <Button variant="outline" size="sm" disabled>Gérer</Button>
          </CardHeader>
          <CardContent>
            <button
              onClick={() => navigate("/merchant/ads")}
              className="text-sm text-primary font-semibold flex items-center gap-1 hover:underline"
            >
              Lancer QMAPS Ads <ExternalLink size={14} />
            </button>
          </CardContent>
        </Card>

        <Separator />

        {/* Contact Us */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-bold">Contactez-nous</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="text-muted-foreground">
              Pour une question de facturation, écrivez à business@qmaps.ca.
              Le lien ouvre un brouillon dans votre messagerie. Aucun courriel n’est envoyé automatiquement.
            </p>
            <a href="mailto:business@qmaps.ca?subject=Facturation%20QMAPS" className="flex items-center gap-2 text-primary font-semibold hover:underline">
              <Mail size={16} aria-hidden="true" /> Signaler un problème de facturation
            </a>
            <Link to="/support" className="flex items-center gap-2 text-primary font-semibold hover:underline">
              <HelpCircle size={16} aria-hidden="true" /> Centre d’aide
            </Link>
          </CardContent>
        </Card>

        {/* Footer */}
        <div className="text-xs text-muted-foreground text-center pt-4 pb-8 space-y-2">
          <div className="flex flex-wrap justify-center gap-x-4 gap-y-1">
            <span>À propos</span>
            <span>Découvrir</span>
            <span>Langues</span>
          </div>
          <p>© 2024–2026 QMAPS Professional</p>
        </div>
      </div>

    </div>
  );
};

export default MerchantBilling;
