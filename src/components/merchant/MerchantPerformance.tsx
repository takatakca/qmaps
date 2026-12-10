import { Link } from "react-router-dom";
import AnalyticsCards from "@/components/merchant/AnalyticsCards";
import { useAuth } from "@/hooks/useAuth";
import type { Tables } from "@/integrations/supabase/types";

interface Props {
  business: Tables<"businesses">;
}

const MerchantPerformance = ({ business }: Props) => {
  const { user, loading } = useAuth();
  if (loading) return <p role="status" className="text-sm text-muted-foreground">Vérification de la fiche…</p>;
  if (!user || business.owner_user_id !== user.id) {
    return <p role="status" className="text-sm text-muted-foreground">Cette fiche n’est pas accessible à votre compte.</p>;
  }

  return (
    <section className="space-y-4" aria-labelledby="merchant-performance-heading">
      <div className="space-y-2">
        <h2 id="merchant-performance-heading" className="font-heading text-lg font-semibold text-foreground">
          Statistiques de {business.name}
        </h2>
        <p className="text-sm text-muted-foreground">
          Cet onglet présente les événements enregistrés pour cette fiche. Il ne mesure pas les impressions,
          les prospects qualifiés ni les résultats des concurrents, et ne fournit pas de projections publicitaires.
        </p>
      </div>
      <AnalyticsCards businessId={business.id} />
      <Link className="inline-block text-sm font-medium text-primary underline" to={{
        pathname: "/merchant/analytics",
        search: `?${new URLSearchParams({ fiche: business.id })}`,
      }}>
        Voir le détail des statistiques
      </Link>
    </section>
  );
};

export default MerchantPerformance;
