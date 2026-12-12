import { useEffect, useMemo, useRef, useState } from "react";
import { Info } from "lucide-react";
import AdminLayout from "@/components/admin/AdminLayout";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { toast } from "@/hooks/use-toast";
import {
  isSponsoredDraftPlacement,
  isSponsoredPlacement,
  isSponsoredStatus,
  SPONSORED_PLACEMENT_LABELS,
  SPONSORED_RANGE_LABELS,
  SPONSORED_STATUS_LABELS,
  formatCtr,
  type SponsoredPlacement,
  type SponsoredStatus,
} from "@/lib/sponsored";
import { useAuth } from "@/hooks/useAuth";
import { useSponsoredCampaignMetrics } from "@/hooks/useSponsoredCampaigns";

interface Row {
  id: string;
  business_id: string;
  user_id: string;
  status: SponsoredStatus;
  placement: SponsoredPlacement;
  headline: string | null;
  description: string | null;
  target_city: string | null;
  target_category_id: string | null;
  daily_budget_cents: number | null;
  starts_at: string | null;
  ends_at: string | null;
  admin_note: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  created_at: string;
  updated_at: string;
  business: { id: string; name: string; city: string; is_active: boolean; is_claimed: boolean } | null;
}

function approvalBlock(row: Row): string | null {
  if (!isSponsoredDraftPlacement(row.placement))
    return "Cet emplacement historique n’est pas diffusé. L’approbation est indisponible.";
  const business = row.business;
  if (!business || business.id !== row.business_id || typeof business.is_active !== "boolean" || typeof business.is_claimed !== "boolean")
    return "L’état de la fiche n’a pas été confirmé. L’approbation est indisponible.";
  if (!business.is_active) return "Ce commerce est masqué. L’approbation est indisponible.";
  if (!business.is_claimed) return "Ce commerce n’est pas revendiqué. L’approbation est indisponible.";
  return null;
}
const hasRevision = (row: Row) => typeof row.updated_at === "string" && row.updated_at.length > 0;

type CampaignFilter = SponsoredStatus | "all";
type CampaignCursor = Pick<Row, "created_at" | "id">;
type CampaignScope = { filter: CampaignFilter; attempt: number; after: CampaignCursor | null };
type CampaignRead = { scope: CampaignScope; rows: Row[] | null; next: CampaignCursor | null };

const PAGE_SIZE = 100;
const CAMPAIGN_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const CAMPAIGN_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function campaignCursor({ id, created_at }: CampaignCursor): CampaignCursor {
  if (typeof id !== "string" || id.length !== 36 || !CAMPAIGN_ID.test(id) ||
      typeof created_at !== "string" || created_at.trim() !== created_at ||
      !CAMPAIGN_DATE.test(created_at) || !Number.isFinite(Date.parse(created_at))) {
    throw new Error("Curseur des campagnes non confirmé");
  }
  return { id, created_at };
}

const AdminSponsored = () => {
  const { user } = useAuth();
  return user ? <SponsoredForModerator key={user.id} reviewer={user.id} /> : <AdminLayout title="Sponsorisé">{null}</AdminLayout>;
};

function SponsoredForModerator({ reviewer }: { reviewer: string }) {
  const [filter, setFilter] = useState<CampaignFilter>("pending_review");
  const [pages, setPages] = useState<(CampaignCursor | null)[]>([null]);
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<CampaignRead | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [working, setWorking] = useState<string | null>(null);
  const deciding = useRef(false);
  const active = useRef(false);
  const after = pages[pages.length - 1];
  const scope = useMemo<CampaignScope>(() => ({ filter, attempt, after }), [filter, attempt, after]);
  const current = read?.scope === scope ? read : null;
  const next = current?.next;

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        let query = supabase.from("sponsored_campaigns").select(`*, business:businesses(id, name, city, is_active, is_claimed)`)
          .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(PAGE_SIZE + 1);
        if (scope.filter !== "all") query = query.eq("status", scope.filter);
        if (scope.after) {
          const { id, created_at: date } = scope.after;
          query = query.or(`created_at.lt.${date},and(created_at.eq.${date},id.lt.${id})`);
        }
        const { data, error } = await query;
        if (cancelled) return;
        if (error || !Array.isArray(data) || data.length > PAGE_SIZE + 1) throw new Error("Liste des campagnes non confirmée");
        const next = data.length > PAGE_SIZE ? campaignCursor(data[PAGE_SIZE - 1]) : null;
        const rows = data.slice(0, PAGE_SIZE).flatMap((row) => {
          if (!isSponsoredStatus(row.status) || !isSponsoredPlacement(row.placement)) return [];
          // Campaign moderation may still be required when the related listing is not readable.
          return [{ ...row, status: row.status, placement: row.placement, business: row.business ?? null }];
        });
        setRead({ scope, rows, next });
      } catch {
        if (!cancelled) setRead({ scope, rows: null, next: null });
      }
    })();
    return () => { cancelled = true; };
  }, [scope]);

  const updateStatus = async (row: Row, status: SponsoredStatus) => {
    if (deciding.current || !hasRevision(row) || status === row.status || (status === "approved" && approvalBlock(row))) return;
    const { id } = row;
    const draftNote = notes[id];
    const rejectionNote = (draftNote ?? row.admin_note ?? "").trim();
    if (status === "rejected" && !rejectionNote) {
      toast({
        title: "Note requise",
        description: "Ajoutez une note expliquant le rejet avant de rejeter la campagne.",
        variant: "destructive",
      });
      return;
    }
    const patch: {
      status: SponsoredStatus;
      reviewed_at: string;
      reviewed_by: string | null;
      admin_note?: string | null;
    } = {
      status,
      reviewed_at: new Date().toISOString(),
      reviewed_by: reviewer,
    };
    if (status === "rejected") patch.admin_note = rejectionNote;
    else if (draftNote !== undefined) patch.admin_note = draftNote.trim() ? draftNote : null;
    const expectedNote = patch.admin_note === undefined ? row.admin_note ?? null : patch.admin_note;
    deciding.current = true;
    setWorking(row.id);
    try {
      const { data, error } = await supabase
        .from("sponsored_campaigns")
        .update(patch)
        .eq("id", id)
        .eq("status", row.status)
        .eq("updated_at", row.updated_at)
        .select("id,status,reviewed_by,admin_note")
        .maybeSingle();
      if (error || data?.id !== id || data.status !== status || data.reviewed_by !== reviewer || data.admin_note !== expectedNote)
        throw new Error("Décision non confirmée");
    } catch {
      if (!active.current) return;
      toast({
        title: "Décision non confirmée",
        description: "La liste est relue sans rejouer la décision. Votre note est conservée.",
        variant: "destructive",
      });
      setAttempt(value => value + 1);
      return;
    } finally {
      deciding.current = false;
      if (active.current) setWorking(null);
    }
    if (!active.current) return;
    if (draftNote !== undefined) {
      setNotes(current => {
        if (current[id] !== draftNote) return current;
        const next = { ...current };
        delete next[id];
        return next;
      });
    }
    const title = `Campagne ${SPONSORED_STATUS_LABELS[status].toLowerCase()}`;
    toast(patch.admin_note === null && row.admin_note !== null ? { title, description: "Note administrative effacée." } : { title });
    setAttempt(value => value + 1);
  };

  const FILTERS: (SponsoredStatus | "all")[] = [
    "pending_review",
    "approved",
    "rejected",
    "paused",
    "ended",
    "draft",
    "all",
  ];

  return (
    <AdminLayout title="Sponsorisé">
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <Button
              key={f}
              size="sm"
              variant={filter === f ? "default" : "outline"}
              onClick={() => { setFilter(f); setPages([null]); }}
            >
              {f === "all" ? "Toutes" : SPONSORED_STATUS_LABELS[f]}
            </Button>
          ))}
        </div>

        {!current ? (
          <p role="status" className="text-sm text-muted-foreground">Chargement...</p>
        ) : current.rows === null ? (
          <div className="space-y-2">
            <p role="alert">Impossible de charger les campagnes.</p>
            <Button type="button" variant="outline" onClick={() => setAttempt(value => value + 1)}>Réessayer</Button>
          </div>
        ) : current.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucune campagne.</p>
        ) : (
          <div className="space-y-3">
            {current.rows.map((r) => {
              const blocked = approvalBlock(r);
              const revisionKnown = hasRevision(r);
              return <div key={r.id} aria-busy={working === r.id} className="bg-card border border-border rounded-lg p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-heading font-bold text-base">
                      {r.headline || "Sans titre"}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {r.business ? (
                        <>{r.business.name}{r.business.city ? ` · ${r.business.city}` : ""}</>
                      ) : (
                        <>Fiche du commerce non visible · <span className="break-all font-mono">{r.business_id}</span></>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">
                      Owner: {r.user_id.slice(0, 8)}... · Placement:{" "}
                      {SPONSORED_PLACEMENT_LABELS[r.placement]}
                      {r.target_city ? ` · Ville: ${r.target_city}` : ""}
                      {r.daily_budget_cents
                        ? ` · Budget: ${(r.daily_budget_cents / 100).toFixed(2)} $/jour`
                        : ""}
                    </p>
                    {blocked && <p className="text-xs text-muted-foreground mt-2">{blocked}</p>}
                    {!revisionKnown && <p className="text-xs text-muted-foreground mt-2">La version de la campagne n’est pas confirmée.</p>}
                    {r.description && (
                      <p className="text-sm mt-2">{r.description}</p>
                    )}
                    {r.reviewed_at && (
                      <p className="text-[11px] text-muted-foreground mt-2">
                        Révisée le {new Date(r.reviewed_at).toLocaleString("fr-CA")}
                        {r.reviewed_by ? ` · par ${r.reviewed_by.slice(0, 8)}...` : ""}
                      </p>
                    )}
                  </div>
                  <Badge variant="secondary">
                    {SPONSORED_STATUS_LABELS[r.status]}
                  </Badge>
                </div>

                <CampaignMetricsRow campaignId={r.id} />

                <Textarea
                  className="mt-3"
                  placeholder="Note admin (optionnel)"
                  disabled={working === r.id}
                  value={notes[r.id] ?? r.admin_note ?? ""}
                  onChange={(event) => {
                    const value = event.target.value;
                    setNotes(current => ({ ...current, [r.id]: value }));
                  }}
                  rows={2}
                />

                <div className="flex flex-wrap gap-2 mt-3">
                  <Button
                    size="sm"
                    onClick={() => updateStatus(r, "approved")}
                    disabled={working !== null || !revisionKnown || r.status === "approved" || !!blocked}
                  >
                    Approuver
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => updateStatus(r, "rejected")}
                    disabled={working !== null || !revisionKnown || r.status === "rejected"}
                  >
                    Rejeter
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => updateStatus(r, "paused")}
                    disabled={working !== null || !revisionKnown || r.status === "paused"}
                  >
                    Mettre en pause
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => updateStatus(r, "ended")}
                    disabled={working !== null || !revisionKnown || r.status === "ended"}
                  >
                    Terminer
                  </Button>
                </div>
              </div>;
            })}
          </div>
        )}
        {(pages.length > 1 || next) && (
          <nav aria-label="Pages des campagnes" className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" disabled={pages.length === 1}
              onClick={() => setPages(pages.slice(0, -1))}>Campagnes plus récentes</Button>
            <span className="text-sm text-muted-foreground">Page {pages.length}</span>
            <Button type="button" variant="outline" disabled={!next}
              onClick={() => { if (next) setPages([...pages, next]); }}>Campagnes plus anciennes</Button>
          </nav>
        )}
      </div>
    </AdminLayout>
  );
}

const CampaignMetricsRow = ({ campaignId }: { campaignId: string }) => {
  const m = useSponsoredCampaignMetrics(campaignId, "30d");
  if (m.loading) return <p role="status" className="mt-3 text-xs text-muted-foreground">Chargement des statistiques…</p>;
  if (m.error) return (
    <div className="mt-3 space-y-2">
      <p role="alert" className="text-xs text-destructive">
        {m.error === "limit"
          ? "Cette période contient trop d’événements pour afficher des totaux fiables."
          : "Impossible de charger les statistiques de cette campagne."}
      </p>
      {m.error !== "limit" && <Button size="sm" variant="outline" onClick={m.refresh}>Réessayer</Button>}
    </div>
  );
  const hasEvents = m.impressions > 0 || m.clicks > 0;
  // Compact 14-day sparkline: last 14 entries from byDay (already chronologically sorted).
  const sparkDays = m.byDay.slice(-14);
  const sparkMax = Math.max(1, ...sparkDays.map((d) => d.impressions));
  return (
    <div className="mt-3 rounded-lg bg-muted/40 p-2">
      <div className="flex items-center gap-3 text-xs flex-wrap">
        <span><b className="font-heading">{m.impressions}</b> imp</span>
        <span><b className="font-heading">{m.clicks}</b> clic</span>
        <span className="flex items-center gap-1">
          <b className="font-heading">{formatCtr(m.impressions, m.clicks)}</b> CTR
          <TooltipProvider delayDuration={150}>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="À propos du CTR"
                  className="text-muted-foreground hover:text-foreground"
                >
                  <Info size={11} />
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-[220px] text-xs">
                CTR = clics ÷ impressions.
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </span>
        <span className="text-muted-foreground">· {SPONSORED_RANGE_LABELS["30d"]}</span>
      </div>
      {!hasEvents ? (
        <p className="text-[10px] text-muted-foreground mt-1">
          Aucun événement sur cette période.
        </p>
      ) : (
        <>
          {m.byPlacement.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-2">
              {m.byPlacement.map((p) => (
                <span
                  key={p.placement}
                  className="text-[10px] px-1.5 py-0.5 rounded-full bg-card border border-border"
                >
                  {SPONSORED_PLACEMENT_LABELS[p.placement as SponsoredPlacement] ?? p.placement}: {p.impressions}/{p.clicks} · {formatCtr(p.impressions, p.clicks)}
                </span>
              ))}
            </div>
          )}
          {sparkDays.length > 0 && (
            <div
              className="flex items-end gap-[2px] h-6 mt-2"
              aria-label="Activité des 14 derniers jours"
              title={`${sparkDays.length} jour(s) avec activité`}
            >
              {sparkDays.map((d) => {
                const h = Math.max(2, Math.round((d.impressions / sparkMax) * 24));
                return (
                  <div
                    key={d.day}
                    className="w-1.5 rounded-sm bg-primary/70"
                    style={{ height: `${h}px` }}
                    title={`${d.day}: ${d.impressions} imp / ${d.clicks} clic`}
                  />
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default AdminSponsored;
