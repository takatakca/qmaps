import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { ownedApi, QmapsRequestError, withOwnedRequestDeadline } from "@/lib/ownedApi";

export type ClaimWithdrawalAttempt = { claimId: string; sessionRequired: boolean; writeRefused: boolean };
const unconfirmed = "Le retrait n’a pas été confirmé. Vérifiez le reçu avant de conclure.";
const deniedSession = (error: unknown) => error instanceof QmapsRequestError &&
  (error.status === 401 || (error.status === 409 && error.message === "Session modifiée"));
const states = ["pending", "withdrawn", "approved", "rejected", "superseded"] as const;
type ReceiptStatus = (typeof states)[number];
const withdrawalDeadlineMs = 9_000;

function readReceipt(value: unknown, account: string, placeId: string, claimId: string): ReceiptStatus | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.account !== account || row.placeId !== placeId || row.claimId !== claimId) return null;
  return states.find(status => status === row.status) ?? null;
}

export default function OwnedClaimWithdrawal({ viewer, place, claimId, attempt, disabled, remember, onResolved }: {
  viewer: string;
  place: string;
  claimId?: string;
  attempt?: ClaimWithdrawalAttempt;
  disabled: boolean;
  remember: (attempt: ClaimWithdrawalAttempt | null) => void;
  onResolved: (claimId: string, withdrawn: boolean) => void;
}) {
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { const old = active.current; active.current = null; old?.abort(); }, []);
  const path = (id: string) => `places/${encodeURIComponent(place)}/claim/withdrawals/${encodeURIComponent(id)}?` +
    new URLSearchParams({ account: viewer });
  function rememberSession(pending: ClaimWithdrawalAttempt) {
    remember({ ...pending, sessionRequired: true });
    setNotice("");
  }

  function resolved(id: string, withdrawn: boolean) {
    remember(null);
    setNotice("");
    onResolved(id, withdrawn);
  }
  async function reread(pending: ClaimWithdrawalAttempt, signal: AbortSignal) {
    const id = pending.claimId;
    try {
      const value = await withOwnedRequestDeadline(
        signal, scoped => ownedApi<unknown>(path(id), "GET", undefined, scoped), withdrawalDeadlineMs,
      );
      if (signal.aborted) return;
      const state = readReceipt(value, viewer, place, id);
      // A matching pending receipt reopens confirmation only after a
      // confirmed refusal or rollback, never after an ambiguous POST.
      if (!state || (state === "pending" && !pending.writeRefused)) setNotice(unconfirmed);
      else resolved(id, state === "withdrawn");
    } catch (error) {
      if (signal.aborted) return;
      if (deniedSession(error)) rememberSession(pending);
      else setNotice(unconfirmed);
    }
  }
  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    setNotice("");
    try { await task(request.signal); }
    finally {
      if (active.current === request) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  function confirm() {
    if (disabled || attempt || !claimId || confirmation !== claimId || active.current) return;
    setConfirmation(null);
    const submitted = { claimId, sessionRequired: false, writeRefused: false };
    remember(submitted);
    void run(async signal => {
      try {
        const receipt = await withOwnedRequestDeadline(
          signal, scoped => ownedApi<unknown>(path(claimId), "POST", { confirmed: true }, scoped), withdrawalDeadlineMs,
        );
        if (signal.aborted) return;
        if (readReceipt(receipt, viewer, place, claimId) === "withdrawn") return resolved(claimId, true);
      } catch (error) {
        if (signal.aborted) return;
        if (deniedSession(error)) return rememberSession({ ...submitted, writeRefused: true });
        if (error instanceof QmapsRequestError && error.status === 503 &&
          (error.code === "claim_withdrawal_not_attempted" || error.code === "claim_withdrawal_rolled_back")) {
          // Recheck this exact receipt on demand. A decision may arrive during the outage.
          remember({ ...submitted, writeRefused: true });
          setNotice(error.message);
          return;
        }
        if (error instanceof QmapsRequestError && error.isConflict("claim_withdrawal_conflict", "La demande n’est plus en attente")) {
          return resolved(claimId, false);
        }
      }
      // Transport failure, a missing route or an unexpected receipt does not
      // allow another POST. Only this account's exact receipt can resolve it.
      await reread(submitted, signal);
    });
  }
  function check() {
    if (!attempt) return;
    void run(async signal => {
      if (attempt.sessionRequired) {
        try {
          const account = await withOwnedRequestDeadline(signal, currentDirectoryAccount, withdrawalDeadlineMs);
          if (signal.aborted) return;
          if (account !== viewer) { setNotice("Reconnectez-vous au compte qui a envoyé cette demande."); return; }
          remember({ ...attempt, sessionRequired: false });
        } catch {
          if (!signal.aborted) setNotice("Impossible de vérifier la connexion.");
          return;
        }
      }
      await reread(attempt, signal);
    });
  }

  if (attempt) return <section className="space-y-2" aria-label="Retrait de la demande de gestion" aria-busy={busy}>
    {attempt.sessionRequired ? <p role="alert">Vérifiez votre connexion pour relire le reçu de retrait.</p>
      : <p role="status">{busy ? "Vérification du retrait…" : notice || unconfirmed}</p>}
    {attempt.sessionRequired && notice && <p role="status">{notice}</p>}
    <Button type="button" variant="outline" disabled={busy} onClick={check}>
      {attempt.sessionRequired ? "Vérifier ma connexion" : "Vérifier le retrait"}
    </Button>
  </section>;
  if (!claimId) return null;
  if (confirmation !== claimId) return <Button type="button" variant="outline" disabled={disabled}
    onClick={() => setConfirmation(claimId)}>Retirer ma demande</Button>;
  return <section className="space-y-2" aria-label="Confirmer le retrait de la demande">
    <p>Retirer cette demande met fin à sa vérification. Cette action ne donne pas accès à la fiche.</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="destructive" disabled={disabled} onClick={confirm}>Confirmer le retrait</Button>
      <Button type="button" variant="outline" onClick={() => setConfirmation(null)}>Garder ma demande</Button>
    </div>
  </section>;
}
