import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import OwnedTransferInitiation, { type TransferInitiationAttempt } from "@/components/account/OwnedTransferInitiation";
import { isModerationAccessRefusal, useModerationQueue } from "@/hooks/useModerationQueue";
import {
  TransferReceiptContext, useTransferReceipts, type TransferAttempt as Attempt, type TransferIdentity as Identity,
} from "@/hooks/useTransferReceipts";
import { ownedApiWithDeadline, QmapsRequestError } from "@/lib/ownedApi";
import { ownedListingUrl } from "@/lib/ownedRoutes";

const route = "console/owner-transfers";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const cursorFormat = /^[A-Za-z0-9_-]{1,160}$/;
const reviewVersionFormat = /^[0-9a-f]{64}$/;
const isId = (value: unknown): value is string => typeof value === "string" && value.length === 36 && uuid.test(value);
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const validTime = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const publicFailure = "Impossible de vérifier la file des transferts.";
const awaitingReceipt = "Le reçu du transfert reste à vérifier. Aucune décision n’est renvoyée.";
const staleDecision = "La demande ou le propriétaire a changé.";

type Transfer = Identity & {
  placeName: string; reason: string | null; createdAt: string; approvalAvailable: boolean; reviewVersion?: string;
};
type TransferPage = { items: Transfer[]; nextCursor: string | null };
type Decision = Attempt["decision"];
type Check = "confirmed" | "other" | "unconfirmed";

export function OwnedTransferReceiptScope({ children }: { children: ReactNode }) {
  const decision = useState<Attempt | null>(null);
  const creation = useState<TransferInitiationAttempt | null>(null);
  const decided = useState<ReadonlySet<string>>(() => new Set());
  const [revisions, setRevisions] = useState<ReadonlyMap<string | null, number>>(() => new Map());
  function invalidateAttribution(placeId: string) {
    setRevisions(previous => {
      // A claim with a hidden place ID (null) could refer to any transferred listing.
      const revision = (previous.get(null) ?? 0) + 1;
      return new Map(previous).set(null, revision).set(placeId.toLowerCase(), revision);
    });
  }
  return <TransferReceiptContext.Provider value={{ decision, creation, decided, revisions, invalidateAttribution }}>
    {children}
  </TransferReceiptContext.Provider>;
}

const sameParties = (a: Identity, b: Identity) => a.id === b.id && a.placeId === b.placeId &&
  a.currentOwnerId === b.currentOwnerId && a.requestedOwnerId === b.requestedOwnerId;

function queue(value: unknown): Transfer[] {
  if (!Array.isArray(value) || value.some(row => !isRecord(row) || !isId(row.id) || !isId(row.placeId) ||
      !isId(row.currentOwnerId) || !isId(row.requestedOwnerId) || row.currentOwnerId === row.requestedOwnerId ||
      typeof row.placeName !== "string" || !row.placeName.trim() || !validTime(row.createdAt) ||
      ("reviewVersion" in row && (typeof row.reviewVersion !== "string" || !reviewVersionFormat.test(row.reviewVersion))) ||
      typeof row.approvalAvailable !== "boolean" || (row.reason !== null && typeof row.reason !== "string")) ||
      new Set(value.map(row => row.id)).size !== value.length) throw new Error(publicFailure);
  return value as Transfer[];
}

function transferPage(value: unknown): TransferPage {
  if (!isRecord(value) || (value.nextCursor !== null &&
      (typeof value.nextCursor !== "string" || !cursorFormat.test(value.nextCursor)))) throw new Error(publicFailure);
  const items = queue(value.items);
  if (items.length > 100 || (!items.length && value.nextCursor !== null)) throw new Error(publicFailure);
  return { items, nextCursor: typeof value.nextCursor === "string" ? value.nextCursor : null };
}

function check(value: unknown, attempt: Attempt): Check {
  const { transfer, decision, note } = attempt;
  if (!isRecord(value) || value.id !== transfer.id || value.placeId !== transfer.placeId ||
      value.currentOwnerId !== transfer.currentOwnerId || value.requestedOwnerId !== transfer.requestedOwnerId ||
      !validTime(value.decidedAt) || typeof value.decidedByViewer !== "boolean" ||
      (value.note !== null && typeof value.note !== "string") ||
      (value.status !== "approved" && value.status !== "rejected") ||
      value.attributionConfirmed !== (value.status === "approved")) return "unconfirmed";
  return value.status === (decision === "approve" ? "approved" : "rejected") && value.decidedByViewer && value.note === note
    ? "confirmed" : "other";
}

export default function OwnedTransferQueue({ userId, onVerifySession, creationAvailable = false, pagingAvailable = false }: {
  userId: string; onVerifySession: (signal: AbortSignal) => Promise<boolean>; creationAvailable?: boolean; pagingAvailable?: boolean;
}) {
  return <ScopedTransferQueue key={userId} userId={userId} onVerifySession={onVerifySession}
    creationAvailable={creationAvailable} pagingAvailable={pagingAvailable} />;
}

function ScopedTransferQueue({ userId, onVerifySession, creationAvailable, pagingAvailable }: {
  userId: string; onVerifySession: (signal: AbortSignal) => Promise<boolean>; creationAvailable: boolean; pagingAvailable: boolean;
}) {
  const account = new URLSearchParams({ account: userId });
  const scope = "?" + account;
  const [history, setHistory] = useState<(string | null)[]>([null]);
  const cursor = pagingAvailable ? history[history.length - 1] : undefined;
  const params = new URLSearchParams(account);
  if (cursor) params.set("after", cursor);
  const listRoute = pagingAvailable ? route + "/page?" + params : route + scope;
  const [review, setReview] = useState<Transfer | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [confirmation, setConfirmation] = useState<Transfer | null>(null);
  const [note, setNote] = useState("");
  const localDecision = useState<Attempt | null>(null);
  const localCreation = useState<TransferInitiationAttempt | null>(null);
  const localDecided = useState<ReadonlySet<string>>(() => new Set());
  const receipts = useTransferReceipts();
  const [decided, setDecided] = receipts?.decided ?? localDecided;
  const [pending, setPending] = receipts?.decision ?? localDecision;
  const [creationAttempt, setCreationAttempt] = receipts?.creation ?? localCreation;
  const [createdId, setCreatedId] = useState<string | null>(null);
  const openListingSeparately = !!(pending || creationAttempt);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ placeId: string; message: string } | null>(null);
  const [error, setError] = useState("");
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const closeReview = useCallback(() => { setReview(null); setDecision(null); setConfirmation(null); setNote(""); }, []);
  useEffect(() => {
    closeReview();
    if (!pagingAvailable) setHistory([null]);
  }, [closeReview, pagingAvailable]);
  const access = useModerationQueue<TransferPage>({
    userId, name: "owner-transfers", cursor, readFailureMessage: publicFailure, onVerifySession,
    onRefused: () => { closeReview(); setStatus(null); setError(""); },
    read: async signal => {
      const value = await ownedApiWithDeadline<unknown>(listRoute, signal);
      return pagingAvailable ? transferPage(value) : { items: queue(value), nextCursor: null };
    },
  });
  const { query } = access;
  const locked = busy || access.refusal !== null || query.isFetching || query.isError;
  // A stale page must not reopen a decided transfer. A later request for
  // the same listing and parties has a different transfer ID.
  const rows = query.data?.items ?? [];
  const items = rows.filter(row => !decided.has(row.id.toLowerCase()));
  const stalePage = items.length !== rows.length;
  const selected = review && items.find(row => sameParties(row, review));
  // Consent applies to the details reviewed, even when the four IDs stay the same.
  const confirmed = !!confirmation && !!selected && sameParties(confirmation, selected) &&
    confirmation.reviewVersion === selected.reviewVersion &&
    confirmation.approvalAvailable === selected.approvalAvailable && confirmation.placeName === selected.placeName &&
    confirmation.reason === selected.reason && confirmation.createdAt === selected.createdAt;
  useEffect(() => {
    if (review && query.isSuccess && !selected) closeReview();
    else if (confirmation && !confirmed) setConfirmation(null);
  }, [review, query.isSuccess, selected, closeReview, confirmation, confirmed]);
  const previous = pagingAvailable && history.length > 1;
  const nextCursor = query.isSuccess ? query.data.nextCursor : null;
  const next = nextCursor !== null && !history.includes(nextCursor) ? nextCursor : null;
  const navigationLocked = busy || query.isFetching || !!pending;
  const decisionNote = note.trim();
  const noteValid = Array.from(decisionNote).length <= 500 && !/\p{Cc}/u.test(note);

  function changePage(direction: "previous" | "next") {
    if (navigationLocked || running.current || access.refusal) return;
    if (direction === "previous" && previous) setHistory(current => current === history ? current.slice(0, -1) : current);
    else if (direction === "next" && next !== null) setHistory(current => current === history ? [...current, next] : current);
    else return;
    closeReview();
    setStatus(null);
    setError("");
  }

  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (running.current || access.refusal) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    try { await task(controller.signal); }
    finally {
      running.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function finish(result: Check, attempt: Attempt, signal: AbortSignal) {
    if (signal.aborted || result === "unconfirmed") return;
    setDecided(previous => new Set(previous).add(attempt.transfer.id.toLowerCase()));
    setPending(null);
    closeReview();
    if (result === "confirmed") {
      setStatus({
        placeId: attempt.transfer.placeId,
        message: attempt.decision === "approve"
          ? "Transfert approuvé et attribution confirmée. Le titulaire peut avoir changé depuis."
          : "Refus du transfert confirmé.",
      });
    } else setError("Le reçu ne confirme pas cette décision pour votre session. Vérifiez l’attribution actuelle séparément.");
    await query.refetch();
  }

  async function verify(attempt: Attempt, signal: AbortSignal) {
    try {
      const receipt = await ownedApiWithDeadline<unknown>(`${route}/${attempt.transfer.id}${scope}`, signal);
      if (!signal.aborted) await finish(check(receipt, attempt), attempt, signal);
    } catch (failure) {
      if (!signal.aborted && isModerationAccessRefusal(failure)) access.refuse(failure);
    }
  }

  function decide() {
    if (locked || pending || !review || !selected || !decision || !confirmed || !noteValid ||
        (decision === "approve" && !selected.approvalAvailable)) return;
    const { id, placeId, currentOwnerId, requestedOwnerId, reviewVersion } = selected;
    const attempt: Attempt = { transfer: { id, placeId, currentOwnerId, requestedOwnerId }, decision, note: decisionNote || null };
    void run(async signal => {
      setStatus(null);
      setError("");
      closeReview();
      // Even a lost response can mean that ownership changed.
      receipts?.invalidateAttribution(placeId);
      setPending(attempt);
      try {
        const receipt = await ownedApiWithDeadline<unknown>(
          `${route}/${attempt.transfer.id}/${attempt.decision}${scope}`, signal, "POST", {
            confirmed: true, note: attempt.note,
            expected: { placeId, currentOwnerId, requestedOwnerId, reviewVersion },
          },
        );
        if (signal.aborted) return;
        const result = check(receipt, attempt);
        if (result !== "unconfirmed") { await finish(result, attempt, signal); return; }
      } catch (failure) {
        if (signal.aborted) return;
        if (isModerationAccessRefusal(failure)) { setPending(null); access.refuse(failure); return; }
        // The decision API emits this exact conflict when its transaction
        // rejects the current draft. An ambiguous response still needs a receipt.
        if (failure instanceof QmapsRequestError && ([400, 404, 422].includes(failure.status) ||
            (failure.status === 409 && failure.message === staleDecision) ||
            (failure.status === 503 &&
              (failure.code === "transfer_decision_not_attempted" || failure.code === "transfer_decision_rolled_back")))) {
          setPending(null);
          setError(failure.message);
          await query.refetch();
          return;
        }
        // A competing decision, timeout or malformed response cannot be used
        // to infer who decided the exact transfer. Only its receipt can.
      }
      await verify(attempt, signal);
    });
  }

  return <section className="space-y-3" aria-labelledby="qmaps-owner-transfers-title">
    <h3 id="qmaps-owner-transfers-title" className="text-xl font-semibold">Transferts de gestion des fiches</h3>
    {(creationAvailable || creationAttempt) && <OwnedTransferInitiation userId={userId} visible={!access.refusal && query.isSuccess}
      disabled={locked || !!pending} attempt={creationAttempt} setAttempt={setCreationAttempt}
      onRefused={access.refuse} onCreated={id => {
        setCreatedId(id?.toLowerCase() ?? null);
        if (id) void query.refetch();
      }} />}
    {access.refusal ? <div className="space-y-2">
      <p role="alert">{access.recoveryError || access.refusal.message}</p>
      <Button type="button" variant="outline" disabled={busy || access.verifying}
        aria-label="Vérifier ma connexion pour les transferts de gestion" onClick={() => void access.verifyAccess()}>
        Vérifier ma connexion
      </Button>
    </div> : <>
      {query.isSuccess && !creationAttempt && createdId && !decided.has(createdId) && <p role="status">
        La demande de transfert a été créée. L’attribution n’a pas été modifiée par cette demande.
      </p>}
      {status && <p role="status">
        {status.message}
        {query.isSuccess && items.some(row => row.placeId === status.placeId) &&
          " Une autre demande pour cette fiche reste à examiner."}
      </p>}
      {error && <p role="alert">{error}</p>}
      {pending && <div className="space-y-2">
        <p role={busy ? "status" : "alert"}>{awaitingReceipt}</p>
        <Button type="button" variant="outline" disabled={busy || query.isFetching}
          onClick={() => void run(signal => verify(pending, signal))}>Relire le reçu du transfert</Button>
      </div>}
      {stalePage && query.isSuccess && !query.isFetching && <div className="space-y-2">
        <p role="alert">Un transfert déjà traité figure encore dans la file.</p>
        <Button type="button" variant="outline" disabled={busy} onClick={() => void query.refetch()}>
          Actualiser les transferts
        </Button>
      </div>}
      {query.isPending ? <p role="status">Chargement des transferts…</p> : query.isError ? <div className="space-y-2">
        <p role="alert">{publicFailure}</p>
        <Button type="button" variant="outline" disabled={busy || query.isFetching} onClick={() => void query.refetch()}>
          Réessayer de charger les transferts
        </Button>
      </div> : !items.length ? (
        !stalePage && !creationAttempt && !query.isFetching && <p>{previous ? "Aucun transfert en attente sur cette page." : "Aucun transfert en attente."}</p>
      ) : <ul className="space-y-2">
        {items.map(row => <li key={row.id} className="space-y-2 rounded border p-3">
          <Link className="font-semibold underline" to={ownedListingUrl(row.placeId)}
            target={openListingSeparately ? "_blank" : undefined} rel={openListingSeparately ? "noopener" : undefined}
            aria-label={openListingSeparately ? `${row.placeName} (nouvel onglet)` : undefined}>{row.placeName}</Link>
          <p>Demande reçue le <time dateTime={row.createdAt}>{new Date(row.createdAt).toLocaleDateString("fr-CA", { timeZone: "America/Toronto" })}</time></p>
          {!selected || selected.id !== row.id ? <Button type="button" variant="outline" disabled={locked || !!pending}
            onClick={() => { closeReview(); setStatus(null); setError(""); setReview(row); }}>Examiner le transfert</Button> : <>
            <dl className="break-all text-sm">
              <dt>Compte actuellement responsable</dt><dd>{selected.currentOwnerId}</dd>
              <dt>Compte proposé</dt><dd>{selected.requestedOwnerId}</dd>
            </dl>
            {selected.reason && <p className="whitespace-pre-wrap break-words">{selected.reason}</p>}
            {!selected.approvalAvailable && <p>Le transfert ne peut pas être approuvé dans l’état actuel.</p>}
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" aria-pressed={decision === "approve"} disabled={locked || !selected.approvalAvailable}
                onClick={() => { setDecision("approve"); setConfirmation(null); }}>Approuver le transfert</Button>
              <Button type="button" variant="outline" aria-pressed={decision === "reject"} disabled={locked}
                onClick={() => { setDecision("reject"); setConfirmation(null); }}>Refuser le transfert</Button>
            </div>
            {decision && <div className="space-y-2">
              <label className="block text-sm">Note interne facultative
                <Textarea value={note} disabled={locked} onChange={event => setNote(event.target.value)} />
              </label>
              {!noteValid && <p role="alert">La note doit être sur une seule ligne et compter au plus 500 caractères.</p>}
              <label className="flex items-start gap-2">
                <input type="checkbox" checked={confirmed} disabled={locked || (decision === "approve" && !selected.approvalAvailable)}
                  onChange={event => setConfirmation(event.target.checked ? selected : null)} />
                {decision === "approve" ? "J’ai vérifié que le compte proposé peut reprendre la gestion de cette fiche." : "Je confirme que cette demande doit être refusée."}
              </label>
              <Button type="button" disabled={locked || !!pending || !confirmed || !noteValid || (decision === "approve" && !selected.approvalAvailable)}
                onClick={decide}>{decision === "approve" ? "Confirmer le transfert" : "Confirmer le refus du transfert"}</Button>
            </div>}
            <Button type="button" variant="ghost" disabled={busy} onClick={closeReview}>Annuler l’examen</Button>
          </>}
        </li>)}
      </ul>}
      {(previous || next !== null) && <nav className="flex flex-wrap gap-2" aria-label="Pages des transferts de gestion">
        <Button type="button" variant="outline" disabled={navigationLocked || !previous} onClick={() => changePage("previous")}>
          Page précédente
        </Button>
        <Button type="button" variant="outline" disabled={navigationLocked || next === null} onClick={() => changePage("next")}>
          Page suivante
        </Button>
      </nav>}
    </>}
  </section>;
}
