/**
 * Phase 9D — Admin-only review moderation hook.
 *
 * RLS guards everything; this hook is only useful to admins.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { useAuth } from "@/hooks/useAuth";
import type { ReviewModerationStatus, ReviewRiskLevel, ReviewSignalType } from "@/lib/reviewTrust";

type ModerationReview = Pick<
  Tables<"reviews">,
  "id" | "body" | "rating" | "user_id" | "business_id" | "moderation_status" | "created_at"
>;

export interface FlaggedReview {
  trust: Tables<"review_trust_scores"> | undefined;
  review: ModerationReview;
  business: { id: string; name: string; city: string | null } | null;
  user: { id: string; display_name: string | null } | null;
  signals: Tables<"review_moderation_signals">[];
}

export interface ModerationFilters {
  riskLevel?: ReviewRiskLevel | "all";
  status?: ReviewModerationStatus | "all";
  signalType?: ReviewSignalType | "all";
  businessId?: string | null;
  fromDate?: string | null; // ISO
  toDate?: string | null; // ISO
}

type ReviewQueueRequest = ModerationFilters & { account?: string; isAdmin: boolean; attempt: number };
// A null items value means that this specific queue read could not be confirmed.
type ReviewQueueRead = { request: ReviewQueueRequest; items: FlaggedReview[] | null };
const EMPTY_QUEUE: FlaggedReview[] = [];

export const useAdminReviewModeration = (filters: ModerationFilters = {}) => {
  const { isAdmin, user } = useAuth();
  const [read, setRead] = useState<ReviewQueueRead | null>(null);
  const [tick, setTick] = useState(0);
  const { riskLevel, status, signalType, businessId, fromDate, toDate } = filters;
  const request = useMemo<ReviewQueueRequest>(() => ({
    account: user?.id, isAdmin, attempt: tick, riskLevel, status, signalType, businessId, fromDate, toDate,
  }), [user?.id, isAdmin, tick, riskLevel, status, signalType, businessId, fromDate, toDate]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!request.isAdmin) return;
    let cancelled = false;
    (async () => {
      try {
        let query = supabase
          .from("review_trust_scores")
          .select("*")
          .order("updated_at", { ascending: false })
          .limit(100);
        if (request.riskLevel && request.riskLevel !== "all") {
          query = query.eq("risk_level", request.riskLevel);
        }
        if (request.status && request.status !== "all") {
          query = query.eq("status", request.status);
        }
        if (request.fromDate) query = query.gte("updated_at", request.fromDate);
        if (request.toDate) query = query.lte("updated_at", request.toDate);

        const { data: trustList, error: scoresError } = await query;
        if (scoresError || !Array.isArray(trustList)) throw new Error("Review score read failed");
        if (trustList.length === 0) {
          if (!cancelled) setRead({ request, items: [] });
          return;
        }

        const reviewIds = trustList.map((t) => t.review_id);
        const { data: reviews, error: reviewsError } = await supabase
          .from("reviews")
          .select("id, body, rating, user_id, business_id, moderation_status, created_at")
          .in("id", reviewIds);

        if (reviewsError || !Array.isArray(reviews)) throw new Error("Review detail read failed");
        let filteredReviews = reviews;
        if (request.businessId) {
          filteredReviews = filteredReviews.filter((r) => r.business_id === request.businessId);
        }

        const businessIds = Array.from(new Set(filteredReviews.map((r) => r.business_id)));
        const userIds = Array.from(new Set(filteredReviews.map((r) => r.user_id)));

        const { data: businesses } = businessIds.length
          ? await supabase.from("businesses").select("id, name, city").in("id", businessIds)
          : { data: [] };
        const { data: profiles } = userIds.length
          ? await supabase.from("profiles").select("id, display_name").in("id", userIds)
          : { data: [] };

        let signalQuery = supabase
          .from("review_moderation_signals")
          .select("*")
          .in("review_id", reviewIds);
        if (request.signalType && request.signalType !== "all") {
          signalQuery = signalQuery.eq("signal_type", request.signalType);
        }
        const { data: signals, error: signalsError } = await signalQuery;
        if (signalsError || !Array.isArray(signals)) throw new Error("Review signal read failed");

        const result: FlaggedReview[] = filteredReviews.map((r) => {
          const trust = trustList.find((t) => t.review_id === r.id);
          const biz = (businesses ?? []).find((b) => b.id === r.business_id) ?? null;
          const usr = (profiles ?? []).find((p) => p.id === r.user_id) ?? null;
          const sig = signals.filter((s) => s.review_id === r.id);
          return { trust, review: r, business: biz, user: usr, signals: sig };
        });

        // If signal filter active, drop reviews with no matching signals
        const final =
          request.signalType && request.signalType !== "all"
            ? result.filter((r) => r.signals.length > 0)
            : result;

        if (!cancelled) setRead({ request, items: final });
      } catch {
        if (!cancelled) setRead({ request, items: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [request]);

  const updateStatus = useCallback(
    async (
      reviewId: string,
      newStatus: ReviewModerationStatus,
      action:
        | "mark_needs_review"
        | "mark_trusted"
        | "hide_review"
        | "restore_review"
        | "dismiss_flags"
        | "add_note"
        | "recompute_score",
      reason?: string
    ) => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return { error: new Error("not_authenticated") };

      // Read previous status
      const { data: prev } = await supabase
        .from("review_trust_scores")
        .select("status")
        .eq("review_id", reviewId)
        .maybeSingle();
      const previous_status = (prev)?.status ?? null;

      const updates = {
        status: newStatus,
        reviewed_by: user.id,
        reviewed_at: new Date().toISOString(),
      };
      const { error: updateError } = await supabase
        .from("review_trust_scores")
        .update(updates)
        .eq("review_id", reviewId);
      if (updateError) return { error: updateError };

      // Mirror onto reviews.moderation_status for hide/restore/trusted
      if (action === "hide_review") {
        await supabase
          .from("reviews")
          .update({
            moderation_status: "hidden",
            hidden_at: new Date().toISOString(),
            hidden_by: user.id,
            hidden_reason: reason ?? null,
          })
          .eq("id", reviewId);
      } else if (action === "restore_review") {
        await supabase
          .from("reviews")
          .update({
            moderation_status: "visible",
            hidden_at: null,
            hidden_by: null,
            hidden_reason: null,
          })
          .eq("id", reviewId);
      } else if (action === "mark_trusted") {
        await supabase
          .from("reviews")
          .update({ moderation_status: "trusted" })
          .eq("id", reviewId);
      } else if (action === "mark_needs_review") {
        await supabase
          .from("reviews")
          .update({ moderation_status: "needs_review" })
          .eq("id", reviewId);
      }

      // Audit
      await supabase.from("review_moderation_actions").insert({
        review_id: reviewId,
        actor_user_id: user.id,
        action,
        reason: reason ?? null,
        previous_status,
        new_status: newStatus,
        metadata: {},
      });

      refresh();
      return { error: null };
    },
    [refresh]
  );

  const recompute = useCallback(
    async (reviewId: string) => {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) throw new Error("Session administrateur non confirmée");
      const { data, error } = await supabase.functions.invoke<unknown>("analyze-review-risk", {
        body: { review_id: reviewId, force: true },
      });
      // The function may return an error envelope or a cached score with HTTP 200.
      if (error || !data || typeof data !== "object" || "error" in data ||
        !("review_id" in data) || data.review_id !== reviewId ||
        !("source" in data) || (data.source !== "rules" && data.source !== "rules+ai") ||
        !("risk_score" in data) || typeof data.risk_score !== "number" ||
        !Number.isFinite(data.risk_score) || data.risk_score < 0 || data.risk_score > 100) {
        throw new Error("Analyse non confirmée");
      }
      try {
        const { error: auditError } = await supabase.from("review_moderation_actions").insert({
          review_id: reviewId,
          actor_user_id: user.id,
          action: "recompute_score",
          metadata: {},
        });
        return !auditError;
      } catch {
        return false;
      } finally {
        refresh();
      }
    },
    [refresh]
  );

  const addNote = useCallback(
    async (reviewId: string, note: string) => {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError || !user) throw new Error("Session administrateur non confirmée");
      const { error } = await supabase.from("review_moderation_actions").insert({
        review_id: reviewId,
        actor_user_id: user.id,
        action: "add_note",
        reason: note,
        metadata: {},
      });
      if (error) throw error;
    },
    []
  );

  const current = read?.request === request ? read : null;
  return {
    items: current?.items ?? EMPTY_QUEUE,
    loading: isAdmin && current === null,
    queueUnavailable: current?.items === null,
    refresh, updateStatus, recompute, addNote,
  };
};
