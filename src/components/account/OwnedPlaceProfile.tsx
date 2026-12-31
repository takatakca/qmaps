import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { ownedApiWithDeadline, QmapsRequestError, withOwnedRequestDeadline } from "@/lib/ownedApi";
import OwnedBilling from "@/components/account/OwnedBilling";

export type OwnedProfile = { id: string; name: string; description: string | null };
type ProfileFields = { name: string; description: string };
type ProfileChanges = { name?: string; description: string };
type ProfileRevision = Pick<OwnedProfile, "name" | "description">;
type Draft = ProfileFields & { baseline: ProfileRevision };
const revision = ({ name, description }: OwnedProfile): ProfileRevision => ({ name, description });
const fields = (profile: OwnedProfile): ProfileFields => ({ name: profile.name, description: profile.description ?? "" });
const sameFields = (a: ProfileRevision, b: ProfileRevision) => a.name === b.name && a.description === b.description;
const countCharacters = (text: string) => Array.from(text).length;
const uncertainReceipt = "Les modifications n’ont pas été confirmées. Votre brouillon est conservé.";
const revisionConflict = (error: unknown) => error instanceof QmapsRequestError && error.status === 409
  && error.message === "La fiche a changé depuis sa lecture";
const profileSessionRejected = (error: unknown): error is QmapsRequestError => error instanceof QmapsRequestError &&
  (error.status === 401 || (error.status === 409 && error.message === "Session modifiée"));

function verifiedProfile(value: unknown, place: string): OwnedProfile | null {
  if (!value || typeof value !== "object" || !("id" in value) || value.id !== place
    || !("name" in value) || typeof value.name !== "string" || !value.name.trim()
    || !("description" in value) || (value.description !== null && typeof value.description !== "string")) return null;
  return { id: value.id, name: value.name, description: typeof value.description === "string" ? value.description : null };
}

function ProfileEditor({ profile, viewer, refreshing, failedRefresh, sessionRejected, reload, save, confirm }: {
  profile: OwnedProfile | undefined;
  viewer: string;
  refreshing: boolean;
  failedRefresh: boolean;
  sessionRejected: boolean;
  reload: (signal: AbortSignal, sessionVerified?: boolean) => Promise<OwnedProfile | null>;
  save: (profile: ProfileChanges, expected: ProfileRevision, signal: AbortSignal) => Promise<OwnedProfile | null>;
  confirm: (profile: OwnedProfile, signal: AbortSignal) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [awaitingRead, setAwaitingRead] = useState<ProfileRevision | null>(null);
  const [savedReceipt, setSavedReceipt] = useState<{ prior: OwnedProfile; verified: OwnedProfile } | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [accountChanged, setAccountChanged] = useState(false);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  // The mutation receipt and clearing the draft must paint together, even
  // if the query observer has not yet delivered the updated profile prop.
  useEffect(() => {
    if (savedReceipt && savedReceipt.prior !== profile) {
      setSavedReceipt(current => current === savedReceipt ? null : current);
    }
  }, [profile, savedReceipt]);

  if (accountChanged) return <p role="alert">Le compte a changé. Ouvrez de nouveau la gestion de cette fiche.</p>;
  if (sessionRejected) return <section className="space-y-2" aria-label="Modifier ma fiche">
    <p role="alert">Vérifiez votre connexion avant de relire la fiche.{draft && " Votre brouillon est conservé."}</p>
    {sessionNotice && <p role="alert">{sessionNotice}</p>}
    <Button type="button" variant="outline" disabled={busy || refreshing} onClick={verifySession}>Vérifier ma connexion</Button>
  </section>;
  if (!profile) return null;
  const shown = savedReceipt?.prior === profile ? savedReceipt.verified : profile;
  const current = fields(shown);
  const { name, description } = draft ?? current;
  // Only normalize intentional edits. Omit an inherited name the old form
  // cannot safely round-trip, so an older API refuses instead of renaming it.
  const normalizedName = name.trim();
  const invalidName = countCharacters(normalizedName) > 512 || /\p{Cc}/u.test(normalizedName);
  const preserveName = name === current.name && (normalizedName !== name || normalizedName.length > 512 || invalidName);
  const changes: ProfileChanges = {
    ...(preserveName ? {} : { name: normalizedName }),
    description: description === current.description ? description : description.trim(),
  };
  const intended: ProfileRevision = {
    name: changes.name ?? shown.name,
    description: changes.description === current.description ? shown.description : changes.description || null,
  };
  const nameLimitExceeded = !preserveName && invalidName;
  const descriptionLimitExceeded = description !== current.description && countCharacters(changes.description) > 2000;
  const conflict = draft !== null && (draft.baseline.name !== shown.name || draft.baseline.description !== shown.description);
  const canSave = draft !== null && Boolean(intended.name) && !sameFields(intended, shown) && !conflict
    && !nameLimitExceeded && !descriptionLimitExceeded && !busy && !refreshing && !failedRefresh && !awaitingRead
    && !sessionRejected && !accountChanged;

  function edit(next: ProfileFields) {
    setDraft(sameFields(next, current) ? null : { ...next, baseline: draft?.baseline ?? revision(shown) });
    setStatus(null);
  }

  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (running.current) return;
    const request = new AbortController();
    running.current = request;
    const { signal } = request;
    setBusy(true);
    try {
      await work(signal);
    } finally {
      running.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  async function saved(verified: OwnedProfile, signal: AbortSignal) {
    await confirm(verified, signal);
    if (signal.aborted) return;
    if (profile) setSavedReceipt({ prior: profile, verified });
    setDraft(null);
    setStatus({ ok: true, text: "Fiche enregistrée." });
  }

  async function reconcile(submitted: ProfileRevision, signal: AbortSignal, sessionVerified = false) {
    const actual = await reload(signal, sessionVerified);
    if (!actual || signal.aborted) return;
    setAwaitingRead(null);
    if (sameFields(actual, submitted)) await saved(actual, signal);
    else setStatus({ ok: false, text: uncertainReceipt });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !canSave) return;
    await run(async signal => {
      setStatus(null);
      try {
        const receipt = await save(changes, draft.baseline, signal);
        if (signal.aborted) return;
        if (receipt && sameFields(receipt, intended)) await saved(receipt, signal);
        else {
          // A lost response does not tell us whether the first PUT committed.
          setAwaitingRead(intended);
          await reconcile(intended, signal);
        }
      } catch (error) {
        if (signal.aborted || profileSessionRejected(error)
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
        const current = await withOwnedRequestDeadline(signal, currentDirectoryAccount);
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

  return (
    <form className="space-y-3 rounded-xl border p-4" onSubmit={submit}>
      <h3 className="font-semibold">Modifier ma fiche</h3>
      <div className="space-y-1">
        <Label htmlFor="owned-profile-name">Nom affiché</Label>
        <Input id="owned-profile-name" value={name} required maxLength={2 * 512} disabled={busy || Boolean(awaitingRead)}
          aria-invalid={nameLimitExceeded} aria-describedby={nameLimitExceeded ? "owned-profile-name-error" : undefined}
          onChange={e => edit({ name: e.target.value, description })} />
        {nameLimitExceeded && <p id="owned-profile-name-error" role="alert">Le nom doit compter au plus 512 caractères, sans caractères de contrôle.</p>}
      </div>
      <div className="space-y-1">
        <Label htmlFor="owned-profile-description">Description</Label>
        <Textarea id="owned-profile-description" value={description} maxLength={2 * 2000} disabled={busy || Boolean(awaitingRead)}
          aria-invalid={descriptionLimitExceeded} aria-describedby={descriptionLimitExceeded ? "owned-profile-description-error" : undefined}
          onChange={e => edit({ name, description: e.target.value })} />
        {descriptionLimitExceeded && <p id="owned-profile-description-error" role="alert">La description doit compter au plus 2 000 caractères.</p>}
      </div>
      {awaitingRead && busy ? <p role="status">Vérification de l’enregistrement…</p> : failedRefresh || awaitingRead ? <div className="space-y-2">
        <p role="alert">Impossible de revérifier la fiche.{draft && " Votre brouillon est conservé."}</p>
        <Button type="button" variant="outline" disabled={refreshing || busy} onClick={retry}>Réessayer</Button>
      </div> : conflict && <div className="space-y-2">
        <p role="alert">La fiche a changé pendant votre modification. Copiez votre brouillon au besoin avant de charger la version actuelle.</p>
        <Button type="button" variant="outline" disabled={busy || refreshing} onClick={() => { setDraft(null); setStatus(null); }}>
          Charger la version actuelle
        </Button>
      </div>}
      <Button type="submit" disabled={!canSave}>Enregistrer les modifications</Button>
      {status && !conflict && !failedRefresh && !awaitingRead && <p role={status.ok ? "status" : "alert"}>{status.text}</p>}
    </form>
  );
}

export default function OwnedPlaceProfile({ place, viewer, onSave, onProfileVerified, onProfileMissing, showSubscription = false }: {
  place: string;
  viewer: string;
  onSave?: (profile: OwnedProfile) => void;
  onProfileVerified?: (profile: OwnedProfile) => void;
  onProfileMissing?: () => Promise<boolean>;
  showSubscription?: boolean;
}) {
  const cache = useQueryClient();
  const endpoint = `places/${encodeURIComponent(place)}/profile?${new URLSearchParams({ account: viewer })}`;
  const queryKey = ["qmaps-owned-place-profile", viewer, place] as const;
  const blockedRead = useRef<{ endpoint: string; error: QmapsRequestError } | null>(null);
  const [refusedWrite, setRefusedWrite] = useState<typeof blockedRead.current>(null);
  const [missingFor, setMissingFor] = useState<string | null>(null);
  const missing = missingFor === endpoint;

  // A transfer can precede even the first profile read. Only the catalogue
  // can distinguish a lost grant from an older API without the editor.
  async function checkMissingProfile(error: unknown, signal: AbortSignal) {
    if (signal.aborted || !(error instanceof QmapsRequestError) || error.status !== 404) return;
    // Only an existing editor has a draft and an explicit retry action.
    if (cache.getQueryData(queryKey)) setMissingFor(endpoint);
    await onProfileMissing?.();
  }

  async function readProfile(signal: AbortSignal) {
    const reply = await ownedApiWithDeadline<unknown>(endpoint, signal).catch(async error => {
      await checkMissingProfile(error, signal);
      throw error;
    });
    const profile = verifiedProfile(reply, place);
    if (!profile) throw new Error("Profil non confirmé.");
    if (!signal.aborted) setMissingFor(current => current === endpoint ? null : current);
    return profile;
  }
  const result = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      // A background refetch cannot bypass the same-account session check.
      if (blockedRead.current?.endpoint === endpoint) throw blockedRead.current.error;
      try {
        return await readProfile(signal);
      } catch (error) {
        if (!signal.aborted && profileSessionRejected(error)) {
          blockedRead.current = { endpoint, error };
        }
        throw error;
      }
    },
    // Wait for the explicit catalogue check before reloading a missing profile.
    refetchOnWindowFocus: !missing,
    refetchOnReconnect: !missing,
    networkMode: "always",
    retry: false,
    gcTime: 0,
  });
  const denied = result.error instanceof QmapsRequestError && [401, 403, 409].includes(result.error.status);
  const rejectedWrite = refusedWrite?.endpoint === endpoint ? refusedWrite : null;
  const sessionRejected = profileSessionRejected(result.error) || rejectedWrite !== null;
  // A cached card or a previous account's read cannot confirm this heading.
  const verified = !sessionRejected && !missing && result.isSuccess && result.isFetchedAfterMount && !result.isFetching
    ? result.data : undefined;
  useEffect(() => {
    if (verified) onProfileVerified?.(verified);
  }, [verified, onProfileVerified]);

  if (!result.data && result.error instanceof QmapsRequestError && result.error.status === 404) return null;
  if (result.isPending) return <p>Chargement de la fiche à modifier…</p>;
  if (!sessionRejected && (!result.data || denied)) return <div className="space-y-2">
    <p role="alert">Impossible de charger le formulaire de modification.</p>
    {!denied && <Button type="button" variant="outline" disabled={result.isFetching}
      onClick={() => void result.refetch()}>Réessayer</Button>}
  </div>;
  return <>
    <ProfileEditor key={`${viewer}:${place}`} profile={result.data} viewer={viewer} refreshing={result.isFetching}
    failedRefresh={result.isError || missing} sessionRejected={sessionRejected} reload={async (signal, sessionVerified = false) => {
      if (missing && onProfileMissing) {
        const stillManaged = await onProfileMissing();
        if (!stillManaged || signal.aborted) return null;
      }
      if (sessionVerified && rejectedWrite) {
        // Keep passive refetches blocked while the explicitly verified read runs.
        const fresh = await readProfile(signal);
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
        if (!signal.aborted && profileSessionRejected(error)) {
          const refusal = { endpoint, error };
          blockedRead.current = refusal;
          setRefusedWrite(refusal);
          void cache.cancelQueries({ queryKey, exact: true });
        }
        if (!signal.aborted && error instanceof QmapsRequestError && error.status === 404) {
          // A profile read started before the refusal cannot restore access.
          await cache.cancelQueries({ queryKey, exact: true });
          await checkMissingProfile(error, signal);
        }
        if (changes.name === undefined && error instanceof QmapsRequestError &&
            error.status === 400 && error.message === "Champ invalide: name") {
          throw new Error("Cette version ne peut pas conserver le nom actuel. Votre brouillon est conservé.");
        }
        if (error instanceof QmapsRequestError && error.status < 500 && error.status !== 408) throw error;
        return null;
      }
      return verifiedProfile(reply, place);
    }} confirm={async (updated, signal) => {
      // A GET started during the save must not replace the freshly saved values.
      await cache.cancelQueries({ queryKey, exact: true });
      if (signal.aborted) return;
      cache.setQueryData(queryKey, updated);
      onSave?.(updated);
    }} />
    {showSubscription && !sessionRejected && !missing && result.isSuccess &&
      <OwnedBilling key={`billing:${viewer}:${place}`} viewer={viewer} place={place} />}
  </>;
}
