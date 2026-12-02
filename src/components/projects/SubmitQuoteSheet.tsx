import { useEffect, useId, useState } from "react";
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
}

const SubmitQuoteSheet = (props: Props) => {
  const { user } = useAuth();
  return <QuoteForm key={JSON.stringify([user?.id, props.projectRequestId])} {...props} ownerId={user?.id} />;
};

const QuoteForm = ({ open, onOpenChange, projectRequestId, onSubmitted, ownerId }: Props & { ownerId?: string }) => {
  const { toast } = useToast();
  const { createQuote } = useProjectQuotes(projectRequestId);

  const [businesses, setBusinesses] = useState<MerchantBusiness[]>([]);
  const [businessId, setBusinessId] = useState<string | undefined>();
  const [catalogue, setCatalogue] = useState<"loading" | "unavailable" | "ready">("loading");
  const [retry, setRetry] = useState(0);
  const [message, setMessage] = useState("");
  const [priceMin, setPriceMin] = useState("");
  const [priceMax, setPriceMax] = useState("");
  const [priceError, setPriceError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const priceId = useId();

  useEffect(() => {
    if (!ownerId || !open) return;
    setCatalogue("loading");
    const request = new AbortController();
    void (async () => {
      try {
        const { data, error } = await supabase.from("businesses").select("id,name")
          .eq("owner_user_id", ownerId).order("name").order("id").abortSignal(request.signal);
        if (request.signal.aborted) return;
        if (error || !Array.isArray(data)) throw new Error("Catalogue unavailable");
        setBusinesses(data);
        setBusinessId(previous => chooseMerchantBusiness(data, previous ?? getSavedMerchantBusinessId(ownerId))?.id);
        setCatalogue("ready");
      } catch {
        if (!request.signal.aborted) setCatalogue("unavailable");
      }
    })();
    return () => request.abort();
  }, [ownerId, open, retry]);

  const canSend = Boolean(ownerId && catalogue === "ready" && businessId && businesses.some(business => business.id === businessId));

  const handleSubmit = async () => {
    if (!canSend || !businessId || submitting) {
      toast({ title: "Choisissez une entreprise", variant: "destructive" });
      return;
    }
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
    setSubmitting(true);
    const { error } = await createQuote({
      project_request_id: projectRequestId,
      business_id: businessId,
      message: message.trim() || null,
      quoted_price_min: min,
      quoted_price_max: max,
    });
    setSubmitting(false);
    if (error) {
      // Detect Postgres unique violation (code 23505) surfaced as message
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
            <Select value={businessId ?? ""} disabled={!canSend || submitting} onValueChange={value => {
              if (businesses.some(business => business.id === value)) setBusinessId(value);
            }}>
              <SelectTrigger><SelectValue placeholder="Choisir" /></SelectTrigger>
              <SelectContent>
                {businesses.map(b => (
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

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs" htmlFor={`${priceId}-min`}>Prix min ($)</Label>
              <Input id={`${priceId}-min`} type="number" min="0" step="any" inputMode="decimal"
                aria-invalid={!!priceError} aria-describedby={priceError ? `${priceId}-error` : undefined}
                value={priceMin} onChange={e => { setPriceMin(e.target.value); setPriceError(""); }} />
            </div>
            <div>
              <Label className="text-xs" htmlFor={`${priceId}-max`}>Prix max ($)</Label>
              <Input id={`${priceId}-max`} type="number" min="0" step="any" inputMode="decimal"
                aria-invalid={!!priceError} aria-describedby={priceError ? `${priceId}-error` : undefined}
                value={priceMax} onChange={e => { setPriceMax(e.target.value); setPriceError(""); }} />
            </div>
          </div>

          {priceError && <p id={`${priceId}-error`} role="alert" className="text-xs text-destructive">{priceError}</p>}

          <div>
            <Label className="text-xs">Message au client</Label>
            <Textarea value={message} onChange={e => setMessage(e.target.value)} rows={5}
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
