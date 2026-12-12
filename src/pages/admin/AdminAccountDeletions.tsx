import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import AdminLayout from "@/components/admin/AdminLayout";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Loader2, History } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import {
  ACCOUNT_DELETION_STATUSES,
  STATUS_LABELS_FR,
  isValidDeletionStatus,
  type AccountDeletionStatus,
} from "@/lib/accountDeletion";

interface DeletionRequest {
  id: string;
  user_id: string;
  status: AccountDeletionStatus;
  reason: string | null;
  requested_at: string;
  updated_at: string;
  processed_at: string | null;
  processed_by: string | null;
  internal_note: string | null;
}

interface DeletionEvent {
  id: string;
  request_id: string;
  actor_user_id: string | null;
  event_type: "created" | "status_changed" | "note_added";
  previous_status: AccountDeletionStatus | null;
  new_status: AccountDeletionStatus | null;
  note: string | null;
  created_at: string;
}

const STATUS_VARIANT: Record<AccountDeletionStatus, "default" | "secondary" | "destructive" | "outline"> = {
  pending: "default",
  processing: "secondary",
  completed: "outline",
  canceled: "outline",
  rejected: "destructive",
};

const EVENT_LABEL: Record<DeletionEvent["event_type"], string> = {
  created: "Créée",
  status_changed: "Statut modifié",
  note_added: "Note ajoutée",
};

type HistoryRead = { attempt: number; events: DeletionEvent[] | null };
type RequestCheck = { kind: "status" | "note"; readFailed?: true };
type QueueRead =
  | { account: string; status: "pending" }
  | { account: string; status: "unavailable" }
  | { account: string; status: "ready"; requests: DeletionRequest[] };

function DeletionHistory({ requestId, open, onToggle }: { requestId: string; open: boolean; onToggle: () => void }) {
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<HistoryRead | null>(null);
  const current = read?.attempt === attempt ? read : null;

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const { data, error } = await supabase.from("account_deletion_request_events")
          .select("*").eq("request_id", requestId)
          .order("created_at", { ascending: false }).order("id", { ascending: false })
          .abortSignal(controller.signal);
        if (error || !Array.isArray(data) || data.some(event => event?.request_id !== requestId)) {
          throw new Error("Deletion history not confirmed");
        }
        if (!controller.signal.aborted) setRead({ attempt, events: data as DeletionEvent[] });
      } catch {
        if (!controller.signal.aborted) setRead({ attempt, events: null });
      }
    })();
    return () => controller.abort();
  }, [attempt, open, requestId]);

  return <>
    <button type="button" aria-expanded={open} onClick={() => {
      if (!open) setAttempt(value => value + 1);
      onToggle();
    }} className="flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground">
      <History size={14} />
      {open ? "Masquer" : "Afficher"} l'historique{current?.events ? ` (${current.events.length})` : ""}
    </button>
    {open && <div className="border-t border-border pt-3 space-y-2">
      {!current ? <p role="status" className="text-xs text-muted-foreground">Chargement de l’historique…</p>
        : current.events === null ? <>
          <p role="alert" className="text-sm">Impossible de charger l’historique de cette demande.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => setAttempt(value => value + 1)}>
            Réessayer cet historique
          </Button>
        </> : !current.events.length
          ? <p className="text-xs text-muted-foreground">Aucun événement enregistré.</p>
          : current.events.map(ev => (
            <div key={ev.id} className="text-xs bg-muted/30 rounded-md p-2 space-y-1">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-semibold text-foreground">{EVENT_LABEL[ev.event_type]}</span>
                <span className="text-muted-foreground">{new Date(ev.created_at).toLocaleString("fr-CA")}</span>
              </div>
              {ev.previous_status && ev.new_status && ev.previous_status !== ev.new_status && (
                <p className="text-muted-foreground">{STATUS_LABELS_FR[ev.previous_status]} → {STATUS_LABELS_FR[ev.new_status]}</p>
              )}
              {ev.note && <p className="text-foreground">{ev.note}</p>}
              {ev.actor_user_id && <p className="font-mono text-[10px] text-muted-foreground truncate">Acteur : {ev.actor_user_id}</p>}
            </div>
          ))}
    </div>}
  </>;
}

const AdminAccountDeletions = () => {
  const { user } = useAuth();
  const account = user?.id;
  const [queue, setQueue] = useState<QueueRead | null>(null);
  const currentQueue = queue?.account === account ? queue : null;
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedHistory, setExpandedHistory] = useState<Record<string, boolean>>({});
  const [requestChecks, setRequestChecks] = useState<Record<string, RequestCheck>>({});
  const requestBusy = useRef(false);
  const queueRead = useRef<AbortController | null>(null);
  const administrator = useRef(account);
  administrator.current = account;

  const fetchRequests = useCallback(async () => {
    if (!account) return;
    queueRead.current?.abort();
    const read = new AbortController();
    queueRead.current = read;
    setQueue({ account, status: "pending" });
    try {
      const { data, error } = await supabase.from("account_deletion_requests").select("*")
        .order("requested_at", { ascending: false }).limit(200).abortSignal(read.signal);
      if (error || !Array.isArray(data) || data.some(row => typeof row?.id !== "string" || !row.id ||
        typeof row.user_id !== "string" || !row.user_id || !isValidDeletionStatus(row.status))) {
        throw new Error("Deletion queue not confirmed");
      }
      if (!read.signal.aborted && administrator.current === account)
        setQueue({ account, status: "ready", requests: data as DeletionRequest[] });
    } catch {
      if (!read.signal.aborted && administrator.current === account) setQueue({ account, status: "unavailable" });
    } finally {
      if (queueRead.current === read) queueRead.current = null;
    }
  }, [account]);

  useEffect(() => {
    void fetchRequests();
    return () => queueRead.current?.abort();
  }, [fetchRequests]);

  const updateStatus = async (req: DeletionRequest, newStatus: AccountDeletionStatus) => {
    if (!user || requestBusy.current || queueRead.current) return;
    if (req.status === "completed") return;
    if (newStatus === "completed") {
      toast({ title: "Suppression non vérifiée", description: "La clôture exige une preuve de suppression effective par le processus autorisé.", variant: "destructive" });
      return;
    }
    const actor = user.id;
    const scope = `${actor}:${req.id}`;
    if (requestChecks[scope]) return;
    const readRequired = () => setRequestChecks(prev => ({ ...prev, [scope]: { kind: "status" } }));
    if (!Number.isFinite(Date.parse(req.updated_at))) { readRequired(); return; }
    requestBusy.current = true;
    setBusyId(req.id);
    const note = notes[scope]?.trim() || null;
    const processedAt = newStatus === "pending" ? null : new Date().toISOString();
    const patch: Partial<DeletionRequest> = {
      status: newStatus,
      processed_at: processedAt,
      processed_by: newStatus === "pending" ? null : actor,
    };
    if (note) patch.internal_note = note;

    try {
      const { data, error } = await supabase.from("account_deletion_requests").update(patch)
        .eq("id", req.id).eq("status", req.status).eq("updated_at", req.updated_at)
        .select("id,status,processed_at,processed_by,internal_note").maybeSingle();
      if (administrator.current !== actor) return;
      const matchingTime = processedAt === null ? data?.processed_at === null
        : typeof data?.processed_at === "string" && Date.parse(data.processed_at) === Date.parse(processedAt);
      if (error || data?.id !== req.id || data.status !== newStatus || data.processed_by !== patch.processed_by
          || !matchingTime || (note !== null && data.internal_note !== note)) {
        readRequired();
        return;
      }

      let audited = false;
      try {
        const { error: auditError } = await supabase.from("account_deletion_request_events").insert({
          request_id: req.id,
          actor_user_id: actor,
          event_type: "status_changed",
          previous_status: req.status,
          new_status: newStatus,
          note,
        });
        audited = !auditError;
      } catch { /* The status receipt does not confirm the separate audit insert. */ }
      if (administrator.current !== actor) return;
      setNotes(prev => ({ ...prev, [scope]: "" }));
      toast({ title: audited ? "Mis à jour" : "Statut confirmé, historique non confirmé",
        description: `Statut : ${STATUS_LABELS_FR[newStatus]}`, ...(audited ? {} : { variant: "destructive" }) });
      void fetchRequests();
    } catch {
      if (administrator.current === actor) readRequired();
    } finally {
      requestBusy.current = false;
      setBusyId(null);
    }
  };

  const verifyRequest = async (req: DeletionRequest) => {
    if (!user || requestBusy.current || queueRead.current) return;
    const actor = user.id;
    const scope = `${actor}:${req.id}`;
    const check = requestChecks[scope];
    if (!check) return;
    requestBusy.current = true;
    setBusyId(req.id);
    try {
      const { data, error } = await supabase.from("account_deletion_requests").select("*").eq("id", req.id).maybeSingle();
      if (administrator.current !== actor) return;
      if (error || (data && (data.id !== req.id || data.user_id !== req.user_id ||
          !isValidDeletionStatus(data.status) || !Number.isFinite(Date.parse(data.updated_at))))) {
        throw new Error("Exact deletion request not confirmed");
      }
      setQueue(prev => prev?.status === "ready" && prev.account === actor ? {
        ...prev,
        requests: data ? prev.requests.map(item => item.id === req.id ? data as DeletionRequest : item)
          : prev.requests.filter(item => item.id !== req.id),
      } : prev);
      setRequestChecks(prev => { const next = { ...prev }; delete next[scope]; return next; });
    } catch {
      if (administrator.current === actor) setRequestChecks(prev => ({ ...prev, [scope]: { ...check, readFailed: true } }));
    } finally {
      requestBusy.current = false;
      setBusyId(null);
    }
  };

  const addNoteOnly = async (req: DeletionRequest) => {
    if (!user || requestBusy.current || queueRead.current) return;
    const actor = user.id;
    const scope = `${actor}:${req.id}`;
    if (requestChecks[scope]) return;
    const note = notes[scope]?.trim();
    if (!note) {
      toast({ title: "Note vide", description: "Saisissez une note avant d'enregistrer.", variant: "destructive" });
      return;
    }
    if (note === req.internal_note) return;
    const readRequired = () => setRequestChecks(prev => ({ ...prev, [scope]: { kind: "note" } }));
    if (!Number.isFinite(Date.parse(req.updated_at))) { readRequired(); return; }
    requestBusy.current = true;
    setBusyId(req.id);
    try {
      const { data, error } = await supabase.from("account_deletion_requests").update({ internal_note: note })
        .eq("id", req.id).eq("status", req.status).eq("updated_at", req.updated_at)
        .select("id,status,internal_note").maybeSingle();
      if (administrator.current !== actor) return;
      if (error || data?.id !== req.id || data.status !== req.status || data.internal_note !== note) {
        readRequired();
        return;
      }

      const event = { request_id: req.id, actor_user_id: actor, event_type: "note_added",
        previous_status: req.status, new_status: req.status, note };
      let audited = false;
      try {
        const audit = await supabase.from("account_deletion_request_events").insert(event)
          .select("request_id,actor_user_id,event_type,previous_status,new_status,note").maybeSingle();
        audited = !audit.error && audit.data?.request_id === event.request_id && audit.data.actor_user_id === actor &&
          audit.data.event_type === event.event_type && audit.data.previous_status === req.status &&
          audit.data.new_status === req.status && audit.data.note === note;
      } catch { /* A confirmed note does not confirm the separate history insert. */ }
      if (administrator.current !== actor) return;
      setNotes(prev => prev[scope]?.trim() === note ? { ...prev, [scope]: "" } : prev);
      toast({ title: audited ? "Note ajoutée" : "Note confirmée, historique non confirmé",
        ...(audited ? {} : { variant: "destructive" }) });
      void fetchRequests();
    } catch {
      if (administrator.current === actor) readRequired();
    } finally {
      requestBusy.current = false;
      setBusyId(null);
    }
  };

  return (
    <AdminLayout title="Suppressions de compte">
      <div className="space-y-4">
        <div className="bg-muted/50 border border-border rounded-lg p-4 text-sm text-muted-foreground">
          <p>
            Toutes les actions sont enregistrées de manière auditable. La suppression effective
            des comptes Supabase Auth doit être effectuée hors interface (script ou support).
            Cette page sert au suivi et au statut des demandes uniquement.
          </p>
        </div>

        {!currentQueue || currentQueue.status === "pending" ? (
          <div role="status" className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="animate-spin" size={16} /> Chargement des demandes…
          </div>
        ) : currentQueue.status === "unavailable" ? (
          <div className="space-y-2">
            <p role="alert" className="text-sm">Impossible de charger les demandes de suppression.</p>
            <Button type="button" variant="outline" onClick={() => void fetchRequests()}>
              Réessayer de charger les demandes
            </Button>
          </div>
        ) : currentQueue.requests.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucune demande pour le moment.</p>
        ) : (
          <div className="space-y-3">
            {currentQueue.requests.map((req) => {
              const historyScope = `${user?.id}:${req.id}`;
              const requestCheck = requestChecks[historyScope];
              const draft = notes[historyScope] ?? "";
              return (
                <div
                  key={req.id}
                  className="bg-card border border-border rounded-xl p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="space-y-1 min-w-0">
                      <p className="font-mono text-xs text-muted-foreground truncate">
                        Utilisateur : {req.user_id}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Demandée le {new Date(req.requested_at).toLocaleString("fr-CA")}
                      </p>
                      {req.processed_at && (
                        <p className="text-xs text-muted-foreground">
                          Traitée le {new Date(req.processed_at).toLocaleString("fr-CA")}
                        </p>
                      )}
                    </div>
                    <Badge variant={STATUS_VARIANT[req.status]}>
                      {STATUS_LABELS_FR[req.status]}
                    </Badge>
                  </div>

                  {req.reason && (
                    <div className="bg-muted/40 rounded-md p-2 text-sm">
                      <p className="text-xs text-muted-foreground mb-1">Raison de l'utilisateur :</p>
                      <p className="text-foreground">{req.reason}</p>
                    </div>
                  )}

                  {req.internal_note && (
                    <div className="bg-accent/30 rounded-md p-2 text-sm">
                      <p className="text-xs text-muted-foreground mb-1">Note interne actuelle :</p>
                      <p className="text-foreground">{req.internal_note}</p>
                    </div>
                  )}

                  <div className="space-y-2">
                    <Textarea
                      value={draft}
                      onChange={(e) =>
                        setNotes((prev) => ({ ...prev, [historyScope]: e.target.value }))
                      }
                      placeholder="Note interne (optionnel)…"
                      rows={2}
                    />
                    {requestCheck && <div className="space-y-2">
                      <p role="alert" className="text-sm text-destructive">{requestCheck.kind === "note"
                        ? "L’enregistrement de la note n’a pas été confirmé." : "Le changement de statut n’a pas été confirmé."}
                        {requestCheck.readFailed && " Impossible de relire ce dossier."}</p>
                      <Button size="sm" variant="outline" disabled={busyId === req.id} onClick={() => void verifyRequest(req)}>
                        Vérifier cette demande
                      </Button>
                    </div>}
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busyId === req.id || !!requestCheck || draft.trim() === req.internal_note}
                        onClick={() => addNoteOnly(req)}
                      >
                        Ajouter note seulement
                      </Button>
                      {ACCOUNT_DELETION_STATUSES.filter((s) => req.status !== "completed" && s !== req.status && s !== "completed").map((s) => (
                        <Button
                          key={s}
                          size="sm"
                          variant={s === "rejected" ? "destructive" : s === "completed" ? "default" : "outline"}
                          disabled={busyId === req.id || !!requestCheck}
                          onClick={() => updateStatus(req, s)}
                        >
                          {STATUS_LABELS_FR[s]}
                        </Button>
                      ))}
                    </div>
                  </div>

                  {user && <DeletionHistory key={historyScope} requestId={req.id} open={Boolean(expandedHistory[historyScope])}
                    onToggle={() => setExpandedHistory(prev => ({ ...prev, [historyScope]: !prev[historyScope] }))} />}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </AdminLayout>
  );
};

export default AdminAccountDeletions;
