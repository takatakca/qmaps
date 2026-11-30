import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { ChevronRight, Megaphone } from "lucide-react";
import MerchantPageHeader from "@/components/merchant/layout/MerchantPageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/useAuth";
import { createSponsoredCampaignDraft } from "@/hooks/useSponsoredCampaigns";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { cityLabelFromSlug } from "@/lib/localSearch";
import {
  chooseMerchantBusiness,
  getSavedMerchantBusinessId,
  saveMerchantBusinessId,
} from "@/lib/merchantSelection";
import { slugify } from "@/lib/seo";

const STEPS = ["Annonce", "Diffusion", "Vérification"] as const;
const PLACEMENTS = { home: "Accueil QMAPS", city: "Page d’une ville" } as const;
const currency = new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" });

function dailyBudgetCents(value: string): number | null | undefined {
  const text = value.trim();
  if (!text) return null;
  if (!/^\d{1,8}(?:[.,]\d{1,2})?$/.test(text)) return undefined;
  const [dollars, cents = ""] = text.split(/[.,]/);
  const amount = Number(dollars) * 100 + Number(cents.padEnd(2, "0"));
  return amount > 0 && amount <= 2_147_483_647 ? amount : undefined;
}

const MerchantAds = () => {
  const { user, loading } = useAuth();
  if (loading) return <p className="p-6 text-center text-muted-foreground">Chargement…</p>;
  if (!user) return <Navigate to="/auth?role=merchant" replace />;
  return <AdDraftWizard key={user.id} user={user} />;
};

const AdDraftWizard = ({ user }: { user: { id: string } }) => {
  const [business, setBusiness] = useState<Pick<Tables<"businesses">, "id" | "name" | "description" | "city"> | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [step, setStep] = useState(0);
  const [headline, setHeadline] = useState("");
  const [description, setDescription] = useState("");
  const [placement, setPlacement] = useState<keyof typeof PLACEMENTS>("home");
  const [city, setCity] = useState("");
  const [budget, setBudget] = useState("");
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState("");
  const [draftId, setDraftId] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    const load = async () => {
      try {
        const { data: owned, error: readError } = await supabase.from("businesses")
          .select("id, name, description, city")
          .eq("owner_user_id", user.id)
          .order("name", { ascending: true });
        if (!current) return;
        if (readError) throw readError;
        const selected = chooseMerchantBusiness(owned ?? [], getSavedMerchantBusinessId(user.id));
        setBusiness(selected);
        if (selected) {
          setHeadline(selected.name);
          setDescription(selected.description || "");
          setCity(selected.city || "");
        }
      } catch {
        if (current) setLoadFailed(true);
      } finally {
        if (current) setLoading(false);
      }
    };
    void load();
    return () => { current = false; };
  }, [user.id]);

  const targetCity = placement === "city" ? cityLabelFromSlug(slugify(city)) : "";
  const budgetCents = dailyBudgetCents(budget);

  const advance = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!business || inFlight.current || draftId) return;
    setError("");
    if (!headline.trim()) {
      setStep(0);
      setError("Indiquez un titre pour votre annonce.");
      return;
    }
    if (step === 0) {
      setStep(1);
      return;
    }
    if ((placement === "city" && !targetCity) || budgetCents === undefined) {
      setStep(1);
      setError(placement === "city" && !targetCity
        ? "Indiquez une ville pour choisir cet emplacement."
        : "Indiquez un budget positif en dollars canadiens, ou laissez le champ vide.");
      return;
    }
    if (step === 1) {
      setStep(2);
      return;
    }

    inFlight.current = true;
    setSaving(true);
    try {
      const confirmedDraft = await createSponsoredCampaignDraft({
        business_id: business.id,
        headline: headline.trim(),
        description: description.trim() || undefined,
        placement,
        target_city: targetCity || null,
        daily_budget_cents: budgetCents,
      }, user.id);
      saveMerchantBusinessId(user.id, business.id);
      setDraftId(confirmedDraft.id);
    } catch {
      setError("Impossible de confirmer l’enregistrement. Vos saisies sont conservées. Vérifiez vos campagnes avant de réessayer.");
    } finally {
      setSaving(false);
      inFlight.current = false;
    }
  };

  return (
    <main className="mx-auto min-h-screen max-w-lg bg-background">
      <MerchantPageHeader title="Publicité QMAPS" back="/merchant" icon={<Megaphone size={16} className="text-primary" />} />
      <div className="space-y-5 p-4">
        {loading ? <p className="text-muted-foreground">Chargement de votre entreprise…</p> : loadFailed ? (
          <p role="alert">Impossible de charger vos entreprises. Rechargez la page pour réessayer.</p>
        ) : !business ? (
          <div className="space-y-3">
            <p>Vous devez d’abord avoir une fiche d’entreprise à votre nom pour créer une campagne.</p>
            <Button asChild variant="outline"><Link to="/merchant">Ouvrir le tableau de bord</Link></Button>
          </div>
        ) : draftId ? (
          <section className="space-y-3">
            <h2 role="status" className="font-heading text-xl font-bold">Brouillon enregistré</h2>
            <p>Retrouvez ce brouillon pour {business.name} dans Mes campagnes et soumettez-le à l’équipe QMAPS lorsque vous êtes prêt.</p>
            <p className="text-sm text-muted-foreground">La campagne n’a été ni publiée ni facturée.</p>
            <Button asChild><Link to="/merchant/sponsored">Voir mes campagnes</Link></Button>
          </section>
        ) : (
          <form onSubmit={advance} className="space-y-5">
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">Étape {step + 1} sur {STEPS.length} · {business.name}</p>
              <h2 className="font-heading text-xl font-bold">{STEPS[step]}</h2>
              <Progress value={((step + 1) / STEPS.length) * 100} aria-label="Progression du brouillon" />
            </div>
            {step === 0 && (
              <div className="space-y-4">
                <div className="space-y-1">
                  <Label htmlFor="ad-headline">Titre de l’annonce</Label>
                  <Input id="ad-headline" value={headline} onChange={event => setHeadline(event.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="ad-description">Description pour la révision (facultative)</Label>
                  <Textarea id="ad-description" rows={4} value={description} onChange={event => setDescription(event.target.value)} />
                </div>
                <p className="text-sm text-muted-foreground">L’annonce utilisera la photo de votre fiche si elle en contient une.</p>
              </div>
            )}
            {step === 1 && (
              <div className="space-y-4">
                <div className="space-y-1">
                  <Label htmlFor="ad-placement">Emplacement souhaité</Label>
                  <select id="ad-placement" value={placement} className="h-10 w-full rounded-md border border-input bg-background px-3"
                    onChange={event => setPlacement(event.target.value === "city" ? "city" : "home")}>
                    <option value="home">{PLACEMENTS.home}</option>
                    <option value="city">{PLACEMENTS.city}</option>
                  </select>
                </div>
                {placement === "city" && (
                  <div className="space-y-1">
                    <Label htmlFor="ad-city">Ville</Label>
                    <Input id="ad-city" value={city} onChange={event => setCity(event.target.value)} />
                  </div>
                )}
                <div className="space-y-1">
                  <Label htmlFor="ad-budget">Budget quotidien souhaité, en CAD (facultatif)</Label>
                  <Input id="ad-budget" inputMode="decimal" value={budget} onChange={event => setBudget(event.target.value)} />
                  <p className="text-sm text-muted-foreground">Indicatif seulement. Aucun paiement n’est demandé ici.</p>
                </div>
              </div>
            )}
            {step === 2 && (
              <section className="space-y-3 rounded-lg border p-4">
                <p className="font-semibold break-words">{headline.trim()}</p>
                {description.trim() && <p className="whitespace-pre-wrap break-words text-sm">{description.trim()}</p>}
                <p className="text-sm">{PLACEMENTS[placement]}{targetCity ? ` · ${targetCity}` : ""}</p>
                {budgetCents != null && <p className="text-sm">Budget indicatif de {currency.format(budgetCents / 100)} par jour</p>}
                <p className="text-sm text-muted-foreground">Enregistrez un brouillon sans paiement ni publication. La soumission pour révision se fait dans Mes campagnes.</p>
              </section>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}{step === 2 && <> <Link className="underline" to="/merchant/sponsored">Voir mes campagnes</Link></>}
              </p>
            )}
            <div className="flex gap-3">
              {step > 0 && <Button type="button" variant="outline" disabled={saving} onClick={() => { setError(""); setStep(step - 1); }}>Précédent</Button>}
              <Button type="submit" disabled={saving} className="flex-1 gap-2">
                {step === 2 ? (saving ? "Enregistrement…" : "Enregistrer le brouillon") : <>Suivant <ChevronRight size={16} /></>}
              </Button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
};

export default MerchantAds;
