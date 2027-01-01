import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ownedApiWithDeadline, QmapsRequestError, type QmapsUser } from "@/lib/ownedApi";
import { formatDateKey, isValidBlock, parseSpecialHours, type DayHours, type SpecialHours } from "@/lib/businessHours";
import { throwIfUpdateNotAttempted, useOptionalOwnedSection } from "./useOptionalOwnedSection";

type OwnedSpecialHours = { id: string; special_hours: unknown };
type Edit = { dates: SpecialHours; baseline: string };
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const revision = (value: unknown): string => JSON.stringify(value, (_key, field) =>
  record(field) ? Object.fromEntries(Object.keys(field).sort().map(key => [key, field[key]])) : field);
const validDate = (key: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  const parsed = new Date(`${key}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === key;
};
const canonical = (raw: unknown) => {
  if (raw === null) return null;
  if (!record(raw) || Object.keys(raw).length > 366) return undefined;
  const dates = Object.keys(raw).sort();
  const parts: [string, DayHours][] = [];
  for (const date of dates) {
    const day = raw[date];
    if (!validDate(date) || !record(day) || Object.keys(day).some(key => !["closed", "blocks", "note"].includes(key)) ||
        typeof day.closed !== "boolean" || !Array.isArray(day.blocks) || day.blocks.length > 2 ||
        day.closed !== (day.blocks.length === 0) || !day.blocks.every(block => record(block) &&
          Object.keys(block).length === 2 && typeof block.open === "string" && typeof block.close === "string" &&
          isValidBlock({ open: block.open, close: block.close })) ||
        (day.note != null && (typeof day.note !== "string" || day.note.length > 100 || /\p{Cc}/u.test(day.note)))) return undefined;
    const note = typeof day.note === "string" ? day.note : null;
    parts.push([date, { closed: day.closed, blocks: day.blocks.map(({ open, close }) => ({ open, close })), note }]);
  }
  return dates.length > 0 ? Object.fromEntries(parts) : null;
};
const same = (raw: unknown, expected: unknown) => {
  const decoded = canonical(raw);
  return decoded !== undefined && revision(decoded) === revision(canonical(expected));
};
const today = () => formatDateKey(new Date());
const emptyDay = (): DayHours => ({ closed: true, blocks: [], note: "" });
const scopeRefusal = (error: unknown) => error instanceof QmapsRequestError &&
  ([401, 403, 404].includes(error.status) || (error.status === 409 && error.message === "Session modifiée"));
const staleRevision = (error: unknown) => error instanceof QmapsRequestError &&
  error.status === 409 && error.message === "La fiche a changé depuis sa lecture";

function validReceipt(value: unknown, place: string): OwnedSpecialHours | null {
  if (!record(value) || value.id !== place || !Object.prototype.hasOwnProperty.call(value, "special_hours") ||
      (value.special_hours !== null && !record(value.special_hours))) return null;
  return { id: place, special_hours: value.special_hours };
}

type Props = { place: string; viewer: string; onSpecialHoursMissing?: () => Promise<boolean> };

export default function OwnedPlaceSpecialHours(props: Props) {
  return <SpecialHoursEditor key={`${props.viewer}:${props.place}`} {...props} />;
}

function SpecialHoursEditor({ place, viewer, onSpecialHoursMissing }: Props) {
  const cache = useQueryClient();
  const endpoint = `places/${encodeURIComponent(place)}/special-hours?${new URLSearchParams({ account: viewer })}`;
  const queryKey = ["qmaps-owned-place-special-hours", viewer, place] as const;
  const [blocked, setBlocked] = useState(false);
  const [identityChanged, setIdentityChanged] = useState(false);
  const { missing, read, write, canRetry } = useOptionalOwnedSection({
    endpoint, queryKey, checkManagement: onSpecialHoursMissing,
    verify: value => {
      const receipt = validReceipt(value, place);
      return receipt && canonical(receipt.special_hours) !== undefined ? receipt : null;
    },
    invalid: "Heures spéciales non confirmées.",
  });
  const result = useQuery({
    queryKey,
    queryFn: ({ signal }) => read(signal),
    enabled: !blocked && !identityChanged && !missing,
    networkMode: "always",
    staleTime: 5_000, // Do not reread immediately after installing the verified recovery receipt.
    retry: false,
    gcTime: 0,
  });
  const [edit, setEdit] = useState<Edit | null>(null);
  const [newDate, setNewDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [mustReload, setMustReload] = useState(false);
  const [awaiting, setAwaiting] = useState<{ submitted: SpecialHours | null } | null>(null);
  const operation = useRef<AbortController>();
  useEffect(() => () => operation.current?.abort(), []);
  const loaded = result.data;
  const baseline = loaded ? revision(loaded.special_hours) : "";
  const draft = edit?.dates ?? parseSpecialHours(loaded?.special_hours) ?? {};
  const conflict = mustReload || (edit !== null && edit.baseline !== baseline);
  const unavailable = !loaded && result.error instanceof QmapsRequestError && result.error.status === 404;
  const refused = blocked || missing || scopeRefusal(result.error);
  // Latch a refusal so background query success cannot reopen a previously refused scope.
  useEffect(() => {
    if (!unavailable && scopeRefusal(result.error)) setBlocked(true);
  }, [result.error, unavailable]);
  const disabled = busy || awaiting !== null;
  const dates = Object.keys(draft).sort();
  function mutate(change: (current: SpecialHours) => SpecialHours) {
    if (disabled || conflict || refused) return;
    setEdit(current => ({ dates: change(current?.dates ?? draft), baseline: current?.baseline ?? baseline }));
    setNotice(null);
  }
  const updateDay = (date: string, patch: Partial<DayHours>) => {
    mutate(prev => ({ ...prev, [date]: { ...prev[date], ...patch } }));
  };
  const addDate = () => {
    if (!validDate(newDate)) {
      setNotice({ ok: false, text: "Date invalide. Utilisez le format AAAA-MM-JJ." }); return;
    }
    if (draft[newDate]) { setNotice({ ok: false, text: "Cette date existe déjà." }); return; }
    mutate(prev => ({ ...prev, [newDate]: emptyDay() }));
  };
  const removeDate = (date: string) => {
    mutate(prev => { const next = { ...prev }; delete next[date]; return next; });
  };
  const setBlock = (date: string, index: number, patch: Partial<{ open: string; close: string }>) => {
    const blocks = [...draft[date].blocks];
    blocks[index] = { ...blocks[index], ...patch };
    updateDay(date, { blocks });
  };
  const toggleOpen = (date: string, open: boolean) => updateDay(date, {
    closed: !open,
    blocks: open ? (draft[date].blocks.length ? draft[date].blocks : [{ open: "10:00", close: "16:00" }]) : [],
  });
  const addBlock = (date: string) => {
    const blocks = draft[date].blocks;
    if (blocks.length >= 2) return;
    updateDay(date, { closed: false, blocks: [...blocks, { open: "09:00", close: "17:00" }] });
  };
  const removeBlock = (date: string, index: number) => {
    const blocks = draft[date].blocks.filter((_, i) => i !== index);
    updateDay(date, { blocks, closed: blocks.length === 0 });
  };
  const submitted = dates.length ? draft : null;
  const valid = canonical(submitted) !== undefined;
  const canSave = loaded && edit && valid && !disabled && !refused && !conflict && !result.isError && !result.isFetching;

  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true); setNotice(null);
    try {
      await task(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        if (scopeRefusal(error)) setBlocked(true);
        if (error instanceof QmapsRequestError && error.status === 404) return;
        setNotice({ ok: false, text: error instanceof Error ? error.message : "Impossible de vérifier les heures spéciales." });
      }
    } finally {
      operation.current = undefined;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function remember(receipt: OwnedSpecialHours, signal: AbortSignal) {
    await cache.cancelQueries({ queryKey, exact: true });
    if (signal.aborted) return;
    cache.setQueryData(queryKey, receipt);
  }
  async function checked(receipt: OwnedSpecialHours, exact: SpecialHours | null, signal: AbortSignal) {
    await remember(receipt, signal);
    if (signal.aborted) return;
    setAwaiting(null);
    if (same(receipt.special_hours, exact)) {
      setEdit(null);
      setMustReload(false);
      setNotice({ ok: true, text: "Heures spéciales enregistrées." });
    } else {
      setNotice({ ok: false, text: "Enregistrement non confirmé. Votre saisie est conservée." });
    }
  }
  async function verifyAccount(signal: AbortSignal) {
    let account: string | null;
    try {
      account = (await ownedApiWithDeadline<QmapsUser>("me", signal)).id;
    } catch (error) {
      if (!(error instanceof QmapsRequestError) || error.status !== 401) throw error;
      account = null;
    }
    if (signal.aborted || account === viewer) return !signal.aborted;
    if (typeof account === "string" && account) { setEdit(null); setAwaiting(null); setIdentityChanged(true); }
    else { setBlocked(true); setNotice({ ok: false, text: "Reconnectez-vous au compte qui gère cette fiche, puis vérifiez votre connexion." }); }
    return false;
  }
  function save() {
    if (!canSave) return;
    void run(async signal => {
      if (!await verifyAccount(signal)) return;
      try {
        const receipt = validReceipt(await write(signal, {
          special_hours: submitted, expected: loaded.special_hours,
        }), place);
        if (signal.aborted) return;
        if (receipt && same(receipt.special_hours, submitted)) { await checked(receipt, submitted, signal); return; }
      } catch (error) {
        if (signal.aborted) return;
        if (staleRevision(error)) { setMustReload(true); return; }
        throwIfUpdateNotAttempted(error, "special_hours");
        if (scopeRefusal(error) || (error instanceof QmapsRequestError && error.status !== 408 && error.status < 500)) throw error;
      }
      setAwaiting({ submitted });
      await checked(await read(signal), submitted, signal);
    });
  }
  function recoverScope() {
    void run(async signal => {
      if (!await verifyAccount(signal)) return;
      if (missing && !await canRetry(signal)) return;
      const receipt = await read(signal);
      if (awaiting) await checked(receipt, awaiting.submitted, signal);
      else await remember(receipt, signal);
      if (!signal.aborted) setBlocked(false);
    });
  }

  if (identityChanged) return <p role="alert">Le compte a changé. Ouvrez de nouveau la gestion de cette fiche.</p>;
  if (unavailable) return null;
  if (refused) return <section className="space-y-2" aria-label="Modifier mes heures spéciales">
    <p role="alert">Vérifiez votre connexion avant de relire les heures spéciales.{edit && " Votre saisie est conservée."}</p>
    {notice && <p role="alert">{notice.text}</p>}
    <Button type="button" variant="outline" disabled={busy || result.isFetching} onClick={recoverScope}>Vérifier ma connexion</Button>
  </section>;
  if (result.isPending) return <p>Chargement des heures spéciales…</p>;
  if (!loaded) return <div className="space-y-2"><p role="alert">Impossible de charger les heures spéciales.</p>
    <Button type="button" variant="outline" disabled={result.isFetching} onClick={() => void result.refetch()}>Réessayer</Button></div>;

  return <section className="space-y-4 rounded-xl border p-4" aria-label="Modifier mes heures spéciales">
    <div><h3 className="font-semibold">Heures spéciales</h3>
      <p className="text-xs text-muted-foreground">Les exceptions remplacent les heures hebdomadaires pour la date indiquée. Une fermeture après minuit est associée à la date d’ouverture.</p></div>
    <div className="flex gap-2">
      <Input aria-label="Nouvelle date spéciale" type="date" disabled={disabled || conflict} value={newDate} onChange={e => setNewDate(e.target.value)} />
      <Button type="button" disabled={disabled || conflict} onClick={addDate}>Ajouter une date</Button>
    </div>
    {dates.length === 0 ? <p className="text-sm text-muted-foreground">Aucune date spéciale.</p> : dates.map(date => {
      const day = draft[date];
      return <div key={date} className="space-y-2 border-b pb-3 last:border-0">
        <div className="flex items-center justify-between gap-2">
          <strong className="text-sm">{date}</strong>
          <label className="flex items-center gap-2 text-xs"><span>{day.closed ? "Fermé" : "Ouvert"}</span>
            <Switch checked={!day.closed} disabled={disabled || conflict} onCheckedChange={open => toggleOpen(date, open)} /></label>
          <Button type="button" variant="ghost" size="sm" disabled={disabled || conflict} onClick={() => removeDate(date)}>Retirer</Button>
        </div>
        {!day.closed && <div className="space-y-2">{day.blocks.map((block, index) => <div key={index} className="flex items-end gap-2">
          <label className="flex-1 text-xs">De<Input aria-label={`Ouverture ${date}, plage ${index + 1}`} type="time" step={60} value={block.open} disabled={disabled || conflict} onChange={e => setBlock(date, index, { open: e.target.value })} /></label>
          <label className="flex-1 text-xs">À{block.close < block.open ? " (lendemain)" : ""}<Input aria-label={`Fermeture ${date}, plage ${index + 1}`} type="time" step={60} value={block.close} disabled={disabled || conflict} onChange={e => setBlock(date, index, { close: e.target.value })} /></label>
          {day.blocks.length > 1 && <Button type="button" variant="ghost" size="sm" disabled={disabled || conflict} onClick={() => removeBlock(date, index)}>Retirer</Button>}
        </div>)}
        {day.blocks.length < 2 && <Button type="button" variant="link" size="sm" disabled={disabled || conflict} onClick={() => addBlock(date)}>Ajouter une plage</Button>}
        </div>}
        <label className="block text-xs">Note facultative<Input maxLength={100} value={day.note ?? ""} disabled={disabled || conflict} placeholder="Ex. : jour férié" onChange={e => updateDay(date, { note: e.target.value })} /></label>
      </div>;
    })}
    {!valid && <p role="alert">Vérifiez les dates, les notes et les plages d’ouverture. La fermeture et l’ouverture ne peuvent pas être identiques.</p>}
    {awaiting ? <div className="space-y-2">
      <p role={busy ? "status" : "alert"}>{busy ? "Vérification de l’enregistrement…" : "La réponse n’a pas pu être confirmée. Votre saisie est conservée."}</p>
      {!busy && <Button type="button" variant="outline" onClick={() => void run(async signal => {
        await checked(await read(signal), awaiting.submitted, signal);
      })}>Vérifier l’enregistrement</Button>}
    </div> : conflict ? <div className="space-y-2">
      <p role="alert">Les heures spéciales ont changé. Notez votre saisie si nécessaire avant de charger la version actuelle.</p>
      <Button type="button" variant="outline" disabled={busy || result.isFetching} onClick={() => void run(async signal => {
        if (mustReload || result.isError) await remember(await read(signal), signal);
        if (!signal.aborted) { setEdit(null); setMustReload(false); }
      })}>Charger la version actuelle</Button>
    </div> : result.isError && <div className="space-y-2">
      <p role="alert">Impossible de vérifier la version actuelle des heures spéciales.</p>
      <Button type="button" variant="outline" disabled={busy || result.isFetching} onClick={() => void result.refetch()}>Réessayer</Button>
    </div>}
    <Button type="button" disabled={!canSave} onClick={save}>Enregistrer les heures spéciales</Button>
    {notice && <p role={notice.ok ? "status" : "alert"}>{notice.text}</p>}
  </section>;
}
