import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { splitAddressUnit, addressMoved, type AddressValues } from "@/lib/businessAddress";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { ownedApiWithDeadline, QmapsRequestError } from "@/lib/ownedApi";

// Section « adresse » (adresse, ville, province, code postal) de la fiche du
// propriétaire. Reprend les mécanismes d'OwnedPlaceProfile/Contact : brouillon,
// version attendue, conflit 409, reçu exact, relecture après réponse ambiguë et
// garde de session. Le serveur seul décide du retrait du repère ; cet écran ne
// fait qu'avertir. Une valeur héritée resoumise inchangée est préservée verbatim.
const PROVINCES = ["Alberta", "Colombie-Britannique", "Manitoba", "Nouveau-Brunswick", "Terre-Neuve-et-Labrador",
  "Nouvelle-Écosse", "Ontario", "Île-du-Prince-Édouard", "Québec", "Saskatchewan"];
export type OwnedAddress = AddressValues & { id: string; latitude: number | null; longitude: number | null };
type Revision = AddressValues;
type Fields = { address: string; address2: string; city: string; region: string; postal_code: string };
type Draft = Fields & { baseline: Revision };
const collapse = (value: string) => value.trim().replace(/\s+/g, " ");
const revision = ({ address, city, region, postal_code }: OwnedAddress): Revision => ({ address, city, region, postal_code });
const sameValues = (a: Revision, b: Revision) => a.address === b.address && a.city === b.city
  && a.region === b.region && a.postal_code === b.postal_code;
const fields = (c: Revision): Fields => {
  const [address, address2] = splitAddressUnit(c.address);
  return { address, address2, city: c.city ?? "", region: c.region ?? "Québec", postal_code: c.postal_code ?? "" };
};
const countCharacters = (text: string) => Array.from(text).length;
const uncertainReceipt = "Les modifications n’ont pas été confirmées. Votre brouillon est conservé.";
const revisionConflict = (error: unknown) => error instanceof QmapsRequestError && error.status === 409
  && error.message === "La fiche a changé depuis sa lecture";
const sessionRejectedError = (error: unknown): error is QmapsRequestError => error instanceof QmapsRequestError &&
  (error.status === 401 || (error.status === 409 && error.message === "Session modifiée"));

function verifiedAddress(value: unknown, place: string): OwnedAddress | null {
  if (!value || typeof value !== "object" || !("id" in value) || value.id !== place) return null;
  const record = value as Record<string, unknown>;
  for (const key of ["address", "city", "region", "postal_code"]) {
    if (!(key in record) || (record[key] !== null && typeof record[key] !== "string")) return null;
  }
  for (const key of ["latitude", "longitude"]) {
    if (!(key in record) || (record[key] !== null && typeof record[key] !== "number")) return null;
  }
  return {
    id: place,
    address: (record.address as string | null) ?? null,
    city: (record.city as string | null) ?? null,
    region: (record.region as string | null) ?? null,
    postal_code: (record.postal_code as string | null) ?? null,
    latitude: (record.latitude as number | null) ?? null,
    longitude: (record.longitude as number | null) ?? null,
  };
}

function AddressEditor({ address: current, viewer, refreshing, failedRefresh, sessionRejected, reload, save, confirm }: {
  address: OwnedAddress;
  viewer: string;
  refreshing: boolean;
  failedRefresh: boolean;
  sessionRejected: boolean;
  reload: (signal: AbortSignal, sessionVerified?: boolean) => Promise<OwnedAddress | null>;
  save: (next: Revision, expected: Revision, signal: AbortSignal) => Promise<OwnedAddress | null>;
  confirm: (address: OwnedAddress, signal: AbortSignal) => Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [awaitingRead, setAwaitingRead] = useState<Revision | null>(null);
  const [savedReceipt, setSavedReceipt] = useState<{ prior: OwnedAddress; verified: OwnedAddress } | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [accountChanged, setAccountChanged] = useState(false);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  const shown = savedReceipt?.prior === current ? savedReceipt.verified : current;
  useEffect(() => {
    if (savedReceipt && savedReceipt.prior !== current) {
      setSavedReceipt(c => c === savedReceipt ? null : c);
    }
  }, [current, savedReceipt]);
  const base = fields(shown);
  const form = draft ?? base;
  // Only fold/trim intentional edits; a field left as shown resubmits verbatim.
  const street = collapse(form.address);
  const suffix = collapse(form.address2);
  const combinedAddress = form.address === base.address && form.address2 === base.address2
    ? shown.address : (suffix ? `${street}, ${suffix}` : (street || null));
  const city = form.city === base.city ? shown.city : (collapse(form.city) || null);
  const region = form.region === base.region ? shown.region : (form.region.trim() || null);
  const postal = form.postal_code === base.postal_code ? shown.postal_code : (form.postal_code.trim() || null);
  const intended: Revision = { address: combinedAddress, city, region, postal_code: postal };

  const addressChanged = combinedAddress !== shown.address;
  const cityChanged = city !== shown.city;
  const missingRequired = (addressChanged && !street) || (cityChanged && city === null);
  const invalidLengths = (addressChanged && combinedAddress !== null && countCharacters(combinedAddress) > 300)
    || (cityChanged && city !== null && countCharacters(city) > 120)
    || (region !== shown.region && region !== null && countCharacters(region) > 80)
    || (postal !== shown.postal_code && postal !== null && countCharacters(postal) > 20);
  const conflict = draft !== null && !sameValues(draft.baseline, revision(shown));
  const willMove = addressMoved(intended, revision(shown));
  const clearsPin = willMove && (shown.latitude !== null || shown.longitude !== null);
  const canSave = draft !== null && !sameValues(intended, revision(shown)) && !conflict && !missingRequired
    && !invalidLengths && !busy && !refreshing && !failedRefresh && !awaitingRead && !sessionRejected && !accountChanged;

  function edit(next: Fields) {
    const unchanged = next.address === base.address && next.address2 === base.address2 && next.city === base.city
      && next.region === base.region && next.postal_code === base.postal_code;
    setDraft(unchanged ? null : { ...next, baseline: draft?.baseline ?? revision(shown) });
    setStatus(null);
  }
  const field = (key: keyof Fields, value: string) => edit({ ...form, [key]: value });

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
  async function saved(verified: OwnedAddress, signal: AbortSignal) {
    await confirm(verified, signal);
    if (signal.aborted) return;
    setSavedReceipt({ prior: current, verified });
    setDraft(null);
    setStatus({ ok: true, text: "Adresse enregistrée." });
  }
  async function reconcile(submitted: Revision, signal: AbortSignal, sessionVerified = false) {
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
          setAwaitingRead(intended);
          await reconcile(intended, signal);
        }
      } catch (error) {
        if (signal.aborted || sessionRejectedError(error)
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
        const account = await currentDirectoryAccount(signal);
        if (signal.aborted) return;
        if (account === null) { setSessionNotice("Reconnectez-vous au compte qui gère cette fiche, puis vérifiez votre connexion."); return; }
        if (typeof account !== "string" || !account) throw new Error("Session non confirmée");
        if (account !== viewer) {
          setDraft(null); setAwaitingRead(null); setSavedReceipt(null); setStatus(null); setAccountChanged(true); return;
        }
        if (awaitingRead) await reconcile(awaitingRead, signal, true);
        else await reload(signal, true);
      } catch {
        if (!signal.aborted) setSessionNotice("Impossible de vérifier la session.");
      }
    });
  }

  if (accountChanged) return <p role="alert">Le compte a changé. Ouvrez de nouveau la gestion de cette fiche.</p>;
  if (sessionRejected) return <section className="space-y-2" aria-label="Modifier mon adresse">
    <p role="alert">Vérifiez votre connexion avant de relire l’adresse.{draft && " Votre brouillon est conservé."}</p>
    {sessionNotice && <p role="alert">{sessionNotice}</p>}
    <Button type="button" variant="outline" disabled={busy || refreshing} onClick={verifySession}>Vérifier ma connexion</Button>
  </section>;
  return (
    <form className="space-y-3 rounded-xl border p-4" onSubmit={submit}>
      <h3 className="font-semibold">Adresse affichée</h3>
      <p className="text-sm text-muted-foreground">La nouvelle adresse ne reçoit pas de repère automatiquement.</p>
      <div className="space-y-1">
        <Label htmlFor="owned-address-line1">Adresse</Label>
        <Input id="owned-address-line1" value={form.address} disabled={busy || Boolean(awaitingRead)}
          onChange={e => field("address", e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="owned-address-line2">Adresse 2 (optionnel)</Label>
        <Input id="owned-address-line2" value={form.address2} placeholder="Ste 200" disabled={busy || Boolean(awaitingRead)}
          onChange={e => field("address2", e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="owned-address-city">Ville</Label>
        <Input id="owned-address-city" value={form.city} disabled={busy || Boolean(awaitingRead)}
          onChange={e => field("city", e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="owned-address-region">Province</Label>
        <select id="owned-address-region" value={form.region} disabled={busy || Boolean(awaitingRead)}
          className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
          onChange={e => field("region", e.target.value)}>
          {!PROVINCES.includes(form.region) && <option value={form.region}>{form.region}</option>}
          {PROVINCES.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor="owned-address-postal">Code postal</Label>
        <Input id="owned-address-postal" value={form.postal_code} maxLength={20} disabled={busy || Boolean(awaitingRead)}
          onChange={e => field("postal_code", e.target.value)} />
      </div>
      {missingRequired && draft !== null && <p role="alert">Indiquez l’adresse et la ville.</p>}
      {clearsPin && !conflict && <p role="status">L’ancien repère sera retiré de la carte.</p>}
      {awaitingRead && busy ? <p role="status">Vérification de l’enregistrement…</p> : failedRefresh || awaitingRead ? <div className="space-y-2">
        <p role="alert">Impossible de revérifier l’adresse.{draft && " Votre brouillon est conservé."}</p>
        <Button type="button" variant="outline" disabled={refreshing || busy} onClick={retry}>Réessayer</Button>
      </div> : conflict && <div className="space-y-2">
        <p role="alert">L’adresse a changé pendant votre modification. Copiez votre brouillon au besoin avant de charger la version actuelle.</p>
        <Button type="button" variant="outline" disabled={busy || refreshing} onClick={() => { setDraft(null); setStatus(null); }}>
          Charger la version actuelle
        </Button>
      </div>}
      <Button type="submit" disabled={!canSave}>Enregistrer l’adresse</Button>
      {status && !conflict && !failedRefresh && !awaitingRead && <p role={status.ok ? "status" : "alert"}>{status.text}</p>}
    </form>
  );
}

export default function OwnedPlaceAddress({ place, viewer, onAddressVerified, onSave, onAddressMissing }: {
  place: string;
  viewer: string;
  onAddressVerified?: (address: OwnedAddress) => void;
  onSave?: (address: OwnedAddress) => void;
  onAddressMissing?: () => Promise<boolean>;
}) {
  const cache = useQueryClient();
  const endpoint = `places/${encodeURIComponent(place)}/address?${new URLSearchParams({ account: viewer })}`;
  const queryKey = ["qmaps-owned-place-address", viewer, place] as const;
  const blockedRead = useRef<{ endpoint: string; error: QmapsRequestError } | null>(null);
  const [refusedWrite, setRefusedWrite] = useState<typeof blockedRead.current>(null);
  const [missingFor, setMissingFor] = useState<string | null>(null);
  const missing = missingFor === endpoint;

  async function checkMissingAddress(error: unknown, signal: AbortSignal) {
    // A first 404 can mean the older API never offered this optional section.
    if (signal.aborted || !(error instanceof QmapsRequestError) || error.status !== 404
      || !cache.getQueryData(queryKey)) return;
    setMissingFor(endpoint);
    await onAddressMissing?.();
  }

  async function readAddress(signal: AbortSignal) {
    const reply = await ownedApiWithDeadline<unknown>(endpoint, signal).catch(async error => {
      await checkMissingAddress(error, signal);
      throw error;
    });
    const address = verifiedAddress(reply, place);
    if (!address) throw new Error("Adresse non confirmée.");
    if (!signal.aborted) setMissingFor(current => current === endpoint ? null : current);
    return address;
  }
  const result = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      if (blockedRead.current?.endpoint === endpoint) throw blockedRead.current.error;
      try {
        return await readAddress(signal);
      } catch (error) {
        if (!signal.aborted && sessionRejectedError(error) && cache.getQueryData(queryKey)) {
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
  const rejectedWrite = refusedWrite?.endpoint === endpoint ? refusedWrite : null;
  const sessionRejected = sessionRejectedError(result.error) || rejectedWrite !== null;
  // Observe the existing exact read and the editor's confirmed receipt in the
  // same cache. Do not send an extra read or promote a pre-mount cache entry.
  const verified = !sessionRejected && !missing && result.isSuccess && result.isFetchedAfterMount && !result.isFetching
    ? result.data : undefined;
  useEffect(() => {
    if (verified) onAddressVerified?.(verified);
  }, [onAddressVerified, verified]);
  const denied = result.error instanceof QmapsRequestError && [401, 403, 409].includes(result.error.status);
  if (!result.data && result.error instanceof QmapsRequestError && result.error.status === 404) return null;
  if (result.isPending) return <p>Chargement de l’adresse à modifier…</p>;
  if (!result.data || (denied && !sessionRejected)) return <div className="space-y-2">
    <p role="alert">Impossible de charger le formulaire d’adresse.</p>
    {!denied && <Button type="button" variant="outline" disabled={result.isFetching}
      onClick={() => void result.refetch()}>Réessayer</Button>}
  </div>;
  return <AddressEditor key={`${viewer}:${place}`} address={result.data} viewer={viewer} refreshing={result.isFetching}
    failedRefresh={result.isError || missing} sessionRejected={sessionRejected} reload={async (signal, sessionVerified = false) => {
      if (missing && onAddressMissing) {
        const stillManaged = await onAddressMissing();
        if (!stillManaged || signal.aborted) return null;
      }
      if (sessionVerified && rejectedWrite) {
        // The authorized read runs independently while passive refetches stay blocked.
        const fresh = await readAddress(signal);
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
        if (!signal.aborted && sessionRejectedError(error)) {
          const refusal = { endpoint, error };
          blockedRead.current = refusal;
          setRefusedWrite(refusal);
          void cache.cancelQueries({ queryKey, exact: true });
        }
        if (!signal.aborted && error instanceof QmapsRequestError && error.status === 404) {
          // A read started before the transfer must not restore editing rights.
          await cache.cancelQueries({ queryKey, exact: true });
          await checkMissingAddress(error, signal);
        }
        if (error instanceof QmapsRequestError && error.status < 500 && error.status !== 408) throw error;
        return null;
      }
      return verifiedAddress(reply, place);
    }} confirm={async (updated, signal) => {
      // A GET started during the save must not replace the freshly saved address.
      await cache.cancelQueries({ queryKey, exact: true });
      if (signal.aborted) return;
      cache.setQueryData(queryKey, updated);
      onSave?.(updated);
    }} />;
}
