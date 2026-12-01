import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import AdminLayout from "@/components/admin/AdminLayout";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Flag, Building2, MessageSquare, Briefcase, ShieldAlert, ArrowRightLeft, ScrollText, ListChecks, Tag } from "lucide-react";
import { ADMIN_AUDIT_ACTION_LABELS } from "@/lib/adminAudit";

type CounterRead = PromiseSettledResult<{ count: number | null; error: unknown }>;
type AuditSummaryRow = { id: string; action: string; created_at: string };
type DashboardScope = { account: string | undefined; attempt: number };
type DashboardRead = {
  scope: DashboardScope;
  stats: Record<"openReports" | "pendingClaims" | "pendingClaimRequests" | "pendingOwnerTransfers" |
    "recentReviews" | "recentBusinesses" | "recentProjects" | "categories", number | null>;
  audits: AuditSummaryRow[] | null;
};

function verifiedCount(read: CounterRead): number | null {
  if (read.status !== "fulfilled" || read.value.error) return null;
  const count = read.value.count;
  return typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : null;
}

const AdminDashboard = () => {
  const { user } = useAuth();
  const [read, setRead] = useState<DashboardRead | null>(null);
  const [attempt, setAttempt] = useState(0);
  const scope = useMemo<DashboardScope>(() => ({ account: user?.id, attempt }), [user?.id, attempt]);

  useEffect(() => {
    if (!scope.account) return;
    const controller = new AbortController();
    const { signal } = controller;
    const load = async () => {
      const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      const [reports, claims, claimRequests, transfers, reviews, businesses, projects, categories, audits] = await Promise.allSettled([
        supabase.from("reports").select("id", { count: "exact", head: true }).eq("status", "open").abortSignal(signal),
        supabase.from("business_claims").select("id", { count: "exact", head: true }).eq("status", "pending").abortSignal(signal),
        supabase.from("business_claim_requests").select("id", { count: "exact", head: true }).eq("status", "pending").abortSignal(signal),
        supabase.from("business_owner_transfer_requests").select("id", { count: "exact", head: true }).eq("status", "pending").abortSignal(signal),
        supabase.from("reviews").select("id", { count: "exact", head: true }).gte("created_at", since).abortSignal(signal),
        supabase.from("businesses").select("id", { count: "exact", head: true }).gte("created_at", since).abortSignal(signal),
        supabase.from("project_requests").select("id", { count: "exact", head: true }).gte("created_at", since).abortSignal(signal),
        supabase.from("categories").select("id", { count: "exact", head: true }).abortSignal(signal),
        supabase.from("admin_audit_logs").select("id, action, created_at").order("created_at", { ascending: false }).limit(5).abortSignal(signal),
      ]);
      if (signal.aborted) return;
      setRead({
        scope,
        stats: {
          openReports: verifiedCount(reports),
          pendingClaims: verifiedCount(claims),
          pendingClaimRequests: verifiedCount(claimRequests),
          pendingOwnerTransfers: verifiedCount(transfers),
          recentReviews: verifiedCount(reviews),
          recentBusinesses: verifiedCount(businesses),
          recentProjects: verifiedCount(projects),
          categories: verifiedCount(categories),
        },
        audits: audits.status === "fulfilled" && !audits.value.error && Array.isArray(audits.value.data)
          ? audits.value.data : null,
      });
    };
    void load();
    return () => controller.abort();
  }, [scope]);

  const current = read?.scope === scope ? read : null;
  const stats = current?.stats;
  const recentAudits = current?.audits ?? null;
  const cards = [
    { label: "Signalements ouverts", value: stats?.openReports, icon: Flag, to: "/admin/reports", tone: "text-destructive" },
    { label: "Réclamations en attente", value: stats?.pendingClaims, icon: ShieldAlert, to: "/admin/businesses?tab=claims", tone: "text-amber-600" },
    { label: "Demandes structurées", value: stats?.pendingClaimRequests, icon: ShieldAlert, to: "/admin/claims", tone: "text-amber-600" },
    { label: "Transferts en attente", value: stats?.pendingOwnerTransfers, icon: ArrowRightLeft, to: "/admin/owner-transfers", tone: "text-amber-600" },
    { label: "Avis (7j)", value: stats?.recentReviews, icon: MessageSquare, to: "/admin/reviews", tone: "text-foreground" },
    { label: "Entreprises (7j)", value: stats?.recentBusinesses, icon: Building2, to: "/admin/businesses", tone: "text-foreground" },
    { label: "Projets (7j)", value: stats?.recentProjects, icon: Briefcase, to: "/admin/projects", tone: "text-foreground" },
    { label: "Catégories", value: stats?.categories, icon: Tag, to: "/admin/categories", tone: "text-foreground" },
  ];
  const incomplete = cards.some(card => card.value == null) || recentAudits === null;

  const quickLinks = [
    { label: "Revendications", to: "/admin/claims" },
    { label: "Transferts propriétaire", to: "/admin/owner-transfers" },
    { label: "Signalements", to: "/admin/reports" },
    { label: "Catégories", to: "/admin/categories" },
    { label: "Avis", to: "/admin/reviews" },
    { label: "Journal d'audit", to: "/admin/audit-logs" },
    { label: "Commerces", to: "/admin/businesses" },
    { label: "Console QMAPS", to: "/console" },
    { label: "Statut de lancement", to: "/admin/launch-status" },
  ];

  return (
    <AdminLayout title="Tableau de bord">
      {!current ? (
        <p role="status" className="text-muted-foreground">Chargement…</p>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {cards.map((c) => (
              <Link key={c.label} to={c.to}>
                <Card className="p-4 hover:shadow-md transition-shadow">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-sm text-muted-foreground">{c.label}</p>
                      <p className={c.value == null ? "text-sm text-muted-foreground mt-1" : `text-3xl font-bold mt-1 ${c.tone}`}>
                        {c.value ?? "Non vérifié"}
                      </p>
                    </div>
                    <c.icon size={24} className="text-muted-foreground" />
                  </div>
                </Card>
              </Link>
            ))}
          </div>

          {incomplete && (
            <Button type="button" variant="outline" className="mt-4" onClick={() => setAttempt(value => value + 1)}>
              Réessayer les lectures
            </Button>
          )}

          <Card className="p-4 mt-4">
            <div className="flex items-center gap-2 mb-3">
              <ListChecks size={16} />
              <h3 className="font-semibold">Liens rapides</h3>
            </div>
            <div className="flex flex-wrap gap-2">
              {quickLinks.map((q) => (
                <Link key={q.to} to={q.to} className="text-xs px-3 py-1.5 rounded-full border border-border hover:bg-secondary transition-colors">
                  {q.label}
                </Link>
              ))}
            </div>
          </Card>

          <Card className="p-4 mt-4">
            <div className="flex items-center gap-2 mb-3">
              <ScrollText size={16} />
              <h3 className="font-semibold">Actions admin récentes</h3>
            </div>
            {recentAudits === null ? (
              <p role="status" className="text-sm text-muted-foreground">Historique récent indisponible.</p>
            ) : recentAudits.length === 0 ? (
              <p className="text-sm text-muted-foreground">Aucune action récente.</p>
            ) : (
              <ul className="space-y-1">
                {recentAudits.map((a) => (
                  <li key={a.id} className="text-sm flex justify-between gap-2">
                    <span>{ADMIN_AUDIT_ACTION_LABELS[a.action as never] ?? a.action}</span>
                    <span className="text-xs text-muted-foreground">
                      {new Date(a.created_at).toLocaleString("fr-CA")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Link to="/admin/audit-logs" className="text-xs text-primary mt-2 inline-block">Voir tout →</Link>
          </Card>
        </>
      )}
    </AdminLayout>
  );
};

export default AdminDashboard;
