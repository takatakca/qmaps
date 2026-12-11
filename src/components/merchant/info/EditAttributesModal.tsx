import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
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

export const PAYMENT_METHODS = [
  "Espèces",
  "Débit",
  "Carte de crédit",
  "Apple Pay",
  "Google Pay",
  "Interac",
  "Paiement en ligne",
];

export const LANGUAGES = ["Français", "Anglais", "Espagnol", "Arabe", "Autre"];

export const ACCESSIBILITY = [
  "Entrée accessible en fauteuil roulant",
  "Toilettes accessibles",
  "Stationnement accessible",
  "Entrée sans marches",
  "Service en bordure de trottoir",
];

const ChipGroup = ({
  options,
  selected,
  onToggle,
  disabled,
}: {
  options: string[];
  selected: Set<string>;
  onToggle: (v: string) => void;
  disabled: boolean;
}) => (
  <div className="flex flex-wrap gap-2">
    {options.map((opt) => {
      const active = selected.has(opt);
      return (
        <button
          key={opt}
          type="button"
          disabled={disabled}
          aria-pressed={active}
          onClick={() => onToggle(opt)}
          className={`text-xs px-3 py-1.5 rounded-full font-medium border transition-colors ${
            active
              ? "bg-primary text-primary-foreground border-primary"
              : "bg-card text-foreground border-border hover:border-primary/40"
          }`}
        >
          {opt}
        </button>
      );
    })}
  </div>
);

const toSet = (arr?: string[] | null) => new Set(arr ?? []);
const groups = ["payment_methods", "languages", "accessibility"] as const;
type Attributes = Pick<Tables<"businesses">, typeof groups[number]>;
type Stored = Attributes & { id: string; owner_user_id: string; updated_at: string };
const fields = "id,owner_user_id,updated_at,payment_methods,languages,accessibility";
const unconfirmed = "L’enregistrement des préférences n’a pas été confirmé. Votre saisie est conservée.";

function verifiedRow(value: unknown, place: string, account: string): value is Stored {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return row.id === place && row.owner_user_id === account && typeof row.updated_at === "string" &&
    Number.isFinite(Date.parse(row.updated_at)) && groups.every(key => {
      const list = row[key];
      return Array.isArray(list) && list.every(entry => typeof entry === "string") && new Set(list).size === list.length;
    });
}

function matches(stored: Stored, requested: Attributes) {
  return groups.every(key => stored[key].length === requested[key].length &&
    stored[key].every(entry => requested[key].includes(entry)));
}

const ScopedAttributesEditor = ({ onClose, business, onSaved, account }: Omit<Props, "open"> & { account: string }) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [payments, setPayments] = useState(() => toSet(business.payment_methods));
  const [languages, setLanguages] = useState(() => toSet(business.languages));
  const [accessibility, setAccessibility] = useState(() => toSet(business.accessibility));
  const [revision, setRevision] = useState(business.updated_at);
  const [uncertain, setUncertain] = useState<Attributes | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const toggle = (set: Set<string>, setter: (s: Set<string>) => void) => (value: string) => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    setter(next);
  };

  const run = async (readOnly = false) => {
    if (request.current || (!readOnly && uncertain)) return;
    const expected = readOnly ? uncertain : {
      payment_methods: [...payments], languages: [...languages], accessibility: [...accessibility],
    };
    if (!expected) return;
    const active = new AbortController();
    request.current = active;
    setBusy(true);
    setErrorMessage("");
    let confirmed = false;
    try {
      const resource = supabase.from("businesses");
      const query = readOnly
        ? resource.select(fields).eq("id", business.id).eq("owner_user_id", account)
        : resource.update(expected).eq("id", business.id).eq("owner_user_id", account)
          .eq("updated_at", revision).select(fields);
      const { data, error } = await query.abortSignal(active.signal).maybeSingle();
      if (active.signal.aborted) return;
      if (error || !verifiedRow(data, business.id, account)) throw new Error(unconfirmed);
      if (matches(data, expected)) confirmed = true;
      else if (readOnly) {
        setRevision(data.updated_at);
        setUncertain(null);
        setErrorMessage("Les préférences relues sont différentes. Votre saisie est conservée.");
      } else throw new Error(unconfirmed);
    } catch {
      if (active.signal.aborted) return;
      setUncertain(expected);
      setErrorMessage(unconfirmed);
    } finally {
      request.current = null;
      if (!active.signal.aborted) setBusy(false);
    }
    if (confirmed && !active.signal.aborted) {
      setUncertain(null);
      toast({ title: "Préférences sauvegardées" });
      onSaved();
      onClose();
    }
  };
  const locked = busy || uncertain !== null;

  return (
    <Dialog open onOpenChange={v => !v && !request.current && onClose()}>
      <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-heading text-xl font-bold">Paiements, langues, accessibilité</DialogTitle>
          <DialogDescription>Aidez vos clients à choisir en confiance en précisant ce que vous offrez.</DialogDescription>
        </DialogHeader>

        <section className="space-y-2">
          <h3 className="font-heading font-semibold text-sm text-foreground">Modes de paiement</h3>
          <ChipGroup options={PAYMENT_METHODS} selected={payments} onToggle={toggle(payments, setPayments)} disabled={locked} />
        </section>

        <section className="space-y-2 mt-5">
          <h3 className="font-heading font-semibold text-sm text-foreground">Langues parlées</h3>
          <ChipGroup options={LANGUAGES} selected={languages} onToggle={toggle(languages, setLanguages)} disabled={locked} />
        </section>

        <section className="space-y-2 mt-5">
          <h3 className="font-heading font-semibold text-sm text-foreground">Accessibilité</h3>
          <ChipGroup options={ACCESSIBILITY} selected={accessibility} onToggle={toggle(accessibility, setAccessibility)} disabled={locked} />
        </section>

        {errorMessage && <p role="alert" className="text-sm">{errorMessage}</p>}
        {uncertain && <Button type="button" variant="outline" disabled={busy} onClick={() => void run(true)}>
          Vérifier les préférences enregistrées
        </Button>}
        <div className="flex gap-3 justify-end mt-6">
          <Button variant="outline" onClick={onClose} disabled={busy}>Annuler</Button>
          <Button onClick={() => void run()} disabled={locked} className="min-w-[140px]">
            {busy && !uncertain ? <Loader2 size={14} className="animate-spin mr-2" /> : null}
            Sauvegarder
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

function EditAttributesModal({ open, business, ...props }: Props) {
  const { user, loading } = useAuth();
  if (!open || loading || !user || user.id !== business.owner_user_id) return null;
  return <ScopedAttributesEditor key={`${user.id}:${business.id}`} account={user.id} business={business} {...props} />;
}

export default EditAttributesModal;
