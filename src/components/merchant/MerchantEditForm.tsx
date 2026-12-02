import { useLayoutEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { Save } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import EditAddressModal, { type MerchantAddress } from "./info/EditAddressModal";
import EditHoursModal, { type MerchantWeeklyHours } from "./info/EditHoursModal";

interface Props {
  business: Tables<"businesses">;
  onSaved: () => void;
  onDetailsSaved: (details: MerchantAddress | MerchantWeeklyHours) => void;
}

const MerchantEditForm = ({ business, onSaved, onDetailsSaved }: Props) => {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState(business.name);
  const [desc, setDesc] = useState(business.description || "");
  const [phone, setPhone] = useState(business.phone || "");
  const [editingAddress, setEditingAddress] = useState(false);
  const [editingHours, setEditingHours] = useState(false);
  const [price, setPrice] = useState<number | null>(business.price_level ?? null);
  const original = useRef({ name, description: desc, phone, price_level: price });
  // Compare against the values this editor started with, not a later server
  // snapshot. Empty input placeholders do not turn untouched nulls into data.
  const changes: Partial<Pick<Tables<"businesses">, "name" | "description" | "phone" | "price_level">> = {};
  if (name !== original.current.name) changes.name = name;
  if (desc !== original.current.description) changes.description = desc;
  if (phone !== original.current.phone) changes.phone = phone;
  if (price !== original.current.price_level) changes.price_level = price;
  const hasChanges = Object.keys(changes).length > 0;
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const handleSave = async () => {
    if (saving || !hasChanges) return;
    setSaving(true);
    const { error } = await supabase
      .from("businesses")
      .update(changes)
      .eq("id", business.id);

    // A response for the previous selection must not refresh the new editor.
    if (!active.current) return;
    if (error) {
      toast({ title: "Erreur", description: error.message, variant: "destructive" });
    } else {
      toast({ title: "Sauvegardé!" });
      onSaved();
    }
    setSaving(false);
  };

  return (
    <div className="bg-card rounded-xl border border-border p-4 space-y-4">
      <div><Label>Nom</Label><Input value={name} onChange={e => setName(e.target.value)} /></div>
      <div><Label>Description</Label><Textarea value={desc} onChange={e => setDesc(e.target.value)} rows={3} /></div>
      <div><Label>Téléphone</Label><Input value={phone} onChange={e => setPhone(e.target.value)} /></div>
      <div className="space-y-1">
        <p className="text-sm font-medium">Adresse</p>
        <p className="text-sm">{business.address}{business.city ? ` · ${business.city}` : ""}</p>
        <Button type="button" variant="outline" disabled={saving} onClick={() => setEditingAddress(true)}>
          Modifier l’adresse
        </Button>
        <EditAddressModal
          open={editingAddress} business={business} onClose={() => setEditingAddress(false)}
          onSaved={(confirmed) => { if (active.current) onDetailsSaved(confirmed); }}
        />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium">Heures d’ouverture</p>
        <p className="whitespace-pre-line text-sm">{business.hours || "Non renseignées"}</p>
        <Button type="button" variant="outline" disabled={saving} onClick={() => setEditingHours(true)}>
          Modifier les heures
        </Button>
        <EditHoursModal
          open={editingHours} business={business} onClose={() => setEditingHours(false)}
          onSaved={(confirmed) => { if (active.current) onDetailsSaved(confirmed); }}
        />
      </div>
      <div>
        <Label>Niveau de prix</Label>
        <div className="flex gap-2 mt-1">
          {[1, 2, 3, 4].map(p => (
            <button
              key={p}
              type="button"
              aria-pressed={price === p}
              onClick={() => setPrice(p)}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                price === p ? "bg-primary text-primary-foreground border-primary" : "bg-card text-foreground border-border"
              }`}
            >
              {"$".repeat(p)}
            </button>
          ))}
        </div>
      </div>
      <Button onClick={handleSave} className="w-full rounded-full gap-2" disabled={saving || !hasChanges}>
        <Save size={16} /> {saving ? "Sauvegarde..." : "Sauvegarder"}
      </Button>
    </div>
  );
};

export default MerchantEditForm;
