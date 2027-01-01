import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { publicContentUrl } from "@/lib/businessContent";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

type Fields = { title: string; body: string; linkUrl: string; published: boolean };
type StorefrontAction = Fields & { id: string };
type Attempt = { expected: StorefrontAction | null; fields: Fields; conflict?: true };
const blank: Fields = { title: "", body: "", linkUrl: "", published: false };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const conflictMessage = "Le bouton d’action a changé depuis sa lecture";
const termsRequired = "Acceptez les conditions de publication dans votre compte QMAPS.";
const uncertain = "L’enregistrement n’a pas été confirmé.";
const publicationState = (published: boolean) => published ? "Publié sur la fiche" : "Brouillon, non affiché sur la fiche";
const isRefused = (error: unknown): error is QmapsRequestError => error instanceof QmapsRequestError &&
  (error.status === 401 || (error.status === 403 && error.message !== termsRequired) ||
    (error.status === 409 && error.message === "Session modifiée"));
const record = (value: unknown) => value && typeof value === "object" && !Array.isArray(value)
  ? value as Record<string, unknown> : null;
const sameContent = (a: Fields, b: Fields) => a.title === b.title && a.body === b.body && a.linkUrl === b.linkUrl;
const sameFields = (a: Fields, b: Fields) => sameContent(a, b) && a.published === b.published;
const sameRevision = (a: StorefrontAction | null, b: StorefrontAction | null) =>
  a && b ? a.id === b.id && sameFields(a, b) : a === b;
const exactResult = (actual: StorefrontAction | null, attempt: Attempt): actual is StorefrontAction =>
  !!actual && (!attempt.expected || actual.id === attempt.expected.id) && sameFields(actual, attempt.fields);

function parse(value: unknown, viewer: string, place: string): StorefrontAction | null {
  const result = record(value);
  if (!result || result.account !== viewer || result.placeId !== place) throw new Error("Bouton d’action non vérifié.");
  if (result.action === null) return null;
  const action = record(result.action);
  if (!action || typeof action.id !== "string" || action.id.length !== 36 || !uuid.test(action.id) ||
      typeof action.title !== "string" || typeof action.body !== "string" || typeof action.linkUrl !== "string" ||
      typeof action.published !== "boolean") throw new Error("Bouton d’action non vérifié.");
  // Keep the expected revision verbatim, even when it comes from an earlier editor.
  return { id: action.id, title: action.title, body: action.body, linkUrl: action.linkUrl, published: action.published };
}

async function bounded<T>(signal: AbortSignal, request: (signal: AbortSignal) => Promise<T>) {
  const local = new AbortController();
  const abort = () => local.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  const timer = setTimeout(abort, 8000);
  try {
    const result = await request(local.signal);
    if (local.signal.aborted) throw new Error("Délai de réponse dépassé.");
    return result;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

function Choice({ value }: { value: Fields | null }) {
  if (!value) return <p>Aucun bouton enregistré pour cette fiche.</p>;
  return <dl className="space-y-1 break-words text-sm">
    <div><dt className="font-semibold">Texte du bouton</dt><dd>{value.title}</dd></div>
    {value.body && <div><dt className="font-semibold">Description</dt><dd className="whitespace-pre-wrap">{value.body}</dd></div>}
    <div><dt className="font-semibold">Destination HTTPS</dt><dd className="break-all">{value.linkUrl}</dd></div>
    <div><dt className="font-semibold">Visibilité</dt><dd>{publicationState(value.published)}</dd></div>
  </dl>;
}

export default function OwnedStorefrontAction({ viewer, place, disabled, onManagementMissing }: {
  place: string; viewer: string; disabled: boolean; onManagementMissing: () => Promise<boolean>;
}) {
  const endpoint = `places/${encodeURIComponent(place)}/storefront-action?${new URLSearchParams({ account: viewer })}`;
  const [baseline, setBaseline] = useState<StorefrontAction | null | undefined>(undefined);
  const [draft, setDraft] = useState<Fields | null>(null);
  const [review, setReview] = useState<Attempt | null>(null);
  const [waiting, setWaiting] = useState<Attempt | null>(null);
  const [changed, setChanged] = useState(false);
  const [refused, setRefused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const active = useRef<AbortController | null>(null);
  const read = useCallback(async (signal: AbortSignal) => parse(await bounded(signal, abort =>
    ownedApi<unknown>(endpoint, "GET", undefined, abort)), viewer, place), [endpoint, viewer, place]);

  const reportRead = useCallback((error: unknown) => {
    if (isRefused(error)) {
      setRefused(true);
      setReview(null);
      setNotice(null);
    } else if (error instanceof QmapsRequestError && error.status === 404) {
      setBaseline(undefined);
      void onManagementMissing();
      setNotice({ ok: false, message: "Le bouton d’action n’est pas accessible sur ce serveur ou pour cette fiche." });
    } else setNotice({ ok: false, message: "Impossible de relire le bouton d’action de cette fiche." });
  }, [onManagementMissing]);

  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    void read(controller.signal).then(result => {
      if (!controller.signal.aborted) setBaseline(result);
    }, error => {
      if (!controller.signal.aborted) reportRead(error);
    }).finally(() => {
      if (active.current === controller) { active.current = null; setBusy(false); }
    });
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [read, reportRead]);

  function run(work: (signal: AbortSignal) => Promise<void>) {
    if (active.current || disabled) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setNotice(null);
    void work(controller.signal).catch(error => {
      if (!controller.signal.aborted) reportRead(error);
    }).finally(() => {
      if (active.current === controller) { active.current = null; setBusy(false); }
    });
  }

  function finish(action: StorefrontAction, observed: boolean) {
    setBaseline(action);
    setDraft(null);
    setWaiting(null);
    setChanged(false);
    setNotice({ ok: true, message: observed ? "Le bouton actuel correspond à votre choix." : "Bouton d’action enregistré." });
  }

  async function reconcile(attempt: Attempt, signal: AbortSignal) {
    try {
      const actual = await read(signal);
      if (signal.aborted) return;
      if (exactResult(actual, attempt)) { finish(actual, true); return; }
      setBaseline(actual);
      setWaiting(null);
      if (attempt.conflict || !sameRevision(actual, attempt.expected)) {
        setChanged(true);
      } else setNotice({ ok: false, message: "La relecture retrouve la version précédente. Vérifiez votre brouillon avant de confirmer à nouveau." });
    } catch (error) {
      if (signal.aborted) return;
      if (isRefused(error) || (error instanceof QmapsRequestError && error.status === 404)) reportRead(error);
      else setNotice({ ok: false, message: uncertain });
    }
  }

  function submit() {
    if (!review || waiting || refused || changed || busy || disabled) return;
    const attempt = review;
    run(async signal => {
      setReview(null);
      try {
        const value = await bounded(signal, abort => ownedApi<unknown>(endpoint, "PUT", { ...attempt, confirmed: true }, abort));
        const actual = parse(value, viewer, place);
        if (signal.aborted) return;
        if (exactResult(actual, attempt)) { finish(actual, false); return; }
      } catch (error) {
        if (signal.aborted) return;
        if (isRefused(error)) {
          setWaiting(attempt);
          reportRead(error);
          return;
        }
        if (error instanceof QmapsRequestError) {
          if (error.status === 503 && error.code === "storefront_action_not_attempted") {
            setNotice({ ok: false, message: "Le bouton d’action n’a pas été enregistré. Votre saisie est conservée. Vérifiez-la avant de confirmer à nouveau." });
            return;
          }
          if (error.status === 409 && error.message === conflictMessage) {
            const stale = { ...attempt, conflict: true as const };
            setWaiting(stale);
            await reconcile(stale, signal);
            return;
          }
          if (error.status === 404) { reportRead(error); return; }
          if ([400, 403, 422].includes(error.status)) {
            setNotice({ ok: false, message: error.message });
            return;
          }
        }
      }
      setWaiting(attempt);
      await reconcile(attempt, signal);
    });
  }

  function reread() {
    run(async signal => {
      if (refused) {
        const actor = await bounded(signal, currentDirectoryAccount);
        if (signal.aborted) return;
        if (actor !== viewer) {
          setNotice({ ok: false, message: "Reconnectez-vous au compte qui gère cette fiche pour poursuivre." });
          return;
        }
        setRefused(false);
      }
      if (waiting) await reconcile(waiting, signal);
      else setBaseline(await read(signal));
    });
  }

  const value = draft ?? baseline ?? blank;
  const href = publicContentUrl(value.linkUrl.trim());
  const title = value.title.trim();
  const body = value.body.trim();
  const valid = title.length > 0 && title.length <= 100 && !/\p{Cc}/u.test(title) && body.length <= 2000 &&
    !/\p{Cc}/u.test(body.replace(/[\r\n\t]/g, "")) && href !== null && href.length <= 2048;
  const hideOnly = baseline?.published === true && value.published === false && sameContent(value, baseline);
  const next = hideOnly ? { title: value.title, body: value.body, linkUrl: value.linkUrl, published: false }
    : valid && href ? { title, body, linkUrl: href, published: value.published } : null;
  const locked = busy || disabled || !!waiting || changed;
  const canReview = baseline !== undefined && !!draft && !!next && !locked &&
    (!baseline || !sameFields(next, baseline));

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canReview || !next || baseline === undefined) return;
    setNotice(null);
    setReview({ expected: baseline, fields: next });
  }

  return <section aria-label="Bouton d’action" className="space-y-3 rounded border p-3">
    <h3 className="font-semibold">Bouton d’action</h3>
    {notice && <p role={notice.ok ? "status" : "alert"}>{notice.message}</p>}
    {refused ? <div className="space-y-2">
      <p role="alert">Vérifiez votre connexion avant de relire le bouton d’action.</p>
      <Button type="button" variant="outline" disabled={busy || disabled} onClick={reread}>Vérifier ma connexion</Button>
    </div> : baseline === undefined ? busy ? <p role="status">Vérification du bouton d’action…</p>
      : <Button type="button" variant="outline" onClick={reread}>Relire le bouton</Button>
      : review ? <div className="space-y-2" role="group" aria-label="Vérifier le bouton d’action">
        <p>Confirmez le texte, sa destination et sa visibilité pour cette fiche.</p>
        <Choice value={review.fields} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={locked} onClick={submit}>Confirmer l’enregistrement</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setReview(null)}>Modifier la saisie</Button>
        </div>
      </div> : <>
        {!changed && <p className="text-sm">{baseline ? publicationState(baseline.published) : "Aucun bouton d’action pour le moment."}</p>}
        <form onSubmit={prepare} noValidate={hideOnly} className="space-y-2">
          <label className="block text-sm">Texte du bouton
            <Input name="storefront-title" value={value.title} maxLength={100} disabled={locked} required
              onChange={event => { setDraft({ ...value, title: event.target.value }); setNotice(null); }} />
          </label>
          <label className="block text-sm">Description facultative
            <Textarea name="storefront-body" value={value.body} maxLength={2000} disabled={locked}
              onChange={event => { setDraft({ ...value, body: event.target.value }); setNotice(null); }} />
          </label>
          <label className="block text-sm">Destination HTTPS
            <Input name="storefront-url" type="url" value={value.linkUrl} maxLength={2048} disabled={locked} required
              onChange={event => { setDraft({ ...value, linkUrl: event.target.value }); setNotice(null); }} />
          </label>
          {draft?.linkUrl && !href && !hideOnly && <p role="alert">Entrez une adresse HTTPS sans identifiant ni mot de passe.</p>}
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={value.published} disabled={locked}
              onChange={event => { setDraft({ ...value, published: event.target.checked }); setNotice(null); }} />
            Publier sur la fiche
          </label>
          <Button type="submit" disabled={!canReview}>Vérifier le bouton</Button>
        </form>
        {waiting && <div className="space-y-2">
          <p>{busy ? "Vérification de l’enregistrement…" : "Le bouton peut être relu sans renvoyer l’enregistrement."}</p>
          <Button type="button" variant="outline" disabled={busy || disabled} onClick={reread}>Relire le bouton</Button>
        </div>}
        {changed && <div className="space-y-2">
          <p role="alert">Le bouton d’action a changé. Vérifiez la version actuelle avant de revoir votre brouillon.</p>
          <Choice value={baseline} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={busy || disabled} onClick={() => setChanged(false)}>Revoir mon brouillon</Button>
            <Button type="button" variant="ghost" disabled={busy || disabled} onClick={() => { setDraft(null); setChanged(false); }}>Charger le bouton actuel</Button>
          </div>
        </div>}
      </>}
  </section>;
}
