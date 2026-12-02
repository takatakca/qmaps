import { useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { loadPublicPlaceSection, ownedApi, QmapsRequestError } from "@/lib/ownedApi";
import type { BrowserReadCredentials } from "@/lib/browserSession";

type Review = {
  id: string;
  rating: number;
  body: string | null;
  author: string;
  owner_reply: string | null;
  mine: boolean;
};
const reviewIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const nullableText = (value: unknown): value is string | null => value === null || typeof value === "string";
function readReviewList(value: unknown): Review[] {
  const invalid = () => new Error("Réponse des avis invalide.");
  if (!Array.isArray(value)) throw invalid();
  return value.map((row: unknown) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw invalid();
    const { id, rating, body, author, owner_reply, mine } = row as Record<string, unknown>;
    if (typeof id !== "string" || !reviewIdPattern.test(id) ||
        typeof rating !== "number" || !Number.isInteger(rating) || rating < 1 || rating > 5 ||
        !nullableText(body) || typeof author !== "string" || !nullableText(owner_reply) || typeof mine !== "boolean") throw invalid();
    return { id, rating, body, author, owner_reply, mine };
  });
}
const noContentReceipt = (value: unknown) => value === undefined;
function reviewReceipt(value: unknown, expectedId?: string) {
  return !!value && typeof value === "object" && "id" in value &&
    typeof value.id === "string" && reviewIdPattern.test(value.id) &&
    (expectedId === undefined || value.id === expectedId);
}
const unconfirmed = "La modification de l’avis n’a pas été confirmée.";
type ReplyAttempt = { id: string; body: string };
const changedReviewAccount = (error: unknown) => error instanceof QmapsRequestError &&
  error.status === 409 && error.message === "Session modifiée";

type OwnedReviewsProps = {
  place: string;
  owner: boolean;
  viewer: string;
  readOnly?: boolean;
  publicCredentials?: BrowserReadCredentials;
};

export default function OwnedReviews(props: OwnedReviewsProps) {
  return <ScopedReviews key={`${props.place}:${props.viewer}`} {...props} />;
}

function ScopedReviews({
  place,
  owner,
  viewer,
  readOnly = false,
  publicCredentials,
}: OwnedReviewsProps) {
  const path = "places/" + place + "/reviews";
  const scopedEdit = !readOnly;
  const account = new URLSearchParams({ account: viewer });
  const scopedPath = `${path}?${account}`;
  const preview = readOnly && !owner ? publicCredentials : undefined;
  const reviews = useQuery({
    queryKey: ["qmaps-owned-reviews", place, viewer, scopedEdit ? (owner ? "merchant" : "customer") : preview ?? "default"],
    queryFn: async ({ signal }) => readReviewList(preview
      ? await loadPublicPlaceSection<unknown>(place, "reviews", preview, signal)
      : await ownedApi<unknown>(scopedEdit ? scopedPath : path, "GET", undefined, signal)),
    retry: false,
  });
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [needsRead, setNeedsRead] = useState(false);
  const [pendingReply, setPendingReply] = useState<ReplyAttempt | null>(null);
  const [sessionChanged, setSessionChanged] = useState(false);
  const sending = useRef(false);
  const mine = reviews.data?.find((review) => review.mine);
  const scopeReadRefused = scopedEdit && changedReviewAccount(reviews.error);
  const scopeBlocked = sessionChanged || scopeReadRefused;
  const actionsDisabled = busy || scopeBlocked || needsRead || pendingReply !== null || !reviews.isSuccess || reviews.fetchStatus !== "idle";
  async function checkReply(attempt: ReplyAttempt) {
    setPendingReply(attempt);
    const result = await reviews.refetch({ throwOnError: false });
    if (changedReviewAccount(result.error)) {
      setSessionChanged(true);
      setMessage("Session modifiée");
      return;
    }
    const matchingSubject = result.isSuccess ? result.data.filter(review => review.id === attempt.id) : [];
    if (matchingSubject.length !== 1) {
      setMessage("Impossible de vérifier si votre réponse a été publiée.");
      return;
    }
    setPendingReply(null);
    setMessage(matchingSubject[0].owner_reply === attempt.body ? "Réponse publiée" : unconfirmed);
  }
  async function refreshReviews() {
    if (sending.current || scopeBlocked) return;
    if (pendingReply) {
      sending.current = true;
      setBusy(true);
      try { await checkReply(pendingReply); }
      finally { sending.current = false; setBusy(false); }
      return;
    }
    const result = await reviews.refetch({ throwOnError: false });
    if (result.isSuccess) setNeedsRead(false);
  }
  function markUnconfirmed() {
    setMessage(unconfirmed);
    setNeedsRead(true);
  }
  async function save(action: () => Promise<unknown>, confirmed: (receipt: unknown) => boolean, success: string, reply?: ReplyAttempt) {
    if (readOnly || sending.current || actionsDisabled) return;
    sending.current = true;
    setBusy(true);
    setMessage("");
    try {
      const receipt = await action();
      if (!confirmed(receipt)) {
        if (reply) await checkReply(reply);
        else markUnconfirmed();
        return;
      }
      setMessage(success);
      // A failed follow-up read must not make an accepted write look unsuccessful.
      await reviews.refetch({ throwOnError: false });
    } catch (error) {
      if (scopedEdit && changedReviewAccount(error)) {
        setSessionChanged(true);
        setMessage("Session modifiée");
      } else if (reply && (!(error instanceof QmapsRequestError) || error.status === 408 || error.status >= 500)) {
        await checkReply(reply);
      } else if (error instanceof SyntaxError) markUnconfirmed();
      else setMessage(error instanceof Error ? error.message : "Action impossible");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  function values(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return new FormData(event.currentTarget);
  }
  return (
    <section className="space-y-4">
      <h3 className="text-xl font-semibold">Avis de la communauté</h3>
      {reviews.isPending && <p role="status">Chargement des avis…</p>}
      {(reviews.isError || needsRead || pendingReply !== null) && (
        <div className="space-y-2">
          {reviews.isError && <p role="alert">{scopeReadRefused ? "Session modifiée" :
            (reviews.data ? "Impossible d’actualiser les avis." : "Impossible de charger les avis.")}</p>}
          {!scopeBlocked && <Button type="button" variant="outline" disabled={busy || reviews.isFetching}
            onClick={() => void refreshReviews()}>Réessayer la lecture des avis</Button>}
        </div>
      )}
      {reviews.data && (
        <>
          {!reviews.isError && !reviews.data.length && <p>Aucun avis publié.</p>}
          {reviews.data.map((review) => (
            <article
              key={review.id}
              className="space-y-2 rounded-lg border p-4"
            >
              <p className="font-semibold">
                {review.author} · {review.rating}/5
              </p>
              <p className="whitespace-pre-wrap">{review.body}</p>
              {review.owner_reply && (
                <p className="border-l-2 pl-3">
                  Réponse du commerce · {review.owner_reply}
                </p>
              )}
              {owner && !readOnly && (
                <form
                  className="space-y-2"
                  onSubmit={(e) => {
                    const draft = values(e).get("reply");
                    if (typeof draft !== "string") return;
                    const reply = { id: review.id, body: draft.trim() };
                    void save(
                      () => ownedApi(`${path}/${encodeURIComponent(review.id)}/reply?${account}`, "PUT", { body: reply.body }),
                      noContentReceipt, "Réponse publiée", reply,
                    );
                  }}
                >
                  <label className="block">
                    Votre réponse
                    <textarea
                      name="reply"
                      defaultValue={review.owner_reply ?? ""}
                      required
                      maxLength={2000}
                      className="block w-full rounded border p-2"
                    />
                  </label>
                  <Button disabled={actionsDisabled} variant="outline">
                    Publier la réponse
                  </Button>
                </form>
              )}
            </article>
          ))}
          {!readOnly && !owner && (
            <form
              key={mine?.id ?? "new"}
              className="space-y-2"
              onSubmit={(e) => {
                const data = values(e);
                void save(
                  () =>
                      ownedApi(scopedPath, "PUT", {
                      rating: Number(data.get("rating")),
                      body: data.get("review"),
                    }),
                  receipt => reviewReceipt(receipt, mine?.id), "Avis enregistré",
                );
              }}
            >
              <h4 className="font-semibold">
                {mine ? "Modifier mon avis" : "Écrire un avis"}
              </h4>
              <label className="block">
                Note sur cinq{" "}
                <select
                  name="rating"
                  required
                  disabled={scopeBlocked}
                  defaultValue={mine?.rating ?? ""}
                  className="rounded border p-1"
                >
                  <option value="" disabled>
                    Choisir
                  </option>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                Votre expérience
                <textarea
                  name="review"
                  defaultValue={mine?.body ?? ""}
                  required
                  disabled={scopeBlocked}
                  maxLength={4000}
                  className="block w-full rounded border p-2"
                />
              </label>
              <Button disabled={actionsDisabled}>Enregistrer mon avis</Button>
              {mine && (
                <Button
                  disabled={actionsDisabled}
                  type="button"
                  variant="outline"
                  onClick={() =>
                    void save(() => ownedApi(scopedPath, "DELETE"), noContentReceipt, "Avis retiré")
                  }
                >
                  Retirer mon avis
                </Button>
              )}
            </form>
          )}
        </>
      )}
      {message && !scopeReadRefused && <p role={sessionChanged ? "alert" : "status"}>{message}</p>}
    </section>
  );
}
