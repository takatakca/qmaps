import { supabase } from "@/integrations/supabase/client";
import { toJson } from "@/lib/json";
import { hasOptionalConsent } from "@/lib/privacyConsent";

export type BusinessEventType =
  | "profile_view"
  | "phone_click"
  | "website_click"
  | "directions_click"
  | "message_click"
  | "save_click"
  | "search_click"
  | "menu_view"
  | "photo_view"
  | "project_start"
  | "quote_sent";

/**
 * Fire-and-forget event tracker. Never throws, never blocks UI.
 */
export const trackBusinessEvent = (
  businessId: string,
  eventType: BusinessEventType,
  options?: { source?: string; metadata?: Record<string, unknown> }
): void => {
  if (!businessId || !hasOptionalConsent("analytics")) return;
  void (async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      await supabase.from("business_events").insert({
        business_id: businessId,
        user_id: user?.id ?? null,
        event_type: eventType,
        source: options?.source ?? null,
        metadata: toJson(options?.metadata ?? {}),
      });
    } catch {
      // silent
    }
  })();
};
