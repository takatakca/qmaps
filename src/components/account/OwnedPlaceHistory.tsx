import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { throwIfUpdateNotAttempted, useOptionalOwnedSection } from "./useOptionalOwnedSection";
import { QmapsRequestError, withOwnedRequestDeadline } from "@/lib/ownedApi";

type OwnedHistory = { id: string; founding_year: number | null; business_history: string | null };
type HistoryFields = Pick<OwnedHistory, "founding_year" | "business_history">;
type Draft = { year: string; story: string; baseline: HistoryFields };
const storyLimit = 2000;
const same = (a: HistoryFields, b: HistoryFields) =>
  a.founding_year === b.founding_year && a.business_history === b.business_history;
const countCharacters = (value: string) => Array.from(value).length;
const hasForbiddenControls = (value: string) => Array.from(value).some(character => {
  const code = character.codePointAt(0);
  return code !== 9 && code !== 10 && code !== 13 &&
    ((code >= 0 && code <= 31) || (code >= 127 && code <= 159));
});

function verified(value: unknown, place: string): OwnedHistory | null {
  if (!value || typeof value !== "object" || (value as { id?: unknown }).id !== place) return null;
  const row = value as { founding_year?: unknown; business_history?: unknown };
  // Private receipts reflect stored history, including legacy years the merchant can correct.
  if ((row.founding_year !== null && (!Number.isInteger(row.founding_year) ||
      (row.founding_year as number) < 1000 || (row.founding_year as number) > 9999)) ||
      (row.business_history !== null && typeof row.business_history !== "string")) return null;
  return { id: place, founding_year: row.founding_year as number | null,
    business_history: row.business_history as string | null };
}

export default function OwnedPlaceHistory({ place, viewer, onManagementMissing }: {
  place: string;
  viewer: string;
  onManagementMissing?: () => Promise<boolean>;
}) {
  const cache = useQueryClient();
  const endpoint = `places/${encodeURIComponent(place)}/history?${new URLSearchParams({ account: viewer })}`;
  const queryKey = ["qmaps-owned-place-history", viewer, place] as const;
  const { read, write, missing, canRetry } = useOptionalOwnedSection({
    endpoint, queryKey, checkManagement: onManagementMissing,
    verify: value => verified(value, place), invalid: "Historique non confirmé.",
  });
  const result = useQuery({
    queryKey,
    queryFn: ({ signal }) => read(signal),
    enabled: !missing,
    staleTime: Infinity,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    networkMode: "always",
    retry: false,
    gcTime: 0,
  });
  const loaded = result.data;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [awaiting, setAwaiting] = useState<HistoryFields | null>(null);
  const operation = useRef<AbortController>();
  useEffect(() => () => operation.current?.abort(), []);
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  if (result.isPending) return <p>Chargement de l’histoire du commerce…</p>;
  if (!loaded) return <div className="space-y-2"><p role="alert">Impossible de charger l’histoire du commerce.</p>
    <Button type="button" variant="outline" disabled={result.isFetching} onClick={() => void result.refetch()}>Réessayer</Button></div>;

  const current: HistoryFields = { founding_year: loaded.founding_year, business_history: loaded.business_history };
  const savedYear = loaded.founding_year === null ? "" : String(loaded.founding_year);
  const savedStory = loaded.business_history ?? "";
  const year = draft?.year ?? savedYear;
  const story = draft?.story ?? savedStory;
  const storyUnchanged = story === savedStory;
  const intended: HistoryFields = {
    founding_year: year === "" ? null : Number(year),
    business_history: storyUnchanged ? loaded.business_history : (story.trim() || null),
  };
  const baseline = draft?.baseline ?? current;
  const changed = !same(intended, current);
  const currentYear = new Date().getFullYear();
  const yearValid = year === savedYear || year === "" || (/^\d{4}$/.test(year) && Number.isInteger(Number(year)) &&
    Number(year) >= 1000 && Number(year) <= currentYear);
  const storyValid = storyUnchanged || (countCharacters(story) <= storyLimit && !hasForbiddenControls(story));
  const stale = conflict || (draft !== null && !same(baseline, current));
  const locked = busy || awaiting !== null || missing;
  const canSave = Boolean(draft) && changed && yearValid && storyValid && !stale && !locked && !result.isFetching;

  function edit(patch: Partial<Pick<Draft, "year" | "story">>) {
    setDraft(previous => ({
      year: patch.year ?? previous?.year ?? savedYear,
      story: patch.story ?? previous?.story ?? savedStory,
      baseline: previous?.baseline ?? current,
    }));
    setNotice(null);
  }

  async function refresh() {
    const response = await result.refetch();
    if (response.isSuccess && response.data) {
      setDraft(null); setConflict(false); setNotice(null);
    }
  }

  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    operation.current = controller;
    setBusy(true); setNotice(null);
    try {
      if (await withOwnedRequestDeadline(signal, currentDirectoryAccount) !== viewer)
        throw new QmapsRequestError(409, "Session modifiée. Rechargez la page avant de réessayer.");
      if (!signal.aborted) await task(signal);
    } catch (error) {
      if (!signal.aborted) {
        setNotice({ ok: false, text: error instanceof Error ? error.message : "Impossible d’enregistrer l’histoire." });
      }
    } finally {
      operation.current = undefined;
      if (!signal.aborted) setBusy(false);
    }
  }

  async function confirm(receipt: OwnedHistory, submitted: HistoryFields, signal: AbortSignal) {
    if (signal.aborted) return;
    await cache.cancelQueries({ queryKey, exact: true });
    if (signal.aborted) return;
    cache.setQueryData(queryKey, receipt);
    setAwaiting(null);
    if (!same(receipt, submitted)) {
      setNotice({ ok: false, text: "Enregistrement non confirmé. Votre brouillon est conservé." });
      return;
    }
    setDraft(null); setConflict(false);
    setNotice({ ok: true, text: "Historique enregistré." });
  }

  function save() {
    if (!canSave || !draft) return;
    void run(async signal => {
      try {
        const receipt = verified(await write(signal, {
          founding_year: intended.founding_year,
          business_history: intended.business_history,
          expected: baseline,
        }), place);
        if (receipt && same(receipt, intended)) {
          await confirm(receipt, intended, signal);
          return;
        }
      } catch (error) {
        if (error instanceof QmapsRequestError && error.status === 409 && error.message === "La fiche a changé depuis sa lecture") {
          if (!signal.aborted) {
            setConflict(true);
            setNotice({ ok: false, text: "L’histoire a changé depuis sa lecture. Chargez la version actuelle avant de réessayer." });
          }
          return;
        }
        throwIfUpdateNotAttempted(error, "history");
        if (error instanceof QmapsRequestError && error.status < 500 && error.status !== 408) throw error;
      }
      if (signal.aborted) return;
      setAwaiting(intended);
      await confirm(await read(signal), intended, signal);
    });
  }

  return <section className="space-y-4 rounded-xl border p-4" aria-label="Modifier l’histoire du commerce">
    <div><h3 className="font-semibold">Histoire du commerce</h3>
      <p className="text-xs text-muted-foreground">Présentez l’année de fondation et l’histoire de votre établissement.</p></div>
    <label className="block text-sm">Année de fondation
      <Input type="number" min={1000} max={currentYear} step={1} value={year} disabled={locked}
        onChange={event => edit({ year: event.target.value })} />
    </label>
    {!yearValid && <p role="alert">L’année doit être comprise entre 1000 et {currentYear}.</p>}
    <label className="block text-sm">Histoire
      <Textarea value={story} disabled={locked}
        onChange={event => edit({ story: event.target.value })} />
    </label>
    <p className="text-xs text-muted-foreground">{countCharacters(story)} / {storyLimit} caractères</p>
    {!storyValid && <p role="alert">Le texte doit contenir au maximum {storyLimit} caractères et aucun caractère de contrôle interdit.</p>}
    {missing ? <div className="space-y-2">
      <p role="alert">L’histoire de cette fiche est indisponible. Votre saisie est conservée.</p>
      <Button type="button" variant="outline" disabled={busy || result.isFetching} onClick={() => void run(async signal => {
        if (!await canRetry(signal)) return;
        if (awaiting) await confirm(await read(signal), awaiting, signal);
        else await result.refetch();
      })}>Réessayer</Button>
    </div> : awaiting ? <div className="space-y-2">
      <p role={busy ? "status" : "alert"}>{busy ? "Vérification de l’enregistrement…" : "Votre brouillon est conservé dans l’attente de la vérification."}</p>
      {!busy && <Button type="button" variant="outline" onClick={() => void run(async signal => {
        await confirm(await read(signal), awaiting, signal);
      })}>Vérifier l’enregistrement</Button>}
    </div> : stale && <div className="space-y-2"><p role="alert">Cette fiche a été modifiée ailleurs. Votre brouillon est conservé.</p>
      <Button type="button" variant="outline" disabled={busy || result.isFetching} onClick={() => void refresh()}>Charger la version actuelle</Button></div>}
    <Button type="button" disabled={!canSave} onClick={save}>Enregistrer l’histoire</Button>
    {!missing && notice && <p role={notice.ok ? "status" : "alert"}>{notice.text}</p>}
  </section>;
}
