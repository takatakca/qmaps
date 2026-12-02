import { useRef, useState, type FormEvent } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { loadPublicPlaceSection, ownedApi, QmapsRequestError } from "@/lib/ownedApi";
import type { BrowserReadCredentials } from "@/lib/browserSession";

type Photo = {
  id: string;
  merchant_photo: boolean;
  mine: boolean;
  cover: boolean;
};
type Page = { photos: Photo[]; next: number | null };
const publishedPhotoId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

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
      return { id: row.id, merchant_photo: row.merchant_photo === true, mine: row.mine === true, cover: row.cover === true };
    }),
    next: typeof next === "number" ? next : null,
  };
}

export default function OwnedGallery({
  place,
  viewer,
  readOnly = false,
  publicCredentials,
}: {
  place: string;
  viewer: string;
  readOnly?: boolean;
  publicCredentials?: BrowserReadCredentials;
}) {
  const path = "places/" + place + "/photos";
  const preview = readOnly ? publicCredentials : undefined;
  const account = new URLSearchParams({ account: viewer }).toString();
  const photoAction = (id: string, action = "") => "photos/" + encodeURIComponent(id) + action + "?" + account;
  const gallery = useInfiniteQuery({
    queryKey: preview ? ["qmaps-gallery", place, viewer, preview] : ["qmaps-gallery", place, viewer],
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) => readGalleryPage(preview
      ? await loadPublicPlaceSection<unknown>(place, "photos", preview, signal, pageParam)
      : await ownedApi<unknown>(
        path + "?offset=" + pageParam + (readOnly ? "" : "&" + account), "GET", undefined, signal,
      ), pageParam),
    retry: false,
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [needsGalleryRead, setNeedsGalleryRead] = useState(false);
  const [sessionChanged, setSessionChanged] = useState(false);
  const changedAccount = (error: unknown) => error instanceof QmapsRequestError &&
    error.status === 409 && error.message === "Session modifiée";
  const wrongAccount = !readOnly && (sessionChanged || changedAccount(gallery.error));
  const writeDisabled = busy || needsGalleryRead || wrongAccount;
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
  const photos = gallery.data?.pages.flatMap((p) => p.photos) ?? [];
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
      ) : !photos.length ? (
        <p>Aucune photo publiée.</p>
      ) : null}
      {!wrongAccount && (needsGalleryRead || (gallery.isError && !gallery.isFetchNextPageError)) && (
        <Button type="button" variant="outline" disabled={busy || gallery.isFetching}
          onClick={() => void refreshGallery()}>Réessayer la lecture des photos</Button>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {photos.map((photo) => (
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
                onClick={() =>
                  void run(
                    () => ownedApi(photoAction(photo.id, "/cover"), "PUT"),
                    "Couverture modifiée",
                  )
                }
              >
                Choisir comme couverture
              </Button>
            )}
            {!readOnly && !wrongAccount && (photo.mine ? (
              removal === photo.id ? (
                <div className="flex gap-2">
                  <Button
                    disabled={writeDisabled}
                    onClick={() =>
                      void run(
                        () => ownedApi(photoAction(photo.id), "DELETE"),
                        "Photo retirée",
                      )
                    }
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
      {!wrongAccount && gallery.hasNextPage && (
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
