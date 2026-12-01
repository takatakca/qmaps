import { useRef, useState, type FormEvent } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { loadPublicPlaceSection, ownedApi } from "@/lib/ownedApi";
import type { BrowserReadCredentials } from "@/lib/browserSession";

type Photo = {
  id: string;
  merchant_photo: boolean;
  mine: boolean;
  cover: boolean;
};
type Page = { photos: Photo[]; next: number | null };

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
  const gallery = useInfiniteQuery({
    queryKey: preview ? ["qmaps-gallery", place, viewer, preview] : ["qmaps-gallery", place, viewer],
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) => readGalleryPage(preview
      ? await loadPublicPlaceSection<unknown>(place, "photos", preview, signal, pageParam)
      : await ownedApi<unknown>(path + "?offset=" + pageParam, "GET", undefined, signal), pageParam),
    retry: false,
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const sending = useRef(false);
  const [removal, setRemoval] = useState<string | null>(null);
  async function run(task: () => Promise<unknown>, success: string) {
    if (readOnly || sending.current) return;
    sending.current = true;
    setBusy(true);
    setMessage("");
    try {
      await task();
      setRemoval(null);
      setMessage(success);
      await gallery.refetch({ throwOnError: false });
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Action impossible");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (readOnly || sending.current) return;
    const form = event.currentTarget;
    const file = new FormData(form).get("photo");
    if (!(file instanceof File) || !file.size || file.size > 3 * 1024 * 1024) {
      setMessage("Choisissez une photo de 3 Mio ou moins.");
      return;
    }
    void run(async () => {
      await ownedApi(path, "POST", file);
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
            disabled={busy}
            accept="image/jpeg,image/png"
          />
        </label>
        <Button disabled={busy} variant="outline">
          Publier la photo
        </Button>
      </form>}
      {gallery.isPending ? (
        <p role="status">Chargement des photos…</p>
      ) : gallery.isError ? (
        <div className="space-y-2">
          <p role="alert">{gallery.isFetchNextPageError ? "Impossible de charger la suite des photos."
            : gallery.data ? "Impossible d’actualiser les photos." : "Impossible de charger les photos."}</p>
          {!gallery.isFetchNextPageError && <Button type="button" variant="outline" disabled={busy || gallery.isFetching}
            onClick={() => void gallery.refetch()}>Réessayer la lecture des photos</Button>}
        </div>
      ) : !photos.length ? (
        <p>Aucune photo publiée.</p>
      ) : null}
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
            {!readOnly && photo.mine && photo.merchant_photo && !photo.cover && (
              <Button
                disabled={busy}
                variant="outline"
                onClick={() =>
                  void run(
                    () => ownedApi("photos/" + photo.id + "/cover", "PUT"),
                    "Couverture modifiée",
                  )
                }
              >
                Choisir comme couverture
              </Button>
            )}
            {!readOnly && (photo.mine ? (
              removal === photo.id ? (
                <div className="flex gap-2">
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => ownedApi("photos/" + photo.id, "DELETE"),
                        "Photo retirée",
                      )
                    }
                  >
                    Confirmer le retrait
                  </Button>
                  <Button variant="outline" disabled={busy} onClick={() => setRemoval(null)}>
                    Annuler
                  </Button>
                </div>
              ) : (
                <Button
                  disabled={busy}
                  variant="outline"
                  onClick={() => setRemoval(photo.id)}
                >
                  Retirer ma photo
                </Button>
              )
            ) : (
              <Button
                disabled={busy}
                variant="outline"
                onClick={() =>
                  void run(
                    () => ownedApi("photos/" + photo.id + "/report", "POST"),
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
      {gallery.hasNextPage && (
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
