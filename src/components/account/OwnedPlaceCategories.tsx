import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { QmapsRequestError, withOwnedRequestDeadline } from "@/lib/ownedApi";
import { throwIfUpdateNotAttempted, useOptionalOwnedSection } from "./useOptionalOwnedSection";

// Section « catégories » de la fiche du propriétaire. Remplacement d'ensemble
// avec les mêmes mécanismes qu'OwnedPlaceContact/Address : brouillon, version
// attendue (comparée comme un ensemble), conflit 409, reçu exact, relecture
// après réponse ambiguë et garde de session.
type Category = { id: string; slug: string; name: string; icon: string | null };
type InactiveCategory = Pick<Category, "id" | "name">;
type OwnedCategories = {
  id: string;
  category_ids: string[];
  catalogue: Category[];
  inactive_assigned: InactiveCategory[];
};
const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every(id => b.has(id));
const sortedIds = (set: Set<string>) => [...set].sort();
const uncertainReceipt = "La sélection n’a pas été entièrement enregistrée. Vos choix sont conservés.";
const revisionConflict = (error: unknown) => error instanceof QmapsRequestError && error.status === 409
  && error.message === "La fiche a changé depuis sa lecture";
const sessionRejectedError = (error: unknown): error is QmapsRequestError => error instanceof QmapsRequestError &&
  (error.status === 401 || (error.status === 409 && error.message === "Session modifiée"));

function stringArray(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.some(v => typeof v !== "string")) return null;
  return value as string[];
}
function verifiedResult(value: unknown, place: string, withCatalogue: boolean): OwnedCategories | null {
  if (!value || typeof value !== "object" || (value as { id?: unknown }).id !== place) return null;
  const ids = stringArray((value as { category_ids?: unknown }).category_ids);
  if (!ids || new Set(ids).size !== ids.length) return null;
  let catalogue: Category[] = [];
  const inactiveAssigned: InactiveCategory[] = [];
  if (withCatalogue) {
    const raw = (value as { catalogue?: unknown }).catalogue;
    if (!Array.isArray(raw)) return null;
    for (const c of raw) {
      if (!c || typeof c !== "object" || typeof (c as Category).id !== "string"
        || typeof (c as Category).name !== "string" || typeof (c as Category).slug !== "string") return null;
    }
    catalogue = raw as Category[];
    const activeIds = new Set(catalogue.map(category => category.id));
    if (activeIds.size !== catalogue.length) return null;
    const inactive = (value as { inactive_assigned?: unknown }).inactive_assigned;
    if (inactive !== undefined) {
      if (!Array.isArray(inactive)) return null;
      // Older responses omit inactive_assigned. When present it must cover every non-catalogue ID exactly once.
      const missing = new Set(ids.filter(id => !activeIds.has(id)));
      for (const entry of inactive) {
        if (!entry || typeof entry.id !== "string" || typeof entry.name !== "string" ||
            !missing.delete(entry.id)) return null;
        inactiveAssigned.push({ id: entry.id, name: entry.name });
      }
      if (missing.size) return null;
    }
  }
  return { id: place, category_ids: ids, catalogue, inactive_assigned: inactiveAssigned };
}

function CategoriesEditor({ loaded, viewer, refreshing, failedRefresh, sessionRejected, reload, save, confirm }: {
  loaded: OwnedCategories;
  viewer: string;
  refreshing: boolean;
  failedRefresh: boolean;
  sessionRejected: boolean;
  reload: (signal: AbortSignal, verifiedSession?: boolean) => Promise<OwnedCategories | null>;
  save: (ids: string[], expected: string[], signal: AbortSignal) => Promise<string[] | null>;
  confirm: (ids: string[], signal: AbortSignal) => Promise<void>;
}) {
  const [draft, setDraft] = useState<{ selected: Set<string>; baseline: Set<string>; additions: Map<string, string> } | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const [awaitingRead, setAwaitingRead] = useState<Set<string> | null>(null);
  const [savedReceipt, setSavedReceipt] = useState<{ prior: OwnedCategories; verified: string[] } | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [accountChanged, setAccountChanged] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const shownIds = savedReceipt?.prior === loaded ? savedReceipt.verified : loaded.category_ids;
  useEffect(() => {
    if (savedReceipt && savedReceipt.prior !== loaded) setSavedReceipt(c => c === savedReceipt ? null : c);
  }, [loaded, savedReceipt]);
  const stored = useMemo(() => new Set(shownIds), [shownIds]);
  const selected = draft?.selected ?? stored;
  const conflict = draft !== null && !sameSet(draft.baseline, stored);
  const dirty = draft !== null && !sameSet(selected, stored);
  // An inherited inactive assignment can be kept. A new choice that has
  // disappeared from the catalogue must remain removable from the draft.
  const unavailable = useMemo(() => {
    if (!draft || conflict) return [];
    const activeIds = new Set(loaded.catalogue.map(c => c.id));
    return [...draft.additions].filter(([id]) => !activeIds.has(id));
  }, [draft, conflict, loaded.catalogue]);
  const canSave = unavailable.length === 0 && dirty && !conflict && !busy && !refreshing && !failedRefresh && !awaitingRead
    && !sessionRejected && !accountChanged;
  const catalogue = loaded.catalogue;
  const inactive = loaded.inactive_assigned.filter(category => stored.has(category.id));
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? catalogue.filter(c => c.name.toLowerCase().includes(q)) : catalogue;
  }, [catalogue, filter]);

  function toggle({ id, name }: InactiveCategory) {
    const nextSelected = new Set(selected);
    const baseline = draft?.baseline ?? stored;
    const additions = new Map(draft?.additions);
    if (nextSelected.has(id)) {
      nextSelected.delete(id);
      additions.delete(id);
    } else {
      nextSelected.add(id);
      if (!baseline.has(id)) additions.set(id, name);
    }
    setDraft(sameSet(nextSelected, stored) ? null : { selected: nextSelected, baseline, additions });
    setStatus(null);
  }
  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    try { await work(controller.signal); } finally { active.current = null; setBusy(false); }
  }
  async function saved(verified: string[], signal: AbortSignal) {
    await confirm(verified, signal);
    if (signal.aborted) return;
    setSavedReceipt({ prior: loaded, verified });
    setDraft(null);
    setStatus({ ok: true, text: "Catégories enregistrées." });
  }
  async function reconcile(submitted: Set<string>, signal: AbortSignal, verified = false) {
    const actual = await reload(signal, verified);
    if (!actual || signal.aborted) return;
    setAwaitingRead(null);
    if (sameSet(new Set(actual.category_ids), submitted)) await saved(actual.category_ids, signal);
    else setStatus({ ok: false, text: uncertainReceipt });
  }
  async function submit() {
    if (!draft || !canSave) return;
    const submitted = new Set(selected);
    await run(async signal => {
      setStatus(null);
      try {
        const receipt = await save(sortedIds(submitted), sortedIds(draft.baseline), signal);
        if (signal.aborted) return;
        if (receipt && sameSet(new Set(receipt), submitted)) await saved(receipt, signal);
        else { setAwaitingRead(submitted); await reconcile(submitted, signal); }
      } catch (error) {
        if (signal.aborted || sessionRejectedError(error) || (error instanceof QmapsRequestError && error.status === 404)) return;
        if (revisionConflict(error) || (error instanceof QmapsRequestError && error.status === 400 &&
            error.message === "Catégories invalides")) await reload(signal);
        setStatus({ ok: false, text: error instanceof Error ? error.message : "Modifications non enregistrées." });
      }
    });
  }
  function retry() {
    void run(async signal => { if (awaitingRead) await reconcile(awaitingRead, signal); else await reload(signal); });
  }
  function verifySession() {
    if (!sessionRejected || accountChanged) return;
    void run(async signal => {
      setSessionNotice(null);
      try {
        const account = await withOwnedRequestDeadline(signal, currentDirectoryAccount);
        if (signal.aborted) return;
        if (account === null) { setSessionNotice("Reconnectez-vous au compte qui gère cette fiche, puis vérifiez votre connexion."); return; }
        if (typeof account !== "string" || !account) throw new Error("Session non confirmée");
        if (account !== viewer) { setDraft(null); setAwaitingRead(null); setSavedReceipt(null); setStatus(null); setAccountChanged(true); return; }
        if (awaitingRead) await reconcile(awaitingRead, signal, true); else await reload(signal, true);
      } catch {
        if (!signal.aborted) setSessionNotice("Impossible de vérifier la session.");
      }
    });
  }

  if (accountChanged) return <p role="alert">Le compte a changé. Ouvrez de nouveau la gestion de cette fiche.</p>;
  if (sessionRejected) return <section className="space-y-2" aria-label="Modifier mes catégories">
    <p role="alert">Vérifiez votre connexion avant de relire les catégories.{draft && " Vos choix sont conservés."}</p>
    {sessionNotice && <p role="alert">{sessionNotice}</p>}
    <Button type="button" variant="outline" disabled={busy || refreshing} onClick={verifySession}>Vérifier ma connexion</Button>
  </section>;
  return (
    <section className="space-y-3 rounded-xl border p-4" aria-label="Modifier mes catégories">
      <h3 className="font-semibold">Catégories</h3>
      <Input value={filter} placeholder="Rechercher une catégorie…" disabled={busy || Boolean(awaitingRead)}
        onChange={e => setFilter(e.target.value)} />
      <div className="max-h-72 overflow-y-auto rounded-lg border divide-y" role="group" aria-label="Catégories">
        {visible.length === 0 ? <p className="p-4 text-sm text-muted-foreground">Aucune catégorie trouvée.</p>
          : visible.map(cat => {
            const isSel = selected.has(cat.id);
            return <button key={cat.id} type="button" aria-pressed={isSel} disabled={busy || Boolean(awaitingRead)}
              onClick={() => toggle(cat)} className="flex w-full items-center justify-between p-3 text-left hover:bg-accent/30">
              <span className="flex items-center gap-2 text-sm">{cat.icon && <span>{cat.icon}</span>}<span>{cat.name}</span></span>
              <span className={`flex h-5 w-5 items-center justify-center rounded border ${isSel ? "bg-primary text-primary-foreground" : ""}`}>{isSel && "✓"}</span>
            </button>;
          })}
      </div>
      {unavailable.length > 0 && <div className="space-y-2">
        <p role="alert">{unavailable.length === 1
          ? "Une catégorie choisie n’est plus disponible. Retirez-la pour enregistrer les autres choix."
          : "Des catégories choisies ne sont plus disponibles. Retirez-les pour enregistrer les autres choix."}</p>
        <ul className="space-y-2">
          {unavailable.map(([id, name]) => <li key={id} className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm">{name}</span>
            <Button type="button" size="sm" variant="outline" disabled={busy || Boolean(awaitingRead)}
              aria-label={`Retirer le choix indisponible ${name}`} onClick={() => toggle({ id, name })}>Retirer</Button>
          </li>)}
        </ul>
      </div>}
      {inactive.length > 0 && <div className="space-y-2">
        <h4 className="text-sm font-medium">Catégories inactives</h4>
        <ul className="space-y-2">
          {inactive.map(category => {
            const action = selected.has(category.id) ? "Retirer" : "Rétablir";
            return <li key={category.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm">{category.name}</span>
              <Button type="button" size="sm" variant="outline" disabled={busy || Boolean(awaitingRead)}
                aria-label={`${action} la catégorie inactive ${category.name}`}
                onClick={() => toggle(category)}>{action}</Button>
            </li>;
          })}
        </ul>
      </div>}
      <p className="text-xs text-muted-foreground">{selected.size} catégorie(s) sélectionnée(s)</p>
      {awaitingRead && busy ? <p role="status">Vérification de l’enregistrement…</p> : failedRefresh || awaitingRead ? <div className="space-y-2">
        <p role="alert">Impossible de revérifier les catégories.{draft && " Vos choix sont conservés."}</p>
        <Button type="button" variant="outline" disabled={refreshing || busy} onClick={retry}>Réessayer</Button>
      </div> : conflict && <div className="space-y-2">
        <p role="alert">Les catégories ont changé pendant votre modification. Notez vos choix au besoin avant de charger la version actuelle.</p>
        <Button type="button" variant="outline" disabled={busy || refreshing} onClick={() => { setDraft(null); setStatus(null); }}>Charger la version actuelle</Button>
      </div>}
      <Button type="button" disabled={!canSave} onClick={submit}>Enregistrer les catégories</Button>
      {status && !unavailable.length && !conflict && !failedRefresh && !awaitingRead && <p role={status.ok ? "status" : "alert"}>{status.text}</p>}
    </section>
  );
}

export default function OwnedPlaceCategories({ place, viewer, onSave, onManagementMissing }: {
  place: string;
  viewer: string;
  onSave?: (ids: string[]) => void;
  onManagementMissing?: () => Promise<boolean>;
}) {
  const cache = useQueryClient();
  const endpoint = `places/${encodeURIComponent(place)}/categories?${new URLSearchParams({ account: viewer })}`;
  const queryKey = ["qmaps-owned-place-categories", viewer, place] as const;
  const blockedRead = useRef<{ endpoint: string; error: QmapsRequestError } | null>(null);
  const [refusal, setRefusal] = useState<typeof blockedRead.current>(null);
  const { missing, read: readCategories, write, canRetry } = useOptionalOwnedSection({
    endpoint, queryKey, checkManagement: onManagementMissing,
    verify: value => verifiedResult(value, place, true), invalid: "Catégories non confirmées.",
  });
  const result = useQuery({
    queryKey,
    // Only retry explicitly while management is uncertain. Do not fetch again
    // when the successful retry re-enables passive refreshes.
    enabled: !missing,
    staleTime: Infinity,
    refetchOnMount: "always",
    refetchOnReconnect: "always",
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      if (blockedRead.current?.endpoint === endpoint) throw blockedRead.current.error;
      try {
        return await readCategories(signal);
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
  const error = refusal?.endpoint === endpoint ? refusal.error : result.error;
  const denied = error instanceof QmapsRequestError && [401, 403, 409].includes(error.status);
  const sessionRejected = sessionRejectedError(error);
  if (missing && !onManagementMissing) return null;
  if (!result.data && error instanceof QmapsRequestError && error.status === 404) return null;
  if (result.isPending) return <p>Chargement des catégories à modifier…</p>;
  if (!result.data || (denied && !sessionRejected)) return <div className="space-y-2">
    <p role="alert">Impossible de charger les catégories.</p>
    {!denied && <Button type="button" variant="outline" disabled={result.isFetching} onClick={() => void result.refetch()}>Réessayer</Button>}
  </div>;
  return <CategoriesEditor key={`${viewer}:${place}`} loaded={result.data} viewer={viewer} refreshing={result.isFetching}
    failedRefresh={result.isError || missing} sessionRejected={sessionRejected} reload={async (signal, verifiedSession) => {
      if (missing && !await canRetry(signal)) return null;
      const blocked = blockedRead.current;
      if (verifiedSession && blocked?.endpoint === endpoint) {
        // Keep focus and reconnect reads blocked until this exact read succeeds.
        try {
          const fresh = await readCategories(signal);
          if (signal.aborted) return null;
          await cache.cancelQueries({ queryKey, exact: true });
          if (signal.aborted || blockedRead.current !== blocked) return null;
          cache.setQueryData(queryKey, fresh);
          blockedRead.current = null;
          setRefusal(null);
          return fresh;
        } catch (error) {
          if (!signal.aborted && error instanceof QmapsRequestError && error.status === 403) {
            setRefusal({ endpoint, error });
          }
          throw error;
        }
      }
      const fresh = await result.refetch();
      return fresh.isSuccess ? fresh.data : null;
    }} save={async (ids, expected, signal) => {
      let reply: unknown;
      try {
        reply = await write(signal, { category_ids: ids, expected });
      } catch (error) {
        if (!signal.aborted && error instanceof QmapsRequestError &&
            (error.status === 403 || sessionRejectedError(error))) {
          const blocked = { endpoint, error };
          blockedRead.current = blocked;
          setRefusal(blocked);
          void cache.cancelQueries({ queryKey, exact: true });
        }
        throwIfUpdateNotAttempted(error, "categories");
        if (error instanceof QmapsRequestError && error.status < 500 && error.status !== 408) throw error;
        return null;
      }
      const verified = verifiedResult(reply, place, false);
      return verified ? verified.category_ids : null;
    }} confirm={async (ids, signal) => {
      await cache.cancelQueries({ queryKey, exact: true });
      if (signal.aborted) return;
      cache.setQueryData(queryKey, (prev?: OwnedCategories) => prev ? {
        ...prev,
        category_ids: ids,
        inactive_assigned: prev.inactive_assigned.filter(category => ids.includes(category.id)),
      } : prev);
      onSave?.(ids);
    }} />;
}
