import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ownedApiWithDeadline, QmapsRequestError } from "@/lib/ownedApi";
import { postBodyLimit, postTextLength, postTitleLimit } from "@/lib/ownedPostText";

export type PublishedPostFields = { title: string; body: string };
type Phase = "editing" | "saving" | "verifying" | "uncertain" | "compare" | "refused";
const same = (one: PublishedPostFields, two: PublishedPostFields) => one.title === two.title && one.body === two.body;
const sessionRefused = (error: unknown) => error instanceof QmapsRequestError &&
  (error.status === 401 || (error.status === 409 && error.message === "Session modifiée"));

function validStoredTitle(value: unknown): value is string {
  if (typeof value !== "string") return false;
  // The Classic column constraint trims ordinary spaces and counts code points.
  const length = postTextLength(value.replace(/^ +| +$/g, ""));
  return length >= 1 && length <= postTitleLimit;
}

function exactFields(value: unknown, place: string, id: string): PublishedPostFields {
  if (!value || typeof value !== "object" || !("id" in value) || value.id !== id ||
      !("placeId" in value) || value.placeId !== place || !("title" in value) || !("body" in value) ||
      !validStoredTitle(value.title) ||
      typeof value.body !== "string" || postTextLength(value.body) > postBodyLimit)
    throw new Error("Le reçu de l’actualité ne correspond pas à cette fiche.");
  return { title: value.title, body: value.body };
}

export default function OwnedPostEditor({ viewer, place, id, refreshing, onSaved, onClose, onManagementMissing }: {
  viewer: string;
  place: string;
  id: string;
  refreshing: boolean;
  onSaved: (fields: PublishedPostFields) => void;
  onClose: () => void;
  onManagementMissing: () => Promise<boolean>;
}) {
  const path = `places/${encodeURIComponent(place)}/posts/${encodeURIComponent(id)}/content?${new URLSearchParams({ account: viewer })}`;
  const query = useQuery({
    queryKey: ["qmaps-owned-post-edit", viewer, place, id],
    queryFn: async ({ signal }) => exactFields(await ownedApiWithDeadline<unknown>(path, signal), place, id),
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });
  const [baseline, setBaseline] = useState<PublishedPostFields | null>(null);
  const [draft, setDraft] = useState<PublishedPostFields | null>(null);
  const [current, setCurrent] = useState<PublishedPostFields | null>(null);
  const [attempt, setAttempt] = useState<PublishedPostFields | null>(null);
  const [phase, setPhase] = useState<Phase>("editing");
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const mounted = useRef(false);
  const operation = useRef(false);
  const write = useRef<AbortController | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      write.current?.abort();
    };
  }, []);

  // A missing post can also mean the listing changed hands. Only the
  // account's catalogue can confirm whether to close the whole workspace.
  useEffect(() => {
    if (query.error instanceof QmapsRequestError && query.error.status === 404) void onManagementMissing();
  }, [query.error, onManagementMissing]);

  const expected = baseline ?? query.data;
  const fields = draft ?? expected;
  const working = phase === "saving" || phase === "verifying";
  const showForm = !!fields && phase !== "refused";
  const locked = phase !== "editing" || refreshing || query.isFetching;
  function confirm(fields: PublishedPostFields) {
    setBaseline(fields);
    setDraft(fields);
    setAttempt(null);
    setCurrent(null);
    setConfirmed(true);
    setNote("Actualité mise à jour.");
    setPhase("editing");
    onSaved(fields);
  }
  async function reconcile(desired: PublishedPostFields) {
    setPhase("verifying");
    const result = await query.refetch({ throwOnError: false });
    if (!mounted.current) return;
    if (!result.isSuccess) {
      setPhase(sessionRefused(result.error) ? "refused" : "uncertain");
      setNote("Impossible de vérifier l’enregistrement. Votre saisie est conservée.");
      return;
    }
    if (same(result.data, desired)) {
      confirm(result.data);
      return;
    }
    setCurrent(result.data);
    setPhase("compare");
    setNote(expected && same(expected, result.data) ?
      "Votre modification n’est pas confirmée. Vérifiez la version en ligne avant de réessayer." :
      "La version en ligne a changé. Comparez-la avec votre saisie avant de reprendre.");
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (operation.current || locked || !expected || !fields) return;
    const titleChanged = fields.title !== expected.title;
    const bodyChanged = fields.body !== expected.body;
    const next = {
      title: titleChanged ? fields.title.trim() : expected.title,
      body: bodyChanged ? fields.body.trim() : expected.body,
    };
    if ((titleChanged && (!next.title || postTextLength(next.title) > postTitleLimit)) ||
        (bodyChanged && (!next.body || postTextLength(next.body) > postBodyLimit))) {
      setConfirmed(false);
      setNote("Vérifiez le titre et le texte de l’actualité.");
      return;
    }
    if (same(expected, next)) return;
    const controller = new AbortController();
    write.current = controller;
    operation.current = true;
    setConfirmed(false);
    setNote("");
    setBaseline(expected);
    setAttempt(next);
    setDraft(next);
    setPhase("saving");
    try {
      const response = await ownedApiWithDeadline<unknown>(path, controller.signal, "PUT", { ...next, expected });
      if (!mounted.current || controller.signal.aborted) return;
      const receipt = exactFields(response, place, id);
      if (same(receipt, next)) confirm(receipt);
      else await reconcile(next);
    } catch (error) {
      if (!mounted.current || controller.signal.aborted) return;
      if (sessionRefused(error)) {
        setPhase("refused");
        setNote("Vérifiez votre session pour retrouver l’actualité. Votre saisie est conservée.");
      } else if (error instanceof QmapsRequestError && error.status === 503 && error.code === "post_edit_not_attempted") {
        setAttempt(null);
        setPhase("editing");
        setNote("L’actualité n’a pas été modifiée. Votre saisie est conservée. Vous pouvez réessayer.");
      } else if (!(error instanceof QmapsRequestError) || error.status === 408 || error.status === 409 || error.status >= 500) {
        await reconcile(next);
      } else {
        if (error.status === 404) void onManagementMissing();
        setPhase(error.status === 404 ? "uncertain" : "editing");
        setNote(error.message);
      }
    } finally {
      write.current = null;
      operation.current = false;
    }
  }

  async function verify() {
    if (!attempt || operation.current) return;
    operation.current = true;
    try { await reconcile(attempt); }
    finally { operation.current = false; }
  }
  return <div className="space-y-3 rounded-md border p-3">
    {!fields && (query.isPending || query.isFetching) && <p role="status">Lecture de l’actualité…</p>}
    {!fields && query.isError && <div className="space-y-2">
      <p role="alert">Impossible de vérifier cette actualité.</p>
      <Button type="button" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
        Réessayer la lecture de l’actualité
      </Button>
    </div>}
    {showForm && <form className="space-y-2" aria-label="Modifier l’actualité" aria-busy={working} onSubmit={event => void save(event)}>
      <h4 className="font-semibold">Modifier l’actualité</h4>
      <label className="block">Titre de l’actualité
        <Input name="title" value={fields.title} onChange={event => setDraft({ ...fields, title: event.target.value })}
          disabled={locked} required={fields.title !== expected?.title} />
      </label>
      <label className="block">Texte de l’actualité
        <Textarea name="body" value={fields.body} onChange={event => setDraft({ ...fields, body: event.target.value })}
          disabled={locked} required={fields.body !== expected?.body} />
      </label>
      <Button type="submit" disabled={locked}>Enregistrer l’actualité</Button>
    </form>}
    {working && <p role="status">{phase === "saving" ? "Enregistrement…" : "Vérification de l’actualité…"}</p>}
    {note && <p role={confirmed ? "status" : "alert"}>{note}</p>}
    {phase === "compare" && current && <section className="space-y-2 rounded border p-3" aria-label="Version en ligne">
      <h4 className="font-semibold">Version en ligne</h4>
      <p>{current.title}</p>
      <p className="whitespace-pre-wrap break-words">{current.body}</p>
      <Button type="button" variant="outline" onClick={() => {
        setBaseline(current);
        setCurrent(null);
        setAttempt(null);
        setNote("");
        setPhase("editing");
      }}>Reprendre ma modification</Button>
    </section>}
    {(phase === "uncertain" || phase === "refused") && <Button type="button" variant="outline"
      onClick={() => void verify()}>Vérifier l’actualité</Button>}
    <Button type="button" variant="ghost" disabled={working} onClick={onClose}>Fermer l’éditeur</Button>
  </div>;
}
