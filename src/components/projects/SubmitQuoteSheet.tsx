import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useProjectQuotes } from "@/hooks/useProjectQuotes";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { chooseMerchantBusiness, getSavedMerchantBusinessId } from "@/lib/merchantSelection";

interface MerchantBusiness {
  id: string;
  name: string;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectRequestId: string;
  onSubmitted?: () => void;
  availableBusinessIds?: readonly string[];
  availabilityKnown?: boolean;
  onRefreshAvailability?: () => void;
}

const SubmitQuoteSheet = (props: Props) => {
  const { user } = useAuth();
  return <QuoteForm key={JSON.stringify([user?.id, props.projectRequestId])} {...props} ownerId={user?.id} />;
};

const QuoteForm = ({
  open, onOpenChange, projectRequestId, onSubmitted, ownerId, availableBusinessIds, availabilityKnown, onRefreshAvailability,
}: Props & { ownerId?: string }) => {
  const { toast } = useToast();
  const scoped = availableBusinessIds !== undefined;
  const { createQuote, quotes, loading: quotesLoading, error: quotesError, refresh: refreshQuotes } =
    useProjectQuotes(projectRequestId, availableBusinessIds);

  const [businesses, setBusinesses] = useState<MerchantBusiness[]>([]);
  const [businessId, setBusinessId] = useState<string | undefined>();
  const [catalogue, setCatalogue] = useState<"loading" | "unavailable" | "ready">("loading");
  const [retry, setRetry] = useState(0);
  const [message, setMessage] = useState("");
  const [priceMin, setPriceMin] = useState("");
  const [priceMax, setPriceMax] = useState("");
  const [priceError, setPriceError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [recheckRequired, setRecheckRequired] = useState(false);
  const [attemptedBusiness, setAttemptedBusiness] = useState<string | null>(null);
  const activeWrite = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => activeWrite.current?.abort(), []);
  const priceId = useId();

  useEffect(() => {
    if (!ownerId || !open) return;
    setCatalogue("loading");
    const request = new AbortController();
    void (async () => {
      try {
        const table = supabase.from("businesses");
        const catalogue = scoped ? table.select("id,name,owner_user_id") : table.select("id,name");
        const { data, error } = await catalogue.eq("owner_user_id", ownerId).order("name").order("id").abortSignal(request.signal);
        if (request.signal.aborted) return;
        if (error || !Array.isArray(data) || (scoped && data.some(row =>
          !row || !("owner_user_id" in row) || row.owner_user_id !== ownerId ||
          typeof row.id !== "string" || !row.id.trim() || typeof row.name !== "string"))) {
          throw new Error("Catalogue unavailable");
        }
        setBusinesses(data);
        setBusinessId(previous => chooseMerchantBusiness(data, previous ?? getSavedMerchantBusinessId(ownerId))?.id);
        setCatalogue("ready");
      } catch {
        if (!request.signal.aborted) setCatalogue("unavailable");
      }
    })();
    return () => request.abort();
  }, [ownerId, open, scoped, retry]);

  const replied = new Set(scoped ? quotes.map(quote => quote.business_id) : []);
  const choices = scoped ? businesses.filter(business => availableBusinessIds.includes(business.id) && !replied.has(business.id)) : businesses;
  const selectedId = attemptedBusiness
    ? choices.find(business => business.id === attemptedBusiness)?.id
    : chooseMerchantBusiness(choices, businessId)?.id;
  const availabilityPending = scoped && (availabilityKnown === false || !!quotesLoading || !!quotesError);
  const canChoose = Boolean(ownerId && catalogue === "ready" && choices.length && !availabilityPending && !recheckRequired);
  const canSend = canChoose && !!selectedId && !submitting;
  const draftLocked = scoped && (submitting || recheckRequired);

  async function verifyQuoteAvailability() {
    const result = await refreshQuotes();
    if (result?.isSuccess) setRecheckRequired(false);
  }

  const handleSubmit = async () => {
    if (!canSend || !selectedId || activeWrite.current) return;
    const min = priceMin === "" ? null : Number(priceMin);
    const max = priceMax === "" ? null : Number(priceMax);
    if ([min, max].some(value => value !== null && (!Number.isFinite(value) || value < 0))) {
      setPriceError("Entrez des montants positifs ou nuls.");
      return;
    }
    if (min !== null && max !== null && min > max) {
      setPriceError("Le prix minimum ne peut pas dépasser le prix maximum.");
      return;
    }
    if (!message.trim() && min === null && max === null) {
      toast({
        title: "Ajoutez une fourchette de prix ou un message",
        variant: "destructive",
      });
      return;
    }
    const controller = new AbortController();
    activeWrite.current = controller;
    if (scoped) setAttemptedBusiness(selectedId);
    setSubmitting(true);
    const input = {
      project_request_id: projectRequestId,
      business_id: selectedId,
      message: message.trim() || null,
      quoted_price_min: min,
      quoted_price_max: max,
    };
    let error: string | null;
    try {
      const result = scoped ? await createQuote(input, controller.signal) : await createQuote(input);
      error = result.error;
    } catch {
      error = "L’enregistrement du devis n’a pas été confirmé.";
    } finally {
      activeWrite.current = null;
      if (!controller.signal.aborted) setSubmitting(false);
    }
    if (controller.signal.aborted) return;
    if (error) {
      if (scoped) {
        setRecheckRequired(true);
        return;
      }
      const isDup = /duplicate|unique|23505/i.test(error);
      toast({
        title: isDup ? "Devis déjà envoyé" : "Erreur",
        description: isDup
          ? "Cette entreprise a déjà soumis un devis pour ce projet."
          : error,
        variant: "destructive",
      });
      return;
    }
    toast({ title: "Devis envoyé" });
    setMessage(""); setPriceMin(""); setPriceMax("");
    onOpenChange(false);
    onSubmitted?.();
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="h-[80vh] overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Envoyer un devis</SheetTitle>
          <SheetDescription>Choisissez le commerce qui enverra l’offre.</SheetDescription>
        </SheetHeader>

        <div className="space-y-4 mt-4 pb-8">
          <div>
            <Label className="text-xs">Entreprise</Label>
            <Select value={selectedId ?? ""} disabled={!canChoose || submitting} onValueChange={value => {
              if (choices.some(business => business.id === value)) {
                setBusinessId(value);
                setAttemptedBusiness(null);
              }
            }}>
              <SelectTrigger><SelectValue placeholder="Choisir" /></SelectTrigger>
              <SelectContent>
                {choices.map(b => (
                  <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {!ownerId ? <p>Connectez-vous pour choisir votre commerce.</p> : catalogue === "loading" ? (
            <p role="status" className="text-sm text-muted-foreground">Chargement de vos commerces…</p>
          ) : catalogue === "unavailable" ? (
            <div className="space-y-2">
              <p role="alert">Impossible de charger vos commerces.</p>
              <Button type="button" variant="outline" onClick={() => {
                setCatalogue("loading");
                setRetry(value => value + 1);
              }}>Réessayer</Button>
            </div>
          ) : businesses.length === 0 && (
            <p className="text-xs text-muted-foreground text-center">
              Vous devez posséder une entreprise pour envoyer un devis.
            </p>
          )}
          {scoped && availabilityKnown === false ? <div className="space-y-2">
            <p role="status">La disponibilité de ce projet doit être confirmée.</p>
            <Button type="button" variant="outline" onClick={onRefreshAvailability}>Relire les demandes</Button>
          </div> : scoped && (quotesError || recheckRequired) ? <div className="space-y-2">
            <p role="alert">{recheckRequired ? "L’enregistrement du devis n’a pas été confirmé."
              : "Impossible de vérifier quels commerces ont répondu."}</p>
            <Button type="button" variant="outline" onClick={() => void verifyQuoteAvailability()} disabled={quotesLoading}>Relire les devis</Button>
          </div> : scoped && quotesLoading ? <p role="status">Vérification des devis du projet…</p>
            : scoped && catalogue === "ready" && businesses.length > 0 && choices.length === 0 && (
              <p>Aucune fiche disponible pour ce devis.</p>
            )}
          {attemptedBusiness && replied.has(attemptedBusiness) && !availabilityPending && !recheckRequired && (
            <p role="status">Un devis est enregistré pour ce commerce.</p>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs" htmlFor={`${priceId}-min`}>Prix min ($)</Label>
              <Input id={`${priceId}-min`} type="number" min="0" step="any" inputMode="decimal"
                aria-invalid={!!priceError} aria-describedby={priceError ? `${priceId}-error` : undefined}
                disabled={draftLocked}
                value={priceMin} onChange={e => { setPriceMin(e.target.value); setPriceError(""); }} />
            </div>
            <div>
              <Label className="text-xs" htmlFor={`${priceId}-max`}>Prix max ($)</Label>
              <Input id={`${priceId}-max`} type="number" min="0" step="any" inputMode="decimal"
                aria-invalid={!!priceError} aria-describedby={priceError ? `${priceId}-error` : undefined}
                disabled={draftLocked}
                value={priceMax} onChange={e => { setPriceMax(e.target.value); setPriceError(""); }} />
            </div>
          </div>

          {priceError && <p id={`${priceId}-error`} role="alert" className="text-xs text-destructive">{priceError}</p>}

          <div>
            <Label className="text-xs">Message au client</Label>
            <Textarea value={message} onChange={e => setMessage(e.target.value)} disabled={draftLocked} rows={5}
              placeholder="Présentez votre offre..." />
          </div>

          <Button onClick={handleSubmit} disabled={submitting || !canSend} className="w-full rounded-full">
            {submitting ? "Envoi..." : "Envoyer le devis"}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
};

export default SubmitQuoteSheet;
