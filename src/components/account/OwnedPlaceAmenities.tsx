import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";
import {
  BOOLEAN_GROUPS, CHOICE_GROUPS, countSelected, parseAttributes, sanitizeAttributes,
  toLegacyAmenities, type StructuredAttributes,
} from "@/lib/businessAttributes";

type OwnedAmenities = { id: string; attributes: unknown; amenities: string[] };
const ordered = (value: unknown): string => JSON.stringify(value, (_key, item) =>
  item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const clone = (value: StructuredAttributes): StructuredAttributes => ({
  boolean: { ...value.boolean }, single: { ...value.single },
  multi: Object.fromEntries(Object.entries(value.multi).map(([key, values]) => [key, [...values]])),
});
function verified(value: unknown, place: string): OwnedAmenities | null {
  if (!value || typeof value !== "object" || (value as { id?: unknown }).id !== place) return null;
  const row = value as { attributes?: unknown; amenities?: unknown };
  if (!row.attributes || typeof row.attributes !== "object" || Array.isArray(row.attributes) ||
      !Array.isArray(row.amenities) || row.amenities.some(item => typeof item !== "string")) return null;
  return { id: place, attributes: row.attributes, amenities: row.amenities as string[] };
}
const sameValues = (row: OwnedAmenities, submitted: StructuredAttributes) => {
  const stableSort = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  return ordered(safe) === ordered(submitted) &&
    ordered([...row.amenities].sort(stableSort)) === ordered([...toLegacyAmenities(submitted)].sort(stableSort));
};

export default function OwnedPlaceAmenities({ place, viewer }: { place: string; viewer: string }) {
  const cache = useQueryClient();
  const endpoint = `places/${encodeURIComponent(place)}/amenities?${new URLSearchParams({ account: viewer })}`;
  const queryKey = ["qmaps-owned-place-amenities", viewer, place] as const;
  const result = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const row = verified(await ownedApi<unknown>(endpoint, "GET", undefined, signal), place);
      if (!row) throw new Error("Commodités non confirmées.");
      return row;
    },
    retry: false,
    gcTime: 0,
  });
  const loaded = result.data;
  const incoming = useMemo(() => loaded ? sanitizeAttributes(parseAttributes(loaded)) : null, [loaded]);
  const [draft, setDraft] = useState<StructuredAttributes | null>(null);
  const [baseline, setBaseline] = useState<StructuredAttributes | null>(null);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const current = incoming ?? { boolean: {}, single: {}, multi: {} };
  const selected = draft ?? current;
  const changed = ordered(selected) !== ordered(current);
  const stale = conflict || (draft !== null && baseline !== null && ordered(baseline) !== ordered(current));
  const canSave = Boolean(draft && changed && !stale && !busy && !result.isFetching);

  function edit(next: StructuredAttributes) {
    const safe = sanitizeAttributes(next);
    if (ordered(safe) === ordered(current)) {
      setDraft(null); setBaseline(null);
    } else {
      setDraft(safe);
      setBaseline(previous => previous ?? clone(current));
    }
    setNotice(null);
  }
  function setBoolean(key: string, value: boolean) {
    edit({ ...selected, boolean: { ...selected.boolean, [key]: value } });
  }
  function setSingle(group: string, value: string) {
    const single = { ...selected.single };
    if (single[group] === value) delete single[group]; else single[group] = value;
    edit({ ...selected, single });
  }
  function toggleMulti(group: string, value: string) {
    const currentValues = selected.multi[group] ?? [];
    const next = value === "None"
      ? (currentValues.includes("None") ? [] : ["None"])
      : (currentValues.includes(value) ? currentValues.filter(item => item !== value && item !== "None")
        : [...currentValues.filter(item => item !== "None"), value]);
    const multi = { ...selected.multi };
    if (next.length) multi[group] = next; else delete multi[group];
    edit({ ...selected, multi });
  }
  function accept(row: OwnedAmenities, submitted: StructuredAttributes) {
    const safe = sanitizeAttributes(parseAttributes(row));
    if (!sameValues(row, submitted)) return false;
    cache.setQueryData(queryKey, row);
    setDraft(null); setBaseline(null); setConflict(false);
    setNotice({ ok: true, text: "Commodités enregistrées." });
    return true;
  }
  async function reload() {
    const refreshed = await result.refetch();
    if (refreshed.isSuccess) {
      setDraft(null); setBaseline(null); setConflict(false); setNotice(null);
    }
  }
  async function save() {
    if (!canSave || !loaded || !draft) return;
    const submitted = sanitizeAttributes(draft);
    setBusy(true); setNotice(null);
    try {
      if (await currentDirectoryAccount() !== viewer)
        throw new QmapsRequestError(409, "Session modifiée. Rechargez la page avant de réessayer.");
      const payload = {
        attributes: submitted,
        amenities: toLegacyAmenities(submitted),
        expected: { attributes: loaded.attributes, amenities: loaded.amenities },
      };
      let row: OwnedAmenities | null = null;
      try {
        row = verified(await ownedApi<unknown>(endpoint, "PUT", payload), place);
      } catch (error) {
        if (error instanceof QmapsRequestError && error.status === 409 && error.message === "La fiche a changé depuis sa lecture") {
          setConflict(true);
          setNotice({ ok: false, text: "Les commodités ont changé depuis leur lecture. Rechargez la version actuelle avant de réessayer." });
          return;
        }
        const readback = verified(await ownedApi<unknown>(endpoint, "GET"), place);
        if (readback && accept(readback, submitted)) return;
        setNotice({ ok: false, text: "Enregistrement non confirmé. Votre saisie est conservée." });
        return;
      }
      if (!row || !accept(row, submitted)) {
        setNotice({ ok: false, text: "Le reçu ne correspond pas aux commodités envoyées. Votre saisie est conservée." });
        return;
      }
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : "Impossible d’enregistrer les commodités." });
    } finally { setBusy(false); }
  }

  if (result.isPending) return <p>Chargement des commodités…</p>;
  if (!loaded || !incoming) return <section className="space-y-2">
    <p role="alert">Impossible de charger les commodités.</p>
    <Button type="button" variant="outline" disabled={result.isFetching} onClick={() => void result.refetch()}>Réessayer</Button>
  </section>;

  return <section className="space-y-4 rounded-xl border p-4" aria-label="Modifier mes commodités">
    <div className="flex items-center justify-between gap-3">
      <div><h3 className="font-semibold">Commodités</h3>
        <p className="text-xs text-muted-foreground">{countSelected(selected)} choix sélectionnés</p></div>
      <Button type="button" disabled={!canSave} onClick={() => void save()}>{busy ? "Enregistrement…" : "Enregistrer"}</Button>
    </div>
    {stale && <div className="space-y-2"><p role="alert">La fiche a changé. Votre brouillon est conservé.</p>
      <Button type="button" variant="outline" disabled={busy || result.isFetching} onClick={() => void reload()}>Recharger la version actuelle</Button>
    </div>}
    {BOOLEAN_GROUPS.map(group => <section key={group.id} className="space-y-2">
      <h4 className="text-sm font-semibold">{group.title}</h4>
      <div className="flex flex-wrap gap-2">
        {group.options.map(option => {
          const active = selected.boolean[option.key] === true;
          return <button key={option.key} type="button" aria-pressed={active} disabled={busy || stale}
            onClick={() => setBoolean(option.key, !active)}
            className={`rounded-full border px-3 py-1.5 text-xs ${active ? "bg-primary text-primary-foreground border-primary" : "bg-card"}`}>
            {option.label}: {active ? "Oui" : "Non"}
          </button>;
        })}
      </div>
    </section>)}
    {CHOICE_GROUPS.map(group => <section key={group.id} className="space-y-2">
      <h4 className="text-sm font-semibold">{group.title}</h4>
      <div className="flex flex-wrap gap-2">
        {group.options.map(option => {
          const active = group.kind === "single"
            ? selected.single[group.id] === option.key
            : (selected.multi[group.id] ?? []).includes(option.key);
          return <button key={option.key} type="button" aria-pressed={active} disabled={busy || stale}
            onClick={() => group.kind === "single" ? setSingle(group.id, option.key) : toggleMulti(group.id, option.key)}
            className={`rounded-full border px-3 py-1.5 text-xs ${active ? "bg-primary text-primary-foreground border-primary" : "bg-card"}`}>
            {option.label}
          </button>;
        })}
      </div>
    </section>)}
    {notice && <p role={notice.ok ? "status" : "alert"}>{notice.text}</p>}
  </section>;
}
