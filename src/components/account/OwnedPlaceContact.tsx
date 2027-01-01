import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { businessWebsite } from "@/lib/businessWebsite";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { ownedApiWithDeadline, QmapsRequestError } from "@/lib/ownedApi";

// Section « coordonnées » (téléphone, site web) de la fiche du propriétaire.
// Reprend les mécanismes d'OwnedPlaceProfile : brouillon, version attendue,
// conflit 409, reçu vérifié, relecture après réponse ambiguë et garde de
// session. Une valeur héritée resoumise inchangée est préservée verbatim.
export type OwnedContact = { id: string; phone: string | null; website: string | null };
type ContactRevision = Pick<OwnedContact, "phone" | "website">;
type ContactFields = { phone: string; website: string };
type Draft = ContactFields & { baseline: ContactRevision };
const revision = ({ phone, website }: OwnedContact): ContactRevision => ({ phone, website });
const fields = (contact: ContactRevision): ContactFields => ({ phone: contact.phone ?? "", website: contact.website ?? "" });
const sameValues = (a: ContactRevision, b: ContactRevision) => a.phone === b.phone && a.website === b.website;
const countCharacters = (text: string) => Array.from(text).length;
const websiteLimit = 2048;
const uncertainReceipt = "Les modifications n’ont pas été confirmées. Votre brouillon est conservé.";
const revisionConflict = (error: unknown) => error instanceof QmapsRequestError && error.status === 409
  && error.message === "La fiche a changé depuis sa lecture";
const contactSessionRejected = (error: unknown): error is QmapsRequestError => error instanceof QmapsRequestError &&
  (error.status === 401 || (error.status === 409 && error.message === "Session modifiée"));

function verifiedContact(value: unknown, place: string): OwnedContact | null {
  if (!value || typeof value !== "object" || !("id" in value) || value.id !== place
    || !("phone" in value) || (value.phone !== null && typeof value.phone !== "string")
    || !("website" in value) || (value.website !== null && typeof value.website !== "string")) return null;
  return {
    id: value.id,
    phone: typeof value.phone === "string" ? value.phone : null,
    website: typeof value.website === "string" ? value.website : null,
  };
}

function ContactEditor({ contact, viewer, refreshing, failedRefresh, sessionRejected, reload, save, confirm }: {
  contact: OwnedContact;
  viewer: string;
  refreshing: boolean;
  failedRefresh: boolean;
  sessionRejected: boolean;
  reload: (signal: AbortSignal, sessionVerified?: boolean) => Promise<OwnedContact | null>;
  save: (contact: ContactRevision, expected: ContactRevision, signal: AbortSignal) => Promise<OwnedContact | null>;
  confirm: (contact: OwnedContact, signal: AbortSignal) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [awaitingRead, setAwaitingRead] = useState<ContactRevision | null>(null);
  const [savedReceipt, setSavedReceipt] = useState<{ prior: OwnedContact; verified: OwnedContact } | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [accountChanged, setAccountChanged] = useState(false);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  // The mutation receipt and clearing the draft must paint together, even
  // if the query observer has not yet delivered the updated contact prop.
  const shown = savedReceipt?.prior === contact ? savedReceipt.verified : contact;
  useEffect(() => {
    if (savedReceipt && savedReceipt.prior !== contact) {
      setSavedReceipt(current => current === savedReceipt ? null : current);
    }
  }, [contact, savedReceipt]);
  const current = fields(shown);
  const { phone, website } = draft ?? current;
  // Only normalize intentional edits: a field left as displayed resubmits the
  // stored value verbatim, so the guarded write preserves inherited text.
  const phoneChanged = phone !== current.phone;
  const normalizedPhone = phone.trim();
  const invalidPhone = phoneChanged && normalizedPhone !== "" &&
    (countCharacters(normalizedPhone) > 40 || /\p{Cc}/u.test(normalizedPhone));
  const websiteChanged = website !== current.website;
  const normalizedWebsite = businessWebsite(website);
  const websiteTooLong = websiteChanged && (normalizedWebsite?.length ?? 0) > websiteLimit;
  const invalidWebsite = websiteTooLong || (websiteChanged && website.trim() !== "" && normalizedWebsite === null);
  const intended: ContactRevision = {
    phone: phoneChanged ? (normalizedPhone || null) : shown.phone,
    website: websiteChanged ? (website.trim() === "" ? null : normalizedWebsite) : shown.website,
  };
  const conflict = draft !== null && !sameValues(draft.baseline, revision(shown));
  const canSave = draft !== null && !sameValues(intended, revision(shown)) && !conflict
    && !invalidPhone && !invalidWebsite && !busy && !refreshing && !failedRefresh && !awaitingRead
    && !sessionRejected && !accountChanged;

  function edit(next: ContactFields) {
    setDraft(next.phone === current.phone && next.website === current.website
      ? null : { ...next, baseline: draft?.baseline ?? revision(shown) });
    setStatus(null);
  }

  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (running.current) return;
    const request = new AbortController();
    const { signal } = request;
    running.current = request;
    setBusy(true);
    try {
      await work(signal);
    } finally {
      running.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  async function saved(verified: OwnedContact, signal: AbortSignal) {
    await confirm(verified, signal);
    if (signal.aborted) return;
    setSavedReceipt({ prior: contact, verified });
    setDraft(null);
    setStatus({ ok: true, text: "Coordonnées enregistrées." });
  }

  async function reconcile(submitted: ContactRevision, signal: AbortSignal, sessionVerified = false) {
    const actual = await reload(signal, sessionVerified);
    if (!actual || signal.aborted) return;
    setAwaitingRead(null);
    if (sameValues(revision(actual), submitted)) await saved(actual, signal);
    else setStatus({ ok: false, text: uncertainReceipt });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !canSave) return;
    await run(async signal => {
      setStatus(null);
      try {
        const receipt = await save(intended, draft.baseline, signal);
        if (signal.aborted) return;
        if (receipt && sameValues(revision(receipt), intended)) await saved(receipt, signal);
        else {
          // A lost response does not tell us whether the first PUT committed.
          setAwaitingRead(intended);
          await reconcile(intended, signal);
        }
      } catch (error) {
        if (signal.aborted || contactSessionRejected(error)
          || (error instanceof QmapsRequestError && error.status === 404)) return;
        if (revisionConflict(error)) await reload(signal);
        if (!signal.aborted) setStatus({ ok: false, text: error instanceof Error ? error.message : "Modifications non enregistrées." });
      }
    });
  }

  function retry() {
    void run(async signal => {
      if (awaitingRead) await reconcile(awaitingRead, signal);
      else await reload(signal);
    });
  }

  function verifySession() {
    if (!sessionRejected || accountChanged) return;
    void run(async signal => {
      setSessionNotice(null);
      try {
        const current = await currentDirectoryAccount(signal);
        if (signal.aborted) return;
        if (current === null) {
          setSessionNotice("Reconnectez-vous au compte qui gère cette fiche, puis vérifiez votre connexion.");
          return;
        }
        if (typeof current !== "string" || !current) throw new Error("Session non confirmée");
        if (current !== viewer) {
          setDraft(null);
          setAwaitingRead(null);
          setSavedReceipt(null);
          setStatus(null);
          setAccountChanged(true);
          return;
        }
        if (awaitingRead) await reconcile(awaitingRead, signal, true);
        else await reload(signal, true);
      } catch {
        if (!signal.aborted) setSessionNotice("Impossible de vérifier la session.");
      }
    });
  }

  if (accountChanged) return <p role="alert">Le compte a changé. Ouvrez de nouveau la gestion de cette fiche.</p>;
  if (sessionRejected) return <section className="space-y-2" aria-label="Modifier mes coordonnées">
    <p role="alert">Vérifiez votre connexion avant de relire les coordonnées.{draft && " Votre brouillon est conservé."}</p>
    {sessionNotice && <p role="alert">{sessionNotice}</p>}
    <Button type="button" variant="outline" disabled={busy || refreshing} onClick={verifySession}>Vérifier ma connexion</Button>
  </section>;
  return (
    <form className="space-y-3 rounded-xl border p-4" onSubmit={submit}>
      <h3 className="font-semibold">Coordonnées affichées</h3>
      <div className="space-y-1">
        <Label htmlFor="owned-contact-phone">Numéro de téléphone</Label>
        <Input id="owned-contact-phone" value={phone} maxLength={2 * 40} disabled={busy || Boolean(awaitingRead)}
          aria-invalid={invalidPhone} aria-describedby={invalidPhone ? "owned-contact-phone-error" : undefined}
          onChange={e => edit({ phone: e.target.value, website })} />
        {invalidPhone && <p id="owned-contact-phone-error" role="alert">Le numéro doit compter au plus 40 caractères, sans caractères de contrôle.</p>}
      </div>
      <div className="space-y-1">
        <Label htmlFor="owned-contact-website">Site web</Label>
        <Input id="owned-contact-website" value={website} maxLength={websiteLimit} disabled={busy || Boolean(awaitingRead)}
          aria-invalid={invalidWebsite} aria-describedby={invalidWebsite ? "owned-contact-website-error" : undefined}
          onChange={e => edit({ phone, website: e.target.value })} />
        {invalidWebsite && <p id="owned-contact-website-error" role="alert">{websiteTooLong
          ? "L’adresse du site doit compter au plus 2 048 caractères après encodage."
          : "Entrez le domaine du commerce ou son adresse HTTP ou HTTPS."}</p>}
      </div>
      {awaitingRead && busy ? <p role="status">Vérification de l’enregistrement…</p> : failedRefresh || awaitingRead ? <div className="space-y-2">
        <p role="alert">Impossible de revérifier les coordonnées.{draft && " Votre brouillon est conservé."}</p>
        <Button type="button" variant="outline" disabled={refreshing || busy} onClick={retry}>Réessayer</Button>
      </div> : conflict && <div className="space-y-2">
        <p role="alert">Les coordonnées ont changé pendant votre modification. Copiez votre brouillon au besoin avant de charger la version actuelle.</p>
        <Button type="button" variant="outline" disabled={busy || refreshing} onClick={() => { setDraft(null); setStatus(null); }}>
          Charger la version actuelle
        </Button>
      </div>}
      <Button type="submit" disabled={!canSave}>Enregistrer les coordonnées</Button>
      {status && !conflict && !failedRefresh && !awaitingRead && <p role={status.ok ? "status" : "alert"}>{status.text}</p>}
    </form>
  );
}

export default function OwnedPlaceContact({ place, viewer, onSave, onContactMissing }: {
  place: string;
  viewer: string;
  onSave?: (contact: OwnedContact) => void;
  onContactMissing?: () => Promise<boolean>;
}) {
  const cache = useQueryClient();
  const endpoint = `places/${encodeURIComponent(place)}/contact?${new URLSearchParams({ account: viewer })}`;
  const queryKey = ["qmaps-owned-place-contact", viewer, place] as const;
  const blockedRead = useRef<{ endpoint: string; error: QmapsRequestError } | null>(null);
  const [refusedWrite, setRefusedWrite] = useState<typeof blockedRead.current>(null);
  const [missingFor, setMissingFor] = useState<string | null>(null);
  const missing = missingFor === endpoint;

  // An older API may never have offered this section. Only a previously
  // verified contact disappearing warrants a fresh ownership check.
  async function checkMissingContact(error: unknown, signal: AbortSignal) {
    if (signal.aborted || !(error instanceof QmapsRequestError) || error.status !== 404
      || !cache.getQueryData(queryKey)) return;
    setMissingFor(endpoint);
    await onContactMissing?.();
  }

  async function readContact(signal: AbortSignal) {
    const reply = await ownedApiWithDeadline<unknown>(endpoint, signal).catch(async error => {
      await checkMissingContact(error, signal);
      throw error;
    });
    const contact = verifiedContact(reply, place);
    if (!contact) throw new Error("Coordonnées non confirmées.");
    if (!signal.aborted) setMissingFor(current => current === endpoint ? null : current);
    return contact;
  }
  const result = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      // A background refetch cannot bypass the same-account session check.
      if (blockedRead.current?.endpoint === endpoint) throw blockedRead.current.error;
      try {
        return await readContact(signal);
      } catch (error) {
        if (!signal.aborted && contactSessionRejected(error) && cache.getQueryData(queryKey)) {
          blockedRead.current = { endpoint, error };
        }
        throw error;
      }
    },
    refetchOnWindowFocus: !missing,
    refetchOnReconnect: !missing,
    networkMode: "always",
    retry: false,
    gcTime: 0,
  });
  const denied = result.error instanceof QmapsRequestError && [401, 403, 409].includes(result.error.status);
  const rejectedWrite = refusedWrite?.endpoint === endpoint ? refusedWrite : null;
  const sessionRejected = contactSessionRejected(result.error) || rejectedWrite !== null;
  if (!result.data && result.error instanceof QmapsRequestError && result.error.status === 404) return null;
  if (result.isPending) return <p>Chargement des coordonnées à modifier…</p>;
  if (!result.data || (denied && !sessionRejected)) return <div className="space-y-2">
    <p role="alert">Impossible de charger le formulaire des coordonnées.</p>
    {!denied && <Button type="button" variant="outline" disabled={result.isFetching}
      onClick={() => void result.refetch()}>Réessayer</Button>}
  </div>;
  return <ContactEditor key={`${viewer}:${place}`} contact={result.data} viewer={viewer} refreshing={result.isFetching}
    failedRefresh={result.isError || missing} sessionRejected={sessionRejected} reload={async (signal, sessionVerified = false) => {
      if (missing && onContactMissing) {
        const stillManaged = await onContactMissing();
        if (!stillManaged || signal.aborted) return null;
      }
      if (sessionVerified && rejectedWrite) {
        // Keep passive refetches blocked while the explicitly verified read runs.
        const fresh = await readContact(signal);
        if (signal.aborted) return null;
        await cache.cancelQueries({ queryKey, exact: true });
        if (signal.aborted || blockedRead.current !== rejectedWrite) return null;
        cache.setQueryData(queryKey, fresh);
        blockedRead.current = null;
        setRefusedWrite(current => current === rejectedWrite ? null : current);
        return fresh;
      }
      if (sessionVerified && blockedRead.current?.endpoint === endpoint) blockedRead.current = null;
      const fresh = await result.refetch();
      return fresh.isSuccess ? fresh.data : null;
    }} save={async (changes, expected, signal) => {
      let reply: unknown;
      try {
        reply = await ownedApiWithDeadline<unknown>(endpoint, signal, "PUT", { ...changes, expected });
      } catch (error) {
        if (!signal.aborted && contactSessionRejected(error)) {
          const refusal = { endpoint, error };
          blockedRead.current = refusal;
          setRefusedWrite(refusal);
          void cache.cancelQueries({ queryKey, exact: true });
        }
        if (!signal.aborted && error instanceof QmapsRequestError && error.status === 404) {
          // A GET predating the transfer cannot re-enable the form.
          await cache.cancelQueries({ queryKey, exact: true });
          await checkMissingContact(error, signal);
        }
        if (error instanceof QmapsRequestError && error.status < 500 && error.status !== 408) throw error;
        return null;
      }
      return verifiedContact(reply, place);
    }} confirm={async (updated, signal) => {
      // A GET started during the save must not replace the freshly saved values.
      await cache.cancelQueries({ queryKey, exact: true });
      if (signal.aborted) return;
      cache.setQueryData(queryKey, updated);
      onSave?.(updated);
    }} />;
}
