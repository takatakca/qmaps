import { useEffect, useMemo, useState } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ADMIN_AUDIT_ACTION_LABELS, ADMIN_AUDIT_ACTIONS, summarizeAuditLogs } from "@/lib/adminAudit";

interface AuditRow {
  id: string;
  admin_user_id: string;
  action: string;
  target_type: string;
  target_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

const PAGE_SIZE = 200;
const AUDIT_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const AUDIT_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
type AuditCursor = { time: string; id: string };
type AuditScope = { account: string; action: string; target: string; after: AuditCursor | null; attempt: number };
type AuditRead = { scope: AuditScope; rows: AuditRow[] | null; next: AuditCursor | null };

function auditCursor(row: AuditRow | undefined): AuditCursor | null {
  if (!row || typeof row.id !== "string" || row.id.length !== 36 || !AUDIT_ID.test(row.id) ||
      typeof row.created_at !== "string" || row.created_at.trim() !== row.created_at ||
      !AUDIT_TIME.test(row.created_at) || !Number.isFinite(Date.parse(row.created_at))) return null;
  // Keep PostgreSQL's exact timestamp precision, never reformat via Date.
  return { time: row.created_at, id: row.id };
}

function AuditLog({ account }: { account: string }) {
  const [read, setRead] = useState<AuditRead | null>(null);
  const [seenTargets, setSeenTargets] = useState<{ account: string | undefined; values: string[] }>({ account: undefined, values: [] });
  const [actionFilter, setActionFilter] = useState("all");
  const [targetFilter, setTargetFilter] = useState("all");
  const [attempt, setAttempt] = useState(0);
  const [pages, setPages] = useState<(AuditCursor | null)[]>([null]);
  const after = pages[pages.length - 1];
  const scope = useMemo<AuditScope>(() => ({
    account, action: actionFilter, target: targetFilter, after, attempt,
  }), [account, actionFilter, targetFilter, after, attempt]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        let query = supabase.from("admin_audit_logs").select("*")
          .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(PAGE_SIZE + 1);
        if (scope.after) {
          const { time, id } = scope.after;
          query = query.or(`created_at.lt.${time},and(created_at.eq.${time},id.lt.${id})`);
        }
        if (scope.action !== "all") query = query.eq("action", scope.action);
        if (scope.target !== "all") query = query.eq("target_type", scope.target);
        const { data, error } = await query.abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error || !Array.isArray(data)) throw new Error("Audit read failed");
        const rows = (data as AuditRow[]).slice(0, PAGE_SIZE);
        const next = data.length > PAGE_SIZE ? auditCursor(rows[PAGE_SIZE - 1]) : null;
        if (data.length > PAGE_SIZE && !next) throw new Error("Audit cursor not confirmed");
        setRead({ scope, rows, next });
        setSeenTargets(previous => ({
          account: scope.account,
          values: [...new Set([
            ...(previous.account === scope.account ? previous.values : []),
            ...rows.map(row => row.target_type),
          ])],
        }));
      } catch {
        if (!controller.signal.aborted) setRead({ scope, rows: null, next: null });
      }
    })();
    return () => controller.abort();
  }, [scope]);

  const current = read?.scope === scope ? read : null;
  const rows = current?.rows ?? [];
  const targetTypes = [...new Set([
    ...(seenTargets.account === scope.account ? seenTargets.values : []),
    ...(targetFilter === "all" ? [] : [targetFilter]),
  ])].sort();
  const summary = summarizeAuditLogs(rows);

  return (
    <>
      <div className="flex flex-wrap gap-2 mb-4">
        <Select value={actionFilter} onValueChange={action => { setActionFilter(action); setPages([null]); }}>
          <SelectTrigger className="w-56" aria-label="Filtrer par action"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Toutes les actions</SelectItem>
            {ADMIN_AUDIT_ACTIONS.map((a) => (
              <SelectItem key={a} value={a}>{ADMIN_AUDIT_ACTION_LABELS[a]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={targetFilter} onValueChange={target => { setTargetFilter(target); setPages([null]); }}>
          <SelectTrigger className="w-48" aria-label="Filtrer par cible"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Toutes les cibles</SelectItem>
            {targetTypes.map((t) => (
              <SelectItem key={t} value={t}>{t}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {current?.rows && (
        <Card className="p-3 mb-4">
          <p className="text-xs text-muted-foreground mb-1">Résumé (vue actuelle)</p>
          <div className="flex flex-wrap gap-2">
            {Object.entries(summary).length === 0 ? (
              <span className="text-xs text-muted-foreground">Aucune action</span>
            ) : (
              Object.entries(summary).map(([k, v]) => (
                <span key={k} className="text-xs px-2 py-1 rounded-full bg-secondary">
                  {ADMIN_AUDIT_ACTION_LABELS[k as never] ?? k}: {v}
                </span>
              ))
            )}
          </div>
        </Card>
      )}

      {!current ? (
        <p role="status" className="text-muted-foreground">Chargement…</p>
      ) : current.rows === null ? (
        <div className="space-y-2">
          <p role="alert">Impossible de charger le journal d’audit.</p>
          <Button type="button" variant="outline" onClick={() => setAttempt(value => value + 1)}>Réessayer</Button>
        </div>
      ) : rows.length === 0 ? (
        <p className="text-muted-foreground">Aucune entrée.</p>
      ) : (
        <div className="space-y-2">
          {rows.map((r) => (
            <Card key={r.id} className="p-3 text-sm">
              <div className="flex justify-between gap-2 flex-wrap">
                <span className="font-medium">
                  {ADMIN_AUDIT_ACTION_LABELS[r.action as never] ?? r.action}
                </span>
                <span className="text-xs text-muted-foreground">
                  {new Date(r.created_at).toLocaleString("fr-CA")}
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                {r.target_type} {r.target_id ? `· ${r.target_id}` : ""}
              </p>
              <p className="text-[10px] text-muted-foreground font-mono mt-1">
                admin: {r.admin_user_id}
              </p>
              {r.metadata && Object.keys(r.metadata).length > 0 && (
                <pre className="text-[10px] mt-2 p-2 bg-muted rounded overflow-x-auto">
                  {JSON.stringify(r.metadata, null, 2)}
                </pre>
              )}
            </Card>
          ))}
        </div>
      )}
      {(pages.length > 1 || current?.next) && (
        <nav aria-label="Pages du journal d’audit" className="mt-4 flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" disabled={pages.length === 1}
            onClick={() => setPages(pages.slice(0, -1))}>Entrées plus récentes</Button>
          <span className="text-sm text-muted-foreground">Page {pages.length}</span>
          <Button type="button" variant="outline" disabled={!current?.next}
            onClick={() => { if (current?.next) setPages([...pages, current.next]); }}>Entrées plus anciennes</Button>
        </nav>
      )}
    </>
  );
}

const AdminAuditLogs = () => {
  const { user } = useAuth();
  return <AdminLayout title="Journal d'audit">{user && <AuditLog key={user.id} account={user.id} />}</AdminLayout>;
};

export default AdminAuditLogs;
