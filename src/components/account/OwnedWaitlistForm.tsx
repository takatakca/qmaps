import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

const requestId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const refusedBeforeCommit = new Set([400, 401, 403, 404, 409]);

const statusText = {
  pending: "en attente",
  accepted: "acceptée",
  declined: "refusée",
  cancelled: "annulée",
  completed: "terminée",
};
type Status = keyof typeof statusText;
const terminalStatuses = new Set<Status>(["declined", "cancelled", "completed"]);

function isStatus(status: unknown): status is Status {
  return typeof status === "string" && Object.prototype.hasOwnProperty.call(statusText, status);
}

export default function OwnedWaitlistForm({ place, viewer, canJoin }: {
  place: string; viewer: string; canJoin: boolean;
}) {
  const label = useId();
  const phase = useRef<"idle" | "pending" | "verify" | "received">("idle");
  const [busy, setBusy] = useState(false);
  const [needsVerification, setNeedsVerification] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<{ id: string; people: number; status: Status | null } | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const statusCheck = useRef<AbortController | null>(null);
  const path = "places/" + encodeURIComponent(place) + "/waitlist";
  const account = "?" + new URLSearchParams({ account: viewer });
  const canPrepareAfterReceipt = canJoin && receipt !== null &&
    receipt.status !== null && terminalStatuses.has(receipt.status);

  useEffect(() => () => statusCheck.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canJoin || phase.current !== "idle") return;
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name") ?? "").trim();
    const people = Number(fields.get("people"));
    if (!name || name.length > 80 || !Number.isInteger(people) || people < 1 || people > 30) {
      setError("Indiquez un nom et un nombre entier de 1 à 30 personnes.");
      return;
    }
    phase.current = "pending";
    setBusy(true);
    setError("");
    try {
      const received = await ownedApi<{ id?: unknown; status?: unknown }>(
        path + account, "POST", { name, party_size: people },
      );
      if (typeof received?.id !== "string" || !requestId.test(received.id) || received.status !== "pending") {
        throw new Error("Réponse de demande inattendue");
      }
      phase.current = "received";
      setReceipt({ id: received.id, people, status: received.status });
    } catch (failure) {
      if (failure instanceof QmapsRequestError && refusedBeforeCommit.has(failure.status)) {
        phase.current = "idle";
        setError("La demande n’a pas été acceptée.");
      } else {
        // The insert may have succeeded even though the client got no valid receipt.
        phase.current = "verify";
        setNeedsVerification(true);
        setError("La demande n’a pas été confirmée. Vérifiez auprès du commerce avant de la renvoyer.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function verifyStatus() {
    if (phase.current !== "received" || !receipt || statusCheck.current) return;
    const check = new AbortController();
    statusCheck.current = check;
    setCheckingStatus(true);
    try {
      const result = await ownedApi<{ id?: unknown; status?: unknown }>(
        path + "/" + encodeURIComponent(receipt.id) + account, "GET", undefined, check.signal,
      );
      if (!check.signal.aborted) {
        if (result?.id !== receipt.id || !isStatus(result.status)) throw new Error("État de demande inattendu");
        setReceipt({ ...receipt, status: result.status });
      }
    } catch {
      if (!check.signal.aborted) setReceipt({ ...receipt, status: null });
    } finally {
      statusCheck.current = null;
      if (!check.signal.aborted) setCheckingStatus(false);
    }
  }

  function prepareNewSubmission() {
    if (phase.current !== "verify") return;
    phase.current = "idle";
    setNeedsVerification(false);
    setError("");
  }

  function prepareAfterReceipt() {
    if (!canPrepareAfterReceipt || phase.current !== "received" || statusCheck.current) return;
    // Only reopen a clean form. A new request requires its own submit.
    phase.current = "idle";
    setReceipt(null);
    setError("");
  }

  if (!canJoin && !receipt) return null;

  return <section className="space-y-3" aria-labelledby={label}>
    <h3 id={label} className="font-semibold">Liste d’attente</h3>
    {receipt ? <>
      <p>{receipt.people === 1 ? "Demande reçue pour une personne." : `Demande reçue pour ${receipt.people} personnes.`}</p>
      {receipt.status !== null ? <p role="status">Dernier état confirmé : {statusText[receipt.status]}.</p>
        : <p role="alert">Impossible de vérifier l’état actuel de cette demande. Le commerce peut vous renseigner.</p>}
      <Button type="button" variant="outline" disabled={checkingStatus} onClick={() => void verifyStatus()}>
        {checkingStatus ? "Vérification…" : "Vérifier l’état de ma demande"}
      </Button>
      {canPrepareAfterReceipt && <Button type="button" variant="outline" disabled={checkingStatus} onClick={prepareAfterReceipt}>
        Préparer une nouvelle demande
      </Button>}
    </> : <form className="space-y-3" aria-busy={busy} onSubmit={event => void submit(event)}>
      <Label htmlFor={label + "-name"}>Nom pour l’accueil</Label>
      <Input id={label + "-name"} name="name" required maxLength={80} disabled={busy} readOnly={needsVerification} />
      <Label htmlFor={label + "-people"}>Personnes</Label>
      <Input id={label + "-people"} type="number" name="people" defaultValue={2} min={1} max={30} required disabled={busy} readOnly={needsVerification} />
      {error && <p role="alert">{error}</p>}
      <Button type="submit" disabled={busy || needsVerification}>{busy ? "Envoi en cours…" : "Joindre la liste d’attente"}</Button>
      {needsVerification && <Button type="button" variant="outline" onClick={prepareNewSubmission}>
        J’ai vérifié, préparer un nouvel envoi
      </Button>}
    </form>}
  </section>;
}
