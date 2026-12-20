import { replaceEqualDeep, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  ALL_GROUPS, BOOLEAN_GROUPS, CHOICE_GROUPS, emptyAttributes, parseAttributes, sanitizeAttributes, toLegacyAmenities,
  type StructuredAttributes,
} from "@/lib/businessAttributes";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { ownedApi, QmapsRequestError, withOwnedRequestDeadline } from "@/lib/ownedApi";

// Section « commodités » de la fiche du propriétaire. Édite boolean/single/multi
// avec les mêmes mécanismes que les autres sections (brouillon, version attendue,
// conflit 409, reçu exact, relecture après réponse ambiguë, garde de session).
// La version contient la projection brute et le tableau utilisé en repli.
type AmenityProjection = {
  boolean: Record<string, boolean>;
  single: Record<string, string>;
  multi: Record<string, string[]>;
  legacyAmenities?: (string | null)[] | null;
};
type OwnedAmenities = { id: string; attributes: StructuredAttributes; expected: AmenityProjection };
const canonical = (a: StructuredAttributes) => JSON.stringify([...new Set(toLegacyAmenities(sanitizeAttributes(a)))]);
const cloneAttrs = (a: StructuredAttributes): StructuredAttributes =>
  ({ boolean: { ...a.boolean }, single: { ...a.single }, multi: Object.fromEntries(Object.entries(a.multi).map(([k, v]) => [k, [...v]])) });
const uncertainReceipt = "Les commodités n’ont pas été entièrement confirmées. Votre saisie est conservée.";
const revisionConflict = (error: unknown) => error instanceof QmapsRequestError && error.status === 409
  && error.message === "La fiche a changé depuis sa lecture";
const sessionRejectedError = (error: unknown): error is QmapsRequestError => error instanceof QmapsRequestError &&
  (error.status === 401 || (error.status === 409 && error.message === "Session modifiée"));

function verifiedAmenities(value: unknown, place: string): OwnedAmenities | null {
  if (!value || typeof value !== "object" || (value as { id?: unknown }).id !== place) return null;
  const attrsRaw = (value as { attributes?: unknown }).attributes;
  const expectedRaw = (value as { expected?: unknown }).expected;
  if (!attrsRaw || typeof attrsRaw !== "object" || !expectedRaw || typeof expectedRaw !== "object") return null;
  const attributes = parseAttributes({ attributes: attrsRaw });
  const { boolean = {}, single = {}, multi = {}, legacyAmenities } = expectedRaw as AmenityProjection;
  if (legacyAmenities !== undefined && legacyAmenities !== null &&
      (!Array.isArray(legacyAmenities) || !legacyAmenities.every(value => value === null || typeof value === "string"))) return null;
  const expected: AmenityProjection = {
    boolean: boolean ?? {}, single: single ?? {}, multi: multi ?? {},
    ...(legacyAmenities === undefined ? {} : { legacyAmenities }),
  };
  return { id: place, attributes, expected };
}

function AmenitiesEditor({ loaded, viewer, refreshing, failedRefresh, sessionRejected, reload, save, confirm }: {
  loaded: OwnedAmenities;
  viewer: string;
  refreshing: boolean;
  failedRefresh: boolean;
  sessionRejected: boolean;
  reload: (sessionVerified?: boolean) => Promise<OwnedAmenities | null>;
  save: (attrs: StructuredAttributes, expected: AmenityProjection) => Promise<OwnedAmenities | null>;
  confirm: (a: OwnedAmenities) => Promise<void>;
}) {
  const storedCanonical = useMemo(() => canonical(loaded.attributes), [loaded.attributes]);
  const [draft, setDraft] = useState<{ attrs: StructuredAttributes; baseline: AmenityProjection } | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [awaitingRead, setAwaitingRead] = useState<StructuredAttributes | null>(null);
  const [savedReceipt, setSavedReceipt] = useState<{ prior: OwnedAmenities; verified: OwnedAmenities } | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [accountChanged, setAccountChanged] = useState(false);
  const sessionRead = useRef<AbortController | null>(null);
  useEffect(() => () => sessionRead.current?.abort(), []);
  const saving = useRef(false);
  const shown = savedReceipt?.prior === loaded ? savedReceipt.verified : loaded;
  useEffect(() => {
    if (savedReceipt && savedReceipt.prior !== loaded) setSavedReceipt(c => c === savedReceipt ? null : c);
  }, [loaded, savedReceipt]);
  const attrs = draft?.attrs ?? shown.attributes;
  // The visible choices are normalized. Compare the full stored revision so
  // a background read cannot silently rebase the draft over a legacy edit.
  const conflict = draft !== null && replaceEqualDeep(draft.baseline, shown.expected) !== draft.baseline;
  const dirty = draft !== null && canonical(attrs) !== storedCanonical;
  const canSave = dirty && !conflict && !busy && !refreshing && !failedRefresh && !awaitingRead
    && !sessionRejected && !accountChanged;

  function mutate(fn: (a: StructuredAttributes) => void) {
    const next = cloneAttrs(attrs);
    fn(next);
    setDraft(canonical(next) === storedCanonical ? null : { attrs: next, baseline: draft?.baseline ?? shown.expected });
    setStatus(null);
  }
  const toggleBoolean = (key: string, on: boolean) => mutate(a => { if (on) a.boolean[key] = true; else delete a.boolean[key]; });
  const setSingle = (id: string, value: string) => mutate(a => { if (value) a.single[id] = value; else delete a.single[id]; });
  const toggleMulti = (id: string, value: string) => mutate(a => {
    const cur = a.multi[id] ?? [];
    const next = cur.includes(value) ? cur.filter(v => v !== value) : [...cur, value];
    if (next.length) a.multi[id] = next; else delete a.multi[id];
  });

  async function run(work: () => Promise<void>) {
    if (saving.current) return;
    saving.current = true; setBusy(true);
    try { await work(); } finally { saving.current = false; setBusy(false); }
  }
  async function saved(verified: OwnedAmenities) {
    await confirm(verified);
    setSavedReceipt({ prior: loaded, verified });
    setDraft(null);
    setStatus({ ok: true, text: "Commodités enregistrées." });
  }
  async function reconcile(submitted: StructuredAttributes, verifiedSession?: AbortSignal) {
    const actual = await reload(Boolean(verifiedSession));
    if (!actual || verifiedSession?.aborted) return;
    setAwaitingRead(null);
    if (canonical(actual.attributes) === canonical(submitted)) await saved(actual);
    else setStatus({ ok: false, text: uncertainReceipt });
  }
  async function submit() {
    if (!draft || !canSave) return;
    const submitted = cloneAttrs(attrs);
    const { baseline } = draft;
    await run(async () => {
      setStatus(null);
      try {
        const receipt = await save(submitted, baseline);
        if (receipt && canonical(receipt.attributes) === canonical(submitted)) await saved(receipt);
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
        const account = await withOwnedRequestDeadline(controller.signal, currentDirectoryAccount);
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
  if (sessionRejected) return <section className="space-y-2" aria-label="Modifier mes commodités">
    <p role="alert">Vérifiez votre connexion avant de relire les commodités.{draft && " Votre saisie est conservée."}</p>
    {sessionNotice && <p role="alert">{sessionNotice}</p>}
    <Button type="button" variant="outline" disabled={busy || refreshing} onClick={verifySession}>Vérifier ma connexion</Button>
  </section>;
  const disabled = busy || Boolean(awaitingRead);
  return (
    <section className="space-y-4 rounded-xl border p-4" aria-label="Modifier mes commodités">
      <h3 className="font-semibold">Commodités</h3>
      {BOOLEAN_GROUPS.map(group => (
        <fieldset key={group.id} className="space-y-1">
          <legend className="text-sm font-medium">{group.title}</legend>
          {group.options.map(opt => (
            <label key={opt.key} className="flex items-center justify-between py-1 text-sm">
              <span>{opt.label}</span>
              <Switch checked={Boolean(attrs.boolean[opt.key])} disabled={disabled}
                aria-label={opt.label} onCheckedChange={(c) => toggleBoolean(opt.key, c)} />
            </label>
          ))}
        </fieldset>
      ))}
      {CHOICE_GROUPS.map(group => (
        <fieldset key={group.id} className="space-y-1">
          <legend className="text-sm font-medium">{group.title}</legend>
          {group.kind === "single" ? (
            <select value={attrs.single[group.id] ?? ""} disabled={disabled} aria-label={group.title}
              className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
              onChange={e => setSingle(group.id, e.target.value)}>
              <option value="">— Non précisé —</option>
              {group.options.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select>
          ) : (
            <div className="flex flex-wrap gap-2">
              {group.options.map(o => {
                const on = (attrs.multi[group.id] ?? []).includes(o.key);
                return <button key={o.key} type="button" aria-pressed={on} disabled={disabled}
                  onClick={() => toggleMulti(group.id, o.key)}
                  className={`rounded-full border px-3 py-1 text-sm ${on ? "bg-primary text-primary-foreground" : ""}`}>{o.label}</button>;
              })}
            </div>
          )}
        </fieldset>
      ))}
      {awaitingRead && busy ? <p role="status">Vérification de l’enregistrement…</p> : failedRefresh || awaitingRead ? <div className="space-y-2">
        <p role="alert">Impossible de revérifier les commodités.{draft && " Votre saisie est conservée."}</p>
        <Button type="button" variant="outline" disabled={refreshing || busy} onClick={retry}>Réessayer</Button>
      </div> : conflict && <div className="space-y-2">
        <p role="alert">Les commodités ont changé pendant votre modification. Notez votre saisie au besoin avant de charger la version actuelle.</p>
        <Button type="button" variant="outline" disabled={busy || refreshing} onClick={() => { setDraft(null); setStatus(null); }}>Charger la version actuelle</Button>
      </div>}
      <Button type="button" disabled={!canSave} onClick={submit}>Enregistrer les commodités</Button>
      {status && !conflict && !failedRefresh && !awaitingRead && <p role={status.ok ? "status" : "alert"}>{status.text}</p>}
      <span className="sr-only" data-group-count>{ALL_GROUPS.length}</span>
    </section>
  );
}

export default function OwnedPlaceAmenities({ place, viewer, onSave }: {
  place: string;
  viewer: string;
  onSave?: (a: OwnedAmenities) => void;
}) {
  const cache = useQueryClient();
  const endpoint = `places/${encodeURIComponent(place)}/amenities?${new URLSearchParams({ account: viewer })}`;
  const queryKey = ["qmaps-owned-place-amenities", viewer, place] as const;
  const blockedRead = useRef<{ endpoint: string; error: QmapsRequestError } | null>(null);
  const result = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      if (blockedRead.current?.endpoint === endpoint) throw blockedRead.current.error;
      try {
        const loaded = verifiedAmenities(await withOwnedRequestDeadline(signal,
          bounded => ownedApi<unknown>(endpoint, "GET", undefined, bounded),
        ), place);
        if (!loaded) throw new Error("Commodités non confirmées.");
        return loaded;
      } catch (error) {
        if (!signal.aborted && sessionRejectedError(error) && cache.getQueryData(queryKey)) {
          blockedRead.current = { endpoint, error };
        }
        throw error;
      }
    },
    networkMode: "always",
    retry: false,
    gcTime: 0,
  });
  const denied = result.error instanceof QmapsRequestError && [401, 403, 404, 409].includes(result.error.status);
  const sessionRejected = sessionRejectedError(result.error);
  if (result.error instanceof QmapsRequestError && result.error.status === 404) return null;
  if (result.isPending) return <p>Chargement des commodités à modifier…</p>;
  if (!result.data || (denied && !sessionRejected)) return <div className="space-y-2">
    <p role="alert">Impossible de charger les commodités.</p>
    {!denied && <Button type="button" variant="outline" disabled={result.isFetching} onClick={() => void result.refetch()}>Réessayer</Button>}
  </div>;
  return <AmenitiesEditor key={`${viewer}:${place}`} loaded={result.data} viewer={viewer} refreshing={result.isFetching}
    failedRefresh={result.isError} sessionRejected={sessionRejected} reload={async (sessionVerified = false) => {
      if (sessionVerified && blockedRead.current?.endpoint === endpoint) blockedRead.current = null;
      const fresh = await result.refetch();
      return fresh.isSuccess ? fresh.data : null;
    }} save={async (attributes, expected) => {
      let reply: unknown;
      try {
        reply = await withOwnedRequestDeadline(undefined,
          signal => ownedApi<unknown>(endpoint, "PUT", { attributes, expected }, signal),
        );
      } catch (error) {
        if (error instanceof QmapsRequestError && error.status < 500 && error.status !== 408) throw error;
        return null;
      }
      return verifiedAmenities(reply, place);
    }} confirm={async (updated) => {
      await cache.cancelQueries({ queryKey, exact: true });
      cache.setQueryData(queryKey, updated);
      onSave?.(updated);
    }} />;
}
