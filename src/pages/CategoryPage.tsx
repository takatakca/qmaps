import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useDirectoryResults } from "@/hooks/useDirectoryResults";
import { Button } from "@/components/ui/button";
import { useAllCategories } from "@/hooks/useAllCategories";
import BottomNav from "@/components/BottomNav";
import BusinessCard from "@/components/BusinessCard";
import Seo from "@/components/Seo";
import { Skeleton } from "@/components/ui/skeleton";
import { mapBusinessToCard } from "@/lib/business";
import SponsoredListings from "@/components/sponsored/SponsoredListings";
import { cityLabelFromSlug } from "@/lib/localSearch";
import { ownedMerchantUrl } from "@/lib/ownedRoutes";
import SearchBar from "@/components/SearchBar";
import DirectoryRecommendations from "@/components/recommendations/DirectoryRecommendations";
import { useRecommendedBusinesses } from "@/hooks/useRecommendedBusinesses";

const CategoryPage = () => {
  const { categorySlug = "", citySlug } = useParams();
  const cityLabel = citySlug ? cityLabelFromSlug(citySlug) : null;

  const catalogue = useAllCategories();
  const category = catalogue.categories.find(item => item.slug === categorySlug);
  const [attempt, setAttempt] = useState(0);
  const filters = category && !catalogue.error ? new URLSearchParams({
    category: category.slug,
    ...(cityLabel ? { city: cityLabel } : {}),
    sort: "rating",
  }).toString() : null;
  const page = useDirectoryResults(filters, attempt);
  const businesses = page.items;
  const loading = !catalogue.error && (catalogue.loading || page.loading);
  const unavailable = catalogue.error || page.failed;
  const retry = () => setAttempt(value => value + 1);
  const { recommended, loading: recLoading, retryUnavailable } = useRecommendedBusinesses({
    city: cityLabel,
    category: categorySlug,
    limit: 4,
  });

  const heading = category?.name || categorySlug;
  const title = cityLabel
    ? `Meilleurs ${heading} à ${cityLabel} | QMaps`
    : `Meilleurs ${heading} près de chez vous | QMaps`;
  const description = cityLabel
    ? `Trouvez les meilleurs ${heading} à ${cityLabel}. Avis, photos et recommandations locales sur QMaps.`
    : `Trouvez les meilleurs ${heading} avec avis, photos et recommandations locales sur QMaps.`;
  const canonical = cityLabel ? `/city/${citySlug}/${categorySlug}` : `/c/${categorySlug}`;

  return (
    <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <Seo
        title={category ? title : `Catégorie introuvable | QMaps`}
        description={category ? description : `Cette catégorie n'existe pas sur QMaps.`}
        canonicalPath={canonical}
        image={businesses[0]?.image_url || undefined}
        noindex={!loading && !unavailable && (!category || (businesses.length === 0 && !page.hasNext))}
        jsonLdId="category"
        jsonLd={category ? {
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: title,
          description,
        } : undefined}
      />

      <header className="px-4 pt-6 pb-4">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
          {cityLabel ? (
            <Link to={`/city/${citySlug}`} className="hover:text-foreground">
              {cityLabel} · Catégorie
            </Link>
          ) : "Catégorie"}
        </p>
        <h1 className="font-heading text-3xl font-bold mt-1">{heading}</h1>
        <p className="text-sm text-muted-foreground mt-1">
          {cityLabel
            ? `Les meilleurs ${heading} à ${cityLabel}.`
            : `Découvrez les meilleurs ${heading} sur QMaps.`}
        </p>
        {cityLabel && category && (
          <Link to={`/c/${categorySlug}`} className="text-xs text-primary underline mt-2 inline-block">
            Voir cette catégorie partout au Québec →
          </Link>
        )}
        <div className="mt-4"><SearchBar initialCity={cityLabel || ""}
          initialCategory={!catalogue.loading && !catalogue.error ? category?.slug : undefined} /></div>
      </header>

      {category && (
        <SponsoredListings
          placement="category"
          city={cityLabel || undefined}
          categoryId={category.id}
        />
      )}

      <section className="px-4 space-y-3" aria-label="Résultats de cette catégorie">
        {loading ? (
          <div className="space-y-3">
            <Skeleton className="h-56 w-full" />
            <Skeleton className="h-56 w-full" />
          </div>
        ) : unavailable ? (
          <div className="space-y-2">
            <p role="alert">{page.sessionChanged
              ? "La recherche a expiré. Relancez-la pour obtenir les résultats de cette catégorie."
              : "Impossible de charger cette catégorie pour le moment."}</p>
            {catalogue.error
              ? <Button variant="outline" onClick={catalogue.retry}>Recharger les catégories</Button>
              : <Button variant="outline" onClick={retry}>Relancer la recherche</Button>}
          </div>
        ) : !category ? (
          <div className="rounded-xl border border-border bg-card p-6 text-center">
            <p className="text-sm font-medium">Catégorie introuvable</p>
            <Link to="/" className="text-xs text-primary underline mt-2 inline-block">
              Retour à l'accueil
            </Link>
          </div>
        ) : businesses.length === 0 && !page.hasNext && !page.moreError ? (
          <div className="rounded-xl border border-border bg-card p-6 text-center">
            <p className="text-sm font-medium">
              Aucune entreprise classée dans {heading}{cityLabel ? ` à ${cityLabel}` : ""}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              <Link to={ownedMerchantUrl} className="text-primary underline">
                Ajouter une entreprise
              </Link>
            </p>
            <Link
              to={cityLabel ? "/search?" + new URLSearchParams({ city: cityLabel }) : "/search"}
              className="mt-2 inline-block text-xs text-primary underline"
            >
              Chercher un commerce par nom
            </Link>
          </div>
        ) : (
          businesses.map((b) => (
            <BusinessCard ownedDirectory
              key={b.id}
              business={mapBusinessToCard({ ...b, category_name: category.name })}
            />
          ))
        )}
        {category && !loading && !unavailable && (page.hasNext || page.moreError) && (
          <div className="space-y-2 text-center">
            {businesses.length === 0 && !page.loadingMore && !page.moreError && (
              <p role="status" className="text-sm text-muted-foreground">Aucune fiche sur cette page. D’autres résultats sont disponibles.</p>
            )}
            {page.moreError && <p role="alert" className="text-sm">Impossible de charger la suite des résultats.</p>}
            <Button variant="outline" disabled={page.loadingMore} onClick={() => {
              if (page.hasNext) void page.loadMore();
              else retry();
            }}>
              {page.loadingMore ? "Chargement…" : !page.hasNext ? "Relancer la recherche"
                : page.moreError ? "Réessayer de charger la suite" : "Voir plus de résultats"}
            </Button>
          </div>
        )}
      </section>

      {category && (
        <div className="px-4 mt-6">
          <DirectoryRecommendations
            title={`Recommandé dans ${category.name}`}
            subtitle="Commerces de l’annuaire QMAPS"

            items={recommended.map((r) => ({ business: r.business, reasonCodes: r.reasonCodes }))}
            loading={recLoading}
            onRetry={retryUnavailable}
          />
        </div>
      )}

      <BottomNav />
    </div>
  );
};

export default CategoryPage;
