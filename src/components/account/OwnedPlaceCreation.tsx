import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ownedApiWithDeadline, QmapsRequestError } from "@/lib/ownedApi";

const fields = [["name", "Nom du commerce", 100], ["city", "Ville", 100], ["address", "Adresse", 250]] as const;
type Draft = Record<(typeof fields)[number][0], string>;
type Attempt = { draft: Draft; key: string; keyed: boolean };
type Message = { error: boolean; text: string };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const exactKey = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const unconfirmed = "La création n’a pas été confirmée. Votre saisie est conservée.";
const legacy = "Cette version ne peut pas confirmer ce reçu. Relisez vos commerces avant de préparer une autre fiche.";
const confirmedCreationConflicts = new Set([
  "Référence déjà utilisée pour une autre création",
  "Cette création n’est plus disponible",
  "Session modifiée",
]);

function savedAttempt(storageKey: string): Attempt | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    if (typeof saved?.key === "string" && saved.key.length === 36 && exactKey.test(saved.key) &&
        typeof saved.keyed === "boolean" && fields.every(([key, , max]) =>
          typeof saved.draft?.[key] === "string" && saved.draft[key].length > 0 && saved.draft[key].length <= max)) return saved;
  } catch { /* The in-memory recovery still works without storage. */ }
  return null;
}

function receiptId(value: unknown, attempt: Attempt) {
  if (!value || typeof value !== "object") return null;
  const receipt = value as { id?: unknown; name?: unknown; city?: unknown; requestId?: unknown };
  return typeof receipt.id === "string" && receipt.id.length === 36 && uuid.test(receipt.id) &&
    receipt.name === attempt.draft.name && receipt.city === attempt.draft.city &&
    (!attempt.keyed || (receipt.requestId === attempt.key && receipt.id.toLowerCase() !== attempt.key)) ? receipt.id.toLowerCase() : null;
}

export default function OwnedPlaceCreation({ account, disabled, refresh, onCreated }: {
  account: string; disabled: boolean; refresh: () => Promise<boolean>; onCreated: (id: string) => void;
}) {
  const storageKey = "qmaps:place-creation:" + encodeURIComponent(account);
  const [attempt, setAttempt] = useState<Attempt | null>(() => savedAttempt(storageKey));
  const [message, setMessage] = useState<Message | null>(() => attempt ? { error: true, text: unconfirmed } : null);
  const [busy, setBusy] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [formVersion, reset] = useState(0);
  const inFlight = useRef<AbortController | null>(null);
  useEffect(() => () => inFlight.current?.abort(), []);
  const query = "?" + new URLSearchParams({ account });
  const creation = "me/place-creations";

  function remember(value: Attempt | null) {
    setAttempt(value);
    try {
      if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
      else sessionStorage.removeItem(storageKey);
    } catch { /* A storage failure must not affect a confirmed receipt. */ }
  }

  async function session(signal: AbortSignal) {
    let current: { id?: unknown; place_creation_request_available?: unknown } | undefined;
    try { current = await ownedApiWithDeadline<typeof current>("me", signal); }
    catch (error) {
      if (error instanceof QmapsRequestError && error.status === 401) throw new Error(
        "Votre session QMAPS a expiré. Reconnectez-vous avant de réessayer. Votre saisie est conservée.");
      throw error;
    }
    if (current?.id !== account) throw new Error(
      "La session QMAPS a changé. Retrouvez le compte initial avant de réessayer. Votre saisie est conservée.");
    return current.place_creation_request_available === true;
  }

  function confirmed(id: string) {
    remember(null);
    reset(value => value + 1);
    setReviewed(false);
    setMessage({ error: false, text: "Fiche créée" });
    onCreated(id);
  }

  async function run(operation: (signal: AbortSignal) => Promise<void>) {
    if (inFlight.current || disabled) return;
    const request = new AbortController();
    inFlight.current = request;
    setBusy(true);
    try { await operation(request.signal); }
    catch (error) {
      if (!request.signal.aborted) setMessage({ error: true, text: error instanceof Error ? error.message : unconfirmed });
    } finally {
      inFlight.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (attempt && !attempt.keyed) return;
    const data = new FormData(event.currentTarget);
    const draft = attempt?.draft ?? { name: String(data.get("name") ?? "").trim(),
      city: String(data.get("city") ?? "").trim(), address: String(data.get("address") ?? "").trim() };
    if (!fields.every(([name, , max]) => draft[name].length > 0 && draft[name].length <= max)) return;
    void run(async signal => {
      const keyed = await session(signal);
      if (signal.aborted) return;
      if (attempt?.keyed && !keyed) throw new Error(legacy);
      const next = attempt ?? { key: crypto.randomUUID(), draft, keyed };
      remember(next);
      setReviewed(false);
      let result: unknown;
      try {
        result = await ownedApiWithDeadline(next.keyed ? creation + query : "places", signal, "POST",
          next.keyed ? { ...draft, requestId: next.key } : draft);
      } catch (error) {
        if (signal.aborted) return;
        // A generic conflict can replace a response after creation committed.
        // Preserve the reference unless the API identifies a definitive refusal.
        if (error instanceof QmapsRequestError && error.status < 500 && error.status !== 408 &&
            (error.status !== 409 || confirmedCreationConflicts.has(error.message))) {
          // In the mixed fleet, an old endpoint can refuse the dedicated path,
          // but an earlier ambiguous attempt must not fall back to legacy writes.
          if (!attempt && (!next.keyed || error.status !== 404)) remember(null);
          throw error;
        }
        setMessage({ error: true, text: unconfirmed });
        return;
      }
      if (signal.aborted) return;
      const id = receiptId(result, next);
      if (id) confirmed(id);
      else setMessage({ error: true, text: "Le lien de gestion n’a pas été confirmé. " + unconfirmed });
    });
  }

  function review() {
    if (!attempt) return;
    void run(async signal => {
      const keyed = await session(signal);
      if (signal.aborted) return;
      if (attempt.keyed && keyed) {
        try {
          const path = creation + "/" + encodeURIComponent(attempt.key) + query;
          const id = receiptId(await ownedApiWithDeadline(path, signal), attempt);
          if (signal.aborted) return;
          if (!id) throw new Error(unconfirmed);
          confirmed(id);
          return;
        } catch (error) {
          if (!(error instanceof QmapsRequestError) || error.status !== 404) throw error;
        }
      }
      if (!await refresh()) throw new Error("Impossible de relire vos commerces. " + unconfirmed);
      if (signal.aborted) return;
      setReviewed(true);
      setMessage({ error: true, text: attempt.keyed && keyed ? unconfirmed : legacy });
    });
  }

  return <details className="rounded-lg border p-4" open={attempt ? true : undefined}>
    <summary className="cursor-pointer font-semibold">Créer ma fiche</summary>
    <form key={formVersion} className="mt-4 space-y-2" aria-busy={busy} onSubmit={submit}>
      {fields.map(([key, title, max]) => <div key={key}>
        <Label htmlFor={"place-" + key}>{title}</Label>
        <Input name={key} id={"place-" + key} required maxLength={max}
          defaultValue={attempt?.draft[key]} readOnly={Boolean(attempt)} disabled={busy || disabled} />
      </div>)}
      {message && <p role={message.error ? "alert" : "status"}>{message.text}</p>}
      <Button disabled={busy || disabled || Boolean(attempt && !attempt.keyed)}>
        {attempt?.keyed ? "Réessayer la même création" : "Créer ma fiche"}
      </Button>
      {attempt && <>
        <Button type="button" variant="outline" disabled={busy || disabled} onClick={review}>Vérifier la création</Button>
        {reviewed && <Button type="button" variant="outline" disabled={busy || disabled} onClick={() => {
          remember(null); setMessage(null); setReviewed(false); reset(value => value + 1);
        }}>Préparer une autre fiche</Button>}
      </>}
    </form>
  </details>;
}
