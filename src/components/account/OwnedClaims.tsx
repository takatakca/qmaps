import { useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ownedApi, QmapsRequestError, type QmapsPlace } from "@/lib/ownedApi";
import { ownedAdminQueryKey } from "@/lib/ownedAdminQueries";
import { ownedListingManageUrl, ownedListingUrl } from "@/lib/ownedRoutes";

type Status = { status: "none" | "pending" | "approved" | "rejected" };
type ClaimContact = { contactName: string; email: string; message: string };
type ClaimState = Status & { reason?: "superseded"; eligibility?: "eligible" | "ineligible" | "unknown" };
type Claim = {
  id: string;
  placeId: string;
  placeName: string;
  contactName: string;
  email: string;
  message: string;
  createdAt: string;
};
type Decision = "approve" | "reject";

const emptyClaimContact: ClaimContact = { contactName: "", email: "", message: "" };

const forAccount = (path: string, userId: string) => path + "?" + new URLSearchParams({ account: userId });
const missingRoute = (error: unknown) => error instanceof QmapsRequestError && error.status === 404;

export function OwnedClaim({ userId, place }: { userId: string; place: QmapsPlace }) {
  const cache = useQueryClient();
  const placePath = "places/" + encodeURIComponent(place.id);
  const path = forAccount(placePath + "/claim", userId);
  const queryKey = ["qmaps-own-claim", userId, place.id] as const;
  const query = useQuery<ClaimState>({
    queryKey,
    queryFn: async ({ signal }) => {
      const { status, reason } = await ownedApi<(Partial<Status> & { reason?: unknown }) | undefined>(path, "GET", undefined, signal) ?? {};
      if (status === "pending" || status === "approved") return { status };
      if (status !== "none" && status !== "rejected") throw new Error("Impossible de vérifier le statut de votre demande.");
      const claim: ClaimState = { status };
      if (status === "rejected" && reason === "superseded") claim.reason = reason;
      // A previous decision does not determine current eligibility. Only a
      // fresh listing read can enable a new request.
      try {
        const current = await ownedApi<QmapsPlace>(placePath, "GET", undefined, signal);
        if (current?.id === place.id && typeof current.claimable === "boolean") {
          return { ...claim, eligibility: current.claimable ? "eligible" : "ineligible" };
        }
      } catch (error) {
        if (missingRoute(error)) return { ...claim, eligibility: "ineligible" };
      }
      return { ...claim, eligibility: "unknown" };
    },
    retry: false,
    gcTime: 0,
  });
  const submitting = useRef(false);
  // Retained in memory for this account and listing if a read temporarily hides the form.
  const [draft, setDraft] = useState<ClaimContact>(emptyClaimContact);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const status = query.data?.status;
  const eligibility = query.data?.eligibility;
  const showForm = !query.isError && eligibility === "eligible" && (status === "none" || status === "rejected");
  const canSubmit = showForm && !query.isFetching;
  const locked = busy || query.isFetching;

  function updateContact(field: keyof ClaimContact, value: string) {
    if (!submitting.current) setDraft(previous => ({ ...previous, [field]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !canSubmit) return;
    const data = new FormData(event.currentTarget);
    const contactName = String(data.get("contactName") ?? "").trim();
    const email = String(data.get("email") ?? "").trim();
    const message = String(data.get("message") ?? "").trim();
    if (!contactName || contactName.length > 120 || !email || email.length > 254 || message.length < 12 || message.length > 1000) {
      setError("Vérifiez le nom, le courriel et le message (de 12 à 1 000 caractères).");
      return;
    }
    submitting.current = true;
    setDraft({ contactName, email, message });
    setBusy(true);
    setError("");
    try {
      const result = await ownedApi<Status>(path, "POST", { contactName, email, message });
      if (result?.status !== "pending") throw new Error("La demande n’a pas pu être confirmée.");
      await cache.cancelQueries({ queryKey, exact: true });
      cache.setQueryData<ClaimState>(queryKey, { status: "pending" });
      setDraft(emptyClaimContact);
    } catch (failure) {
      const ambiguous = !(failure instanceof QmapsRequestError) || failure.status >= 500;
      setError(ambiguous
        ? "L’envoi n’a pas été confirmé. Vérifiez votre saisie avant de réessayer."
        : failure.message);
      if (ambiguous || failure.status === 409) {
        // The service may have recorded the claim before losing its reply. Never replay the POST.
        const checked = await query.refetch();
        if (checked.data?.status === "pending" || checked.data?.status === "approved") setDraft(emptyClaimContact);
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <section aria-labelledby="qmaps-claim-title" className="space-y-3 rounded-lg border p-4">
    <h2 id="qmaps-claim-title" className="text-2xl font-bold">Gestion de la fiche · {place.name}</h2>
    {query.isPending ? <p>Vérification de votre demande…</p>
      : query.isError ? <div className="space-y-2">
        <p role="alert">{missingRoute(query.error) ? "Les demandes de gestion ne sont pas disponibles pour cette fiche." : query.error.message}</p>
        {!missingRoute(query.error) && <Button variant="outline" onClick={() => void query.refetch()} disabled={locked}>Réessayer</Button>}
      </div>
      : status === "approved" ? <div className="space-y-2">
        <p role="status">Votre demande a été approuvée.</p>
        <Button asChild><Link to={ownedListingManageUrl(place.id)}>Gérer cette fiche</Link></Button>
      </div>
      : status === "pending" ? <div className="space-y-2">
        <p role="status">Votre demande est en cours de vérification. Vous ne pouvez pas encore gérer cette fiche.</p>
        <Button variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching}>Actualiser le statut</Button>
      </div>
      : <>
        {status === "rejected" && <p role="status">{query.data?.reason === "superseded"
          ? "La fiche a été attribuée à une autre personne."
          : "Votre demande n’a pas été approuvée."}</p>}
        {eligibility === "unknown" ? <div className="space-y-2">
          <p role="alert">Impossible de vérifier si cette fiche accepte une nouvelle demande.</p>
          <Button variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching}>Réessayer</Button>
        </div> : !showForm && <p>{status === "rejected"
          ? "Cette fiche n’accepte pas de nouvelle demande de gestion."
          : "Cette fiche ne peut pas faire l’objet d’une demande de gestion."}</p>}
        {showForm && <form className="space-y-3" aria-busy={locked} onSubmit={submit}>
          <p>Expliquez votre lien avec le commerce. L’accès n’est accordé qu’après vérification par QMAPS.</p>
          <div><Label htmlFor="claim-contact-name">Votre nom</Label><Input id="claim-contact-name" name="contactName" value={draft.contactName} onChange={event => updateContact("contactName", event.target.value)} autoComplete="name" required maxLength={120} disabled={locked} /></div>
          <div><Label htmlFor="claim-email">Votre courriel de contact</Label><Input id="claim-email" name="email" type="email" value={draft.email} onChange={event => updateContact("email", event.target.value)} autoComplete="email" required maxLength={254} disabled={locked} /></div>
          <div>
            <Label htmlFor="claim-message">Votre lien avec le commerce</Label>
            <Textarea id="claim-message" name="message" value={draft.message} onChange={event => updateContact("message", event.target.value)} required minLength={12} maxLength={1000} aria-describedby="claim-message-help" disabled={locked} />
            <p id="claim-message-help" className="text-sm text-muted-foreground">N’indiquez aucun mot de passe, code de récupération ou document d’identité.</p>
          </div>
          {error && <p role="alert">{error}</p>}
          <Button disabled={locked}>{busy ? "Envoi…" : status === "rejected" ? "Soumettre une nouvelle demande" : "Envoyer la demande"}</Button>
        </form>}
      </>}
    <Link className="inline-block underline" to={ownedListingUrl(place.id)}>Retour à la fiche</Link>
  </section>;
}

export function ClaimQueue({ userId }: { userId: string }) {
  const query = useQuery({
    queryKey: [...ownedAdminQueryKey(userId), "claims"],
    queryFn: async ({ signal }) => {
      const rows = await ownedApi<Claim[]>(forAccount("console/claims", userId), "GET", undefined, signal);
      if (!Array.isArray(rows) || rows.some(row => !row || typeof row.id !== "string" ||
          typeof row.placeId !== "string" || typeof row.placeName !== "string" || typeof row.createdAt !== "string")) {
        throw new Error("Impossible de vérifier la file de demandes.");
      }
      return rows;
    },
    retry: false,
    gcTime: 0,
  });
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision>("approve");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const deciding = useRef(false);
  const locked = busy || query.isFetching;
  const unconfirmed = "Le serveur n’a pas confirmé cette décision.";

  function examine(id: string) {
    if (locked || query.isError) return;
    setReviewing(id);
    setDecision("approve");
    setConfirmed(false);
    setStatus("");
    setError("");
  }

  async function decide(claim: Claim) {
    if (deciding.current || locked || !confirmed || reviewing !== claim.id || query.isError ||
        !query.data?.some(row => row.id === claim.id)) return;
    deciding.current = true;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const path = `console/claims/${encodeURIComponent(claim.id)}/${decision}`;
      const expected = decision === "approve" ? "approved" : "rejected";
      const receipt = await ownedApi<unknown>(forAccount(path, userId), "POST", { confirmed: true });
      if (!receipt || typeof receipt !== "object" || !("status" in receipt) || receipt.status !== expected) {
        setError(unconfirmed);
        setConfirmed(false);
        await query.refetch();
        return;
      }
      setReviewing(null);
      setConfirmed(false);
      setStatus(expected === "approved" ? "Demande approuvée. La fiche a été attribuée." : "Demande refusée.");
      await query.refetch();
    } catch (failure) {
      const ambiguous = !(failure instanceof QmapsRequestError) || failure.status === 408 || failure.status >= 500;
      setError(ambiguous ? unconfirmed : failure.message);
      setConfirmed(false);
      // A lost reply may follow a committed decision. Only reread the scoped
      // queue. Absence from that queue is not a receipt for either outcome.
      if (ambiguous || failure.status === 409) await query.refetch();
    } finally {
      deciding.current = false;
      setBusy(false);
    }
  }

  // The web can roll out before the claim routes. Keep the existing console usable.
  if (missingRoute(query.error)) return null;
  return <section className="space-y-3" aria-labelledby="qmaps-claims-title">
    <h2 id="qmaps-claims-title" className="text-2xl font-bold">Demandes de gestion des fiches</h2>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    {query.isPending ? <p>Chargement des demandes…</p> : query.isError ? <div className="space-y-2">
      <p role="alert">{query.error.message}</p>
      <Button variant="outline" disabled={locked} onClick={() => void query.refetch()}>Réessayer</Button>
    </div> : query.data.length === 0 ? <p>Aucune demande en attente.</p> : <ul className="space-y-2">
      {query.data.map(claim => <li key={claim.id} className="space-y-2 rounded border p-3">
        <Link className="font-semibold underline" to={ownedListingUrl(claim.placeId)}>{claim.placeName}</Link>
        <p>Demande reçue le <time dateTime={claim.createdAt}>{new Date(claim.createdAt).toLocaleDateString("fr-CA", { timeZone: "America/Toronto" })}</time></p>
        {reviewing !== claim.id ? <Button variant="outline" disabled={locked} onClick={() => examine(claim.id)}>Examiner la demande</Button> : <>
          <p>{claim.contactName} · {claim.email}</p>
          <p className="whitespace-pre-wrap break-words">{claim.message}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant={decision === "approve" ? "default" : "outline"} aria-pressed={decision === "approve"} disabled={locked} onClick={() => { setDecision("approve"); setConfirmed(false); }}>Approuver</Button>
            <Button variant={decision === "reject" ? "default" : "outline"} aria-pressed={decision === "reject"} disabled={locked} onClick={() => { setDecision("reject"); setConfirmed(false); }}>Refuser</Button>
          </div>
          <label className="flex items-start gap-2">
            <input className="mt-1" type="checkbox" checked={confirmed} disabled={locked} onChange={event => setConfirmed(event.target.checked)} />
            {decision === "approve" ? "J’ai vérifié que cette personne est autorisée à gérer la fiche du commerce." : "Je confirme que cette demande doit être refusée."}
          </label>
          <div className="flex flex-wrap gap-2">
            <Button disabled={locked || !confirmed} onClick={() => void decide(claim)}>{decision === "approve" ? "Confirmer l’attribution" : "Confirmer le refus"}</Button>
            <Button variant="outline" disabled={locked} onClick={() => { setReviewing(null); setConfirmed(false); }}>Annuler</Button>
          </div>
        </>}
      </li>)}
    </ul>}
  </section>;
}
