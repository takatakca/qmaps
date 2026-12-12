import { useLayoutEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Plus, Trash2, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toJson } from "@/lib/json";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import {
  formatDateKey,
  isValidBlock,
  parseSpecialHours,
  type DayHours,
  type SpecialHours,
} from "@/lib/businessHours";
import type { Json, Tables } from "@/integrations/supabase/types";

interface Props {
  open: boolean;
  onClose: () => void;
  business: Pick<Tables<"businesses">, "id" | "owner_user_id" | "updated_at" | "special_hours">;
  onSaved: () => void;
}

const todayKey = () => formatDateKey(new Date());
const receiptFields = "id,owner_user_id,updated_at,special_hours";
const unconfirmed = "L’enregistrement des heures spéciales n’a pas été confirmé. Votre saisie est conservée.";

// JSONB can reorder date and field keys, but must preserve every value and
// the order of the saved time blocks. A missing field is not an explicit null.
function sameHours(expected: unknown, actual: unknown): boolean {
  if (expected === actual) return true;
  if (Array.isArray(expected)) return Array.isArray(actual) && expected.length === actual.length &&
    expected.every((value, index) => sameHours(value, actual[index]));
  if (!expected || typeof expected !== "object" || !actual || typeof actual !== "object" || Array.isArray(actual)) return false;
  const entries = Object.entries(expected);
  const received = actual as Record<string, unknown>;
  return entries.length === Object.keys(received).length &&
    entries.every(([key, value]) => Object.prototype.hasOwnProperty.call(received, key) && sameHours(value, received[key]));
}

const ScopedSpecialHours = ({ onClose, business, onSaved, account }: Omit<Props, "open"> & { account: string }) => {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [special, setSpecial] = useState<SpecialHours>(() => parseSpecialHours(business.special_hours) ?? {});
  const [newDate, setNewDate] = useState<string>(todayKey());
  const [revision, setRevision] = useState(business.updated_at);
  const [uncertain, setUncertain] = useState<{ hours: Json } | null>(null);
  const [message, setMessage] = useState("");
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => request.current?.abort(), []);
  const locked = saving || uncertain !== null;

  const updateDay = (date: string, patch: Partial<DayHours>) => {
    setSpecial((prev) => ({ ...prev, [date]: { ...prev[date], ...patch } }));
  };

  const addDate = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate)) {
      toast({ title: "Date invalide", description: "Utilisez le format YYYY-MM-DD.", variant: "destructive" });
      return;
    }
    if (special[newDate]) {
      toast({ title: "Date déjà ajoutée" });
      return;
    }
    setSpecial((prev) => ({
      ...prev,
      [newDate]: { closed: true, blocks: [], note: "" },
    }));
  };

  const removeDate = (date: string) => {
    setSpecial((prev) => {
      const next = { ...prev };
      delete next[date];
      return next;
    });
  };

  const toggleClosed = (date: string, closed: boolean) => {
    setSpecial((prev) => ({
      ...prev,
      [date]: closed
        ? { ...prev[date], closed: true, blocks: [] }
        : {
            ...prev[date],
            closed: false,
            blocks: prev[date].blocks.length ? prev[date].blocks : [{ open: "10:00", close: "16:00" }],
          },
    }));
  };

  const updateBlock = (date: string, idx: number, patch: Partial<{ open: string; close: string }>) => {
    setSpecial((prev) => {
      const blocks = [...prev[date].blocks];
      blocks[idx] = { ...blocks[idx], ...patch };
      return { ...prev, [date]: { ...prev[date], blocks } };
    });
  };

  const addBlock = (date: string) => {
    setSpecial((prev) => {
      const blocks = [...prev[date].blocks];
      if (blocks.length >= 2) return prev;
      blocks.push({ open: "09:00", close: "17:00" });
      return { ...prev, [date]: { ...prev[date], closed: false, blocks } };
    });
  };

  const removeBlock = (date: string, idx: number) => {
    setSpecial((prev) => {
      const blocks = prev[date].blocks.filter((_, i) => i !== idx);
      return {
        ...prev,
        [date]: { ...prev[date], blocks, closed: blocks.length === 0 ? true : prev[date].closed },
      };
    });
  };

  const handleSave = async (readOnly = false) => {
    if (request.current || (!readOnly && uncertain) || (readOnly && !uncertain)) return;
    if (!readOnly) {
      for (const [date, day] of Object.entries(special)) {
        if (day.closed) continue;
        for (const b of day.blocks) {
          if (!isValidBlock(b)) {
            toast({
              title: "Heures invalides",
              description: `${date}: indiquez deux heures valides et différentes.`,
              variant: "destructive",
            });
            return;
          }
        }
      }
    }

    const expected = readOnly ? uncertain!.hours : Object.keys(special).length ? toJson(special) : null;
    const current = new AbortController();
    request.current = current;
    setSaving(true);
    setMessage("");
    let confirmed = false;
    try {
      const resource = supabase.from("businesses");
      const operation = readOnly
        ? resource.select(receiptFields).eq("id", business.id).eq("owner_user_id", account)
        : resource.update({ special_hours: expected }).eq("id", business.id).eq("owner_user_id", account)
          .eq("updated_at", revision).select(receiptFields);
      const { data, error } = await operation.abortSignal(current.signal).maybeSingle();
      if (current.signal.aborted) return;
      if (error || !data || data.id !== business.id || data.owner_user_id !== account ||
          typeof data.updated_at !== "string" || !Number.isFinite(Date.parse(data.updated_at)) ||
          !Object.prototype.hasOwnProperty.call(data, "special_hours") ||
          (data.special_hours !== null && (!data.special_hours || typeof data.special_hours !== "object" ||
            Array.isArray(data.special_hours))))
        throw new Error(unconfirmed);
      if (sameHours(expected, data.special_hours)) confirmed = true;
      else if (readOnly) {
        setRevision(data.updated_at);
        setUncertain(null);
        setMessage("Les heures relues sont différentes. Votre saisie est conservée.");
      } else throw new Error(unconfirmed);
    } catch {
      if (current.signal.aborted) return;
      setUncertain({ hours: expected });
      setMessage(unconfirmed);
    } finally {
      request.current = null;
      if (!current.signal.aborted) setSaving(false);
    }
    if (confirmed && !current.signal.aborted) {
      setUncertain(null);
      toast({ title: "Heures spéciales sauvegardées" });
      onSaved();
      onClose();
    }
  };

  const dates = Object.keys(special).sort();

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-heading text-xl font-bold">Heures spéciales</DialogTitle>
          <DialogDescription>
            Définissez des horaires pour des jours fériés ou des évènements. Ils remplacent les heures hebdomadaires
            uniquement pour ces dates.
          </DialogDescription>
        </DialogHeader>

        <div className="flex gap-2 mb-4">
          <Input
            type="date"
            value={newDate}
            disabled={locked}
            onChange={(e) => setNewDate(e.target.value)}
            className="flex-1"
          />
          <Button onClick={addDate} disabled={locked} className="gap-1"><Plus size={14} /> Ajouter</Button>
        </div>

        {dates.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-6">Aucune date spéciale.</p>
        ) : (
          <div className="space-y-5">
            {dates.map((date) => {
              const day = special[date];
              return (
                <div key={date} className="border-b border-border pb-4 last:border-0">
                  <div className="flex items-center justify-between mb-2">
                    <p className="font-medium text-foreground">{date}</p>
                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        {day.closed ? "Fermé" : "Ouvert"}
                        <Switch
                          checked={!day.closed}
                          disabled={locked}
                          onCheckedChange={(checked) => toggleClosed(date, !checked)}
                        />
                      </label>
                      <button
                        type="button"
                        disabled={locked}
                        onClick={() => removeDate(date)}
                        aria-label="Retirer cette date"
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>

                  {!day.closed && (
                    <div className="space-y-2">
                      {day.blocks.map((b, idx) => (
                        <div key={idx} className="flex gap-2 items-end">
                          <div className="flex-1">
                            <label htmlFor={`special-hour-${date}-${idx}-open`} className="text-[11px] text-muted-foreground">De</label>
                            <Input
                              id={`special-hour-${date}-${idx}-open`}
                              aria-label={`Ouverture ${date}, plage ${idx + 1}`}
                              type="time"
                              step={60}
                              value={b.open}
                              disabled={locked}
                              onChange={(e) => updateBlock(date, idx, { open: e.target.value })}
                              className="h-9 text-sm"
                            />
                          </div>
                          <div className="flex-1">
                            <label htmlFor={`special-hour-${date}-${idx}-close`} className="text-[11px] text-muted-foreground">
                              À{b.open && b.close && b.close < b.open ? " (lendemain)" : ""}
                            </label>
                            <Input
                              id={`special-hour-${date}-${idx}-close`}
                              aria-label={`Fermeture ${date}, plage ${idx + 1}`}
                              type="time"
                              step={60}
                              value={b.close}
                              disabled={locked}
                              onChange={(e) => updateBlock(date, idx, { close: e.target.value })}
                              className="h-9 text-sm"
                            />
                          </div>
                          {day.blocks.length > 1 && (
                            <button
                              type="button"
                              disabled={locked}
                              aria-label="Retirer la plage"
                              onClick={() => removeBlock(date, idx)}
                              className="p-2 text-muted-foreground hover:text-destructive"
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                        </div>
                      ))}
                      {day.blocks.length < 2 && (
                        <button
                          type="button"
                          disabled={locked}
                          onClick={() => addBlock(date)}
                          className="text-xs text-primary font-medium inline-flex items-center gap-1"
                        >
                          <Plus size={12} /> Ajouter une plage
                        </button>
                      )}
                    </div>
                  )}

                  <div className="mt-2">
                    <label className="text-[11px] text-muted-foreground">Note (facultatif)</label>
                    <Input
                      value={day.note ?? ""}
                      disabled={locked}
                      onChange={(e) => updateDay(date, { note: e.target.value })}
                      placeholder="Ex: Réveillon, Fête nationale…"
                      maxLength={100}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {message && <p role="alert" className="text-sm">{message}</p>}
        {uncertain && <Button type="button" variant="outline" disabled={saving} onClick={() => void handleSave(true)}>
          Vérifier les heures spéciales enregistrées
        </Button>}
        <div className="flex gap-3 justify-end mt-4">
          <Button variant="outline" onClick={onClose} disabled={saving}>Annuler</Button>
          <Button onClick={() => void handleSave()} disabled={locked} className="min-w-[140px]">
            {saving ? <Loader2 size={14} className="animate-spin mr-2" /> : null}
            Sauvegarder
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

function EditSpecialHoursModal({ open, business, ...props }: Props) {
  const { user, loading } = useAuth();
  if (!open || loading || !user || user.id !== business.owner_user_id) return null;
  return <ScopedSpecialHours key={`${user.id}:${business.id}`} account={user.id} business={business} {...props} />;
}

export default EditSpecialHoursModal;
