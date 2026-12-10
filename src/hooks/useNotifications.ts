import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import type { NotificationRecord } from "@/lib/social";

export const useNotifications = () => {
  const { user, loading: authLoading } = useAuth();
  const userId = authLoading ? undefined : user?.id;
  const queryClient = useQueryClient();
  const queryKey = ["account-notifications", userId] as const;
  const list = useQuery({
    queryKey,
    enabled: Boolean(userId),
    retry: false,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .from("notifications")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .abortSignal(signal);
      if (error || !Array.isArray(data)) throw new Error("Notifications indisponibles");
      return data.filter(row => row.user_id === userId);
    },
  });

  const persistRead = async (id?: string) => {
    if (!userId) return false;
    try {
      const write = supabase.from("notifications").update({ is_read: true }).eq("user_id", userId);
      const query = id === undefined ? write.eq("is_read", false) : write.eq("id", id);
      const { data, error } = await query.select("id");
      if (error || !data?.length || (id !== undefined && (data.length !== 1 || data[0].id !== id))) return false;

      // Only confirmed rows change immediately. Refetch in case the API capped a bulk receipt.
      const confirmed = new Set(data.map(row => row.id));
      queryClient.setQueryData<NotificationRecord[]>(queryKey, current =>
        current?.map(item => confirmed.has(item.id) ? { ...item, is_read: true } : item),
      );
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
    refresh: () => userId && list.refetch({ cancelRefetch: false }),
    markAsRead: (id: string) => persistRead(id),
    markAllRead: () => persistRead(),
  };
};
