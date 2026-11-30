import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";

const PAGE_SIZE = 500;
const MAX_PAGES = 20;

type CampaignEvent = Pick<Tables<"sponsored_campaign_events">, "id" | "event_type" | "placement" | "created_at">;
export class CampaignMetricsLimitError extends Error {}

type ReadWindow = {
  campaignId: string;
  since: string | null;
  until: string;
  cancelled: () => boolean;
  onEvent: (row: CampaignEvent) => void;
};

export async function visitSponsoredCampaignEvents({ campaignId, since, until, cancelled, onEvent }: ReadWindow) {
  let after: string | null = null;
  for (let page = 0; page <= MAX_PAGES && !cancelled(); page++) {
    let query = supabase
      .from("sponsored_campaign_events")
      .select("id, event_type, placement, created_at")
      .eq("campaign_id", campaignId)
      .lt("created_at", until)
      .order("id", { ascending: true })
      .limit(page === MAX_PAGES ? 1 : PAGE_SIZE);
    if (since) query = query.gte("created_at", since);
    if (after) query = query.gt("id", after);
    const { data, error } = await query;
    if (cancelled()) return;
    if (error || !data) throw error ?? new Error("Campaign event rows are unavailable");
    // A short page can also mean a lower server cap. Only a genuinely empty page proves completion.
    if (data.length === 0) return;
    if (page === MAX_PAGES || data.length > PAGE_SIZE) {
      throw new CampaignMetricsLimitError("Campaign event window exceeds the read limit");
    }
    for (const event of data) {
      if (!event.id || (after !== null && event.id <= after)) {
        throw new Error("Campaign event cursor did not advance");
      }
      after = event.id;
      onEvent(event);
    }
  }
}
