import { useLayoutEffect, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import type { Tables } from "@/integrations/supabase/types";

interface Props {
  open: boolean;
  onClose: () => void;
  business: Tables<"businesses">;
  onSaved: () => void;
}

type HistoryFields = Pick<Tables<"businesses">, "founding_year" | "business_history">;
const historyColumns = "id,owner_user_id,updated_at,founding_year,business_history";
const unconfirmed = "L’enregistrement de l’historique n’a pas été confirmé. Votre saisie est conservée.";

export default function EditHistoryModal({ open, ...props }: Props) {
  const { user, loading } = useAuth();
  if (!open || loading || !user || user.id !== props.business.owner_user_id) return null;
  return <HistoryForm key={`${user.id}:${props.business.id}`} account={user.id} {...props} />;
}

function HistoryForm({ business, onClose, onSaved, account }: Omit<Props, "open"> & { account: string }) {
  const [year, setYear] = useState(business.founding_year?.toString() ?? "");
  const [history, setHistory] = useState(business.business_history ?? "");
  const [revision, setRevision] = useState(business.updated_at);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState<HistoryFields | null>(null);
  const [message, setMessage] = useState("");
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => request.current?.abort(), []);
  const locked = busy || uncertain !== null;
  const currentYear = new Date().getFullYear();

  const checkHistory = async (expected: HistoryFields, readOnly: boolean) => {
    if (request.current) return;
    const current = new AbortController();
    request.current = current;
    setBusy(true);
    setMessage("");
    let confirmed = false;
    try {
      const resource = supabase.from("businesses");
      const operation = readOnly
        ? resource.select(historyColumns).eq("id", business.id).eq("owner_user_id", account)
        : resource.update(expected).eq("id", business.id).eq("owner_user_id", account)
          .eq("updated_at", revision).select(historyColumns);
      const { data, error } = await operation.abortSignal(current.signal).maybeSingle();
      if (current.signal.aborted) return;
      if (error || !data || data.id !== business.id || data.owner_user_id !== account ||
          typeof data.updated_at !== "string" || !Number.isFinite(Date.parse(data.updated_at)) ||
          (data.founding_year !== null && !Number.isInteger(data.founding_year)) ||
          (data.business_history !== null && typeof data.business_history !== "string")) {
        throw new Error(unconfirmed);
      }
      confirmed = data.founding_year === expected.founding_year && data.business_history === expected.business_history;
      if (!confirmed) {
        if (!readOnly) throw new Error(unconfirmed);
        setRevision(data.updated_at);
        setUncertain(null);
        setMessage("L’historique relu est différent. Votre saisie est conservée.");
      }
    } catch {
      if (!current.signal.aborted) {
        setUncertain(expected);
        setMessage(unconfirmed);
      }
    } finally {
      request.current = null;
      if (!current.signal.aborted) setBusy(false);
    }
    if (confirmed && !current.signal.aborted) {
      setUncertain(null);
      onSaved();
      onClose();
    }
  };

  return (
    <Dialog open onOpenChange={v => !v && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Historique du commerce</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={e => {
            e.preventDefault();
            if (locked) return;
            const foundingYear = year === "" ? null : Number(year);
            if (foundingYear !== null && (!Number.isInteger(foundingYear) || foundingYear < 1000 || foundingYear > currentYear)) {
              setMessage(`Entrez une année de fondation entre 1000 et ${currentYear}.`);
              return;
            }
            void checkHistory({
              founding_year: foundingYear,
              business_history: history.trim() || null,
            }, false);
          }}
        >
          <label>
            Année de fondation
            <Input
              type="number"
              min="1000"
              max={currentYear}
              value={year}
              disabled={locked}
              onChange={e => setYear(e.target.value)}
            />
          </label>
          <label>
            Histoire du commerce
            <Textarea
              maxLength={2000}
              value={history}
              disabled={locked}
              onChange={e => setHistory(e.target.value)}
            />
          </label>
          {message && <p role="alert">{message}</p>}
          {uncertain && <Button type="button" variant="outline" disabled={busy} onClick={() => void checkHistory(uncertain, true)}>
            Vérifier l’historique enregistré
          </Button>}
          <Button type="submit" disabled={locked}>Enregistrer</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
