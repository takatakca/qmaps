/**
 * Phase 9D — Admin-only review moderation hook.
 *
 * RLS guards everything; this hook is only useful to admins.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { useAuth } from "@/hooks/useAuth";
import type { ReviewModerationStatus, ReviewRiskLevel, ReviewSignalType } from "@/lib/reviewTrust";

type ModerationReview = Pick<
  Tables<"reviews">,
  "id" | "body" | "rating" | "user_id" | "business_id" | "moderation_status" | "created_at" | "updated_at"
>;

const DECISION_STATUS = {
  mark_needs_review: "needs_review", mark_trusted: "trusted", hide_review: "hidden", restore_review: "restored", dismiss_flags: "dismissed",
} as const satisfies Record<string, ReviewModerationStatus>;
export type ReviewDecisionAction = keyof typeof DECISION_STATUS;
export type DecisionAudit = Required<Pick<Tables<"review_moderation_actions">,
  "id" | "review_id" | "actor_user_id" | "action" | "reason" | "previous_status" | "new_status"
>>;
export type ReviewDecisionIssue = { stage: "session" | "score" | "visibility" } |
  { stage: "audit"; expected: DecisionAudit };
type ReviewDecisionResult = { stage: "confirmed" } | ReviewDecisionIssue;
export type ReviewDecisionState = { score: string; review: string };
const AUDIT_RECEIPT = "id,review_id,actor_user_id,action,reason,previous_status,new_status";
const exactAudit = (row: DecisionAudit | null, expected: DecisionAudit) => row !== null &&
  row.id === expected.id && row.review_id === expected.review_id && row.actor_user_id === expected.actor_user_id &&
  row.action === expected.action && row.reason === expected.reason && row.previous_status === expected.previous_status && row.new_status === expected.new_status;
const sameTime = (observed: string | null, expected: string) => observed !== null && Date.parse(observed) === Date.parse(expected);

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

export type ModerationCursor = Pick<Tables<"review_trust_scores">, "updated_at" | "review_id">;
type ReviewQueueRequest = ModerationFilters & { account?: string; isAdmin: boolean; attempt: number; after: ModerationCursor | null };
// A null items value means that this specific queue read could not be confirmed.
type ReviewQueueRead = { request: ReviewQueueRequest; items: FlaggedReview[] | null; next: ModerationCursor | null };
const EMPTY_QUEUE: FlaggedReview[] = [];
const PAGE_SIZE = 100;
const REVIEW_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SCORE_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function scoreCursor({ review_id, updated_at }: ModerationCursor): ModerationCursor {
  if (typeof review_id !== "string" || review_id.length !== 36 || !REVIEW_ID.test(review_id) ||
      typeof updated_at !== "string" || updated_at.trim() !== updated_at || !SCORE_DATE.test(updated_at) ||
      !Number.isFinite(Date.parse(updated_at))) throw new Error("Review score cursor unconfirmed");
  return { review_id, updated_at };
}

export const useAdminReviewModeration = (filters: ModerationFilters = {}, after: ModerationCursor | null = null) => {
  const { isAdmin, user } = useAuth();
  const account = isAdmin ? user?.id : undefined;
  const active = useRef<{ account: string } | null>(null);
  useLayoutEffect(() => {
    active.current = account ? { account } : null;
    return () => { active.current = null; };
  }, [account]);

  // Pin writes and the exact receipt read to the JWT verified for the displayed
  // admin, rather than borrowing whichever session the client uses at fetch time.
  const decisionSession = useCallback(async () => {
    const scope = active.current;
    if (!scope || scope.account !== account) return null;
    const current = () => active.current === scope;
    try {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (!current() || sessionError || session?.user.id !== scope.account || !session.access_token) return null;
      const { data: { user: verified }, error } = await supabase.auth.getUser(session.access_token);
      if (!current() || error || verified?.id !== scope.account) return null;
      return { current, actor: scope.account, authorization: `Bearer ${session.access_token}` };
    } catch {
      return null;
    }
  }, [account]);
  const [read, setRead] = useState<ReviewQueueRead | null>(null);
  const [tick, setTick] = useState(0);
  const { riskLevel, status, signalType, businessId, fromDate, toDate } = filters;
  const request = useMemo<ReviewQueueRequest>(() => ({
    account: user?.id, isAdmin, attempt: tick, riskLevel, status, signalType, businessId, fromDate, toDate, after,
  }), [user?.id, isAdmin, tick, riskLevel, status, signalType, businessId, fromDate, toDate, after]);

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
          .order("review_id", { ascending: false })
          .limit(PAGE_SIZE + 1);
        if (request.after) {
          const { updated_at: date, review_id: id } = request.after;
          query = query.or(`updated_at.lt.${date},and(updated_at.eq.${date},review_id.lt.${id})`);
        }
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
          if (!cancelled) setRead({ request, items: [], next: null });
          return;
        }

        const next = trustList.length > PAGE_SIZE ? scoreCursor(trustList[PAGE_SIZE - 1]) : null;
        const page = trustList.slice(0, PAGE_SIZE);
        const reviewIds = page.map((t) => t.review_id);
        const { data: reviews, error: reviewsError } = await supabase
          .from("reviews")
          .select("id, body, rating, user_id, business_id, moderation_status, created_at, updated_at")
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

        const reviewsById = new Map(filteredReviews.map(review => [review.id, review]));
        const result: FlaggedReview[] = page.flatMap((trust) => {
          const r = reviewsById.get(trust.review_id);
          if (!r) return [];
          const biz = (businesses ?? []).find((b) => b.id === r.business_id) ?? null;
          const usr = (profiles ?? []).find((p) => p.id === r.user_id) ?? null;
          const sig = signals.filter((s) => s.review_id === r.id);
          return [{ trust, review: r, business: biz, user: usr, signals: sig }];
        });

        // If signal filter active, drop reviews with no matching signals
        const final =
          request.signalType && request.signalType !== "all"
            ? result.filter((r) => r.signals.length > 0)
            : result;

        if (!cancelled) setRead({ request, items: final, next });
      } catch {
        if (!cancelled) setRead({ request, items: null, next: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [request]);

  const updateStatus = useCallback(
    async (
      { review, trust }: FlaggedReview,
      action: ReviewDecisionAction,
      reason?: string
    ): Promise<ReviewDecisionResult> => {
      const session = await decisionSession();
      if (!session || !session.current()) return { stage: "session" };
      if (trust?.review_id !== review.id || !trust.updated_at || !review.updated_at) return { stage: "score" };
      const newStatus = DECISION_STATUS[action];
      const reviewedAt = new Date().toISOString();
      const audit: DecisionAudit = {
        id: crypto.randomUUID(), review_id: review.id, actor_user_id: session.actor, action,
        reason: reason ?? null, previous_status: trust.status, new_status: newStatus,
      };
      try {
        const { data, error } = await supabase.from("review_trust_scores")
          .update({ status: newStatus, reviewed_by: session.actor, reviewed_at: reviewedAt })
          .eq("review_id", review.id).eq("updated_at", trust.updated_at)
          .select("review_id,status,reviewed_by,reviewed_at").setHeader("Authorization", session.authorization).maybeSingle();
        if (error || data?.review_id !== review.id || data.status !== newStatus || data.reviewed_by !== session.actor ||
            !sameTime(data.reviewed_at, reviewedAt)) return { stage: "score" };
      } catch {
        return { stage: "score" };
      }
      if (!session.current()) return { stage: "visibility" };

      if (action !== "dismiss_flags") {
        const visibility = action === "hide_review" ? {
          moderation_status: "hidden", hidden_at: reviewedAt, hidden_by: session.actor, hidden_reason: reason ?? null,
        } : action === "restore_review" ? {
          moderation_status: "visible", hidden_at: null, hidden_by: null, hidden_reason: null,
        } : { moderation_status: newStatus };
        try {
          const { data, error } = await supabase.from("reviews").update(visibility)
            .eq("id", review.id).eq("updated_at", review.updated_at)
            .select("id,moderation_status,hidden_at,hidden_by,hidden_reason").setHeader("Authorization", session.authorization).maybeSingle();
          if (error || data?.id !== review.id || data.moderation_status !== visibility.moderation_status ||
              ("hidden_at" in visibility && (data.hidden_by !== visibility.hidden_by || data.hidden_reason !== visibility.hidden_reason ||
                (visibility.hidden_at ? !sameTime(data.hidden_at, visibility.hidden_at) : data.hidden_at !== null)))) return { stage: "visibility" };
        } catch {
          return { stage: "visibility" };
        }
      }
      if (session.current()) {
        try {
          const { data, error } = await supabase.from("review_moderation_actions").insert({ ...audit, metadata: {} })
            .select(AUDIT_RECEIPT).setHeader("Authorization", session.authorization).maybeSingle();
          if (!error && exactAudit(data, audit)) return { stage: "confirmed" };
        } catch { /* The exact audit row can be checked without replaying the insert. */ }
      }
      return { stage: "audit", expected: audit };
    },
    [decisionSession]
  );

  const verifyDecisionAudit = useCallback(async (expected: DecisionAudit) => {
    const session = await decisionSession();
    if (!session || !session.current() || session.actor !== expected.actor_user_id) return false;
    try {
      const { data, error } = await supabase.from("review_moderation_actions").select(AUDIT_RECEIPT)
        .eq("id", expected.id).setHeader("Authorization", session.authorization).maybeSingle();
      return session.current() && !error && exactAudit(data, expected);
    } catch {
      return false;
    }
  }, [decisionSession]);

  const readDecisionState = useCallback(async (reviewId: string): Promise<ReviewDecisionState | null> => {
    const session = await decisionSession();
    if (!session?.current()) return null;
    try {
      const [score, review] = await Promise.all([
        supabase.from("review_trust_scores").select("review_id,status").eq("review_id", reviewId)
          .setHeader("Authorization", session.authorization).maybeSingle(),
        supabase.from("reviews").select("id,moderation_status").eq("id", reviewId)
          .setHeader("Authorization", session.authorization).maybeSingle(),
      ]);
      if (session.current() && !score.error && !review.error && score.data?.review_id === reviewId &&
          review.data?.id === reviewId && typeof score.data.status === "string" && typeof review.data.moderation_status === "string") {
        return { score: score.data.status, review: review.data.moderation_status };
      }
    } catch { /* Do not infer either status from an unavailable read. */ }
    return null;
  }, [decisionSession]);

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
    async (reviewId: string, note: string, retry?: DecisionAudit): Promise<DecisionAudit | null> => {
      const session = await decisionSession();
      if (!session?.current()) throw new Error("Session administrateur non confirmée");
      const audit: DecisionAudit = {
        id: retry?.id ?? crypto.randomUUID(), review_id: reviewId, actor_user_id: session.actor,
        action: "add_note", reason: note, previous_status: null, new_status: null,
      };
      if (retry && !exactAudit(retry, audit)) throw new Error("Note en attente différente");
      const request = supabase.from("review_moderation_actions").insert({ ...audit, metadata: {} })
        .select(AUDIT_RECEIPT).setHeader("Authorization", session.authorization).maybeSingle();
      const result = await Promise.resolve(request).catch(() => null);
      if (!result || !session.current()) return audit;
      if (result.error && [400, 401, 403, 422].includes(result.status)) throw result.error;
      return !result.error && exactAudit(result.data, audit) ? null : audit;
    },
    [decisionSession]
  );

  const current = read?.request === request ? read : null;
  return {
    items: current?.items ?? EMPTY_QUEUE,
    next: current?.next ?? null,
    loading: isAdmin && current === null,
    queueUnavailable: current?.items === null,
    refresh, updateStatus, verifyDecisionAudit, readDecisionState, recompute, addNote,
  };
};
