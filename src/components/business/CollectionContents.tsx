import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ownedApi, QmapsRequestError, type QmapsPlace } from "@/lib/ownedApi";
import { Button } from "@/components/ui/button";
import { classicCollectionKey, classicCollectionSignIn } from "@/lib/clientAuthDestination";
import BookmarkButton from "./BookmarkButton";
import BottomNav from "@/components/BottomNav";

type CollectionMeta = { id: string; name: string; user_id: string; is_public: boolean };
type CollectionItem = { business_id: string; name: string | null };

export default function CollectionContents({
  id: inputId,
  userId,
}: {
  id: string;
  userId?: string;
}) {
  const id = classicCollectionKey(inputId);
  const saved = id === "saved";
  const key = ["collection-contents", id, userId];
  const cache = useQueryClient();
  const [limit, setLimit] = useState(25);
  const [target, setTarget] = useState("");
  const meta = useQuery({
    queryKey: ["collection-meta", id, userId],
    enabled: Boolean(id) && !saved,
    retry: false,
    queryFn: async ({ signal }) => {
      if (!id) throw new Error("Collection invalide");
      try {
        // The API returns the collection only when it is public or owned; any
        // other case is a 404 that the view treats as "not accessible".
        return await ownedApi<CollectionMeta>("collections/" + encodeURIComponent(id), "GET", undefined, signal);
      } catch (error) {
        if (error instanceof QmapsRequestError && error.status === 404) return null;
        throw error;
      }
    },
  });
  const lists = useQuery({
    queryKey: ["my-collection-names", userId],
    enabled: saved && !!userId,
    queryFn: ({ signal }) => ownedApi<{ id: string; name: string }[]>("me/collection-names", "GET", undefined, signal),
  });
  const items = useQuery({
    queryKey: [...key, limit],
    enabled: saved ? Boolean(userId) : meta.isSuccess && Boolean(meta.data),
    retry: false,
    queryFn: async ({ signal }) => {
      if (!id) throw new Error("Collection invalide");
      if (saved) {
        const places = await ownedApi<QmapsPlace[]>("me/bookmarks", "GET", undefined, signal);
        return places.map((place): CollectionItem => ({ business_id: place.id, name: place.name }));
      }
      // Ask for one extra row so "Voir plus" appears only when more remain.
      return ownedApi<CollectionItem[]>(
        "collections/" + encodeURIComponent(id) + "/items?limit=" + (limit + 1),
        "GET", undefined, signal,
      );
    },
  });
  const change = useMutation({
    mutationFn: async (businessId: string) => {
      if (!id) throw new Error("Collection invalide");
      if (saved) {
        if (!target) throw new Error("Collection cible requise");
        await ownedApi<void>("me/collections/" + encodeURIComponent(target) + "/items", "POST", { businessId });
      } else {
        await ownedApi<void>(
          "me/collections/" + encodeURIComponent(id) + "/items/" + encodeURIComponent(businessId),
          "DELETE",
        );
      }
    },
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: ["collection-contents"] });
      window.dispatchEvent(new CustomEvent("qmaps:collections-updated"));
    },
  });
  return (
    <main className="max-w-lg mx-auto p-4 pb-24 space-y-4">
      <Link to="/collections" className="text-primary underline">
        Toutes les collections
      </Link>
      <h1 className="font-heading text-xl font-bold">
        {saved ? "Mes favoris" : (meta.isSuccess && meta.data?.name) || "Collection"}
      </h1>
      {!id ? <p>Collection introuvable ou non accessible.</p> : saved && !userId ? (
        <Link to={classicCollectionSignIn(id)} className="text-primary underline">Me connecter pour voir mes favoris</Link>
      ) : !saved && meta.isSuccess && !meta.data ? (
        <div className="space-y-2">
          <p>Collection introuvable ou non accessible.</p>
          {!userId && <Link to={classicCollectionSignIn(id)} className="text-primary underline">Me connecter pour vérifier l’accès</Link>}
        </div>
      ) : (
        <>
          {saved && !!lists.data?.length && (
            <label>
              Copier des favoris dans
              <select
                className="block w-full rounded border p-2 bg-background"
                value={target}
                onChange={(e) => {
                  setTarget(e.target.value);
                  change.reset();
                }}
              >
                <option value="">Choisir une collection</option>
                {lists.data.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {meta.isError || items.isError ? (
            <p role="alert">
              Impossible d’ouvrir cette collection.{" "}
              <Button
                variant="link"
                onClick={() => {
                  if (!saved && meta.isError) void meta.refetch();
                  else void items.refetch();
                }}
              >
                Réessayer
              </Button>
            </p>
          ) : (!saved && meta.isPending) || items.isPending ? (
            <p role="status">Chargement…</p>
          ) : !items.data.length ? (
            <p>Aucun commerce enregistré.</p>
          ) : (
            items.data.slice(0, limit).map((row) => (
              <div
                key={row.business_id}
                className="rounded-xl border p-3 space-y-2"
              >
                {row.name ? (
                  <Link
                    className="font-semibold underline"
                    to={`/business/${row.business_id}`}
                  >
                    {row.name}
                  </Link>
                ) : (
                  <span>Fiche indisponible</span>
                )}
                {saved && (
                  <div>
                    <BookmarkButton
                      source="collections"
                      businessId={row.business_id}
                      className="rounded border p-2"
                    />
                  </div>
                )}
                {(target ||
                  (!saved && userId && meta.data?.user_id === userId)) && (
                  <Button
                    disabled={change.isPending}
                    variant="outline"
                    onClick={() => change.mutate(row.business_id)}
                  >
                    {saved
                      ? "Copier dans la collection"
                      : "Retirer de cette collection"}
                  </Button>
                )}
              </div>
            ))
          )}
          {items.data?.length > limit && (
            <Button variant="outline" onClick={() => setLimit(limit + 25)}>
              Voir plus
            </Button>
          )}
          {change.isError && (
            <p role="alert">Impossible de mettre la collection à jour.</p>
          )}
          {change.isSuccess && <p role="status">Collection mise à jour.</p>}
        </>
      )}
      <BottomNav />
    </main>
  );
}
