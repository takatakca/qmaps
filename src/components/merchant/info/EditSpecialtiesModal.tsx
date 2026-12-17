import { useId, useLayoutEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import type { Tables } from "@/integrations/supabase/types";

interface Props {
  open: boolean;
  onClose: () => void;
  business: Tables<"businesses">;
  onSaved: () => void;
}

function EditSpecialtiesForm({ open, onClose, business, onSaved, ownerId }: Props & { ownerId?: string }) {
  const { toast } = useToast();
  const questionId = useId();
  const [text, setText] = useState(business.description || "");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const write = useRef<AbortController | null>(null);
  const canSave = Boolean(ownerId && business.owner_user_id === ownerId);
  const maxLen = 1500;
  useLayoutEffect(() => () => write.current?.abort(), []);

  const handleSave = async () => {
    if (!canSave || write.current) return;
    const request = new AbortController();
    write.current = request;
    setSaving(true);
    setSaveError("");
    try {
      const { data, error } = await supabase.from("businesses").update({ description: text })
        .eq("id", business.id).eq("owner_user_id", ownerId)
        .select("id,owner_user_id,description").abortSignal(request.signal).maybeSingle();
      if (request.signal.aborted) return;
      if (error || data?.id !== business.id || data.owner_user_id !== ownerId || data.description !== text) {
        throw new Error("Unconfirmed specialties");
      }
      toast({ title: "Spécialités mises à jour!" });
      onSaved();
      onClose();
    } catch {
      if (!request.signal.aborted) setSaveError("Les spécialités n’ont pas été confirmées. Votre saisie est conservée.");
    } finally {
      if (!request.signal.aborted) {
        write.current = null;
        setSaving(false);
      }
    }
  };

  return (
    <Dialog open={open} onOpenChange={v => !v && !write.current && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-heading text-xl font-bold">Spécialités</DialogTitle>
        </DialogHeader>
        <DialogDescription className="mb-4">
          Ajoutez une brève description de votre entreprise et démarquez-vous auprès des clients.
        </DialogDescription>

        <div className="bg-muted/50 rounded-xl p-4 mb-4">
          <p id={questionId} className="font-medium text-foreground mb-2">Qu'est-ce qui rend votre entreprise unique?</p>
          <Textarea
            aria-labelledby={questionId}
            value={text}
            disabled={saving}
            onChange={e => setText(e.target.value.slice(0, maxLen))}
            rows={4}
            className="rounded-lg"
          />
          <p className="text-xs text-muted-foreground text-right mt-1">{maxLen - text.length}</p>
          <p className="text-xs text-muted-foreground mt-1">
            Consultez nos <button className="text-primary underline">directives</button>
          </p>
        </div>

        {saveError && <p className="text-sm text-destructive" role="alert">{saveError}</p>}
        <div className="flex gap-3 justify-end">
          <Button variant="outline" onClick={onClose} disabled={saving}>Annuler</Button>
          <Button onClick={handleSave} disabled={saving || !canSave}>{saving ? "Sauvegarde…" : "Sauvegarder"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function EditSpecialtiesModal(props: Props) {
  const { user } = useAuth();
  if (!props.open) return null;
  return <EditSpecialtiesForm key={`${user?.id}:${props.business.id}`} {...props} ownerId={user?.id} />;
}
