import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Star, Camera, Info, X, ShieldAlert } from "lucide-react";
import { useNavigate } from "react-router-dom";
import StarRating from "@/components/StarRating";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import type { Tables } from "@/integrations/supabase/types";
import { getReviewRatingDistribution } from "@/lib/businessHours";
import ReviewReactionButtons from "@/components/social/ReviewReactionButtons";
import { useReviewReactions } from "@/hooks/useReviewReactions";
import ReportButton from "@/components/reports/ReportButton";
import {
  formatRiskLevelAdmin,
  riskLevelTone,
  type ReviewRiskLevel,
} from "@/lib/reviewTrust";

interface BusinessReviewsTabProps {
  businessId: string;
  reviews: (Tables<"reviews"> & { profiles?: { display_name: string | null } })[];
  avgRating: number;
  reviewsCount: number;
  userId: string | null;
  userName: string | null;
  onReviewSubmitted: () => void;
  onNavigateAuth: () => void;
}

type ReviewReceipt = Pick<Tables<"reviews">, "id" | "business_id" | "user_id" | "rating" | "body">;
type ReviewAttempt = ReviewReceipt & { body: string };
const receiptColumns = "id,business_id,user_id,rating,body";
const unconfirmedNotice = "L’enregistrement de votre avis n’a pas été confirmé. Votre saisie est conservée.";

const RatingDistribution = ({ reviews, avgRating, reviewsCount }: { reviews: Array<{ rating?: number | null }>; avgRating: number; reviewsCount: number }) => {
  const dist = getReviewRatingDistribution(reviews);
  const max = Math.max(dist.counts[1], dist.counts[2], dist.counts[3], dist.counts[4], dist.counts[5], 1);
  const barColors = ["bg-muted", "bg-[hsl(30,90%,55%)]", "bg-primary", "bg-primary", "bg-primary"];

  return (
    <div className="flex items-start gap-5">
      <div className="shrink-0">
        <p className="font-heading font-bold text-foreground text-sm">Note globale</p>
        <StarRating rating={avgRating} showValue />
        <p className="text-xs text-muted-foreground mt-0.5">{reviewsCount} avis</p>
      </div>
      <div className="flex-1 space-y-1.5">
        {([5, 4, 3, 2, 1] as const).map((star) => (
          <div key={star} className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground w-3 text-right">{star}</span>
            <div className="flex-1 h-2.5 bg-muted rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${barColors[star - 1]}`}
                style={{ width: `${(dist.counts[star] / max) * 100}%` }}
              />
            </div>
            <span className="text-[11px] text-muted-foreground w-10 text-right">{dist.percentages[star]}%</span>
          </div>
        ))}
      </div>
    </div>
  );
};

const BusinessReviewsTab = ({ businessId, reviews, avgRating, reviewsCount, userId, userName, onReviewSubmitted, onNavigateAuth }: BusinessReviewsTabProps) => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const { isAdmin } = useAuth();
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState<ReviewAttempt | null>(null);
  const [notice, setNotice] = useState("");
  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => request.current?.abort(), []);
  const locked = submitting || !!unconfirmed;
  const [ratingFilter, setRatingFilter] = useState<number | null>(null);
  const [expandedReviews, setExpandedReviews] = useState<Set<string>>(() => new Set());
  const [showTrustBanner, setShowTrustBanner] = useState(true);
  const [trustByReview, setTrustByReview] = useState<Record<string, { risk_level: ReviewRiskLevel; status: string }>>({});

  // Public-safe: hide moderation-hidden reviews from normal viewers.
  // Admins see everything; the review's own author can also see their hidden review.
  const visibleReviews = useMemo(() => reviews.filter((r) => {
    const status = r.moderation_status ?? "visible";
    if (status !== "hidden") return true;
    if (isAdmin) return true;
    if (userId && r.user_id === userId) return true;
    return false;
  }), [reviews, isAdmin, userId]);
  const visibleReviewIds = useMemo(() => visibleReviews.map((review) => review.id), [visibleReviews]);

  const filteredReviews = ratingFilter === null
    ? visibleReviews
    : visibleReviews.filter((review) => review.rating === ratingFilter);

  const toggleExpanded = (reviewId: string) => {
    setExpandedReviews((current) => {
      const next = new Set(current);
      if (next.has(reviewId)) next.delete(reviewId);
      else next.add(reviewId);
      return next;
    });
  };

  const { byReview, pending, toggleReaction } = useReviewReactions(visibleReviewIds);

  // Admin-only: load risk badges. Non-admin requests are blocked by RLS,
  // so we only fetch when we know the viewer is an admin.
  useEffect(() => {
    if (!isAdmin || visibleReviewIds.length === 0) {
      setTrustByReview({});
      return;
    }
    let cancelled = false;
    void (async () => {
      const { data } = await supabase
        .from("review_trust_scores")
        .select("review_id, risk_level, status")
        .in("review_id", visibleReviewIds);
      if (cancelled) return;
      const map: Record<string, { risk_level: ReviewRiskLevel; status: string }> = {};
      for (const row of (data ?? [])) {
        map[row.review_id] = { risk_level: row.risk_level as ReviewRiskLevel, status: row.status };
      }
      setTrustByReview(map);
    })();
    return () => { cancelled = true; };
  }, [isAdmin, visibleReviewIds]);

  const resolveReview = async (readOnly: boolean) => {
    if (!userId) { onNavigateAuth(); return; }
    if (request.current || (readOnly ? !unconfirmed : !!unconfirmed || rating === 0)) return;
    const expected: ReviewAttempt = unconfirmed ?? {
      id: crypto.randomUUID(), business_id: businessId, user_id: userId, rating, body,
    };
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setSubmitting(true);
    setNotice("");
    try {
      const table = supabase.from("reviews");
      let row: ReviewReceipt | null;
      if (readOnly) {
        const { data, error, status } = await table.select(receiptColumns).eq("id", expected.id)
          .eq("business_id", expected.business_id).eq("user_id", expected.user_id).limit(2).abortSignal(signal);
        if (signal.aborted) return;
        if (error || status !== 200 || !Array.isArray(data) || data.length > 1) throw new Error(unconfirmedNotice);
        if (data.length === 0) {
          setUnconfirmed(null);
          setNotice("Aucun avis n’a été retrouvé pour cette tentative. Votre saisie est conservée.");
          return;
        }
        row = data[0];
      } else {
        const { data, error, status } = await table.insert(expected).select(receiptColumns).abortSignal(signal).maybeSingle();
        if (signal.aborted) return;
        if (error?.code === "23505") {
          toast({ title: "Erreur", description: "Vous avez déjà laissé un avis", variant: "destructive" });
          return;
        }
        if (error || (status !== 200 && status !== 201)) throw new Error(unconfirmedNotice);
        row = data;
      }
      if (!row || row.id !== expected.id || row.business_id !== expected.business_id || row.user_id !== expected.user_id ||
        row.rating !== expected.rating || row.body !== expected.body) throw new Error(unconfirmedNotice);
      setUnconfirmed(null);
      setRating(0);
      setBody("");
      toast({ title: "Avis enregistré" });
      onReviewSubmitted();
    } catch {
      if (signal.aborted) return;
      setUnconfirmed(expected);
      setNotice(unconfirmedNotice);
    } finally {
      request.current = null;
      if (!signal.aborted) setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Section title */}
      <h3 className="font-heading text-lg font-bold text-foreground">Avis clients</h3>

      {/* Trust banner */}
      {showTrustBanner && (
        <div className="flex gap-3 p-3.5 bg-blue-50 dark:bg-blue-950/30 border-l-4 border-blue-400 rounded-r-xl animate-fade-in">
          <Info size={20} className="text-blue-500 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="text-sm text-foreground">
              <span className="font-semibold">Votre confiance est notre priorité,</span> les commerces ne peuvent pas payer pour modifier ou supprimer leurs avis.{" "}
              Pour signaler un avis, utilisez l'option de signalement sous celui-ci.
            </p>
          </div>
          <button onClick={() => setShowTrustBanner(false)} className="shrink-0">
            <X size={16} className="text-muted-foreground" />
          </button>
        </div>
      )}

      {/* Rating distribution */}
      <RatingDistribution reviews={visibleReviews} avgRating={avgRating} reviewsCount={reviewsCount} />

      {/* Rating filter uses the actual loaded, visible reviews. */}
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="qmaps-rating-filter" className="text-sm font-medium text-foreground">
          Filtrer les avis
        </label>
        <select
          id="qmaps-rating-filter"
          value={ratingFilter === null ? "all" : String(ratingFilter)}
          onChange={(event) => setRatingFilter(event.target.value === "all" ? null : Number(event.target.value))}
          className="h-10 rounded-lg border border-input bg-background px-3 text-sm"
        >
          <option value="all">Toutes les notes</option>
          {[5, 4, 3, 2, 1].map((score) => (
            <option key={score} value={score}>{score} étoile{score > 1 ? "s" : ""}</option>
          ))}
        </select>
      </div>

      {/* Review list */}
      <div className="space-y-4">
        {filteredReviews.length === 0 && (
          <div className="text-center py-8">
            <p className="text-muted-foreground text-sm">{visibleReviews.length === 0 ? "Aucun avis pour le moment" : "Aucun avis avec cette note"}</p>
            <p className="text-muted-foreground text-xs mt-1">{visibleReviews.length === 0 ? "Soyez le premier à partager votre expérience!" : "Choisissez une autre note pour afficher davantage d'avis."}</p>
          </div>
        )}
        {filteredReviews.map((review) => {
          const displayName = (review).profiles?.display_name || "Utilisateur";
          const trust = trustByReview[review.id];
          return (
            <div key={review.id} className="border-b border-border pb-4 last:border-0">
              {/* User header */}
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-secondary flex items-center justify-center">
                    <span className="text-sm font-semibold text-secondary-foreground">
                      {displayName.charAt(0).toUpperCase()}
                    </span>
                  </div>
                  <div>
                    <p className="text-sm font-bold text-foreground">{displayName}</p>
                    <p className="text-xs text-muted-foreground">Avis d'un utilisateur QMAPS</p>
                  </div>
                </div>
                <span className="sr-only">Avis du client</span>
              </div>

              {/* Admin-only risk badge (never shown to public users or merchants) */}
              {isAdmin && trust && (trust.risk_level !== "low" || trust.status !== "visible") && (
                <div className="mt-2 flex items-center gap-2 flex-wrap">
                  <Badge variant={riskLevelTone(trust.risk_level)} className="gap-1">
                    <ShieldAlert size={12} /> {formatRiskLevelAdmin(trust.risk_level)}
                  </Badge>
                  <Badge variant="outline" className="text-[10px]">{trust.status}</Badge>
                </div>
              )}

              {/* Rating + date */}
              <div className="flex items-center gap-2 mt-2">
                <StarRating rating={review.rating} size={14} />
                <span className="text-xs text-muted-foreground">
                  {new Date(review.created_at).toLocaleDateString("fr-CA")}
                </span>
              </div>

              {/* Body */}
              {review.body && (
                <p className="mt-2 text-sm text-foreground leading-relaxed">
                  {review.body.length > 200 ? (
                    <>
                      {expandedReviews.has(review.id) ? review.body : `${review.body.slice(0, 200)}…`}{" "}
                      <button
                        type="button"
                        onClick={() => toggleExpanded(review.id)}
                        aria-expanded={expandedReviews.has(review.id)}
                        className="text-primary font-medium text-sm"
                      >
                        {expandedReviews.has(review.id) ? "Lire moins" : "Lire plus"}
                      </button>
                    </>
                  ) : (
                    review.body
                  )}
                </p>
              )}
              {review.owner_reply ? (
                <p className="mt-2 text-sm text-foreground leading-relaxed">
                  <span className="font-medium">Réponse de l'entreprise. </span>
                  {review.owner_reply}
                </p>
              ) : null}

              {/* Reaction buttons */}
              <div className="mt-3 flex items-center justify-between gap-2">
                <ReviewReactionButtons
                  reviewId={review.id}
                  counts={byReview[review.id]?.counts || { useful: review.useful, funny: review.funny, cool: review.cool }}
                  mine={byReview[review.id]?.mine || { useful: false, funny: false, cool: false }}
                  pending={pending}
                  onToggle={async (reviewId, reactionType) => {
                    if (!userId) {
                      onNavigateAuth();
                      return;
                    }
                    try {
                      await toggleReaction(reviewId, reactionType);
                    } catch (error) {
                      toast({ title: "Erreur", description: error instanceof Error ? error.message : "Impossible d'enregistrer la réaction.", variant: "destructive" });
                    }
                  }}
                />
                <ReportButton targetType="review" targetId={review.id} iconOnly size="icon" />
              </div>
            </div>
          );
        })}
      </div>

      {/* Leave a review card */}
      <div className="bg-card rounded-xl border border-border p-4">
        <h3 className="font-heading text-lg font-bold text-foreground mb-4">Laisser un avis</h3>
        <div className="flex items-center gap-3 mb-3">
          <div className="w-10 h-10 rounded-full bg-secondary flex items-center justify-center">
            <span className="text-sm font-semibold text-secondary-foreground">
              {(userName || "U").charAt(0).toUpperCase()}
            </span>
          </div>
          <div>
            <p className="text-sm font-semibold text-foreground">{userName || "Utilisateur"}</p>
            <p className="text-xs text-muted-foreground">{userId ? "Votre nouvel avis" : "Connectez-vous pour participer"}</p>
          </div>
        </div>

        <div className="flex gap-1 mb-3">
          {[1, 2, 3, 4, 5].map((s) => (
            <button key={s} type="button" disabled={locked} aria-label={`Note de ${s} sur 5`}
              aria-pressed={s === rating} onClick={() => { if (!userId) onNavigateAuth(); else setRating(s); }} className="p-0.5">
              <Star size={28} className={s <= rating ? "fill-star text-star" : "text-muted-foreground/30"} />
            </button>
          ))}
        </div>

        {rating > 0 && (
          <>
            <Textarea placeholder="Partagez votre expérience..." value={body} onChange={(e) => setBody(e.target.value)}
              readOnly={locked} rows={3} className="mb-3" />
            {notice && <p role="alert" className="mb-3 text-sm text-muted-foreground">{notice}</p>}
            {unconfirmed && <Button type="button" variant="outline" className="mb-2 w-full rounded-full"
              onClick={() => void resolveReview(true)} disabled={submitting}>Relire mon avis</Button>}
            <Button type="button" onClick={() => void resolveReview(false)} className="w-full rounded-full" disabled={locked}>
              {submitting && !unconfirmed ? "Envoi..." : "Publier l'avis"}
            </Button>
          </>
        )}

        <div className="flex gap-2 mt-3">
          <Button
            variant="outline"
            size="sm"
            className="flex-1 gap-2 rounded-full"
            onClick={() => {
              if (!userId) onNavigateAuth();
              else navigate("/add-photo");
            }}
          >
            <Camera size={14} /> Ajouter une photo
          </Button>
        </div>
      </div>
    </div>
  );
};

export default BusinessReviewsTab;
