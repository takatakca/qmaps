import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";
import { formatDateKey, isValidBlock, parseSpecialHours, type DayHours, type SpecialHours } from "@/lib/businessHours";

type OwnedSpecialHours = { id: string; special_hours: unknown };
const canonical = (raw: unknown) => {
  const parsed = parseSpecialHours(raw);
  if (!parsed) return null;
  return Object.fromEntries(Object.keys(parsed).sort().map(date => {
    const day = parsed[date];
    return [date, { closed: day.closed, blocks: day.blocks, note: day.note ?? null }];
  }));
};
const same = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const today = () => formatDateKey(new Date());
const emptyDay = (): DayHours => ({ closed: true, blocks: [], note: "" });

function validReceipt(value: unknown, place: string): OwnedSpecialHours | null {
  if (!value || typeof value !== "object" || (value as { id?: unknown }).id !== place) return null;
  return { id: place, special_hours: (value as { special_hours?: unknown }).special_hours ?? null };
}

export default function OwnedPlaceSpecialHours({ place, viewer }: { place: string; viewer: string }) {
  const cache = useQueryClient();
  const endpoint = `places/${encodeURIComponent(place)}/special-hours?${new URLSearchParams({ account: viewer })}`;
  const queryKey = ["qmaps-owned-place-special-hours", viewer, place] as const;
  const result = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const value = validReceipt(await ownedApi<unknown>(endpoint, "GET", undefined, signal), place);
      if (!value) throw new Error("Heures spéciales non confirmées.");
      return value;
    },
    retry: false,
    gcTime: 0,
  });
  const [draft, setDraft] = useState<SpecialHours>({});
  const [dirty, setDirty] = useState(false);
  const [newDate, setNewDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [conflict, setConflict] = useState(false);
  const loaded = result.data;

  useEffect(() => {
    if (!loaded) return;
    setDraft(parseSpecialHours(loaded.special_hours) ?? {});
    setDirty(false);
    setConflict(false);
  }, [loaded]);

  const dates = Object.keys(draft).sort();
  const updateDay = (date: string, patch: Partial<DayHours>) => {
    setDraft(prev => ({ ...prev, [date]: { ...prev[date], ...patch } }));
    setDirty(true); setNotice(null);
  };
  const addDate = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate)) {
      setNotice({ ok: false, text: "Date invalide. Utilisez le format AAAA-MM-JJ." }); return;
    }
    if (draft[newDate]) { setNotice({ ok: false, text: "Cette date existe déjà." }); return; }
    setDraft(prev => ({ ...prev, [newDate]: emptyDay() }));
    setDirty(true); setNotice(null);
  };
  const removeDate = (date: string) => {
    setDraft(prev => { const next = { ...prev }; delete next[date]; return next; });
    setDirty(true); setNotice(null);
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
  const valid = dates.every(date => {
    const day = draft[date];
    return day.closed ? day.blocks.length === 0 : day.blocks.length > 0 && day.blocks.length <= 2 &&
      day.blocks.every(isValidBlock) && (day.note ?? "").length <= 100;
  });

  async function save() {
    if (!loaded || !dirty || !valid || busy || conflict) return;
    setBusy(true); setNotice(null);
    try {
      const account = await currentDirectoryAccount();
      if (account !== viewer) throw new QmapsRequestError(409, "Session modifiée");
      const submitted = Object.keys(draft).length ? draft : null;
      const expected = loaded.special_hours;
      let receipt: OwnedSpecialHours | null = null;
      try {
        receipt = validReceipt(await ownedApi<unknown>(endpoint, "PUT", { special_hours: submitted, expected }), place);
      } catch (error) {
        if (error instanceof QmapsRequestError && error.status === 409) {
          setConflict(true); setNotice({ ok: false, text: "Les heures spéciales ont changé. Rechargez la version actuelle avant de réessayer." });
          return;
        }
        const readback = await ownedApi<unknown>(endpoint, "GET");
        receipt = validReceipt(readback, place);
        if (!receipt || !same(receipt.special_hours, submitted)) {
          setNotice({ ok: false, text: "Enregistrement non confirmé. Votre saisie est conservée." }); return;
        }
      }
      if (!receipt || !same(receipt.special_hours, submitted)) {
        setNotice({ ok: false, text: "Le reçu ne correspond pas aux heures envoyées. Votre saisie est conservée." }); return;
      }
      await cache.cancelQueries({ queryKey, exact: true });
      cache.setQueryData(queryKey, receipt);
      setDraft(parseSpecialHours(receipt.special_hours) ?? {});
      setDirty(false); setConflict(false);
      setNotice({ ok: true, text: "Heures spéciales enregistrées." });
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : "Impossible d’enregistrer les heures spéciales." });
    } finally { setBusy(false); }
  }

  if (result.isPending) return <p>Chargement des heures spéciales…</p>;
  if (!loaded) return <div className="space-y-2"><p role="alert">Impossible de charger les heures spéciales.</p>
    <Button type="button" variant="outline" disabled={result.isFetching} onClick={() => void result.refetch()}>Réessayer</Button></div>;

  return <section className="space-y-4 rounded-xl border p-4" aria-label="Modifier mes heures spéciales">
    <div><h3 className="font-semibold">Heures spéciales</h3>
      <p className="text-xs text-muted-foreground">Les exceptions remplacent les heures hebdomadaires pour la date indiquée. Une fermeture après minuit est associée à la date d’ouverture.</p></div>
    <div className="flex gap-2">
      <Input aria-label="Nouvelle date spéciale" type="date" value={newDate} onChange={e => setNewDate(e.target.value)} />
      <Button type="button" disabled={busy} onClick={addDate}>Ajouter une date</Button>
    </div>
    {dates.length === 0 ? <p className="text-sm text-muted-foreground">Aucune date spéciale.</p> : dates.map(date => {
      const day = draft[date];
      return <div key={date} className="space-y-2 border-b pb-3 last:border-0">
        <div className="flex items-center justify-between gap-2">
          <strong className="text-sm">{date}</strong>
          <label className="flex items-center gap-2 text-xs"><span>{day.closed ? "Fermé" : "Ouvert"}</span>
            <Switch checked={!day.closed} disabled={busy} onCheckedChange={open => toggleOpen(date, open)} /></label>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => removeDate(date)}>Retirer</Button>
        </div>
        {!day.closed && <div className="space-y-2">{day.blocks.map((block, index) => <div key={index} className="flex items-end gap-2">
          <label className="flex-1 text-xs">De<Input aria-label={`Ouverture ${date}, plage ${index + 1}`} type="time" step={60} value={block.open} disabled={busy} onChange={e => setBlock(date, index, { open: e.target.value })} /></label>
          <label className="flex-1 text-xs">À{block.close < block.open ? " (lendemain)" : ""}<Input aria-label={`Fermeture ${date}, plage ${index + 1}`} type="time" step={60} value={block.close} disabled={busy} onChange={e => setBlock(date, index, { close: e.target.value })} /></label>
          {day.blocks.length > 1 && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => removeBlock(date, index)}>Retirer</Button>}
        </div>)}
        {day.blocks.length < 2 && <Button type="button" variant="link" size="sm" disabled={busy} onClick={() => addBlock(date)}>Ajouter une plage</Button>}
        </div>}
        <label className="block text-xs">Note facultative<Input maxLength={100} value={day.note ?? ""} disabled={busy} placeholder="Ex. : jour férié" onChange={e => updateDay(date, { note: e.target.value })} /></label>
      </div>;
    })}
    {!valid && <p role="alert">Chaque date ouverte doit avoir une ou deux plages valides; la fermeture et l’ouverture ne peuvent pas être identiques.</p>}
    {conflict && <Button type="button" variant="outline" disabled={busy} onClick={() => void result.refetch().then(r => {
      if (r.data) { setDraft(parseSpecialHours(r.data.special_hours) ?? {}); setDirty(false); setConflict(false); setNotice(null); }
    })}>Charger la version actuelle</Button>}
    <Button type="button" disabled={!dirty || !valid || busy || conflict} onClick={() => void save()}>Enregistrer les heures spéciales</Button>
    {notice && <p role={notice.ok ? "status" : "alert"}>{notice.text}</p>}
  </section>;
}
