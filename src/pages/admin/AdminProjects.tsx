import { useEffect, useState, useCallback, useRef } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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

type ProjectList =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "ready"; items: ProjectRequest[] };

const AdminProjects = () => {
  const [list, setList] = useState<ProjectList>({ status: "loading" });
  const readId = useRef(0);
  const invalidateRead = useCallback(() => { readId.current++; }, []);

  const load = useCallback(async () => {
    const id = ++readId.current;
    setList({ status: "loading" });
    try {
      const { data, error } = await supabase.from("project_requests")
        .select("id,title,status,city,urgency,created_at,user_id")
        .order("created_at", { ascending: false }).limit(100);
      if (readId.current !== id) return;
      setList(error || !Array.isArray(data) ? { status: "unavailable" } : { status: "ready", items: data });
    } catch {
      if (readId.current === id) setList({ status: "unavailable" });
    }
  }, []);

  useEffect(() => {
    void load();
    return invalidateRead;
  }, [load, invalidateRead]);

  return (
    <AdminLayout title="Projets">
      {list.status === "loading" ? <p role="status" className="text-muted-foreground">Chargement…</p> :
        list.status === "unavailable" ?
          <Card className="p-8 text-center space-y-3">
            <p role="alert">Impossible de charger les projets.</p>
            <Button type="button" variant="outline" onClick={() => void load()}>Réessayer</Button>
          </Card> :
        list.items.length === 0 ? <Card className="p-8 text-center"><p className="text-muted-foreground">Aucun projet.</p></Card> :
        <div className="space-y-3">
          {list.items.map(p => (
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
    </AdminLayout>
  );
};

export default AdminProjects;
