import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ownedApi } from "@/lib/ownedApi";
import { useOwnedAccount } from "@/hooks/useOwnedAccount";
import type { NotificationRecord } from "@/lib/social";

const accountQuery = (id: string) => "account=" + encodeURIComponent(id);

export const useNotifications = () => {
  const { user, loading: authLoading } = useOwnedAccount();
  const userId = authLoading ? undefined : user?.id;
  const queryClient = useQueryClient();
  const queryKey = ["account-notifications", userId] as const;
  const list = useQuery({
    queryKey,
    enabled: Boolean(userId),
    retry: false,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    queryFn: ({ signal }) => ownedApi<NotificationRecord[]>(
      "me/notifications?" + accountQuery(userId!), "GET", undefined, signal,
    ),
  });

  const persistRead = async (id?: string) => {
    if (!userId) return false;
    try {
      if (id === undefined) {
        const receipt = await ownedApi<{ updatedCount: number }>(
          "me/notifications/read?" + accountQuery(userId), "PATCH", {},
        );
        if (!receipt || !Number.isSafeInteger(receipt.updatedCount) || receipt.updatedCount < 0) return false;
        queryClient.setQueryData<NotificationRecord[]>(queryKey, current =>
          current?.map(item => ({ ...item, is_read: true })),
        );
      } else {
        const receipt = await ownedApi<{ id: string; is_read: boolean }>(
          "me/notifications/" + encodeURIComponent(id) + "/read?" + accountQuery(userId), "PATCH", {},
        );
        if (!receipt || receipt.id !== id || receipt.is_read !== true) return false;
        queryClient.setQueryData<NotificationRecord[]>(queryKey, current =>
          current?.map(item => item.id === id ? { ...item, is_read: true } : item),
        );
      }
      void queryClient.invalidateQueries({ queryKey, exact: true });
      window.dispatchEvent(new CustomEvent("qmaps:notifications-updated"));
      return true;
    } catch {
      return false;
    }
  };

  return {
    notifications: userId ? list.data ?? [] : [],
    loading: Boolean(authLoading || (userId && list.isPending)),
    error: Boolean(userId && list.isError),
    refresh: () => userId ? list.refetch({ cancelRefetch: false }) : Promise.resolve(null),
    markAsRead: (id: string) => persistRead(id),
    markAllRead: () => persistRead(),
  };
};
