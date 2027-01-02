import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import OwnedMenuDraftEditor from "./OwnedMenuDraftEditor";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { formatPriceCents } from "@/lib/menuItems";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

type ItemState = { itemId: string; isAvailable: boolean; revision: string };
type Item = ItemState & { name: string | null; category: string | null; description: string | null; priceCents: number | null; currency: string | null };
type Menu = { items: Item[]; nextCursor: string | null; usedCursors: string[] };
type Attempt = { item: Item; target: boolean; conflict?: true };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const version = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const cursor = /^[A-Za-z0-9_-]{1,128}$/;
const unavailable = "La disponibilité n’a pas été confirmée.";
const changed = "La disponibilité de cet article a changé depuis sa lecture";
const publicationRefusals = ["Publication suspendue", "Acceptez les conditions de publication dans votre compte QMAPS."];
const isRefused = (value: unknown) => value instanceof QmapsRequestError &&
  (value.status === 401 || (value.status === 403 && !publicationRefusals.includes(value.message)) || (value.status === 409 && value.message === "Session modifiée"));
const object = (value: unknown) => value !== null && typeof value === "object" && !Array.isArray(value)
  ? value as Record<string, unknown> : null;
const label = (yes: boolean) => yes ? "Disponible" : "Indisponible";
const nameOf = (item: Item) => item.name ?? "Article sans nom publiable";

function privateScope(value: unknown, viewer: string, place: string) {
  const row = object(value);
  if (!row || row.account !== viewer || row.placeId !== place) throw new Error("Compte ou fiche non confirmé.");
  return row;
}
function itemState(row: Record<string, unknown> | null): ItemState {
  if (!row || typeof row.itemId !== "string" || row.itemId.length !== 36 || !uuid.test(row.itemId) ||
      typeof row.isAvailable !== "boolean" || typeof row.revision !== "string" || row.revision.length !== 27 || !version.test(row.revision) ||
      !Number.isFinite(Date.parse(row.revision))) throw new Error("Article non confirmé.");
  return { itemId: row.itemId, isAvailable: row.isAvailable, revision: row.revision };
}
function boundedText(value: unknown, length: number, paragraphs = false): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !value.trim() || Array.from(value).length > length ||
      /\p{Cc}/u.test(paragraphs ? value.replace(/[\t\r\n]/g, "") : value)) throw new Error("Article non confirmé.");
  return value;
}
function verifyPage(value: unknown, viewer: string, place: string, previous: Menu | null, after: string | null): Menu {
  const { items, nextCursor } = privateScope(value, viewer, place);
  const usedCursors = [...(previous?.usedCursors ?? []), ...(after ? [after] : [])];
  if (!Array.isArray(items) || items.length > 50 ||
      (nextCursor !== null && (typeof nextCursor !== "string" || !cursor.test(nextCursor) || usedCursors.includes(nextCursor))))
    throw new Error("Page du menu non confirmée.");
  const known = new Set(previous?.items.map(item => item.itemId));
  const page = items.map(value => {
    const row = object(value);
    const item = itemState(row);
    if (!row || known.has(item.itemId)) throw new Error("Article déjà lu.");
    known.add(item.itemId);
    const price = row.priceCents;
    const currency = row.currency;
    const validPrice = typeof price === "number" && Number.isInteger(price) && price >= 0 && price <= 2_147_483_647 &&
      typeof currency === "string" && /^[A-Za-z]{3}$/.test(currency) && currency.length === 3;
    return { ...item, name: boundedText(row.name, 160), category: boundedText(row.category, 120),
      description: boundedText(row.description, 1500, true), priceCents: validPrice ? price : null, currency: validPrice ? currency : null };
  });
  return { items: [...(previous?.items ?? []), ...page], nextCursor: typeof nextCursor === "string" ? nextCursor : null, usedCursors };
}

async function timed<T>(outer: AbortSignal, request: (signal: AbortSignal) => Promise<T>) {
  const inner = new AbortController();
  const abort = () => inner.abort();
  if (outer.aborted) abort();
  outer.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(abort, 8000);
  try {
    const value = await request(inner.signal);
    if (inner.signal.aborted) throw new Error("Délai de réponse dépassé.");
    return value;
  } finally {
    clearTimeout(timeout);
    outer.removeEventListener("abort", abort);
  }
}

function ItemCopy({ item }: { item: Item }) {
  return <div className="space-y-1 break-words text-sm">
    <p className="font-medium">{nameOf(item)}</p>
    {item.category && <p>{item.category}</p>}
    {item.description && <p className="whitespace-pre-wrap">{item.description}</p>}
    {item.priceCents !== null && item.currency && <p>{formatPriceCents(item.priceCents, item.currency)}</p>}
  </div>;
}

export default function OwnedMenuAvailability({ viewer, place, disabled, canEditDraft, onManagementMissing }: {
  viewer: string; place: string; disabled: boolean; canEditDraft: boolean; onManagementMissing: () => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [review, setReview] = useState<Attempt | null>(null);
  const [awaiting, setAwaiting] = useState<Attempt | null>(null);
  const [refreshNeeded, setRefreshNeeded] = useState(false);
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const work = useRef<AbortController | null>(null);
  useEffect(() => () => { work.current?.abort(); work.current = null; }, []);
  const resource = `places/${encodeURIComponent(place)}/owner-menu`;
  const path = (id?: string, next?: string) => resource + (id ? "/" + encodeURIComponent(id) : "") + "?" +
    new URLSearchParams({ account: viewer, ...(next ? { cursor: next } : {}) });

  function refuse() {
    setRefused(true);
    setReview(null);
    setMenu(null);
    setNotice(null);
  }

  function missing() {
    // A missing article is not proof of a transfer. Drop stale rows and recheck the merchant catalogue.
    setMenu(null);
    setAwaiting(null);
    setNotice({ ok: false, message: "Le menu ou cet article n’est pas disponible pour cette fiche." });
    void onManagementMissing();
  }

  function run(task: (signal: AbortSignal) => Promise<void>) {
    if (work.current || disabled) return;
    const controller = new AbortController();
    work.current = controller;
    setNotice(null);
    setBusy(true);
    void task(controller.signal).catch(error => {
      if (controller.signal.aborted) return;
      if (isRefused(error)) refuse();
      else if (error instanceof QmapsRequestError && error.status === 404) missing();
      else setNotice({ ok: false, message: "Impossible de vérifier le menu de cette fiche." });
    }).finally(() => {
      if (work.current === controller) { work.current = null; setBusy(false); }
    });
  }

  async function readPage(signal: AbortSignal, previous: Menu | null, next: string | null) {
    const value = await timed(signal, bounded => ownedApi<unknown>(path(undefined, next ?? undefined), "GET", undefined, bounded));
    if (signal.aborted) return;
    setMenu(verifyPage(value, viewer, place, previous, next));
    if (!previous) setRefreshNeeded(false);
  }

  function listFirst() {
    run(async signal => {
      setOpen(true);
      setMenu(null);
      await readPage(signal, null, null);
    });
  }

  function finish(state: ItemState, intent: Attempt, observed: boolean) {
    if (state.itemId !== intent.item.itemId || state.isAvailable !== intent.target || state.revision === intent.item.revision) return false;
    setAwaiting(null);
    setMenu(previous => previous ? { ...previous, items: previous.items.map(item => item.itemId === state.itemId ? { ...item, ...state } : item) } : null);
    // A later read proves only the current availability, not that the item's
    // other fields are still the ones shown during the old review.
    setRefreshNeeded(observed);
    setNotice({ ok: true, message: observed ? "La disponibilité actuelle correspond à votre choix." : "Disponibilité enregistrée." });
    return true;
  }

  async function reconcile(intent: Attempt, signal: AbortSignal) {
    try {
      const value = await timed(signal, bounded => ownedApi<unknown>(path(intent.item.itemId), "GET", undefined, bounded));
      if (signal.aborted) return;
      const state = itemState(privateScope(value, viewer, place));
      if (state.itemId !== intent.item.itemId) throw new Error(unavailable);
      if (finish(state, intent, true)) return;
      setAwaiting(null);
      if (intent.conflict || state.revision !== intent.item.revision || state.isAvailable !== intent.item.isAvailable) {
        setRefreshNeeded(true);
        setNotice({ ok: false, message: "L’article a changé. Relisez la liste avant de modifier sa disponibilité." });
      } else setNotice({ ok: false, message: "La disponibilité est inchangée. Vous pouvez revoir votre choix." });
    } catch (error) {
      if (signal.aborted) return;
      if (isRefused(error)) refuse();
      else if (error instanceof QmapsRequestError && error.status === 404) missing();
      else setNotice({ ok: false, message: unavailable });
    }
  }

  function submit() {
    if (!review || awaiting || refused || busy || disabled || refreshNeeded) return;
    const intent = review;
    run(async signal => {
      setReview(null);
      try {
        const value = await timed(signal, bounded => ownedApi<unknown>(path(intent.item.itemId), "PUT", {
          expected: { isAvailable: intent.item.isAvailable, revision: intent.item.revision },
          isAvailable: intent.target, confirmed: true,
        }, bounded));
        const state = itemState(privateScope(value, viewer, place));
        if (signal.aborted || finish(state, intent, false)) return;
      } catch (error) {
        if (signal.aborted) return;
        if (isRefused(error)) { setAwaiting(intent); refuse(); return; }
        if (error instanceof QmapsRequestError) {
          if (error.status === 409 && error.message === changed) {
            const stale = { ...intent, conflict: true as const };
            setAwaiting(stale);
            await reconcile(stale, signal);
            return;
          }
          if (error.status === 404) return missing();
          if ([400, 403, 422].includes(error.status)) {
            setNotice({ ok: false, message: error.message });
            return;
          }
        }
      }
      setAwaiting(intent);
      await reconcile(intent, signal);
    });
  }

  function verifySession() {
    run(async signal => {
      const account = await timed(signal, currentDirectoryAccount);
      if (signal.aborted) return;
      if (account !== viewer) {
        setNotice({ ok: false, message: "Reconnectez-vous au compte qui gère cette fiche avant de relire le menu." });
        return;
      }
      setRefused(false);
      if (awaiting) await reconcile(awaiting, signal);
      else await readPage(signal, null, null);
    });
  }

  if (!open) return <Button type="button" variant="outline" disabled={disabled} onClick={listFirst}>Gérer la disponibilité du menu</Button>;
  const locked = busy || disabled || !!awaiting || refreshNeeded || !!review;
  return <section className="space-y-3 rounded border p-3" aria-label="Disponibilité du menu">
    <h3 className="font-semibold">Disponibilité du menu</h3>
    {notice && <p role={notice.ok ? "status" : "alert"}>{notice.message}</p>}
    {refused ? <div className="space-y-2">
      <p role="alert">Vérifiez votre connexion avant de relire ce menu privé.</p>
      <Button type="button" variant="outline" disabled={busy || disabled} onClick={verifySession}>Vérifier ma connexion</Button>
    </div> : editing && canEditDraft ? <OwnedMenuDraftEditor key={editing} itemId={editing} viewer={viewer} place={place}
      disabled={disabled} onManagementMissing={onManagementMissing} onClose={() => { setMenu(null); setEditing(null); setRefreshNeeded(true); }} />
      : review ? <div className="space-y-2" role="group" aria-label="Vérifier la disponibilité de l’article">
      <ItemCopy item={review.item} />
      <p>Disponibilité actuelle · {label(review.item.isAvailable)}</p>
      <p>Nouvelle disponibilité · {label(review.target)}</p>
      <p>{review.target ? "L’article existant pourra apparaître dans le menu public." : "L’article ne s’affichera plus dans le menu public."} Le contenu et le prix restent inchangés.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={busy || disabled} onClick={submit}>Confirmer la disponibilité</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => setReview(null)}>Garder la disponibilité actuelle</Button>
      </div>
    </div> : <>
      <p className="text-sm">{canEditDraft ? "Choisissez la disponibilité d’un article ou corrigez un brouillon en dollars canadiens."
        : "Seule la disponibilité des articles existants peut être modifiée ici."}</p>
      {busy && <p role="status">Vérification du menu privé…</p>}
      {awaiting ? <Button type="button" variant="outline" disabled={busy || disabled}
        onClick={() => run(signal => reconcile(awaiting, signal))}>Relire la disponibilité</Button>
        : <Button type="button" variant="outline" disabled={busy || disabled} onClick={listFirst}>Relire la liste</Button>}
      {menu?.items.length === 0 && <p>Aucun article pour cette fiche.</p>}
      {!!menu?.items.length && <ul className="space-y-2">{menu.items.map(item => <li key={item.itemId} className="space-y-1 rounded border p-2">
        <ItemCopy item={item} />
        <p className="text-sm">{label(item.isAvailable)}</p>
        <Button type="button" variant="outline" disabled={locked || (!item.isAvailable && !item.name)}
          onClick={() => setReview({ item, target: !item.isAvailable })}>{item.isAvailable ? "Marquer indisponible" : "Marquer disponible"}</Button>
        {canEditDraft && !item.isAvailable && (!item.currency || item.currency === "CAD") && <Button type="button" variant="outline"
          disabled={locked} onClick={() => setEditing(item.itemId)}>Corriger le brouillon</Button>}
      </li>)}</ul>}
      {menu?.nextCursor && <Button type="button" variant="outline" disabled={locked}
        onClick={() => run(signal => readPage(signal, menu, menu.nextCursor))}>Articles suivants</Button>}
      <Button type="button" variant="ghost" disabled={busy || !!awaiting} onClick={() => {
        setOpen(false); setMenu(null); setNotice(null); setRefreshNeeded(false);
      }}>Fermer la gestion du menu</Button>
    </>}
  </section>;
}
