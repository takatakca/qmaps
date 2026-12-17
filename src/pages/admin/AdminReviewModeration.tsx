import { useEffect, useMemo, useRef, useState } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import {
  useAdminReviewModeration,
  type DecisionAudit,
  type FlaggedReview,
  type ModerationCursor,
  type ReviewDecisionAction,
  type ReviewDecisionIssue,
  type ReviewDecisionState,
} from "@/hooks/useAdminReviewModeration";
import { useAuth } from "@/hooks/useAuth";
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

const decisionMessage: Record<ReviewDecisionIssue["stage"], string> = {
  session: "La session administrateur n’a pas été confirmée. Aucune décision n’a été envoyée.",
  score: "Le statut de modération n’a pas été confirmé. Relisez cet avis avant toute nouvelle décision.",
  visibility: "Le statut de modération est confirmé, mais la visibilité publique n’a pas été confirmée. Relisez cet avis avant toute nouvelle décision.",
  audit: "La décision est appliquée, mais son inscription dans l’historique n’a pas été confirmée. Vérifiez son reçu sans renvoyer la décision.",
};
const decisionStatusLabel: Record<string, string> = {
  visible: "Visible", needs_review: "À revoir", hidden: "Masqué", trusted: "Fiable", dismissed: "Signaux écartés", restored: "Restauré",
};

function AdminReviewDecisionPage() {
  const [riskLevel, setRiskLevel] = useState<ReviewRiskLevel | "all">("all");
  const [status, setStatus] = useState<ReviewModerationStatus | "all">("all");
  const [search, setSearch] = useState("");
  const [pages, setPages] = useState<(ModerationCursor | null)[]>([null]);
  const { items, next, loading, queueUnavailable, refresh, updateStatus, verifyDecisionAudit, readDecisionState, recompute, addNote } =
    useAdminReviewModeration({ riskLevel, status }, pages[pages.length - 1]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [audit, setAudit] = useState<Record<string, AuditRow[]>>({});
  const [auditRevision, setAuditRevision] = useState(0);
  const [noteStates, setNoteStates] = useState<Record<string, "saving" | "saved" | "error">>({});
  const [noteReceipts, setNoteReceipts] = useState<Record<string, DecisionAudit>>({});
  const noteSaves = useRef(new Set<string>());
  const [recalculationStates, setRecalculationStates] = useState<
    Record<string, "pending" | "calculated" | "unconfirmed" | "audit-unconfirmed">
  >({});
  const recalculations = useRef(new Set<string>());

  const [confirmation, setConfirmation] = useState<{ item: FlaggedReview; action: "hide_review" | "restore_review"; reason: string } | null>(null);
  const [issues, setIssues] = useState<Record<string, ReviewDecisionIssue>>({});
  const [readbacks, setReadbacks] = useState<Record<string, ReviewDecisionState | null>>({});
  const [decisionPending, setDecisionPending] = useState(false);
  const decisionLock = useRef(false);
  const [decisionConfirmed, setDecisionConfirmed] = useState(false);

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

  const saveNote = async (reviewId: string, readOnly = false) => {
    const draft = notes[reviewId]?.trim();
    const pending = noteReceipts[reviewId];
    if (!draft || noteSaves.current.has(reviewId)) return;
    if (readOnly && !pending) return;
    noteSaves.current.add(reviewId);
    setNoteStates(current => ({ ...current, [reviewId]: "saving" }));
    try {
      let unconfirmed = pending;
      if (!readOnly) unconfirmed = (await addNote(reviewId, draft, pending)) ?? undefined;
      else if (pending && await verifyDecisionAudit(pending)) unconfirmed = undefined;
      if (unconfirmed) {
        setNoteReceipts(current => ({ ...current, [reviewId]: unconfirmed }));
        setNoteStates(current => ({ ...current, [reviewId]: "error" }));
        return;
      }
      setNoteReceipts(({ [reviewId]: _confirmed, ...current }) => current);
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

  const reloadDecision = () => {
    refresh();
    setAuditRevision(current => current + 1);
  };

  const finishDecision = (reviewId: string) => {
    setIssues(({ [reviewId]: _confirmed, ...current }) => current);
    setConfirmation(previous => previous?.item.review.id === reviewId ? null : previous);
    setDecisionConfirmed(true);
    reloadDecision();
  };

  const runDecision = async (item: FlaggedReview, action: ReviewDecisionAction, reason?: string) => {
    const id = item.review.id;
    const issue = issues[id];
    if (decisionLock.current || (issue && issue.stage !== "session") || !items.includes(item) ||
        (action === "hide_review" && !reason)) return;
    decisionLock.current = true;
    setDecisionPending(true);
    setDecisionConfirmed(false);
    try {
      const result = await updateStatus(item, action, reason);
      if (result.stage === "confirmed") finishDecision(id);
      else setIssues(current => ({ ...current, [id]: result }));
    } finally {
      decisionLock.current = false;
      setDecisionPending(false);
    }
  };

  const checkAudit = async (issue: Extract<ReviewDecisionIssue, { stage: "audit" }>) => {
    if (decisionLock.current) return;
    decisionLock.current = true;
    setDecisionPending(true);
    try {
      if (await verifyDecisionAudit(issue.expected)) finishDecision(issue.expected.review_id);
    } finally {
      decisionLock.current = false;
      setDecisionPending(false);
    }
  };

  const checkCurrentState = async (id: string) => {
    if (decisionLock.current) return;
    decisionLock.current = true;
    setDecisionPending(true);
    try {
      const state = await readDecisionState(id);
      setReadbacks(current => ({ ...current, [id]: state }));
    } finally {
      decisionLock.current = false;
      setDecisionPending(false);
    }
  };

  const issuePanel = (issue: ReviewDecisionIssue, id: string) => <div className="space-y-2">
    <p role="alert" className="text-sm text-destructive">{decisionMessage[issue.stage]}</p>
    {issue.stage === "audit" ? (
      <Button type="button" variant="outline" disabled={decisionPending} onClick={() => void checkAudit(issue)}>Vérifier l’historique</Button>
    ) : issue.stage !== "session" && (
      <Button type="button" variant="outline" disabled={decisionPending} onClick={() => void checkCurrentState(id)}>Relire cet avis</Button>
    )}
    {readbacks[id] !== undefined && <p role="status" className="text-sm">{readbacks[id] ?
      `État actuel. Modération : ${decisionStatusLabel[readbacks[id].score] ?? "Non reconnue"}. Avis : ${decisionStatusLabel[readbacks[id].review] ?? "Non reconnu"}.` :
      "Impossible de confirmer l’état actuel de cet avis."}</p>}
  </div>;

  const confirmationIssue = confirmation ? issues[confirmation.item.review.id] : undefined;
  const hiding = confirmation?.action === "hide_review";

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
          if (isOneOf(value, riskOptions)) {
            setRiskLevel(value);
            setPages([null]);
          }
        }}>
          <SelectTrigger className="w-44"><SelectValue placeholder="Niveau de risque" /></SelectTrigger>
          <SelectContent>
            {riskOptions.map((r) => (<SelectItem key={r} value={r}>{r === "all" ? "Tous niveaux" : r}</SelectItem>))}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(value) => {
          if (isOneOf(value, statusOptions)) {
            setStatus(value);
            setPages([null]);
          }
        }}>
          <SelectTrigger className="w-44"><SelectValue placeholder="Statut" /></SelectTrigger>
          <SelectContent>
            {statusOptions.map((s) => (<SelectItem key={s} value={s}>{s === "all" ? "Tous statuts" : s}</SelectItem>))}
          </SelectContent>
        </Select>
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Rechercher sur cette page…"
          className="flex-1 min-w-[220px]"
        />
      </div>

      {decisionConfirmed && <p role="status" className="mb-4 text-sm">Décision confirmée et consignée.</p>}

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
            {search.trim() ? "Aucun résultat sur cette page." : pages.length > 1 || next
              ? "Aucun avis à examiner sur cette page." : "Aucun avis à examiner pour ces filtres."}
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {filtered.map((item) => {
            const { review, trust, business, user, signals } = item;
            const issue = issues[review.id];
            const locked = decisionPending || Boolean(issue && issue.stage !== "session");
            return (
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
                <Button size="sm" variant="outline" disabled={locked} onClick={() => void runDecision(item, "mark_trusted")}>Marquer fiable</Button>
                <Button size="sm" variant="outline" disabled={locked} onClick={() => void runDecision(item, "mark_needs_review")}>À revoir</Button>
                <Button size="sm" variant="outline" disabled={locked} onClick={() => void runDecision(item, "dismiss_flags")}>Ignorer signaux</Button>
                <Button size="sm" variant="destructive" disabled={locked} onClick={() => setConfirmation({ item, action: "hide_review", reason: "" })}>Masquer</Button>
                <Button size="sm" variant="secondary" disabled={locked} onClick={() => setConfirmation({ item, action: "restore_review", reason: "" })}>Restaurer</Button>
                <Button type="button" size="sm" variant="outline" disabled={recalculationStates[review.id] === "pending"}
                  onClick={() => void recalculate(review.id)}>
                  {recalculationStates[review.id] === "pending" ? "Recalcul en cours…" : "Recalculer"}
                </Button>
              </div>
              {issue && confirmation?.item.review.id !== review.id && issuePanel(issue, review.id)}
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
                    disabled={noteStates[review.id] === "saving" || !!noteReceipts[review.id]}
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
                    {noteStates[review.id] === "saving" ? "Vérification…" : noteReceipts[review.id] ? "Réessayer la note" : "Ajouter"}
                  </Button>
                </div>
                {noteStates[review.id] === "error" && (
                  <div className="space-y-2">
                    <p role="alert" className="text-sm text-destructive">L’enregistrement de la note n’a pas été confirmé. Vérifiez l’historique avant de réessayer.</p>
                    {noteReceipts[review.id] && <Button type="button" size="sm" variant="outline"
                      onClick={() => void saveNote(review.id, true)}>Relire la note</Button>}
                  </div>
                )}
                {noteStates[review.id] === "saved" && <p role="status" className="text-sm">Note enregistrée.</p>}
              </div>
            </li>
          ); })}
        </ul>
      )}

      {(pages.length > 1 || next) && (
        <nav aria-label="Pages de la file de modération" className="mt-4 flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" disabled={pages.length === 1 || loading || decisionPending || !!confirmation}
            onClick={() => setPages(pages.slice(0, -1))}>Avis à modérer plus récents</Button>
          <span className="text-sm text-muted-foreground">Page {pages.length}</span>
          <Button type="button" variant="outline" disabled={!next || loading || decisionPending || !!confirmation}
            onClick={() => { if (next) setPages([...pages, next]); }}>Avis à modérer plus anciens</Button>
        </nav>
      )}

      <AlertDialog open={!!confirmation} onOpenChange={(open) => { if (!open && !decisionLock.current) setConfirmation(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{hiding ? "Masquer cet avis ?" : "Restaurer cet avis ?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {hiding ? "Cette action retire l’avis de l’affichage public. L’auteur peut toujours le voir. Une raison est obligatoire." :
                "L’avis redeviendra public. La décision sera consignée dans l’historique."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {hiding && confirmation && <Textarea
            aria-label="Raison du masquage"
            value={confirmation.reason}
            onChange={(event) => setConfirmation({ ...confirmation, reason: event.target.value })}
            placeholder="Raison du masquage (obligatoire)…"
            rows={3}
            className="mt-2"
            disabled={decisionPending || Boolean(confirmationIssue && confirmationIssue.stage !== "session")}
          />}
          {confirmation && confirmationIssue && issuePanel(confirmationIssue, confirmation.item.review.id)}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={decisionPending}>{confirmationIssue && confirmationIssue.stage !== "session" ? "Fermer" : "Annuler"}</AlertDialogCancel>
            <AlertDialogAction
              disabled={decisionPending || Boolean(confirmationIssue && confirmationIssue.stage !== "session") || (hiding && !confirmation?.reason.trim())}
              onClick={(event) => {
                event.preventDefault();
                if (confirmation) void runDecision(confirmation.item, confirmation.action, hiding ? confirmation.reason.trim() : undefined);
              }}
            >
              {hiding ? "Masquer" : "Restaurer"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminLayout>
  );
}

const AdminReviewModeration = () => {
  const { isAdmin, user } = useAuth();
  return isAdmin && user ? <AdminReviewDecisionPage key={user.id} /> : null;
};

export default AdminReviewModeration;
