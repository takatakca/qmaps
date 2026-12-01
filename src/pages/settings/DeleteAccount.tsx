import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { ArrowLeft, ShieldAlert, Loader2 } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/use-toast";
import {
  DELETE_CONFIRMATION_TOKEN,
  isDeletionConfirmationValid,
  isValidDeletionStatus,
  STATUS_LABELS_FR,
  type AccountDeletionStatus,
} from "@/lib/accountDeletion";

interface ExistingRequest {
  id: string;
  user_id: string;
  status: AccountDeletionStatus;
  requested_at: string;
}

function confirmedRow(data: unknown, accountId: string, requestId?: string): ExistingRequest | null {
  if (!Array.isArray(data) || data.length > 1) throw new Error("Reçu non valide");
  if (data.length === 0) return null;
  const row = data[0];
  if (row?.user_id !== accountId || typeof row.id !== "string" || !row.id ||
      (requestId && row.id !== requestId) || typeof row.status !== "string" || !isValidDeletionStatus(row.status) ||
      typeof row.requested_at !== "string" || !Number.isFinite(Date.parse(row.requested_at))) {
    throw new Error("Reçu non valide");
  }
  return row;
}

const columns = "id,user_id,status,requested_at";

function ActiveDeletionForm({ accountId }: { accountId: string }) {
  const [confirmation, setConfirmation] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [existing, setExisting] = useState<ExistingRequest | null>(null);
  const [readState, setReadState] = useState<"loading" | "failed" | "ready">("loading");
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState("");
  const requestId = useRef<string | null>(null);
  const active = useRef<AbortController | null>(null);

  const confirm = useCallback((row: ExistingRequest) => {
    setExisting(row);
    setUnconfirmed(false);
    setReason("");
    setConfirmation("");
    toast({ title: "Demande enregistrée" });
  }, []);

  const readExisting = useCallback(async (attemptedId?: string) => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    if (attemptedId) setChecking(true);
    else setReadState("loading");
    try {
      if (attemptedId) {
        const { data, error } = await supabase.from("account_deletion_requests").select(columns)
          .eq("user_id", accountId).eq("id", attemptedId).limit(2).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error) throw error;
        const receipt = confirmedRow(data, accountId, attemptedId);
        if (receipt) { confirm(receipt); return; }
      }

      const { data, error } = await supabase.from("account_deletion_requests").select(columns)
        .eq("user_id", accountId).in("status", ["pending", "processing"])
        .order("requested_at", { ascending: false }).limit(1).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (error) throw error;
      const row = confirmedRow(data, accountId);
      if (row && row.status !== "pending" && row.status !== "processing") throw new Error("Statut non valide");
      setExisting(row);
      setReadState("ready");
      if (attemptedId) {
        setUnconfirmed(false);
        if (!row) setNotice("Aucune demande correspondante n’a été trouvée. Votre saisie est conservée.");
      }
    } catch {
      if (controller.signal.aborted) return;
      if (attemptedId) setNotice("Impossible de vérifier votre demande pour le moment.");
      else setReadState("failed");
    } finally {
      if (active.current === controller) {
        active.current = null;
        if (attemptedId) setChecking(false);
      }
    }
  }, [accountId, confirm]);

  useEffect(() => {
    void readExisting();
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [readExisting]);

  const canSubmit = isDeletionConfirmationValid(confirmation) && !submitting && !existing &&
    readState === "ready" && !unconfirmed;

  const handleSubmit = async () => {
    if (!canSubmit || active.current) return;
    if (!requestId.current) requestId.current = crypto.randomUUID();
    const id = requestId.current;
    const controller = new AbortController();
    active.current = controller;
    setSubmitting(true);
    setNotice("");
    try {
      const { data, error } = await supabase.from("account_deletion_requests")
        .insert({ id, user_id: accountId, reason: reason.trim() || null, status: "pending" })
        .select(columns).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (error) throw error;
      const receipt = confirmedRow(data, accountId, id);
      if (!receipt || receipt.status !== "pending") throw new Error("Demande non confirmée");
      confirm(receipt);
    } catch {
      if (!controller.signal.aborted) setUnconfirmed(true);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setSubmitting(false);
      }
    }
  };

  return (
    <main className="min-h-screen bg-background pb-safe max-w-lg mx-auto">
      <div className="sticky top-0 z-20 bg-card border-b border-border flex items-center gap-3 px-4 py-3 pt-safe">
        <Link
          to="/settings"
          aria-label="Retour"
          className="min-tap flex items-center justify-center"
        >
          <ArrowLeft size={22} className="text-foreground" />
        </Link>
        <h1 className="font-heading text-lg font-bold text-foreground">Fermer mon compte</h1>
      </div>

      <div className="px-4 py-5 space-y-5">
        <div className="bg-destructive/5 border border-destructive/20 rounded-xl p-4 flex gap-3">
          <ShieldAlert size={20} className="text-destructive shrink-0 mt-0.5" />
          <div className="space-y-2 text-sm">
            <p className="font-semibold text-destructive">Action irréversible</p>
            <p className="text-foreground">
              Votre demande sera examinée par notre équipe avant la suppression définitive.
              Pour préserver l'intégrité de la plateforme, certaines données pourront être
              <strong> anonymisées plutôt que supprimées</strong>, notamment :
            </p>
            <ul className="list-disc list-inside text-muted-foreground space-y-1">
              <li>Avis publiés (anonymisés)</li>
              <li>Historique de modération</li>
              <li>Réclamations d'entreprise</li>
              <li>Registres de facturation et journaux d'audit</li>
            </ul>
            <p className="text-muted-foreground">
              Consultez notre{" "}
              <a
                href="/account-deletion-policy"
                className="text-primary underline"
                target="_blank"
                rel="noopener noreferrer"
              >
                politique de suppression de compte
              </a>{" "}
              pour les détails complets.
            </p>
          </div>
        </div>

        {readState === "loading" ? (
          <div role="status" className="flex items-center gap-2 text-muted-foreground text-sm">
            <Loader2 size={16} className="animate-spin" /> Vérification…
          </div>
        ) : readState === "failed" ? (
          <div className="space-y-2">
            <p role="alert" className="text-destructive">Impossible de vérifier vos demandes.</p>
            <Button type="button" variant="outline" onClick={() => void readExisting()}>Relire mes demandes</Button>
          </div>
        ) : existing ? (
          <div className="bg-muted/50 border border-destructive/30 rounded-xl p-4 space-y-2">
            <p className="text-sm font-semibold text-destructive">
              {existing.status === "pending" || existing.status === "processing" ?
                "Une demande est déjà active." : "Votre demande a été retrouvée."}
            </p>
            <p className="text-sm text-foreground">
              Statut : <strong>{STATUS_LABELS_FR[existing.status]}</strong>
              <br />
              Soumise le {new Date(existing.requested_at).toLocaleDateString("fr-CA")}
            </p>
            {(existing.status === "pending" || existing.status === "processing") && (
              <p className="text-xs text-muted-foreground">
                Pour annuler ou modifier votre demande, contactez le support à{" "}
                <span className="font-mono">support@qmaps.ca</span>. Aucune nouvelle demande ne peut être créée tant que celle-ci est active.
              </p>
            )}
          </div>
        ) : (
          <>
            <div className="space-y-2">
              <label htmlFor="deletion-reason" className="text-sm font-medium text-foreground">
                Raison (facultatif)
              </label>
              <Textarea
                id="deletion-reason"
                disabled={submitting || unconfirmed}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Aidez-nous à comprendre votre choix…"
                rows={3}
                maxLength={500}
              />
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium text-foreground">
                Tapez <span className="font-mono text-destructive">{DELETE_CONFIRMATION_TOKEN}</span> pour confirmer
              </label>
              <Input
                disabled={submitting || unconfirmed}
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
                placeholder={DELETE_CONFIRMATION_TOKEN}
                autoComplete="off"
                aria-label="Confirmation de suppression"
              />
            </div>

            {unconfirmed && (
              <div className="space-y-2">
                <p role="alert" className="text-destructive">Demande non confirmée. Vérifiez-la avant de renvoyer.</p>
                <Button type="button" variant="outline" disabled={checking} onClick={() => {
                  if (requestId.current) void readExisting(requestId.current);
                }}>
                  {checking ? "Vérification…" : "Vérifier ma demande"}
                </Button>
              </div>
            )}
            {notice && <p role="status" className="text-muted-foreground">{notice}</p>}
            <Button
              variant="destructive"
              className="w-full min-tap"
              disabled={!canSubmit}
              onClick={handleSubmit}
            >
              {submitting ? (
                <>
                  <Loader2 size={16} className="animate-spin mr-2" /> Envoi…
                </>
              ) : (
                "Soumettre la demande de fermeture"
              )}
            </Button>
          </>
        )}
      </div>
    </main>
  );
}

export default function DeleteAccount() {
  const { user, loading } = useAuth();
  if (loading) return <p role="status" className="p-4">Vérification de la connexion…</p>;
  if (!user) return <Navigate to="/auth?next=account-deletion" replace />;
  return <ActiveDeletionForm key={user.id} accountId={user.id} />;
}
