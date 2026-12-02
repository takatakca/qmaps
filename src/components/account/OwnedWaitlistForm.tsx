import { useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

const requestId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const refusedBeforeCommit = new Set([400, 401, 403, 404, 409]);

export default function OwnedWaitlistForm({ place }: { place: string }) {
  const label = useId();
  const phase = useRef<"idle" | "pending" | "verify" | "received">("idle");
  const [busy, setBusy] = useState(false);
  const [needsVerification, setNeedsVerification] = useState(false);
  const [error, setError] = useState("");
  const [peopleReceived, setPeopleReceived] = useState<number | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (phase.current !== "idle") return;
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
      const receipt = await ownedApi<{ id?: unknown; status?: unknown }>("places/" + encodeURIComponent(place) + "/waitlist",
        "POST", { name, party_size: people });
      if (typeof receipt?.id !== "string" || !requestId.test(receipt.id) || receipt.status !== "pending") {
        throw new Error("Réponse de demande inattendue");
      }
      phase.current = "received";
      setPeopleReceived(people);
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

  function prepareNewSubmission() {
    if (phase.current !== "verify") return;
    phase.current = "idle";
    setNeedsVerification(false);
    setError("");
  }

  return <section className="space-y-3" aria-labelledby={label}>
    <h3 id={label} className="font-semibold">Liste d’attente</h3>
    {peopleReceived !== null ? <p role="status">
      {peopleReceived === 1 ? "Demande reçue pour une personne." : `Demande reçue pour ${peopleReceived} personnes.`} Elle est en attente.
    </p> : <form className="space-y-3" aria-busy={busy} onSubmit={event => void submit(event)}>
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
