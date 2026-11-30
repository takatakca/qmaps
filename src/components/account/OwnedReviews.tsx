import { useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { loadPublicPlaceSection, ownedApi } from "@/lib/ownedApi";
import type { BrowserReadCredentials } from "@/lib/browserSession";

type Review = {
  id: string;
  rating: number;
  body: string;
  author: string;
  owner_reply: string | null;
  mine: boolean;
};
export default function OwnedReviews({
  place,
  owner,
  viewer,
  readOnly = false,
  publicCredentials,
}: {
  place: string;
  owner: boolean;
  viewer: string;
  readOnly?: boolean;
  publicCredentials?: BrowserReadCredentials;
}) {
  const path = "places/" + place + "/reviews";
  const preview = readOnly && !owner ? publicCredentials : undefined;
  const reviews = useQuery({
    queryKey: preview ? ["qmaps-owned-reviews", place, viewer, preview] : ["qmaps-owned-reviews", place, viewer],
    queryFn: ({ signal }) => preview
      ? loadPublicPlaceSection<Review[]>(place, "reviews", preview, signal)
      : ownedApi<Review[]>(path, "GET", undefined, signal),
    retry: false,
  });
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const mine = reviews.data?.find((review) => review.mine);
  const actionsDisabled = busy || !reviews.isSuccess || reviews.isFetching;
  async function save(action: () => Promise<unknown>, success: string) {
    if (readOnly || sending.current || actionsDisabled) return;
    sending.current = true;
    setBusy(true);
    setMessage("");
    try {
      await action();
      setMessage(success);
      // A failed follow-up read must not make an accepted write look unsuccessful.
      await reviews.refetch({ throwOnError: false });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Action impossible");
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
      {reviews.isError && (
        <div className="space-y-2">
          <p role="alert">{reviews.data ? "Impossible d’actualiser les avis." : "Impossible de charger les avis."}</p>
          <Button type="button" variant="outline" disabled={busy || reviews.isFetching}
            onClick={() => void reviews.refetch()}>Réessayer la lecture des avis</Button>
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
                    const data = values(e);
                    void save(
                      () =>
                        ownedApi(path + "/" + review.id + "/reply", "PUT", {
                          body: data.get("reply"),
                        }),
                      "Réponse publiée",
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
                    ownedApi(path, "PUT", {
                      rating: Number(data.get("rating")),
                      body: data.get("review"),
                    }),
                  "Avis enregistré",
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
                    void save(() => ownedApi(path, "DELETE"), "Avis retiré")
                  }
                >
                  Retirer mon avis
                </Button>
              )}
            </form>
          )}
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
