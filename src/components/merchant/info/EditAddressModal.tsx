import { useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import type { Tables } from "@/integrations/supabase/types";

const PROVINCES = ["Alberta", "Colombie-Britannique", "Manitoba", "Nouveau-Brunswick", "Terre-Neuve-et-Labrador", "Nouvelle-Écosse", "Ontario", "Île-du-Prince-Édouard", "Québec", "Saskatchewan"];
const clean = (value: string) => value.trim().replace(/\s+/g, " ");
const comparable = (value: string | null) => clean(value ?? "").normalize("NFC").toLocaleLowerCase("fr-CA");
const comparableProvince = (value: string) => {
  const normalized = comparable(value);
  return normalized === "qc" || normalized === "quebec" ? "québec" : normalized;
};
const comparablePostalCode = (value: string | null) => (value ?? "").replace(/\s+/g, "").toUpperCase();

export type MerchantAddress = Pick<Tables<"businesses">,
  "id" | "address" | "city" | "region" | "postal_code" | "latitude" | "longitude">;

interface Props {
  open: boolean;
  onClose: () => void;
  business: MerchantAddress;
  onSaved: (address: MerchantAddress) => void;
}

const EditAddressForm = ({ open, onClose, business, onSaved }: Props) => {
  const { toast } = useToast();
  const [address, setAddress] = useState(business.address);
  const [address2, setAddress2] = useState("");
  const [city, setCity] = useState(business.city);
  const [province, setProvince] = useState(business.region || "Québec");
  const [postalCode, setPostalCode] = useState(business.postal_code || "");

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const inFlight = useRef(false);
  // A unit number or formatting correction does not move the entrance.
  const moved = comparable(address) !== comparable(business.address)
    || comparable(city) !== comparable(business.city)
    || comparableProvince(province) !== comparableProvince(business.region || "Québec")
    || comparablePostalCode(postalCode) !== comparablePostalCode(business.postal_code);
  const clearsPin = moved && (business.latitude != null || business.longitude != null);

  const handleSave = async () => {
    if (inFlight.current) return;
    const street = clean(address);
    const municipality = clean(city);
    if (!street || !municipality) {
      setSaveError("Indiquez l’adresse et la ville.");
      return;
    }
    const suffix = clean(address2);
    const fields = {
      address: suffix ? `${street}, ${suffix}` : street,
      city: municipality,
      region: province,
      postal_code: postalCode.trim(),
    };
    inFlight.current = true;
    setSaving(true);
    setSaveError("");
    try {
      const { data, error } = await supabase.from("businesses")
        .update({ ...fields, ...(moved ? { latitude: null, longitude: null } : {}) })
        .eq("id", business.id)
        .select("id,address,city,region,postal_code,latitude,longitude")
        .single();
      if (error || !data || data.id !== business.id || data.address !== fields.address
        || data.city !== fields.city || data.region !== fields.region || data.postal_code !== fields.postal_code
        || (moved && (data.latitude !== null || data.longitude !== null))) {
        throw new Error("Unconfirmed address");
      }
      toast({ title: "Adresse mise à jour!" });
      onSaved(data);
      onClose();
    } catch {
      setSaveError("L’adresse n’a pas été confirmée. Votre saisie est conservée.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={v => !v && !inFlight.current && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-heading text-xl font-bold">Adresse de l'entreprise</DialogTitle>
          <DialogDescription>La nouvelle adresse ne reçoit pas de repère automatiquement.</DialogDescription>
        </DialogHeader>

        <div className="bg-muted/50 rounded-xl p-4 mb-4">
          <p className="font-medium text-foreground mb-1">Ajoutez votre adresse</p>

          <div className="space-y-3 mt-3">
            <div>
              <Label className="text-sm font-medium">Adresse 1</Label>
              <Input value={address} disabled={saving} onChange={e => setAddress(e.target.value)} className="rounded-lg mt-1" />
            </div>
            <div>
              <Label className="text-sm font-medium">Adresse 2 <span className="text-muted-foreground font-normal">(Optionnel)</span></Label>
              <Input value={address2} disabled={saving} onChange={e => setAddress2(e.target.value)} placeholder="Ste 200" className="rounded-lg mt-1" />
            </div>
            <div>
              <Label className="text-sm font-medium">Ville</Label>
              <Input value={city} disabled={saving} onChange={e => setCity(e.target.value)} className="rounded-lg mt-1" />
            </div>
            <div>
              <Label className="text-sm font-medium">Province</Label>
              <select
                value={province}
                disabled={saving}
                onChange={e => setProvince(e.target.value)}
                className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm mt-1"
              >
                {!PROVINCES.includes(province) && <option value={province}>{province}</option>}
                {PROVINCES.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div>
              <Label className="text-sm font-medium">Code postal</Label>
              <Input value={postalCode} disabled={saving} onChange={e => setPostalCode(e.target.value)} className="rounded-lg mt-1" />
            </div>
          </div>
        </div>

        {clearsPin && <p role="status" className="mb-3 text-sm">L’ancien repère sera retiré de la carte.</p>}
        {saveError && <p role="alert" className="mb-3 text-sm">{saveError}</p>}
        <div className="flex gap-3 justify-end">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>Annuler</Button>
          <Button type="button" disabled={saving} onClick={handleSave}>Sauvegarder</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

const EditAddressModal = (props: Props) => props.open
  ? <EditAddressForm key={props.business.id} {...props} />
  : null;

export default EditAddressModal;
