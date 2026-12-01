import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { topPlaces, type DirectoryPlace } from "@/lib/ownedDirectory";
import BottomNav from "@/components/BottomNav";
import { Button } from "@/components/ui/button";
import BusinessCard from "@/components/BusinessCard";
import Seo from "@/components/Seo";
import { Skeleton } from "@/components/ui/skeleton";
import { categoryNameFromEmbed, mapBusinessToCard } from "@/lib/business";
import SponsoredListings from "@/components/sponsored/SponsoredListings";
import { cityLabelFromSlug } from "@/lib/localSearch";
import { ownedMerchantUrl } from "@/lib/ownedRoutes";
import SearchBar from "@/components/SearchBar";
import DirectoryRecommendations from "@/components/recommendations/DirectoryRecommendations";
import { useRecommendedBusinesses } from "@/hooks/useRecommendedBusinesses";
type CityResult = { city: string; attempt: number; places: DirectoryPlace[] | null };
const noPlaces: DirectoryPlace[] = [];

const CityPage = () => {
  const { citySlug = "" } = useParams();
  const cityLabel = cityLabelFromSlug(citySlug);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<CityResult>();
  const current = result?.city === cityLabel && result.attempt === attempt ? result : undefined;
  const businesses = current?.places ?? noPlaces;
  const loading = !current;
  const error = current?.places === null;
  const categories = useMemo(() => [...new Map(businesses.flatMap(row => row.business_categories.map(
    ({ categories: category }) => [category.id, category] as const,
  ))).values()].slice(0, 12), [businesses]);
  const { recommended, loading: recLoading, retryUnavailable } = useRecommendedBusinesses({ city: cityLabel, limit: 4 });

  useEffect(() => {
    const controller = new AbortController();
    topPlaces(new URLSearchParams({ city: cityLabel }), 20, controller.signal)
      .then(places => {
        if (!controller.signal.aborted) setResult({ city: cityLabel, attempt, places });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ city: cityLabel, attempt, places: null });
      });
    return () => controller.abort();
  }, [cityLabel, attempt]);

  const title = `Meilleures entreprises à ${cityLabel} | QMaps`;
  const description = `Découvrez restaurants, services, boutiques et pros locaux à ${cityLabel} sur QMaps. Avis, photos et recommandations.`;

  return (
    <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <Seo
        title={title}
        description={description}
        canonicalPath={`/city/${citySlug}`}
        image={businesses[0]?.image_url || undefined}
        jsonLdId="city"
        jsonLd={{
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: title,
          description,
          about: { "@type": "City", name: cityLabel },
        }}
        noindex={!loading && !error && businesses.length === 0}
      />

      <header className="px-4 pt-6 pb-4">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Ville</p>
        <h1 className="font-heading text-3xl font-bold mt-1">{cityLabel}</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Les meilleurs commerces et pros à {cityLabel}.
        </p>
        <div className="mt-4"><SearchBar initialCity={cityLabel || ""} /></div>
        <Link to={"/search?" + new URLSearchParams({ city: cityLabel })}
          className="mt-2 inline-block text-sm text-primary underline">
          Parcourir toutes les fiches à {cityLabel}
        </Link>
      </header>

      <SponsoredListings placement="city" city={cityLabel} />

      {categories.length > 0 && (
        <section className="px-4 mb-4">
          <h2 className="font-heading text-sm font-bold mb-2">Catégories populaires</h2>
          <div className="flex flex-wrap gap-2">
            {categories.map((c) => (
              <Link
                key={c.id}
                to={`/city/${citySlug}/${c.slug}`}
                className="text-xs px-3 py-1.5 rounded-full bg-secondary text-secondary-foreground hover:bg-accent transition-colors"
              >
                {c.name}
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="px-4 space-y-3">
        <h2 className="font-heading text-lg font-bold">Mieux notés à {cityLabel}</h2>
        {loading ? (
          <div className="space-y-3">
            <Skeleton className="h-56 w-full" />
            <Skeleton className="h-56 w-full" />
          </div>
        ) : error ? (
          <div className="space-y-2">
            <p role="alert">Impossible de charger les commerces de cette ville.</p>
            <Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Réessayer de charger les commerces</Button>
          </div>
        ) : businesses.length === 0 ? (
          <div className="rounded-xl border border-border bg-card p-6 text-center">
            <p className="text-sm font-medium">Aucun commerce trouvé à {cityLabel}</p>
            <p className="text-xs text-muted-foreground mt-1">
              Soyez le premier à <Link to={ownedMerchantUrl} className="text-primary underline">ajouter une entreprise</Link>.
            </p>
          </div>
        ) : (
          businesses.map((b) => (
            <BusinessCard ownedDirectory
              key={b.id}
              business={mapBusinessToCard({ ...b, category_name: categoryNameFromEmbed(b) })}
            />
          ))
        )}
      </section>

      <div className="px-4 mt-6">
        <DirectoryRecommendations
          title={`Recommandé à ${cityLabel}`}
          subtitle="Commerces de l’annuaire QMAPS"

          items={recommended.map((r) => ({ business: r.business, reasonCodes: r.reasonCodes }))}
          loading={recLoading}
          onRetry={retryUnavailable}
        />
      </div>

      <BottomNav />
    </div>
  );
};

export default CityPage;
