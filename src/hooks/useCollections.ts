import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

export const DEFAULT_COLLECTION_NAME = "Want to go";
export type CollectionAttempt = { id: string; name: string; isPublic: boolean };

type CollectionCard = {
  id: string;
  name: string;
  is_public: boolean;
  items_count: number;
  preview_image: string | null;
};
type CollectionReceipt = { id: string; user_id: string; name: string; is_public: boolean };
type OwnedSummary = { bookmarkCount: number; bookmarkPreview: string | null; own: CollectionCard[] };

export const useCollections = () => {
  const { user } = useAuth();
  const userId = user?.id;
  const cache = useQueryClient();

  // Public collections are visible to every visitor; the owner summary (saved
  // favourites and private lists) only loads for a signed-in account.
  const publicList = useQuery({
    queryKey: ["collections-public"],
    queryFn: ({ signal }) => ownedApi<CollectionCard[]>("collections", "GET", undefined, signal),
  });
  const owned = useQuery({
    queryKey: ["collections-index", userId ?? null],
    enabled: Boolean(userId),
    queryFn: ({ signal }) => ownedApi<OwnedSummary>("me/collections", "GET", undefined, signal),
  });

  useEffect(() => {
    const refresh = () => {
      void cache.invalidateQueries({ queryKey: ["collections-index", userId ?? null] });
      void cache.invalidateQueries({ queryKey: ["collections-public"] });
    };
    window.addEventListener("qmaps:collections-updated", refresh);
    return () => window.removeEventListener("qmaps:collections-updated", refresh);
  }, [cache, userId]);

  const requireReceipt = (attempt: CollectionAttempt, row: CollectionReceipt | null) => {
    if (!row || row.id !== attempt.id || row.user_id !== userId || row.name !== attempt.name ||
        row.is_public !== attempt.isPublic) throw new Error("Collection non confirmée");
    void cache.invalidateQueries({ queryKey: ["my-collection-names", userId] });
    void cache.invalidateQueries({ queryKey: ["collections-index", userId ?? null] });
    window.dispatchEvent(new CustomEvent("qmaps:collections-updated"));
  };

  const createCollection = async (attempt: CollectionAttempt) => {
    if (!userId) throw new Error("Connexion requise");
    const row = await ownedApi<CollectionReceipt>("me/collections", "POST", {
      id: attempt.id, name: attempt.name, isPublic: attempt.isPublic,
    });
    requireReceipt(attempt, row);
  };

  const readCreatedCollection = async (attempt: CollectionAttempt) => {
    if (!userId) throw new Error("Connexion requise");
    try {
      const row = await ownedApi<CollectionReceipt>("me/collections/" + encodeURIComponent(attempt.id));
      requireReceipt(attempt, row);
      return true;
    } catch (error) {
      if (error instanceof QmapsRequestError && error.status === 404) return false;
      throw error;
    }
  };

  const retry = () => {
    void publicList.refetch();
    if (userId) void owned.refetch();
  };

  return {
    loading: publicList.isPending || (Boolean(userId) && owned.isPending),
    failed: publicList.isError || (Boolean(userId) && owned.isError),
    retry,
    bookmarkCount: owned.data?.bookmarkCount ?? 0,
    bookmarkPreview: owned.data?.bookmarkPreview,
    customCollections: owned.data?.own ?? [],
    publicCollections: publicList.data ?? [],
    createCollection,
    readCreatedCollection,
  };
};
