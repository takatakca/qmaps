import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { ownedApi, QmapsRequestError, withOwnedRequestDeadline } from "@/lib/ownedApi";

// Section « attributs » de la fiche du propriétaire : modes de paiement,
// langues parlées, accessibilité. Mêmes mécanismes que les autres sections
// (brouillon, version attendue par ensemble, conflit 409, reçu exact,
// relecture après réponse ambiguë, garde de session).
export const PAYMENT_METHODS = ["Espèces", "Débit", "Carte de crédit", "Apple Pay", "Google Pay", "Interac", "Paiement en ligne"];
export const LANGUAGES = ["Français", "Anglais", "Espagnol", "Arabe", "Autre"];
export const ACCESSIBILITY = ["Entrée accessible en fauteuil roulant", "Toilettes accessibles", "Stationnement accessible", "Entrée sans marches", "Service en bordure de trottoir"];
const GROUPS: { key: AttrKey; title: string; options: string[] }[] = [
  { key: "payment_methods", title: "Modes de paiement", options: PAYMENT_METHODS },
  { key: "languages", title: "Langues parlées", options: LANGUAGES },
  { key: "accessibility", title: "Accessibilité", options: ACCESSIBILITY },
];
type AttrKey = "payment_methods" | "languages" | "accessibility";
type AttributeList = (string | null)[];
type OwnedAttributes = { id: string } & Record<AttrKey, AttributeList>;
const selectedOptions = (input: AttributeList, allowed: string[]): string[] => {
  const chosen = new Set(input);
  return allowed.filter(o => chosen.has(o));
};
const canonical = (a: OwnedAttributes) => JSON.stringify(GROUPS.map(({ key }) => {
  const values = new Set(a[key]);
  const hasNull = values.delete(null);
  return [[...values].sort(), hasNull];
}));
const uncertainReceipt = "Les attributs n’ont pas été entièrement confirmés. Votre saisie est conservée.";
const revisionConflict = (error: unknown) => error instanceof QmapsRequestError && error.status === 409
  && error.message === "La fiche a changé depuis sa lecture";
const sessionRejectedError = (error: unknown): error is QmapsRequestError => error instanceof QmapsRequestError &&
  (error.status === 401 || (error.status === 409 && error.message === "Session modifiée"));

function verifiedAttributes(value: unknown, place: string): OwnedAttributes | null {
  if (!value || typeof value !== "object" || (value as { id?: unknown }).id !== place) return null;
  const out = { id: place } as OwnedAttributes;
  for (const g of GROUPS) {
    const list = (value as Record<string, unknown>)[g.key];
    if (!Array.isArray(list) || list.some(item => item !== null && typeof item !== "string")) return null;
    out[g.key] = list;
  }
  return out;
}

function AttributesEditor({ loaded, viewer, refreshing, failedRefresh, sessionRejected, reload, save, confirm }: {
  loaded: OwnedAttributes;
  viewer: string;
  refreshing: boolean;
  failedRefresh: boolean;
  sessionRejected: boolean;
  reload: (sessionVerified?: boolean) => Promise<OwnedAttributes | null>;
  save: (next: OwnedAttributes, expected: OwnedAttributes) => Promise<OwnedAttributes | null>;
  confirm: (a: OwnedAttributes) => Promise<void>;
}) {
  const storedCanonical = useMemo(() => canonical(loaded), [loaded]);
  const [draft, setDraft] = useState<{ value: OwnedAttributes; baseline: string } | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [awaitingRead, setAwaitingRead] = useState<OwnedAttributes | null>(null);
  const [savedReceipt, setSavedReceipt] = useState<{ prior: OwnedAttributes; verified: OwnedAttributes } | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [accountChanged, setAccountChanged] = useState(false);
  const sessionRead = useRef<AbortController | null>(null);
  useEffect(() => () => sessionRead.current?.abort(), []);
  const saving = useRef(false);
  const shown = savedReceipt?.prior === loaded ? savedReceipt.verified : loaded;
  useEffect(() => {
    if (savedReceipt && savedReceipt.prior !== loaded) setSavedReceipt(c => c === savedReceipt ? null : c);
  }, [loaded, savedReceipt]);
  const value = draft?.value ?? shown;
  const conflict = draft !== null && draft.baseline !== storedCanonical;
  const dirty = draft !== null && canonical(value) !== storedCanonical;
  const canSave = dirty && !conflict && !busy && !refreshing && !failedRefresh && !awaitingRead
    && !sessionRejected && !accountChanged;

  function toggle(key: AttrKey, option: string) {
    const current = value[key];
    const next = current.includes(option) ? current.filter(v => v !== option) : [...current, option];
    const candidate: OwnedAttributes = { ...value, [key]: next };
    setDraft(canonical(candidate) === storedCanonical ? null : { value: candidate, baseline: draft?.baseline ?? storedCanonical });
    setStatus(null);
  }
  async function run(work: () => Promise<void>) {
    if (saving.current) return;
    saving.current = true; setBusy(true);
    try { await work(); } finally { saving.current = false; setBusy(false); }
  }
  async function saved(verified: OwnedAttributes) {
    await confirm(verified);
    setSavedReceipt({ prior: loaded, verified });
    setDraft(null);
    setStatus({ ok: true, text: "Attributs enregistrés." });
  }
  async function reconcile(submitted: OwnedAttributes, verifiedSession?: AbortSignal) {
    const actual = await reload(Boolean(verifiedSession));
    if (!actual || verifiedSession?.aborted) return;
    setAwaitingRead(null);
    if (canonical(actual) === canonical(submitted)) await saved(actual);
    else setStatus({ ok: false, text: uncertainReceipt });
  }
  async function submit() {
    if (!draft || !canSave) return;
    const submitted = { ...value };
    await run(async () => {
      setStatus(null);
      try {
        const receipt = await save(submitted, shown);
        if (receipt && canonical(receipt) === canonical(submitted)) await saved(receipt);
        else { setAwaitingRead(submitted); await reconcile(submitted); }
      } catch (error) {
        if (revisionConflict(error)) await reload();
        setStatus({ ok: false, text: error instanceof Error ? error.message : "Modifications non enregistrées." });
      }
    });
  }
  function retry() { void run(async () => { if (awaitingRead) await reconcile(awaitingRead); else await reload(); }); }
  function verifySession() {
    if (saving.current || !sessionRejected || accountChanged) return;
    const controller = new AbortController();
    sessionRead.current = controller;
    void run(async () => {
      setSessionNotice(null);
      try {
        const account = await currentDirectoryAccount(controller.signal);
        if (controller.signal.aborted) return;
        if (account === null) { setSessionNotice("Reconnectez-vous au compte qui gère cette fiche, puis vérifiez votre connexion."); return; }
        if (typeof account !== "string" || !account) throw new Error("Session non confirmée");
        if (account !== viewer) { setDraft(null); setAwaitingRead(null); setSavedReceipt(null); setStatus(null); setAccountChanged(true); return; }
        if (awaitingRead) await reconcile(awaitingRead, controller.signal); else await reload(true);
      } catch {
        if (!controller.signal.aborted) setSessionNotice("Impossible de vérifier la session.");
      } finally { sessionRead.current = null; }
    });
  }

  if (accountChanged) return <p role="alert">Le compte a changé. Ouvrez de nouveau la gestion de cette fiche.</p>;
  if (sessionRejected) return <section className="space-y-2" aria-label="Modifier mes attributs">
    <p role="alert">Vérifiez votre connexion avant de relire les attributs.{draft && " Votre saisie est conservée."}</p>
    {sessionNotice && <p role="alert">{sessionNotice}</p>}
    <Button type="button" variant="outline" disabled={busy || refreshing} onClick={verifySession}>Vérifier ma connexion</Button>
  </section>;
  const disabled = busy || Boolean(awaitingRead);
  return (
    <section className="space-y-4 rounded-xl border p-4" aria-label="Modifier mes attributs">
      <h3 className="font-semibold">Paiements, langues, accessibilité</h3>
      {GROUPS.map(group => (
        <fieldset key={group.key} className="space-y-2">
          <legend className="text-sm font-medium">{group.title}</legend>
          <div className="flex flex-wrap gap-2">
            {group.options.map(opt => {
              const on = value[group.key].includes(opt);
              return <button key={opt} type="button" aria-pressed={on} disabled={disabled}
                onClick={() => toggle(group.key, opt)}
                className={`rounded-full border px-3 py-1 text-sm ${on ? "bg-primary text-primary-foreground" : ""}`}>{opt}</button>;
            })}
          </div>
        </fieldset>
      ))}
      {awaitingRead && busy ? <p role="status">Vérification de l’enregistrement…</p> : failedRefresh || awaitingRead ? <div className="space-y-2">
        <p role="alert">Impossible de revérifier les attributs.{draft && " Votre saisie est conservée."}</p>
        <Button type="button" variant="outline" disabled={refreshing || busy} onClick={retry}>Réessayer</Button>
      </div> : conflict && <div className="space-y-2">
        <p role="alert">Les attributs ont changé pendant votre modification. Notez votre saisie au besoin avant de charger la version actuelle.</p>
        <Button type="button" variant="outline" disabled={busy || refreshing} onClick={() => { setDraft(null); setStatus(null); }}>Charger la version actuelle</Button>
      </div>}
      <Button type="button" disabled={!canSave} onClick={submit}>Enregistrer les attributs</Button>
      {status && !conflict && !failedRefresh && !awaitingRead && <p role={status.ok ? "status" : "alert"}>{status.text}</p>}
    </section>
  );
}

export default function OwnedPlaceAttributes({ place, viewer, onSave }: {
  place: string;
  viewer: string;
  onSave?: (a: OwnedAttributes) => void;
}) {
  const cache = useQueryClient();
  const endpoint = `places/${encodeURIComponent(place)}/attributes?${new URLSearchParams({ account: viewer })}`;
  const queryKey = ["qmaps-owned-place-attributes", viewer, place] as const;
  const blockedRead = useRef<{ endpoint: string; error: QmapsRequestError } | null>(null);
  const result = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      if (blockedRead.current?.endpoint === endpoint) throw blockedRead.current.error;
      try {
        const value = await withOwnedRequestDeadline(signal, bounded => ownedApi<unknown>(endpoint, "GET", undefined, bounded));
        const loaded = verifiedAttributes(value, place);
        if (!loaded) throw new Error("Attributs non confirmés.");
        return loaded;
      } catch (error) {
        if (!signal.aborted && sessionRejectedError(error) && cache.getQueryData(queryKey)) {
          blockedRead.current = { endpoint, error };
        }
        throw error;
      }
    },
    retry: false,
    gcTime: 0,
  });
  const denied = result.error instanceof QmapsRequestError && [401, 403, 404, 409].includes(result.error.status);
  const sessionRejected = sessionRejectedError(result.error);
  if (result.error instanceof QmapsRequestError && result.error.status === 404) return null;
  if (result.isPending) return <p>Chargement des attributs à modifier…</p>;
  if (!result.data || (denied && !sessionRejected)) return <div className="space-y-2">
    <p role="alert">Impossible de charger les attributs.</p>
    {!denied && <Button type="button" variant="outline" disabled={result.isFetching} onClick={() => void result.refetch()}>Réessayer</Button>}
  </div>;
  return <AttributesEditor key={`${viewer}:${place}`} loaded={result.data} viewer={viewer} refreshing={result.isFetching}
    failedRefresh={result.isError} sessionRejected={sessionRejected} reload={async (sessionVerified = false) => {
      if (sessionVerified && blockedRead.current?.endpoint === endpoint) blockedRead.current = null;
      const fresh = await result.refetch();
      return fresh.isSuccess ? fresh.data : null;
    }} save={async (next, expected) => {
      let reply: unknown;
      try {
        // Only the offered options are editable. The exact baseline also
        // carries older values for the version check and receipt comparison.
        reply = await withOwnedRequestDeadline(undefined, signal => ownedApi<unknown>(endpoint, "PUT", {
          payment_methods: selectedOptions(next.payment_methods, PAYMENT_METHODS),
          languages: selectedOptions(next.languages, LANGUAGES),
          accessibility: selectedOptions(next.accessibility, ACCESSIBILITY),
          expected: { payment_methods: expected.payment_methods, languages: expected.languages, accessibility: expected.accessibility },
        }, signal));
      } catch (error) {
        if (error instanceof QmapsRequestError && error.status < 500 && error.status !== 408) throw error;
        return null;
      }
      return verifiedAttributes(reply, place);
    }} confirm={async (updated) => {
      await cache.cancelQueries({ queryKey, exact: true });
      cache.setQueryData(queryKey, updated);
      onSave?.(updated);
    }} />;
}
