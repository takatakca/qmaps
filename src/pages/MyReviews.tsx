import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Star, ImageIcon } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import BottomNav from "@/components/BottomNav";
import StarRating from "@/components/StarRating";
import { Button } from "@/components/ui/button";

interface ReviewWithBusiness {
  id: string;
  rating: number;
  body: string | null;
  created_at: string;
  businesses: { id: string; name: string; image_url: string | null } | null;
}

type History = { status: "loading" } | { status: "failed" } | { status: "ready"; rows: ReviewWithBusiness[] };

function timeAgo(date: string) {
  const timestamp = Date.parse(date);
  if (!Number.isFinite(timestamp)) return "Date non disponible";
  const months = Math.floor((Date.now() - timestamp) / (1000 * 60 * 60 * 24 * 30));
  if (months < 1) return "Récemment";
  if (months === 1) return "1 mois";
  if (months < 12) return `${months} mois`;
  const years = Math.floor(months / 12);
  return years === 1 ? "1 an" : `${years} ans`;
}

function ReviewHistory({ viewerId }: { viewerId: string }) {
  const [history, setHistory] = useState<History>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const { data, error } = await supabase.from("reviews")
          .select("id,user_id,rating,body,created_at,businesses(id,name,image_url)")
          .eq("user_id", viewerId).order("created_at", { ascending: false }).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error || !Array.isArray(data) || data.some(row => row?.user_id !== viewerId)) {
          setHistory({ status: "failed" });
          return;
        }
        setHistory({ status: "ready", rows: [...new Map(data.map(row => [row.id, row])).values()] });
      } catch {
        if (!controller.signal.aborted) setHistory({ status: "failed" });
      }
    };
    void load();
    return () => controller.abort();
  }, [attempt, viewerId]);

  if (history.status === "loading") {
    return <p role="status" className="text-center py-16 text-muted-foreground">Chargement de vos avis…</p>;
  }
  if (history.status === "failed") {
    return <div className="text-center py-16 px-4 space-y-3">
      <p role="alert" className="text-muted-foreground">Impossible de charger vos avis.</p>
      <Button type="button" variant="outline" onClick={() => {
        setHistory({ status: "loading" });
        setAttempt(value => value + 1);
      }}>Relire mes avis</Button>
    </div>;
  }
  if (history.rows.length === 0) {
    return <div className="text-center py-20">
      <Star size={48} className="mx-auto text-muted-foreground mb-4" aria-hidden="true" />
      <h2 className="text-lg font-bold text-foreground mb-2">Aucun avis</h2>
      <p className="text-sm text-muted-foreground">Vos avis apparaîtront ici.</p>
    </div>;
  }

  return (
    <ul className="divide-y divide-border">
      {history.rows.map(review => {
        const content = <>
          {review.businesses?.image_url ? (
            <img src={review.businesses.image_url} alt="" loading="lazy" className="w-20 h-20 rounded-lg object-cover shrink-0" />
          ) : (
            <div className="w-20 h-20 rounded-lg bg-muted flex items-center justify-center shrink-0">
              <ImageIcon size={24} className="text-muted-foreground" aria-hidden="true" />
            </div>
          )}
          <div className="flex-1 min-w-0">
            <div className="flex justify-between gap-2">
              <p className="font-semibold text-foreground">{review.businesses?.name ?? "Fiche indisponible"}</p>
              <span className="text-xs text-muted-foreground shrink-0">{timeAgo(review.created_at)}</span>
            </div>
            <StarRating rating={review.rating} size={16} />
            {review.body && <p className="text-sm text-muted-foreground line-clamp-2 mt-1">{review.body}</p>}
          </div>
        </>;
        const rowClass = "w-full flex items-start gap-3 p-4 text-left";
        return <li key={review.id}>
          {review.businesses?.id ? (
            <Link to={`/business/${encodeURIComponent(review.businesses.id)}`} className={`${rowClass} hover:bg-accent/30 transition-colors`}>
              {content}
            </Link>
          ) : <div className={rowClass}>{content}</div>}
        </li>;
      })}
    </ul>
  );
}

export default function MyReviews() {
  const { user, loading } = useAuth();
  return (
    <main className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <div className="sticky top-0 z-20 bg-card border-b border-border flex items-center gap-3 px-4 py-3">
        <Link to="/profile" aria-label="Retour à votre profil"><ArrowLeft size={22} className="text-foreground" /></Link>
        <h1 className="font-heading text-lg font-bold text-foreground">Avis</h1>
      </div>
      {loading ? (
        <p role="status" className="text-center py-16 text-muted-foreground">Vérification de la connexion…</p>
      ) : user ? <ReviewHistory key={user.id} viewerId={user.id} /> : (
        <div className="text-center py-16 px-4 space-y-3">
          <p>Connectez-vous pour consulter vos avis.</p>
          <Button asChild><Link to="/auth?next=my-reviews">Se connecter</Link></Button>
        </div>
      )}
      <BottomNav />
    </main>
  );
}
