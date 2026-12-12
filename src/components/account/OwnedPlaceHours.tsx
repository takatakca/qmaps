import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  DAYS, DAY_LABELS_FR, defaultWeeklyHours, formatDayHours, isValidBlock, parseWeeklyHours, summarizeWeeklyHours,
  type DayKey, type WeeklyHours,
} from "@/lib/businessHours";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

// Section « horaires » de la fiche du propriétaire. Mêmes mécanismes que les
// autres sections (brouillon, version attendue, conflit 409, reçu exact,
// relecture après réponse ambiguë, garde de session). La version attendue
// envoyée est le hours_json brut lu (comparé en jsonb côté serveur) ; la
// semaine éditée est validée et canonisée par le serveur.
type OwnedHours = { id: string; hours_json: unknown; hours: string | null };
const canonical = (week: WeeklyHours | null | undefined) => JSON.stringify(parseWeeklyHours(week) ?? null);
// PostgreSQL can reorder object keys. Only a canonical write receipt may
// omit an empty optional note, while the optimistic revision stays exact.
function orderedHoursJson(week: unknown, omitNullDayNote = false) {
  const fields = week && typeof week === "object" ? week as Record<string, unknown> : {};
  const days = new Set(omitNullDayNote ? DAYS.map(day => fields[day]) : []);
  return JSON.stringify(week, (_key, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const keys = Object.keys(value).sort();
    const optionalNote = days.has(value) && value.note === null;
    return Object.fromEntries(keys.filter(key => !optionalNote || key !== "note").map(key => [key, value[key]]));
  });
}
const matchesSavedHours = (receipt: OwnedHours, week: WeeklyHours) =>
  orderedHoursJson(receipt.hours_json, true) === orderedHoursJson(week, true) && receipt.hours === summarizeWeeklyHours(week);
const cloneWeek = (week: WeeklyHours): WeeklyHours =>
  DAYS.reduce((acc, d) => { acc[d] = { closed: week[d].closed, blocks: week[d].blocks.map(b => ({ ...b })), note: week[d].note ?? null }; return acc; }, {} as WeeklyHours);
const allBlocksValid = (week: WeeklyHours) => DAYS.every(d => week[d].closed || (week[d].blocks.length > 0 && week[d].blocks.every(isValidBlock)));
const uncertainReceipt = "Les heures n’ont pas été entièrement confirmées. Votre saisie est conservée.";
const revisionConflict = (error: unknown) => error instanceof QmapsRequestError && error.status === 409
  && error.message === "La fiche a changé depuis sa lecture";
const sessionRejectedError = (error: unknown): error is QmapsRequestError => error instanceof QmapsRequestError &&
  (error.status === 401 || (error.status === 409 && error.message === "Session modifiée"));

function verifiedHours(value: unknown, place: string): OwnedHours | null {
  if (!value || typeof value !== "object" || (value as { id?: unknown }).id !== place) return null;
  const hours = (value as { hours?: unknown }).hours;
  if (hours !== null && typeof hours !== "string") return null;
  return { id: place, hours_json: (value as { hours_json?: unknown }).hours_json ?? null, hours: (hours as string | null) ?? null };
}

function HoursEditor({ loaded, viewer, refreshing, failedRefresh, sessionRejected, reload, save, confirm }: {
  loaded: OwnedHours;
  viewer: string;
  refreshing: boolean;
  failedRefresh: boolean;
  sessionRejected: boolean;
  reload: (sessionVerified?: boolean) => Promise<OwnedHours | null>;
  save: (week: WeeklyHours, expected: unknown) => Promise<OwnedHours | null>;
  confirm: (hours: OwnedHours) => Promise<void>;
}) {
  const { storedWeek, needsSummaryRepair } = useMemo(() => {
    const parsed = parseWeeklyHours(loaded.hours_json);
    return {
      storedWeek: parsed ?? defaultWeeklyHours(),
      needsSummaryRepair: parsed !== null && orderedHoursJson(parsed, true) === orderedHoursJson(loaded.hours_json, true) &&
        DAYS.every(day => {
          const { blocks, note } = parsed[day];
          return blocks.length <= 2 && (note == null || (note.length <= 300 && !/\p{Cc}/u.test(note)));
        }) && loaded.hours !== summarizeWeeklyHours(parsed),
    };
  }, [loaded.hours_json, loaded.hours]);
  const storedCanonical = useMemo(() => canonical(storedWeek), [storedWeek]);
  const [draft, setDraft] = useState<{ week: WeeklyHours; baseline: unknown } | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [awaitingRead, setAwaitingRead] = useState<WeeklyHours | null>(null);
  const [savedReceipt, setSavedReceipt] = useState<{ prior: OwnedHours; verified: OwnedHours } | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [accountChanged, setAccountChanged] = useState(false);
  const sessionRead = useRef<AbortController | null>(null);
  useEffect(() => () => sessionRead.current?.abort(), []);
  const saving = useRef(false);
  const shown = savedReceipt?.prior === loaded ? savedReceipt.verified : loaded;
  useEffect(() => {
    if (savedReceipt && savedReceipt.prior !== loaded) setSavedReceipt(c => c === savedReceipt ? null : c);
  }, [loaded, savedReceipt]);
  const week = draft?.week ?? storedWeek;
  const conflict = draft !== null && orderedHoursJson(draft.baseline) !== orderedHoursJson(loaded.hours_json);
  const dirty = draft !== null && canonical(week) !== storedCanonical;
  const valid = allBlocksValid(week);
  const canSave = (dirty || needsSummaryRepair) && valid && !conflict && !busy && !refreshing && !failedRefresh && !awaitingRead
    && !sessionRejected && !accountChanged;

  function mutate(fn: (w: WeeklyHours) => void) {
    const next = cloneWeek(week);
    fn(next);
    setDraft(canonical(next) === storedCanonical ? null : { week: next, baseline: draft ? draft.baseline : loaded.hours_json });
    setStatus(null);
  }
  const toggleClosed = (d: DayKey, closed: boolean) => mutate(w => {
    w[d] = closed ? { ...w[d], closed: true, blocks: [] }
      : { ...w[d], closed: false, blocks: w[d].blocks.length ? w[d].blocks : [{ open: "09:00", close: "17:00" }] };
  });
  const setBlock = (d: DayKey, i: number, patch: Partial<{ open: string; close: string }>) =>
    mutate(w => { w[d].blocks[i] = { ...w[d].blocks[i], ...patch }; });
  const addBlock = (d: DayKey) => mutate(w => { if (w[d].blocks.length < 2) { w[d].closed = false; w[d].blocks.push({ open: "09:00", close: "17:00" }); } });
  const removeBlock = (d: DayKey, i: number) => mutate(w => {
    w[d].blocks = w[d].blocks.filter((_, idx) => idx !== i);
    if (w[d].blocks.length === 0) w[d].closed = true;
  });

  async function run(work: () => Promise<void>) {
    if (saving.current) return;
    saving.current = true; setBusy(true);
    try { await work(); } finally { saving.current = false; setBusy(false); }
  }
  async function saved(verified: OwnedHours) {
    await confirm(verified);
    setSavedReceipt({ prior: loaded, verified });
    setDraft(null);
    setStatus({ ok: true, text: "Heures enregistrées." });
  }
  async function reconcile(submitted: WeeklyHours, verifiedSession?: AbortSignal) {
    const actual = await reload(Boolean(verifiedSession));
    if (!actual || verifiedSession?.aborted) return;
    setAwaitingRead(null);
    if (matchesSavedHours(actual, submitted)) await saved(actual);
    else setStatus({ ok: false, text: uncertainReceipt });
  }
  async function submit() {
    if (!canSave) return;
    const submitted = cloneWeek(week);
    await run(async () => {
      setStatus(null);
      try {
        const receipt = await save(submitted, draft ? draft.baseline : loaded.hours_json);
        if (receipt && matchesSavedHours(receipt, submitted)) await saved(receipt);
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
  if (sessionRejected) return <section className="space-y-2" aria-label="Modifier mes heures">
    <p role="alert">Vérifiez votre connexion avant de relire les heures.{draft && " Votre saisie est conservée."}</p>
    {sessionNotice && <p role="alert">{sessionNotice}</p>}
    <Button type="button" variant="outline" disabled={busy || refreshing} onClick={verifySession}>Vérifier ma connexion</Button>
  </section>;
  const disabled = busy || Boolean(awaitingRead);
  return (
    <section className="space-y-4 rounded-xl border p-4" aria-label="Modifier mes heures">
      <h3 className="font-semibold">Heures d’ouverture</h3>
      {DAYS.map(d => {
        const day = week[d];
        return <div key={d} className="border-b pb-3 last:border-0">
          <div className="flex items-center justify-between">
            <span className="font-medium">{DAY_LABELS_FR[d]}</span>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">{day.closed ? "Fermé" : "Ouvert"}
              <Switch checked={!day.closed} disabled={disabled} onCheckedChange={(c) => toggleClosed(d, !c)} /></label>
          </div>
          {day.closed ? <p className="text-xs text-muted-foreground mt-1">Fermé toute la journée</p> : <div className="mt-2 space-y-2">
            {day.blocks.map((b, i) => <div key={i} className="flex items-end gap-2">
              <div className="flex-1">
                <label htmlFor={`h-${d}-${i}-o`} className="text-[11px] text-muted-foreground">De</label>
                <Input id={`h-${d}-${i}-o`} type="time" step={60} value={b.open} disabled={disabled}
                  aria-label={`Ouverture ${DAY_LABELS_FR[d]}, plage ${i + 1}`} onChange={e => setBlock(d, i, { open: e.target.value })} />
              </div>
              <div className="flex-1">
                <label htmlFor={`h-${d}-${i}-c`} className="text-[11px] text-muted-foreground">À{b.open && b.close && b.close < b.open ? " (lendemain)" : ""}</label>
                <Input id={`h-${d}-${i}-c`} type="time" step={60} value={b.close} disabled={disabled}
                  aria-label={`Fermeture ${DAY_LABELS_FR[d]}, plage ${i + 1}`} onChange={e => setBlock(d, i, { close: e.target.value })} />
              </div>
              {day.blocks.length > 1 && <button type="button" aria-label="Retirer la plage" disabled={disabled}
                className="p-2 text-muted-foreground hover:text-destructive" onClick={() => removeBlock(d, i)}>✕</button>}
            </div>)}
            {day.blocks.length < 2 && <button type="button" disabled={disabled} className="text-xs text-primary font-medium" onClick={() => addBlock(d)}>+ Ajouter une plage</button>}
            <p className="text-[11px] text-muted-foreground">{formatDayHours(day)}</p>
          </div>}
        </div>;
      })}
      {!valid && <p role="alert">Chaque plage active doit indiquer deux heures valides et différentes.</p>}
      {awaitingRead && busy ? <p role="status">Vérification de l’enregistrement…</p> : failedRefresh || awaitingRead ? <div className="space-y-2">
        <p role="alert">Impossible de revérifier les heures.{draft && " Votre saisie est conservée."}</p>
        <Button type="button" variant="outline" disabled={refreshing || busy} onClick={retry}>Réessayer</Button>
      </div> : conflict && <div className="space-y-2">
        <p role="alert">Les heures ont changé pendant votre modification. Notez votre saisie au besoin avant de charger la version actuelle.</p>
        <Button type="button" variant="outline" disabled={busy || refreshing} onClick={() => { setDraft(null); setStatus(null); }}>Charger la version actuelle</Button>
      </div>}
      {needsSummaryRepair && !dirty && <p>Le résumé public ne correspond pas aux heures enregistrées.</p>}
      <Button type="button" disabled={!canSave} onClick={submit}>Enregistrer les heures</Button>
      {status && !conflict && !failedRefresh && !awaitingRead && <p role={status.ok ? "status" : "alert"}>{status.text}</p>}
    </section>
  );
}

export default function OwnedPlaceHours({ place, viewer, onSave }: {
  place: string;
  viewer: string;
  onSave?: (hours: OwnedHours) => void;
}) {
  const cache = useQueryClient();
  const endpoint = `places/${encodeURIComponent(place)}/hours?${new URLSearchParams({ account: viewer })}`;
  const queryKey = ["qmaps-owned-place-hours", viewer, place] as const;
  const blockedRead = useRef<{ endpoint: string; error: QmapsRequestError } | null>(null);
  const result = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      if (blockedRead.current?.endpoint === endpoint) throw blockedRead.current.error;
      try {
        const loaded = verifiedHours(await ownedApi<unknown>(endpoint, "GET", undefined, signal), place);
        if (!loaded) throw new Error("Heures non confirmées.");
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
  const denied = result.error instanceof QmapsRequestError && [401, 403, 409].includes(result.error.status);
  const sessionRejected = sessionRejectedError(result.error);
  if (result.error instanceof QmapsRequestError && result.error.status === 404) return null;
  if (result.isPending) return <p>Chargement des heures à modifier…</p>;
  if (!result.data || (denied && !sessionRejected)) return <div className="space-y-2">
    <p role="alert">Impossible de charger les heures.</p>
    {!denied && <Button type="button" variant="outline" disabled={result.isFetching} onClick={() => void result.refetch()}>Réessayer</Button>}
  </div>;
  return <HoursEditor key={`${viewer}:${place}`} loaded={result.data} viewer={viewer} refreshing={result.isFetching}
    failedRefresh={result.isError} sessionRejected={sessionRejected} reload={async (sessionVerified = false) => {
      if (sessionVerified && blockedRead.current?.endpoint === endpoint) blockedRead.current = null;
      const fresh = await result.refetch();
      return fresh.isSuccess ? fresh.data : null;
    }} save={async (week, expected) => {
      let reply: unknown;
      try {
        reply = await ownedApi<unknown>(endpoint, "PUT", { hours_json: week, expected });
      } catch (error) {
        if (error instanceof QmapsRequestError && error.status < 500 && error.status !== 408) throw error;
        return null;
      }
      return verifiedHours(reply, place);
    }} confirm={async (updated) => {
      await cache.cancelQueries({ queryKey, exact: true });
      cache.setQueryData(queryKey, updated);
      onSave?.(updated);
    }} />;
}
