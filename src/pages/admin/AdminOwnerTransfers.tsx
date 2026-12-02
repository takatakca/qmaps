import { useCallback, useEffect, useRef, useState } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Check, X } from "lucide-react";
import { OWNER_TRANSFER_STATUS_LABELS, type OwnerTransferStatus } from "@/lib/ownerTransfers";

interface TransferRow {
  id: string;
  business_id: string;
  claim_request_id: string | null;
  current_owner_user_id: string | null;
  requested_owner_user_id: string;
  status: OwnerTransferStatus;
  reason: string | null;
  admin_note: string | null;
  created_at: string;
  business?: { name: string; city: string | null } | null;
}

type TransferDecision = "approved" | "rejected";
type TransferAttempt = Pick<TransferRow, "id" | "business_id"> & { decision: TransferDecision; note: string | null };
const confirmedTitle = (decision: TransferDecision) => decision === "approved" ? "Transfert approuvé" : "Transfert rejeté";

function OwnerTransferQueue({ userId }: { userId: string }) {
  const { toast } = useToast();
  const [rows, setRows] = useState<TransferRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<OwnerTransferStatus | "all">("pending");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [working, setWorking] = useState<string | null>(null);
  const [unresolved, setUnresolved] = useState<Record<string, TransferAttempt>>({});
  const current = useRef(false);
  useEffect(() => {
    current.current = true;
    return () => { current.current = false; };
  }, []);

  const [readFailed, setReadFailed] = useState(false);
  const readTicket = useRef(0);
  const writing = useRef(false);
  const invalidateReads = useCallback(() => { readTicket.current++; }, []);

  const load = useCallback(async () => {
    if (!current.current) return;
    const ticket = ++readTicket.current;
    setLoading(true);
    setReadFailed(false);
    try {
      let query = supabase.from("business_owner_transfer_requests")
        .select("id,business_id,claim_request_id,current_owner_user_id,requested_owner_user_id,status,reason,admin_note,created_at")
        .order("created_at", { ascending: false }).limit(100);
      if (filter !== "all") query = query.eq("status", filter);
      const { data, error } = await query;
      if (error || !data) throw new Error("Transfer list unavailable");
      if (readTicket.current !== ticket) return;
      const transfers = data as TransferRow[];
      const ids = [...new Set(transfers.map(row => row.business_id))];
      // The transfer table has no PostgREST relationship to businesses.
      const { data: businesses, error: businessError } = ids.length
        ? await supabase.from("businesses").select("id,name,city").in("id", ids)
        : { data: [], error: null };
      if (businessError || !businesses) throw new Error("Transfer businesses unavailable");
      const byId = new Map<string, NonNullable<TransferRow["business"]>>();
      for (const row of businesses) byId.set(row.id, { name: row.name, city: row.city });
      if (readTicket.current === ticket) {
        setRows(transfers.map(row => ({ ...row, business: byId.get(row.business_id) ?? null })));
      }
    } catch {
      if (readTicket.current === ticket) setReadFailed(true);
    } finally {
      if (readTicket.current === ticket) setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void load();
    return invalidateReads;
  }, [load, invalidateReads]);

  async function recoverDecision(attempt: TransferAttempt) {
    if (!current.current) return;
    let settled = false;
    let confirmed = false;
    try {
      const { data, error } = await supabase.from("business_owner_transfer_requests")
        .select("id,business_id,status,reviewed_by,admin_note").eq("id", attempt.id).maybeSingle();
      if (!error && data?.id === attempt.id && data.business_id === attempt.business_id) {
        // A read can still race the original transaction. Pending is not its final receipt.
        settled = data.status === "approved" || data.status === "rejected";
        confirmed = data.status === attempt.decision && data.reviewed_by === userId && data.admin_note === attempt.note;
      }
    } catch { /* Keep the exact read available if it could not be verified. */ }
    if (!current.current) return;
    setUnresolved(({ [attempt.id]: _previous, ...others }) => settled
      ? others : { ...others, [attempt.id]: attempt });
    if (confirmed) toast({ title: confirmedTitle(attempt.decision) });
    else toast({ title: "Décision non confirmée", description: "Vérifiez l’état de cette demande avant de réessayer.", variant: "destructive" });
    await load();
  }

  async function retryDecision(attempt: TransferAttempt) {
    if (writing.current) return;
    writing.current = true;
    setWorking(attempt.id);
    try { await recoverDecision(attempt); }
    finally {
      writing.current = false;
      if (current.current) setWorking(null);
    }
  }

  const decide = async (row: TransferRow, decision: TransferDecision) => {
    if (writing.current || unresolved[row.id] || !confirm(decision === "approved" ? "Approuver le transfert?" : "Rejeter le transfert?")) return;
    writing.current = true;
    setWorking(row.id);
    const adminNote = (notes[row.id] ?? row.admin_note ?? "").trim() || null;
    const attempt = { id: row.id, business_id: row.business_id, decision, note: adminNote };
    try {
      const { data, error } = await supabase.rpc("qmaps_decide_owner_transfer", {
        p_request: row.id, p_decision: decision, p_note: adminNote,
      });
      if (!current.current) return;
      if (data === "stale" || (["approved", "rejected"].includes(data ?? "") && data !== decision) ||
          (error && ["PGRST202", "42501", "PGRST301", "22023"].includes(error.code))) {
        toast({ title: "Décision non confirmée", description: data === "stale"
          ? "La demande ou le propriétaire a changé. Vérifiez la file actualisée."
          : error?.code === "PGRST202" ? "Le service de décision n’est pas encore disponible."
            : "Vérifiez la file avant de réessayer.", variant: "destructive" });
      } else if (error || data !== decision) {
        await recoverDecision(attempt);
        return;
      } else {
        toast({ title: confirmedTitle(decision) });
      }
      await load();
    } catch {
      await recoverDecision(attempt);
    } finally {
      writing.current = false;
      if (current.current) setWorking(null);
    }
  };

  return (
    <>
      {Object.values(unresolved).map(attempt => <div key={attempt.id} className="space-y-2 mb-4">
        <p role="alert">Le résultat du transfert {attempt.id} reste à vérifier.</p>
        <Button type="button" variant="outline" disabled={working !== null} onClick={() => void retryDecision(attempt)}>
          Relire cette demande de transfert
        </Button>
      </div>)}
      <div className="flex items-center gap-2 mb-4 flex-wrap">
        {(["pending", "approved", "rejected", "all"] as const).map((f) => (
          <button
            key={f}
            disabled={working !== null}
            onClick={() => setFilter(f)}
            className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${
              filter === f ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground"
            }`}
          >
            {f === "all" ? "Tous" : OWNER_TRANSFER_STATUS_LABELS[f as OwnerTransferStatus]}
          </button>
        ))}
      </div>

      {loading ? (
        <p role="status" className="text-muted-foreground">Chargement…</p>
      ) : readFailed ? (
        <div className="space-y-2">
          <p role="alert">Impossible de charger les demandes de transfert.</p>
          <Button type="button" variant="outline" onClick={() => void load()}>Réessayer</Button>
        </div>
      ) : rows.length === 0 ? (
        <p className="text-muted-foreground">Aucune demande.</p>
      ) : (
        <div className="space-y-3">
          {rows.map((row) => (
            <Card key={row.id} className="p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{row.business?.name ?? row.business_id}</p>
                  <p className="text-xs text-muted-foreground">
                    {row.business?.city ?? ""} · {new Date(row.created_at).toLocaleDateString("fr-CA")}
                  </p>
                </div>
                <span className="text-[10px] uppercase font-bold px-2 py-1 rounded-full bg-secondary">
                  {OWNER_TRANSFER_STATUS_LABELS[row.status]}
                </span>
              </div>

              <div className="text-xs space-y-1 text-muted-foreground font-mono">
                <p>Propriétaire actuel: {row.current_owner_user_id ?? "—"}</p>
                <p>Nouveau propriétaire: {row.requested_owner_user_id}</p>
                {row.claim_request_id && <p>Lié à revendication: {row.claim_request_id}</p>}
              </div>
              {row.reason && <p className="text-sm italic">"{row.reason}"</p>}

              {row.status === "pending" ? (
                <>
                  <Textarea
                    value={notes[row.id] ?? ""}
                    onChange={(e) => setNotes({ ...notes, [row.id]: e.target.value })}
                    placeholder="Note admin (facultatif)…"
                    rows={2}
                    maxLength={500}
                  />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="outline" onClick={() => decide(row, "rejected")} disabled={working !== null || !!unresolved[row.id]}>
                      {working === row.id ? <Loader2 size={12} className="animate-spin mr-1" /> : <X size={12} className="mr-1" />}
                      Rejeter
                    </Button>
                    <Button size="sm" onClick={() => decide(row, "approved")} disabled={working !== null || !!unresolved[row.id]}>
                      {working === row.id ? <Loader2 size={12} className="animate-spin mr-1" /> : <Check size={12} className="mr-1" />}
                      Approuver
                    </Button>
                  </div>
                </>
              ) : row.admin_note ? (
                <p className="text-xs text-muted-foreground border-t pt-2">Note: {row.admin_note}</p>
              ) : null}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

const AdminOwnerTransfers = () => {
  const { user } = useAuth();
  return <AdminLayout title="Transferts de propriété">{user && <OwnerTransferQueue key={user.id} userId={user.id} />}</AdminLayout>;
};

export default AdminOwnerTransfers;
