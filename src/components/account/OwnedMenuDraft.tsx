import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { formatPriceCents } from "@/lib/menuItems";
import { normalizeOwnedMenuFields, type MenuDraftEntry as Entry, type MenuDraftFields as Fields } from "@/lib/ownedMenuDraftFields";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

type Attempt = { requestId: string; fields: Fields };
type Pending = Attempt | "notAttempted";
type Props = { viewer: string; place: string; disabled: boolean };
const empty: Entry = { name: "", description: "", category: "", price: "" };
const unconfirmed = "L’enregistrement du brouillon n’a pas été confirmé. Vérifiez son reçu.";
const success = "Article enregistré en brouillon. Il n’est pas affiché dans le menu public.";
const isRefused = (error: unknown) => error instanceof QmapsRequestError &&
  (error.status === 401 || error.status === 403 || (error.status === 409 && error.message === "Session modifiée"));

function verified(value: unknown, viewer: string, place: string, attempt: Attempt) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  const { requestId, fields } = attempt;
  return row.account === viewer && row.placeId === place && row.requestId === requestId && row.itemId === requestId &&
    row.isAvailable === false && row.name === fields.name && row.description === fields.description &&
    row.category === fields.category && row.priceCents === fields.priceCents && row.currency === fields.currency;
}

async function bounded<T>(signal: AbortSignal, request: (signal: AbortSignal) => Promise<T>) {
  if (signal.aborted) throw new Error("Lecture interrompue");
  const local = new AbortController();
  const abort = () => local.abort();
  signal.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(abort, 9_000);
  try {
    const value = await request(local.signal);
    if (local.signal.aborted) throw new Error("Réponse interrompue");
    return value;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
  }
}

export default function OwnedMenuDraft(props: Props) {
  return <ScopedMenuDraft key={`${props.viewer}:${props.place}`} {...props} />;
}

function ScopedMenuDraft({ viewer, place, disabled }: Props) {
  const heading = useId();
  const prefix = `places/${encodeURIComponent(place)}/owner-menu/drafts`;
  const account = new URLSearchParams({ account: viewer });
  const [entry, setEntry] = useState<Entry>(empty);
  const [preview, setPreview] = useState<Fields | null>(null);
  const [outstanding, setOutstanding] = useState<Pending | null>(null);
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [priceInvalid, setPriceInvalid] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { const request = active.current; active.current = null; request?.abort(); }, []);

  function localReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || active.current || outstanding || refused) return;
    setNotice(null);
    const checked = normalizeOwnedMenuFields(entry);
    setPriceInvalid("invalid" in checked && checked.invalid === "price");
    if ("fields" in checked) setPreview(checked.fields);
    else if (checked.invalid === "text") {
      setNotice({ ok: false, text: "Vérifiez le nom (160 caractères), la description (1 500) et la catégorie (120)." });
    }
  }
  function run(task: (signal: AbortSignal) => Promise<void>) {
    if (disabled || active.current) return;
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    setNotice(null);
    void task(request.signal).finally(() => {
      if (active.current === request) { active.current = null; setBusy(false); }
    });
  }
  function finish() {
    setEntry(empty);
    setPreview(null);
    setOutstanding(null);
    setRefused(false);
    setNotice({ ok: true, text: success });
  }
  function requireSession() { setRefused(true); setNotice(null); }

  async function reread(attempt: Attempt, signal: AbortSignal) {
    try {
      const receipt = await bounded(signal, scoped => ownedApi<unknown>(
        `${prefix}/${encodeURIComponent(attempt.requestId)}?${account}`, "GET", undefined, scoped,
      ));
      if (signal.aborted) return;
      if (verified(receipt, viewer, place, attempt)) return finish();
    } catch (error) {
      if (signal.aborted) return;
      if (isRefused(error)) return requireSession();
    }
    setNotice({ ok: false, text: unconfirmed });
  }
  function confirm() {
    if (!preview || outstanding || refused || disabled || active.current) return;
    const attempt = { requestId: crypto.randomUUID(), fields: preview };
    setPreview(null);
    setOutstanding(attempt);
    run(async signal => {
      try {
        const receipt = await bounded(signal, scoped => ownedApi<unknown>(
          `${prefix}?${account}`, "POST", { ...attempt, confirmed: true }, scoped,
        ));
        if (signal.aborted) return;
        if (verified(receipt, viewer, place, attempt)) return finish();
      } catch (error) {
        if (signal.aborted) return;
        if (isRefused(error)) return requireSession();
        // Only this exact POST refusal rules out a write. A GET cannot clear the pending receipt.
        if (error instanceof QmapsRequestError && error.status === 503 && error.code === "menu_draft_not_attempted") {
          setOutstanding("notAttempted");
          return recover("notAttempted", signal);
        }
        if (error instanceof QmapsRequestError && error.code === undefined && (error.status === 400 || error.status === 422)) {
          setOutstanding(null);
          setNotice({ ok: false, text: "Le brouillon n’a pas été accepté. Votre saisie est conservée." });
          return;
        }
      }
      // The initial write may have succeeded. No branch submits it again.
      await reread(attempt, signal);
    });
  }
  async function recover(pending: Pending, signal: AbortSignal) {
    if (pending === "notAttempted" || refused) {
      try {
        const current = await bounded(signal, currentDirectoryAccount);
        if (signal.aborted) return;
        if (current !== viewer) {
          setRefused(true);
          setNotice({ ok: false, text: "Reconnectez-vous au compte qui a préparé ce brouillon." });
          return;
        }
        setRefused(false);
      } catch {
        if (!signal.aborted) {
          setRefused(true);
          setNotice({ ok: false, text: "Impossible de vérifier la connexion." });
        }
        return;
      }
    }
    if (pending === "notAttempted") {
      setOutstanding(null);
      setNotice({ ok: false, text: "Enregistrement indisponible. Votre saisie est conservée. Vérifiez de nouveau le brouillon avant de réessayer." });
      return;
    }
    await reread(pending, signal);
  }
  function check() {
    if (outstanding) run(signal => recover(outstanding, signal));
  }
  const update = (name: keyof Entry, value: string) => {
    setEntry(current => ({ ...current, [name]: value }));
    if (name === "price") setPriceInvalid(false);
    setNotice(null);
  };

  return <section className="space-y-3 rounded border p-4" aria-labelledby={heading} aria-busy={busy}>
    <h3 id={heading} className="text-lg font-semibold">Ajouter un article au menu</h3>
    {notice && <p role={notice.ok ? "status" : "alert"}>{notice.text}</p>}
    {outstanding ? <>
      {outstanding === "notAttempted" ? busy && <p role="status">Vérification du compte…</p>
        : refused ? <p role="alert">Vérifiez votre connexion avant de relire le reçu privé du brouillon.</p>
        : !notice && <p role="status">{busy ? "Vérification du reçu…" : unconfirmed}</p>}
      <Button type="button" variant="outline" disabled={busy || disabled} onClick={check}>
        {refused || outstanding === "notAttempted" ? "Vérifier ma connexion" : "Vérifier le reçu"}
      </Button>
    </> : preview ? <>
      <p>Vérifiez cet article. Il restera masqué après l’enregistrement.</p>
      <dl className="space-y-1 break-words text-sm">
        <div><dt className="font-semibold">Nom</dt><dd>{preview.name}</dd></div>
        {preview.description && <div><dt className="font-semibold">Description</dt><dd className="whitespace-pre-wrap">{preview.description}</dd></div>}
        {preview.category && <div><dt className="font-semibold">Catégorie</dt><dd>{preview.category}</dd></div>}
        <div><dt className="font-semibold">Prix (CAD)</dt><dd>{preview.priceCents === null ? "Non renseigné" : formatPriceCents(preview.priceCents, "CAD")}</dd></div>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={confirm} disabled={busy || disabled}>Enregistrer le brouillon</Button>
        <Button type="button" variant="outline" onClick={() => setPreview(null)}>Modifier</Button>
      </div>
    </> : <form className="space-y-3" onSubmit={localReview}>
      <p>L’article sera enregistré en brouillon et ne sera pas visible dans le menu public.</p>
      <div><Label htmlFor={`${heading}-name`}>Nom de l’article</Label><Input id={`${heading}-name`} value={entry.name} required maxLength={320} disabled={disabled}
        onChange={event => update("name", event.target.value)} /></div>
      <div><Label htmlFor={`${heading}-description`}>Description</Label><Textarea id={`${heading}-description`} value={entry.description} maxLength={3000} disabled={disabled}
        onChange={event => update("description", event.target.value)} /></div>
      <div><Label htmlFor={`${heading}-category`}>Catégorie</Label><Input id={`${heading}-category`} value={entry.category} maxLength={240} disabled={disabled}
        onChange={event => update("category", event.target.value)} /></div>
      <div><Label htmlFor={`${heading}-price`}>Prix (CAD)</Label><Input id={`${heading}-price`} value={entry.price} inputMode="decimal" maxLength={20} disabled={disabled}
        aria-invalid={priceInvalid} aria-describedby={priceInvalid ? `${heading}-price-error` : undefined} onChange={event => update("price", event.target.value)} />
        {priceInvalid && <p id={`${heading}-price-error`} role="alert">Saisissez un prix en dollars canadiens avec au plus deux décimales.</p>}</div>
      <Button type="submit" disabled={disabled}>Vérifier le brouillon</Button>
    </form>}
  </section>;
}
