import { lazy, Suspense, useState, useEffect, useMemo, type ReactNode } from "react";
import { useSearchParams, Link, Navigate, useLocation } from "react-router-dom";
import DirectoryBusinessCard from "@/components/DirectoryBusinessCard";
import SearchBar from "@/components/SearchBar";
import SearchFiltersSheet from "@/components/search/SearchFiltersSheet";
import CategoryPickerDialog from "@/components/search/CategoryPickerDialog";
import { SlidersHorizontal, X, LayoutGrid, FilePlus2, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { distanceMeters, getCurrentPosition, type Coordinates } from "@/lib/geo";
import { cityLabelFor, directorySearchLengthErrors } from "@/lib/localSearch";
import { ownedMerchantUrl } from "@/lib/ownedRoutes";
import { categoryNameFromEmbed, mapBusinessToCard } from "@/lib/business";
import Seo from "@/components/Seo";
import {
  SORT_OPTIONS,
  type SortOption,
  serviceFilters,
  normalizeSearchText,
  readPortableSearchFilters,
  readPortableSearchSort,
} from "@/lib/searchFilters";
import { useAllCategories, searchCategories } from "@/hooks/useAllCategories";
import { useDirectoryResults } from "@/hooks/useDirectoryResults";

const DirectoryMap = lazy(() => import("@/components/search/DirectoryMap").catch(() => ({
  default: () => <p role="alert">La carte est indisponible. Vous pouvez consulter les mêmes résultats dans Liste.</p>,
})));

export function SearchMapRoute() {
  const { search, hash } = useLocation();
  const params = new URLSearchParams(search);
  params.set("vue", "carte");
  return <Navigate replace to={{ pathname: "/search", search: "?" + params.toString(), hash }} />;
}

const Search = ({ footer, showProjectLink = true }: { footer?: ReactNode; showProjectLink?: boolean }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const onMap = searchParams.get("vue") === "carte";
  const query = searchParams.get("q") || "";
  const city = cityLabelFor(searchParams.get("city") || "");
  const lengthErrors = directorySearchLengthErrors(query, city);
  const invalidLength = Boolean(lengthErrors.query || lengthErrors.city);
  const services = useMemo(() => {
    const selected = searchParams.getAll("service");
    return serviceFilters.map(option => option.key).filter(key => selected.includes(key));
  }, [searchParams]);
  const selectedCategory = searchParams.get("category") || "";

  const [attempt, setAttempt] = useState(0);
  const [showFilters, setShowFilters] = useState(false);
  const [showCategoryPicker, setShowCategoryPicker] = useState(false);

  // Keep portable filter values in browser history, not location or device state.
  const { selectedPrice, minRating, openNow } = useMemo(() => readPortableSearchFilters(searchParams), [searchParams]);
  const portableSort = readPortableSearchSort(searchParams);
  const appliedResultFilters = useMemo(() => {
    // Forward only the canonical values shared by the controls and directory request.
    const params = new URLSearchParams();
    for (const price of selectedPrice) params.append("price", String(price));
    if (minRating) params.set("rating", String(minRating));
    if (openNow) params.set("open", "1");
    if (portableSort !== "recommended") params.set("sort", portableSort);
    for (const service of services) params.append("service", service);
    return params;
  }, [selectedPrice, minRating, openNow, portableSort, services]);
  const [radiusKm, setRadiusKm] = useState<number | null>(null);
  const [distanceSort, setDistanceSort] = useState(false);
  const [position, setPosition] = useState<Coordinates | null>(null);
  const sortBy: SortOption = portableSort === "recommended" && distanceSort && position ? "distance" : portableSort;
  const { categories, loading: categoriesLoading, error: categoryError, retry: retryCategories } = useAllCategories();
  const selectedCategoryInfo = categories.find(category => category.slug === selectedCategory);

  useEffect(() => {
    let active = true;
    getCurrentPosition().then(value => { if (active) setPosition(value); }).catch(() => {});
    return () => { active = false; };
  }, []);

  const needsCategories = !invalidLength && Boolean(selectedCategory || query.trim());
  const waitingCategories = needsCategories && categoriesLoading;
  const failedCategories = !invalidLength && Boolean(selectedCategory && categoryError);
  const missingCategory = !invalidLength && Boolean(selectedCategory) && !categoriesLoading && !categoryError && !selectedCategoryInfo;
  // Category aliases can enrich a text search, but cannot broaden an explicit filter.
  const textOnly = !invalidLength && Boolean(!selectedCategory && query.trim() && categoryError);
  const filters = useMemo(() => {
    if (invalidLength || waitingCategories || failedCategories || missingCategory) return null;
    const params = new URLSearchParams({ q: query.trim(), city });
    if (selectedCategory) params.set("category", selectedCategory);
    else if (query.trim() && !textOnly) {
      for (const category of searchCategories(categories, query, 4)) params.append("match", category.id);
    }
    appliedResultFilters.forEach((value, key) => params.append(key, value));
    params.set("sort", sortBy);
    if (position && (sortBy === "distance" || radiusKm !== null)) {
      params.set("lat", position.latitude.toFixed(3));
      params.set("lng", position.longitude.toFixed(3));
      if (radiusKm !== null) params.set("radius", String(radiusKm));
    }
    return params.toString();
  }, [invalidLength, waitingCategories, failedCategories, missingCategory, textOnly, categories, selectedCategory, query, city, sortBy,
      appliedResultFilters, position, radiusKm]);
  const page = useDirectoryResults(filters, attempt);
  const loading = waitingCategories || page.loading;
  const searchError = failedCategories || page.failed;
  const results = page.items.map(place => ({
    ...place,
    distance_meters: place.distance_meters ??
      (position ? distanceMeters(position, place.latitude, place.longitude) : undefined),
  }));

  const selectView = (map: boolean) => {
    const next = new URLSearchParams(searchParams);
    if (map) next.set("vue", "carte");
    else next.delete("vue");
    setSearchParams(next, { replace: true });
  };

  const selectSort = (sort: SortOption) => {
    setDistanceSort(sort === "distance");
    const next = new URLSearchParams(searchParams);
    if (sort === "recommended" || sort === "distance") next.delete("sort");
    else next.set("sort", sort);
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true });
  };

  const clearFilters = () => {
    setRadiusKm(null);
    const next = new URLSearchParams(searchParams);
    for (const key of ["category", "service", "price", "rating", "open"]) next.delete(key);
    setSearchParams(next, { replace: true });
  };

  const setPortableFilter = (key: "open" | "rating", value: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (value === null) next.delete(key);
    else next.set(key, value);
    setSearchParams(next, { replace: true });
  };

  const togglePrice = (price: number) => {
    const next = new URLSearchParams(searchParams);
    const values: number[] = [...selectedPrice];
    const updated = values.includes(price) ? values.filter(item => item !== price) : [...values, price];
    next.delete("price");
    for (const value of updated) next.append("price", String(value));
    setSearchParams(next, { replace: true });
  };

  const handleCategoryChange = (slug: string) => {
    const next = new URLSearchParams(searchParams);
    if (slug) next.set("category", slug);
    else next.delete("category");
    setSearchParams(next, { replace: true });
  };

  const toggleService = (key: string) => {
    const next = new URLSearchParams(searchParams);
    if (next.getAll("service").includes(key)) next.delete("service", key);
    else next.append("service", key);
    setSearchParams(next, { replace: true });
  };

  const activeFiltersCount =
    services.length +
    (selectedCategory ? 1 : 0) +
    (selectedPrice.length > 0 ? 1 : 0) +
    (minRating ? 1 : 0) +
    (openNow ? 1 : 0) +
    (radiusKm !== null ? 1 : 0);

  // Related suggestions for no-results state
  const relatedSuggestions = useMemo(() => {
    if (categoryError || !categories.length) return [];
    const seed = query || selectedCategory;
    if (!seed) return [];
    return searchCategories(categories, normalizeSearchText(seed), 6).filter(
      (c) => c.slug !== selectedCategory,
    );
  }, [categories, categoryError, query, selectedCategory]);

  const selectedCategoryName = selectedCategoryInfo?.name;

  return (
    <div className="min-h-screen bg-background pb-20 max-w-5xl mx-auto">
      <Seo
        title={query ? `Recherche : ${query} — QMaps` : "Recherche de commerces — QMaps"}
        description={
          query
            ? `Résultats pour « ${query} » sur QMaps.`
            : "Recherchez des commerces, restaurants et services locaux au Québec."
        }
        canonicalPath="/search"
        noindex
      />
      <div className="px-4 pt-4">
        <SearchBar
          initialValue={query}
          initialCity={city}
          initialCategory={selectedCategory}
          keepMapView={onMap}
          appliedResultFilters={appliedResultFilters}
          smart
          onOpenAllCategories={() => setShowCategoryPicker(true)}
        />

        {/* Action row */}
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <Button
            size="sm"
            variant={activeFiltersCount > 0 ? "default" : "outline"}
            className="rounded-full gap-1.5 text-xs"
            onClick={() => setShowFilters(true)}
          >
            <SlidersHorizontal size={14} />
            Filtres {activeFiltersCount > 0 && `(${activeFiltersCount})`}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="rounded-full gap-1.5 text-xs"
            onClick={() => setShowCategoryPicker(true)}
          >
            <LayoutGrid size={14} />
            Toutes les catégories
          </Button>

          {selectedCategoryName && (
            <button
              onClick={() => handleCategoryChange("")}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-medium bg-primary text-primary-foreground"
            >
              {selectedCategoryName}
              <X size={12} />
            </button>
          )}
        </div>

        <SearchFiltersSheet
          open={showFilters}
          onOpenChange={setShowFilters}
          categories={categories}
          selectedCategory={selectedCategory}
          selectedPrice={selectedPrice}
          minRating={minRating}
          services={services}
          onToggleService={toggleService}
          openNow={openNow}
          radiusKm={radiusKm}
          hasPosition={!!position}
          onCategoryChange={handleCategoryChange}
          onTogglePrice={togglePrice}
          onMinRatingChange={rating => setPortableFilter("rating", rating === null ? null : String(rating))}
          onOpenNowChange={enabled => setPortableFilter("open", enabled ? "1" : null)}
          onRadiusChange={setRadiusKm}
          onClearFilters={clearFilters}
        />

        <CategoryPickerDialog
          open={showCategoryPicker}
          onOpenChange={setShowCategoryPicker}
          onSelect={(slug) => handleCategoryChange(slug)}
        />

        {/* Results */}
        <div className="mt-4">
          <div className="flex items-center justify-between mb-3 gap-2">
            <p aria-live="polite" className="text-sm text-muted-foreground">
              {invalidLength ? "Corrigez la recherche ou la ville, puis sélectionnez Rechercher." : loading
                ? "Recherche..."
                : missingCategory ? "Catégorie indisponible"
                : searchError ? "Recherche indisponible" : `${results.length} ${results.length === 1
                  ? (onMap ? "résultat chargé" : "résultat affiché")
                  : (onMap ? "résultats chargés" : "résultats affichés")}${query ? ` pour "${query}"` : ""}${city ? ` à ${city}` : ""}`}
            </p>
            <select
              aria-label="Trier les résultats"
              value={sortBy}
              onChange={(e) => selectSort(e.target.value as SortOption)}
              className="text-xs bg-card border border-border rounded-full px-3 py-1.5 text-foreground"
            >
              {SORT_OPTIONS.filter(o => o.id !== "distance" || position).map((o) => (
                <option key={o.id} value={o.id}>{o.label}</option>
              ))}
            </select>
          </div>

          <div role="group" aria-label="Affichage des résultats" className="mb-3 flex gap-2">
            <Button type="button" size="sm" variant={onMap ? "outline" : "default"} aria-pressed={!onMap} onClick={() => selectView(false)}>Liste</Button>
            <Button type="button" size="sm" variant={onMap ? "default" : "outline"} aria-pressed={onMap} onClick={() => selectView(true)}>Carte</Button>
          </div>

          {textOnly && <p role="status" className="mb-3 text-sm text-muted-foreground">
            Catégories indisponibles. La recherche par texte reste active.
          </p>}

          {onMap && !loading && !searchError && results.length > 0 && (
            <Suspense fallback={<p role="status">Chargement de la carte…</p>}>
              <DirectoryMap places={page.items} />
            </Suspense>
          )}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {!onMap && results.map((b) => {
              const card = mapBusinessToCard({
                ...b,
                category_name: categoryNameFromEmbed(b, selectedCategoryName || "Commerce"),
              });
              // Results filtered for open now already use Québec business time,
              // not the timezone of the device displaying this card.
              return <DirectoryBusinessCard key={b.id} business={openNow ? { ...card, isOpen: true } : card} />;
            })}

            {searchError && <div role="alert" className="col-span-full rounded-xl border p-4">
              {page.sessionChanged ? "La recherche a expiré. Relancez-la pour obtenir des résultats à jour." : "Impossible de charger les résultats."}{" "}
              <Button variant="outline" onClick={() => {
                if (failedCategories) retryCategories();
                setAttempt(value => value + 1);
              }}>{page.sessionChanged ? "Relancer la recherche" : "Réessayer"}</Button>
            </div>}
            {missingCategory && <div className="col-span-full space-y-2 rounded-xl border p-4">
              <p role="alert">Cette catégorie n’est plus disponible.</p>
              <Button type="button" variant="outline" onClick={() => handleCategoryChange("")}>
                Retirer le filtre de catégorie
              </Button>
            </div>}
            {!invalidLength && !missingCategory && !loading && !searchError && !page.hasNext && !page.moreError && results.length === 0 && (
              <div className="col-span-full rounded-2xl border border-border bg-card p-6 space-y-5">
                <div className="text-center">
                  <p className="font-heading text-base font-semibold text-foreground">
                    Aucun résultat trouvé
                  </p>
                  <p className="text-sm text-muted-foreground mt-1">
                    {query
                      ? `Aucune entreprise ne correspond à « ${query} » pour l'instant.`
                      : "Aucun résultat avec ces filtres."}
                  </p>
                </div>

                {activeFiltersCount > 0 && (
                  <div className="flex justify-center">
                    <Button variant="outline" size="sm" onClick={clearFilters} className="rounded-full gap-1">
                      <X size={14} /> Effacer les filtres
                    </Button>
                  </div>
                )}

                {relatedSuggestions.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
                      Catégories suggérées
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {relatedSuggestions.map((c) => (
                        <button
                          key={c.id}
                          onClick={() => handleCategoryChange(c.slug)}
                          className="px-3 py-1.5 rounded-full text-xs font-medium border border-border bg-card hover:border-primary/40 hover:text-primary transition-colors"
                        >
                          {c.icon ? `${c.icon} ` : ""}
                          {c.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid sm:grid-cols-2 gap-2 pt-1">
                  {showProjectLink && <Link
                    to="/projects/new"
                    className="rounded-xl border border-border p-3 hover:border-primary/40 hover:bg-accent transition-colors flex items-start gap-2"
                  >
                    <FilePlus2 size={18} className="text-primary mt-0.5" />
                    <div>
                      <p className="text-sm font-semibold text-foreground">Démarrer un projet</p>
                      <p className="text-xs text-muted-foreground">Décrivez votre besoin, recevez des devis.</p>
                    </div>
                  </Link>}
                  <Link
                    to={ownedMerchantUrl}
                    className="rounded-xl border border-border p-3 hover:border-primary/40 hover:bg-accent transition-colors flex items-start gap-2"
                  >
                    <Store size={18} className="text-primary mt-0.5" />
                    <div>
                      <p className="text-sm font-semibold text-foreground">Enregistrer une entreprise</p>
                      <p className="text-xs text-muted-foreground">Soyez le premier {query ? `pour « ${query} »` : "dans cette catégorie"}.</p>
                    </div>
                  </Link>
                </div>
              </div>
            )}
          </div>
          {page.hasNext && results.length === 0 && !page.loadingMore && !page.moreError && (
            <p className="text-center text-sm text-muted-foreground">
              Aucun résultat dans cette page. D’autres fiches sont à vérifier.
            </p>
          )}
          {(page.hasNext || page.moreError) && (
            <div className="mt-4 space-y-2 text-center">
              {page.moreError && <p role="alert" className="text-sm text-muted-foreground">
                Impossible de charger la suite des résultats.
              </p>}
              <Button variant="outline" disabled={page.loadingMore} onClick={() => {
                if (page.hasNext) void page.loadMore();
                else setAttempt(value => value + 1);
              }}>
                {page.loadingMore ? "Chargement…" : !page.hasNext ? "Relancer la recherche"
                  : page.moreError ? "Réessayer de charger la suite" : "Voir plus de résultats"}
              </Button>
            </div>
          )}
        </div>
      </div>

      {footer}
    </div>
  );
};

export default Search;
