import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Check, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ToastAction } from "@/components/ui/toast";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/hooks/useAuth";
import { chooseMerchantBusiness, getSavedMerchantBusinessId, saveMerchantBusinessId } from "@/lib/merchantSelection";
import { supabase } from "@/integrations/supabase/client";
import { useMerchantSubscription } from "@/hooks/useMerchantSubscription";
import { PLANS, type PlanDefinition, type PlanKey } from "@/lib/billing";
import { useToast } from "@/hooks/use-toast";
import { readBillingSessionReply } from "@/lib/merchantBillingSession";
import { merchantLoginPath } from "@/lib/merchantAuthDestination";
import Seo from "@/components/Seo";
import type { Tables } from "@/integrations/supabase/types";

const ctaLabel = (cta: PlanDefinition["cta"]): string => {
  switch (cta) {
    case "current":
      return "Plan actuel";
    case "coming_soon":
      return "Bientôt disponible";
    case "contact":
      return "Contacter QMaps";
    case "checkout":
      return "Choisir ce plan";
    default:
      return "Choisir";
  }
};

type BusinessChoice = Pick<Tables<"businesses">, "id" | "name">;
type BusinessRead =
  | { ownerId: string; state: "loading" | "error" }
  | { ownerId: string; state: "ready"; businesses: BusinessChoice[]; selectedBizId: string | null };

const MerchantBillingPlans = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user, loading: authLoading } = useAuth();
  const ownerId = authLoading ? null : user?.id ?? null;
  const [businessRead, setBusinessRead] = useState<BusinessRead | null>(null);
  const [businessReadAttempt, setBusinessReadAttempt] = useState(0);
  const ownerBusinessRead = businessRead?.ownerId === ownerId ? businessRead : null;
  const businesses = ownerBusinessRead?.state === "ready" ? ownerBusinessRead.businesses : [];
  const selectedBizId = ownerBusinessRead?.state === "ready" ? ownerBusinessRead.selectedBizId : null;
  const [checkoutLoading, setCheckoutLoading] = useState<PlanKey | null>(null);
  const checkoutRequest = useRef<AbortController | null>(null);
  const { plan: currentPlan, status: subscriptionStatus, loading: subLoading, error: subscriptionError, refresh: refreshSubscription } = useMerchantSubscription(selectedBizId);

  useEffect(() => {
    if (!ownerId) return;
    let cancelled = false;
    setBusinessRead({ ownerId, state: "loading" });
    void (async () => {
      try {
        const { data, error } = await supabase
          .from("businesses")
          .select("id, name")
          .eq("owner_user_id", ownerId);
        if (cancelled) return;
        if (error || !Array.isArray(data)) throw new Error("Lecture des commerces non confirmée");
        const businesses = data;
        const selected = chooseMerchantBusiness(businesses, getSavedMerchantBusinessId(ownerId));
        setBusinessRead({ ownerId, state: "ready", businesses, selectedBizId: selected?.id ?? null });
      } catch {
        if (!cancelled) setBusinessRead({ ownerId, state: "error" });
      }
    })();
    return () => { cancelled = true; };
  }, [ownerId, businessReadAttempt]);

  useLayoutEffect(() => {
    setCheckoutLoading(null);
    return () => {
      // Close the previous account/listing attempt before the new scope is usable.
      checkoutRequest.current?.abort();
      checkoutRequest.current = null;
    };
  }, [ownerId, selectedBizId]);

  const startCheckout = async (plan: PlanKey) => {
    // A second click can arrive before React commits checkoutLoading.
    if (checkoutRequest.current) return;
    if (!ownerId || !selectedBizId) {
      toast({
        title: "Aucune entreprise",
        description: "Réclamez d'abord une entreprise pour souscrire à un plan.",
        variant: "destructive",
      });
      return;
    }
    if (subLoading || subscriptionError) {
      toast({
        title: "Abonnement non vérifié",
        description: subscriptionError || "Chargement de votre abonnement en cours.",
        variant: "destructive",
      });
      return;
    }
    const request = new AbortController();
    checkoutRequest.current = request;
    setCheckoutLoading(plan);
    try {
      const { data, error } = await supabase.functions.invoke(
        "create-merchant-checkout-session",
        { body: { business_id: selectedBizId, plan }, signal: request.signal }
      );
      const payload = await readBillingSessionReply(data, error);
      if (request.signal.aborted) return;
      if (payload?.url) {
        // Billing may order owned businesses differently after the external handoff.
        saveMerchantBusinessId(ownerId, selectedBizId);
        window.location.href = payload.url;
        return;
      }
      const code = payload?.error ?? "internal_error";
      if (code === "provider_not_configured" || code === "price_not_configured") {
        toast({
          title: "Bientôt disponible",
          description: payload?.message || "Les paiements ne sont pas encore activés.",
        });
      } else if (code === "subscription_exists") {
        saveMerchantBusinessId(ownerId, selectedBizId);
        toast({
          title: "Abonnement existant",
          description: "Gérez votre abonnement depuis la facturation.",
        });
        navigate("/merchant/billing");
      } else if (code === "subscription_unverified") {
        toast({
          title: "Abonnement non vérifié",
          description: payload?.message || "Aucun paiement n’a été lancé.",
          variant: "destructive",
        });
      } else if (code === "forbidden") {
        toast({
          title: "Accès refusé",
          description: "Vous ne pouvez pas souscrire pour cette entreprise.",
          variant: "destructive",
        });
      } else if (code === "invalid_input") {
        toast({
          title: "Requête invalide",
          description: "Plan ou entreprise invalide.",
          variant: "destructive",
        });
      } else if (code === "unauthorized") {
        toast({
          title: "Connexion requise",
          description: "Veuillez vous reconnecter.",
          variant: "destructive",
          action: <ToastAction altText="Se reconnecter" onClick={() => navigate(merchantLoginPath("/merchant/billing/plans"))}>Se reconnecter</ToastAction>,
        });
      } else {
        toast({
          title: "Erreur",
          description: payload?.message || "Impossible de démarrer le paiement.",
          variant: "destructive",
        });
      }
    } catch {
      if (request.signal.aborted) return;
      toast({
        title: "Erreur",
        description: "Impossible de démarrer le paiement.",
        variant: "destructive",
      });
    } finally {
      if (checkoutRequest.current === request) {
        checkoutRequest.current = null;
        setCheckoutLoading(null);
      }
    }
  };

  return (
    <div className="min-h-screen bg-background max-w-2xl mx-auto pb-20">
      <Seo
        title="Plans marchands | QMaps"
        description="Comparez les plans QMaps pour les marchands : Gratuit, Starter, Pro, Premium."
        noindex
      />
      <div className="sticky top-0 z-20 bg-card border-b border-border flex items-center gap-3 px-4 py-3">
        <button onClick={() => navigate(-1)} aria-label="Retour">
          <ArrowLeft size={22} className="text-foreground" />
        </button>
        <h1 className="font-heading text-lg font-bold text-foreground">Plans QMaps</h1>
      </div>

      <div className="p-4 space-y-4">
        <div className="text-sm text-muted-foreground">
          Choisissez le plan qui correspond à votre entreprise. Les plans payants seront
          activés prochainement.
        </div>

        {(authLoading || (ownerId && (!ownerBusinessRead || ownerBusinessRead.state === "loading"))) && (
          <p role="status" className="text-sm text-muted-foreground">Chargement de vos commerces…</p>
        )}
        {ownerBusinessRead?.state === "error" && (
          <div role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive space-y-2">
            <p>Impossible de charger vos commerces. Réessayez pour poursuivre.</p>
            <Button size="sm" variant="outline" onClick={() => setBusinessReadAttempt(attempt => attempt + 1)}>Réessayer</Button>
          </div>
        )}
        {ownerBusinessRead?.state === "ready" && !businesses.length && (
          <p className="text-sm text-muted-foreground">Aucune fiche admissible. Réclamez d’abord une entreprise pour souscrire.</p>
        )}

        {businesses.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {businesses.map((b) => (
              <button
                key={b.id}
                type="button"
                aria-pressed={selectedBizId === b.id}
                disabled={checkoutLoading !== null}
                onClick={() => {
                  if (checkoutRequest.current) return;
                  setBusinessRead(current => current?.state === "ready" && current.ownerId === ownerId
                    ? { ...current, selectedBizId: b.id }
                    : current);
                  if (ownerId) saveMerchantBusinessId(ownerId, b.id);
                }}
                className={`px-3 py-1.5 rounded-full text-xs border transition-colors ${
                  selectedBizId === b.id
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-card text-foreground border-border"
                }`}
              >
                {b.name}
              </button>
            ))}
          </div>
        )}

        {subscriptionError && (
          <div role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive space-y-2">
            <p>Impossible de vérifier le plan actuel : {subscriptionError}</p>
            <Button size="sm" variant="outline" onClick={() => void refreshSubscription()}>Réessayer</Button>
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {PLANS.map((p) => {
            const isCurrent = !!selectedBizId && !subLoading && subscriptionStatus !== "canceled" &&
              subscriptionStatus !== "incomplete" && currentPlan === p.key;
            const cta: PlanDefinition["cta"] = isCurrent ? "current" : p.cta;
            const isLoading = checkoutLoading === p.key;
            const disabled =
              cta === "current" || cta === "coming_soon" || checkoutLoading !== null || subLoading || Boolean(subscriptionError) || !selectedBizId;
            return (
              <Card
                key={p.key}
                className={p.highlighted ? "border-primary/40 shadow-sm" : ""}
              >
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base font-bold flex items-center gap-2">
                      {p.name}
                      {p.highlighted && (
                        <Sparkles size={14} className="text-primary" />
                      )}
                    </CardTitle>
                    {isCurrent && <Badge variant="secondary">Actuel</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground">{p.tagline}</p>
                  <p className="text-sm font-semibold text-foreground pt-1">
                    {p.priceLabel}
                  </p>
                </CardHeader>
                <CardContent className="space-y-3">
                  <ul className="space-y-1.5">
                    {p.features.map((f) => (
                      <li
                        key={f}
                        className="flex items-start gap-2 text-sm text-foreground"
                      >
                        <Check size={14} className="text-primary mt-0.5 shrink-0" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                  <Button
                    variant={isCurrent ? "outline" : "default"}
                    className="w-full rounded-full"
                    disabled={disabled}
                    aria-label={isLoading ? `Ouverture du paiement pour ${p.name}` : undefined}
                    onClick={() => {
                      if (cta === "contact") {
                        window.location.href =
                          "mailto:hello@qmaps.ca?subject=Plan Premium";
                        return;
                      }
                      if (cta === "checkout") {
                        startCheckout(p.key);
                      }
                    }}
                  >
                    {isLoading ? (
                      <Loader2 size={16} className="animate-spin" />
                    ) : (
                      cta === "current" && !isCurrent ? p.name : ctaLabel(cta)
                    )}
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>

        <div className="text-xs text-muted-foreground text-center pt-2">
          Le paiement est traité de façon sécurisée. Vous pouvez annuler à tout moment.
        </div>
      </div>
    </div>
  );
};

export default MerchantBillingPlans;
