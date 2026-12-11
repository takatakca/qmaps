import { supabase } from "@/integrations/supabase/client";
import { toJson } from "@/lib/json";
import { hasOptionalConsent } from "@/lib/privacyConsent";

export type SponsoredPlacement =
  | "home"
  | "search"
  | "category"
  | "city"
  | "business_detail"
  | "all";

// Keep legacy placement values readable, but only offer slots with public renderers.
export const SPONSORED_DRAFT_PLACEMENTS = ["all", "home", "category", "city"] as const satisfies readonly SponsoredPlacement[];
export type SponsoredDraftPlacement = (typeof SPONSORED_DRAFT_PLACEMENTS)[number];

export function isSponsoredDraftPlacement(value: string): value is SponsoredDraftPlacement {
  return (SPONSORED_DRAFT_PLACEMENTS as readonly string[]).includes(value);
}

export type SponsoredStatus =
  | "draft"
  | "pending_review"
  | "approved"
  | "paused"
  | "rejected"
  | "ended";

const SPONSORED_STATUSES: readonly SponsoredStatus[] = [
  "draft",
  "pending_review",
  "approved",
  "paused",
  "rejected",
  "ended",
];

const SPONSORED_PLACEMENTS: readonly SponsoredPlacement[] = [
  "home",
  "search",
  "category",
  "city",
  "business_detail",
  "all",
];

export function isSponsoredStatus(value: string): value is SponsoredStatus {
  return (SPONSORED_STATUSES as readonly string[]).includes(value);
}

export function isSponsoredPlacement(value: string): value is SponsoredPlacement {
  return (SPONSORED_PLACEMENTS as readonly string[]).includes(value);
}

export type SponsoredEventType = "impression" | "click";

/**
 * Fire-and-forget sponsored event tracker. Never throws, never blocks UI.
 */
const SESSION_DEDUPE_KEY = "qmaps:sponsored:impressions";

const getSessionDedupeSet = (): Set<string> => {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.sessionStorage.getItem(SESSION_DEDUPE_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
};

const persistSessionDedupe = (set: Set<string>): void => {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      SESSION_DEDUPE_KEY,
      JSON.stringify(Array.from(set)),
    );
  } catch {
    // silent
  }
};

/**
 * Returns true the first time (campaignId, placement) is seen this session,
 * false on subsequent calls. Lets callers avoid spamming impressions on rerenders.
 */
export const shouldRecordImpression = (
  campaignId: string,
  placement?: string,
): boolean => {
  if (!hasOptionalConsent("marketing")) return false;
  const key = `${campaignId}:${placement ?? "_"}`;
  const set = getSessionDedupeSet();
  if (set.has(key)) return false;
  set.add(key);
  persistSessionDedupe(set);
  return true;
};

export const trackSponsoredEvent = (
  campaignId: string,
  businessId: string,
  eventType: SponsoredEventType,
  placement?: string,
  metadata?: Record<string, unknown>,
): void => {
  if (!campaignId || !businessId || !hasOptionalConsent("marketing")) return;
  void (async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      await supabase.from("sponsored_campaign_events").insert({
        campaign_id: campaignId,
        business_id: businessId,
        user_id: user?.id ?? null,
        event_type: eventType,
        placement: placement ?? null,
        metadata: toJson(metadata ?? {}),
      });
    } catch {
      // silent
    }
  })();
};

/** Format CTR: "—" when no impressions, else one-decimal percent. */
export const formatCtr = (impressions: number, clicks: number): string => {
  if (!impressions || impressions <= 0) return "—";
  return `${((clicks / impressions) * 100).toFixed(1)}%`;
};

export const SPONSORED_RANGE_LABELS: Record<"7d" | "30d" | "all", string> = {
  "7d": "Derniers 7 jours",
  "30d": "Derniers 30 jours",
  all: "Toute la période",
};

export const SPONSORED_STATUS_LABELS: Record<SponsoredStatus, string> = {
  draft: "Brouillon",
  pending_review: "En attente",
  approved: "Approuvée",
  paused: "En pause",
  rejected: "Rejetée",
  ended: "Terminée",
};

export const SPONSORED_PLACEMENT_LABELS: Record<SponsoredPlacement, string> = {
  home: "Accueil",
  search: "Recherche",
  category: "Catégorie",
  city: "Ville",
  business_detail: "Fiche entreprise",
  all: "Toutes les surfaces",
};
