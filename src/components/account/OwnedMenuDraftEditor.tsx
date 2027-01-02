import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { formatPriceCents } from "@/lib/menuItems";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";
import { equalOwnedMenuFields, normalizeOwnedMenuFields, type MenuDraftEntry, type MenuDraftFields } from "@/lib/ownedMenuDraftFields";

type Snapshot = { revision: string; fields: MenuDraftFields };
type Attempt = { expectedRevision: string; fields: MenuDraftFields };
type Pending = Attempt & { notAttempted?: { original: MenuDraftFields; entry: MenuDraftEntry } };
type Notice = { ok: boolean; text: string };
type Props = {
  viewer: string; place: string; itemId: string; disabled: boolean; onClose: () => void; onManagementMissing: () => Promise<boolean>;
};
const blank: MenuDraftEntry = { name: "", description: "", category: "", price: "" };
const revision = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const unavailable = "Ce brouillon n’est pas modifiable.";
const conflict = "Le brouillon a changé. Relisez-le avant de reprendre les corrections.";
const unknown = "L’enregistrement des corrections n’a pas été confirmé. Relisez le contenu de cet article.";
const isRefusal = (e: unknown) => e instanceof QmapsRequestError &&
  (e.status === 401 || e.status === 403 || (e.status === 409 && e.message === "Session modifiée"));

function exact(value: unknown, { viewer, place, itemId }: Pick<Props, "viewer" | "place" | "itemId">): Snapshot {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(unavailable);
  const row = value as Record<string, unknown>;
  const { name, description, category, priceCents, currency, revision: rev } = row;
  if (row.account !== viewer || row.placeId !== place || row.itemId !== itemId || row.isAvailable !== false ||
    typeof rev !== "string" || rev.length !== 27 || !revision.test(rev) || !Number.isFinite(Date.parse(rev)) ||
    currency !== "CAD" || typeof name !== "string" || !name.trim() || Array.from(name).length > 160 || /\p{Cc}/u.test(name) ||
    (category !== null && (typeof category !== "string" || Array.from(category).length > 120 || /\p{Cc}/u.test(category))) ||
    (description !== null && (typeof description !== "string" || Array.from(description).length > 1500 || /\p{Cc}/u.test(description.replace(/[\t\r\n]/g, "")))) ||
    (priceCents !== null && (typeof priceCents !== "number" || !Number.isInteger(priceCents) || priceCents < 0 || priceCents > 2_147_483_647)))
    throw new Error(unavailable);
  return { revision: rev, fields: { name, description: typeof description === "string" ? description : null,
    category: typeof category === "string" ? category : null, priceCents: typeof priceCents === "number" ? priceCents : null, currency } };
}

function entryOf(fields: MenuDraftFields): MenuDraftEntry {
  return { name: fields.name, description: fields.description ?? "", category: fields.category ?? "",
    price: fields.priceCents === null ? "" : (fields.priceCents / 100).toFixed(2).replace(".", ",") };
}

async function bounded<T>(outer: AbortSignal, call: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (outer.aborted) throw new Error(unavailable);
  const local = new AbortController();
  const abort = () => local.abort();
  outer.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 8_000);
  try {
    const value = await call(local.signal);
    if (local.signal.aborted) throw new Error(unavailable);
    return value;
  } finally {
    clearTimeout(timer);
    outer.removeEventListener("abort", abort);
  }
}

export default function OwnedMenuDraftEditor({ viewer, place, itemId, disabled, onClose, onManagementMissing }: Props) {
  const id = useId();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [entry, setEntry] = useState(blank);
  const [preview, setPreview] = useState<MenuDraftFields | null>(null);
  const [waiting, setWaiting] = useState<Pending | null>(null);
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [invalidPrice, setInvalidPrice] = useState(false);
  const [finished, setFinished] = useState(false);
  const active = useRef<AbortController | null>(null);
  const route = `places/${encodeURIComponent(place)}/owner-menu/${encodeURIComponent(itemId)}/draft-content?${new URLSearchParams({ account: viewer })}`;
  const readExact = useCallback(async (signal: AbortSignal) => exact(
    await bounded(signal, req => ownedApi<unknown>(route, "GET", undefined, req)), { viewer, place, itemId },
  ), [route, viewer, place, itemId]);

  const clearFields = useCallback(() => {
    setSnapshot(null); setPreview(null); setEntry(blank); setInvalidPrice(false);
  }, []);
  const refuse = useCallback(() => {
    clearFields(); setRefused(true); setNotice(null);
  }, [clearFields]);
  const missing = useCallback(() => {
    setWaiting(null);
    clearFields();
    setNotice({ ok: false, text: unavailable });
    void onManagementMissing();
  }, [clearFields, onManagementMissing]);
  const readInitial = useCallback(async (signal: AbortSignal) => {
    try {
      const current = await readExact(signal);
      if (signal.aborted) return;
      setSnapshot(current); setEntry(entryOf(current.fields));
    } catch (e) {
      if (signal.aborted) return;
      if (isRefusal(e)) refuse();
      else if (e instanceof QmapsRequestError && e.status === 404) missing();
      else { clearFields(); setNotice({ ok: false, text: unavailable }); }
    }
  }, [readExact, refuse, missing, clearFields]);

  const start = useCallback((task: (signal: AbortSignal) => Promise<void>) => {
    if (active.current) return;
    const ctrl = new AbortController();
    active.current = ctrl; setBusy(true); setNotice(null);
    void task(ctrl.signal).catch(() => {
      if (!ctrl.signal.aborted) setNotice({ ok: false, text: unavailable });
    }).finally(() => {
      if (active.current === ctrl) { active.current = null; setBusy(false); }
    });
  }, []);
  useEffect(() => {
    start(readInitial);
    return () => { const ctrl = active.current; active.current = null; ctrl?.abort(); };
  }, [readInitial, start]);
  function run(task: (signal: AbortSignal) => Promise<void>) {
    if (!disabled) start(task);
  }

  function beginReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot || disabled || active.current || waiting || refused || finished) return;
    setNotice(null);
    const fields = normalizeOwnedMenuFields(entry);
    setInvalidPrice("invalid" in fields && fields.invalid === "price");
    if ("invalid" in fields) {
      if (fields.invalid === "text") setNotice({ ok: false, text: "Vérifiez le nom, la description et la catégorie." });
      return;
    }
    if (equalOwnedMenuFields(snapshot.fields, fields.fields)) {
      setNotice({ ok: false, text: "Aucune correction à enregistrer." });
      return;
    }
    setPreview(fields.fields);
  }

  function finish(observed: boolean) {
    clearFields(); setWaiting(null); setRefused(false); setFinished(true);
    setNotice({ ok: true, text: observed ? "Le contenu actuel correspond à vos corrections." : "Corrections enregistrées." });
  }
  async function reread(attempt: Pending, signal: AbortSignal, stale = false) {
    if (stale) { setWaiting(null); clearFields(); }
    try {
      const current = await readExact(signal);
      if (signal.aborted) return;
      if (attempt.notAttempted) {
        // Restore the untrimmed entry only after the same account has read the same private draft.
        setWaiting(null);
        if (current.revision === attempt.expectedRevision && equalOwnedMenuFields(current.fields, attempt.notAttempted.original)) {
          setSnapshot(current);
          setEntry(attempt.notAttempted.entry);
          setNotice({ ok: false, text: "Enregistrement indisponible. Votre saisie est conservée. Vérifiez de nouveau vos corrections." });
        } else {
          clearFields();
          setNotice({ ok: false, text: conflict });
        }
        return;
      }
      if (!stale && current.revision !== attempt.expectedRevision && equalOwnedMenuFields(current.fields, attempt.fields)) return finish(true);
      if (stale || current.revision !== attempt.expectedRevision) {
        setWaiting(null); clearFields(); setNotice({ ok: false, text: conflict });
        return;
      }
    } catch (e) {
      if (signal.aborted) return;
      if (isRefusal(e)) return refuse();
      if (e instanceof QmapsRequestError && e.status === 404) return missing();
    }
    setNotice({ ok: false, text: attempt.notAttempted
      ? "Corrections non enregistrées. Relisez le brouillon pour reprendre votre saisie." : stale ? conflict : unknown });
  }
  function confirm() {
    if (!preview || !snapshot || refused || disabled || active.current || waiting || finished) return;
    const attempt = { expectedRevision: snapshot.revision, fields: preview };
    setPreview(null); setWaiting(attempt);
    run(async signal => {
      try {
        const current = exact(await bounded(signal, req => ownedApi<unknown>(route, "PUT", { ...attempt, confirmed: true }, req)),
          { viewer, place, itemId });
        if (signal.aborted) return;
        if (current.revision !== attempt.expectedRevision && equalOwnedMenuFields(current.fields, attempt.fields)) return finish(false);
      } catch (e) {
        if (signal.aborted) return;
        if (isRefusal(e)) return refuse();
        if (e instanceof QmapsRequestError) {
          // A failed read or a generic outage cannot prove the write was never started.
          if (e.status === 503 && e.code === "menu_draft_content_not_attempted") {
            const pending = { ...attempt, notAttempted: { original: snapshot.fields, entry } };
            setWaiting(pending);
            return reread(pending, signal);
          }
          if (e.status === 409 && e.message === "Le brouillon a changé depuis sa lecture") return reread(attempt, signal, true);
          if (e.status === 404) return missing();
          if (e.code === undefined && (e.status === 400 || e.status === 422)) {
            setWaiting(null); setNotice({ ok: false, text: "Les corrections ne sont pas acceptées. Votre saisie est conservée." }); return;
          }
        }
      }
      await reread(attempt, signal);
    });
  }

  function verifySession() {
    run(async signal => {
      try {
        const account = await bounded(signal, currentDirectoryAccount);
        if (signal.aborted) return;
        if (account !== viewer) {
          setNotice({ ok: false, text: "Reconnectez-vous au compte qui gère cette fiche." });
          return;
        }
        setRefused(false);
        if (waiting) await reread(waiting, signal);
        else await readInitial(signal);
      } catch {
        if (!signal.aborted) setNotice({ ok: false, text: "Impossible de vérifier la connexion." });
      }
    });
  }

  function update(field: keyof MenuDraftEntry, value: string) {
    setEntry(current => ({ ...current, [field]: value })); setNotice(null);
    if (field === "price") setInvalidPrice(false);
  }

  return <section className="space-y-3" aria-label="Corrections du brouillon" aria-busy={busy}>
    <h4 className="font-semibold">Corrections du brouillon</h4>
    {notice && <p role={notice.ok ? "status" : "alert"}>{notice.text}</p>}
    {busy && <p role="status">Vérification du brouillon…</p>}
    {refused ? <>
      <p role="alert">Vérifiez votre connexion avant de relire le contenu de ce brouillon.</p>
      <Button type="button" variant="outline" disabled={disabled || busy} onClick={verifySession}>Vérifier ma connexion</Button>
    </> : finished ? null : waiting ? <Button type="button" variant="outline" disabled={disabled || busy}
      onClick={() => run(signal => reread(waiting, signal))}>Relire les corrections</Button>
      : preview ? <>
        <p>Vérifiez les corrections. L’article restera masqué.</p>
        <dl className="space-y-1 break-words text-sm">
          <div><dt className="font-semibold">Nom</dt><dd>{preview.name}</dd></div>
          {preview.description && <div><dt className="font-semibold">Description</dt><dd className="whitespace-pre-wrap">{preview.description}</dd></div>}
          {preview.category && <div><dt className="font-semibold">Catégorie</dt><dd>{preview.category}</dd></div>}
          <div><dt className="font-semibold">Prix (CAD)</dt><dd>{preview.priceCents === null ? "Non renseigné" : formatPriceCents(preview.priceCents, "CAD")}</dd></div>
        </dl>
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={disabled || busy} onClick={confirm}>Enregistrer les corrections</Button>
          <Button type="button" variant="outline" onClick={() => setPreview(null)}>Reprendre la saisie</Button>
        </div>
      </> : snapshot ? <form className="space-y-3" onSubmit={beginReview}>
        <p>Les corrections ne publieront pas cet article.</p>
        <div><Label htmlFor={id + "-name"}>Nom de l’article</Label><Input id={id + "-name"} name="name" value={entry.name} required
          disabled={disabled || busy} maxLength={320} onChange={e => update("name", e.target.value)} /></div>
        <div><Label htmlFor={id + "-description"}>Description</Label><Textarea id={id + "-description"} name="description" value={entry.description}
          disabled={disabled || busy} maxLength={3000} onChange={e => update("description", e.target.value)} /></div>
        <div><Label htmlFor={id + "-category"}>Catégorie</Label><Input id={id + "-category"} name="category" value={entry.category}
          disabled={disabled || busy} maxLength={240} onChange={e => update("category", e.target.value)} /></div>
        <div><Label htmlFor={id + "-price"}>Prix (CAD)</Label><Input id={id + "-price"} name="price" value={entry.price}
          disabled={disabled || busy} inputMode="decimal" maxLength={20} aria-invalid={invalidPrice}
          aria-describedby={invalidPrice ? id + "-price-error" : undefined} onChange={e => update("price", e.target.value)} />
          {invalidPrice && <p id={id + "-price-error"} role="alert">Saisissez un prix en dollars canadiens avec au plus deux décimales.</p>}</div>
        <Button type="submit" disabled={disabled || busy}>Vérifier les corrections</Button>
      </form> : <Button type="button" variant="outline" disabled={disabled || busy} onClick={() => run(readInitial)}>Relire le brouillon</Button>}
    <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Revenir au menu</Button>
  </section>;
}
