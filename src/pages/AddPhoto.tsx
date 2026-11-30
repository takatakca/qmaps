import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, X, Search } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import NearbyBusinessPicker from "@/components/business/NearbyBusinessPicker";
import { useNearbyBusinesses } from "@/hooks/useNearbyBusinesses";
import BusinessMediaUploader from "@/components/media/BusinessMediaUploader";
import BottomNav from "@/components/BottomNav";
import type { BusinessSearchHit } from "@/lib/business";

const AddPhoto = () => {
  const { user, loading } = useAuth();
  if (loading) return <p role="status" className="p-4">Vérification de votre session…</p>;
  if (!user) return <Navigate replace to="/auth?next=photo" />;
  return <PhotoComposer key={user.id} userId={user.id} />;
};

function PhotoComposer({ userId }: { userId: string }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const term = query.trim();
  const hasSearch = term.length >= 2;
  const search = useQuery({
    queryKey: ["photo-business-search", userId, term],
    enabled: hasSearch,
    retry: false,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .from("businesses").select("id, name, address, image_url")
        .eq("is_active", true).ilike("name", "%" + term + "%")
        .order("name").order("id").limit(10).abortSignal(signal);
      if (error) throw error;
      return data ?? [];
    },
  });
  const { businesses: nearby, loading: nearbyLoading, error: nearbyError, refresh } = useNearbyBusinesses(8);
  const [selectedBusiness, setSelectedBusiness] = useState<BusinessSearchHit | null>(null);
  const [caption, setCaption] = useState("");
  const list = hasSearch ? search.isSuccess ? search.data : [] : nearby;

  return (
    <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <div className="sticky top-0 z-20 bg-card border-b border-border flex items-center justify-between px-4 py-3">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(-1)}><ArrowLeft size={22} className="text-foreground" /></button>
          <h1 className="font-heading text-lg font-bold text-foreground">Ajouter photo ou vidéo</h1>
        </div>
        <button onClick={() => navigate(-1)}><X size={22} className="text-muted-foreground" /></button>
      </div>

      <div className="px-4 pt-4">
        <div className="relative mb-4">
          <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label="Chercher un commerce" placeholder="Chercher un commerce..." value={query} onChange={e => setQuery(e.target.value)} className="pl-10 rounded-xl" />
        </div>

        <h3 className="font-heading font-bold text-foreground mb-3">
          {selectedBusiness ? "Publier votre média" : hasSearch ? "Résultats" : "Commerces à proximité"}
        </h3>
        {selectedBusiness ? (
          <div className="space-y-4 rounded-xl border border-border bg-card p-4">
            <div className="flex items-center gap-3">
              <img src={selectedBusiness.image_url || "/placeholder.svg"} alt={selectedBusiness.name} className="h-14 w-14 rounded-lg object-cover" />
              <div>
                <p className="text-sm font-semibold text-foreground">{selectedBusiness.name}</p>
                <p className="text-xs text-muted-foreground">{selectedBusiness.address}</p>
              </div>
            </div>
            <Textarea placeholder="Ajouter une légende facultative..." value={caption} onChange={(e) => setCaption(e.target.value)} rows={3} />
            <div className="flex gap-2">
              <BusinessMediaUploader businessId={selectedBusiness.id} userId={userId} kind="business" caption={caption} onUploaded={() => navigate(`/business/${selectedBusiness.id}`)} />
              <Button variant="outline" className="rounded-full" onClick={() => { setSelectedBusiness(null); setCaption(""); }}>Changer</Button>
            </div>
          </div>
        ) : (
          hasSearch && search.isError ? (
            <div className="space-y-3 rounded-xl border border-dashed border-border p-4">
              <p role="alert">Impossible de chercher les commerces.</p>
              <Button variant="outline" size="sm" onClick={() => void search.refetch()}>Réessayer la recherche</Button>
            </div>
          ) : (
            <>
              {hasSearch && search.isPending && <p role="status" className="sr-only">Recherche des commerces…</p>}
              <NearbyBusinessPicker
                businesses={list}
                loading={hasSearch ? search.isPending : nearbyLoading}
                error={hasSearch ? null : nearbyError}
                emptyLabel={hasSearch ? "Aucun commerce ne correspond à cette recherche." : "Aucun commerce trouvé pour le moment."}
                onSelect={setSelectedBusiness}
                onRefresh={hasSearch ? undefined : refresh}
              />
            </>
          )
        )}
      </div>

      <BottomNav />
    </div>
  );
}

export default AddPhoto;
