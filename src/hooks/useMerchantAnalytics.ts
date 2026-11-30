import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

const EMPTY_TOTALS = {
  profile_view: 0, phone_click: 0, website_click: 0, directions_click: 0,
  message_click: 0, save_click: 0, photo_view: 0, project_start: 0, quote_sent: 0,
};
export type AnalyticsTotals = typeof EMPTY_TOTALS;
const EVENT_LIMIT = 500;

export const useMerchantAnalytics = (accountId: string | null, businessId: string | null, days: 7 | 30 = 7) => {
  const enabled = Boolean(accountId && businessId);
  const analytics = useQuery({
    queryKey: ["merchant-analytics", accountId, businessId, days],
    enabled,
    retry: false,
    queryFn: async ({ signal }) => {
      if (!accountId || !businessId) throw new Error("Commerce requis.");
      const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
      const { data, count, error } = await supabase
        .from("business_events")
        .select("id,business_id,event_type,source,created_at", { count: "exact" })
        .eq("business_id", businessId)
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(EVENT_LIMIT)
        .abortSignal(signal);
      if (error) throw error;
      // RLS enforces ownership. Refuse a mismatched response instead of
      // presenting activity from any company outside this exact selection.
      if (data?.some(row => row.business_id !== businessId))
        throw new Error("Réponse de statistiques inattendue.");
      const events = data ?? [];
      const totals = { ...EMPTY_TOTALS };
      for (const row of events) {
        if (Object.prototype.hasOwnProperty.call(totals, row.event_type)) totals[row.event_type as keyof typeof totals] += 1;
      }
      return {
        events,
        totals,
        partial: count === null ? events.length === EVENT_LIMIT : count > events.length,
      };
    },
  });

  const current = enabled && analytics.isSuccess ? analytics.data : null;
  return {
    events: current?.events ?? [],
    totals: current?.totals ?? EMPTY_TOTALS,
    partial: current?.partial ?? false,
    loading: enabled && analytics.isPending,
    error: enabled && analytics.isError,
    refresh: analytics.refetch,
  };
};
