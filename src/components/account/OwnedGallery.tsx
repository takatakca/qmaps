import { useEffect, useRef, useState, type FormEvent } from "react";
import { useInfiniteQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { loadPublicPlaceSection, ownedApi, ownedApiWithDeadline, QmapsRequestError, withOwnedRequestDeadline } from "@/lib/ownedApi";
import type { BrowserReadCredentials } from "@/lib/browserSession";

type Photo = {
  id: string;
  merchant_photo: boolean;
  mine: boolean;
  cover: boolean;
};
type Page = { photos: Photo[]; next: number | null };
type PhotoCheck = { photo: string; sessionRefused: boolean };
const publishedPhotoId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const changedAccount = (error: unknown) => error instanceof QmapsRequestError &&
  error.status === 409 && error.message === "Session modifiée";
const refusedSession = (error: unknown) => changedAccount(error) ||
  (error instanceof QmapsRequestError && error.status === 401);
const unconfirmedCover = "La couverture choisie n’a pas été confirmée.";
const unconfirmedRemoval = "Le retrait de la photo reste à vérifier.";

function readGalleryPage(value: unknown, offset: number): Page {
  const invalid = () => new Error("Page de galerie illisible");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  const { photos, next } = value as Record<string, unknown>;
  if (!Array.isArray(photos) || (next !== null &&
    (typeof next !== "number" || !Number.isSafeInteger(next) || next <= offset))) throw invalid();
  return {
    photos: photos.map(row => {
      if (!row || typeof row !== "object" || Array.isArray(row) ||
        typeof row.id !== "string" || !row.id.trim()) throw invalid();
      const merchant = row.merchant_photo === true;
      // Older APIs may keep the former owner's cover flag after a transfer.
      return { id: row.id, merchant_photo: merchant, mine: row.mine === true, cover: merchant && row.cover === true };
    }),
    next: typeof next === "number" ? next : null,
  };
}

type GalleryProps = {
  place: string;
  viewer: string;
  readOnly?: boolean;
  publicCredentials?: BrowserReadCredentials;
};

export default function OwnedGallery(props: GalleryProps) {
  const { place, viewer, readOnly, publicCredentials } = props;
  return <ScopedGallery key={JSON.stringify([place, viewer, !!readOnly, publicCredentials])} {...props} />;
}

function ScopedGallery({ place, viewer, readOnly = false, publicCredentials }: GalleryProps) {
  const cache = useQueryClient();
  const path = "places/" + place + "/photos";
  const preview = readOnly ? publicCredentials : undefined;
  const account = new URLSearchParams({ account: viewer }).toString();
  const photoAction = (id: string, action = "") => "photos/" + encodeURIComponent(id) + action + "?" + account;
  const queryKey = preview ? ["qmaps-gallery", place, viewer, preview] : ["qmaps-gallery", place, viewer];
  const [coverAttempt, setCoverAttempt] = useState<PhotoCheck | null>(null);
  const [removalCheck, setRemovalCheck] = useState<PhotoCheck | null>(null);
  const [removedPhotos, setRemovedPhotos] = useState<Set<string>>(() => new Set());
  const photoRequest = useRef<AbortController | null>(null);
  useEffect(() => () => photoRequest.current?.abort(), []);
  const loadPage = async (offset: number, signal: AbortSignal) =>
    withOwnedRequestDeadline(signal, async bounded => readGalleryPage(preview
      ? await loadPublicPlaceSection<unknown>(place, "photos", preview, bounded, offset)
      : await ownedApi<unknown>(path + "?offset=" + offset + (readOnly ? "" : "&" + account), "GET", undefined, bounded), offset));
  const gallery = useInfiniteQuery({
    queryKey,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => loadPage(pageParam, signal),
    networkMode: "always",
    retry: false,
    refetchOnWindowFocus: !coverAttempt && !removalCheck,
    refetchOnReconnect: !coverAttempt && !removalCheck,
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [needsGalleryRead, setNeedsGalleryRead] = useState(false);
  const [sessionChanged, setSessionChanged] = useState(false);
  const verifyCoverSession = !!coverAttempt && (coverAttempt.sessionRefused || refusedSession(gallery.error));
  const verifyRemovalSession = !!removalCheck && (removalCheck.sessionRefused || refusedSession(gallery.error));
  const wrongAccount = !readOnly && (sessionChanged || changedAccount(gallery.error) || verifyCoverSession || verifyRemovalSession);
  const writeDisabled = busy || needsGalleryRead || wrongAccount || !!coverAttempt || !!removalCheck;
  const sending = useRef(false);
  const [removal, setRemoval] = useState<string | null>(null);
  async function refreshGallery() {
    const result = await gallery.refetch({ throwOnError: false });
    if (needsGalleryRead && result.isSuccess) {
      setNeedsGalleryRead(false);
      setMessage("Vérifiez si votre photo figure déjà dans la galerie avant de la republier.");
    }
  }
  async function run(task: () => Promise<unknown>, success: string) {
    if (readOnly || writeDisabled || sending.current) return;
    sending.current = true;
    setBusy(true);
    setMessage("");
    try {
      await task();
      setRemoval(null);
      setMessage(success);
      await gallery.refetch({ throwOnError: false });
    } catch (e) {
      if (changedAccount(e)) setSessionChanged(true);
      else setMessage(e instanceof Error ? e.message : "Action impossible");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  async function runPhotoOperation(task: (signal: AbortSignal) => Promise<void>) {
    if (readOnly || sending.current) return;
    const request = new AbortController();
    photoRequest.current = request;
    sending.current = true;
    setBusy(true);
    setMessage("");
    try { await task(request.signal); }
    finally {
      photoRequest.current = null;
      sending.current = false;
      if (!request.signal.aborted) setBusy(false);
    }
  }
  async function readCover(photo: string, signal: AbortSignal, refused = false) {
    try {
      await cache.cancelQueries({ queryKey, exact: true });
      if (signal.aborted) return;
      const first = await loadPage(0, signal);
      if (signal.aborted) return;
      const covers = first.photos.filter(item => item.cover);
      if (covers.length > 1 || (covers.length === 1 && covers[0] !== first.photos[0])) throw new Error("Couverture illisible");
      await cache.cancelQueries({ queryKey, exact: true });
      if (signal.aborted) return;
      // The new cover moves to the front, so previously loaded offsets no
      // longer describe the same pages. Do not reuse or reread them here.
      cache.setQueryData<InfiniteData<Page, number>>(queryKey, { pages: [first], pageParams: [0] });
      setCoverAttempt(null);
      setRemoval(null);
      if (refused) {
        setMessage("Cette photo ne peut plus servir de couverture.");
        return;
      }
      const current = covers[0];
      setMessage(current?.id === photo && current.mine && current.merchant_photo
        ? "La photo choisie est actuellement en couverture." : unconfirmedCover);
    } catch (error) {
      if (signal.aborted) return;
      const sessionRefused = refusedSession(error);
      setCoverAttempt({ photo, sessionRefused });
      if (!sessionRefused) setMessage(unconfirmedCover);
    }
  }
  function chooseCover(photo: string) {
    if (writeDisabled || sending.current) return;
    setCoverAttempt({ photo, sessionRefused: false });
    void runPhotoOperation(async signal => {
      try { await ownedApiWithDeadline(photoAction(photo, "/cover"), signal, "PUT"); }
      catch (error) {
        if (signal.aborted) return;
        if (refusedSession(error)) {
          setCoverAttempt({ photo, sessionRefused: true });
          return;
        }
        if (error instanceof QmapsRequestError && error.status === 403) {
          // The listing may have changed hands since this gallery was loaded.
          await readCover(photo, signal, true);
          return;
        }
        if (error instanceof QmapsRequestError && error.status === 503 && error.code === "gallery_cover_not_attempted") {
          setCoverAttempt(null);
          setMessage("La couverture n’a pas été modifiée. Vous pouvez réessayer.");
          return;
        }
        if (error instanceof QmapsRequestError && error.status < 500 && error.status !== 408) {
          setCoverAttempt(null);
          setMessage(error.message);
          return;
        }
      }
      if (!signal.aborted) await readCover(photo, signal);
    });
  }
  function retryCover() {
    if (!coverAttempt) return;
    void runPhotoOperation(async signal => {
      if (verifyCoverSession) {
        try {
          const actual = await withOwnedRequestDeadline(signal, currentDirectoryAccount);
          if (signal.aborted) return;
          if (actual !== viewer) {
            setMessage("Reconnectez-vous au compte qui gérait cette fiche avant de vérifier la couverture.");
            return;
          }
        } catch {
          if (!signal.aborted) setMessage("Impossible de vérifier la connexion.");
          return;
        }
      }
      await readCover(coverAttempt.photo, signal);
    });
  }
  async function confirmRemoval(photo: string, message: string, signal: AbortSignal) {
    // A failed refresh must not make a confirmed removal reappear in an older page.
    setRemovedPhotos(previous => new Set(previous).add(photo));
    setRemovalCheck(null);
    setRemoval(null);
    setMessage(message);
    await cache.cancelQueries({ queryKey, exact: true });
    if (signal.aborted) return;
    // Deletion shifts offsets. Discard later pages and rebuild from the first.
    cache.setQueryData<InfiniteData<Page, number>>(queryKey, current => {
      const first = current?.pages[0];
      return first ? { pages: [{ photos: first.photos.filter(item => item.id !== photo), next: null }], pageParams: [0] }
        : current;
    });
    void gallery.refetch({ throwOnError: false });
  }
  async function readRemoval(photo: string, signal: AbortSignal) {
    try {
      const route = `me/places/${encodeURIComponent(place)}/photos/${encodeURIComponent(photo)}?${account}`;
      const result = await ownedApiWithDeadline<unknown>(route, signal, "GET", undefined, 200);
      if (signal.aborted) return;
      if (!result || typeof result !== "object" || Array.isArray(result) || Object.keys(result).length !== 3 ||
          !("id" in result) || result.id !== photo ||
          !("placeId" in result) || result.placeId !== place || !("present" in result) || typeof result.present !== "boolean") {
        throw new Error(unconfirmedRemoval);
      }
      if (result.present) {
        setRemovalCheck(null);
        setRemoval(null);
        setMessage("Votre photo est toujours présente.");
      } else {
        await confirmRemoval(photo, "Votre photo n’est plus dans cette galerie.", signal);
      }
    } catch (error) {
      if (signal.aborted) return;
      setRemovalCheck({ photo, sessionRefused: refusedSession(error) });
      setMessage(unconfirmedRemoval);
    }
  }
  function removePhoto(photo: string) {
    if (writeDisabled || removal !== photo) return;
    void runPhotoOperation(async signal => {
      try {
        const result = await ownedApiWithDeadline(photoAction(photo), signal, "DELETE");
        if (signal.aborted) return;
        if (result === undefined) {
          await confirmRemoval(photo, "Photo retirée", signal);
          return;
        }
      } catch (error) {
        if (signal.aborted) return;
        if (refusedSession(error)) {
          setSessionChanged(true);
          return;
        }
        if (error instanceof QmapsRequestError && error.status < 500 && error.status !== 408 && error.status !== 429) {
          setMessage(error.message);
          return;
        }
      }
      setRemovalCheck({ photo, sessionRefused: false });
      await readRemoval(photo, signal);
    });
  }
  function retryRemoval() {
    if (!removalCheck) return;
    void runPhotoOperation(async signal => {
      if (verifyRemovalSession) {
        try {
          const actual = await withOwnedRequestDeadline(signal, currentDirectoryAccount);
          if (signal.aborted) return;
          if (actual !== viewer) {
            setMessage("Reconnectez-vous au compte qui a ajouté cette photo avant de vérifier le retrait.");
            return;
          }
        } catch {
          if (!signal.aborted) setMessage("Impossible de vérifier la connexion.");
          return;
        }
      }
      await readRemoval(removalCheck.photo, signal);
    });
  }
  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (readOnly || writeDisabled || sending.current) return;
    const form = event.currentTarget;
    const file = new FormData(form).get("photo");
    if (!(file instanceof File) || !file.size || file.size > 3 * 1024 * 1024) {
      setMessage("Choisissez une photo de 3 Mio ou moins.");
      return;
    }
    void run(async () => {
      try {
        const receipt = await ownedApi<{ id?: unknown } | null>(path + "?" + account, "POST", file);
        if (typeof receipt?.id !== "string" || !publishedPhotoId.test(receipt.id)) {
          throw new Error("Reçu de photo incomplet");
        }
      } catch (error) {
        if (error instanceof QmapsRequestError && error.status < 500 && error.status !== 408) throw error;
        setNeedsGalleryRead(true);
        throw new Error("La publication de la photo n’a pas été confirmée. Vérifiez la galerie avant de réessayer.");
      }
      form.reset();
    }, "Photo publiée");
  }
  const photos = gallery.data?.pages.flatMap((p) => p.photos.filter(photo => !removedPhotos.has(photo.id))) ?? [];
  return (
    <section className="space-y-3">
      <h3 className="text-xl font-semibold">Photos</h3>
      {!readOnly && <form className="space-y-2" aria-busy={busy} onSubmit={upload}>
        <label className="block">
          Ajouter une photo au format JPEG ou PNG (3 Mio maximum)
          <input
            className="mt-1 block w-full"
            name="photo"
            type="file"
            required
            disabled={writeDisabled}
            accept="image/jpeg,image/png"
          />
        </label>
        <Button disabled={writeDisabled} variant="outline">
          Publier la photo
        </Button>
      </form>}
      {wrongAccount ? (
        <p role="alert">Session modifiée. Rouvrez votre espace QMAPS pour continuer.</p>
      ) : gallery.isPending ? (
        <p role="status">Chargement des photos…</p>
      ) : gallery.isError ? (
        <div className="space-y-2">
          <p role="alert">{gallery.isFetchNextPageError ? "Impossible de charger la suite des photos."
            : gallery.data ? "Impossible d’actualiser les photos." : "Impossible de charger les photos."}</p>
        </div>
      ) : !gallery.isFetching && !photos.length ? (
        <p>Aucune photo publiée.</p>
      ) : null}
      {coverAttempt && <Button type="button" variant="outline" disabled={busy || gallery.isFetching} onClick={retryCover}>
        {verifyCoverSession ? "Vérifier ma connexion" : "Vérifier la couverture"}
      </Button>}
      {removalCheck && <Button type="button" variant="outline" disabled={busy} onClick={retryRemoval}>
        {verifyRemovalSession ? "Vérifier ma connexion" : "Vérifier le retrait de la photo"}
      </Button>}
      {!coverAttempt && !removalCheck && !wrongAccount && (needsGalleryRead || (gallery.isError && !gallery.isFetchNextPageError)) && (
        <Button type="button" variant="outline" disabled={busy || gallery.isFetching}
          onClick={() => void refreshGallery()}>Réessayer la lecture des photos</Button>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {!verifyCoverSession && !verifyRemovalSession && photos.map((photo) => (
          <figure className="space-y-2 rounded border p-2" key={photo.id}>
            <img
              src={"/api/v1/photos/" + photo.id}
              alt={
                photo.merchant_photo
                  ? "Photo du commerce"
                  : "Photo d’un visiteur"
              }
              loading="lazy"
              className="aspect-video w-full rounded object-cover"
            />
            <figcaption>
              {photo.merchant_photo ? "Commerce" : "Visiteur"}
              {photo.cover ? " · Couverture" : ""}
            </figcaption>
            {!readOnly && !wrongAccount && photo.mine && photo.merchant_photo && !photo.cover && (
              <Button
                disabled={writeDisabled}
                variant="outline"
                onClick={() => chooseCover(photo.id)}
              >
                Choisir comme couverture
              </Button>
            )}
            {!readOnly && !wrongAccount && (photo.mine ? (
              removal === photo.id ? (
                <div className="flex gap-2">
                  <Button
                    disabled={writeDisabled}
                    onClick={() => removePhoto(photo.id)}
                  >
                    Confirmer le retrait
                  </Button>
                  <Button variant="outline" disabled={writeDisabled} onClick={() => setRemoval(null)}>
                    Annuler
                  </Button>
                </div>
              ) : (
                <Button
                  disabled={writeDisabled}
                  variant="outline"
                  onClick={() => setRemoval(photo.id)}
                >
                  Retirer ma photo
                </Button>
              )
            ) : (
              <Button
                disabled={writeDisabled}
                variant="outline"
                onClick={() =>
                  void run(
                    () => ownedApi(photoAction(photo.id, "/report"), "POST"),
                    "Signalement enregistré",
                  )
                }
              >
                Signaler
              </Button>
            ))}
          </figure>
        ))}
      </div>
      {!coverAttempt && !removalCheck && !wrongAccount && gallery.hasNextPage && (
        <Button
          variant="outline"
          disabled={busy || gallery.isFetching}
          onClick={() => void gallery.fetchNextPage({ cancelRefetch: false })}
        >
          {gallery.isFetchingNextPage ? "Chargement de la suite…"
            : gallery.isFetchNextPageError ? "Réessayer de charger la suite" : "Voir plus de photos"}
        </Button>
      )}
      <p role="status">{message}</p>
    </section>
  );
}
