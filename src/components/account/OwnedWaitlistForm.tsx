import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

const requestId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isRequestId = (value: unknown): value is string =>
  typeof value === "string" && value.length === 36 && requestId.test(value);
const refusedBeforeCommit = new Set([400, 401, 403, 404, 409]);
const nameLimit = 80;

const statusText = {
  pending: "en attente",
  accepted: "acceptée",
  declined: "refusée",
  cancelled: "annulée",
  completed: "terminée",
};
type Status = keyof typeof statusText;
type Receipt = { id: string; people: number | null; status: Status | null };
type CancellationNote = "notAttempted" | "changed" | "unconfirmed" | "unavailable";
const terminalStatuses = new Set<Status>(["declined", "cancelled", "completed"]);
const cancellationNotes: Record<CancellationNote, string> = {
  notAttempted: "L’annulation n’a pas été envoyée. Vous pouvez réessayer.",
  changed: "La demande a changé. Vérifiez son état avant de confirmer une nouvelle annulation.",
  unconfirmed: "L’annulation n’a pas été confirmée. Vérifiez l’état de votre demande.",
  unavailable: "L’annulation n’est pas disponible. Vous pouvez vérifier l’état de votre demande.",
};

function isStatus(status: unknown): status is Status {
  return typeof status === "string" && Object.prototype.hasOwnProperty.call(statusText, status);
}

function readLocator(key: string) {
  try {
    const id = sessionStorage.getItem(key);
    return isRequestId(id) ? id : null;
  } catch { return null; }
}

export default function OwnedWaitlistForm({ place, viewer, canJoin, cancellationAvailable, currentAvailable }: {
  place: string; viewer: string; canJoin: boolean; cancellationAvailable: boolean; currentAvailable: boolean;
}) {
  const label = useId();
  // Keep only the opaque reference in this tab. The account and listing form
  // the scope and the authorized read must still confirm its current status.
  const storageKey = `qmaps:waitlist-receipt:${encodeURIComponent(viewer)}:${encodeURIComponent(place)}`;
  const [restoredId] = useState(() => readLocator(storageKey));
  const phase = useRef<"idle" | "pending" | "verify" | "received">(restoredId ? "received" : "idle");
  const [busy, setBusy] = useState(false);
  const [needsVerification, setNeedsVerification] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<Receipt | null>(restoredId ? { id: restoredId, people: null, status: null } : null);
  const [checkingStatus, setCheckingStatus] = useState(Boolean(restoredId));
  const [activeRead, setActiveRead] = useState<"idle" | "checking" | "failed">(
    currentAvailable && !restoredId ? "checking" : "idle",
  );
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancellationNote, setCancellationNote] = useState<CancellationNote | null>(null);
  const statusCheck = useRef<AbortController | null>(null);
  const activeCheck = useRef<AbortController | null>(null);
  const currentCapability = useRef(currentAvailable);
  const submission = useRef<AbortController | null>(null);
  const cancellation = useRef<AbortController | null>(null);
  const path = "places/" + encodeURIComponent(place) + "/waitlist";
  const account = "?" + new URLSearchParams({ account: viewer });
  const canPrepareAfterReceipt = canJoin && receipt !== null &&
    receipt.status !== null && terminalStatuses.has(receipt.status);
  const canCancel = cancellationAvailable && (receipt?.status === "pending" || receipt?.status === "accepted") &&
    cancellationNote !== "unconfirmed" && cancellationNote !== "unavailable";

  const confirmReceipt = useCallback((id: string, status: Status, people: number | null) => {
    try { sessionStorage.setItem(storageKey, id); }
    catch { /* A verified in-memory receipt remains usable without storage. */ }
    phase.current = "received";
    setReceipt({ id, status, people });
    setNeedsVerification(false);
    setError("");
  }, [storageKey]);

  const verifyActive = useCallback(async (allowTerminalReceipt = false): Promise<"found" | "none" | "failed" | "skipped"> => {
    if (!currentCapability.current || activeCheck.current || phase.current === "pending" ||
        (phase.current === "received" && !allowTerminalReceipt)) return "skipped";
    const check = new AbortController();
    activeCheck.current = check;
    const timeout = setTimeout(() => check.abort(), 8_000);
    setActiveRead("checking");
    try {
      const result = await ownedApi<{ request?: { id?: unknown; status?: unknown } | null }>(
        path + "/current" + account, "GET", undefined, check.signal,
      );
      if (activeCheck.current !== check) return "skipped";
      if (check.signal.aborted) throw new Error("Lecture de la demande interrompue");
      if (result?.request === null) {
        // Keep a confirmed terminal receipt until the client explicitly prepares
        // another request. A null active lookup must never erase that receipt.
        setActiveRead("idle");
        return "none";
      }
      const { id, status } = result?.request ?? {};
      if (!isRequestId(id) || (status !== "pending" && status !== "accepted"))
        throw new Error("Demande active inattendue");
      // Replace the previous receipt only after the scoped server read confirms
      // the exact new active request.
      confirmReceipt(id, status, null);
      setActiveRead("idle");
      return "found";
    } catch {
      if (activeCheck.current === check) {
        setActiveRead("failed");
        return "failed";
      }
      return "skipped";
    } finally {
      clearTimeout(timeout);
      if (activeCheck.current === check) activeCheck.current = null;
    }
  }, [account, confirmReceipt, path]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canJoin || phase.current !== "idle" || activeRead !== "idle" || activeCheck.current) return;
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name") ?? "").trim();
    const people = Number(fields.get("people"));
    if (!name || Array.from(name).length > nameLimit || !Number.isInteger(people) || people < 1 || people > 30) {
      setError("Indiquez un nom de 80 caractères maximum et un nombre entier de 1 à 30 personnes.");
      return;
    }
    const write = new AbortController();
    submission.current = write;
    const timeout = setTimeout(() => write.abort(), 10_000);
    phase.current = "pending";
    setBusy(true);
    setError("");
    try {
      const received = await ownedApi<{ id?: unknown; status?: unknown }>(
        path + account, "POST", { name, party_size: people }, write.signal,
      );
      if (submission.current !== write) return;
      if (write.signal.aborted || !isRequestId(received?.id) || received.status !== "pending") {
        throw new Error("Réponse de demande inattendue");
      }
      confirmReceipt(received.id, received.status, people);
    } catch (failure) {
      if (submission.current !== write) return;
      if (failure instanceof QmapsRequestError && failure.status === 503 && failure.code === "waitlist_signup_not_attempted") {
        phase.current = "idle";
        setError("La demande n’a pas été envoyée. Vous pouvez réessayer.");
        return;
      }
      const activeConflict = currentCapability.current && failure instanceof QmapsRequestError &&
        failure.status === 409 && failure.message === "Une demande est déjà active";
      if (failure instanceof QmapsRequestError && refusedBeforeCommit.has(failure.status) && !activeConflict) {
        phase.current = "idle";
        setError("La demande n’a pas été acceptée.");
      } else {
        // The insert may have succeeded even though the client got no valid receipt.
        phase.current = "verify";
        setNeedsVerification(true);
        setError("La demande n’a pas été confirmée. Vérifiez auprès du commerce avant de la renvoyer.");
        await verifyActive();
      }
    } finally {
      clearTimeout(timeout);
      if (submission.current === write) {
        submission.current = null;
        setBusy(false);
      }
    }
  }

  const verifyStatus = useCallback(async (id: string, afterCancellation = false) => {
    if (phase.current !== "received" || statusCheck.current || (cancellation.current && !afterCancellation)) return;
    const check = new AbortController();
    statusCheck.current = check;
    const timeout = setTimeout(() => check.abort(), 8_000);
    setConfirmingCancel(false);
    setCheckingStatus(true);
    try {
      const result = await ownedApi<{ id?: unknown; status?: unknown }>(
        path + "/" + encodeURIComponent(id) + account, "GET", undefined, check.signal,
      );
      if (statusCheck.current === check) {
        if (check.signal.aborted || result?.id !== id || !isStatus(result.status)) throw new Error("État de demande inattendu");
        const status = result.status;
        setReceipt(current => current?.id === id ? { ...current, status } : current);
        if (terminalStatuses.has(status)) {
          setCancellationNote(note => note === "unavailable" ? note : null);
          // A terminal receipt can coexist with a newer active request created
          // in another tab. Recover it even when the merchant has closed arrivals.
          if (currentCapability.current) await verifyActive(true);
        }
      }
    } catch {
      if (statusCheck.current === check) setReceipt(current => current?.id === id ? { ...current, status: null } : current);
    } finally {
      clearTimeout(timeout);
      if (statusCheck.current === check) {
        statusCheck.current = null;
        setCheckingStatus(false);
      }
    }
  }, [account, path, verifyActive]);

  useEffect(() => {
    if (restoredId) void verifyStatus(restoredId);
  }, [restoredId, verifyStatus]);

  useEffect(() => {
    currentCapability.current = currentAvailable;
    if (currentAvailable) {
      if (!restoredId) void verifyActive();
    } else {
      const active = activeCheck.current;
      activeCheck.current = null;
      active?.abort();
      setActiveRead("idle");
    }
  }, [currentAvailable, restoredId, verifyActive]);

  useEffect(() => () => {
    const read = statusCheck.current;
    const active = activeCheck.current;
    const join = submission.current;
    const write = cancellation.current;
    statusCheck.current = null;
    activeCheck.current = null;
    submission.current = null;
    cancellation.current = null;
    read?.abort();
    active?.abort();
    join?.abort();
    write?.abort();
  }, []);

  async function cancelRequest() {
    if (!canCancel || !confirmingCancel || cancellation.current || statusCheck.current || !receipt ||
        (receipt.status !== "pending" && receipt.status !== "accepted")) return;
    const { id, status } = receipt;
    const request = new AbortController();
    cancellation.current = request;
    const timeout = setTimeout(() => request.abort(), 10_000);
    setConfirmingCancel(false);
    setCancelling(true);
    setCancellationNote(null);
    try {
      const result = await ownedApi<{ id?: unknown; status?: unknown }>(
        path + "/" + encodeURIComponent(id) + account, "PATCH", { from: status, to: "cancelled" }, request.signal,
      );
      if (cancellation.current !== request) return;
      if (request.signal.aborted || result?.id !== id || result.status !== "cancelled") throw new Error("Reçu d’annulation inattendu");
      setReceipt(current => current?.id === id ? { ...current, status: "cancelled" } : current);
    } catch (failure) {
      if (cancellation.current !== request) return;
      if (failure instanceof QmapsRequestError && failure.status === 503 && failure.code === "waitlist_cancellation_not_attempted") {
        setCancellationNote("notAttempted");
        return;
      }
      if (failure instanceof QmapsRequestError && failure.status === 409 && failure.message === "La demande a déjà changé") {
        setCancellationNote("changed");
      } else if (failure instanceof QmapsRequestError && refusedBeforeCommit.has(failure.status)) {
        setCancellationNote("unavailable");
        if (failure.status === 401 || failure.status === 403 || failure.status === 409)
          setReceipt(current => current?.id === id ? { ...current, status: null } : current);
        return;
      } else {
        // Even an active read can overtake an uncertain PATCH. Keep cancellation
        // closed in this view, and only reread the exact request.
        setCancellationNote("unconfirmed");
      }
      await verifyStatus(id, true);
    } finally {
      clearTimeout(timeout);
      if (cancellation.current === request) {
        cancellation.current = null;
        setCancelling(false);
      }
    }
  }

  function prepareNewSubmission() {
    if (phase.current !== "verify" || activeRead !== "idle" || activeCheck.current) return;
    phase.current = "idle";
    setNeedsVerification(false);
    setError("");
  }

  async function prepareAfterReceipt() {
    if (!receipt || !canPrepareAfterReceipt || phase.current !== "received" || statusCheck.current ||
        cancellation.current || activeCheck.current || activeRead !== "idle") return;
    if (currentAvailable) {
      // Recheck immediately before discarding the terminal receipt. If an active
      // request appeared in another tab, show its confirmed receipt instead.
      const lookup = await verifyActive(true);
      if (lookup !== "none") return;
    }
    // A new request still requires the client's explicit submit after this
    // confirmed null read; never turn recovery into a POST.
    try { if (sessionStorage.getItem(storageKey) === receipt.id) sessionStorage.removeItem(storageKey); }
    catch { /* Storage is optional for checking the live receipt. */ }
    phase.current = "idle";
    setReceipt(null);
    setError("");
    setCancellationNote(null);
  }

  if (!canJoin && !receipt && activeRead === "idle" && !needsVerification) return null;
  const activeNotice = activeRead === "checking"
    ? <p role="status">Vérification de votre demande…</p>
    : activeRead === "failed" ? <>
      <p role="alert">Impossible de vérifier si une demande est déjà active.</p>
      <Button type="button" variant="outline" onClick={() => void verifyActive(phase.current === "received")}>Vérifier ma liste d’attente</Button>
    </> : null;

  return <section className="space-y-3" aria-labelledby={label}>
    <h3 id={label} className="font-semibold">Liste d’attente</h3>
    {receipt ? <>
      {receipt.people !== null ? <p>{receipt.people === 1 ? "Demande reçue pour une personne." : `Demande reçue pour ${receipt.people} personnes.`}</p>
        : receipt.status !== null && <p>Une demande est enregistrée pour cette fiche.</p>}
      {receipt.status !== null ? <p role="status">Dernier état confirmé : {statusText[receipt.status]}.</p>
        : checkingStatus ? <p role="status">Vérification de votre demande…</p>
          : <p role="alert">Impossible de vérifier l’état actuel de cette demande. Le commerce peut vous renseigner.</p>}
      {cancellationNote && <p role="alert">{cancellationNotes[cancellationNote]}</p>}
      {currentAvailable && receipt.status !== null && terminalStatuses.has(receipt.status) && activeNotice}
      <Button type="button" variant="outline" disabled={checkingStatus || cancelling} onClick={() => void verifyStatus(receipt.id)}>
        {checkingStatus ? "Vérification…" : "Vérifier l’état de ma demande"}
      </Button>
      {canCancel && (confirmingCancel ? <div className="space-y-2">
        <p>Confirmez que vous souhaitez quitter cette liste d’attente.</p>
        <Button type="button" variant="destructive" disabled={checkingStatus || cancelling} onClick={() => void cancelRequest()}>
          Confirmer l’annulation
        </Button>{" "}
        <Button type="button" variant="outline" onClick={() => setConfirmingCancel(false)}>Garder ma demande</Button>
      </div> : <Button type="button" variant="outline" disabled={checkingStatus || cancelling} onClick={() => {
        setCancellationNote(null);
        setConfirmingCancel(true);
      }}>
        Annuler ma demande
      </Button>)}
      {canPrepareAfterReceipt && <Button type="button" variant="outline" disabled={checkingStatus || cancelling || activeRead !== "idle"} onClick={() => void prepareAfterReceipt()}>
        Préparer une nouvelle demande
      </Button>}
    </> : activeNotice && !needsVerification ? activeNotice : <form className="space-y-3" aria-busy={busy} onSubmit={event => void submit(event)}>
      <Label htmlFor={label + "-name"}>Nom pour l’accueil</Label>
      <Input id={label + "-name"} name="name" required maxLength={2 * nameLimit} disabled={busy} readOnly={needsVerification} />
      <Label htmlFor={label + "-people"}>Personnes</Label>
      <Input id={label + "-people"} type="number" name="people" defaultValue={2} min={1} max={30} required disabled={busy} readOnly={needsVerification} />
      {error && <p role="alert">{error}</p>}
      {needsVerification && activeNotice}
      <Button type="submit" disabled={busy || needsVerification || activeRead !== "idle"}>{busy ? "Envoi en cours…" : "Joindre la liste d’attente"}</Button>
      {needsVerification && activeRead === "idle" && <>
        {currentAvailable && <Button type="button" variant="outline" onClick={() => void verifyActive()}>Vérifier ma liste d’attente</Button>}{" "}
        <Button type="button" variant="outline" onClick={prepareNewSubmission}>J’ai vérifié, préparer un nouvel envoi</Button>
      </>}
    </form>}
  </section>;
}
