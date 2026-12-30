import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { ownedApi, QmapsRequestError, withOwnedRequestDeadline } from "@/lib/ownedApi";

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
  reload: (sessionVerified?: boolean) => Promise<OwnedCategories | null>;
  save: (ids: string[], expected: string[]) => Promise<string[] | null>;
  confirm: (ids: string[]) => Promise<void>;
}) {
  const [draft, setDraft] = useState<{ selected: Set<string>; baseline: Set<string> } | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const [awaitingRead, setAwaitingRead] = useState<Set<string> | null>(null);
  const [savedReceipt, setSavedReceipt] = useState<{ prior: OwnedCategories; verified: string[] } | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [accountChanged, setAccountChanged] = useState(false);
  const sessionRead = useRef<AbortController | null>(null);
  useEffect(() => () => sessionRead.current?.abort(), []);
  const saving = useRef(false);
  const shownIds = savedReceipt?.prior === loaded ? savedReceipt.verified : loaded.category_ids;
  useEffect(() => {
    if (savedReceipt && savedReceipt.prior !== loaded) setSavedReceipt(c => c === savedReceipt ? null : c);
  }, [loaded, savedReceipt]);
  const stored = useMemo(() => new Set(shownIds), [shownIds]);
  const selected = draft?.selected ?? stored;
  const conflict = draft !== null && !sameSet(draft.baseline, stored);
  const dirty = draft !== null && !sameSet(selected, stored);
  const canSave = dirty && !conflict && !busy && !refreshing && !failedRefresh && !awaitingRead
    && !sessionRejected && !accountChanged;
  const catalogue = loaded.catalogue;
  const inactive = loaded.inactive_assigned.filter(category => stored.has(category.id));
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? catalogue.filter(c => c.name.toLowerCase().includes(q)) : catalogue;
  }, [catalogue, filter]);

  function toggle(catId: string) {
    const nextSelected = new Set(selected);
    if (nextSelected.has(catId)) nextSelected.delete(catId); else nextSelected.add(catId);
    setDraft(sameSet(nextSelected, stored) ? null : { selected: nextSelected, baseline: draft?.baseline ?? stored });
    setStatus(null);
  }
  async function run(work: () => Promise<void>) {
    if (saving.current) return;
    saving.current = true; setBusy(true);
    try { await work(); } finally { saving.current = false; setBusy(false); }
  }
  async function saved(verified: string[]) {
    await confirm(verified);
    setSavedReceipt({ prior: loaded, verified });
    setDraft(null);
    setStatus({ ok: true, text: "Catégories enregistrées." });
  }
  async function reconcile(submitted: Set<string>, verifiedSession?: AbortSignal) {
    const actual = await reload(Boolean(verifiedSession));
    if (!actual || verifiedSession?.aborted) return;
    setAwaitingRead(null);
    if (sameSet(new Set(actual.category_ids), submitted)) await saved(actual.category_ids);
    else setStatus({ ok: false, text: uncertainReceipt });
  }
  async function submit() {
    if (!draft || !canSave) return;
    const submitted = new Set(selected);
    await run(async () => {
      setStatus(null);
      try {
        const receipt = await save(sortedIds(submitted), sortedIds(draft.baseline));
        if (receipt && sameSet(new Set(receipt), submitted)) await saved(receipt);
        else { setAwaitingRead(submitted); await reconcile(submitted); }
      } catch (error) {
        if (revisionConflict(error)) await reload();
        setStatus({ ok: false, text: error instanceof Error ? error.message : "Modifications non enregistrées." });
      }
    });
  }
  function retry() {
    void run(async () => { if (awaitingRead) await reconcile(awaitingRead); else await reload(); });
  }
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
              onClick={() => toggle(cat.id)} className="flex w-full items-center justify-between p-3 text-left hover:bg-accent/30">
              <span className="flex items-center gap-2 text-sm">{cat.icon && <span>{cat.icon}</span>}<span>{cat.name}</span></span>
              <span className={`flex h-5 w-5 items-center justify-center rounded border ${isSel ? "bg-primary text-primary-foreground" : ""}`}>{isSel && "✓"}</span>
            </button>;
          })}
      </div>
      {inactive.length > 0 && <div className="space-y-2">
        <h4 className="text-sm font-medium">Catégories inactives</h4>
        <ul className="space-y-2">
          {inactive.map(category => {
            const action = selected.has(category.id) ? "Retirer" : "Rétablir";
            return <li key={category.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm">{category.name}</span>
              <Button type="button" size="sm" variant="outline" disabled={busy || Boolean(awaitingRead)}
                aria-label={`${action} la catégorie inactive ${category.name}`}
                onClick={() => toggle(category.id)}>{action}</Button>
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
      {status && !conflict && !failedRefresh && !awaitingRead && <p role={status.ok ? "status" : "alert"}>{status.text}</p>}
    </section>
  );
}

export default function OwnedPlaceCategories({ place, viewer, onSave }: {
  place: string;
  viewer: string;
  onSave?: (ids: string[]) => void;
}) {
  const cache = useQueryClient();
  const endpoint = `places/${encodeURIComponent(place)}/categories?${new URLSearchParams({ account: viewer })}`;
  const queryKey = ["qmaps-owned-place-categories", viewer, place] as const;
  const blockedRead = useRef<{ endpoint: string; error: QmapsRequestError } | null>(null);
  const result = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      if (blockedRead.current?.endpoint === endpoint) throw blockedRead.current.error;
      try {
        const value = await withOwnedRequestDeadline(signal,
          bounded => ownedApi<unknown>(endpoint, "GET", undefined, bounded),
        );
        const loaded = verifiedResult(value, place, true);
        if (!loaded) throw new Error("Catégories non confirmées.");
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
  const denied = result.error instanceof QmapsRequestError && [401, 403, 409].includes(result.error.status);
  const sessionRejected = sessionRejectedError(result.error);
  if (result.error instanceof QmapsRequestError && result.error.status === 404) return null;
  if (result.isPending) return <p>Chargement des catégories à modifier…</p>;
  if (!result.data || (denied && !sessionRejected)) return <div className="space-y-2">
    <p role="alert">Impossible de charger les catégories.</p>
    {!denied && <Button type="button" variant="outline" disabled={result.isFetching} onClick={() => void result.refetch()}>Réessayer</Button>}
  </div>;
  return <CategoriesEditor key={`${viewer}:${place}`} loaded={result.data} viewer={viewer} refreshing={result.isFetching}
    failedRefresh={result.isError} sessionRejected={sessionRejected} reload={async (sessionVerified = false) => {
      if (sessionVerified && blockedRead.current?.endpoint === endpoint) blockedRead.current = null;
      const fresh = await result.refetch();
      return fresh.isSuccess ? fresh.data : null;
    }} save={async (ids, expected) => {
      let reply: unknown;
      try {
        reply = await withOwnedRequestDeadline(undefined,
          signal => ownedApi<unknown>(endpoint, "PUT", { category_ids: ids, expected }, signal),
        );
      } catch (error) {
        if (error instanceof QmapsRequestError && error.status < 500 && error.status !== 408) throw error;
        return null;
      }
      const verified = verifiedResult(reply, place, false);
      return verified ? verified.category_ids : null;
    }} confirm={async (ids) => {
      await cache.cancelQueries({ queryKey, exact: true });
      cache.setQueryData(queryKey, (prev?: OwnedCategories) => prev ? {
        ...prev,
        category_ids: ids,
        inactive_assigned: prev.inactive_assigned.filter(category => ids.includes(category.id)),
      } : prev);
      onSave?.(ids);
    }} />;
}
