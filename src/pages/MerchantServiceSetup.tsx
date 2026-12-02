import { useLayoutEffect, useRef, useState } from "react";
import { X, Plus } from "lucide-react";
import OwnedBusinessPanel from "@/components/merchant/OwnedBusinessPanel";
import MerchantBottomNav from "@/components/MerchantBottomNav";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useProjectCategories } from "@/hooks/useProjectCategories";
import { useMerchantServiceSetup } from "@/hooks/useMerchantServiceSetup";

function ServiceEditor({ ownerId, businessId }: { ownerId: string; businessId: string }) {
  const { toast } = useToast();
  const { categories } = useProjectCategories();
  const {
    areas, categories: serviceCats, loading, error, refresh,
    addCategory, removeCategory, addArea, removeArea,
  } = useMerchantServiceSetup(ownerId, businessId);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const [newCat, setNewCat] = useState<string | undefined>();
  const [city, setCity] = useState("");
  const [region, setRegion] = useState("QC");
  const [postal, setPostal] = useState("");
  const [radius, setRadius] = useState("");

  const handleAddCat = async () => {
    if (!newCat) return;
    const { error } = await addCategory(newCat);
    if (!active.current) return;
    if (error) {
      const dup = /duplicate|unique|23505/i.test(error);
      toast({
        title: dup ? "Déjà ajoutée" : "Erreur",
        description: dup ? "Cette catégorie est déjà dans votre liste." : error,
        variant: "destructive",
      });
    } else { toast({ title: "Catégorie ajoutée" }); setNewCat(undefined); }
  };

  const handleAddArea = async () => {
    if (!city.trim() && !postal.trim()) {
      toast({ title: "Ajoutez au moins une ville ou un code postal", variant: "destructive" });
      return;
    }
    const { error } = await addArea({
      city: city.trim() || null,
      region: region.trim() || null,
      postal_code_prefix: postal.trim() || null,
      radius_km: radius ? Number(radius) : null,
    });
    if (!active.current) return;
    if (error) {
      const dup = /duplicate|unique|23505/i.test(error);
      toast({
        title: dup ? "Zone déjà ajoutée" : "Erreur",
        description: dup ? "Cette zone existe déjà pour cette entreprise." : error,
        variant: "destructive",
      });
    } else { toast({ title: "Zone ajoutée" }); setCity(""); setPostal(""); setRadius(""); }
  };

  const catName = (id: string) => categories.find(c => c.id === id)?.name ?? "Catégorie";

  if (loading) return <p>Chargement des services…</p>;
  if (error) return <p role="alert">
    Impossible de charger les services.{" "}
    <Button onClick={() => void refresh()}>Réessayer</Button>
  </p>;

  return (
    <>
      {/* Categories */}
      <Card className="p-4 mb-4">
        <h2 className="font-heading text-base font-bold mb-3">Catégories de service</h2>
        <p className="text-xs text-muted-foreground mb-3">
          Vous recevrez les demandes de projets correspondant à ces catégories.
        </p>
        <div className="flex flex-wrap gap-2 mb-3">
          {serviceCats.length === 0 ? (
            <p className="text-xs text-muted-foreground">Aucune catégorie.</p>
          ) : serviceCats.map(sc => (
            <Badge key={sc.id} variant="secondary" className="gap-1">
              {catName(sc.category_id)}
              <button onClick={() => removeCategory(sc.id)}><X size={12} /></button>
            </Badge>
          ))}
        </div>
        <div className="flex gap-2">
          <Select value={newCat} onValueChange={setNewCat}>
            <SelectTrigger className="flex-1"><SelectValue placeholder="Ajouter une catégorie" /></SelectTrigger>
            <SelectContent>
              {categories
                .filter(c => !serviceCats.some(sc => sc.category_id === c.id))
                .map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button size="sm" onClick={handleAddCat} disabled={!newCat}>
            <Plus size={14} />
          </Button>
        </div>
      </Card>

      {/* Service areas */}
      <Card className="p-4">
        <h2 className="font-heading text-base font-bold mb-3">Zones desservies</h2>
        <div className="space-y-2 mb-3">
          {areas.length === 0 ? (
            <p className="text-xs text-muted-foreground">Aucune zone.</p>
          ) : areas.map(a => (
            <div key={a.id} className="flex items-center justify-between bg-muted/40 rounded-lg p-2">
              <span className="text-xs text-foreground">
                {[a.city, a.region, a.postal_code_prefix].filter(Boolean).join(" · ")}
                {a.radius_km ? ` · ${a.radius_km} km` : ""}
              </span>
              <button onClick={() => removeArea(a.id)}><X size={14} className="text-muted-foreground" /></button>
            </div>
          ))}
        </div>
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <Input placeholder="Ville" value={city} onChange={e => setCity(e.target.value)} />
            <Input placeholder="Province" value={region} onChange={e => setRegion(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Input placeholder="Préfixe postal (H2X)" value={postal} onChange={e => setPostal(e.target.value)} />
            <Input placeholder="Rayon km" type="number" inputMode="numeric" value={radius} onChange={e => setRadius(e.target.value)} />
          </div>
          <Button size="sm" className="w-full rounded-full" onClick={handleAddArea}>
            <Plus size={14} className="mr-1" /> Ajouter une zone
          </Button>
        </div>
      </Card>
    </>
  );
}

export default function MerchantServiceSetup() {
  return (
    <>
      <OwnedBusinessPanel title="Mes services">
        {(businessId, ownerId) => <ServiceEditor key={`${ownerId}:${businessId}`} ownerId={ownerId} businessId={businessId} />}
      </OwnedBusinessPanel>
      <MerchantBottomNav />
    </>
  );
}
