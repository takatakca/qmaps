import { useEffect, useMemo, useRef, useState } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { useAdminReviewModeration } from "@/hooks/useAdminReviewModeration";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { isOneOf } from "@/lib/errors";
import { supabase } from "@/integrations/supabase/client";
import {
  formatRiskLevelAdmin,
  riskLevelTone,
  humanSignalType,
  asReviewSeverity,
  asReviewSignalType,
  type ReviewRiskLevel,
  type ReviewModerationStatus,
} from "@/lib/reviewTrust";

const riskOptions: Array<ReviewRiskLevel | "all"> = ["all", "low", "medium", "high", "critical"];
const statusOptions: Array<ReviewModerationStatus | "all"> = [
  "all", "visible", "needs_review", "hidden", "trusted", "dismissed", "restored",
];

interface AuditRow {
  id: string;
  action: string;
  reason: string | null;
  previous_status: string | null;
  new_status: string | null;
  created_at: string;
}

const AdminReviewModeration = () => {
  const [riskLevel, setRiskLevel] = useState<ReviewRiskLevel | "all">("all");
  const [status, setStatus] = useState<ReviewModerationStatus | "all">("all");
  const [search, setSearch] = useState("");
  const { items, loading, queueUnavailable, refresh, updateStatus, recompute, addNote } = useAdminReviewModeration({
    riskLevel,
    status,
  });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [audit, setAudit] = useState<Record<string, AuditRow[]>>({});
  const [auditRevision, setAuditRevision] = useState(0);
  const [noteStates, setNoteStates] = useState<Record<string, "saving" | "saved" | "error">>({});
  const noteSaves = useRef(new Set<string>());
  const [recalculationStates, setRecalculationStates] = useState<
    Record<string, "pending" | "calculated" | "unconfirmed" | "audit-unconfirmed">
  >({});
  const recalculations = useRef(new Set<string>());

  // Hide-reason dialog state
  const [hideTarget, setHideTarget] = useState<string | null>(null);
  const [hideReason, setHideReason] = useState("");
  const [restoreTarget, setRestoreTarget] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((it) => {
      return (
        (it.review.body ?? "").toLowerCase().includes(q) ||
        (it.business?.name ?? "").toLowerCase().includes(q) ||
        (it.business?.city ?? "").toLowerCase().includes(q)
      );
    });
  }, [items, search]);

  const auditReviewIds = filtered.map(({ review }) => review.id).join(",");
  // Keep the prior audit visible if reloading it fails.
  useEffect(() => {
    if (!auditReviewIds) return;
    let cancelled = false;
    void (async () => {
      const ids = auditReviewIds.split(",");
      const { data, error } = await supabase
        .from("review_moderation_actions")
        .select("id, review_id, action, reason, previous_status, new_status, created_at")
        .in("review_id", ids)
        .order("created_at", { ascending: false })
        .limit(200);
      if (cancelled || error) return;
      const map: Record<string, AuditRow[]> = {};
      for (const row of (data ?? [])) {
        if (!map[row.review_id]) map[row.review_id] = [];
        map[row.review_id].push(row);
      }
      setAudit(map);
    })().catch(() => { /* History is not confirmed by a failed read. */ });
    return () => { cancelled = true; };
  }, [auditReviewIds, auditRevision]);

  const saveNote = async (reviewId: string) => {
    const draft = notes[reviewId]?.trim();
    if (!draft || noteSaves.current.has(reviewId)) return;
    noteSaves.current.add(reviewId);
    setNoteStates(current => ({ ...current, [reviewId]: "saving" }));
    try {
      await addNote(reviewId, draft);
      setNotes(current => ({ ...current, [reviewId]: "" }));
      setNoteStates(current => ({ ...current, [reviewId]: "saved" }));
    } catch {
      setNoteStates(current => ({ ...current, [reviewId]: "error" }));
    } finally {
      noteSaves.current.delete(reviewId);
      setAuditRevision(current => current + 1);
    }
  };

  const recalculate = async (reviewId: string) => {
    if (recalculations.current.has(reviewId)) return;
    recalculations.current.add(reviewId);
    setRecalculationStates(current => ({ ...current, [reviewId]: "pending" }));
    try {
      const auditConfirmed = await recompute(reviewId);
      setRecalculationStates(current => ({ ...current, [reviewId]: auditConfirmed ? "calculated" : "audit-unconfirmed" }));
      setAuditRevision(current => current + 1);
    } catch {
      setRecalculationStates(current => ({ ...current, [reviewId]: "unconfirmed" }));
    } finally {
      recalculations.current.delete(reviewId);
    }
  };

  const confirmHide = async () => {
    if (!hideTarget) return;
    const reason = hideReason.trim();
    if (!reason) return;
    await updateStatus(hideTarget, "hidden", "hide_review", reason);
    setHideTarget(null);
    setHideReason("");
  };

  const confirmRestore = async () => {
    if (!restoreTarget) return;
    await updateStatus(restoreTarget, "restored", "restore_review");
    setRestoreTarget(null);
  };

  return (
    <AdminLayout title="Sécurité des avis">
      <div className="rounded-lg border border-border bg-card p-3 mb-4">
        <p className="text-xs text-muted-foreground">
          Le score de risque est une aide à la modération, pas une preuve. Ne supprimez pas
          un avis uniquement parce qu'il est négatif. Appuyez vos décisions sur des preuves
          et la politique de la plateforme.
        </p>
      </div>

      <div className="flex flex-wrap gap-3 mb-4">
        <Select value={riskLevel} onValueChange={(value) => {
          if (isOneOf(value, riskOptions)) setRiskLevel(value);
        }}>
          <SelectTrigger className="w-44"><SelectValue placeholder="Niveau de risque" /></SelectTrigger>
          <SelectContent>
            {riskOptions.map((r) => (<SelectItem key={r} value={r}>{r === "all" ? "Tous niveaux" : r}</SelectItem>))}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(value) => {
          if (isOneOf(value, statusOptions)) setStatus(value);
        }}>
          <SelectTrigger className="w-44"><SelectValue placeholder="Statut" /></SelectTrigger>
          <SelectContent>
            {statusOptions.map((s) => (<SelectItem key={s} value={s}>{s === "all" ? "Tous statuts" : s}</SelectItem>))}
          </SelectContent>
        </Select>
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Rechercher commerce ou texte d'avis…"
          className="flex-1 min-w-[220px]"
        />
      </div>

      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">Chargement…</p>
      ) : queueUnavailable ? (
        <div className="space-y-2 rounded-lg border p-4">
          <p role="alert" className="text-sm">Impossible de charger les avis pour la modération.</p>
          <Button type="button" variant="outline" onClick={refresh}>Réessayer de charger les avis</Button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-8 text-center">
          <p className="text-sm font-medium text-foreground">
            {search.trim() ? "Aucun résultat pour cette recherche." : "Aucun avis à examiner pour ces filtres."}
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {filtered.map(({ trust, review, business, user, signals }) => (
            <li key={review.id} className="rounded-lg border border-border bg-card p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant={riskLevelTone(asReviewSeverity(trust?.risk_level))}>
                      {formatRiskLevelAdmin(asReviewSeverity(trust?.risk_level))} · {Math.round(Number(trust?.risk_score ?? 0))}
                    </Badge>
                    <Badge variant="outline">{trust?.status ?? "visible"}</Badge>
                    <span className="text-xs text-muted-foreground">
                      {business?.name ?? "—"} {business?.city ? `· ${business.city}` : ""}
                    </span>
                  </div>
                  <p className="text-sm mt-2 whitespace-pre-wrap break-words">{review.body || <em className="text-muted-foreground">(aucun texte)</em>}</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Note {review.rating}/5 · {user?.display_name ?? review.user_id.slice(0, 8)}
                  </p>
                </div>
              </div>

              {signals.length > 0 && (
                <div className="mt-3 space-y-1">
                  <p className="text-xs font-semibold text-muted-foreground">Signaux</p>
                  <ul className="text-xs space-y-1">
                    {signals.map((signal) => (
                      <li key={signal.id}>
                        <span className="font-medium">{(() => {
                          const kind = asReviewSignalType(signal.signal_type);
                          return kind ? humanSignalType(kind) : signal.signal_type;
                        })()}</span>
                        <span className="text-muted-foreground"> · {signal.severity} · {signal.explanation}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {audit[review.id] && audit[review.id].length > 0 && (
                <div className="mt-3 space-y-1">
                  <p className="text-xs font-semibold text-muted-foreground">Historique de modération</p>
                  <ul className="text-xs space-y-1 max-h-40 overflow-y-auto">
                    {audit[review.id].map((a) => (
                      <li key={a.id} className="text-muted-foreground">
                        <span className="font-mono text-[10px]">
                          {new Date(a.created_at).toLocaleString("fr-CA")}
                        </span>{" "}
                        · <span className="font-medium text-foreground">{a.action}</span>
                        {a.previous_status && a.new_status ? ` (${a.previous_status} → ${a.new_status})` : ""}
                        {a.reason ? ` — ${a.reason}` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex flex-wrap gap-2 mt-3">
                <Button size="sm" variant="outline" onClick={() => updateStatus(review.id, "trusted", "mark_trusted")}>Marquer fiable</Button>
                <Button size="sm" variant="outline" onClick={() => updateStatus(review.id, "needs_review", "mark_needs_review")}>À revoir</Button>
                <Button size="sm" variant="outline" onClick={() => updateStatus(review.id, "dismissed", "dismiss_flags")}>Ignorer signaux</Button>
                <Button size="sm" variant="destructive" onClick={() => { setHideTarget(review.id); setHideReason(""); }}>Masquer</Button>
                <Button size="sm" variant="secondary" onClick={() => setRestoreTarget(review.id)}>Restaurer</Button>
                <Button type="button" size="sm" variant="outline" disabled={recalculationStates[review.id] === "pending"}
                  onClick={() => void recalculate(review.id)}>
                  {recalculationStates[review.id] === "pending" ? "Recalcul en cours…" : "Recalculer"}
                </Button>
              </div>
              {recalculationStates[review.id] === "unconfirmed" && (
                <p role="alert" className="mt-2 text-sm text-destructive">Le recalcul de cet avis n’a pas été confirmé.</p>
              )}
              {recalculationStates[review.id] === "audit-unconfirmed" && (
                <p role="alert" className="mt-2 text-sm text-destructive">Analyse calculée, mais l’inscription dans l’historique n’a pas été confirmée.</p>
              )}
              {recalculationStates[review.id] === "calculated" && <p role="status" className="mt-2 text-sm">Analyse calculée.</p>}

              <div className="mt-3 space-y-2">
                <div className="flex gap-2">
                  <Textarea
                    aria-label="Note interne pour cet avis"
                    placeholder="Note interne…"
                    value={notes[review.id] ?? ""}
                    onChange={(e) => {
                      const draft = e.target.value;
                      setNotes(current => ({ ...current, [review.id]: draft }));
                      setNoteStates(({ [review.id]: _previous, ...current }) => current);
                    }}
                    disabled={noteStates[review.id] === "saving"}
                    rows={2}
                    className="flex-1"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={noteStates[review.id] === "saving" || !notes[review.id]?.trim()}
                    onClick={() => void saveNote(review.id)}
                  >
                    {noteStates[review.id] === "saving" ? "Enregistrement…" : "Ajouter"}
                  </Button>
                </div>
                {noteStates[review.id] === "error" && (
                  <p role="alert" className="text-sm text-destructive">L’enregistrement de la note n’a pas été confirmé. Vérifiez l’historique avant de réessayer.</p>
                )}
                {noteStates[review.id] === "saved" && <p role="status" className="text-sm">Note enregistrée.</p>}
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* Hide review confirmation — requires reason */}
      <AlertDialog open={!!hideTarget} onOpenChange={(o) => { if (!o) setHideTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Masquer cet avis ?</AlertDialogTitle>
            <AlertDialogDescription>
              Cette action retire l'avis de l'affichage public. L'auteur peut toujours le voir.
              Une raison est obligatoire et sera enregistrée dans l'historique d'audit.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Textarea
            value={hideReason}
            onChange={(e) => setHideReason(e.target.value)}
            placeholder="Raison du masquage (obligatoire)…"
            rows={3}
            className="mt-2"
          />
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={!hideReason.trim()}
              onClick={(e) => { e.preventDefault(); void confirmHide(); }}
            >
              Masquer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Restore confirmation */}
      <AlertDialog open={!!restoreTarget} onOpenChange={(o) => { if (!o) setRestoreTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restaurer cet avis ?</AlertDialogTitle>
            <AlertDialogDescription>
              L'avis redeviendra public. L'action sera enregistrée dans l'historique d'audit.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); void confirmRestore(); }}>
              Restaurer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminLayout>
  );
};

export default AdminReviewModeration;
