import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { Check, X, Loader2, ExternalLink } from "lucide-react";
import { buildAdminAuditLogPayload } from "@/lib/adminAudit";
import { buildOwnerTransferRequest } from "@/lib/ownerTransfers";

interface ClaimBusiness {
  id: string;
  name: string;
  city: string | null;
  is_active: boolean;
  is_claimed: boolean;
  owner_user_id: string | null;
}

interface ClaimRequestRow {
  id: string;
  business_id: string;
  user_id: string;
  status: string;
  contact_name: string;
  business_email: string;
  business_phone: string | null;
  message: string | null;
  evidence_url: string | null;
  admin_note: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
  business?: ClaimBusiness | null;
}

const BUSINESS_FIELDS = "id,name,city,is_active,is_claimed,owner_user_id";
const confirmedBusiness = (value: ClaimBusiness | null | undefined, id: string): value is ClaimBusiness =>
  value?.id === id && typeof value.is_active === "boolean" && typeof value.is_claimed === "boolean" &&
  (value.owner_user_id === null || (typeof value.owner_user_id === "string" && value.owner_user_id.length > 0));
const claimBusiness = (row: ClaimRequestRow) => confirmedBusiness(row.business, row.business_id) ? row.business : null;

const PAGE_SIZE = 100;
const CLAIM_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const CLAIM_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
type ClaimDecision = "approved" | "rejected";
type ClaimFilter = "pending" | "approved" | "rejected" | "all";
type ClaimCursor = { time: string; id: string };
type ClaimPageScope = { viewer: string | undefined; filter: ClaimFilter; after: ClaimCursor | null };

function claimCursor(row: ClaimRequestRow | undefined): ClaimCursor | null {
  if (!row || !CLAIM_ID.test(row.id) || !CLAIM_TIME.test(row.created_at)) return null;
  // Keep the PostgreSQL microsecond precision for the next boundary.
  return { time: row.created_at, id: row.id };
}

const STATUS_LABEL: Record<string, string> = {
  pending: "En attente",
  approved: "Approuvée",
  rejected: "Rejetée",
};

const AdminClaims = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [rows, setRows] = useState<ClaimRequestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<ClaimFilter>("pending");
  const [pages, setPages] = useState<(ClaimCursor | null)[]>([null]);
  const [next, setNext] = useState<ClaimCursor | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [readScope, setReadScope] = useState<ClaimPageScope | null>(null);
  const after = pages[pages.length - 1];
  const scope = useMemo<ClaimPageScope>(() => ({ viewer: user?.id, filter, after }), [user?.id, filter, after]);
  const activeRead = useRef<ClaimPageScope | null>(null);
  const readVersion = useRef(0);
  const fetching = loading || readScope !== scope;
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [working, setWorking] = useState<string | null>(null);
  const decisionInFlight = useRef(false);
  const [readingBusiness, setReadingBusiness] = useState<Record<string, boolean>>({});
  const contextReads = useRef(new Set<string>());

  const load = useCallback(async () => {
    if (!scope.viewer || activeRead.current !== scope) return;
    const ticket = ++readVersion.current;
    setLoading(true);
    setReadFailed(false);
    try {
      let q = supabase.from("business_claim_requests")
        .select(`*, business:business_id(${BUSINESS_FIELDS})`)
        .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(PAGE_SIZE + 1);
      if (scope.after) {
        const { time, id } = scope.after;
        q = q.or(`created_at.lt.${time},and(created_at.eq.${time},id.lt.${id})`);
      }
      if (scope.filter !== "all") q = q.eq("status", scope.filter);
      const { data, error } = await q;
      if (ticket !== readVersion.current) return;
      if (error || !Array.isArray(data)) throw new Error("Lecture non confirmée");
      const page = data as ClaimRequestRow[];
      const cursor = page.length > PAGE_SIZE ? claimCursor(page[PAGE_SIZE - 1]) : null;
      if (page.length > PAGE_SIZE && !cursor) throw new Error("Curseur non confirmé");
      setRows(page.slice(0, PAGE_SIZE));
      setNext(cursor);
    } catch {
      if (ticket === readVersion.current) {
        setReadFailed(true);
        setNext(null);
      }
    } finally {
      if (ticket === readVersion.current) {
        setReadScope(scope);
        setLoading(false);
      }
    }
  }, [scope]);

  const retireRead = useCallback((retired: ClaimPageScope) => {
    if (activeRead.current === retired) {
      activeRead.current = null;
      readVersion.current++;
    }
  }, []);

  useEffect(() => {
    activeRead.current = scope;
    void load();
    return () => retireRead(scope);
  }, [load, retireRead, scope]);

  const readBusiness = async (id: string) => {
    const { data, error } = await supabase.from("businesses").select(BUSINESS_FIELDS)
      .eq("id", id).maybeSingle();
    if (error || !confirmedBusiness(data, id)) throw new Error("Fiche non vérifiée");
    return data;
  };

  const updateBusinessContext = (row: ClaimRequestRow, business: ClaimBusiness | null) => {
    setRows(current => current.map(item => item.id === row.id && item.business_id === row.business_id
      ? { ...item, business } : item));
  };

  const recheckBusiness = async (row: ClaimRequestRow) => {
    if (!user || contextReads.current.has(row.id)) return;
    contextReads.current.add(row.id);
    setReadingBusiness(current => ({ ...current, [row.id]: true }));
    try {
      const data = await readBusiness(row.business_id);
      if (activeRead.current === scope) updateBusinessContext(row, data);
    } catch {
      if (activeRead.current === scope) {
        toast({ title: "Fiche non vérifiée", description: "La fiche associée ne peut pas être confirmée.", variant: "destructive" });
      }
    } finally {
      contextReads.current.delete(row.id);
      setReadingBusiness(({ [row.id]: _finished, ...current }) => current);
    }
  };

  const finishDecision = async (
    row: ClaimRequestRow, decision: ClaimDecision, reviewer: string, adminNote: string | null, business: ClaimBusiness | null,
  ) => {
    let transferred = false;
    let transferId: string | null = null;

    if (decision === "approved" && business) {
      const existingOwner = business.owner_user_id;
      if (!existingOwner || existingOwner === row.user_id) {
        const update = existingOwner ? { is_claimed: true }
          : { is_claimed: true, owner_user_id: row.user_id };
        let match = supabase.from("businesses").update(update).eq("id", row.business_id)
          .eq("is_active", true).eq("is_claimed", business.is_claimed);
        match = existingOwner ? match.eq("owner_user_id", existingOwner) : match.is("owner_user_id", null);
        const { data, error } = await match.select("id,is_active,is_claimed,owner_user_id").maybeSingle();
        if (activeRead.current !== scope) return;
        if (error || data?.id !== row.business_id || data.is_active !== true || data.is_claimed !== true || data.owner_user_id !== row.user_id)
          throw new Error("Attribution non confirmée");
        transferred = !existingOwner;
      } else {
        // An assigned listing needs a separate transfer review, not a direct reassignment.
        const payload = buildOwnerTransferRequest({
          businessId: row.business_id,
          requestedOwnerUserId: row.user_id,
          currentOwnerUserId: existingOwner,
          claimRequestId: row.id,
          reason: adminNote ?? undefined,
        });
        const { data, error } = await supabase.from("business_owner_transfer_requests")
          .insert(payload).select("id,business_id,claim_request_id,requested_owner_user_id,current_owner_user_id,status").maybeSingle();
        if (activeRead.current !== scope) return;
        if (error || !data?.id || data.business_id !== row.business_id || data.claim_request_id !== row.id ||
            data.requested_owner_user_id !== row.user_id || data.current_owner_user_id !== existingOwner || data.status !== "pending")
          throw new Error("Demande de transfert non confirmée");
        transferId = data.id;
        const { error: auditErr } = await supabase.from("admin_audit_logs").insert(
          buildAdminAuditLogPayload({
            adminUserId: reviewer,
            action: "owner_transfer_requested",
            targetType: "business_owner_transfer_request",
            targetId: transferId,
            metadata: {
              business_id: row.business_id,
              claim_request_id: row.id,
              current_owner_user_id: existingOwner,
              requested_owner_user_id: row.user_id,
            },
          })
        );
        if (activeRead.current !== scope) return;
        if (auditErr) toast({ title: "Avertissement audit", description: auditErr.message, variant: "destructive" });
      }
    }

    const auditPayload = buildAdminAuditLogPayload({
      adminUserId: reviewer,
      action: decision === "approved" ? "claim_approved" : "claim_rejected",
      targetType: "business_claim_request",
      targetId: row.id,
      metadata: {
        business_id: row.business_id,
        claimant_user_id: row.user_id,
        ownership_transferred: transferred,
        transfer_request_created: transferId !== null,
        admin_note: adminNote,
      },
    });
    const { error: auditErr } = await supabase.from("admin_audit_logs").insert(auditPayload);
    if (activeRead.current !== scope) return;
    if (auditErr) {
      toast({ title: "Avertissement audit", description: auditErr.message, variant: "destructive" });
    }

    toast({
      title: decision === "approved"
        ? transferId
          ? "Demande approuvée, transfert propriétaire créé pour révision."
          : "Revendication approuvée"
        : "Revendication rejetée",
    });
    await load();
  };

  const decide = async (row: ClaimRequestRow, decision: ClaimDecision) => {
    const reviewer = user?.id;
    let business = claimBusiness(row);
    if (!reviewer || decisionInFlight.current || activeRead.current !== scope || row.status !== "pending" ||
        (decision === "approved" && business?.is_active !== true)) return;
    if (!confirm(decision === "approved" ? "Approuver cette revendication?" : "Rejeter cette revendication?")) return;

    decisionInFlight.current = true;
    setWorking(row.id);
    const adminNote = (notes[row.id] ?? row.admin_note ?? "").trim() || null;
    try {
      if (decision === "approved" && business) {
        let fresh: ClaimBusiness;
        try {
          fresh = await readBusiness(row.business_id);
        } catch {
          if (activeRead.current === scope) {
            updateBusinessContext(row, null);
            toast({ title: "Fiche non vérifiée", description: "Relisez la fiche avant de décider.", variant: "destructive" });
          }
          return;
        }
        if (activeRead.current !== scope) return;
        if (!fresh.is_active) {
          updateBusinessContext(row, fresh);
          toast({ title: "Fiche inactive", description: "L’approbation est indisponible.", variant: "destructive" });
          return;
        }
        if (fresh.owner_user_id !== business.owner_user_id || fresh.is_claimed !== business.is_claimed) {
          updateBusinessContext(row, fresh);
          toast({ title: "La fiche a changé", description: "Vérifiez la fiche et le propriétaire avant de décider.", variant: "destructive" });
          return;
        }
        business = fresh;
      }
      try {
        const { data, error } = await supabase.from("business_claim_requests").update({
          status: decision, admin_note: adminNote, reviewed_by: reviewer, reviewed_at: new Date().toISOString(),
        }).eq("id", row.id).eq("status", "pending").eq("updated_at", row.updated_at)
          .select("id,status,reviewed_by,admin_note").maybeSingle();
        if (error || data?.id !== row.id || data.status !== decision || data.reviewed_by !== reviewer || data.admin_note !== adminNote) {
          throw new Error("Décision non confirmée");
        }
      } catch {
        if (activeRead.current === scope) {
          toast({ title: "Décision non confirmée", description: "La file est relue sans renvoyer la décision. Votre note est conservée.", variant: "destructive" });
          await load();
        }
        return;
      }
      if (activeRead.current === scope) await finishDecision(row, decision, reviewer, adminNote, business);
    } catch {
      if (activeRead.current === scope) {
        toast({
          title: "Décision enregistrée, suivi non confirmé",
          description: "Consultez les demandes approuvées et vérifiez la fiche ou les transferts. Aucun suivi n’a été rejoué.",
          variant: "destructive",
        });
        await load();
      }
    } finally {
      decisionInFlight.current = false;
      setWorking(null);
    }
  };

  return (
    <AdminLayout title="Revendications de commerces">
      <div className="flex items-center gap-2 mb-4 flex-wrap">
        {(["pending", "approved", "rejected", "all"] as const).map((f) => (
          <button
            key={f}
            type="button"
            disabled={working !== null}
            onClick={() => { setFilter(f); setPages([null]); }}
            className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${
              filter === f ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground"
            }`}
          >
            {f === "all" ? "Toutes" : STATUS_LABEL[f]}
          </button>
        ))}
      </div>

      {fetching ? (
        <p role="status" className="text-muted-foreground">Chargement…</p>
      ) : readFailed ? (
        <div className="space-y-2">
          <p role="alert">Impossible de lire les demandes.</p>
          <Button type="button" size="sm" variant="outline" onClick={() => void load()}>Réessayer</Button>
        </div>
      ) : rows.length === 0 ? (
        <p className="text-muted-foreground">{pages.length > 1 ? "Aucune demande sur cette page." : "Aucune demande."}</p>
      ) : (
        <div className="space-y-3">
          {rows.map((row) => {
            const business = claimBusiness(row);
            return <Card key={row.id} className="p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-foreground">{business?.name ?? row.business_id}</p>
                  <p className="text-xs text-muted-foreground">
                    {business?.city ?? ""} · {new Date(row.created_at).toLocaleDateString("fr-CA")}
                  </p>
                </div>
                <span className="text-[10px] uppercase font-bold px-2 py-1 rounded-full bg-secondary text-secondary-foreground">
                  {STATUS_LABEL[row.status] ?? row.status}
                </span>
              </div>

              <div className="text-sm text-foreground space-y-1">
                <p><span className="text-muted-foreground">Contact:</span> {row.contact_name}</p>
                <p><span className="text-muted-foreground">Courriel:</span> {row.business_email}</p>
                {row.business_phone && <p><span className="text-muted-foreground">Téléphone:</span> {row.business_phone}</p>}
                {row.message && <p className="text-muted-foreground italic">"{row.message}"</p>}
                {row.evidence_url && (
                  <a href={row.evidence_url} target="_blank" rel="noreferrer" className="text-primary text-xs inline-flex items-center gap-1">
                    <ExternalLink size={12} /> Preuve
                  </a>
                )}
              </div>

              {row.status === "pending" ? (
                <>
                  {business?.is_active !== true && (
                    <div className="space-y-2">
                      <p className="text-sm text-muted-foreground">
                        {business ? "Fiche inactive." : "Fiche non vérifiée."} L’approbation est indisponible.
                      </p>
                      <Button type="button" size="sm" variant="outline" disabled={working === row.id || readingBusiness[row.id]}
                        onClick={() => void recheckBusiness(row)}>
                        {readingBusiness[row.id] ? "Lecture en cours…" : "Relire la fiche"}
                      </Button>
                    </div>
                  )}
                  <Textarea
                    disabled={working === row.id}
                    value={notes[row.id] ?? ""}
                    onChange={(e) => setNotes({ ...notes, [row.id]: e.target.value })}
                    placeholder="Note admin (facultatif)…"
                    rows={2}
                    maxLength={500}
                  />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="outline" onClick={() => void decide(row, "rejected")} disabled={working !== null}>
                      {working === row.id ? <Loader2 size={12} className="animate-spin mr-1" /> : <X size={12} className="mr-1" />}
                      Rejeter
                    </Button>
                    <Button size="sm" onClick={() => void decide(row, "approved")} disabled={working !== null || business?.is_active !== true}>
                      {working === row.id ? <Loader2 size={12} className="animate-spin mr-1" /> : <Check size={12} className="mr-1" />}
                      Approuver
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  {row.status === "approved" && (!business || !business.is_claimed || business.owner_user_id !== row.user_id) && (
                    <div className="border-t pt-2 text-sm">
                      <p>{business ? "La fiche n’est pas attribuée au demandeur." : "L’attribution de la fiche n’est pas vérifiable."}</p>
                      <a href="/admin/owner-transfers" className="text-primary underline">Consulter les transferts de propriété</a>
                    </div>
                  )}
                  {row.admin_note && <p className="text-xs text-muted-foreground border-t pt-2">Note: {row.admin_note}</p>}
                </>
              )}
            </Card>;
          })}
        </div>
      )}
      {(pages.length > 1 || (!fetching && next)) && (
        <nav aria-label="Pages de revendications" className="flex items-center justify-between gap-2 mt-4">
          <Button type="button" size="sm" variant="outline" disabled={fetching || working !== null || pages.length === 1}
            onClick={() => setPages(current => current.slice(0, -1))}>Page précédente</Button>
          <span className="text-sm text-muted-foreground">Page {pages.length}</span>
          <Button type="button" size="sm" variant="outline" disabled={fetching || working !== null || !next}
            onClick={() => { if (next) setPages(current => [...current, next]); }}>Page suivante</Button>
        </nav>
      )}
    </AdminLayout>
  );
};

export default AdminClaims;
