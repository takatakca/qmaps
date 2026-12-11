import { useEffect, useState, useRef } from "react";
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
type GalleryRead = { status: "loading" } | { status: "failed" } | { status: "ready"; photos: Photo[] };

function useGallery(table: PhotoTable) {
  const [read, setRead] = useState<GalleryRead>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const load = async () => {
      try {
        const query = table === "business_photos"
          ? supabase.from("business_photos").select("id,url,created_at,business_id")
          : supabase.from("review_photos").select("id,url,created_at,review_id");
        const { data, error, status } = await query.order("created_at", { ascending: false }).limit(60).abortSignal(signal);
        if (signal.aborted) return;
        if (error || status !== 200 || !Array.isArray(data) ||
            data.some(photo => !photo || typeof photo.id !== "string" || !photo.id.trim() ||
              typeof photo.url !== "string" || !photo.url.trim())) {
          setRead({ status: "failed" });
        } else {
          setRead({ status: "ready", photos: data });
        }
      } catch {
        if (!signal.aborted) setRead({ status: "failed" });
      }
    };
    void load();
    return () => controller.abort();
  }, [table, attempt]);
  return {
    read,
    retry: () => {
      setRead({ status: "loading" });
      setAttempt(value => value + 1);
    },
    removePhoto: (id: string) => setRead(previous => previous.status === "ready"
      ? { status: "ready", photos: previous.photos.filter(photo => photo.id !== id) }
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
    const photos = gallery.read.photos;
    return photos.length === 0 ? (
      <Card className="p-8 text-center"><p className="text-muted-foreground">Aucune photo.</p></Card>
    ) : (
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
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
      </div>
    );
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
