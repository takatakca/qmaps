import { useEffect, useState } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { formatDistanceToNow } from "date-fns";
import { fr } from "date-fns/locale";

interface ProjectRequest {
  id: string;
  title: string;
  status: string;
  city: string | null;
  urgency: string;
  created_at: string;
  user_id: string;
}

type ProjectCursor = Pick<ProjectRequest, "created_at" | "id">;
type Page =
  | { status: "unavailable" }
  | { status: "ready"; items: ProjectRequest[]; next: ProjectCursor | null };
type ProjectRead = { pages: (ProjectCursor | null)[]; attempt: number; page: Page };

const PAGE_SIZE = 100;
const PROJECT_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const PROJECT_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function projectCursor(row: ProjectRequest | undefined): ProjectCursor {
  if (typeof row?.id !== "string" || row.id.length !== 36 || !PROJECT_ID.test(row.id) ||
      typeof row.created_at !== "string" || row.created_at.trim() !== row.created_at ||
      !PROJECT_TIME.test(row.created_at) || !Number.isFinite(Date.parse(row.created_at))) {
    throw new Error("Project cursor unavailable");
  }
  return { created_at: row.created_at, id: row.id };
}

function ProjectList() {
  const [pages, setPages] = useState<(ProjectCursor | null)[]>([null]);
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<ProjectRead | null>(null);
  const page = read?.pages === pages && read.attempt === attempt ? read.page : null;
  const next = page?.status === "ready" ? page.next : null;

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        let query = supabase.from("project_requests")
          .select("id,title,status,city,urgency,created_at,user_id")
          .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(PAGE_SIZE + 1);
        const after = pages[pages.length - 1];
        if (after) {
          // Preserve PostgreSQL's timestamp precision when several projects share the same date.
          const { created_at: time, id } = after;
          query = query.or(`created_at.lt.${time},and(created_at.eq.${time},id.lt.${id})`);
        }
        const { data, error } = await query.abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error || !Array.isArray(data)) throw new Error("Project read failed");
        const items = data.slice(0, PAGE_SIZE);
        const next = data.length > PAGE_SIZE ? projectCursor(items[PAGE_SIZE - 1]) : null;
        setRead({ pages, attempt, page: { status: "ready", items, next } });
      } catch {
        if (!controller.signal.aborted) setRead({ pages, attempt, page: { status: "unavailable" } });
      }
    };
    void load();
    return () => controller.abort();
  }, [pages, attempt]);

  return (
    <>
      {!page ? <p role="status" className="text-muted-foreground">Chargement…</p> :
        page.status === "unavailable" ?
          <Card className="p-8 text-center space-y-3">
            <p role="alert">Impossible de charger les projets.</p>
            <Button type="button" variant="outline" onClick={() => setAttempt(value => value + 1)}>Réessayer</Button>
          </Card> :
        page.items.length === 0 ? <Card className="p-8 text-center"><p className="text-muted-foreground">Aucun projet.</p></Card> :
        <div className="space-y-3">
          {page.items.map(p => (
            <Card key={p.id} className="p-4">
              <div className="flex items-start justify-between gap-2 flex-wrap">
                <div>
                  <p className="font-medium">{p.title}</p>
                  <p className="text-sm text-muted-foreground">{p.city || "—"} · {p.urgency}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="outline">{p.status}</Badge>
                  <span className="text-xs text-muted-foreground">
                    {formatDistanceToNow(new Date(p.created_at), { addSuffix: true, locale: fr })}
                  </span>
                </div>
              </div>
            </Card>
          ))}
        </div>
      }
      {(pages.length > 1 || next) && (
        <nav aria-label="Pages des projets" className="mt-4 flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" disabled={pages.length === 1}
            onClick={() => setPages(pages.slice(0, -1))}>Projets plus récents</Button>
          <span className="text-sm text-muted-foreground">Page {pages.length}</span>
          <Button type="button" variant="outline" disabled={!next}
            onClick={() => { if (next) setPages([...pages, next]); }}>Projets plus anciens</Button>
        </nav>
      )}
    </>
  );
}

export default function AdminProjects() {
  const { user, loading } = useAuth();
  return <AdminLayout title="Projets">{!loading && user && <ProjectList key={user.id} />}</AdminLayout>;
}
