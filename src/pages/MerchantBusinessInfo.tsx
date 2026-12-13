import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import MerchantPageHeader from "@/components/merchant/layout/MerchantPageHeader";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ChevronRight, Clock, MapPin, Tag, Sparkles, BookOpen, List, CreditCard, PenLine, Camera, Utensils, CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { chooseMerchantBusiness, getSavedMerchantBusinessId, merchantBusinessPath, requestedMerchantBusinessId } from "@/lib/merchantSelection";

import EditCategoryModal from "@/components/merchant/info/EditCategoryModal";
import EditHoursModal from "@/components/merchant/info/EditHoursModal";
import EditAddressModal from "@/components/merchant/info/EditAddressModal";
import EditSpecialtiesModal from "@/components/merchant/info/EditSpecialtiesModal";
import EditHistoryModal from "@/components/merchant/info/EditHistoryModal";
import EditAmenitiesModal from "@/components/merchant/info/EditAmenitiesModal";
import EditBasicInfoModal from "@/components/merchant/info/EditBasicInfoModal";
import EditAttributesModal from "@/components/merchant/info/EditAttributesModal";
import EditSpecialHoursModal from "@/components/merchant/info/EditSpecialHoursModal";

const loadingBusiness = () => (
  <div className="min-h-screen flex items-center justify-center">
    <p role="status" className="text-muted-foreground">Chargement...</p>
  </div>
);

const unavailableBusiness = () => (
  <div className="min-h-screen bg-background max-w-lg mx-auto">
    <MerchantPageHeader title="Informations de l'entreprise" back="/merchant" />
    <p role="alert" className="p-8 text-center">Cette fiche n’est plus disponible dans vos informations.</p>
  </div>
);

const MerchantBusinessInfo = () => {
  const { user, loading } = useAuth();
  const [searchParams] = useSearchParams();
  const businessId = requestedMerchantBusinessId(searchParams);
  if (loading || !user) return loadingBusiness();
  if (businessId === null) return unavailableBusiness();
  return <MerchantBusinessInfoForOwner key={JSON.stringify([user.id, businessId])} user={user} businessId={businessId} />;
};

function MerchantBusinessInfoForOwner({ user, businessId }: { user: { id: string }; businessId?: string }) {
  const navigate = useNavigate();
  const cache = useQueryClient();
  const queryKey = ["classic-merchant-business-info", user.id, businessId];
  const ownership = useQuery({
    queryKey,
    networkMode: "always",
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      const query = supabase.from("businesses").select("*").eq("owner_user_id", user.id);
      const { data, error, status } = await (businessId ? query.eq("id", businessId) : query.order("name", { ascending: true }))
        .abortSignal(signal);
      if (error || !Array.isArray(data) || (status !== 200 && !(status === 206 && data.length > 0)) ||
        data.some(row => row?.owner_user_id !== user.id ||
          typeof row.id !== "string" || !row.id.trim() || typeof row.name !== "string" || !row.name.trim())) {
        throw new Error("Impossible de vérifier vos entreprises.");
      }
      return businessId
        ? data.find(row => row.id === businessId) ?? null
        : chooseMerchantBusiness(data, getSavedMerchantBusinessId(user.id));
    },
  });

  // Modal states
  const [showCategory, setShowCategory] = useState(false);
  const [showHours, setShowHours] = useState(false);
  const [showAddress, setShowAddress] = useState(false);
  const [showSpecialties, setShowSpecialties] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showAmenities, setShowAmenities] = useState(false);
  const [showBasicInfo, setShowBasicInfo] = useState(false);
  const [showAttributes, setShowAttributes] = useState(false);
  const [showSpecialHours, setShowSpecialHours] = useState(false);

  const fetchBusiness = async () => {
    // A receipt from an editor that has closed must not fetch for a former account.
    await cache.invalidateQueries({ queryKey, exact: true, refetchType: "active" });
  };

  if (ownership.isPending) return loadingBusiness();
  if (ownership.isError) return (
    <div className="min-h-screen bg-background max-w-lg mx-auto">
      <MerchantPageHeader title="Informations de l'entreprise" back="/merchant" />
      <div className="flex flex-col items-center gap-4 p-8 text-center">
        <p role="alert">Impossible de vérifier vos entreprises.</p>
        <Button type="button" variant="outline" disabled={ownership.isFetching}
          onClick={() => void ownership.refetch({ cancelRefetch: false })}>Réessayer</Button>
      </div>
    </div>
  );
  const business = ownership.data;
  if (!business && businessId) return unavailableBusiness();
  if (!business) return <div className="min-h-screen flex items-center justify-center"><p className="text-muted-foreground">Aucune entreprise trouvée.</p></div>;

  const specialCount = Object.keys(((business).special_hours as Record<string, unknown>) ?? {}).length;
  const sections = [
    { label: "Informations de base", icon: PenLine, value: `${business.name} · ${business.phone || ""}`, onClick: () => setShowBasicInfo(true) },
    { label: "Catégories", icon: Tag, value: "Gérer les catégories", onClick: () => setShowCategory(true) },
    { label: "Heures d'ouverture", icon: Clock, value: business.hours || "Non définies", onClick: () => setShowHours(true) },
    { label: "Heures spéciales", icon: CalendarDays, value: specialCount > 0 ? `${specialCount} date(s) configurée(s)` : "Gérer les jours fériés", onClick: () => setShowSpecialHours(true) },
    { label: "Adresse", icon: MapPin, value: `${business.address}, ${business.city}`, onClick: () => setShowAddress(true) },
    { label: "Photos", icon: Camera, value: `${(business.photos || []).length} photo(s)`, onClick: () => navigate(merchantBusinessPath("/merchant/photos", business.id)) },
    { label: "Menu", icon: Utensils, value: "Gérer les articles du menu", onClick: () => navigate(merchantBusinessPath("/merchant/menu", business.id)) },
    { label: "Spécialités", icon: Sparkles, value: business.description?.substring(0, 40) || "Ajouter", onClick: () => setShowSpecialties(true) },
    { label: "Historique", icon: BookOpen, value: "Modifier l'historique", onClick: () => setShowHistory(true) },
    { label: "Commodités et plus", icon: List, value: `${business.amenities?.length || 0} options`, onClick: () => setShowAmenities(true) },
    { label: "Paiements, langues, accessibilité", icon: CreditCard, value: `${((business).payment_methods?.length || 0) + ((business).languages?.length || 0) + ((business).accessibility?.length || 0)} options`, onClick: () => setShowAttributes(true) },
  ];

  return (
    <div className="min-h-screen bg-background max-w-lg mx-auto pb-12">
      <MerchantPageHeader title="Informations de l'entreprise" back="/merchant" />

      <div className="px-4 pt-6">
        <h2 className="font-heading text-xl font-bold text-foreground mb-1">{business.name}</h2>
        <p className="text-sm text-muted-foreground mb-6">{business.address}, {business.city}, {business.region}</p>

        <div className="space-y-1">
          {sections.map((s, i) => (
            <button
              key={i}
              onClick={s.onClick}
              className="w-full flex items-center gap-3 p-3 rounded-lg hover:bg-muted/50 transition-colors text-left"
            >
              <s.icon size={18} className="text-muted-foreground shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-foreground">{s.label}</p>
                <p className="text-xs text-muted-foreground truncate">{s.value}</p>
              </div>
              <ChevronRight size={16} className="text-muted-foreground shrink-0" />
            </button>
          ))}
        </div>
      </div>

      {/* Modals */}
      <EditCategoryModal open={showCategory} onClose={() => setShowCategory(false)} business={business} onSaved={fetchBusiness} />
      <EditHoursModal open={showHours} onClose={() => setShowHours(false)} business={business} onSaved={fetchBusiness} />
      <EditAddressModal open={showAddress} onClose={() => setShowAddress(false)} business={business} onSaved={fetchBusiness} />
      <EditSpecialtiesModal open={showSpecialties} onClose={() => setShowSpecialties(false)} business={business} onSaved={fetchBusiness} />
      <EditHistoryModal open={showHistory} onClose={() => setShowHistory(false)} business={business} onSaved={fetchBusiness} />
      <EditAmenitiesModal open={showAmenities} onClose={() => setShowAmenities(false)} business={business} onSaved={fetchBusiness} />
      <EditBasicInfoModal open={showBasicInfo} onClose={() => setShowBasicInfo(false)} business={business} onSaved={fetchBusiness} />
      <EditAttributesModal open={showAttributes} onClose={() => setShowAttributes(false)} business={business} onSaved={fetchBusiness} />
      <EditSpecialHoursModal open={showSpecialHours} onClose={() => setShowSpecialHours(false)} business={business} onSaved={fetchBusiness} />
    </div>
  );
}

export default MerchantBusinessInfo;
