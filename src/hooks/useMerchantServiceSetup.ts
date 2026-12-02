import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export interface MerchantServiceArea {
  id: string;
  business_id: string;
  region: string | null;
  city: string | null;
  postal_code_prefix: string | null;
  radius_km: number | null;
  created_at: string;
}

export interface MerchantServiceCategory {
  id: string;
  business_id: string;
  category_id: string;
  created_at: string;
}

export interface ServiceAreaInput {
  region?: string | null;
  city?: string | null;
  postal_code_prefix?: string | null;
  radius_km?: number | null;
}

/**
 * Manages a merchant's service areas and service categories for a given
 * business. Used by the Projects marketplace to match leads to providers.
 */
export const useMerchantServiceSetup = (ownerId: string, businessId: string) => {
  const cache = useQueryClient();
  const queryKey = ["merchant-service-setup", ownerId, businessId] as const;
  const services = useQuery({
    queryKey,
    queryFn: async () => {
      const [areas, categories] = await Promise.all([
        supabase.from("merchant_service_areas").select("*").eq("business_id", businessId)
          .order("created_at", { ascending: false }),
        supabase.from("merchant_service_categories").select("*").eq("business_id", businessId),
      ]);
      if (areas.error || categories.error) throw areas.error ?? categories.error;
      return { areas: areas.data as MerchantServiceArea[], categories: categories.data as MerchantServiceCategory[] };
    },
  });

  // A late write may refresh the matching editor, never a different listing or account.
  async function refreshAfter(error: { message: string } | null) {
    if (!error) await cache.invalidateQueries({ queryKey, exact: true });
    return { error: error?.message ?? null };
  }

  async function addArea(input: ServiceAreaInput) {
    const { error } = await supabase.from("merchant_service_areas")
      .insert({ ...input, business_id: businessId });
    return refreshAfter(error);
  }

  async function removeArea(id: string) {
    const { error } = await supabase.from("merchant_service_areas")
      .delete().eq("id", id).eq("business_id", businessId);
    return refreshAfter(error);
  }

  async function addCategory(categoryId: string) {
    const { error } = await supabase.from("merchant_service_categories")
      .insert({ business_id: businessId, category_id: categoryId });
    return refreshAfter(error);
  }

  async function removeCategory(id: string) {
    const { error } = await supabase.from("merchant_service_categories")
      .delete().eq("id", id).eq("business_id", businessId);
    return refreshAfter(error);
  }

  return {
    areas: services.data?.areas ?? [],
    categories: services.data?.categories ?? [],
    loading: services.isPending,
    error: services.isError,
    refresh: services.refetch,
    addArea,
    removeArea,
    addCategory,
    removeCategory,
  };
};
