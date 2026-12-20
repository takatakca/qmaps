import PublicOwnedListing from "@/components/business/PublicOwnedListing";
import { businessWebsite } from "@/lib/businessWebsite";
import { classicClaimSignIn, wantsClassicClaimResume } from "@/lib/clientAuthDestination";
import { getCategoryImage } from "@/lib/categoryImages";
import { fetchReviewsWithAuthors } from "@/lib/reviewsWithAuthors";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { useState, useCallback, useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import BottomNav from "@/components/BottomNav";
import { highlights } from "@/lib/profileHighlights";
import { publicContentUrl } from "@/lib/businessContent";
import GuestRequests from "@/components/business/GuestRequests";
import BusinessContentFeed from "@/components/business/BusinessContentFeed";
import BusinessHero from "@/components/business/BusinessHero";
import BusinessActions from "@/components/business/BusinessActions";
import BusinessMenuTab from "@/components/business/BusinessMenuTab";
import BusinessAskTab from "@/components/business/BusinessAskTab";
import BusinessInfoTab from "@/components/business/BusinessInfoTab";
import BusinessReviewsTab from "@/components/business/BusinessReviewsTab";
import BusinessVibeSection from "@/components/business/BusinessVibeSection";
import ListingMedia from "@/components/media/ListingMedia";
import BusinessNearbySection from "@/components/business/BusinessNearbySection";
import BusinessTrustBadges from "@/components/business/BusinessTrustBadges";
import ClaimBusinessModal from "@/components/business/ClaimBusinessModal";
import SimilarBusinessesSection from "@/components/recommendations/SimilarBusinessesSection";
import ReportButton from "@/components/reports/ReportButton";
import { Button } from "@/components/ui/button";
import { ShieldCheck } from "lucide-react";
import { trackBusinessEvent } from "@/lib/analytics";
import { trackRecommendationEvent } from "@/hooks/useRecommendationEvents";
import Seo from "@/components/Seo";
import { slugify } from "@/lib/seo";
import { isBusinessOpenNow } from "@/lib/searchFilters";
import { readBusinessStatus } from "@/lib/businessStatus";
import { categoryNameFromEmbed } from "@/lib/business";
import { exampleListingTitle } from "@/lib/exampleListing";
import { wantsOwnedListing } from "@/lib/ownedRoutes";
import type { Tables } from "@/integrations/supabase/types";

const tabs = ["Menu", "Demander", "Info", "Avis"] as const;
type Tab = typeof tabs[number];

const BusinessDetail = () => {
  const { id } = useParams();
  const [params] = useSearchParams();
  // Catalogue links keep their source across reloads and new tabs. A missing
  // or withdrawn QMAPS listing must not be replaced by a legacy copy.
  if (id && wantsOwnedListing(params)) return <PublicOwnedListing key={id} id={id} footer={<BottomNav />} />;
  return <LegacyBusinessDetail />;
};

const LegacyBusinessDetail = () => {
  const { id } = useParams();
  const { user } = useAuth();
  return <Listing key={id + (user?.id ?? "")} />;
};

const Listing = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [record, setBusiness] = useState<Tables<"businesses"> | null>(null);
  const exampleTitle = record ? exampleListingTitle(record) : undefined;
  const business = record && exampleTitle ? { ...record, name: exampleTitle } : record;
  const [reviews, setReviews] = useState<(Tables<"reviews"> & { profiles?: { display_name: string | null } })[]>([]);
  const [loading, setLoading] = useState(true);
  const [params, setParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<Tab>(params.get("tab") === "reviews" ? "Avis" : "Menu");
  const [userName, setUserName] = useState<string | null>(null);
  const [claimOpen, setClaimOpen] = useState(false);

  const request = useRef<symbol | null>(null);
  const [loadError, setLoadError] = useState(false);
  const fetchData = useCallback(async () => {
    const current = Symbol();
    request.current = current;
    setLoadError(false);
    try {
      if (!id) return;
      const [{ data: biz, error }, revs] = await Promise.all([
        supabase.from("businesses").select("*, business_categories(categories(name))").eq("id", id).maybeSingle(),
        fetchReviewsWithAuthors(id),
      ]);
      if (current !== request.current) return;
      if (error) throw error;
      setBusiness(biz);
      setReviews((revs) || []);

      if (user) {
        const { data: profile } = await supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle();
        if (current === request.current) setUserName(profile?.display_name || null);
      }
    } catch {
      if (request.current === current) setLoadError(true);
    } finally {
      if (request.current === current) setLoading(false);
    }
  }, [id, user]);

  useEffect(() => {
    setLoading(true);
    setUserName(null);
    void fetchData();
    return () => { request.current = null; };
  }, [fetchData]);

  useEffect(() => { setActiveTab(params.get("tab") === "reviews" ? "Avis" : "Menu"); }, [params, id]);

  // Track profile view once per business id
  useEffect(() => {
    if (id) trackBusinessEvent(id, "profile_view", { source: "business_detail" });
  }, [id]);

  // Phase 9D — recommendation signal: business_view
  useEffect(() => {
    if (business?.id) {
      trackRecommendationEvent({
        business_id: business.id,
        event_type: "business_view",
        source: "business_detail",
        city: business.city ?? null,
      });
    }
  }, [business?.id, business?.city]);

  const exactClaimListing = Boolean(id && business?.id === id);
  const canRequestClaim = Boolean(business && exactClaimListing && business.is_active
    && !exampleTitle && !business.is_claimed && (!user || business.owner_user_id !== user.id));

  useEffect(() => {
    if (!user?.id || loading || loadError || !exactClaimListing || !wantsClassicClaimResume(params)) return;
    // The return marker has no authority. Open only after the original listing
    // was freshly loaded and remains eligible for the authenticated applicant.
    if (canRequestClaim) setClaimOpen(true);
    const remaining = new URLSearchParams(params);
    remaining.delete("revendiquer");
    setParams(remaining, { replace: true });
  }, [user?.id, loading, loadError, exactClaimListing, params, setParams, canRequestClaim]);

  if (loading) {
    return (
      <div className="min-h-screen bg-background max-w-lg mx-auto">
        {/* Skeleton */}
        <div className="w-full h-72 bg-muted animate-pulse" />
        <div className="px-4 pt-4 space-y-3">
          <div className="h-5 w-32 bg-muted rounded animate-pulse" />
          <div className="h-4 w-48 bg-muted rounded animate-pulse" />
          <div className="h-10 w-full bg-muted rounded-full animate-pulse mt-4" />
        </div>
        <BottomNav />
      </div>
    );
  }

  if (!business && id && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
    return <PublicOwnedListing id={id} legacyUnavailable={loadError} retryLegacy={fetchData} footer={<BottomNav />} />;
  }

  if (loadError || !business) {
    return <main className="mx-auto max-w-lg px-4 py-10">
      <h1 className="mb-3 text-xl font-bold">{loadError ? "Impossible de charger la fiche" : "Commerce introuvable"}</h1>
      {loadError && <Button onClick={fetchData}>Réessayer</Button>}
      <Button variant="link" onClick={() => navigate("/search")}>Retour à la recherche</Button>
      <BottomNav />
    </main>;
  }

  const openClaim = () => {
    if (!canRequestClaim) return;
    if (!user) navigate(classicClaimSignIn(business.id));
    else setClaimOpen(true);
  };
  const website = businessWebsite(business.website);
  const publicDescription = exactClaimListing && business.is_active === true && !exampleTitle
    ? business.description?.trim() : undefined;
  const seoTitle = `${business.name}${business.city ? ` · ${business.city}` : ""} | QMaps`;
  const seoDescription = (business.description?.trim()
    ? business.description
    : `${business.name}${business.city ? ` à ${business.city}` : ""}. ${business.reviews_count} avis · note ${Number(business.avg_rating).toFixed(1)}/5 sur QMaps.`).slice(0, 200);
  const localBusinessJsonLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    name: business.name,
    image: business.image_url || undefined,
    telephone: business.phone || undefined,
    url: website || `${typeof window !== "undefined" ? window.location.origin : ""}/business/${business.id}`,
    address: {
      "@type": "PostalAddress",
      streetAddress: business.address,
      addressLocality: business.city,
      addressRegion: business.region,
      postalCode: business.postal_code,
      addressCountry: business.country,
    },
    geo: business.latitude && business.longitude ? {
      "@type": "GeoCoordinates",
      latitude: business.latitude,
      longitude: business.longitude,
    } : undefined,
    aggregateRating: business.reviews_count > 0 ? {
      "@type": "AggregateRating",
      ratingValue: Number(business.avg_rating),
      reviewCount: business.reviews_count,
    } : undefined,
  };

  return (
    <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <Seo
        title={seoTitle}
        description={seoDescription}
        canonicalPath={`/business/${business.id}`}
        image={business.image_url || undefined}
        type="profile"
        jsonLdId="local-business"
        jsonLd={exampleTitle ? undefined : localBusinessJsonLd}
      />
      {/* Hero */}
      <BusinessHero
        name={business.name}
        example={Boolean(exampleTitle)}
        imageUrl={business.image_url || getCategoryImage(categoryNameFromEmbed(business, ""), business.name)}
        avgRating={Number(business.avg_rating)}
        reviewsCount={business.reviews_count}
        isClaimed={business.is_claimed}
        photosCount={(business.photos || []).length}
        businessId={business.id}
        city={business.city}
      />
      {/* hidden link kept for SSR-friendly category link */}
      {business.city && (
        <link rel="alternate" data-city-slug={slugify(business.city)} />
      )}

      {/* Actions */}
      <BusinessActions
        businessId={business.id}
        priceLevel={business.price_level}
        categoryName={categoryNameFromEmbed(business, "Commerce")}
        isOpen={isBusinessOpenNow(business)}
        hours={business.hours}
        website={website}
        phone={business.phone}
        onWriteReview={() => { if (!user) navigate("/auth"); else setActiveTab("Avis"); }}
        onViewHours={() => {
          setActiveTab("Info");
          setTimeout(() => {
            document.getElementById("business-hours")?.scrollIntoView({ behavior: "smooth", block: "start" });
          }, 50);
        }}
      />

      {publicDescription && (
        <section className="mx-4 mt-4 space-y-2 rounded-xl border p-4" aria-label="À propos du commerce">
          <h2 className="font-heading font-semibold">À propos du commerce</h2>
          <p className="whitespace-pre-line break-words">{publicDescription}</p>
        </section>
      )}

      {(business.logo_url || business.business_history || business.founding_year || business.profile_highlights?.length > 0) &&
        <section className="mx-4 mt-4 space-y-2 rounded-xl border p-4">
          <h2 className="font-heading font-semibold">Du propriétaire</h2>
          {publicContentUrl(business.logo_url) && <img src={publicContentUrl(business.logo_url)} alt={`Logo de ${business.name}`} className="h-14 max-w-full object-contain" />}
          {business.founding_year && <p>En activité depuis {business.founding_year}</p>}
          {business.business_history && <p className="whitespace-pre-line break-words">{business.business_history}</p>}
          {!!business.profile_highlights?.length && <ul className="flex flex-wrap gap-2">{business.profile_highlights.filter(id=>Object.prototype.hasOwnProperty.call(highlights,id)).map(id =>
            <li className="rounded-full border px-2 py-1 text-xs" key={id}>{highlights[id]}</li>)}</ul>}
        </section>}
      <BusinessContentFeed key={"feed-" + business.id} businessId={business.id} />
      <GuestRequests key={"guest-" + business.id} businessId={business.id} />
      <BusinessTrustBadges business={business} />

      {canRequestClaim && (
        <div className="mx-4 mt-3 p-3 rounded-xl border border-border bg-secondary/40 flex items-center justify-between gap-2">
          <div className="text-xs">
            <p className="font-semibold text-foreground">Vous êtes le propriétaire?</p>
            <p className="text-muted-foreground">Revendiquez ce commerce pour le gérer.</p>
          </div>
          <Button size="sm" variant="outline" className="gap-1 shrink-0" onClick={openClaim}>
            <ShieldCheck size={14} /> Revendiquer
          </Button>
        </div>
      )}

      {/* Tabs */}
      <div className="sticky top-0 z-30 bg-background border-b border-border mt-2">
        <div className="flex">
          {tabs.map((tab) => (
            <button
              key={tab}
              onClick={() => {
                setActiveTab(tab);
                if (tab === "Menu" && business?.id) {
                  trackBusinessEvent(business.id, "menu_view", { source: "business_detail" });
                }
              }}
              className={`flex-1 py-3 text-sm font-semibold text-center transition-colors relative ${
                activeTab === tab ? "text-primary" : "text-muted-foreground"
              }`}
            >
              {tab}
              {activeTab === tab && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary" />
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Tab content */}
      <div className="px-4 pt-4">
        {activeTab === "Menu" && <BusinessMenuTab businessId={business.id} />}
        {activeTab === "Demander" && (
          <BusinessAskTab businessName={business.name} businessId={business.id} merchantId={business.owner_user_id} />
        )}
        {activeTab === "Info" && (
          <BusinessInfoTab
            hours={business.hours}
            hoursJson={(business).hours_json}
            specialHours={(business).special_hours}
            isOpen={isBusinessOpenNow(business)}
            status={readBusinessStatus(business)}
            website={website}
            phone={business.phone}
            address={business.address}
            city={business.city}
            region={business.region}
            postalCode={business.postal_code}
            amenities={business.amenities}
            attributes={(business).attributes}
            paymentMethods={(business).payment_methods}
            languages={(business).languages}
            accessibility={(business).accessibility}
            latitude={business.latitude}
            longitude={business.longitude}
          />
        )}
        {activeTab === "Avis" && (
          <BusinessReviewsTab
            businessId={business.id}
            reviews={reviews}
            avgRating={Number(business.avg_rating)}
            reviewsCount={business.reviews_count}
            userId={user?.id || null}
            userName={userName}
            onReviewSubmitted={fetchData}
            onNavigateAuth={() => navigate("/auth")}
          />
        )}
      </div>

      {/* Vibe section or photo empty-state */}
      {(business.photos || []).length > 0 ? (
        <div id="business-photos"><BusinessVibeSection photos={business.photos || []} amenities={business.amenities} /></div>
      ) : (
        <div className="px-4 py-6 border-t border-border bg-secondary/30 text-center">
          <p className="text-sm font-medium text-foreground">Aucune photo du propriétaire pour le moment</p>
          {user && business.owner_user_id === user.id ? (
            <>
              <p className="text-xs text-muted-foreground mt-1">Mettez en valeur votre commerce avec quelques photos.</p>
              <button
                onClick={() => navigate("/merchant/photos")}
                className="mt-3 inline-flex items-center justify-center px-4 py-2 rounded-full bg-primary text-primary-foreground text-sm font-semibold"
              >
                Ajouter des photos
              </button>
            </>
          ) : (
            <p className="text-xs text-muted-foreground mt-1">
              Vous êtes le propriétaire? Ajoutez des photos depuis votre portail marchand.
            </p>
          )}
        </div>
      )}

      <ListingMedia key={"media-" + business.id} businessId={business.id} />

      {/* Similar businesses (Phase 9F) */}
      <SimilarBusinessesSection businessId={business.id} />

      {/* Nearby */}
      <BusinessNearbySection currentBusinessId={business.id} city={business.city}
        onClaim={canRequestClaim ? openClaim : undefined} />

      {/* Report listing */}
      <div id="report-business" className="px-4 mt-4 flex justify-center">
        <ReportButton targetType="business" targetId={business.id} variant="ghost" />
      </div>

      <BottomNav />

      {canRequestClaim && (
        <ClaimBusinessModal
          businessId={business.id}
          businessName={business.name}
          open={claimOpen}
          onOpenChange={setClaimOpen}
        />
      )}
    </div>
  );
};

export default BusinessDetail;
