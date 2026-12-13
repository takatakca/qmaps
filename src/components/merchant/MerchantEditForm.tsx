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
  ownerId: string;
  onDetailsSaved: (details: MerchantAddress | MerchantWeeklyHours | MerchantSummaryDetails) => void;
}

const summaryFields = ["name", "description", "phone", "price_level"] as const;
const receiptFields = "id,owner_user_id,updated_at,name,description,phone,price_level";
type SummaryFields = Pick<Tables<"businesses">, typeof summaryFields[number]>;
export type MerchantSummaryDetails = Pick<Tables<"businesses">, "id" | "owner_user_id" | "updated_at"> & SummaryFields;
const summaryInputs = ({ name, description, phone, price_level }: SummaryFields) =>
  ({ name, description: description ?? "", phone: phone ?? "", price_level });
type SummaryChanges = Partial<ReturnType<typeof summaryInputs>>;
const unconfirmed = "L’enregistrement des informations n’a pas été confirmé. Votre saisie est conservée.";

const MerchantEditForm = ({ business, ownerId, onDetailsSaved }: Props) => {
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [stored, setStored] = useState<MerchantSummaryDetails>(business);
  const [draft, setDraft] = useState(() => summaryInputs(business));
  const [uncertain, setUncertain] = useState<SummaryChanges | null>(null);
  const [message, setMessage] = useState("");
  const [editingAddress, setEditingAddress] = useState(false);
  const [editingHours, setEditingHours] = useState(false);
  const originalInputs = summaryInputs(stored);
  const changes: SummaryChanges = Object.fromEntries(summaryFields
    .filter(field => draft[field] !== originalInputs[field])
    .map(field => [field, draft[field]]));
  const hasChanges = Object.keys(changes).length > 0;
  const locked = saving || uncertain !== null;
  const request = useRef<AbortController | null>(null);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      request.current?.abort();
    };
  }, []);

  const handleSave = async (readOnly = false) => {
    if (request.current || business.owner_user_id !== ownerId) return;
    const expected = readOnly ? uncertain : !uncertain && hasChanges ? changes : null;
    if (!expected) return;
    const current = new AbortController();
    request.current = current;
    setSaving(true);
    setMessage("");
    try {
      const table = supabase.from("businesses");
      const operation = readOnly
        ? table.select(receiptFields).eq("id", business.id).eq("owner_user_id", ownerId)
        : table.update(expected).eq("id", business.id).eq("owner_user_id", ownerId);
      if (!readOnly) {
        const edited = summaryFields.filter(field => field in expected);
        const filters = new URLSearchParams(edited.map(field => [field, String(stored[field])]));
        // Long legacy descriptions can exceed the request URL limit if sent as filters.
        if (filters.toString().length > 2048) {
          operation.eq("updated_at", stored.updated_at);
        } else {
          for (const field of edited) {
            const previous = stored[field];
            if (previous === null) operation.is(field, null);
            else operation.eq(field, previous);
          }
        }
      }
      const result = readOnly ? operation : operation.select(receiptFields);
      const { data, error } = await result.abortSignal(current.signal).maybeSingle();
      if (current.signal.aborted) return;
      if (error || data?.id !== business.id || data.owner_user_id !== ownerId || typeof data.name !== "string"
        || typeof data.updated_at !== "string" || !Number.isFinite(Date.parse(data.updated_at))
        || (data.description !== null && typeof data.description !== "string")
        || (data.phone !== null && typeof data.phone !== "string")
        || (data.price_level !== null && ![1, 2, 3, 4].includes(data.price_level))) {
        throw new Error(unconfirmed);
      }
      const matches = summaryFields.every(field => !(field in expected) || expected[field] === data[field]);
      if (!matches && !readOnly) throw new Error(unconfirmed);

      const { id, owner_user_id, updated_at, name, description, phone, price_level } = data;
      const confirmed = { id, owner_user_id, updated_at, name, description, phone, price_level };
      setStored(confirmed);
      setDraft(matches ? summaryInputs(confirmed) : { ...summaryInputs(confirmed), ...expected });
      setUncertain(null);
      onDetailsSaved(confirmed);
      if (matches) toast({ title: "Sauvegardé!" });
      else setMessage("Les informations relues sont différentes. Votre saisie est conservée.");
    } catch {
      if (!current.signal.aborted) {
        setUncertain(expected);
        setMessage(unconfirmed);
      }
    } finally {
      request.current = null;
      if (!current.signal.aborted) setSaving(false);
    }
  };

  return (
    <div className="bg-card rounded-xl border border-border p-4 space-y-4">
      <div><Label htmlFor="merchant-summary-name">Nom</Label><Input id="merchant-summary-name" value={draft.name} disabled={locked}
        onChange={e => setDraft({ ...draft, name: e.target.value })} /></div>
      <div><Label htmlFor="merchant-summary-description">Description</Label><Textarea id="merchant-summary-description"
        value={draft.description} disabled={locked} onChange={e => setDraft({ ...draft, description: e.target.value })} rows={3} /></div>
      <div><Label htmlFor="merchant-summary-phone">Téléphone</Label><Input id="merchant-summary-phone" value={draft.phone}
        disabled={locked} onChange={e => setDraft({ ...draft, phone: e.target.value })} /></div>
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
              aria-pressed={draft.price_level === p}
              disabled={locked}
              onClick={() => setDraft({ ...draft, price_level: p })}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                draft.price_level === p ? "bg-primary text-primary-foreground border-primary" : "bg-card text-foreground border-border"
              }`}
            >
              {"$".repeat(p)}
            </button>
          ))}
        </div>
      </div>
      {message && <p role="alert" className="text-sm">{message}</p>}
      {uncertain && <Button type="button" variant="outline" disabled={saving} onClick={() => void handleSave(true)}>
        {saving ? "Vérification…" : "Vérifier les informations enregistrées"}
      </Button>}
      <Button onClick={() => void handleSave()} className="w-full rounded-full gap-2" disabled={locked || !hasChanges}>
        <Save size={16} /> {saving && !uncertain ? "Sauvegarde..." : "Sauvegarder"}
      </Button>
    </div>
  );
};

export default MerchantEditForm;
