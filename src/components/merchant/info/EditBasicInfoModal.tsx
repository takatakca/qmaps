import { businessWebsite } from "@/lib/businessWebsite";
import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import type { Tables } from "@/integrations/supabase/types";

interface Props {
  open: boolean;
  onClose: () => void;
  business: Tables<"businesses">;
  onSaved: () => void;
}

const EditBasicInfoModal = ({ open, onClose, business, onSaved }: Props) => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [name, setName] = useState(business.name);
  const [phone, setPhone] = useState(business.phone || "");
  const [website, setWebsite] = useState(business.website || "");
  const [saving, setSaving] = useState(false);

  // Re-sync local state if a different business is loaded while modal is mounted.
  useEffect(() => {
    if (open) {
      setName(business.name);
      setPhone(business.phone || "");
      setWebsite(business.website || "");
    }
  }, [open, business.id, business.name, business.phone, business.website]);

  const handleSave = async () => {
    if (!name.trim()) {
      toast({ title: "Nom requis", description: "Le nom de l'entreprise ne peut pas être vide.", variant: "destructive" });
      return;
    }
    const address = businessWebsite(website);
    if (website.trim() && !address) {
      toast({ title: "Adresse de site web invalide", description: "Entrez le domaine du commerce ou son adresse HTTP ou HTTPS.", variant: "destructive" });
      return;
    }
    setSaving(true);
    const { error } = await supabase.from("businesses").update({
      name: name.trim(),
      phone: phone.trim() || null,
      website: address,
    }).eq("id", business.id).select("id").single();
    setSaving(false);

    if (error) {
      toast({ title: "Erreur", description: error.message, variant: "destructive" });
    } else {
      toast({ title: "Informations mises à jour!" });
      onSaved();
      onClose();
    }
  };

  return (
    <Dialog open={open} onOpenChange={v => !v && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-heading text-xl font-bold">Informations de base</DialogTitle>
          <DialogDescription>
            Modifiez le nom et les coordonnées affichés. Cette modification ne confirme pas la revendication de la fiche.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div>
            <Label className="font-medium">Nom de l'entreprise</Label>
            <Input value={name} onChange={e => setName(e.target.value)} className="rounded-lg mt-1" />
            <p className="text-xs text-muted-foreground mt-1">Ne pas inclure l'adresse, le numéro de magasin ou les licences (Inc., LLC, PLC).</p>
          </div>
          <div>
            <Label className="font-medium">Numéro de téléphone</Label>
            <Input value={phone} onChange={e => setPhone(e.target.value)} className="rounded-lg mt-1" />
            <p className="text-xs text-muted-foreground mt-1">N'utilisez pas de numéros de suivi ou payants.</p>
          </div>
          <div>
            <Label className="font-medium">Lien du site web <span className="text-muted-foreground font-normal">(Optionnel)</span></Label>
            <Input value={website} onChange={e => setWebsite(e.target.value)} placeholder="https://" className="rounded-lg mt-1" />
            <p className="text-xs text-muted-foreground mt-1">N'utilisez pas de sites tiers.</p>
          </div>
          <div>
            <Label className="font-medium">Menu</Label>
            <p className="text-xs text-muted-foreground mt-1">
              Le menu se gère depuis l'éditeur dédié.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-lg mt-2"
              onClick={() => { onClose(); navigate("/merchant/menu"); }}
            >
              Ouvrir l'éditeur de menu
            </Button>
          </div>
        </div>

        <div className="flex gap-3 justify-end mt-4">
          <Button variant="outline" onClick={onClose} disabled={saving}>Annuler</Button>
          <Button onClick={handleSave} disabled={saving}>{saving ? "Sauvegarde..." : "Sauvegarder"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default EditBasicInfoModal;
