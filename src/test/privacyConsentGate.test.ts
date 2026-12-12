import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  const getUser = vi.fn(async () => ({ data: { user: null } }));
  const insert = vi.fn(async () => ({ data: null, error: null }));
  const from = vi.fn(() => ({ insert }));
  return { getUser, insert, from };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getUser: fake.getUser },
    from: fake.from,
  },
}));

import { trackBusinessEvent } from "@/lib/analytics";
import { shouldRecordImpression, trackSponsoredEvent } from "@/lib/sponsored";
import {
  __resetRecommendationDedupeForTests,
  trackRecommendationEvent,
} from "@/hooks/useRecommendationEvents";
import {
  privacyConsentStorageKey,
  savePrivacyConsent,
} from "@/lib/privacyConsent";

const recommendationSessionKey = "qmaps:rec:session_id";
const sponsoredSessionKey = "qmaps:sponsored:impressions";

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve, 0));
}

describe("optional tracking consent gate", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    fake.getUser.mockClear();
    fake.insert.mockClear();
    fake.from.mockClear();
    __resetRecommendationDedupeForTests();
  });

  it("does not contact tracking storage or create optional identifiers before consent", async () => {
    trackBusinessEvent("00000000-0000-4000-8000-000000000001", "profile_view");
    trackRecommendationEvent({
      business_id: "00000000-0000-4000-8000-000000000001",
      event_type: "business_view",
    });
    expect(shouldRecordImpression("campaign-1", "home")).toBe(false);
    trackSponsoredEvent(
      "campaign-1",
      "00000000-0000-4000-8000-000000000001",
      "impression",
      "home",
    );

    await flush();

    expect(fake.getUser).not.toHaveBeenCalled();
    expect(fake.from).not.toHaveBeenCalled();
    expect(fake.insert).not.toHaveBeenCalled();
    expect(localStorage.getItem(recommendationSessionKey)).toBeNull();
    expect(sessionStorage.getItem(sponsoredSessionKey)).toBeNull();
    expect(localStorage.getItem(privacyConsentStorageKey)).toBeNull();
  });

  it("allows analytics only after analytics consent", async () => {
    savePrivacyConsent({ analytics: true, marketing: false });

    trackBusinessEvent("00000000-0000-4000-8000-000000000002", "profile_view");
    trackRecommendationEvent({
      business_id: "00000000-0000-4000-8000-000000000002",
      event_type: "business_view",
    });
    expect(shouldRecordImpression("campaign-2", "home")).toBe(false);
    trackSponsoredEvent(
      "campaign-2",
      "00000000-0000-4000-8000-000000000002",
      "click",
      "home",
    );

    await flush();

    expect(fake.from).toHaveBeenCalledWith("business_events");
    expect(fake.from).toHaveBeenCalledWith("recommendation_events");
    expect(fake.from).not.toHaveBeenCalledWith("sponsored_campaign_events");
    expect(localStorage.getItem(recommendationSessionKey)).not.toBeNull();
    expect(sessionStorage.getItem(sponsoredSessionKey)).toBeNull();
  });

  it("allows sponsored measurement only after marketing consent", async () => {
    savePrivacyConsent({ analytics: false, marketing: true });

    expect(shouldRecordImpression("campaign-3", "home")).toBe(true);
    expect(shouldRecordImpression("campaign-3", "home")).toBe(false);
    trackSponsoredEvent(
      "campaign-3",
      "00000000-0000-4000-8000-000000000003",
      "impression",
      "home",
    );
    trackBusinessEvent("00000000-0000-4000-8000-000000000003", "profile_view");
    trackRecommendationEvent({
      business_id: "00000000-0000-4000-8000-000000000003",
      event_type: "business_view",
    });

    await flush();

    expect(fake.from).toHaveBeenCalledWith("sponsored_campaign_events");
    expect(fake.from).not.toHaveBeenCalledWith("business_events");
    expect(fake.from).not.toHaveBeenCalledWith("recommendation_events");
    expect(sessionStorage.getItem(sponsoredSessionKey)).not.toBeNull();
    expect(localStorage.getItem(recommendationSessionKey)).toBeNull();
  });
});
