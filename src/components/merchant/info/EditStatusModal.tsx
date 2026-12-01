import { useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Loader2 } from "lucide-react";
import type { Tables } from "@/integrations/supabase/types";
import {
  BUSINESS_STATUS_VALUES,
  STATUS_LABELS,
  flagsForStatus,
  readBusinessStatus,
  type BusinessStatus,
} from "@/lib/businessStatus";

const TONE_DOT: Record<string, string> = {
  success: "bg-green-500",
  warning: "bg-amber-500",
  destructive: "bg-destructive",
  info: "bg-blue-500",
  muted: "bg-muted-foreground",
};

interface Props {
  open: boolean;
  onClose: () => void;
  business: Pick<Tables<"businesses">, "id" | "owner_user_id" | "status" | "is_open" | "is_active">;
  onSaved: () => void;
}

const EditStatusModal = ({ open, onClose, business, onSaved }: Props) => {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [status, setStatus] = useState<BusinessStatus>(() => readBusinessStatus(business));
  const inFlight = useRef(false);

  const handleSave = async () => {
    if (inFlight.current || !business.owner_user_id) return;
    inFlight.current = true;
    setSaving(true);
    setSaveError("");
    const updates = flagsForStatus(status);
    try {
      const { data, error } = await supabase.from("businesses")
        .update(updates).eq("id", business.id).eq("owner_user_id", business.owner_user_id)
        .select("id,owner_user_id,status,is_open,is_active").single();
      if (error || data?.id !== business.id || data.owner_user_id !== business.owner_user_id
        || data.status !== updates.status || data.is_open !== updates.is_open || data.is_active !== updates.is_active) {
        setSaveError("Le statut n’a pas été confirmé. Votre choix est conservé.");
        return;
      }
    } catch {
      setSaveError("Le statut n’a pas été confirmé. Votre choix est conservé.");
      return;
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
    toast({ title: "Statut mis à jour!" });
    onSaved();
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={v => !v && !inFlight.current && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-heading text-xl font-bold">Statut de l'entreprise</DialogTitle>
          <DialogDescription>Contrôlez la visibilité et l’état opérationnel de votre entreprise sur QMAPS.</DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          {BUSINESS_STATUS_VALUES.map(value => {
            const meta = STATUS_LABELS[value];
            const selected = status === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={selected}
                disabled={saving}
                onClick={() => setStatus(value)}
                className={`w-full flex items-center gap-3 p-4 rounded-xl border transition-all text-left ${
                  selected
                    ? "border-primary bg-primary/5 ring-1 ring-primary/20"
                    : "border-border hover:border-primary/30"
                }`}
              >
                <div className={`w-3 h-3 rounded-full shrink-0 ${TONE_DOT[meta.tone] ?? "bg-muted-foreground"}`} />
                <span className={`text-sm font-medium ${selected ? "text-primary" : "text-foreground"}`}>
                  {meta.label}
                </span>
              </button>
            );
          })}
        </div>

        <p className="text-xs text-muted-foreground mt-3">
          Les entreprises masquées ou définitivement fermées ne sont pas visibles
          dans la recherche publique. Les entreprises temporairement fermées et
          saisonnières restent visibles avec un libellé approprié.
        </p>

        {saveError && <p role="alert" className="mt-3 text-sm text-destructive">{saveError}</p>}
        <div className="flex gap-3 justify-end mt-4">
          <Button variant="outline" onClick={onClose} disabled={saving}>Annuler</Button>
          <Button onClick={handleSave} disabled={saving || !business.owner_user_id}>
            {saving && <Loader2 size={14} className="animate-spin mr-2" />}
            Sauvegarder
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default EditStatusModal;
