import { useCallback, useEffect, useState, useRef } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";

interface Photo {
  id: string;
  url: string;
  created_at: string;
  business_id?: string;
  review_id?: string;
}

type PhotoTable = "business_photos" | "review_photos";
type PhotoCursor = Pick<Photo, "id" | "created_at">;
type GalleryRead = { status: "loading" } | { status: "failed" } | {
  status: "ready";
  photos: Photo[];
  next: PhotoCursor | null;
  more: "idle" | "loading" | "failed";
};
const PAGE_SIZE = 60;
const PHOTO_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const PHOTO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function photoCursor({ id, created_at }: Photo): PhotoCursor {
  if (!PHOTO_ID.test(id) || typeof created_at !== "string" || !PHOTO_TIME.test(created_at) ||
      !Number.isFinite(Date.parse(created_at))) throw new Error("Photo cursor unavailable");
  return { id, created_at };
}

function useGallery(table: PhotoTable) {
  const [read, setRead] = useState<GalleryRead>({ status: "loading" });
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async (after?: PhotoCursor) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setRead(current => after && current.status === "ready"
      ? { ...current, more: "loading" } : { status: "loading" });
    try {
      const source = table === "business_photos"
        ? supabase.from("business_photos").select("id,url,created_at,business_id")
        : supabase.from("review_photos").select("id,url,created_at,review_id");
      let query = source.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(PAGE_SIZE + 1);
      if (after) {
        const { id, created_at: time } = after;
        query = query.or(`created_at.lt.${time},and(created_at.eq.${time},id.lt.${id})`);
      }
      const { data, error, status } = await query.abortSignal(signal);
      if (signal.aborted) return;
      if (error || status !== 200 || !Array.isArray(data) || data.length > PAGE_SIZE + 1 ||
          data.some(photo => !photo || typeof photo.id !== "string" || !photo.id.trim() ||
            typeof photo.url !== "string" || !photo.url.trim())) throw new Error("Gallery unavailable");
      const page = data.slice(0, PAGE_SIZE);
      const next = data.length > PAGE_SIZE ? photoCursor(page[PAGE_SIZE - 1]) : null;
      if (next && next.id === after?.id) throw new Error("Photo cursor did not advance");
      setRead(current => ({
        status: "ready", next, more: "idle",
        photos: after && current.status === "ready" ? [...current.photos, ...page] : page,
      }));
    } catch {
      if (!signal.aborted) setRead(current => after && current.status === "ready"
        ? { ...current, more: "failed" } : { status: "failed" });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [table]);
  useEffect(() => {
    void load();
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [load]);
  return {
    read,
    retry: () => void load(),
    loadMore: () => { if (read.status === "ready" && read.next) void load(read.next); },
    removePhoto: (id: string) => setRead(previous => previous.status === "ready"
      ? { ...previous, photos: previous.photos.filter(photo => photo.id !== id) }
      : previous),
  };
}

function AdminPhotoGallery() {
  const business = useGallery("business_photos");
  const reviews = useGallery("review_photos");
  const [deleting, setDeleting] = useState<string | null>(null);
  const deletingRef = useRef(false);
  const { toast } = useToast();

  const del = async (table: PhotoTable, id: string) => {
    if (deletingRef.current || !confirm("Supprimer cette photo ?")) return;
    deletingRef.current = true;
    setDeleting(`${table}:${id}`);
    try {
      const { data, error } = await supabase.from(table).delete().eq("id", id).select("id").maybeSingle();
      if (error || data?.id !== id) throw new Error("Photo removal not confirmed");
      (table === "business_photos" ? business : reviews).removePhoto(id);
      toast({ title: "Photo retirée de la galerie" });
    } catch {
      toast({
        title: "Suppression non confirmée",
        description: "Actualisez la galerie avant de réessayer.",
        variant: "destructive",
      });
    } finally {
      deletingRef.current = false;
      setDeleting(null);
    }
  };

  const renderGrid = (gallery: ReturnType<typeof useGallery>, table: PhotoTable) => {
    if (gallery.read.status === "loading") return <p role="status" className="text-muted-foreground">Chargement…</p>;
    if (gallery.read.status === "failed") return (
      <Card className="p-8 text-center space-y-3">
        <p role="alert">Impossible de charger les photos.</p>
        <Button type="button" variant="outline" onClick={gallery.retry}>Réessayer la lecture</Button>
      </Card>
    );
    const { photos, next, more } = gallery.read;
    return <>
      {photos.length === 0 && !next && (
        <Card className="p-8 text-center"><p className="text-muted-foreground">Aucune photo.</p></Card>
      )}
      {photos.length > 0 && <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
        {photos.map(p => (
          <Card key={p.id} className="overflow-hidden">
            <img src={p.url} alt="" className="w-full aspect-square object-cover" />
            <div className="p-2">
              <Button size="sm" variant="destructive" className="w-full" disabled={deleting !== null} onClick={() => void del(table, p.id)}>
                {deleting === `${table}:${p.id}` ? "Suppression…" : "Supprimer"}
              </Button>
            </div>
          </Card>
        ))}
      </div>}
      {next && <div className="mt-4 space-y-2">
        {more === "failed" && <p role="alert">Impossible de charger les photos suivantes.</p>}
        <Button type="button" variant="outline" disabled={more === "loading" || deleting !== null} onClick={gallery.loadMore}>
          {more === "loading" ? "Chargement…" : "Afficher les photos suivantes"}
        </Button>
      </div>}
    </>;
  };
  const count = (read: GalleryRead) => read.status === "ready" ? ` (${read.photos.length})` : "";

  return (
    <AdminLayout title="Photos">
      <Tabs defaultValue="business">
        <TabsList>
          <TabsTrigger value="business">Entreprises{count(business.read)}</TabsTrigger>
          <TabsTrigger value="reviews">Avis{count(reviews.read)}</TabsTrigger>
        </TabsList>
        <TabsContent value="business" className="mt-4">{renderGrid(business, "business_photos")}</TabsContent>
        <TabsContent value="reviews" className="mt-4">{renderGrid(reviews, "review_photos")}</TabsContent>
      </Tabs>
    </AdminLayout>
  );
}

export default function AdminPhotos() {
  const { user, loading } = useAuth();
  return loading || !user ? null : <AdminPhotoGallery key={user.id} />;
}
