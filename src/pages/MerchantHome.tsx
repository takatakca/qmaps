import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { chooseMerchantBusiness, getSavedMerchantBusinessId } from "@/lib/merchantSelection";
import MerchantBottomNav from "@/components/MerchantBottomNav";
import HomeHeader from "@/components/merchant/home/HomeHeader";
import RemindersSection from "@/components/merchant/home/RemindersSection";
import AdPreviewSection from "@/components/merchant/home/AdPreviewSection";
import UpgradePromoSection from "@/components/merchant/home/UpgradePromoSection";
import QuickQuestionSection from "@/components/merchant/home/QuickQuestionSection";
import InsightsSection from "@/components/merchant/home/InsightsSection";
import CompetitorSection from "@/components/merchant/home/CompetitorSection";
import EnhanceSection from "@/components/merchant/home/EnhanceSection";
import CompletenessCard from "@/components/merchant/CompletenessCard";
import AnalyticsCards from "@/components/merchant/AnalyticsCards";
import type { MenuItem } from "@/lib/menuItems";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Tables } from "@/integrations/supabase/types";
import type { User } from "@supabase/supabase-js";

type Catalogue = { status: "loading" } | { status: "failed" } | { status: "empty" } | {
  status: "ready";
  business: Tables<"businesses">;
  displayName: string;
  menuItems: MenuItem[] | null;
};

const loadingCatalogue = () => (
  <div className="min-h-screen bg-background flex items-center justify-center">
    <p role="status" className="text-muted-foreground">Chargement...</p>
  </div>
);

const MerchantHome = () => {
  const { user, loading: authLoading } = useAuth();
  if (authLoading || !user) return loadingCatalogue();
  // Never show the former account's successful read in the new account's
  // first render, even before React runs effect cleanup.
  return <MerchantHomeCatalogue key={user.id} user={user} />;
};

function MerchantHomeCatalogue({ user }: { user: Pick<User, "id" | "email"> }) {
  const navigate = useNavigate();
  const [catalogue, setCatalogue] = useState<Catalogue>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    const fetchData = async () => {
      try {
        const { data: owned, error } = await supabase.from("businesses").select("*").eq("owner_user_id", user.id)
          .order("name", { ascending: true }).abortSignal(signal);
        if (signal.aborted) return;
        if (error || !Array.isArray(owned) || owned.some(row => row?.owner_user_id !== user.id ||
            typeof row.id !== "string" || !row.id.trim() || typeof row.name !== "string" || !row.name.trim())) {
          setCatalogue({ status: "failed" });
          return;
        }
        const business = chooseMerchantBusiness(owned, getSavedMerchantBusinessId(user.id));
        if (!business) {
          setCatalogue({ status: "empty" });
          return;
        }

        const [profile, menu] = await Promise.allSettled([
          supabase.from("profiles").select("display_name").eq("id", user.id).abortSignal(signal).maybeSingle(),
          supabase.from("business_menu_items").select("id,business_id,name,is_available")
            .eq("business_id", business.id).eq("is_available", true).abortSignal(signal),
        ]);
        if (signal.aborted) return;
        const displayName = profile.status === "fulfilled" && !profile.value.error ? profile.value.data?.display_name : null;
        const menuItems = menu.status === "fulfilled" && !menu.value.error && Array.isArray(menu.value.data) &&
          menu.value.data.every(row => row?.business_id === business.id && typeof row.name === "string" &&
            typeof row.is_available === "boolean") ? menu.value.data : null;
        setCatalogue({ status: "ready", business,
          displayName: displayName || user.email?.split("@")[0] || "Professionnel", menuItems });
      } catch {
        if (!signal.aborted) setCatalogue({ status: "failed" });
      }
    };
    void fetchData();
    return () => request.abort();
  }, [user.id, user.email, attempt]);

  if (catalogue.status === "loading") return loadingCatalogue();

  if (catalogue.status === "failed") {
    return (
      <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto flex flex-col items-center justify-center p-6 text-center">
        <p role="alert" className="mb-4">Impossible de charger vos commerces.</p>
        <Button type="button" variant="outline" onClick={() => {
          setCatalogue({ status: "loading" });
          setAttempt(value => value + 1);
        }}>Réessayer de charger mes commerces</Button>
        <MerchantBottomNav />
      </div>
    );
  }

  if (catalogue.status === "empty") {
    return (
      <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto flex flex-col items-center justify-center p-6 text-center">
        <Sparkles size={48} className="text-primary mb-4" />
        <h2 className="font-heading text-xl font-bold text-foreground mb-2">Bienvenue sur QMAPS</h2>
        <p className="text-sm text-muted-foreground mb-6">Créez votre entreprise pour commencer à utiliser le tableau de bord professionnel.</p>
        <Button onClick={() => navigate("/merchant/onboarding")} className="rounded-full">Créer mon entreprise</Button>
        <MerchantBottomNav />
      </div>
    );
  }

  const { business, displayName, menuItems } = catalogue;
  return (
    <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <HomeHeader business={business} displayName={displayName} />

      <div className="p-4 space-y-4">
        <CompletenessCard business={business} menuItems={menuItems} />
        <AnalyticsCards businessId={business.id} />
        <RemindersSection />
        <AdPreviewSection business={business} />
        <UpgradePromoSection />
        <QuickQuestionSection />
        <InsightsSection />
        <CompetitorSection />
        <EnhanceSection />
      </div>

      <MerchantBottomNav />
    </div>
  );
}

export default MerchantHome;
