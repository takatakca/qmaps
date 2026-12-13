import { useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { requestedMerchantBusinessId } from "@/lib/merchantSelection";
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
import { useMerchantServiceSetup, type ServiceChange } from "@/hooks/useMerchantServiceSetup";

function ServiceEditor({ ownerId, businessId }: { ownerId: string; businessId: string }) {
  const { toast } = useToast();
  const { categories } = useProjectCategories();
  const {
    areas, categories: serviceCats, loading, error, hasData, refresh, refreshAfterChange, changeService,
  } = useMerchantServiceSetup(ownerId, businessId);
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => request.current?.abort(), []);

  const [newCat, setNewCat] = useState<string | undefined>();
  const [city, setCity] = useState("");
  const [region, setRegion] = useState("QC");
  const [postal, setPostal] = useState("");
  const [radius, setRadius] = useState("");
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<ServiceChange | null>(null);
  const [message, setMessage] = useState("");
  const locked = saving || pending !== null || error;

  const applyChange = async (change: ServiceChange, readOnly = false) => {
    if (request.current || (!readOnly && locked)) return;
    const current = new AbortController();
    request.current = current;
    setSaving(true);
    setMessage("");
    const result = await changeService(change, readOnly, current.signal);
    if (current.signal.aborted) return;
    request.current = null;
    setSaving(false);

    const isArea = change.table === "merchant_service_areas";
    if (result === "uncertain") {
      setPending(change);
      setMessage(change.action === "add"
        ? "L’ajout n’a pas été confirmé. Votre saisie est conservée."
        : "Le retrait n’a pas été confirmé. Vérifiez les services enregistrés.");
      return;
    }
    setPending(null);
    void refreshAfterChange();
    if (result === "duplicate") {
      setMessage(isArea ? "Cette zone existe déjà pour ce commerce." : "Cette catégorie est déjà dans votre liste.");
    } else if (result === "unchanged") {
      setMessage(change.action === "add"
        ? "L’ajout est introuvable dans les services enregistrés. Votre saisie est conservée."
        : "Ce service figure encore dans votre liste.");
    } else if (change.action === "remove") {
      toast({ title: readOnly
        ? "Cette ligne ne figure plus dans vos services."
        : isArea ? "Zone retirée" : "Catégorie retirée" });
    } else if (isArea) {
      toast({ title: readOnly ? "Zone retrouvée dans vos services" : "Zone ajoutée" });
      setCity("");
      setPostal("");
      setRadius("");
    } else {
      toast({ title: readOnly ? "Catégorie retrouvée dans vos services" : "Catégorie ajoutée" });
      setNewCat(undefined);
    }
  };

  const handleAddArea = () => {
    if (!city.trim() && !postal.trim()) {
      toast({ title: "Ajoutez au moins une ville ou un code postal", variant: "destructive" });
      return;
    }
    void applyChange({
      action: "add", table: "merchant_service_areas", id: crypto.randomUUID(),
      fields: {
        city: city.trim() || null,
        region: region.trim() || null,
        postal_code_prefix: postal.trim() || null,
        radius_km: radius ? Number(radius) : null,
      },
    });
  };

  const catName = (id: string) => categories.find(c => c.id === id)?.name ?? "Catégorie";

  if (loading) return <p>Chargement des services…</p>;
  const readError = <p role="alert">
    Impossible de charger les services.{" "}
    <Button disabled={saving} onClick={() => void refresh()}>Réessayer</Button>
  </p>;
  if (error && !hasData) return readError;

  return (
    <>
      {error && readError}
      {message && <p role="alert">{message}</p>}
      {pending && <Button type="button" variant="outline" disabled={saving} onClick={() => void applyChange(pending, true)}>
        Vérifier les services enregistrés
      </Button>}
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
              <button
                aria-label={`Retirer ${catName(sc.category_id)}`}
                disabled={locked}
                onClick={() => void applyChange({ action: "remove", table: "merchant_service_categories", id: sc.id })}
              ><X size={12} /></button>
            </Badge>
          ))}
        </div>
        <div className="flex gap-2">
          <Select value={newCat} onValueChange={setNewCat} disabled={locked}>
            <SelectTrigger className="flex-1"><SelectValue placeholder="Ajouter une catégorie" /></SelectTrigger>
            <SelectContent>
              {categories
                .filter(c => !serviceCats.some(sc => sc.category_id === c.id))
                .map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button size="sm" aria-label="Ajouter la catégorie" disabled={locked || !newCat} onClick={() => {
            if (newCat) void applyChange({
              action: "add", table: "merchant_service_categories", id: crypto.randomUUID(), fields: { category_id: newCat },
            });
          }}>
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
              <button
                aria-label={`Retirer la zone ${[a.city, a.region, a.postal_code_prefix].filter(Boolean).join(" · ")}`}
                disabled={locked}
                onClick={() => void applyChange({ action: "remove", table: "merchant_service_areas", id: a.id })}
              ><X size={14} className="text-muted-foreground" /></button>
            </div>
          ))}
        </div>
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <Input placeholder="Ville" disabled={locked} value={city} onChange={e => setCity(e.target.value)} />
            <Input placeholder="Province" disabled={locked} value={region} onChange={e => setRegion(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Input placeholder="Préfixe postal (H2X)" disabled={locked} value={postal} onChange={e => setPostal(e.target.value)} />
            <Input placeholder="Rayon km" disabled={locked} type="number" inputMode="numeric" value={radius} onChange={e => setRadius(e.target.value)} />
          </div>
          <Button size="sm" className="w-full rounded-full" onClick={handleAddArea} disabled={locked}>
            <Plus size={14} className="mr-1" /> Ajouter une zone
          </Button>
        </div>
      </Card>
    </>
  );
}

export default function MerchantServiceSetup() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const businessId = requestedMerchantBusinessId(searchParams);
  const target = businessId === undefined ? undefined : { ownerId: user?.id, businessId };
  return (
    <>
      <OwnedBusinessPanel title="Mes services" target={target}>
        {(businessId, ownerId) => <ServiceEditor key={`${ownerId}:${businessId}`} ownerId={ownerId} businessId={businessId} />}
      </OwnedBusinessPanel>
      <MerchantBottomNav />
    </>
  );
}
