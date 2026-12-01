import { useEffect, useState, useCallback, useRef } from "react";
import AdminLayout from "@/components/admin/AdminLayout";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";

interface Photo {
  id: string;
  url: string;
  created_at: string;
  business_id?: string;
  review_id?: string;
}

const AdminPhotos = () => {
  const [bizPhotos, setBizPhotos] = useState<Photo[]>([]);
  const [revPhotos, setRevPhotos] = useState<Photo[]>([]);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState<string | null>(null);
  const deletingRef = useRef(false);
  const { toast } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    const [{ data: bp }, { data: rp }] = await Promise.all([
      supabase.from("business_photos").select("id,url,created_at,business_id").order("created_at", { ascending: false }).limit(60),
      supabase.from("review_photos").select("id,url,created_at,review_id").order("created_at", { ascending: false }).limit(60),
    ]);
    setBizPhotos((bp as Photo[]) || []);
    setRevPhotos((rp as Photo[]) || []);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const del = async (table: "business_photos" | "review_photos", id: string) => {
    if (deletingRef.current || !confirm("Supprimer cette photo ?")) return;
    deletingRef.current = true;
    setDeleting(`${table}:${id}`);
    try {
      const { data, error } = await supabase.from(table).delete().eq("id", id).select("id").maybeSingle();
      if (error || data?.id !== id) throw new Error("Photo removal not confirmed");
      const setPhotos = table === "business_photos" ? setBizPhotos : setRevPhotos;
      setPhotos(photos => photos.filter(photo => photo.id !== id));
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

  const renderGrid = (photos: Photo[], table: "business_photos" | "review_photos") => (
    photos.length === 0 ? (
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
    )
  );

  return (
    <AdminLayout title="Photos">
      {loading ? <p className="text-muted-foreground">Chargement...</p> :
        <Tabs defaultValue="business">
          <TabsList>
            <TabsTrigger value="business">Entreprises ({bizPhotos.length})</TabsTrigger>
            <TabsTrigger value="reviews">Avis ({revPhotos.length})</TabsTrigger>
          </TabsList>
          <TabsContent value="business" className="mt-4">{renderGrid(bizPhotos, "business_photos")}</TabsContent>
          <TabsContent value="reviews" className="mt-4">{renderGrid(revPhotos, "review_photos")}</TabsContent>
        </Tabs>
      }
    </AdminLayout>
  );
};

export default AdminPhotos;
