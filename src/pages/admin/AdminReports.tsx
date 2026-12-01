import { useEffect, useRef, useState } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { useAdminReports, type ReportRow, type ReportStatus, type ReportTargetType } from "@/hooks/useReports";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { formatDistanceToNow } from "date-fns";
import { fr } from "date-fns/locale";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { buildAdminAuditLogPayload } from "@/lib/adminAudit";
import { isOneOf } from "@/lib/errors";

const STATUS_COLORS: Record<ReportStatus, string> = {
  open: "bg-destructive/10 text-destructive",
  reviewing: "bg-amber-500/10 text-amber-700",
  resolved: "bg-green-500/10 text-green-700",
  dismissed: "bg-muted text-muted-foreground",
};

const TARGET_LABELS: Record<ReportTargetType, string> = {
  business: "Entreprise",
  review: "Avis",
  business_photo: "Photo entreprise",
  review_photo: "Photo avis",
  user: "Utilisateur",
  project_request: "Projet",
  project_quote: "Devis",
  message: "Message",
};

const ReportQueue = ({ reviewer }: { reviewer: string }) => {
  const [statusFilter, setStatusFilter] = useState<ReportStatus | "all">("open");
  const [typeFilter, setTypeFilter] = useState<ReportTargetType | "all">("all");
  const { reports, loading, readError, refresh, updateStatus, movingPage, pageReadInFlight, pageError, pageNumber, hasNext, previousPage, nextPage } =
    useAdminReports({ status: statusFilter, target_type: typeFilter });
  const [openId, setOpenId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [deciding, setDeciding] = useState(false);
  const [decisionUnconfirmed, setDecisionUnconfirmed] = useState(false);
  const decisionInFlight = useRef(false);
  const queueMounted = useRef(false);
  useEffect(() => {
    queueMounted.current = true;
    return () => { queueMounted.current = false; };
  }, []);
  const { toast } = useToast();
  const paginationLocked = loading || movingPage || deciding || decisionUnconfirmed || readError;
  const refreshReports = async () => {
    if (await refresh()) setDecisionUnconfirmed(false);
  };

  const handleAction = async (report: ReportRow, status: Exclude<ReportStatus, "open">) => {
    if (decisionInFlight.current || decisionUnconfirmed || loading || readError || pageReadInFlight()) return;
    decisionInFlight.current = true;
    setDeciding(true);
    setDecisionUnconfirmed(false);
    try {
      try {
        await updateStatus(report, reviewer, status, note);
      } catch {
        setDecisionUnconfirmed(true);
        return;
      }
      if (!queueMounted.current) return;
      // A refused audit does not invalidate the already confirmed decision.
      try {
        const payload = buildAdminAuditLogPayload({
          adminUserId: reviewer,
          action: status === "dismissed" ? "report_dismissed" : "report_reviewed",
          targetType: "report",
          targetId: report.id,
          metadata: { new_status: status, internal_note: note },
        });
        const { error } = await supabase.from("admin_audit_logs").insert(payload);
        if (error) throw error;
        if (queueMounted.current) toast({ title: "Signalement mis à jour" });
      } catch {
        if (queueMounted.current) toast({ title: "Signalement mis à jour, audit non confirmé", variant: "destructive" });
      }
      if (!queueMounted.current) return;
      setOpenId(null);
      setNote("");
      await refreshReports();
    } finally {
      decisionInFlight.current = false;
      setDeciding(false);
    }
  };

  return (
    <AdminLayout title="Signalements">
      <div className="flex flex-wrap gap-2 mb-4">
        <Select disabled={deciding} value={statusFilter} onValueChange={(value) => {
          if (isOneOf(value, ["all", "open", "reviewing", "resolved", "dismissed"] as const)) setStatusFilter(value);
        }}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tous</SelectItem>
            <SelectItem value="open">Ouverts</SelectItem>
            <SelectItem value="reviewing">En cours</SelectItem>
            <SelectItem value="resolved">Résolus</SelectItem>
            <SelectItem value="dismissed">Rejetés</SelectItem>
          </SelectContent>
        </Select>
        <Select disabled={deciding} value={typeFilter} onValueChange={(value) => {
          if (value === "all" || value in TARGET_LABELS) setTypeFilter(value as ReportTargetType | "all");
        }}>
          <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tous les types</SelectItem>
            {Object.entries(TARGET_LABELS).map(([k, v]) => (
              <SelectItem key={k} value={k}>{v}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {readError && (
        <div role="alert" className="mb-4 space-y-2">
          <p className="text-sm text-destructive">Impossible d’actualiser les signalements.</p>
          <Button type="button" size="sm" variant="outline" onClick={() => void refreshReports()}>Relire les signalements</Button>
        </div>
      )}
      {loading ? (
        <p className="text-muted-foreground">Chargement...</p>
      ) : reports.length === 0 && readError ? null : reports.length === 0 ? (
        <Card className="p-8 text-center">
          <p className="text-muted-foreground">{pageNumber > 1 ? "Aucun signalement sur cette page." : "Aucun signalement."}</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {reports.map((r) => (
            <Card key={r.id} className="p-4">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge className={STATUS_COLORS[r.status]}>{r.status}</Badge>
                    <Badge variant="outline">{TARGET_LABELS[r.target_type]}</Badge>
                    <span className="text-xs text-muted-foreground">
                      {formatDistanceToNow(new Date(r.created_at), { addSuffix: true, locale: fr })}
                    </span>
                  </div>
                  <p className="font-medium mt-2">Motif : {r.reason}</p>
                  {r.details && <p className="text-sm text-muted-foreground mt-1">{r.details}</p>}
                  <p className="text-xs text-muted-foreground mt-2 font-mono">Cible : {r.target_id}</p>
                  {r.internal_note && (
                    <p className="text-xs mt-2 p-2 bg-muted rounded">Note : {r.internal_note}</p>
                  )}
                </div>
              </div>

              {openId === r.id ? (
                <div className="mt-3 space-y-2">
                  <Label className="text-xs">Note interne (facultatif)</Label>
                  <Textarea aria-label="Note interne" value={note} disabled={deciding} onChange={(e) => setNote(e.target.value)} rows={2} />
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={deciding || movingPage || readError || decisionUnconfirmed} onClick={() => void handleAction(r, "reviewing")}>En cours</Button>
                    <Button size="sm" disabled={deciding || movingPage || readError || decisionUnconfirmed} onClick={() => void handleAction(r, "resolved")}>Résolu</Button>
                    <Button size="sm" variant="secondary" disabled={deciding || movingPage || readError || decisionUnconfirmed} onClick={() => void handleAction(r, "dismissed")}>Rejeter</Button>
                    <Button size="sm" variant="ghost" disabled={deciding} onClick={() => { setOpenId(null); setNote(""); }}>Annuler</Button>
                  </div>
                  {decisionUnconfirmed && (
                    <div className="space-y-2">
                      <p role="alert" className="text-sm text-destructive">Décision non confirmée. Vérifiez le signalement avant de réessayer.</p>
                      <Button type="button" size="sm" variant="outline" onClick={() => void refreshReports()}>Actualiser les signalements</Button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="mt-3">
                  <Button size="sm" variant="outline" disabled={deciding || movingPage || readError} onClick={() => { setOpenId(r.id); setNote(r.internal_note || ""); setDecisionUnconfirmed(false); }}>
                    Modérer
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      {pageError && <p role="alert" className="mt-4 text-sm text-destructive">Impossible de charger cette page de signalements.</p>}
      {(hasNext || pageNumber > 1) && (
        <nav aria-label="Pages de signalements" className="mt-4 flex items-center gap-3">
          <Button type="button" size="sm" variant="outline"
            disabled={pageNumber === 1 || paginationLocked}
            onClick={() => { if (!decisionInFlight.current && !paginationLocked) void previousPage(); }}>Plus récents</Button>
          <span role="status" className="text-sm text-muted-foreground">{movingPage ? "Chargement…" : `Page ${pageNumber}`}</span>
          <Button type="button" size="sm" variant="outline"
            disabled={!hasNext || paginationLocked}
            onClick={() => { if (!decisionInFlight.current && !paginationLocked) void nextPage(); }}>Plus anciens</Button>
        </nav>
      )}
    </AdminLayout>
  );
};

const AdminReports = () => {
  const { user } = useAuth();
  return user ? <ReportQueue key={user.id} reviewer={user.id} /> : <AdminLayout title="Signalements">{null}</AdminLayout>;
};

export default AdminReports;
