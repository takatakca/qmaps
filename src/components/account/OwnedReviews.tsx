import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import PublicReviewList from "@/components/business/PublicReviewList";
import { loadPublicPlaceSection, ownedApi, ownedApiWithDeadline, QmapsRequestError, withOwnedRequestDeadline } from "@/lib/ownedApi";
import type { BrowserReadCredentials } from "@/lib/browserSession";

type Review = {
  id: string;
  rating: number;
  body: string | null;
  author: string;
  owner_reply: string | null;
  reviewVersion?: string;
  mine: boolean;
};
type AuthoredReview = Pick<Review, "id" | "rating" | "body"> & {
  status: "visible" | "hidden" | "needs_review";
};
const reviewIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const nullableText = (value: unknown): value is string | null => value === null || typeof value === "string";
function readReviewList(value: unknown, ownerPage = false): Review[] {
  const invalid = () => new Error("Réponse des avis invalide.");
  if (!Array.isArray(value)) throw invalid();
  return value.map((row: unknown) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw invalid();
    const { id, rating, body, author, owner_reply, mine } = row as Record<string, unknown>;
    if (typeof id !== "string" || !reviewIdPattern.test(id) ||
        typeof rating !== "number" || !Number.isInteger(rating) || rating < 1 || rating > 5 ||
        !nullableText(body) || typeof author !== "string" || !nullableText(owner_reply) || typeof mine !== "boolean") throw invalid();
    const review = { id, rating, body, author, owner_reply, mine };
    if (!ownerPage || !("reviewVersion" in row)) return review;
    const { reviewVersion } = row;
    if (typeof reviewVersion !== "string" || reviewVersion.length !== 64 || !/^[a-f0-9]{64}$/.test(reviewVersion)) throw invalid();
    return { ...review, reviewVersion };
  });
}
type AuthoredReceipt = { review: AuthoredReview | null; isOwner: boolean };
function readAuthoredReview(value: unknown, place: string, viewer: string): AuthoredReceipt {
  const invalid = () => new Error("Votre avis n’a pas été confirmé.");
  if (!value || typeof value !== "object" || !("placeId" in value) || value.placeId !== place || !("review" in value))
    throw invalid();
  if ("isOwner" in value && typeof value.isOwner !== "boolean") throw invalid();
  const isOwner = "isOwner" in value && value.isOwner === true;
  if (value.review === null) return { isOwner, review: null };
  if (!value.review || typeof value.review !== "object" || Array.isArray(value.review)) throw invalid();
  const { id, user_id, body, rating, status } = value.review as Record<string, unknown>;
  if (user_id !== viewer || typeof id !== "string" || id.length !== 36 || !reviewIdPattern.test(id) ||
      typeof rating !== "number" || !Number.isInteger(rating) || rating < 1 || rating > 5 || !nullableText(body) ||
      (status !== "visible" && status !== "hidden" && status !== "needs_review")) throw invalid();
  return { isOwner, review: { id, rating, body, status } };
}
type ReviewPage = { items: Review[]; nextAfter: string | null };
function readOwnerReviewPage(value: unknown): ReviewPage {
  if (!value || typeof value !== "object" || !("items" in value) || !("nextAfter" in value))
    throw new Error("Page d’avis non confirmée.");
  const items = readReviewList(value.items, true);
  const { nextAfter } = value;
  if (items.length > 100 || new Set(items.map(row => row.id)).size !== items.length ||
      items.some(item => !!item.reviewVersion !== !!items[0].reviewVersion) ||
      (nextAfter !== null && (typeof nextAfter !== "string" || !/^[a-zA-Z0-9_-]{1,512}$/.test(nextAfter) || !items.length)))
    throw new Error("Page d’avis non confirmée.");
  return { items, nextAfter: typeof nextAfter === "string" ? nextAfter : null };
}
const noContentReceipt = (value: unknown) => value === undefined;
function reviewReceipt(value: unknown, expectedId?: string) {
  return !!value && typeof value === "object" && "id" in value &&
    typeof value.id === "string" && reviewIdPattern.test(value.id) &&
    (expectedId === undefined || value.id === expectedId);
}
const selfReviewRefusal = "Un propriétaire ne peut pas évaluer son commerce";
const unconfirmed = "La modification de l’avis n’a pas été confirmée.";
type ReplyAttempt = { id: string; body: string; reviewVersion?: string; conflict?: typeof replyConflict | typeof interruptedReply };
const interruptedReply = "Publication interrompue par une modification simultanée";
const replyConflict = "L’avis ou la réponse a changé depuis la lecture";
// Older owner feeds only allow us to track a change to the existing reply.
const draftRevision = (item: Review) => item.reviewVersion ? "version:" + item.reviewVersion : "reply:" + (item.owner_reply ?? "");
const managementReadDenied = (error: unknown) => error instanceof QmapsRequestError &&
  ((error.status === 403 && error.message === "Accès refusé") ||
   (error.status === 404 && error.message === "Avis introuvables"));
const changedReviewAccount = (error: unknown) => error instanceof QmapsRequestError &&
  error.status === 409 && error.message === "Session modifiée";
const reviewSessionRefused = (error: unknown): error is QmapsRequestError => error instanceof QmapsRequestError &&
  (error.status === 401 || changedReviewAccount(error));

type OwnedReviewsProps = {
  place: string;
  owner: boolean;
  viewer: string;
  ownerPaging?: boolean;
  ownReviewRead?: boolean;
  readOnly?: boolean;
  publicCredentials?: BrowserReadCredentials;
  onVerifyOwnerSession?: () => void;
  onManagementMissing?: () => Promise<boolean>;
  inWorkspace?: boolean;
};

export default function OwnedReviews(props: OwnedReviewsProps) {
  const paging = props.owner && !props.readOnly && props.ownerPaging === true;
  const exactAuthor = !props.owner && !props.readOnly && props.ownReviewRead === true;
  return <ScopedReviews key={`${props.place}:${props.viewer}:${props.owner}:${paging}:${exactAuthor}`} {...props} />;
}

function ScopedReviews({
  place,
  owner,
  viewer,
  ownerPaging,
  ownReviewRead,
  readOnly = false,
  publicCredentials,
  onVerifyOwnerSession,
  onManagementMissing,
  inWorkspace = false,
}: OwnedReviewsProps) {
  const path = "places/" + place + "/reviews";
  const scopedEdit = !readOnly;
  const account = new URLSearchParams({ account: viewer });
  const scopedPath = `${path}?${account}`;
  const preview = readOnly && !owner ? publicCredentials : undefined;
  const cache = useQueryClient();
  const verifyOwner = owner && scopedEdit ? onVerifyOwnerSession : undefined;
  // Mon espace supports replies on older servers. The merchant portal requires owner paging.
  const portalOwner = !!verifyOwner && !inWorkspace;
  const paging = owner && scopedEdit && ownerPaging === true;
  const ownerReadRefused = (error: unknown) => !!verifyOwner && error instanceof QmapsRequestError &&
    (error.status === 403 || (error.status === 404 && (portalOwner || (paging && error.message === "Avis introuvables"))) ||
      reviewSessionRefused(error));
  const canReply = owner && scopedEdit && (!portalOwner || paging);
  const exactAuthor = !owner && scopedEdit && ownReviewRead === true;
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors.at(-1);
  const reviewQueryKey = ["qmaps-owned-reviews", place, viewer,
    ...(portalOwner ? ["merchant-portal"] : []),
    ...(paging ? ["owner-pages-v1", cursor] : [scopedEdit ? (owner ? "merchant" : "customer") : preview ?? "default"])];
  async function readOwnerPage(selector: { after?: string; review?: string }, signal: AbortSignal) {
    const params = new URLSearchParams({ account: viewer });
    if (selector.after) params.set("after", selector.after);
    if (selector.review) params.set("review", selector.review);
    return readOwnerReviewPage(await ownedApiWithDeadline<unknown>(`places/${encodeURIComponent(place)}/owner-reviews?${params}`, signal));
  }
  const reviews = useQuery({
    queryKey: reviewQueryKey,
    queryFn: async ({ signal }): Promise<ReviewPage> => paging ? readOwnerPage({ after: cursor }, signal) : {
      items: readReviewList(preview
        ? await loadPublicPlaceSection<unknown>(place, "reviews", preview, signal)
        : await ownedApiWithDeadline<unknown>(scopedEdit ? scopedPath : path, signal)),
      nextAfter: null,
    },
    ...(verifyOwner ? { refetchOnMount: "always" as const, gcTime: 0 } : {}),
    retry: false,
  });
  const authored = useQuery({
    queryKey: ["qmaps-private-authored-review", exactAuthor ? viewer : null, exactAuthor ? place : null],
    queryFn: async ({ signal }) => readAuthoredReview(
      await ownedApiWithDeadline<unknown>(`${path}/mine?${account}`, signal), place, viewer,
    ),
    enabled: exactAuthor,
    networkMode: "always",
    retry: false,
    gcTime: 0,
  });
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [needsRead, setNeedsRead] = useState(false);
  const [pendingReply, setPendingReply] = useState<ReplyAttempt | null>(null);
  const [blockedBy, setBlockedBy] = useState<"session" | "management" | null>(null);
  // A late or legacy author read without an ownership flag cannot lift a refusal.
  const [reviewRefused, setReviewRefused] = useState(false);
  const selfReviewBlocked = reviewRefused || authored.data?.isOwner === true;
  useEffect(() => {
    if (authored.data?.isOwner) setReviewRefused(true);
  }, [authored.data?.isOwner]);
  const sending = useRef(false);
  const verificationRead = useRef<AbortController | null>(null);
  useEffect(() => () => verificationRead.current?.abort(), []);
  const mine = exactAuthor ? authored.data?.review : reviews.data?.items.find((review) => review.mine);
  const nonPublic = exactAuthor && authored.data?.review && authored.data.review.status !== "visible" ? authored.data.review : null;
  const scopeReadRefused = scopedEdit && (exactAuthor
    ? reviewSessionRefused(reviews.error) : changedReviewAccount(reviews.error) || ownerReadRefused(reviews.error));
  const privateSessionError = exactAuthor && reviewSessionRefused(authored.error);
  const scopeBlocked = blockedBy !== null || scopeReadRefused || privateSessionError;
  // Only the private owner feed's plural 404 indicates lost management.
  // A singular 404 on a reply refers to one removed review.
  const managementDenied = blockedBy === "management" || (paging && managementReadDenied(reviews.error));
  const checkedManagement = useRef(false);
  useEffect(() => {
    if (!managementDenied) checkedManagement.current = false;
    if (!managementDenied || !onManagementMissing || checkedManagement.current) return;
    checkedManagement.current = true;
    void onManagementMissing();
  }, [managementDenied, onManagementMissing]);
  // Keep unsent text only for this mounted business and account, never in the query cache.
  const drafts = useRef(new Map<string, { revision: string; text: string }>());
  useEffect(() => {
    if (scopeBlocked) drafts.current.clear();
    for (const item of reviews.data?.items ?? []) {
      const draft = drafts.current.get(item.id);
      if (draft && draft.revision !== draftRevision(item)) drafts.current.delete(item.id);
    }
  }, [reviews.data, scopeBlocked]);
  function initialReply(item: Review) {
    const draft = drafts.current.get(item.id);
    return draft && draft.revision === draftRevision(item) ? draft.text : item.owner_reply ?? "";
  }
  const navigationLocked = busy || scopeBlocked || needsRead || pendingReply !== null || reviews.fetchStatus !== "idle" ||
    (!!verifyOwner && !reviews.isFetchedAfterMount);
  const actionsDisabled = exactAuthor
    ? busy || scopeBlocked || needsRead || !authored.isSuccess || authored.isFetching
    : navigationLocked || !reviews.isSuccess;
  async function dropUnavailableReview(id: string, notice: string) {
    // A background page read started before the removal must not restore its editor.
    await cache.cancelQueries({ queryKey: reviewQueryKey, exact: true });
    drafts.current.delete(id);
    cache.setQueryData<ReviewPage>(reviewQueryKey, previous => previous && ({
      ...previous, items: previous.items.filter(row => row.id !== id),
    }));
    setPendingReply(null);
    setMessage(notice);
  }
  function finishReplyCheck(attempt: ReplyAttempt, matchingSubject: Review[]) {
    if (matchingSubject.length !== 1) {
      setMessage(attempt.conflict ? attempt.conflict + ". Relisez l’avis avant de répondre." :
        "Impossible de vérifier si votre réponse a été publiée.");
      return;
    }
    setPendingReply(null);
    // A competing window may have published the same text. A refused PUT
    // must never become a successful publication on a later read.
    if (attempt.conflict) {
      setMessage(attempt.conflict === interruptedReply && matchingSubject[0].reviewVersion === attempt.reviewVersion
        ? interruptedReply + ". Vérifiez votre réponse avant de la publier."
        : replyConflict + ". Relisez l’avis avant de répondre.");
      return;
    }
    const published = matchingSubject[0].owner_reply === attempt.body;
    if (published) drafts.current.delete(attempt.id);
    setMessage(published ? "Réponse publiée" : unconfirmed);
  }
  async function checkReply(attempt: ReplyAttempt) {
    setPendingReply(attempt);
    if (paging) {
      const request = new AbortController();
      verificationRead.current = request;
      try {
        const receipt = await readOwnerPage({ review: attempt.id }, request.signal);
        if (request.signal.aborted) return;
        // Only a successful lookup by review ID can establish absence. An
        // unrelated receipt, failed read or incomplete public page cannot.
        if (receipt.nextAfter === null && receipt.items.length === 0) {
          await dropUnavailableReview(attempt.id, unconfirmed);
          return;
        }
        const [exact] = receipt.items;
        if (receipt.nextAfter !== null || receipt.items.length !== 1 || exact.id !== attempt.id ||
            (attempt.reviewVersion && !exact.reviewVersion)) {
          finishReplyCheck(attempt, []);
          return;
        }
        // An older page read must not restore the stale review and its version.
        await cache.cancelQueries({ queryKey: reviewQueryKey, exact: true });
        if (request.signal.aborted) return;
        cache.setQueryData<ReviewPage>(reviewQueryKey, previous => previous && ({
          ...previous, items: previous.items.map(row => row.id === attempt.id ? exact : row),
        }));
        finishReplyCheck(attempt, [exact]);
      } catch (error) {
        if (request.signal.aborted) return;
        if (changedReviewAccount(error) || ownerReadRefused(error)) {
          setBlockedBy(managementReadDenied(error) ? "management" : "session");
          setMessage(verifyOwner ? "Vérifiez de nouveau votre accès à ce commerce." : "Session modifiée");
        } else finishReplyCheck(attempt, []);
      } finally {
        verificationRead.current = null;
      }
      return;
    }
    const result = await reviews.refetch({ throwOnError: false });
    if (changedReviewAccount(result.error) || ownerReadRefused(result.error)) {
      setBlockedBy("session");
      setMessage(verifyOwner ? "Vérifiez de nouveau votre accès à ce commerce." : "Session modifiée");
      return;
    }
    finishReplyCheck(attempt, result.isSuccess ? result.data.items.filter(review => review.id === attempt.id) : []);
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
    if (!exactAuthor && result.isSuccess) setNeedsRead(false);
  }
  async function refreshAuthored() {
    if (sending.current || scopeBlocked) return;
    const result = await authored.refetch({ throwOnError: false });
    if (result.isSuccess && needsRead) {
      setNeedsRead(false);
      void reviews.refetch({ throwOnError: false });
    }
  }
  async function checkReviewEligibility() {
    if (sending.current || scopeBlocked || !selfReviewBlocked) return;
    sending.current = true;
    setBusy(true);
    setMessage("");
    const request = new AbortController();
    verificationRead.current = request;
    try {
      // A claim receipt does not cover every way a listing can change hands.
      // Check the current account's complete catalogue without using cached data.
      const catalogue = await ownedApiWithDeadline<unknown>(`me/places?${account}`, request.signal, "GET", undefined, 200);
      if (request.signal.aborted) return;
      if (!Array.isArray(catalogue)) throw new Error("Catalogue invalide");
      const ids = new Set<string>();
      for (const row of catalogue) {
        if (typeof row?.id !== "string" || !reviewIdPattern.test(row.id) || ids.has(row.id.toLowerCase()))
          throw new Error("Catalogue invalide");
        ids.add(row.id.toLowerCase());
      }
      if (ids.has(place.toLowerCase())) {
        setMessage("Vous gérez toujours ce commerce.");
        return;
      }
      if (exactAuthor) {
        // Replace the cached owner receipt, cancelling an older in-flight read.
        const latest = await authored.refetch({ cancelRefetch: true, throwOnError: false });
        if (request.signal.aborted) return;
        if (!latest.isSuccess) {
          if (reviewSessionRefused(latest.error)) setBlockedBy("session");
          return;
        }
        if (latest.data.isOwner) {
          setMessage("Vous gérez toujours ce commerce.");
          return;
        }
      }
      setReviewRefused(false);
      setMessage("Vous pouvez de nouveau enregistrer votre avis.");
    } catch (error) {
      if (request.signal.aborted) return;
      if (reviewSessionRefused(error)) {
        setBlockedBy("session");
        setMessage(error.message);
      } else setMessage("Impossible de vérifier vos commerces.");
    } finally {
      verificationRead.current = null;
      sending.current = false;
      setBusy(false);
    }
  }
  function markUnconfirmed() {
    setMessage(unconfirmed);
    setNeedsRead(true);
  }
  async function save(action: () => Promise<unknown>, confirmed: (receipt: unknown) => boolean, success: string, reply?: ReplyAttempt) {
    if (readOnly || sending.current || actionsDisabled || (reply && !canReply)) return;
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
      if (reply) drafts.current.delete(reply.id);
      setMessage(success);
      // A failed follow-up read must not make an accepted write look unsuccessful.
      await Promise.all([
        reviews.refetch({ throwOnError: false }),
        ...(exactAuthor ? [authored.refetch({ throwOnError: false })] : []),
      ]);
    } catch (error) {
      if (reply?.reviewVersion && error instanceof QmapsRequestError && error.status === 409 &&
          (error.message === replyConflict || error.message === interruptedReply)) {
        await checkReply({ ...reply, conflict: error.message });
      } else if (reply && error instanceof QmapsRequestError && error.status === 404 && error.message === "Avis introuvable") {
        await dropUnavailableReview(reply.id, error.message);
      } else if (!owner && error instanceof QmapsRequestError && error.status === 403 && error.message === selfReviewRefusal) {
        // The author can still remove an earlier review after taking ownership.
        setReviewRefused(true);
      } else if (verifyOwner && error instanceof QmapsRequestError && error.status === 403 && error.message === "Accès refusé") {
        // An ownership refusal is distinct from the explicit publication-terms requirement.
        setBlockedBy("management");
        setMessage("Vérifiez de nouveau votre accès à ce commerce.");
      } else if ((exactAuthor || verifyOwner) && reviewSessionRefused(error)) {
        setBlockedBy("session");
        setMessage(error.message);
      } else if (scopedEdit && changedReviewAccount(error)) {
        setBlockedBy("session");
        setMessage("Session modifiée");
      } else if (!(error instanceof QmapsRequestError) || error.status === 408 || error.status >= 500) {
        if (reply) await checkReply(reply);
        else markUnconfirmed();
      } else setMessage(error.message);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  function values(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return new FormData(event.currentTarget);
  }
  const nextAfter = reviews.data?.nextAfter;
  const older = nextAfter && !cursors.includes(nextAfter) ? nextAfter : null;
  return (
    <section className="space-y-4">
      <h3 className="text-xl font-semibold">Avis de la communauté</h3>
      {reviews.isPending && <p role="status">Chargement des avis…</p>}
      {(reviews.isError || (!exactAuthor && needsRead) || pendingReply !== null) && (
        <div className="space-y-2">
          {reviews.isError && <p role="alert">{scopeReadRefused ? reviews.error?.message :
            (reviews.data ? "Impossible d’actualiser les avis." : "Impossible de charger les avis.")}</p>}
          {!scopeBlocked && <Button type="button" variant="outline" disabled={busy || reviews.isFetching}
            onClick={() => void refreshReviews()}>Réessayer la lecture des avis</Button>}
        </div>
      )}
      {verifyOwner && scopeBlocked && <Button type="button" variant="outline" onClick={verifyOwner}>
        Vérifier ma connexion
      </Button>}
      {reviews.data && (!verifyOwner || (reviews.isFetchedAfterMount && !scopeBlocked)) && (readOnly && !owner ? (
        <PublicReviewList key={preview ?? "default"} items={reviews.data.items} readFailed={reviews.isError} />
      ) : (
        <>
          {!reviews.isError && !reviews.data.items.length && <p>{paging && (cursor || older)
            ? "Aucun avis sur cette page." : "Aucun avis publié."}</p>}
          {reviews.data.items.map((review) => (
            <article
              key={review.id}
              className="space-y-2 rounded-lg border p-4"
            >
              <p className="font-semibold">
                {review.author} · {review.rating}/5
              </p>
              <p className="whitespace-pre-wrap">{review.body || "Note attribuée sans commentaire."}</p>
              {review.owner_reply && (
                <p className="border-l-2 pl-3">
                  Réponse du commerce · {review.owner_reply}
                </p>
              )}
              {canReply && (
                <form
                  className="space-y-2"
                  onSubmit={(e) => {
                    const draft = values(e).get("reply");
                    if (typeof draft !== "string") return;
                    const body = draft.trim();
                    if (!body || Array.from(body).length > 2000) {
                      setMessage("La réponse doit contenir de 1 à 2 000 caractères.");
                      return;
                    }
                    const { reviewVersion } = review;
                    const reply = { id: review.id, body, reviewVersion };
                    // An old server must reject a guarded reply, not silently ignore its version.
                    const payload = reviewVersion ? { reply: { body, reviewVersion } } : { body };
                    const replyPath = `${path}/${encodeURIComponent(review.id)}/reply?${account}`;
                    void save(
                      () => withOwnedRequestDeadline(undefined, signal => ownedApi(replyPath, "PUT", payload, signal)),
                      noContentReceipt, "Réponse publiée", reply,
                    );
                  }}
                >
                  <label className="block">
                    Votre réponse
                    <textarea
                      key={paging ? draftRevision(review) : undefined}
                      name="reply"
                      defaultValue={initialReply(review)}
                      onInput={event => {
                        if (!paging || scopeBlocked) return;
                        const text = event.currentTarget.value;
                        if (text === (review.owner_reply ?? "")) drafts.current.delete(review.id);
                        else drafts.current.set(review.id, { revision: draftRevision(review), text });
                      }}
                      required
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
        </>
      ))}
      {exactAuthor && authored.isPending && <p role="status">Vérification de votre avis…</p>}
      {exactAuthor && (authored.isError || needsRead) && <div className="space-y-2">
        {authored.isError && <p role="alert">{privateSessionError ? authored.error?.message : "Impossible de vérifier votre avis."}</p>}
        {!scopeBlocked && <Button type="button" variant="outline" disabled={busy || authored.isFetching}
          onClick={() => void refreshAuthored()}>Réessayer la lecture de mon avis</Button>}
      </div>}
      {nonPublic && !scopeBlocked && <section aria-label="Mon avis" className="space-y-2 rounded-lg border p-4">
        <h4 className="font-semibold">Mon avis</h4>
        <p role="status">{nonPublic.status === "hidden" ? "Cet avis est masqué et n’est pas affiché publiquement."
          : "Cet avis est en cours d’examen et n’est pas affiché publiquement."}</p>
        <p>Votre note · {nonPublic.rating}/5</p>
        {nonPublic.body && <p className="whitespace-pre-wrap break-words">{nonPublic.body}</p>}
      </section>}
      {!readOnly && !owner && !nonPublic && (exactAuthor ? !scopeBlocked && authored.data !== undefined : reviews.data !== undefined) && (
        <form
          key={mine?.id ?? "new"}
          className="space-y-2"
          onSubmit={(e) => {
            if (selfReviewBlocked) {
              e.preventDefault();
              return;
            }
            const data = values(e);
            const draft = data.get("review");
            if (typeof draft !== "string") return;
            const body = draft.trim();
            if (!body || Array.from(body).length > 4_000) {
              setMessage("L’avis doit contenir de 1 à 4 000 caractères.");
              return;
            }
            const review = { rating: Number(data.get("rating")), body };
            void save(
              () => withOwnedRequestDeadline(undefined, signal => ownedApi(scopedPath, "PUT", review, signal)),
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
              disabled={scopeBlocked || selfReviewBlocked}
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
              disabled={scopeBlocked || selfReviewBlocked}
              className="block w-full rounded border p-2"
            />
          </label>
          <Button disabled={actionsDisabled || selfReviewBlocked}>Enregistrer mon avis</Button>
          {mine && (
            <Button
              disabled={actionsDisabled}
              type="button"
              variant="outline"
              onClick={() => void save(
                () => withOwnedRequestDeadline(undefined, signal => ownedApi(scopedPath, "DELETE", undefined, signal)),
                noContentReceipt, "Avis retiré",
              )}
            >
              Retirer mon avis
            </Button>
          )}
        </form>
      )}
      {selfReviewBlocked && !scopeBlocked && (
        <div className="space-y-2">
          <p role="status">{selfReviewRefusal}.</p>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void checkReviewEligibility()}>
            Vérifier si je peux publier un avis
          </Button>
        </div>
      )}
      {paging && (cursors.length > 0 || older) && (
        <nav aria-label="Pages d’avis" className="flex flex-wrap gap-2">
          {cursors.length > 0 && <Button type="button" variant="outline" disabled={navigationLocked}
            onClick={() => {
              if (sending.current || navigationLocked) return;
              setMessage("");
              setCursors(previous => previous.slice(0, -1));
            }}>Avis plus récents</Button>}
          {older && <Button type="button" variant="outline" disabled={actionsDisabled}
            onClick={() => {
              if (sending.current || actionsDisabled) return;
              setMessage("");
              setCursors(previous => previous.includes(older) ? previous : [...previous, older]);
            }}>Avis plus anciens</Button>}
        </nav>
      )}
      {message && !scopeReadRefused && <p role={blockedBy ? "alert" : "status"}>{message}</p>}
    </section>
  );
}
