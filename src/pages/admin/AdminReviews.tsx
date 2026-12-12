import { useEffect, useLayoutEffect, useState, useCallback, useRef } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import StarRating from "@/components/StarRating";
import { formatDistanceToNow } from "date-fns";
import { fr } from "date-fns/locale";
import { buildAdminAuditLogPayload, type AdminAuditAction } from "@/lib/adminAudit";
import { isOneOf } from "@/lib/errors";
import { getReviewModerationSignals, scoreModerationSignals } from "@/lib/moderationSignals";

interface Review {
  id: string;
  rating: number;
  body: string | null;
  created_at: string;
  updated_at: string;
  business_id: string;
  user_id: string;
  moderation_status?: string | null;
  hidden_reason?: string | null;
}

const STATUS_LABELS = { all: "Tous", visible: "Non masqués", hidden: "Masqués" } as const;
const STATUS_OPTIONS = ["all", "visible", "hidden"] as const;
const AUDIT_FIELDS = "id,admin_user_id,action,target_type,target_id";
type ExamReceipt = { id: string; state: "pending" | "unconfirmed" | "confirmed" };
const examKey = (actor: string, review: string) => `${actor}:${review}`;
type ReviewCursor = Pick<Review, "created_at" | "id">;
type ReviewRead = { scope: string; rows: Review[] | null; next: ReviewCursor | null };
const PAGE_SIZE = 150;
const FIRST_PAGE = [null];
const REVIEW_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const REVIEW_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function reviewCursor({ id, created_at }: Review): ReviewCursor {
  if (typeof id !== "string" || id.length !== 36 || !REVIEW_ID.test(id) ||
      typeof created_at !== "string" || created_at.trim() !== created_at ||
      !REVIEW_TIME.test(created_at) || !Number.isFinite(Date.parse(created_at))) {
    throw new Error("Review cursor unavailable");
  }
  return { id, created_at };
}

const AdminReviews = () => {
  const [reviewRead, setReviewRead] = useState<ReviewRead | null>(null);
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_OPTIONS)[number]>("all");
  const [search, setSearch] = useState("");
  const [navigation, setNavigation] = useState<{ scope: string; pages: (ReviewCursor | null)[] } | null>(null);
  const [visibilityPending, setVisibilityPending] = useState<Record<string, boolean>>({});
  const [hideReasons, setHideReasons] = useState<Record<string, string>>({});
  const visibilityWrites = useRef(new Set<string>());
  const [exams, setExams] = useState<Record<string, ExamReceipt>>({});
  const examWrites = useRef(new Set<string>());
  const { toast } = useToast();
  const { user } = useAuth();
  const currentReviewer = useRef(user?.id);
  useEffect(() => {
    currentReviewer.current = user?.id;
    return () => { currentReviewer.current = undefined; };
  }, [user?.id]);

  const scope = user?.id ? `${user.id}:${statusFilter}` : null;
  const pages = navigation && navigation.scope === scope ? navigation.pages : FIRST_PAGE;
  const after = pages[pages.length - 1];
  const pageScope = scope && after ? `${scope}:${after.created_at}:${after.id}` : scope;
  useLayoutEffect(() => { setNavigation(null); }, [scope]);
  const activeRead = useRef<{ scope: string; sequence: number } | null>(null);
  useLayoutEffect(() => {
    activeRead.current = pageScope ? { scope: pageScope, sequence: 0 } : null;
    return () => { activeRead.current = null; };
  }, [pageScope]);

  const load = useCallback(async () => {
    const read = activeRead.current;
    // A write that finishes after navigation must not reload the old page.
    if (!read || read.scope !== pageScope) return;
    const sequence = ++read.sequence;
    setReviewRead(null);
    let rows: Review[] | null = null;
    let next: ReviewCursor | null = null;
    try {
      let q = supabase.from("reviews")
        .select("id,rating,body,created_at,updated_at,business_id,user_id,moderation_status,hidden_reason")
        .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(PAGE_SIZE + 1);
      if (after) {
        const { created_at: time, id } = after;
        q = q.or(`created_at.lt.${time},and(created_at.eq.${time},id.lt.${id})`);
      }
      // Match the existing public review policy: `trusted` and `needs_review` are not hidden.
      if (statusFilter === "visible") q = q.neq("moderation_status", "hidden");
      if (statusFilter === "hidden") q = q.eq("moderation_status", "hidden");
      const { data, error } = await q;
      if (!error && Array.isArray(data)) {
        next = data.length > PAGE_SIZE ? reviewCursor(data[PAGE_SIZE - 1]) : null;
        rows = data.slice(0, PAGE_SIZE);
      }
    } catch { /* The same unavailable state covers thrown failures. */ }
    if (activeRead.current === read && read.sequence === sequence) {
      setReviewRead({ scope: read.scope, rows, next });
    }
  }, [after, pageScope, statusFilter]);

  useEffect(() => { void load(); }, [load]);

  const audit = async (action: AdminAuditAction, targetId: string, metadata: Record<string, unknown> = {}) => {
    if (!user) return false;
    const { error } = await supabase.from("admin_audit_logs").insert(
      buildAdminAuditLogPayload({ adminUserId: user.id, action, targetType: "review", targetId, metadata }),
    );
    return !error;
  };

  const setStatus = async (r: Review, next: "visible" | "hidden", reason?: string) => {
    if (!user || visibilityWrites.current.has(r.id)) return;
    visibilityWrites.current.add(r.id);
    setVisibilityPending(current => ({ ...current, [r.id]: true }));
    const patch = {
      moderation_status: next,
      hidden_at: next === "hidden" ? new Date().toISOString() : null,
      hidden_by: next === "hidden" ? user.id : null,
      hidden_reason: next === "hidden" ? reason ?? null : null,
    };
    try {
      try {
        const { data, error } = await supabase.from("reviews").update(patch).eq("id", r.id)
          .eq("updated_at", r.updated_at).select("id,moderation_status,hidden_by,hidden_reason").maybeSingle();
        if (error || data?.id !== r.id || data.moderation_status !== patch.moderation_status ||
            data.hidden_by !== patch.hidden_by || data.hidden_reason !== patch.hidden_reason) {
          throw new Error("Visibilité non confirmée");
        }
      } catch {
        toast({ title: "Visibilité non confirmée", description: "Vérifiez l’avis après sa relecture avant de réessayer.", variant: "destructive" });
        await load().catch(() => { /* A failed re-read does not justify another write. */ });
        return;
      }
      setHideReasons(({ [r.id]: _confirmed, ...current }) => current);
      const auditConfirmed = await audit(next === "hidden" ? "review_hidden" : "review_restored", r.id, { reason: reason ?? null }).catch(() => false);
      const title = next === "hidden" ? "Avis masqué" : "Avis restauré";
      toast(auditConfirmed ? { title } : { title: `${title}, audit non confirmé`, variant: "destructive" });
      await load().catch(() => { /* The confirmed decision does not depend on re-reading the list. */ });
    } finally {
      visibilityWrites.current.delete(r.id);
      setVisibilityPending(({ [r.id]: _finished, ...current }) => current);
    }
  };

  const recordExam = async (r: Review, readOnly = false) => {
    const reviewer = user?.id;
    if (!reviewer || currentReviewer.current !== reviewer) return;
    const key = examKey(reviewer, r.id);
    const previous = exams[key];
    if (examWrites.current.has(key) || previous?.state === "confirmed" || (readOnly && !previous)) return;
    const id = previous?.id ?? crypto.randomUUID();
    const expected = { id, ...buildAdminAuditLogPayload({
      adminUserId: reviewer, action: "review_reviewed", targetType: "review", targetId: r.id,
    }) };
    const matches = (row?: {
      id: string; admin_user_id: string; action: string; target_type: string; target_id: string | null;
    } | null) => row?.id === id && row.admin_user_id === reviewer && row.action === expected.action &&
      row.target_type === expected.target_type && row.target_id === expected.target_id;
    examWrites.current.add(key);
    setExams(current => ({ ...current, [key]: { id, state: "pending" } }));
    let confirmed = false;
    try {
      if (!readOnly) {
        try {
          const { data, error } = await supabase.from("admin_audit_logs").insert(expected)
            .select(AUDIT_FIELDS).maybeSingle();
          confirmed = !error && matches(data);
        } catch { /* Only the same ID may confirm an uncertain write. */ }
      }
      if (!confirmed && currentReviewer.current === reviewer) {
        try {
          const { data, error } = await supabase.from("admin_audit_logs").select(AUDIT_FIELDS).eq("id", id).maybeSingle();
          confirmed = !error && matches(data);
        } catch { /* Never replay the write automatically. */ }
      }
      if (currentReviewer.current === reviewer) {
        toast(confirmed ? { title: "Examen consigné" } : { title: "Examen non confirmé", variant: "destructive" });
      }
    } finally {
      examWrites.current.delete(key);
      setExams(current => ({ ...current, [key]: { id, state: confirmed ? "confirmed" : "unconfirmed" } }));
    }
  };

  const handleDelete = async (review: Review) => {
    const reviewer = user?.id;
    if (!reviewer || currentReviewer.current !== reviewer || visibilityWrites.current.has(review.id) ||
        !confirm("Supprimer définitivement cet avis ?")) return;
    // Serialize deletion with other visibility decisions on the same displayed review.
    visibilityWrites.current.add(review.id);
    setVisibilityPending(current => ({ ...current, [review.id]: true }));
    try {
      let confirmed = false;
      try {
        const { data, error } = await supabase.from("reviews").delete().eq("id", review.id)
          .eq("updated_at", review.updated_at).select("id").maybeSingle();
        confirmed = !error && data?.id === review.id;
      } catch { /* An unanswered deletion cannot be confirmed or replayed. */ }
      if (currentReviewer.current !== reviewer) return;
      toast(confirmed ? { title: "Avis supprimé" } : {
        title: "Suppression non confirmée",
        description: "Vérifiez l’avis après sa relecture avant de réessayer.",
        variant: "destructive",
      });
      await load();
    } finally {
      visibilityWrites.current.delete(review.id);
      setVisibilityPending(({ [review.id]: _finished, ...current }) => current);
    }
  };

  const currentRead = reviewRead?.scope === pageScope ? reviewRead : null;
  const next = currentRead?.next;
  const filtered = (currentRead?.rows ?? []).filter((r) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (r.body ?? "").toLowerCase().includes(q) || r.business_id.includes(q);
  });

  return (
    <AdminLayout title="Avis">
      <div className="flex flex-wrap gap-2 mb-4">
        <Select value={statusFilter} onValueChange={(value) => {
          if (isOneOf(value, STATUS_OPTIONS)) setStatusFilter(value);
        }}>
          <SelectTrigger className="w-44" aria-label="Visibilité des avis"><SelectValue /></SelectTrigger>
          <SelectContent>
            {STATUS_OPTIONS.map((s) => <SelectItem key={s} value={s}>{STATUS_LABELS[s]}</SelectItem>)}
          </SelectContent>
        </Select>
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Rechercher sur cette page…" className="flex-1 min-w-[200px]" />
      </div>

      {!currentRead ? <p role="status" className="text-muted-foreground">Chargement…</p> :
        currentRead.rows === null ? <Card className="space-y-2 p-4">
          <p role="alert">Impossible de lire les avis.</p>
          <Button type="button" size="sm" variant="outline" onClick={() => void load()}>Réessayer</Button>
        </Card> :
        filtered.length === 0 ? <Card className="p-8 text-center">
          <p className="text-muted-foreground">{search.trim() ? "Aucun résultat sur cette page." : "Aucun avis."}</p>
        </Card> :
        <div className="space-y-3">
          {filtered.map(r => {
            const signals = getReviewModerationSignals(r);
            const { level } = scoreModerationSignals(signals);
            const exam = user ? exams[examKey(user.id, r.id)] : undefined;
            return (
              <Card key={r.id} className="p-4">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    <StarRating rating={r.rating} size={14} />
                    <Badge variant="outline">{r.moderation_status ?? "visible"}</Badge>
                    {signals.length > 0 && (
                      <Badge variant={level === "high" ? "destructive" : "secondary"}>
                        {signals.length} signal{signals.length > 1 ? "s" : ""}
                      </Badge>
                    )}
                    <span className="text-xs text-muted-foreground">
                      {formatDistanceToNow(new Date(r.created_at), { addSuffix: true, locale: fr })}
                    </span>
                  </div>
                  <div className="flex gap-2 flex-wrap">
                    {r.moderation_status === "hidden" ? (
                      <Button size="sm" variant="secondary" disabled={visibilityPending[r.id]} onClick={() => void setStatus(r, "visible")}>Restaurer</Button>
                    ) : (
                      <Button size="sm" variant="destructive" disabled={visibilityPending[r.id]} onClick={() => {
                        const reason = prompt("Raison du masquage ?", hideReasons[r.id] ?? "")?.trim();
                        if (reason) {
                          setHideReasons(current => ({ ...current, [r.id]: reason }));
                          void setStatus(r, "hidden", reason);
                        }
                      }}>Masquer</Button>
                    )}
                    <Button type="button" size="sm" variant="outline"
                      disabled={visibilityPending[r.id] || exam?.state === "pending" || exam?.state === "confirmed"}
                      onClick={() => void recordExam(r)}>
                      {exam?.state === "pending" ? "Vérification…" : exam?.state === "confirmed" ? "Examen consigné"
                        : exam?.state === "unconfirmed" ? "Réessayer l’enregistrement" : "Consigner l’examen"}
                    </Button>
                    {exam?.state === "unconfirmed" && (
                      <Button type="button" size="sm" variant="outline" disabled={visibilityPending[r.id]}
                        onClick={() => void recordExam(r, true)}>Relire l’examen</Button>
                    )}
                    <Button size="sm" variant="ghost" disabled={visibilityPending[r.id]} onClick={() => void handleDelete(r)}>Supprimer</Button>
                  </div>
                </div>
                {r.body && <p className="mt-2 text-sm whitespace-pre-wrap">{r.body}</p>}
                {r.hidden_reason && <p className="text-xs text-destructive mt-1">Masqué : {r.hidden_reason}</p>}
                {signals.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-2">
                    {signals.map((s) => (
                      <Badge key={s.id} variant={s.severity === "high" ? "destructive" : "outline"} className="text-[10px]">
                        {s.label}
                      </Badge>
                    ))}
                  </div>
                )}
                <p className="text-xs text-muted-foreground mt-2 font-mono">Entreprise : {r.business_id}</p>
              </Card>
            );
          })}
        </div>
      }
      {scope && (pages.length > 1 || next) && (
        <nav aria-label="Pages des avis" className="mt-4 flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" disabled={pages.length === 1}
            onClick={() => setNavigation({ scope, pages: pages.slice(0, -1) })}>Avis plus récents</Button>
          <span className="text-sm text-muted-foreground">Page {pages.length}</span>
          <Button type="button" variant="outline" disabled={!next}
            onClick={() => { if (next) setNavigation({ scope, pages: [...pages, next] }); }}>Avis plus anciens</Button>
        </nav>
      )}
    </AdminLayout>
  );
};

export default AdminReviews;
