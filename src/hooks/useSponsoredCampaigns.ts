import { useEffect, useState, useCallback, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { CampaignMetricsLimitError, visitSponsoredCampaignEvents } from "@/lib/sponsoredCampaignMetricsPaging";
import {
  isSponsoredDraftPlacement, isSponsoredPlacement, isSponsoredStatus,
  type SponsoredDraftPlacement, type SponsoredPlacement, type SponsoredStatus,
} from "@/lib/sponsored";

export interface SponsoredCampaign {
  id: string;
  business_id: string;
  user_id: string;
  status: SponsoredStatus;
  placement: SponsoredPlacement;
  headline: string | null;
  description: string | null;
  target_city: string | null;
  target_category_id: string | null;
  daily_budget_cents: number | null;
  starts_at: string | null;
  ends_at: string | null;
  admin_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

type SponsoredDraftInput = {
  business_id: string;
  placement: SponsoredDraftPlacement;
  headline?: string;
  description?: string;
  target_city?: string | null;
  target_category_id?: string | null;
  daily_budget_cents?: number | null;
};

/** Persist an unsubmitted campaign using the authenticated, RLS-scoped client. */
export async function createSponsoredCampaignDraft(params: SponsoredDraftInput, expectedOwnerId?: string) {
  if (!isSponsoredDraftPlacement(params.placement)) throw new Error("unsupported_sponsored_placement");
  if (params.placement === "home" && (params.target_city || params.target_category_id)) {
    // The homepage has no verified city or category context.
    throw new Error("unsupported_sponsored_targeting");
  }
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user || (expectedOwnerId != null && user.id !== expectedOwnerId)) {
    throw new Error("not_authenticated");
  }

  const { data, error } = await supabase
    .from("sponsored_campaigns")
    .insert({
      business_id: params.business_id,
      user_id: user.id,
      status: "draft",
      placement: params.placement,
      headline: params.headline ?? null,
      description: params.description ?? null,
      target_city: params.target_city ?? null,
      target_category_id: params.target_category_id ?? null,
      daily_budget_cents: params.daily_budget_cents ?? null,
    })
    .select("id, business_id, user_id, status")
    .single();
  if (error) throw error;
  if (!data?.id || data.business_id !== params.business_id || data.user_id !== user.id || data.status !== "draft") {
    throw new Error("draft_not_confirmed");
  }
  return data;
}

/** Hook for the merchant: list + mutations on their own campaigns. */
export const useSponsoredCampaigns = (businessId?: string | null) => {
  const [campaigns, setCampaigns] = useState<SponsoredCampaign[]>([]);
  const [loadedBusinessId, setLoadedBusinessId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const requestVersion = useRef(0);

  const fetchCampaigns = useCallback(async () => {
    const version = ++requestVersion.current;
    setLoadedBusinessId(null);
    setError(null);
    if (!businessId) {
      setCampaigns([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const { data, error: fetchError } = await supabase
        .from("sponsored_campaigns")
        .select("*")
        .eq("business_id", businessId)
        .order("created_at", { ascending: false });
      if (version !== requestVersion.current) return;
      if (fetchError) throw fetchError;
      setCampaigns(
        (data ?? []).flatMap((row) => {
          if (!isSponsoredStatus(row.status) || !isSponsoredPlacement(row.placement)) return [];
          return [{ ...row, status: row.status, placement: row.placement }];
        }),
      );
      setLoadedBusinessId(businessId);
    } catch (err) {
      if (version !== requestVersion.current) return;
      setCampaigns([]);
      setLoadedBusinessId(businessId);
      setError(err instanceof Error ? err.message : "Impossible de charger les campagnes.");
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [businessId]);

  useEffect(() => {
    void fetchCampaigns();
    // Invalidate the old business request on switching businesses/unmount.
    return () => { requestVersion.current += 1; };
  }, [fetchCampaigns]);

  const createDraft = useCallback(async (params: SponsoredDraftInput) => {
    const draft = await createSponsoredCampaignDraft(params);
    await fetchCampaigns();
    return draft;
  }, [fetchCampaigns]);

  // Ignore data from an earlier tenant even before React effects run.
  const safeCampaigns = loadedBusinessId === (businessId ?? null) ? campaigns : [];
  const safeLoading = loading || (Boolean(businessId) && loadedBusinessId !== businessId);

  const submitForReview = async (id: string) => {
    const campaign = safeCampaigns.find(row => row.id === id);
    if (!campaign || !isSponsoredDraftPlacement(campaign.placement)
      || (campaign.status !== "draft" && campaign.status !== "paused")) {
      throw new Error("Cette campagne ne peut pas être soumise pour révision.");
    }
    const { data, error } = await supabase.from("sponsored_campaigns")
      .update({ status: "pending_review" })
      .eq("id", campaign.id)
      .eq("business_id", campaign.business_id)
      .eq("placement", campaign.placement)
      .eq("status", campaign.status)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (data?.id !== campaign.id) throw new Error("La campagne n’a pas été modifiée.");
    await fetchCampaigns();
  };

  return {
    campaigns: safeCampaigns,
    loading: safeLoading,
    error: loadedBusinessId === (businessId ?? null) ? error : null,
    refresh: fetchCampaigns,
    createDraft,
    submitForReview,
  };
};

export interface ApprovedSponsoredListing extends SponsoredCampaign {
  business: {
    id: string;
    name: string;
    image_url: string | null;
    avg_rating: number;
    reviews_count: number;
    city: string;
    address: string;
  } | null;
}

const noSponsoredListings: ApprovedSponsoredListing[] = [];

export const useApprovedSponsoredListings = (params: {
  placement: SponsoredPlacement;
  city?: string | null;
  categoryId?: string | null;
  limit?: number;
}) => {
  const { placement, limit = 3 } = params;
  const city = params.city?.trim() || null;
  const categoryId = params.categoryId?.trim() || null;
  const scope = JSON.stringify([placement, city, categoryId, limit]);
  const [result, setResult] = useState<{ scope: string; listings: ApprovedSponsoredListing[] } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        let query = supabase
          .from("sponsored_campaigns")
          .select(
            `*, business:businesses!inner(id, name, image_url, avg_rating, reviews_count, city, address)`,
          )
          .eq("status", "approved")
          .in("placement", [placement, "all"])
          // An ineligible listing must not consume a public slot before the limit.
          .eq("business.is_active", true)
          .limit(limit);

        // A page without a local context may display only untargeted campaigns.
        query = city ? query.or(`target_city.is.null,target_city.eq.${city}`) : query.is("target_city", null);
        query = categoryId
          ? query.or(`target_category_id.is.null,target_category_id.eq.${categoryId}`)
          : query.is("target_category_id", null);

        const { data, error } = await query;
        if (cancelled) return;
        const now = new Date();
        const listings = error ? [] : (data ?? []).flatMap((row) => {
          if (row.status !== "approved" || !isSponsoredPlacement(row.placement) || !row.business) return [];
          if (row.placement !== placement && row.placement !== "all") return [];
          if ((row.target_city != null && row.target_city !== city)
            || (row.target_category_id != null && row.target_category_id !== categoryId)) return [];
          if (row.starts_at && new Date(row.starts_at) > now) return [];
          if (row.ends_at && new Date(row.ends_at) < now) return [];
          return [{ ...row, status: row.status as SponsoredStatus, placement: row.placement, business: row.business }];
        });
        setResult({ scope, listings });
      } catch {
        if (!cancelled) setResult({ scope, listings: noSponsoredListings });
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [placement, city, categoryId, limit, scope]);

  // Do not render or count impressions from the previous page on the new slot.
  const current = result?.scope === scope ? result : null;
  return { listings: current?.listings ?? noSponsoredListings, loading: !current };
};

export type SponsoredMetricsRange = "7d" | "30d" | "all";

type CampaignMetrics = {
  impressions: number;
  clicks: number;
  ctr: number;
  byPlacement: Array<{ placement: string; impressions: number; clicks: number }>;
  byDay: Array<{ day: string; impressions: number; clicks: number }>;
  /** Previous equal-length window. Null when unavailable or range is "all". */
  previous: { impressions: number; clicks: number } | null;
};

type CampaignMetricsError = "unavailable" | "limit" | null;

export interface SponsoredMetricsBreakdown extends CampaignMetrics {
  loading: boolean;
  error: CampaignMetricsError;
  comparisonUnavailable: boolean;
  refresh: () => void;
}

const EMPTY_CAMPAIGN_METRICS: CampaignMetrics = {
  impressions: 0, clicks: 0, ctr: 0, byPlacement: [], byDay: [], previous: null,
};

export const useSponsoredCampaignMetrics = (
  campaignId?: string | null,
  range: SponsoredMetricsRange = "all",
): SponsoredMetricsBreakdown => {
  const [attempt, setAttempt] = useState(0);
  const readKey = JSON.stringify([campaignId, range, attempt]);
  const [result, setResult] = useState<{
    readKey: string;
    metrics: CampaignMetrics;
    error: CampaignMetricsError;
    comparisonUnavailable: boolean;
  } | null>(null);

  useEffect(() => {
    if (!campaignId) return;
    let cancelled = false;
    const run = async () => {
      try {
        const days = range === "7d" ? 7 : range === "30d" ? 30 : null;
        const now = Date.now();
        const sinceIso = days === null ? null : new Date(now - days * 86400000).toISOString();
        let impressions = 0;
        let clicks = 0;
        const placementMap = new Map<string, { impressions: number; clicks: number }>();
        const dayMap = new Map<string, { impressions: number; clicks: number }>();
        await visitSponsoredCampaignEvents({
          campaignId, since: sinceIso, until: new Date(now).toISOString(), cancelled: () => cancelled,
          onEvent: row => {
            const placement = row.placement ?? "unknown";
            const day = row.created_at.slice(0, 10);
            const pe = placementMap.get(placement) ?? { impressions: 0, clicks: 0 };
            const de = dayMap.get(day) ?? { impressions: 0, clicks: 0 };
            if (row.event_type === "impression") {
              impressions++;
              pe.impressions++;
              de.impressions++;
            } else if (row.event_type === "click") {
              clicks++;
              pe.clicks++;
              de.clicks++;
            }
            placementMap.set(placement, pe);
            dayMap.set(day, de);
          },
        });
        if (cancelled) return;
        const ctr = impressions > 0 ? clicks / impressions : 0;
        const byPlacement = Array.from(placementMap.entries())
          .map(([placement, value]) => ({ placement, ...value }))
          .sort((a, b) => b.impressions - a.impressions);
        const byDay = Array.from(dayMap.entries())
          .map(([day, value]) => ({ day, ...value }))
          .sort((a, b) => a.day.localeCompare(b.day));

        let previous: CampaignMetrics["previous"] = null;
        let comparisonUnavailable = false;
        if (days !== null && sinceIso) {
          const previousStart = new Date(now - 2 * days * 86400000).toISOString();
          try {
            const previousCounts = { impressions: 0, clicks: 0 };
            await visitSponsoredCampaignEvents({
              campaignId, since: previousStart, until: sinceIso, cancelled: () => cancelled,
              onEvent: row => {
                if (row.event_type === "impression") previousCounts.impressions++;
                else if (row.event_type === "click") previousCounts.clicks++;
              },
            });
            previous = previousCounts;
          } catch {
            comparisonUnavailable = true;
          }
        }

        if (!cancelled) {
          setResult({
            readKey, metrics: { impressions, clicks, ctr, byPlacement, byDay, previous },
            error: null, comparisonUnavailable,
          });
        }
      } catch (error) {
        if (!cancelled) {
          setResult({
            readKey, metrics: EMPTY_CAMPAIGN_METRICS, comparisonUnavailable: false,
            error: error instanceof CampaignMetricsLimitError ? "limit" : "unavailable",
          });
        }
      }
    };
    void run();
    return () => { cancelled = true; };
  }, [campaignId, range, readKey]);

  // Do not surface a previous campaign, period or request under the current selection.
  const current = result?.readKey === readKey ? result : null;
  return {
    ...(current?.metrics ?? EMPTY_CAMPAIGN_METRICS),
    loading: Boolean(campaignId) && current === null,
    error: current?.error ?? null,
    comparisonUnavailable: current?.comparisonUnavailable ?? false,
    refresh: () => setAttempt(value => value + 1),
  };
};
