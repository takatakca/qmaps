import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import type { QueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import OwnedClaimDecisionHistory from "@/components/account/OwnedClaimDecisionHistory";
import OwnedClaimWithdrawal, { type ClaimWithdrawalAttempt, type WithdrawalResolution } from "@/components/account/OwnedClaimWithdrawal";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { isModerationAccessRefusal, useModerationQueue } from "@/hooks/useModerationQueue";
import { ownedApi, ownedApiWithDeadline, QmapsRequestError, type QmapsPlace } from "@/lib/ownedApi";
import ClaimListingReturn from "@/components/account/ClaimListingReturn";
import { ownedListingClaimUrl, ownedListingManageUrl, ownedListingUrl } from "@/lib/ownedRoutes";

type Status = { status: "none" | "pending" | "approved" | "rejected" };
const claimUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const validWithdrawalClaim = (value: unknown): value is string =>
  typeof value === "string" && value.length === 36 && claimUuid.test(value);
const withdrawnClaimMessage = "Votre demande de gestion a été retirée.";
const confirmedDeliveryMessage = "Le reçu QMAPS confirme que votre envoi a été enregistré.";
const unconfirmedSubmissionMessage = "Ce nouvel envoi n’a pas pu être confirmé.";
const rejectionReasons = {
  relationship_evidence_missing: ["Preuve du lien manquante", "Indiquez comment QMAPS peut vérifier votre lien avec le commerce."],
  contact_unverified: ["Coordonnées non confirmées", "Vérifiez vos coordonnées de contact avant de soumettre une nouvelle demande."],
  business_mismatch: ["Fiche incorrecte", "Vérifiez que votre demande concerne la bonne fiche du commerce."],
} as const;
type RejectionCode = keyof typeof rejectionReasons;
function rejectionCode(value: unknown): RejectionCode | undefined {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(rejectionReasons, value)
    ? value as RejectionCode : undefined;
}
function rejectedMessage(reason: unknown, code: unknown) {
  if (reason === "withdrawn") return withdrawnClaimMessage;
  if (reason === "superseded") return "La fiche a été attribuée à une autre personne.";
  const recognized = rejectionCode(code);
  return "Votre demande n’a pas été approuvée." + (recognized ? ` ${rejectionReasons[recognized][1]}` : "");
}
type ClaimContact = { contactName: string; email: string; message: string };
type SubmissionAttempt = { requestId: string; contact: ClaimContact };
type ClaimState = Status & {
  reason?: "superseded" | "withdrawn";
  claimId?: string;
  rejectionCode?: RejectionCode;
  eligibility?: "eligible" | "ineligible" | "unknown";
  management?: "available" | "unavailable" | "unlisted" | "unknown";
};
type Claim = {
  id: string;
  placeId: string;
  placeName: string;
  contactName: string;
  email: string;
  message: string;
  createdAt: string;
  approvalAvailable?: unknown;
  reviewVersion?: string;
};
type Decision = "approve" | "reject";
type DecisionAttempt = Pick<Claim, "id" | "placeName"> & {
  decision: Decision; rejectionCode?: RejectionCode; statusReported?: boolean; sessionRequired?: boolean;
};
type DecisionReceipt = {
  id: string;
  status: "pending" | "approved" | "rejected" | "superseded";
  decidedByViewer: boolean;
  attributionConfirmed: boolean;
  rejectionCode?: unknown;
};

function useClaimDecisions() {
  const [unresolved, setUnresolved] = useState<DecisionAttempt[]>([]);
  const [decided, setDecided] = useState<ReadonlySet<string>>(() => new Set());
  return { unresolved, setUnresolved, decided, setDecided };
}

const ClaimDecisionContext = createContext<ReturnType<typeof useClaimDecisions> | null>(null);

export function OwnedClaimDecisionScope({ children }: { children: ReactNode }) {
  const decisions = useClaimDecisions();
  return <ClaimDecisionContext.Provider value={decisions}>{children}</ClaimDecisionContext.Provider>;
}

const emptyClaimContact: ClaimContact = { contactName: "", email: "", message: "" };
const countCharacters = (text: string) => Array.from(text).length;
const sameClaimContact = (a: ClaimContact, b: ClaimContact) =>
  a.contactName === b.contactName.trim() && a.email === b.email.trim() && a.message === b.message.trim();

type ClaimDraft = {
  draft: ClaimContact;
  submission: SubmissionAttempt | null;
  outcome: "refused" | "unconfirmed" | "rejected" | "withdrawn" | null;
  attemptCode?: RejectionCode;
  error: string;
  busy: boolean;
  sessionRequired: boolean;
  deliveryConfirmed: boolean;
};
const emptyClaimDraft: ClaimDraft = {
  draft: emptyClaimContact, submission: null, outcome: null, error: "", busy: false, sessionRequired: false, deliveryConfirmed: false,
};
function rejectedAttempt(reason: unknown, receivedCode?: unknown): Pick<ClaimDraft, "submission" | "outcome" | "error" | "attemptCode"> {
  const withdrawn = reason === "withdrawn";
  return { submission: null, outcome: withdrawn ? "withdrawn" : "rejected", error: "",
    attemptCode: withdrawn || reason === "superseded" ? undefined : rejectionCode(receivedCode) };
}

// A receipt can outlive the form or belong to an older attempt. Use its own
// reason, but decide whether to offer advice from the current eligibility.
function attemptMessage({ outcome, attemptCode }: ClaimDraft, canReapply = false) {
  if (outcome === "withdrawn") return "Cette tentative a été retirée. Votre saisie est conservée.";
  if (outcome !== "rejected") return "";
  const message = "Cette tentative n’a pas été approuvée. Votre saisie est conservée.";
  if (!attemptCode) return message;
  const [label, advice] = rejectionReasons[attemptCode];
  return `${message} ${canReapply ? advice : label + "."}`;
}
const claimNotFound = "Fiche ou demande introuvable";
const claimSubmissionConflict = "La demande n’est plus disponible";
type ClosedClaims = Record<string, "withdrawn" | "decided">;
type ClaimDrafts = {
  closedClaims: ClosedClaims;
  setClosedClaims: React.Dispatch<React.SetStateAction<ClosedClaims>>;
  records: Record<string, ClaimDraft>;
  withdrawals: Record<string, ClaimWithdrawalAttempt>;
  sending: Set<string>;
  update: (key: string, patch: (previous: ClaimDraft) => ClaimDraft) => void;
  forget: (key: string) => void;
  rememberWithdrawal: (key: string, value: ClaimWithdrawalAttempt | null) => void;
};
const ClaimDraftContext = createContext<ClaimDrafts | null>(null);

export function OwnedClaimDraftScope({ children }: { children: ReactNode }) {
  // The verified account keys this workspace above its history/detail routes.
  // Never store the claimant’s contact fields outside its live React mount.
  const [records, setRecords] = useState<Record<string, ClaimDraft>>({});
  // Keep attempts and terminal outcomes in this account's mounted
  // workspace so moving between detail/history never reopens a closed POST.
  const [withdrawals, setWithdrawals] = useState<Record<string, ClaimWithdrawalAttempt>>({});
  const [closedClaims, setClosedClaims] = useState<ClosedClaims>({});
  const sending = useRef(new Set<string>());
  useLayoutEffect(() => {
    const inFlight = sending.current;
    return () => inFlight.clear();
  }, []);
  const update = useCallback<ClaimDrafts["update"]>((key, patch) => {
    setRecords(previous => ({ ...previous, [key]: patch(previous[key] ?? emptyClaimDraft) }));
  }, []);
  const forget = useCallback((key: string) => setRecords(previous => {
    if (!(key in previous)) return previous;
    const next = { ...previous };
    delete next[key];
    return next;
  }), []);
  const rememberWithdrawal = useCallback<ClaimDrafts["rememberWithdrawal"]>((key, value) => {
    setWithdrawals(previous => {
      const next = { ...previous };
      if (value) next[key] = value;
      else delete next[key];
      return next;
    });
  }, []);
  return <ClaimDraftContext.Provider value={{
    records, withdrawals, closedClaims, setClosedClaims, sending: sending.current, update, forget, rememberWithdrawal,
  }}>
    {children}
  </ClaimDraftContext.Provider>;
}

function useClaimDrafts() {
  const value = useContext(ClaimDraftContext);
  if (!value) throw new Error("Claim draft scope required");
  return value;
}

const forAccount = (path: string, userId: string) => path + "?" + new URLSearchParams({ account: userId });

// A legacy decision predates any subsequent transfer. Verify current rights
// against the exact listing in this account's management catalogue.
async function catalogueManagement(userId: string, placeId: string, signal: AbortSignal): Promise<NonNullable<ClaimState["management"]>> {
  try {
    const owned = await ownedApiWithDeadline<unknown>(forAccount("me/places", userId), signal);
    if (signal.aborted || !Array.isArray(owned)) return "unknown";
    const seen = new Set<string>();
    let access: NonNullable<ClaimState["management"]> = "unavailable";
    for (const row of owned) {
      if (typeof row?.id !== "string" || !row.id.trim() || seen.has(row.id)) return "unknown";
      seen.add(row.id);
      // The owner can keep a queue for a listing outside the directory.
      // Older catalogues only report ownership and omit the visibility flag.
      const visible = row.claim_history_visible;
      if (visible !== undefined && typeof visible !== "boolean") return "unknown";
      if (row.id === placeId) access = visible === false ? "unlisted" : "available";
    }
    return access;
  } catch (error) {
    if (signal.aborted || needsSessionVerification(error)) throw error;
  }
  return "unknown";
}

const missingRoute = (error: unknown) => error instanceof QmapsRequestError && error.status === 404;
const ambiguousResponse = (error: unknown) => !(error instanceof QmapsRequestError) || error.status === 408 || error.status >= 500;
const needsSessionVerification = (error: unknown) => error instanceof QmapsRequestError &&
  (error.status === 401 || (error.status === 409 && error.message === "Session modifiée"));

// A completed POST can outlive its detail screen. A GET started before the
// receipt (including the initial history page) cannot confirm the new state.
async function refreshMountedClaimViews(cache: QueryClient, userId: string, placeId: string) {
  const keys = [
    ["qmaps-own-claim-history", userId],
    ["qmaps-own-claim", userId, placeId],
    ["qmaps-own-unavailable-claim-history", userId, placeId],
    ["qmaps-own-claim-entry", userId, placeId],
  ];
  await Promise.all(keys.map(async queryKey => {
    const filter = { queryKey, exact: true, type: "active" as const };
    const current = cache.getQueryCache().find(filter);
    if (!current) return;
    const error = current.state.error;
    if (needsSessionVerification(error) || (error instanceof QmapsRequestError && error.status === 403)) return;
    await cache.cancelQueries(filter);
    if (cache.getQueryCache().find(filter) === current) await cache.refetchQueries(filter);
  }));
}

async function readClaimSubmission(placePath: string, account: string, requestId: string, controller: AbortController) {
  const params = new URLSearchParams({ account, requestId });
  const { signal } = controller;
  const aborted = new Promise<null>(resolve => signal.addEventListener("abort", () => resolve(null), { once: true }));
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const receipt = await Promise.race([
      ownedApi<Partial<Status & { requestId: string; reason: unknown; rejectionCode: unknown }> | null>(
        placePath + "/claim/receipt?" + params, "GET", undefined, signal,
      ), aborted,
    ]);
    if (signal.aborted || receipt?.requestId !== requestId) return null;
    if (receipt.status === "pending" || receipt.status === "approved")
      return { submission: null, outcome: null, draft: emptyClaimContact, error: "", deliveryConfirmed: true };
    return receipt.status === "rejected" ? rejectedAttempt(receipt.reason, receipt.rejectionCode) : null;
  } finally {
    clearTimeout(timeout);
  }
}

const decisionStatus = (decision: Decision) => decision === "approve" ? "approved" : "rejected";
// Legacy API snapshots lack this field. Any explicit non-boolean-true value
// keeps approval unavailable without hiding the administrator's review options.
const allowsApproval = (claim: Claim) => claim.approvalAvailable === undefined || claim.approvalAvailable === true;

function verifiedDecisionReceipt(receipt: unknown, id: string): receipt is DecisionReceipt {
  if (!receipt || typeof receipt !== "object" || !("id" in receipt) || receipt.id !== id ||
      !("status" in receipt) || typeof receipt.status !== "string" ||
      !["pending", "approved", "rejected", "superseded"].includes(receipt.status) ||
      !("decidedByViewer" in receipt) || typeof receipt.decidedByViewer !== "boolean" ||
      !("attributionConfirmed" in receipt) || typeof receipt.attributionConfirmed !== "boolean") return false;
  return (!receipt.attributionConfirmed || receipt.status === "approved") &&
    (!receipt.decidedByViewer || receipt.status === "approved" || receipt.status === "rejected");
}

export function OwnedClaimStatusLink({ userId, placeId, onVerifySession }: {
  userId: string; placeId: string; onVerifySession: () => void;
}) {
  const query = useQuery({
    queryKey: ["qmaps-own-claim-entry", userId, placeId],
    queryFn: async ({ signal }) => {
      try {
        const route = forAccount(`places/${encodeURIComponent(placeId)}/claim`, userId);
        const result = await ownedApiWithDeadline<Partial<Status> | null>(route, signal);
        return result?.status === "pending" || result?.status === "approved" || result?.status === "rejected";
      } catch (error) {
        if (missingRoute(error)) return false;
        throw error;
      }
    },
    networkMode: "always",
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: query => !needsSessionVerification(query.state.error),
    refetchOnReconnect: query => !needsSessionVerification(query.state.error),
  });
  if (needsSessionVerification(query.error)) return <div className="space-y-2">
    <p role="alert">Vérifiez votre connexion pour consulter le suivi de vos demandes.</p>
    <Button type="button" variant="outline" disabled={query.isFetching} onClick={onVerifySession}>Vérifier ma connexion</Button>
  </div>;
  if (query.isError && ambiguousResponse(query.error)) return <Button type="button" variant="outline"
    disabled={query.isFetching} onClick={() => void query.refetch()}>Réessayer le suivi de ma demande</Button>;
  if (!query.isSuccess || query.fetchStatus !== "idle" || !query.data) return null;
  return <Button asChild variant="outline"><Link to={ownedListingClaimUrl(placeId)}>Suivre ma demande de gestion</Link></Button>;
}

type UnavailableClaimProps = {
  userId: string; placeId: string; unavailable: ReactNode; onVerifySession: () => void;
  refreshListing?: () => Promise<boolean>;
  checkingListing?: boolean;
};

function UnavailableClaimReceipt({ userId, placeId, draft, onVerifySession }: Pick<UnavailableClaimProps,
  "userId" | "placeId" | "onVerifySession"> & { draft: ClaimDraft }) {
  const { sending, update } = useClaimDrafts();
  const key = userId + ":" + placeId;
  const active = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => active.current?.abort(), [key]);

  async function verifyReceipt() {
    const requestId = draft.submission?.requestId;
    if (!requestId || sending.has(key)) return;
    const controller = new AbortController();
    active.current = controller;
    sending.add(key);
    update(key, previous => ({ ...previous, busy: true }));
    let changes: Partial<ClaimDraft> | null = null;
    try {
      changes = await readClaimSubmission(`places/${encodeURIComponent(placeId)}`, userId, requestId, controller);
    } catch (error) {
      if (needsSessionVerification(error)) changes = { sessionRequired: true, error: "" };
    } finally {
      if (active.current === controller) active.current = null;
      sending.delete(key);
      update(key, previous => previous.submission?.requestId === requestId
        ? { ...previous, ...(controller.signal.aborted ? null : changes), busy: false } : previous);
    }
  }

  if (draft.sessionRequired) return <div className="space-y-2">
    <p role="alert">Votre session doit être vérifiée. Votre brouillon est conservé.</p>
    <Button type="button" variant="outline" onClick={() => {
      update(key, previous => ({ ...previous, sessionRequired: false }));
      onVerifySession();
    }}>Vérifier ma connexion</Button>
  </div>;
  if (draft.outcome === "refused") return <p role="status">Ce nouvel envoi n’a pas été enregistré. Votre saisie est conservée.</p>;
  if (draft.deliveryConfirmed) return <p role="status">{confirmedDeliveryMessage}</p>;
  if (draft.outcome === "rejected" || draft.outcome === "withdrawn") return <p role="status">{attemptMessage(draft)}</p>;
  if (!draft.submission || draft.outcome !== "unconfirmed") return null;
  return <div className="space-y-2">
    <p role="status">{unconfirmedSubmissionMessage} Votre saisie est conservée.</p>
    <Button type="button" variant="outline" disabled={draft.busy} onClick={() => void verifyReceipt()}>
      Vérifier le reçu de mon envoi
    </Button>
  </div>;
}

export function OwnedUnavailableClaimHistory(props: UnavailableClaimProps) {
  const { records } = useClaimDrafts();
  const draft = records[props.userId + ":" + props.placeId];
  return draft?.sessionRequired
    ? <UnavailableClaimReceipt {...props} draft={draft} />
    : <UnavailableClaimStatus {...props} />;
}

// An exact receipt proves only the outcome of the selected request. A later
// read can describe a different request, or still report the old one as pending.
function useWithdrawalReceipt(scope: string, hidden: boolean, pendingId?: string) {
  const { closedClaims, setClosedClaims } = useClaimDrafts();
  // Keep terminal IDs across routes. Only carry a success notice to a new
  // screen if its read contradicts that exact withdrawal.
  const [confirmedScope, setConfirmedScope] = useState<string | null>(null);
  useEffect(() => {
    if (hidden || confirmedScope !== scope) setConfirmedScope(null);
  }, [hidden, confirmedScope, scope]);
  const closed = !hidden && pendingId ? closedClaims[scope + ":" + pendingId] : undefined;
  const stale = !!closed;
  const confirmed = stale ? closed === "withdrawn" : !hidden && confirmedScope === scope;
  const notice = confirmed && <p role="status">
    Le reçu confirme le retrait de votre demande.
    {pendingId && !stale && " La demande en attente est une autre demande."}
  </p>;
  function resolve(id: string, outcome: WithdrawalResolution) {
    setConfirmedScope(outcome === "withdrawn" ? scope : null);
    // A pending receipt after a refused write still allows this request.
    if (outcome === "pending") return;
    setClosedClaims(previous => ({
      ...previous, [scope + ":" + id]: outcome === "withdrawn" ? "withdrawn" : "decided",
    }));
  }
  return { notice, stale, resolve };
}

function UnavailableClaimStatus({
  userId, placeId, unavailable, onVerifySession, refreshListing, checkingListing,
}: UnavailableClaimProps) {
  const cache = useQueryClient();
  const { records, withdrawals, rememberWithdrawal } = useClaimDrafts();
  const key = userId + ":" + placeId;
  const withdrawal = withdrawals[key];
  const queryKey = ["qmaps-own-unavailable-claim-history", userId, placeId] as const;
  const history = useQuery<{ message: string; claimId?: string; withdrawn?: boolean } | null>({
    queryKey,
    queryFn: async ({ signal }) => {
      if (signal.aborted) return null;
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal.addEventListener("abort", abort, { once: true });
      const aborted = new Promise<null>(resolve => {
        controller.signal.addEventListener("abort", () => resolve(null), { once: true });
      });
      let expired = false;
      const timeout = setTimeout(() => { expired = true; abort(); }, 8_000);
      try {
        const route = forAccount(`places/${encodeURIComponent(placeId)}/claim`, userId);
        const result = await Promise.race([ownedApi<Partial<ClaimState> | null>(route, "GET", undefined, controller.signal), aborted]);
        if (expired) throw new QmapsRequestError(408, "Délai de vérification dépassé");
        if (result?.status === "pending") return { message: "Votre demande est en cours de vérification.",
          ...(validWithdrawalClaim(result.claimId) ? { claimId: result.claimId } : {}) };
        if (result?.status === "approved") return { message: "Votre demande a été approuvée." };
        if (result?.status === "rejected") return {
          message: rejectedMessage(result.reason, result.rejectionCode), withdrawn: result.reason === "withdrawn",
        };
        return null;
      } finally {
        clearTimeout(timeout);
        signal.removeEventListener("abort", abort);
      }
    },
    networkMode: "always",
    retry: false,
    gcTime: 0,
    enabled: !withdrawal?.sessionRequired,
    refetchOnWindowFocus: !withdrawal,
    refetchOnReconnect: !withdrawal,
  });
  const claimId = history.isSuccess && !history.isFetching ? history.data?.claimId : undefined;
  const receipt = useWithdrawalReceipt(key, !!withdrawal || isModerationAccessRefusal(history.error), claimId);
  if (receipt.stale) return <div className="space-y-3">
    {unavailable}
    {receipt.notice}
    <p role="alert">Impossible de confirmer le statut actuel.</p>
    <Button type="button" variant="outline" onClick={() => void history.refetch()}>Réessayer le suivi</Button>
  </div>;
  // If the listing is public again the detail view reads the current claim.
  // Only refresh private history here when that view stays mounted.
  const draft = records[key];
  const checked = history.isSuccess || missingRoute(history.error);
  const refusedDraft = checked && draft?.outcome === "refused";
  // A private receipt can outlive the listing. Only show it after this
  // account's history check, and unmount its reader if access changes.
  const submissionReceipt = draft && checked && !history.isFetching && !withdrawal?.sessionRequired &&
    <UnavailableClaimReceipt userId={userId} placeId={placeId} onVerifySession={onVerifySession} draft={draft} />;
  const refresh = !withdrawal && ((history.isSuccess && history.data) || refusedDraft) && refreshListing &&
    <Button variant="outline" disabled={checkingListing || history.isFetching} onClick={async () => {
      if (await refreshListing()) await history.refetch({ cancelRefetch: false });
    }}>Actualiser le statut</Button>;
  if (withdrawal || claimId) return <section className="space-y-2">
    <h2 className="text-xl font-semibold">Historique de votre demande de gestion</h2>
    {receipt.notice}
    {!withdrawal?.sessionRequired && history.data && <p role="status">{history.data.message}</p>}
    <p>Cette fiche n’est pas accessible dans l’annuaire.</p>
    {submissionReceipt}
    {refresh}
    <OwnedClaimWithdrawal key={key} viewer={userId} place={placeId} claimId={claimId} attempt={withdrawal}
      disabled={history.isFetching || !!checkingListing}
      remember={value => {
        if (value?.sessionRequired) void cache.cancelQueries({ queryKey, exact: true });
        rememberWithdrawal(key, value);
      }} onResolved={(id, outcome) => {
        receipt.resolve(id, outcome);
        void cache.invalidateQueries({ queryKey: ["qmaps-own-claim-history", userId], exact: true });
        void history.refetch();
      }} />
    <Link className="block w-fit underline" to="/compte">Retour au catalogue</Link>
  </section>;
  if (history.isPending || history.isFetching) return <>
    {receipt.notice}
    <p role="status">Vérification de votre demande…</p>
  </>;
  if (history.isError && needsSessionVerification(history.error)) return <div className="space-y-3">
    {unavailable}
    <Button type="button" variant="outline" onClick={onVerifySession}>Vérifier ma connexion</Button>
  </div>;
  if (history.isError && ambiguousResponse(history.error)) return <div className="space-y-3">
    {unavailable}
    {receipt.notice}
    <p role="status">Le suivi privé est temporairement indisponible.</p>
    <Button type="button" variant="outline" onClick={() => void history.refetch()}>Réessayer le suivi</Button>
  </div>;
  if (!history.isSuccess || !history.data) return <>{unavailable}{receipt.notice}{submissionReceipt}{refresh}</>;
  return <section className="space-y-2">
    <h2 className="text-xl font-semibold">Historique de votre demande de gestion</h2>
    {!history.data.withdrawn && receipt.notice}
    <p role="status">{history.data.message}</p>
    <p>Cette fiche n’est pas accessible dans l’annuaire.</p>
    {submissionReceipt}
    {refresh}
    <Link className="block w-fit underline" to="/compte">Retour au catalogue</Link>
  </section>;
}

export function OwnedClaim({ userId, place, onVerifySession, recheckListing }: {
  userId: string; place: QmapsPlace; onVerifySession: () => void;
  recheckListing?: (status: Status["status"] | "not_found") => Promise<QmapsPlace | null>;
}) {
  const cache = useQueryClient();
  const placePath = "places/" + encodeURIComponent(place.id);
  const path = forAccount(placePath + "/claim", userId);
  const queryKey = ["qmaps-own-claim", userId, place.id] as const;
  const { records, withdrawals, sending, update, forget, rememberWithdrawal } = useClaimDrafts();
  const draftKey = userId + ":" + place.id;
  const activeClaimScope = useRef<string | null>(null);
  useLayoutEffect(() => {
    activeClaimScope.current = draftKey;
    return () => { activeClaimScope.current = null; };
  }, [draftKey]);
  const withdrawal = withdrawals[draftKey];
  const query = useQuery<ClaimState>({
    queryKey,
    queryFn: async ({ signal }) => {
      let current: QmapsPlace | null | undefined;
      const { status, reason, claimId, managementAvailable, rejectionCode: receivedCode } = await ownedApiWithDeadline<(Partial<Status> & {
        reason?: unknown; claimId?: unknown; managementAvailable?: unknown; rejectionCode?: unknown;
      }) | undefined>(path, signal) ?? {};
      // Even the first eligibility read can detect a listing leaving the
      // directory. Keep the parent detail in sync without a second request.
      const previous = cache.getQueryData<ClaimState>(queryKey);
      const checkEligibility = (status === "none" || status === "rejected") && managementAvailable !== true;
      const checkDecision = (status === "approved" || status === "rejected") &&
        (previous?.status === "pending" || previous?.eligibility === "unknown");
      const checkPending = status === "pending" && previous?.status === "pending" && !withdrawal;
      if (!signal.aborted && recheckListing && (checkEligibility || checkDecision || checkPending)) {
        current = await recheckListing(status);
      }
      if (signal.aborted) throw new DOMException("Lecture annulée", "AbortError");
      if (status === "pending") return { status, ...(validWithdrawalClaim(claimId) ? { claimId } : {}) };
      if (status === "approved") {
        if (current === null) return { status, management: "unknown" };
        if (typeof managementAvailable === "boolean") return { status, management: managementAvailable ? "available" : "unavailable" };
        return { status, management: managementAvailable === undefined
          ? await catalogueManagement(userId, place.id, signal) : "unknown" };
      }
      if (status !== "none" && status !== "rejected") throw new Error("Impossible de vérifier le statut de votre demande.");
      const claim: ClaimState = { status };
      if (status === "rejected") {
        if (reason === "superseded" || reason === "withdrawn") claim.reason = reason;
        else claim.rejectionCode = rejectionCode(receivedCode);
      }
      // A previous decision does not determine current eligibility. Only a
      // fresh listing read can enable a new request.
      try {
        if (current === undefined) current = await ownedApiWithDeadline<QmapsPlace>(forAccount(placePath, userId), signal);
        if (current?.id === place.id && typeof current.claimable === "boolean") {
          return { ...claim, eligibility: current.claimable ? "eligible" : "ineligible" };
        }
      } catch (error) {
        if (signal.aborted || needsSessionVerification(error)) throw error;
        if (missingRoute(error)) return { ...claim, eligibility: "ineligible" };
      }
      return { ...claim, eligibility: "unknown" };
    },
    networkMode: "always",
    retry: false,
    gcTime: 0,
    refetchOnMount: !withdrawal?.sessionRequired,
    refetchOnWindowFocus: !withdrawal,
    refetchOnReconnect: !withdrawal,
    enabled: !withdrawal?.sessionRequired,
  });
  const record = records[draftKey] ?? emptyClaimDraft;
  const { draft, submission, outcome, busy, error, sessionRequired, deliveryConfirmed } = record;
  const patch = (changes: Partial<ClaimDraft>) =>
    update(draftKey, previous => ({ ...previous, ...changes }));
  const status = query.data?.status;
  const eligibility = query.data?.eligibility;
  const management = query.data?.management;
  // A failed owner lookup or a second transfer cannot confirm republication.
  // Keep the last removal scoped to this account and listing while retrying.
  const [hiddenScope, setHiddenScope] = useState<string | null>(null);
  const listed = management === "available" || eligibility === "eligible";
  useLayoutEffect(() => {
    if (management === "unlisted") setHiddenScope(draftKey);
    else if (listed) setHiddenScope(null);
  }, [draftKey, listed, management]);
  const unlisted = management === "unlisted" || (!listed && hiddenScope === draftKey);
  const canManage = !sessionRequired && !withdrawal?.sessionRequired && query.isSuccess &&
    query.isFetchedAfterMount && !query.isFetching && management === "available";
  const missingAfterReceipt = deliveryConfirmed && status === "none";
  const showForm = !withdrawal && !sessionRequired && !query.isError && !missingAfterReceipt &&
    eligibility === "eligible" && (status === "none" || status === "rejected");
  const canSubmit = showForm && !query.isFetching;
  const formMessage = error || attemptMessage(record, canSubmit);
  const locked = busy || query.isFetching;
  const retryManagement = <>
    <p role="alert">Impossible de vérifier l’accès à la gestion.</p>
    <Button variant="outline" onClick={() => void refreshStatus()} disabled={locked}>Vérifier l’accès</Button>
  </>;
  const verifySession = needsSessionVerification(query.error);
  const resumingRejected = status === "rejected" && submission !== null && sameClaimContact(submission.contact, draft);

  const verifiedClosed = query.isSuccess && !query.isFetching && outcome === null && submission === null &&
    (status === "pending" || status === "approved" ||
      (query.data.reason === "superseded" && eligibility === "ineligible"));
  useEffect(() => {
    if (verifiedClosed && !busy && !sending.has(draftKey)) forget(draftKey);
  }, [verifiedClosed, busy, sending, draftKey, forget]);

  function updateContact(field: keyof ClaimContact, value: string) {
    if (!sending.has(draftKey)) update(draftKey, previous => ({ ...previous, draft: { ...previous.draft, [field]: value } }));
  }

  async function recoverSubmission(requestId: string) {
    // The workspace owns this attempt. Closing it clears the in-flight set,
    // even if a new workspace opens for the same account before the reply.
    if (!sending.has(draftKey)) return;
    let receipt: Partial<ClaimDraft> | null = null;
    try {
      receipt = await readClaimSubmission(placePath, userId, requestId, new AbortController());
    } catch (error) {
      // A missing or unavailable receipt (including an old API) is not proof
      // of failure. A different browser account must be verified before retry.
      if (needsSessionVerification(error)) {
        patch({ sessionRequired: true, error: "" });
        return;
      }
    }
    if (!sending.has(draftKey)) return;
    if (receipt) patch(receipt);
    if (activeClaimScope.current === draftKey) {
      await query.refetch();
    } else if (receipt) {
      // Like a direct acknowledgement, an exact receipt can supersede an
      // earlier history read. Never refetch a detached detail observer.
      await refreshMountedClaimViews(cache, userId, place.id);
    }
  }

  async function refreshStatus() {
    if (sending.has(draftKey)) return;
    if (!submission || outcome !== "unconfirmed") {
      await query.refetch();
      return;
    }
    sending.add(draftKey);
    patch({ busy: true });
    try {
      await recoverSubmission(submission.requestId);
    } finally {
      sending.delete(draftKey);
      patch({ busy: false });
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.has(draftKey) || !canSubmit) return;
    const data = new FormData(event.currentTarget);
    const contactName = String(data.get("contactName") ?? "").trim();
    const email = String(data.get("email") ?? "").trim();
    const message = String(data.get("message") ?? "").trim();
    const messageLength = countCharacters(message);
    if (!contactName || countCharacters(contactName) > 120 || !email || countCharacters(email) > 254 || messageLength < 12 || messageLength > 1000) {
      patch({ error: "Vérifiez le nom, le courriel et le message (de 12 à 1 000 caractères)." });
      return;
    }
    sending.add(draftKey);
    const contact = { contactName, email, message };
    // A generic rejected state is not the receipt of this exact submission.
    const requestId = submission && sameClaimContact(submission.contact, contact)
      ? submission.requestId : crypto.randomUUID();
    patch({ submission: { requestId, contact }, draft: contact, outcome: null, attemptCode: undefined, busy: true, error: "", deliveryConfirmed: false });
    try {
      // The attempt belongs to the workspace draft and can finish while the applicant views its history.
      const result = await ownedApiWithDeadline<Status & { requestId?: unknown; reason?: unknown; rejectionCode?: unknown }>(
        path, new AbortController().signal, "POST", { ...contact, requestId },
      );
      const exact = result?.requestId === requestId;
      if (result?.status === "pending" && (exact || result.requestId === undefined)) {
        // A legacy server accepts the extra field but only returns pending.
        patch({ submission: null, draft: emptyClaimContact, error: "", deliveryConfirmed: exact });
        if (activeClaimScope.current === draftKey) await cache.cancelQueries({ queryKey, exact: true });
      } else if (exact && result.status === "rejected") {
        // Its receipt neither confirms the current state nor enables a new claim.
        patch(rejectedAttempt(result.reason, result.rejectionCode));
      } else if (exact && result.status === "approved") {
        // Only a fresh read can establish whether this account still manages the listing.
        patch({ submission: null, draft: emptyClaimContact, error: "", deliveryConfirmed: true });
      } else {
        throw new Error("La demande n’a pas pu être confirmée.");
      }
      if (activeClaimScope.current !== draftKey) {
        if (sending.has(draftKey)) await refreshMountedClaimViews(cache, userId, place.id);
        return;
      }
      if (result.status === "pending") {
        cache.setQueryData<ClaimState>(queryKey, { status: "pending" });
        // A modern status GET can expose a distinct claim ID for withdrawal.
        if (!exact) return;
      }
      await query.refetch({ throwOnError: false });
    } catch (failure) {
      const refusal = failure instanceof QmapsRequestError ? failure : null;
      const retry = requestId === submission?.requestId;
      // Older APIs return 400 on a failed CHECK. On a retry that says
      // nothing about a previous POST with the same reference.
      const ambiguous = ambiguousResponse(failure) || (retry && refusal?.status === 400);
      if (needsSessionVerification(refusal)) {
        // Keep this reference: an older attempt may already have reached the
        // server. A stale account-bound GET cannot resolve the current session.
        patch({ sessionRequired: true, error: "" });
        return;
      }
      // A missing route, body limit or rate limit on a resubmission says
      // nothing about the original POST. Preserve its key and wait for an
      // explicit receipt check instead of issuing more traffic immediately.
      if (retry && refusal && ((refusal.status === 404 && refusal.message !== claimNotFound) ||
          [405, 413, 429].includes(refusal.status))) {
        patch({ outcome: "unconfirmed", error: "La reprise a été interrompue. Le résultat du premier envoi reste à vérifier." });
        return;
      }
      // This refusal covers only the current POST. A retry with the same
      // reference may follow a committed submission whose response was lost.
      if (!retry && refusal?.status === 503 &&
          (refusal.code === "claim_submission_not_attempted" || refusal.code === "claim_submission_rolled_back")) {
        const notice = refusal.code === "claim_submission_not_attempted"
          ? "L’envoi n’a pas commencé." : "L’envoi n’a pas été enregistré.";
        patch({ submission: null, outcome: "refused",
          error: notice + " Votre saisie est conservée. Vous pouvez réessayer." });
        return;
      }
      patch({ error: ambiguous || !refusal
        ? "L’envoi n’a pas été confirmé. Vérifiez votre saisie avant de réessayer."
        : refusal.message });
      if (ambiguous || refusal?.status === 409) {
        // An account/listing-wide pending state can belong to a different tab’s
        // request. Only the explicit claim refusal says this body was not saved.
        const refused = refusal?.status === 409 && refusal.message === claimSubmissionConflict;
        patch({ outcome: refused ? "refused" : "unconfirmed", ...(refused ? { submission: null } : {}) });
        if (!refused) await recoverSubmission(requestId);
        else if (activeClaimScope.current === draftKey) await query.refetch();
      } else if (refusal?.status === 404 && refusal.message === claimNotFound) {
        // This submission was refused. Preserve the contact draft and recheck
        // the active listing only, without replaying the POST.
        patch({ submission: null, outcome: "refused", error: "L’envoi a été refusé car la fiche était indisponible." });
        if (activeClaimScope.current === draftKey && await recheckListing?.("not_found") &&
            activeClaimScope.current === draftKey) await query.refetch();
      } else {
        patch({ submission: null });
      }
    } finally {
      sending.delete(draftKey);
      patch({ busy: false });
    }
  }

  const submissionNotice = outcome === "refused" ? "Ce nouvel envoi n’a pas été enregistré."
    : outcome === "unconfirmed" ? unconfirmedSubmissionMessage
    : outcome === "rejected" ? "Le reçu confirme que ce nouvel envoi n’a pas été approuvé."
    : outcome === "withdrawn" ? "Le reçu confirme que ce nouvel envoi a été retiré." : null;
  const missingStatus = missingRoute(query.error);
  const canRecheckDelivery = missingStatus && (deliveryConfirmed || outcome === "unconfirmed");
  const withdrawalId = query.isSuccess && !sessionRequired && status === "pending" ? query.data.claimId : undefined;
  const receipt = useWithdrawalReceipt(draftKey, !!withdrawal || sessionRequired || isModerationAccessRefusal(query.error), withdrawalId);
  function resolveWithdrawal(id: string, outcome: WithdrawalResolution) {
    receipt.resolve(id, outcome);
    void cache.invalidateQueries({ queryKey: ["qmaps-own-claim-history", userId], exact: true });
    void query.refetch();
  }
  return <section aria-labelledby="qmaps-claim-title" className="flex flex-col gap-3 rounded-lg border p-4 [&>a]:self-start [&>button]:self-start">
    <h2 id="qmaps-claim-title" className="text-2xl font-bold">
      {unlisted ? "Historique de votre demande de gestion" : `Gestion de la fiche · ${place.name}`}
    </h2>
    {unlisted && <p>Cette fiche n’est pas accessible dans l’annuaire.</p>}
    {withdrawal?.sessionRequired ? null : sessionRequired ? <div className="space-y-2">
        <p role="alert">Votre session doit être vérifiée. Votre brouillon est conservé.</p>
        <Button type="button" variant="outline" disabled={busy} onClick={() => {
          patch({ sessionRequired: false });
          onVerifySession();
        }}>Vérifier ma connexion</Button>
      </div> : query.isPending ? <p>Vérification de votre demande…</p>
      : query.isError ? <div className="space-y-2">
        {!verifySession && deliveryConfirmed && <p role="status">{confirmedDeliveryMessage}</p>}
        {!isModerationAccessRefusal(query.error) && (outcome === "rejected" || outcome === "withdrawn") &&
          <p role="status">{attemptMessage(record)}</p>}
        {missingStatus && outcome === "unconfirmed" && <p role="status">{submissionNotice} Votre saisie est conservée.</p>}
        <p role="alert">{missingStatus ? "Les demandes de gestion ne sont pas disponibles pour cette fiche." : query.error.message}</p>
        {verifySession ? (
          <Button variant="outline" onClick={onVerifySession} disabled={locked}>Vérifier ma connexion</Button>
        ) : (!missingStatus || canRecheckDelivery) && <Button type="button" variant="outline" onClick={() => void refreshStatus()} disabled={locked}>
          {canRecheckDelivery ? "Actualiser le statut" : "Réessayer"}
        </Button>}
      </div>
      : receipt.stale && query.isFetching ? <p role="status">Vérification de votre demande…</p>
      : receipt.stale ? <div className="space-y-2">
        <p role="alert">Impossible de confirmer le statut actuel.</p>
        <Button variant="outline" onClick={() => void refreshStatus()} disabled={locked}>Actualiser le statut</Button>
      </div>
      : status === "approved" ? <div className="space-y-2">
        <p role="status">Votre demande a été approuvée.</p>
        {query.isFetching ? <p>Vérification de l’accès à la gestion…</p> :
          management === "unavailable" ? <p>Ce compte ne gère plus cette fiche.</p> : management === "unknown" && retryManagement}
        {outcome === "unconfirmed" && <>
          <p role="alert">{submissionNotice} Votre saisie est conservée.</p>
          <Button variant="outline" onClick={() => void refreshStatus()} disabled={locked}>Actualiser le statut</Button>
        </>}
      </div>
      : status === "pending" ? <div className="space-y-2">
        <p role="status">Votre demande est en cours de vérification. Vous ne pouvez pas encore gérer cette fiche.</p>
        {submissionNotice && <p role="alert">{submissionNotice} Votre saisie est conservée.</p>}
        {!withdrawal && <Button variant="outline" onClick={() => void refreshStatus()} disabled={locked}>Actualiser le statut</Button>}
      </div>
      : missingAfterReceipt ? <div className="space-y-2">
        <p role="status">{confirmedDeliveryMessage}</p>
        <p role="alert">Impossible de vérifier l’état actuel de votre demande.</p>
        <Button variant="outline" onClick={() => void refreshStatus()} disabled={locked}>Actualiser le statut</Button>
      </div>
      : <>
        {status === "rejected" && <p role="status">{rejectedMessage(query.data?.reason, query.data?.rejectionCode)}</p>}
        {eligibility === "unknown" ? <div className="space-y-2">
          <p role="alert">Impossible de vérifier si cette fiche accepte une nouvelle demande.</p>
          <Button variant="outline" onClick={() => void refreshStatus()} disabled={locked}>Réessayer</Button>
        </div> : !showForm && <p>{status === "rejected"
          ? "Cette fiche n’accepte pas de nouvelle demande de gestion."
          : "Cette fiche ne peut pas faire l’objet d’une demande de gestion."}</p>}
        {!showForm && submissionNotice && <p role={outcome === "unconfirmed" ? "alert" : "status"}>
          {submissionNotice} Votre saisie est conservée.
        </p>}
        {!showForm && outcome === "unconfirmed" && eligibility !== "unknown" && <Button type="button" variant="outline"
          disabled={locked} onClick={() => void refreshStatus()}>Actualiser le statut</Button>}
        {showForm && <form className="space-y-3" aria-busy={locked} onSubmit={submit}>
          <p>Expliquez votre lien avec le commerce. L’accès n’est accordé qu’après vérification par QMAPS.</p>
          {/* HTML maxlength counts UTF-16 units. The submit check enforces the API's character limits. */}
          <div><Label htmlFor="claim-contact-name">Votre nom</Label><Input id="claim-contact-name" name="contactName" value={draft.contactName} onChange={event => updateContact("contactName", event.target.value)} autoComplete="name" required maxLength={2 * 120} disabled={locked} /></div>
          <div><Label htmlFor="claim-email">Votre courriel de contact</Label><Input id="claim-email" name="email" type="email" value={draft.email} onChange={event => updateContact("email", event.target.value)} autoComplete="email" required maxLength={2 * 254} disabled={locked} /></div>
          <div>
            <Label htmlFor="claim-message">Votre lien avec le commerce</Label>
            <Textarea id="claim-message" name="message" value={draft.message} onChange={event => updateContact("message", event.target.value)} required minLength={12} maxLength={2 * 1000} aria-describedby="claim-message-help" disabled={locked} />
            <p id="claim-message-help" className="text-sm text-muted-foreground">N’indiquez aucun mot de passe, code de récupération ou document d’identité.</p>
          </div>
          {formMessage && <p role="alert">{formMessage}</p>}
          {outcome === "unconfirmed" && <Button type="button" variant="outline" disabled={locked}
            onClick={() => void refreshStatus()}>Actualiser le statut</Button>}
          {resumingRejected && <p className="text-sm text-muted-foreground">
            Cette reprise utilise la référence du dernier envoi. La demande peut être envoyée si cet envoi n’a pas été reçu.
          </p>}
          <Button disabled={locked}>{busy ? "Envoi…" : resumingRejected ? "Reprendre l’envoi précédent"
            : status === "rejected" ? "Soumettre une nouvelle demande" : "Envoyer la demande"}</Button>
        </form>}
      </>}
    {(!query.isSuccess || query.data.reason !== "withdrawn") && receipt.notice}
    {(withdrawalId || withdrawal) && <OwnedClaimWithdrawal key={draftKey} viewer={userId} place={place.id}
      claimId={receipt.stale ? undefined : withdrawalId} attempt={withdrawal} disabled={locked}
      remember={value => {
        if (value?.sessionRequired) void cache.cancelQueries({ queryKey, exact: true });
        rememberWithdrawal(draftKey, value);
      }} onResolved={resolveWithdrawal} />}
    {canManage && <Button asChild><Link to={ownedListingManageUrl(place.id)}>Gérer cette fiche</Link></Button>}
    {unlisted
      ? <Link className="inline-block underline" to="/compte">Retour au catalogue</Link>
      : <ClaimListingReturn placeId={place.id} />}
  </section>;
}

function historyReceipt(value: unknown, id: string, expected: "approved" | "rejected") {
  if (!verifiedDecisionReceipt(value, id) || value.status !== expected || !value.decidedByViewer) return null;
  const code = expected === "rejected" ? rejectionCode(value.rejectionCode) : undefined;
  return { attributionConfirmed: value.attributionConfirmed, rejectionLabel: code ? rejectionReasons[code][0] : undefined };
}

export function ClaimQueue({ userId, onVerifySession, rejectionReasonAvailable = false, decisionHistoryAvailable = false }: {
  userId: string; onVerifySession: (signal: AbortSignal) => Promise<boolean>; rejectionReasonAvailable?: boolean;
  decisionHistoryAvailable?: boolean;
}) {
  const localDecisions = useClaimDecisions();
  const { unresolved, setUnresolved, decided, setDecided } = useContext(ClaimDecisionContext) ?? localDecisions;
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision>("approve");
  const [selectedReason, setSelectedReason] = useState<RejectionCode | undefined>();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const deciding = useRef<AbortController | null>(null);
  useEffect(() => () => deciding.current?.abort(), []);
  const receiptSession = unresolved.find(attempt => attempt.sessionRequired);
  const readFailureMessage = "Impossible de vérifier la file de demandes.";
  const access = useModerationQueue({
    userId, name: "claims", readFailureMessage,
    onVerifySession: async signal => {
      if (!await onVerifySession(signal) || signal.aborted) return false;
      // An unresolved write stays unresolved. If its exact read lost access,
      // try that read before the fresh queue, never repeat the decision.
      return !receiptSession || await readDecision(receiptSession, signal, false);
    },
    onRefused: () => { setReviewing(null); setConfirmed(false); setSelectedReason(undefined); },
    read: async signal => {
      const rows = await ownedApiWithDeadline<Claim[]>(forAccount("console/claims", userId), signal);
      if (!Array.isArray(rows) || rows.some(row => !row || typeof row.id !== "string" ||
          typeof row.placeId !== "string" || typeof row.placeName !== "string" || typeof row.createdAt !== "string" ||
          ("reviewVersion" in row && (typeof row.reviewVersion !== "string" || !/^[0-9a-f]{64}$/.test(row.reviewVersion))))) {
        throw new Error(readFailureMessage);
      }
      return rows;
    },
  });
  const query = access.query;
  // A stale queue cannot reopen a closed claim. A new request for the
  // same listing has its own ID and remains available for review.
  const rows = query.data ?? [];
  const pending = rows.filter(row => !decided.has(row.id.toLowerCase()));
  const staleQueue = pending.length !== rows.length;
  const locked = busy || !!access.refusal || query.fetchStatus !== "idle";
  const unconfirmed = "Le serveur n’a pas confirmé cette décision.";
  const isUnresolved = (id: string) => unresolved.some(attempt => attempt.id === id);
  const sendingReview = busy && confirmed ? reviewing : null;
  const needsReason = decision === "reject" && rejectionReasonAvailable;
  // A legacy queue has no version. Consent still belongs to the exact row
  // and to the refusal mode that was shown to the reviewer.
  const reviewedClaim = query.data?.find(row => row.id === reviewing);
  useLayoutEffect(() => {
    setConfirmed(false);
    setSelectedReason(undefined);
  }, [reviewedClaim, userId, needsReason]);

  function examine(id: string) {
    if (locked || query.isError || isUnresolved(id) || decided.has(id.toLowerCase())) return;
    setReviewing(id);
    setDecision("approve");
    setSelectedReason(undefined);
    setConfirmed(false);
    setStatus("");
    setError("");
  }

  // A terminal receipt closes the request, but cannot by itself confirm a local attempt.
  function rememberDecision(id: string) {
    const key = id.toLowerCase();
    setDecided(previous => previous.has(key) ? previous : new Set(previous).add(key));
  }

  function replaceAttempt(id: string, attempt: DecisionAttempt | null) {
    setUnresolved(previous => {
      const others = previous.filter(item => item.id !== id);
      return attempt ? [...others, attempt] : others;
    });
  }

  async function readDecision(attempt: DecisionAttempt, signal: AbortSignal, refreshQueue = true) {
    let retry = false;
    let note = "";
    let refusal: QmapsRequestError | null = null;
    try {
      const path = `console/claims/${encodeURIComponent(attempt.id)}`;
      const receipt = await ownedApiWithDeadline<unknown>(forAccount(path, userId), signal);
      if (signal.aborted) return false;
      // A valid pending receipt may have been read before the first write finished.
      if (!verifiedDecisionReceipt(receipt, attempt.id) || receipt.status === "pending") retry = true;
      else {
        // Another administrator's decision also closes this request.
        rememberDecision(attempt.id);
        if (receipt.status === decisionStatus(attempt.decision) && receipt.decidedByViewer) {
          // A later transfer can change ownership without undoing the approval.
          if (attempt.decision === "approve") {
            note = receipt.attributionConfirmed ? "Demande approuvée. La fiche a été attribuée." :
              "Demande approuvée. L’attribution actuelle n’est pas confirmée par ce reçu.";
          }
          // A rollback can hide the stored reason. Keep the exact read available
          // without reopening the request or retrying the decision.
          else if (attempt.rejectionCode && receipt.rejectionCode === undefined) retry = true;
          else if (!attempt.rejectionCode || rejectionCode(receipt.rejectionCode) === attempt.rejectionCode) {
            note = attempt.rejectionCode ? "Demande refusée. Motif enregistré." : "Demande refusée.";
          }
        }
      }
    } catch (failure) {
      // An older API reports only the status. It cannot confirm who made the decision or current ownership.
      if (!attempt.rejectionCode && attempt.statusReported && missingRoute(failure)) {
        note = attempt.decision === "approve"
          ? "Statut retourné : demande approuvée. L’auteur de la décision et l’attribution ne sont pas vérifiés."
          : "Statut retourné : demande refusée. L’auteur de la décision n’est pas vérifié.";
      }
      // The exact receipt may be temporarily unavailable after a lost POST.
      // A 404 and a still-pending queue cannot prove the first decision failed.
      if (isModerationAccessRefusal(failure)) refusal = failure;
      retry = !!refusal || ambiguousResponse(failure) || (missingRoute(failure) && (!attempt.statusReported || !!attempt.rejectionCode));
    }
    if (signal.aborted) return false;
    if (refusal) access.refuse(refusal);
    if (note) setReviewing(current => current === attempt.id ? null : current);
    setStatus(note);
    setError(note ? "" : unconfirmed);
    replaceAttempt(attempt.id, retry ? { ...attempt, sessionRequired: !!refusal } : null);
    // Refresh the list for triage, never use absence from it to infer a decision.
    // The recovery flow reads the queue after this exact receipt check.
    if (!refusal && refreshQueue) await query.refetch();
    return !refusal;
  }

  async function runDecision(task: (signal: AbortSignal) => Promise<unknown>) {
    const controller = new AbortController();
    deciding.current = controller;
    setBusy(true);
    try {
      await task(controller.signal);
    } finally {
      deciding.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function retryDecision(attempt: DecisionAttempt) {
    if (deciding.current || locked) return;
    setStatus("");
    setError(unconfirmed);
    void runDecision(signal => readDecision(attempt, signal));
  }

  function decide(claim: Claim) {
    const current = pending.find(row => row.id === claim.id);
    if (deciding.current || locked || !confirmed || reviewing !== claim.id || query.isError ||
        isUnresolved(claim.id) || !current || (decision === "approve" && !allowsApproval(current)) ||
        (needsReason && !selectedReason)) return;
    setError("");
    setStatus("");
    const attempt: DecisionAttempt = { id: claim.id, placeName: claim.placeName, decision,
      ...(needsReason && selectedReason ? { rejectionCode: selectedReason } : {}) };
    replaceAttempt(attempt.id, attempt);
    void runDecision(async signal => {
      try {
        // Older APIs accept the legacy reject body but ignore unknown fields.
        // Use a distinct route so a rollback cannot silently lose the reason.
        const operation = attempt.rejectionCode ? "reject-with-reason" : decision;
        const path = `console/claims/${encodeURIComponent(claim.id)}/${operation}`;
        const receipt = await ownedApiWithDeadline<unknown>(forAccount(path, userId), signal, "POST", {
          // Older APIs require literal true, so a rollback cannot ignore a versioned confirmation.
          confirmed: current.reviewVersion === undefined ? true : { reviewVersion: current.reviewVersion },
          ...(attempt.rejectionCode ? { rejectionCode: attempt.rejectionCode } : {}),
        });
        if (signal.aborted) return;
        // A nominal response can also report the status left by another administrator's earlier decision.
        const statusReported = !!receipt && typeof receipt === "object" && "status" in receipt &&
          receipt.status === decisionStatus(decision);
        const reported = { ...attempt, statusReported };
        replaceAttempt(attempt.id, reported);
        if (!statusReported) setError(unconfirmed);
        setConfirmed(false);
        await readDecision(reported, signal);
      } catch (failure) {
        if (signal.aborted) return;
        setConfirmed(false);
        if (ambiguousResponse(failure)) {
          setError(unconfirmed);
          await readDecision(attempt, signal);
          return;
        }
        replaceAttempt(attempt.id, null);
        if (isModerationAccessRefusal(failure)) access.refuse(failure);
        else if (failure instanceof QmapsRequestError) {
          setError(attempt.rejectionCode && missingRoute(failure)
            ? "Ce serveur ne confirme pas la disponibilité des motifs de refus. Actualisez la console avant de réessayer."
            : failure.message);
          // A rollout or rollback can change the required confirmation format
          // between GET and POST. Refresh once, without replaying the decision.
          if (failure.status === 400 || failure.status === 409) {
            setSelectedReason(undefined);
            await query.refetch();
          }
        }
      }
    });
  }

  if (access.refusal) return <section className="space-y-3" aria-labelledby="qmaps-claims-title">
    <h2 id="qmaps-claims-title" className="text-2xl font-bold">Demandes de gestion des fiches</h2>
    <p role="alert">{receiptSession ? `${unconfirmed} Vérifiez votre connexion avant de relire le reçu.` : access.refusal.message}</p>
    {access.recoveryError && <p role="alert">{access.recoveryError}</p>}
    <Button variant="outline" disabled={busy || access.verifying}
      aria-label="Vérifier ma connexion pour les demandes de gestion des fiches" onClick={() => void access.verifyAccess()}>
      Vérifier ma connexion
    </Button>
  </section>;
  // The web can roll out before the claim routes. Keep the existing console usable.
  if (missingRoute(query.error)) return null;
  return <section className="space-y-3" aria-labelledby="qmaps-claims-title">
    <h2 id="qmaps-claims-title" className="text-2xl font-bold">Demandes de gestion des fiches</h2>
    {decisionHistoryAvailable && <OwnedClaimDecisionHistory userId={userId} disabled={locked}
      onRefused={access.refuse} verifyReceipt={historyReceipt} onVerified={rememberDecision} />}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    {unresolved.filter(attempt => attempt.id !== sendingReview).map(attempt => <div key={attempt.id} className="space-y-2">
      <p>Le résultat reste à vérifier pour {attempt.placeName}.</p>
      <Button variant="outline" disabled={locked} onClick={() => void retryDecision(attempt)}>Relire la décision</Button>
    </div>)}
    {staleQueue && query.isSuccess && !query.isFetching && <div className="space-y-2">
      <p role="alert">La file contient encore une demande déjà traitée.</p>
      <Button variant="outline" disabled={locked} onClick={() => void query.refetch()}>Actualiser les demandes</Button>
    </div>}
    {query.isPending ? <p>Chargement des demandes…</p> : query.isError ? <div className="space-y-2">
      <p role="alert">{query.error.message}</p>
      <Button variant="outline" disabled={locked} onClick={() => void query.refetch()}>Réessayer</Button>
    </div> : !pending.length ? !staleQueue && <p>Aucune demande en attente.</p> : <ul className="space-y-2">
      {pending.map(claim => {
        const approvalAvailable = allowsApproval(claim);
        const decisionUnavailable = (decision === "approve" && !approvalAvailable) || (needsReason && !selectedReason);
        return <li key={claim.id} className="space-y-2 rounded border p-3">
          <Link className="font-semibold underline" to={ownedListingUrl(claim.placeId)}
            target={unresolved.length ? "_blank" : undefined} rel={unresolved.length ? "noopener" : undefined}
            aria-label={unresolved.length ? `${claim.placeName} (nouvel onglet)` : undefined}>{claim.placeName}</Link>
          <p>Demande reçue le <time dateTime={claim.createdAt}>{new Date(claim.createdAt).toLocaleDateString("fr-CA", { timeZone: "America/Toronto" })}</time></p>
          {reviewing !== claim.id || (isUnresolved(claim.id) && sendingReview !== claim.id) ? <Button variant="outline" disabled={locked || isUnresolved(claim.id)} onClick={() => examine(claim.id)}>Examiner la demande</Button> : <>
            <p>{claim.contactName} · {claim.email}</p>
            <p className="whitespace-pre-wrap break-words">{claim.message}</p>
            {!approvalAvailable && <p>Cette demande ne peut pas être approuvée pour le moment.</p>}
            <div className="flex flex-wrap gap-2">
              <Button variant={decision === "approve" && approvalAvailable ? "default" : "outline"} aria-pressed={decision === "approve" && approvalAvailable} disabled={locked || !approvalAvailable} onClick={() => { setDecision("approve"); setConfirmed(false); setSelectedReason(undefined); }}>Approuver</Button>
              <Button variant={decision === "reject" ? "default" : "outline"} aria-pressed={decision === "reject"} disabled={locked} onClick={() => { setDecision("reject"); setConfirmed(false); }}>Refuser</Button>
            </div>
            {needsReason && <label className="block space-y-1 text-sm">
              <span>Motif visible par le demandeur</span>
              <select name="claim-rejection-code" className="block w-full rounded-md border bg-background px-3 py-2"
                value={selectedReason ?? ""} disabled={locked} onChange={event => {
                  setSelectedReason(rejectionCode(event.target.value)); setConfirmed(false);
                }}>
                <option value="">Choisir un motif</option>
                {Object.entries(rejectionReasons).map(([code, [label]]) => <option key={code} value={code}>{label}</option>)}
              </select>
            </label>}
            <label className="flex items-start gap-2">
              <input className="mt-1" type="checkbox" checked={confirmed && !decisionUnavailable} disabled={locked || decisionUnavailable} onChange={event => setConfirmed(event.target.checked)} />
              {decision === "approve" ? "J’ai vérifié que cette personne est autorisée à gérer la fiche du commerce." : "Je confirme que cette demande doit être refusée."}
            </label>
            <div className="flex flex-wrap gap-2">
              <Button disabled={locked || !confirmed || decisionUnavailable} onClick={() => void decide(claim)}>{decision === "approve" ? "Confirmer l’attribution" : "Confirmer le refus"}</Button>
              <Button variant="outline" disabled={locked} onClick={() => { setReviewing(null); setConfirmed(false); }}>Annuler</Button>
            </div>
          </>}
        </li>;
      })}
    </ul>}
  </section>;
}
