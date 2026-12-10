import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { ownedApi } from "@/lib/ownedApi";
import { useOwnedAccount } from "@/hooks/useOwnedAccount";

type Counts = { unread_notifications: number; unread_messages: number };
const accountQuery = (id: string) => "account=" + encodeURIComponent(id);

export const useUnreadCounts = () => {
  const { user, loading: authLoading } = useOwnedAccount();
  const userId = authLoading ? undefined : user?.id;
  const counts = useQuery({
    queryKey: ["qmaps-independent-unread-counts", userId],
    enabled: Boolean(userId),
    retry: false,
    staleTime: 0,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    queryFn: ({ signal }) => ownedApi<Counts>(
      "me/unread-counts?" + accountQuery(userId!), "GET", undefined, signal,
    ),
  });

  useEffect(() => {
    if (!userId) return;
    const refresh = () => { void counts.refetch({ cancelRefetch: false }); };
    window.addEventListener("focus", refresh);
    window.addEventListener("qmaps:notifications-updated", refresh);
    window.addEventListener("qmaps:messages-updated", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("qmaps:notifications-updated", refresh);
      window.removeEventListener("qmaps:messages-updated", refresh);
    };
  }, [counts.refetch, userId]);

  return {
    unreadNotifications: userId ? counts.data?.unread_notifications ?? 0 : 0,
    unreadMessages: userId ? counts.data?.unread_messages ?? 0 : 0,
  };
};
