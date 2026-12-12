import { businessWebsite } from "@/lib/businessWebsite";
import { useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import type { Tables } from "@/integrations/supabase/types";

interface Props {
  open: boolean;
  onClose: () => void;
  business: Tables<"businesses">;
  onSaved: () => void;
}

type BasicInfo = Pick<Tables<"businesses">, "name" | "phone" | "website">;
const receiptFields = "id,owner_user_id,updated_at,name,phone,website";
const unconfirmed = "L’enregistrement des informations n’a pas été confirmé. Votre saisie est conservée.";
const nullableText = (value: unknown) => value === null || typeof value === "string";

const ScopedBasicInfo = ({ onClose, business, onSaved, account }: Omit<Props, "open"> & { account: string }) => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [name, setName] = useState(business.name);
  const [phone, setPhone] = useState(business.phone || "");
  const [website, setWebsite] = useState(business.website || "");
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(business.updated_at);
  const [uncertain, setUncertain] = useState<BasicInfo | null>(null);
  const [message, setMessage] = useState("");
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => request.current?.abort(), []);
  const locked = saving || uncertain !== null;

  const handleSave = async (readOnly = false) => {
    if (request.current || (!readOnly && uncertain) || (readOnly && !uncertain)) return;
    let expected: BasicInfo;
    if (readOnly) expected = uncertain!;
    else {
      if (!name.trim()) {
        toast({ title: "Nom requis", description: "Le nom de l'entreprise ne peut pas être vide.", variant: "destructive" });
        return;
      }
      const address = businessWebsite(website);
      if (website.trim() && !address) {
        toast({ title: "Adresse de site web invalide", description: "Entrez le domaine du commerce ou son adresse HTTP ou HTTPS.", variant: "destructive" });
        return;
      }
      expected = { name: name.trim(), phone: phone.trim() || null, website: address };
    }

    const current = new AbortController();
    request.current = current;
    setSaving(true);
    setMessage("");
    let confirmed = false;
    try {
      const resource = supabase.from("businesses");
      const operation = readOnly
        ? resource.select(receiptFields).eq("id", business.id).eq("owner_user_id", account)
        : resource.update(expected).eq("id", business.id).eq("owner_user_id", account)
          .eq("updated_at", revision).select(receiptFields);
      const { data, error } = await operation.abortSignal(current.signal).maybeSingle();
      if (current.signal.aborted) return;
      if (error || !data || data.id !== business.id || data.owner_user_id !== account ||
          typeof data.updated_at !== "string" || !Number.isFinite(Date.parse(data.updated_at)) ||
          typeof data.name !== "string" || !nullableText(data.phone) || !nullableText(data.website))
        throw new Error(unconfirmed);
      if (data.name === expected.name && data.phone === expected.phone && data.website === expected.website) confirmed = true;
      else if (readOnly) {
        setRevision(data.updated_at);
        setUncertain(null);
        setMessage("Les informations relues sont différentes. Votre saisie est conservée.");
      } else throw new Error(unconfirmed);
    } catch {
      if (current.signal.aborted) return;
      setUncertain(expected);
      setMessage(unconfirmed);
    } finally {
      request.current = null;
      if (!current.signal.aborted) setSaving(false);
    }
    if (confirmed && !current.signal.aborted) {
      setUncertain(null);
      toast({ title: "Informations mises à jour!" });
      onSaved();
      onClose();
    }
  };

  return (
    <Dialog open onOpenChange={v => !v && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-heading text-xl font-bold">Informations de base</DialogTitle>
          <DialogDescription>
            Modifiez le nom et les coordonnées affichés. Cette modification ne confirme pas la revendication de la fiche.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div>
            <Label htmlFor="classic-basic-name" className="font-medium">Nom de l'entreprise</Label>
            <Input id="classic-basic-name" value={name} disabled={locked} onChange={e => setName(e.target.value)} className="rounded-lg mt-1" />
            <p className="text-xs text-muted-foreground mt-1">Ne pas inclure l'adresse, le numéro de magasin ou les licences (Inc., LLC, PLC).</p>
          </div>
          <div>
            <Label htmlFor="classic-basic-phone" className="font-medium">Numéro de téléphone</Label>
            <Input id="classic-basic-phone" value={phone} disabled={locked} onChange={e => setPhone(e.target.value)} className="rounded-lg mt-1" />
            <p className="text-xs text-muted-foreground mt-1">N'utilisez pas de numéros de suivi ou payants.</p>
          </div>
          <div>
            <Label htmlFor="classic-basic-website" className="font-medium">Lien du site web <span className="text-muted-foreground font-normal">(Optionnel)</span></Label>
            <Input id="classic-basic-website" value={website} disabled={locked} onChange={e => setWebsite(e.target.value)} placeholder="https://" className="rounded-lg mt-1" />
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
              disabled={saving}
              onClick={() => { onClose(); navigate("/merchant/menu"); }}
            >
              Ouvrir l'éditeur de menu
            </Button>
          </div>
        </div>

        {message && <p role="alert" className="text-sm">{message}</p>}
        {uncertain && <Button type="button" variant="outline" disabled={saving} onClick={() => void handleSave(true)}>
          Vérifier les informations enregistrées
        </Button>}
        <div className="flex gap-3 justify-end mt-4">
          <Button variant="outline" onClick={onClose} disabled={saving}>Annuler</Button>
          <Button onClick={() => void handleSave()} disabled={locked}>{saving && !uncertain ? "Sauvegarde..." : "Sauvegarder"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

function EditBasicInfoModal({ open, business, ...props }: Props) {
  const { user, loading } = useAuth();
  if (!open || loading || !user || user.id !== business.owner_user_id) return null;
  return <ScopedBasicInfo key={`${user.id}:${business.id}`} account={user.id} business={business} {...props} />;
}

export default EditBasicInfoModal;
