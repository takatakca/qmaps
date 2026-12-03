import { useEffect, useId, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, ShieldCheck } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { canSubmitClaimRequest } from "@/lib/claimRequests";

interface ClaimBusinessModalProps {
  businessId: string;
  businessName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const ERROR_MESSAGES: Record<string, string> = {
  missing_contact_name: "Veuillez indiquer votre nom.",
  missing_email: "Courriel professionnel requis.",
  invalid_email: "Courriel invalide.",
  invalid_evidence_url: "L'URL de preuve doit commencer par http(s)://",
};

type ClaimViewer = { id: string; email?: string };
type ReadState = "checking" | "ready" | "pending" | "failed";
const receiptFields = "id,business_id,user_id,status";

function isPendingClaim(row: { id: string; business_id: string; user_id: string; status: string } | null,
  place: string, viewer: string) {
  return Boolean(row && typeof row.id === "string" && row.id.trim()
    && row.business_id === place && row.user_id === viewer && row.status === "pending");
}

async function hasPendingClaim(businessId: string, viewerId: string, signal: AbortSignal) {
  const { data, error } = await supabase.from("business_claim_requests")
    .select(receiptFields)
    .eq("business_id", businessId)
    .eq("user_id", viewerId)
    .eq("status", "pending")
    .limit(1)
    .abortSignal(signal)
    .maybeSingle();
  if (error || (data !== null && !isPendingClaim(data, businessId, viewerId))) {
    throw new Error("Unconfirmed pending claim status");
  }
  return data !== null;
}

const ClaimDialog = ({ businessId, businessName, onOpenChange, viewer }: Omit<ClaimBusinessModalProps, "open"> & {
  viewer: ClaimViewer;
}) => {
  const { toast } = useToast();
  const fieldId = useId();

  const [contactName, setContactName] = useState("");
  const [email, setEmail] = useState(viewer.email || "");
  const [phone, setPhone] = useState("");
  const [message, setMessage] = useState("");
  const [evidenceUrl, setEvidenceUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [readState, setReadState] = useState<ReadState>("checking");
  const [attempt, setAttempt] = useState(0);
  const [submissionError, setSubmissionError] = useState("");
  const [mustVerify, setMustVerify] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const submitCheck = useRef<AbortController | null>(null);
  const viewerId = viewer.id;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      submitCheck.current?.abort();
    };
  }, []);

  useEffect(() => {
    const request = new AbortController();
    void (async () => {
      try {
        const pending = await hasPendingClaim(businessId, viewerId, request.signal);
        if (request.signal.aborted) return;
        setReadState(pending ? "pending" : "ready");
        setMustVerify(false);
      } catch {
        if (!request.signal.aborted) setReadState("failed");
      }
    })();
    return () => request.abort();
  }, [attempt, viewerId, businessId]);

  function verifyStatus() {
    setReadState("checking");
    setAttempt(value => value + 1);
  }

  const handleSubmit = async () => {
    if (inFlight.current || readState !== "ready" || mustVerify) return;
    const result = canSubmitClaimRequest({
      contact_name: contactName,
      business_email: email,
      business_phone: phone,
      message,
      evidence_url: evidenceUrl,
    });
    if (result.ok === false) {
      toast({ title: "Vérifiez vos infos", description: ERROR_MESSAGES[result.error], variant: "destructive" });
      return;
    }

    inFlight.current = true;
    setSubmitting(true);
    setSubmissionError("");
    const check = new AbortController();
    submitCheck.current = check;
    try {
      // A different tab may have submitted while this form was open. This
      // read prevents stale-form sends, not simultaneous inserts at the server.
      let pending: boolean;
      try {
        pending = await hasPendingClaim(businessId, viewerId, check.signal);
      } catch {
        if (mounted.current && !check.signal.aborted) {
          setSubmissionError("Impossible de vérifier votre demande. Aucun envoi n’a été tenté. Votre saisie est conservée.");
        }
        return;
      }
      if (!mounted.current || check.signal.aborted) return;
      if (pending) {
        setReadState("pending");
        return;
      }
      const { data, error } = await supabase.from("business_claim_requests").insert({
        business_id: businessId,
        user_id: viewerId,
        status: "pending",
        ...result.data,
      }).select(receiptFields).single();
      if (!mounted.current) return;
      if (error || !isPendingClaim(data, businessId, viewerId)) throw new Error("Unconfirmed claim");

      setReadState("pending");
      toast({ title: "Demande envoyée", description: "Notre équipe vérifiera votre demande." });
      onOpenChange(false);
    } catch {
      if (mounted.current) {
        setSubmissionError("L’envoi n’a pas été confirmé. Votre saisie est conservée.");
        setMustVerify(true);
      }
    } finally {
      submitCheck.current = null;
      inFlight.current = false;
      if (mounted.current) setSubmitting(false);
    }
  };

  return (
    <Dialog open onOpenChange={next => { if (next || !inFlight.current) onOpenChange(next); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck size={18} className="text-primary" /> Revendiquer ce commerce
          </DialogTitle>
          <DialogDescription>
            Confirmez que vous êtes le propriétaire ou le gérant de <strong>{businessName}</strong>.
          </DialogDescription>
        </DialogHeader>

        {readState === "checking" ? (
          <p role="status" className="text-sm">Vérification de votre demande…</p>
        ) : readState === "failed" ? (
          <div className="space-y-2">
            <p role="alert" className="text-sm">Impossible de vérifier votre demande de revendication.</p>
            <Button type="button" variant="outline" onClick={verifyStatus}>Réessayer</Button>
          </div>
        ) : readState === "pending" ? (
          <p role="status" className="text-sm text-muted-foreground py-4">
            Votre demande de revendication est en cours de vérification.
          </p>
        ) : (
          <div className="space-y-3">
            <div>
              <label htmlFor={`${fieldId}-name`} className="text-xs text-muted-foreground">Votre nom *</label>
              <Input id={`${fieldId}-name`} required value={contactName} disabled={submitting} maxLength={100} onChange={(e) => setContactName(e.target.value)} />
            </div>
            <div>
              <label htmlFor={`${fieldId}-email`} className="text-xs text-muted-foreground">Courriel professionnel *</label>
              <Input id={`${fieldId}-email`} type="email" required value={email} disabled={submitting} maxLength={254} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div>
              <label htmlFor={`${fieldId}-phone`} className="text-xs text-muted-foreground">Téléphone</label>
              <Input id={`${fieldId}-phone`} value={phone} disabled={submitting} maxLength={30} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <div>
              <label htmlFor={`${fieldId}-proof`} className="text-xs text-muted-foreground">URL de preuve (facture, site officiel…)</label>
              <Input id={`${fieldId}-proof`} value={evidenceUrl} disabled={submitting} maxLength={500} onChange={(e) => setEvidenceUrl(e.target.value)} placeholder="https://…" />
            </div>
            <div>
              <label htmlFor={`${fieldId}-message`} className="text-xs text-muted-foreground">Message</label>
              <Textarea id={`${fieldId}-message`} value={message} disabled={submitting} rows={3} maxLength={500} onChange={(e) => setMessage(e.target.value)} placeholder="Expliquez votre lien avec le commerce…" />
            </div>
            {submissionError && <p role="alert" className="text-sm">{submissionError}</p>}
            {mustVerify && <Button type="button" variant="outline" onClick={verifyStatus}>Vérifier le statut</Button>}
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>Annuler</Button>
              <Button type="button" onClick={handleSubmit} disabled={submitting || mustVerify}>
                {submitting && <Loader2 size={14} className="animate-spin mr-2" />}
                Envoyer la demande
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

const ClaimBusinessModal = ({ open, ...props }: ClaimBusinessModalProps) => {
  const { user } = useAuth();
  return open && user?.id ? <ClaimDialog key={JSON.stringify([props.businessId, user.id])} viewer={user} {...props} /> : null;
};

export default ClaimBusinessModal;
