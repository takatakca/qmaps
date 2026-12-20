import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bookmark } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { ownedApi, ownedApiWithDeadline, withOwnedRequestDeadline, type QmapsPlace } from "@/lib/ownedApi";
import { currentDirectoryAccount, directoryAccountKey, useDirectoryAccount } from "@/hooks/useDirectoryAccount";

export default function DirectoryBookmark({ id, className }: { id: string; className: string }) {
  const cache = useQueryClient();
  const navigate = useNavigate();
  const { toast } = useToast();
  const lock = useRef(false);
  const [verifying, setVerifying] = useState(false);
  const account = useDirectoryAccount({ revalidateOnFocus: true });
  const checkingAccount = account.isPending || account.fetchStatus !== "idle";
  const confirmedAccount = account.isSuccess && !checkingAccount;
  const key = ["qmaps-public-bookmarks", account.data] as const;
  const write = useMutation({
    networkMode: "always",
    retry: false,
    mutationFn: async ({ expectedAccount, remove }: { expectedAccount: string; remove: boolean }) => {
      const current = await withOwnedRequestDeadline(undefined, currentDirectoryAccount);
      if (current !== expectedAccount || !current) {
        cache.setQueryData(directoryAccountKey, current);
        if (!current) navigate("/compte?fiche=" + id);
        return;
      }
      const receipt = await withOwnedRequestDeadline(undefined, signal => ownedApi<unknown>(
        "places/" + encodeURIComponent(id) + "/bookmark?" + new URLSearchParams({ account: expectedAccount }),
        remove ? "DELETE" : "PUT", undefined, signal,
      ));
      // Only an HTTP 204 is decoded as undefined by ownedApi.
      if (receipt !== undefined) throw new Error("Favori non confirmé");
      await Promise.all([
        cache.invalidateQueries({ queryKey: ["qmaps-public-bookmarks", expectedAccount], exact: true }),
        cache.invalidateQueries({ queryKey: ["qmaps-owned-places", current, "saved"] }),
      ]);
    },
    onError: (_error, { expectedAccount }) => {
      if (cache.getQueryData(directoryAccountKey) === expectedAccount) toast({
        title: "Modification du favori non confirmée",
        description: "Vérifiez vos favoris avant de réessayer.",
        variant: "destructive",
      });
    },
    onSettled: () => { lock.current = false; },
  });
  const needsVerification = write.isError && write.variables?.expectedAccount === account.data;
  // A manual receipt check owns the list read until the same account is verified.
  const readAutomatically = confirmedAccount && !!account.data && !needsVerification && !verifying;
  const saved = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const places = await ownedApiWithDeadline<QmapsPlace[]>(
        "me/bookmarks?" + new URLSearchParams({ account: account.data ?? "" }), signal,
      );
      if (!Array.isArray(places) || places.some(place => !place || typeof place.id !== "string")) {
        throw new Error("Favoris non vérifiés");
      }
      return places;
    },
    enabled: readAutomatically,
    networkMode: "always",
    // The identity observer must finish before a focus refresh can read favourites.
    refetchOnWindowFocus: false,
    retry: false,
    // Keep the shared list warm across cards, but not across a newer identity receipt.
    staleTime: query => query.state.dataUpdatedAt >= account.dataUpdatedAt ? 15000 : 0,
  });
  const checking = checkingAccount || (readAutomatically && (saved.isPending || saved.fetchStatus !== "idle"));
  const selected = confirmedAccount && !checking && saved.isSuccess && saved.data.some(place => place.id === id);
  const failed = account.isError || (confirmedAccount && saved.isError);
  async function verifyModification(expectedAccount: string) {
    if (lock.current) return;
    lock.current = true;
    setVerifying(true);
    try {
      const refreshed = await account.refetch({ cancelRefetch: false });
      if (!refreshed.isSuccess || refreshed.data !== expectedAccount || cache.getQueryData(directoryAccountKey) !== expectedAccount) return;
      const currentBookmarks = await saved.refetch({ cancelRefetch: false });
      if (currentBookmarks.isSuccess && cache.getQueryData(directoryAccountKey) === expectedAccount) write.reset();
    } finally {
      lock.current = false;
      setVerifying(false);
    }
  }
  return <button type="button" className={className}
    aria-label={checking ? "Vérification des favoris…" : needsVerification ? "Vérifier les favoris" : failed ? "Recharger les favoris" : selected ? "Retirer des favoris" : "Enregistrer"}
    title={needsVerification ? "Vérifier les favoris" : undefined}
    aria-pressed={selected}
    aria-busy={checking || verifying || undefined}
    disabled={checking || write.isPending || verifying}
    onClick={event => {
      event.stopPropagation();
      if (needsVerification && account.data) { void verifyModification(account.data); return; }
      if (account.isError) { void account.refetch(); return; }
      if (!account.data) { navigate("/compte?fiche=" + id); return; }
      if (saved.isError) { void saved.refetch(); return; }
      if (!lock.current) { lock.current = true; write.mutate({ expectedAccount: account.data, remove: selected }); }
    }}>
    <Bookmark size={16} className={selected ? "text-primary fill-primary" : "text-foreground"} />
  </button>;
}
