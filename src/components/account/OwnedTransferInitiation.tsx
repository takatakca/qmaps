import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { isModerationAccessRefusal } from "@/hooks/useModerationQueue";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

const route = "console/owner-transfers";
const creationConflict = "Le transfert ne peut pas être enregistré dans cet état.";
const fields = {
  placeId: "Identifiant de la fiche",
  currentOwnerId: "Identifiant du compte actuellement responsable",
  requestedOwnerId: "Identifiant du compte proposé",
} as const;
type Parties = Record<keyof typeof fields, string>;
type Review = Parties & { reason: string | null };
export type TransferInitiationAttempt = Review & { requestId: string };
const names = Object.keys(fields) as (keyof Parties)[];
const empty = { placeId: "", currentOwnerId: "", requestedOwnerId: "", reason: "" };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isId = (value: unknown): value is string => typeof value === "string" && value.length === 36 && uuid.test(value);

function confirmReceipt(value: unknown, attempt: TransferInitiationAttempt): value is { id: string } {
  return !!value && typeof value === "object" && "id" in value && isId(value.id) &&
    "requestId" in value && value.requestId === attempt.requestId &&
    "placeId" in value && value.placeId === attempt.placeId &&
    "currentOwnerId" in value && value.currentOwnerId === attempt.currentOwnerId &&
    "requestedOwnerId" in value && value.requestedOwnerId === attempt.requestedOwnerId &&
    "reason" in value && value.reason === attempt.reason && "createdAt" in value &&
    typeof value.createdAt === "string" && Number.isFinite(Date.parse(value.createdAt));
}

async function request(path: string, signal: AbortSignal, method: "GET" | "POST", fields?: unknown) {
  const bounded = new AbortController();
  const abort = () => bounded.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  const timeout = setTimeout(abort, 8_000);
  try {
    const value = await ownedApi<unknown>(path, method, fields, bounded.signal);
    if (bounded.signal.aborted) throw new Error("Le délai de réponse est dépassé.");
    return value;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
  }
}

export default function OwnedTransferInitiation({ userId, visible, disabled, attempt, setAttempt, onRefused, onCreated, onConflict }: {
  userId: string; visible: boolean; disabled: boolean;
  onConflict: () => void;
  attempt: TransferInitiationAttempt | null;
  setAttempt: (attempt: TransferInitiationAttempt | null) => void;
  onRefused: (failure: QmapsRequestError) => void; onCreated: (transferId: string | null) => void;
}) {
  const scope = "?" + new URLSearchParams({ account: userId });
  const [prepared, setPrepared] = useState(false);
  const [draft, setDraft] = useState(empty);
  const [review, setReview] = useState<Review | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  useEffect(() => { if (!visible) { setConfirmed(false); setReview(null); } }, [visible]);

  const parties: Parties = { placeId: draft.placeId.trim().toLowerCase(),
    currentOwnerId: draft.currentOwnerId.trim().toLowerCase(), requestedOwnerId: draft.requestedOwnerId.trim().toLowerCase() };
  const reason = draft.reason.trim() || null;
  const valid = names.every(name => isId(parties[name])) && parties.currentOwnerId !== parties.requestedOwnerId &&
    (reason === null || (Array.from(reason).length <= 500 && !/\p{Cc}/u.test(reason)));

  function run(task: (signal: AbortSignal) => Promise<void>) {
    if (running.current || disabled || !visible) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    void task(controller.signal).catch(() => {
      if (!controller.signal.aborted) setError("Impossible de vérifier la préparation du transfert.");
    }).finally(() => {
      running.current = null;
      if (!controller.signal.aborted) setBusy(false);
    });
  }

  function finish(value: unknown, expected: TransferInitiationAttempt, signal: AbortSignal) {
    if (signal.aborted || !confirmReceipt(value, expected)) return false;
    setAttempt(null);
    setReview(null);
    setConfirmed(false);
    setPrepared(false);
    setDraft(empty);
    onCreated(value.id);
    return true;
  }

  async function verify(expected: TransferInitiationAttempt, signal: AbortSignal) {
    try {
      finish(await request(`${route}/requests/${expected.requestId}${scope}`, signal, "GET"), expected, signal);
    } catch (failure) {
      if (!signal.aborted && isModerationAccessRefusal(failure)) onRefused(failure);
    }
  }

  function submit() {
    if (!review || !confirmed || attempt || busy) return;
    run(async signal => {
      const expected = { ...review, requestId: crypto.randomUUID() };
      setAttempt(expected);
      setConfirmed(false);
      setReview(null);
      setError(null);
      try {
        const value = await request(route + scope, signal, "POST", { ...expected, confirmed: true });
        if (signal.aborted || finish(value, expected, signal)) return;
      } catch (failure) {
        if (signal.aborted) return;
        if (isModerationAccessRefusal(failure)) { setAttempt(null); onRefused(failure); return; }
        // A generic 503 may hide a committed transfer. Only a known refusal or rollback permits a new review.
        if (failure instanceof QmapsRequestError && ([400, 404, 422].includes(failure.status) ||
            (failure.status === 503 &&
              (failure.code === "transfer_creation_not_attempted" || failure.code === "transfer_creation_rolled_back")) ||
            failure.isConflict("transfer_creation_conflict", creationConflict))) {
          setAttempt(null);
          // Another admin may have opened the transfer since the last queue read.
          if (failure.status === 409) onConflict();
          setError(failure.status === 404
            ? "La création de transferts n’est pas disponible sur ce serveur." : failure.message);
          return;
        }
      }
      // Never treat appearance in the general queue as proof of this POST.
      await verify(expected, signal);
    });
  }

  if (!visible) return null;
  return <div className="space-y-3 rounded border p-3" role="group" aria-label="Préparer une demande de transfert">
    {error && <p role="alert">{error}</p>}
    {attempt ? <div className="space-y-2">
      <p role={busy ? "status" : "alert"}>Le reçu de création reste à vérifier. La demande n’est pas renvoyée.</p>
      <Button type="button" variant="outline" disabled={busy || disabled}
        onClick={() => run(signal => verify(attempt, signal))}>Relire le reçu de création</Button>
    </div> : review ? <div className="space-y-2">
      <p>Cette demande sera placée en attente pour une décision distincte. Elle ne change pas l’attribution.</p>
      <dl className="break-all text-sm">
        {names.map(name => <div key={name}><dt>{fields[name]}</dt><dd>{review[name]}</dd></div>)}
      </dl>
      {review.reason && <p className="break-words">{review.reason}</p>}
      <label className="flex items-start gap-2">
        <input type="checkbox" checked={confirmed} disabled={disabled || busy} onChange={event => setConfirmed(event.target.checked)} />
        J’ai vérifié cette fiche et les deux comptes.
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={!confirmed || disabled || busy} onClick={submit}>Créer la demande en attente</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => { setReview(null); setConfirmed(false); }}>Modifier les identifiants</Button>
      </div>
    </div> : prepared ? <div className="space-y-2">
      <p className="text-sm">Utilisez seulement les identifiants exacts déjà vérifiés. Cette console ne recherche pas les comptes.</p>
      {names.map(name => <label key={name} className="block text-sm">{fields[name]}
        <Input name={name} value={draft[name]} maxLength={48} disabled={disabled || busy}
          onChange={event => setDraft(current => ({ ...current, [name]: event.target.value }))} />
      </label>)}
      <label className="block text-sm">Motif interne facultatif
        <Textarea name="reason" value={draft.reason} maxLength={1_000} disabled={disabled || busy}
          onChange={event => setDraft(current => ({ ...current, reason: event.target.value }))} />
      </label>
      {parties.currentOwnerId && parties.currentOwnerId === parties.requestedOwnerId && <p role="alert">Les comptes doivent être distincts.</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={!valid || disabled || busy} onClick={() => { setError(null); setReview({ ...parties, reason }); }}>
          Examiner la nouvelle demande
        </Button>
        <Button type="button" variant="ghost" onClick={() => { setPrepared(false); setDraft(empty); setError(null); }}>Abandonner la préparation</Button>
      </div>
    </div> : <Button type="button" variant="outline" disabled={disabled} onClick={() => { setPrepared(true); setError(null); onCreated(null); }}>
      Préparer un transfert
    </Button>}
  </div>;
}
