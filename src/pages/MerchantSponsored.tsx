import { useEffect, useRef, useState } from "react";
import MerchantPageHeader from "@/components/merchant/layout/MerchantPageHeader";
import { Plus, Sparkles, Send, Info, TrendingUp, TrendingDown, Minus, Download } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { chooseMerchantBusiness, getSavedMerchantBusinessId, saveMerchantBusinessId } from "@/lib/merchantSelection";
import { supabase } from "@/integrations/supabase/client";
import {
  useSponsoredCampaigns,
  useSponsoredCampaignMetrics,
  type SponsoredCampaign,
  type SponsoredMetricsRange,
} from "@/hooks/useSponsoredCampaigns";
import {
  SPONSORED_DRAFT_PLACEMENTS,
  SPONSORED_PLACEMENT_LABELS,
  SPONSORED_RANGE_LABELS,
  SPONSORED_STATUS_LABELS,
  formatCtr,
  isSponsoredDraftPlacement,
  type SponsoredDraftPlacement,
  type SponsoredPlacement,
  type SponsoredStatus,
} from "@/lib/sponsored";
import MerchantBottomNav from "@/components/MerchantBottomNav";
import { cityPageLabelFor } from "@/lib/localSearch";
import { parseOptionalSponsoredBudgetCents, sponsoredBudgetError } from "@/lib/sponsoredBudget";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { toast } from "@/hooks/use-toast";
import type { Tables } from "@/integrations/supabase/types";

const dayLabelFormatter = new Intl.DateTimeFormat("fr-CA", {
  day: "2-digit",
  month: "short",
});

const formatDayLabel = (isoDay: string): string => {
  // isoDay = "YYYY-MM-DD"; build a local-noon date to avoid TZ off-by-one.
  const [y, m, d] = isoDay.split("-").map((n) => parseInt(n, 10));
  if (!y || !m || !d) return isoDay;
  const dt = new Date(y, m - 1, d, 12, 0, 0);
  return dayLabelFormatter.format(dt);
};

const csvEscape = (v: unknown): string => {
  const s = v === null || v === undefined ? "" : String(v);
  if (/[",\n;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
};

const downloadCsv = (filename: string, rows: string[][]): void => {
  const csv = rows.map((r) => r.map(csvEscape).join(",")).join("\n");
  const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

const STATUS_VARIANTS: Record<SponsoredStatus, string> = {
  draft: "bg-muted text-muted-foreground",
  pending_review: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  approved: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  paused: "bg-muted text-muted-foreground",
  rejected: "bg-destructive/15 text-destructive",
  ended: "bg-muted text-muted-foreground",
};

const MerchantSponsored = () => {
  const { user, loading } = useAuth();
  if (loading) return <p role="status" className="p-6 text-center">Chargement…</p>;
  if (!user) return <p className="p-6 text-center">Connectez-vous pour gérer vos campagnes.</p>;
  return <MerchantSponsoredContent key={user.id} ownerId={user.id} />;
};

const emptyCampaignDraft = {
  headline: "",
  description: "",
  placement: "all" as SponsoredDraftPlacement,
  target_city: "",
  dailyBudget: "",
};

const MerchantSponsoredContent = ({ ownerId }: { ownerId: string }) => {
  const [businesses, setBusinesses] = useState<Pick<Tables<"businesses">, "id" | "name">[]>([]);
  const [activeBusinessId, setActiveBusinessId] = useState<string | null>(null);
  const [catalogueStatus, setCatalogueStatus] = useState<"loading" | "unavailable" | "ready">("loading");
  const [catalogueRetry, setCatalogueRetry] = useState(0);
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const createPending = useRef(false);
  const [budgetInvalid, setBudgetInvalid] = useState(false);
  const [cityInvalid, setCityInvalid] = useState(false);
  // The owner already scopes this component; retain separate drafts for its businesses.
  const [drafts, setDrafts] = useState(() => new Map<string, typeof emptyCampaignDraft>());
  const form = (activeBusinessId && drafts.get(activeBusinessId)) || emptyCampaignDraft;
  const setForm = (next: typeof emptyCampaignDraft) => {
    if (activeBusinessId) setDrafts(current => new Map(current).set(activeBusinessId, next));
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { data, error } = await supabase.from("businesses").select("id,name").eq("owner_user_id", ownerId);
        if (cancelled) return;
        if (error || !Array.isArray(data)) throw new Error("Catalogue unavailable");
        setBusinesses(data);
        const chosen = chooseMerchantBusiness(data, getSavedMerchantBusinessId(ownerId));
        setActiveBusinessId(chosen?.id ?? null);
        setCatalogueStatus("ready");
      } catch {
        if (cancelled) return;
        setBusinesses([]);
        setActiveBusinessId(null);
        setCatalogueStatus("unavailable");
      }
    })();
    return () => { cancelled = true; };
  }, [ownerId, catalogueRetry]);

  const {
    campaigns,
    loading,
    error: campaignError,
    refresh: refreshCampaigns,
    createDraft,
    submitForReview,
  } = useSponsoredCampaigns(activeBusinessId);

  const homeCityConflict = form.placement === "home" && Boolean(form.target_city.trim());

  const handleCreate = async () => {
    if (!activeBusinessId || createPending.current) return;
    const budgetCents = parseOptionalSponsoredBudgetCents(form.dailyBudget);
    const targetCity = cityPageLabelFor(form.target_city);
    const invalidCity = homeCityConflict || (Boolean(form.target_city.trim()) && !targetCity);
    setBudgetInvalid(budgetCents === undefined);
    setCityInvalid(invalidCity);
    if (invalidCity || budgetCents === undefined) return;
    createPending.current = true;
    setSubmitting(true);
    try {
      await createDraft({
        business_id: activeBusinessId,
        placement: form.placement,
        headline: form.headline || undefined,
        description: form.description || undefined,
        target_city: targetCity || null,
        daily_budget_cents: budgetCents,
      });
      setForm(emptyCampaignDraft);
      setOpen(false);
      toast({ title: "Brouillon créé" });
    } catch {
      toast({ title: "Impossible de créer la campagne", variant: "destructive" });
    } finally {
      createPending.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <MerchantPageHeader title="Visibilité sponsorisée" back="/merchant/more" icon={<Sparkles size={16} className="text-primary" />} />

      <div className="px-4 py-4 space-y-4">
        {catalogueStatus === "loading" ? (
          <p role="status" className="text-sm text-muted-foreground">Chargement des commerces…</p>
        ) : catalogueStatus === "unavailable" ? (
          <div className="space-y-2 rounded-xl border border-destructive/40 p-4">
            <p role="alert" className="text-sm text-destructive">Impossible de charger vos commerces.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => {
              setCatalogueStatus("loading");
              setCatalogueRetry(value => value + 1);
            }}>Réessayer</Button>
          </div>
        ) : businesses.length === 0 ? (
          <div className="bg-muted/50 rounded-xl p-6 text-center">
            <p className="text-sm text-muted-foreground">
              Vous devez d'abord revendiquer une entreprise pour créer une campagne.
            </p>
          </div>
        ) : (
          <>
            {businesses.length > 1 && (
              <div>
                <Label className="text-xs">Entreprise</Label>
                <Select
                  value={activeBusinessId || ""}
                  disabled={submitting}
                  onValueChange={(id) => {
                    if (createPending.current || id === activeBusinessId || !businesses.some((business) => business.id === id)) return;
                    setBudgetInvalid(false);
                    setCityInvalid(false);
                    setActiveBusinessId(id);
                    saveMerchantBusinessId(ownerId, id);
                  }}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {businesses.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="flex items-center justify-between">
              <h2 className="font-heading font-bold text-base">Mes campagnes</h2>
              <Dialog open={open} onOpenChange={setOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" disabled={!activeBusinessId || submitting}>
                    <Plus size={14} className="mr-1" /> Nouvelle
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Nouvelle campagne</DialogTitle>
                    <DialogDescription>Créez un brouillon sans paiement ni publication.</DialogDescription>
                  </DialogHeader>
                  <div className="space-y-3">
                    <div>
                      <Label htmlFor="headline">Titre</Label>
                      <Input
                        id="headline"
                        value={form.headline}
                        onChange={(e) =>
                          setForm({ ...form, headline: e.target.value })
                        }
                        placeholder="Ex: Promo printemps -20%"
                      />
                    </div>
                    <div>
                      <Label htmlFor="desc">Description</Label>
                      <Textarea
                        id="desc"
                        value={form.description}
                        onChange={(e) =>
                          setForm({ ...form, description: e.target.value })
                        }
                        rows={2}
                      />
                    </div>
                    <div>
                      <Label htmlFor="sponsored-placement">Emplacement</Label>
                      <Select
                        value={form.placement}
                        onValueChange={(placement) => {
                          if (isSponsoredDraftPlacement(placement)) setForm({ ...form, placement });
                        }}
                      >
                        <SelectTrigger id="sponsored-placement" aria-describedby="sponsored-placement-help">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {SPONSORED_DRAFT_PLACEMENTS.map(placement => (
                            <SelectItem key={placement} value={placement}>
                              {placement === "all" ? "Tous les emplacements disponibles" : SPONSORED_PLACEMENT_LABELS[placement]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p id="sponsored-placement-help" className="mt-1 text-xs text-muted-foreground">
                        Emplacements disponibles après révision : accueil, pages de ville et pages de catégorie.
                      </p>
                    </div>
                    <div>
                      <Label htmlFor="city">Ville cible (optionnel)</Label>
                      <Input
                        id="city"
                        value={form.target_city}
                        aria-invalid={cityInvalid}
                        aria-describedby={cityInvalid ? "target-city-error" : undefined}
                        onChange={(e) => {
                          setForm({ ...form, target_city: e.target.value });
                          setCityInvalid(false);
                        }}
                        placeholder="Ex: Montréal"
                      />
                      {cityInvalid && (
                        <p id="target-city-error" role="alert" className="text-xs text-destructive mt-1">
                          {homeCityConflict
                            ? "L’accueil n’est pas ciblé par ville. Effacez la ville cible ou choisissez un autre emplacement."
                            : "Indiquez un nom de ville valide ou laissez le champ vide."}
                        </p>
                      )}
                    </div>
                    <div>
                      <Label htmlFor="budget">Budget quotidien CAD (optionnel)</Label>
                      <Input
                        id="budget"
                        inputMode="decimal"
                        value={form.dailyBudget}
                        aria-invalid={budgetInvalid}
                        aria-describedby={budgetInvalid ? "budget-help budget-error" : "budget-help"}
                        onChange={(e) => {
                          setForm({ ...form, dailyBudget: e.target.value });
                          setBudgetInvalid(false);
                        }}
                        placeholder="12,50"
                      />
                      <p id="budget-help" className="text-[11px] text-muted-foreground mt-1">
                        Indicatif. Aucun prélèvement automatique pour le moment.
                      </p>
                      {budgetInvalid && (
                        <p id="budget-error" role="alert" className="text-xs text-destructive mt-1">
                          {sponsoredBudgetError}
                        </p>
                      )}
                    </div>
                    <Button
                      className="w-full"
                      onClick={handleCreate}
                      disabled={submitting}
                    >
                      {submitting ? "Création..." : "Créer le brouillon"}
                    </Button>
                  </div>
                </DialogContent>
              </Dialog>
            </div>

            {loading ? (
              <p role="status" className="text-sm text-muted-foreground">Chargement des campagnes…</p>
            ) : campaignError ? (
              <div className="space-y-2 rounded-xl border border-destructive/40 p-4">
                <p role="alert" className="text-sm text-destructive">Impossible de charger les campagnes.</p>
                <Button type="button" size="sm" variant="outline" onClick={() => void refreshCampaigns()}>
                  Réessayer
                </Button>
              </div>
            ) : campaigns.length === 0 ? (
              <div className="bg-muted/50 rounded-xl p-8 text-center">
                <Sparkles size={28} className="mx-auto text-primary mb-3" />
                <p className="font-heading font-bold text-sm mb-1">
                  Aucune campagne pour le moment
                </p>
                <p className="text-xs text-muted-foreground">
                  Créez un brouillon, soumettez-le pour révision, et notre équipe
                  l'examinera sous 1-2 jours ouvrables.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {campaigns.map((c) => (
                  <CampaignCard
                    key={c.id}
                    campaign={c}
                    onSubmit={() => submitForReview(c.id)}
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>
      <MerchantBottomNav />
    </div>
  );
};

const CampaignCard = ({
  campaign,
  onSubmit,
}: {
  campaign: SponsoredCampaign;
  onSubmit: () => Promise<void>;
}) => {
  const [range, setRange] = useState<SponsoredMetricsRange>("all");
  const metrics = useSponsoredCampaignMetrics(campaign.id, range);
  const [acting, setActing] = useState(false);
  const status = campaign.status as SponsoredStatus;
  const isRejected = status === "rejected";
  const supportedPlacement = isSponsoredDraftPlacement(campaign.placement);

  const submit = async () => {
    setActing(true);
    try {
      await onSubmit();
    } catch (error) {
      toast({
        title: "Impossible de soumettre la campagne",
        description: error instanceof Error ? error.message : "Veuillez réessayer.",
        variant: "destructive",
      });
    } finally {
      setActing(false);
    }
  };

  const RANGES: { key: SponsoredMetricsRange; label: string }[] = [
    { key: "7d", label: "7 j" },
    { key: "30d", label: "30 j" },
    { key: "all", label: "Tout" },
  ];

  const trendPct = (
    current: number,
    previous?: number,
  ): number | "new" | null => {
    if (previous === undefined || previous === null) return null;
    if (previous === 0) return current > 0 ? "new" : null;
    return ((current - previous) / previous) * 100;
  };

  const handleExport = () => {
    if (metrics.loading || metrics.error) return;
    const safeTitle = (campaign.headline || "campagne")
      .toString()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "campagne";
    const rows: string[][] = [
      ["Campagne", campaign.headline || ""],
      ["Période", SPONSORED_RANGE_LABELS[range]],
      ["Statut", SPONSORED_STATUS_LABELS[status]],
      [],
      ["Métrique", "Valeur"],
      ["Impressions", String(metrics.impressions)],
      ["Clics", String(metrics.clicks)],
      ["CTR", formatCtr(metrics.impressions, metrics.clicks)],
      [],
      ["Emplacement", "Impressions", "Clics", "CTR"],
      ...metrics.byPlacement.map((p) => [
        SPONSORED_PLACEMENT_LABELS[p.placement as SponsoredPlacement] ?? p.placement,
        String(p.impressions),
        String(p.clicks),
        formatCtr(p.impressions, p.clicks),
      ]),
      [],
      ["Date", "Impressions", "Clics"],
      ...metrics.byDay.map((d) => [d.day, String(d.impressions), String(d.clicks)]),
    ];
    downloadCsv(`sponsored-${safeTitle}-${range}.csv`, rows);
  };

  return (
    <div className="bg-card border border-border rounded-xl p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-heading font-bold text-sm truncate">
            {campaign.headline || "Campagne sans titre"}
          </p>
          <p className="text-xs text-muted-foreground">
            {SPONSORED_PLACEMENT_LABELS[campaign.placement as SponsoredPlacement]}
            {campaign.target_city ? ` · ${campaign.target_city}` : ""}
          </p>
        </div>
        <Badge variant="secondary" className={STATUS_VARIANTS[status]}>
          {SPONSORED_STATUS_LABELS[status]}
        </Badge>
      </div>

      <div className="flex items-center justify-between gap-2 mt-3">
        <div className="flex gap-1" role="tablist" aria-label="Période">
          {RANGES.map((r) => (
            <button
              key={r.key}
              onClick={() => setRange(r.key)}
              className={`text-[11px] px-2 py-0.5 rounded-full border ${
                range === r.key
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-card text-muted-foreground border-border"
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
        <span className="text-[10px] text-muted-foreground">
          {SPONSORED_RANGE_LABELS[range]}
        </span>
      </div>

      {metrics.loading ? (
        <p role="status" className="mt-3 text-sm text-muted-foreground">Chargement des statistiques…</p>
      ) : metrics.error ? (
        <div className="mt-3 space-y-2">
          <p role="alert" className="text-sm text-destructive">
            {metrics.error === "limit"
              ? range === "7d"
                ? "Cette période contient trop d’événements pour afficher des totaux fiables."
                : "Trop d’événements pour afficher des totaux fiables. Choisissez une période plus courte."
              : "Impossible de charger les statistiques de cette campagne."}
          </p>
          {metrics.error !== "limit" && <Button size="sm" variant="outline" onClick={metrics.refresh}>Réessayer</Button>}
        </div>
      ) : (
        <>
          {metrics.comparisonUnavailable && (
            <div className="mt-3 space-y-1">
              <p className="text-xs text-muted-foreground">Comparaison avec la période précédente indisponible.</p>
              <Button size="sm" variant="ghost" onClick={metrics.refresh}>Réessayer la comparaison</Button>
            </div>
          )}
          <div className="grid grid-cols-3 gap-2 mt-2 text-center">
            <Metric
              label="Impressions"
              value={metrics.impressions}
              trend={trendPct(metrics.impressions, metrics.previous?.impressions)}
            />
            <Metric
              label="Clics"
              value={metrics.clicks}
              trend={trendPct(metrics.clicks, metrics.previous?.clicks)}
            />
            <Metric
              label="CTR"
              value={formatCtr(metrics.impressions, metrics.clicks)}
              tooltip="CTR = clics ÷ impressions. Indique le pourcentage d'utilisateurs qui ont cliqué après avoir vu votre annonce."
            />
          </div>

          <div className="flex justify-end mt-2">
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-[11px] text-muted-foreground"
              onClick={handleExport}
              disabled={metrics.impressions === 0 && metrics.clicks === 0}
            >
              <Download size={12} className="mr-1" /> Exporter CSV
            </Button>
          </div>

          <div className="mt-3">
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">
              Par emplacement
            </p>
            {metrics.byPlacement.length === 0 ? (
              <p className="text-xs text-muted-foreground bg-muted/40 rounded px-2 py-1.5">
                Aucun événement sur cette période.
              </p>
            ) : (
              <div className="space-y-1">
                {metrics.byPlacement.map((p) => (
                  <div
                    key={p.placement}
                    className="flex items-center justify-between text-xs bg-muted/40 rounded px-2 py-1"
                  >
                    <span className="truncate">
                      {SPONSORED_PLACEMENT_LABELS[
                        p.placement as SponsoredPlacement
                      ] ?? p.placement}
                    </span>
                    <span className="text-muted-foreground tabular-nums">
                      {p.impressions} imp · {p.clicks} clic ·{" "}
                      {formatCtr(p.impressions, p.clicks)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-3">
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">
              Activité par jour
            </p>
            {metrics.byDay.length === 0 ? (
              <p className="text-xs text-muted-foreground bg-muted/40 rounded px-2 py-1.5">
                Aucune activité sur cette période.
              </p>
            ) : (
              <DayActivityBars data={metrics.byDay} />
            )}
          </div>
        </>
      )}

      {isRejected && campaign.admin_note && (
        <div className="mt-3 rounded-lg border border-destructive/30 bg-destructive/10 p-3">
          <p className="text-xs font-bold text-destructive mb-1">
            Campagne rejetée
          </p>
          <p className="text-xs text-destructive/90">{campaign.admin_note}</p>
        </div>
      )}
      {!isRejected && campaign.admin_note && (
        <p className="text-xs text-muted-foreground mt-2 bg-muted/50 rounded p-2">
          Note admin: {campaign.admin_note}
        </p>
      )}

      <div className="flex gap-2 mt-3">
        {!supportedPlacement && (
          <p className="text-xs text-muted-foreground">
            Cet emplacement n’est plus diffusé. Pour soumettre une annonce à la révision,
            créez un nouveau brouillon avec un emplacement disponible.
          </p>
        )}
        {supportedPlacement && (status === "draft" || status === "paused") && (
          <Button
            size="sm"
            variant="outline"
            className="flex-1"
            onClick={submit}
            disabled={acting}
          >
            <Send size={14} className="mr-1" /> {status === "paused" ? "Resoumettre" : "Soumettre"}
          </Button>
        )}
        {status === "pending_review" && (
          <Button size="sm" variant="outline" className="flex-1" disabled>
            En attente de révision
          </Button>
        )}
        {status === "approved" && (
          <p className="text-xs text-muted-foreground">
            L’équipe QMAPS peut mettre cette campagne en pause.
          </p>
        )}
      </div>
    </div>
  );
};

const Metric = ({
  label,
  value,
  trend,
  tooltip,
}: {
  label: string;
  value: number | string;
  trend?: number | "new" | null;
  tooltip?: string;
}) => {
  const isNew = trend === "new";
  const numericTrend = typeof trend === "number" ? trend : null;
  const TrendIcon = isNew
    ? TrendingUp
    : numericTrend === null
      ? null
      : numericTrend > 0
        ? TrendingUp
        : numericTrend < 0
          ? TrendingDown
          : Minus;
  const trendClass = isNew
    ? "text-emerald-600 dark:text-emerald-400"
    : numericTrend === null
      ? "text-muted-foreground"
      : numericTrend > 0
        ? "text-emerald-600 dark:text-emerald-400"
        : numericTrend < 0
          ? "text-destructive"
          : "text-muted-foreground";
  return (
    <div>
      <p className="font-heading text-base font-bold">{value}</p>
      <p className="text-[10px] text-muted-foreground uppercase tracking-wide flex items-center justify-center gap-1">
        {label}
        {tooltip && (
          <TooltipProvider delayDuration={150}>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={`À propos de ${label}`}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <Info size={10} />
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-[220px] text-xs">
                {tooltip}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
      </p>
      {TrendIcon && (
        <p
          className={`text-[10px] mt-0.5 flex items-center justify-center gap-0.5 tabular-nums ${trendClass}`}
        >
          <TrendIcon size={10} />
          {isNew
            ? "nouveau"
            : `${numericTrend! > 0 ? "+" : ""}${numericTrend!.toFixed(0)}%`}
        </p>
      )}
    </div>
  );
};

const DayActivityBars = ({
  data,
}: {
  data: Array<{ day: string; impressions: number; clicks: number }>;
}) => {
  const max = Math.max(1, ...data.map((d) => d.impressions));
  return (
    <div className="space-y-1">
      {data.map((d) => {
        const pct = (d.impressions / max) * 100;
        return (
          <div key={d.day} className="flex items-center gap-2 text-[11px]">
            <span className="w-14 shrink-0 text-muted-foreground tabular-nums">
              {formatDayLabel(d.day)}
            </span>
            <div className="flex-1 h-2 rounded bg-muted overflow-hidden">
              <div
                className="h-full bg-primary"
                style={{ width: `${pct}%` }}
                aria-hidden
              />
            </div>
            <span className="w-20 shrink-0 text-right text-muted-foreground tabular-nums">
              {d.impressions} / {d.clicks}
            </span>
          </div>
        );
      })}
    </div>
  );
};

export default MerchantSponsored;
