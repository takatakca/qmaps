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

type AreaFields = Pick<MerchantServiceArea, "city" | "region" | "postal_code_prefix" | "radius_km">;
type ServiceTable = "merchant_service_areas" | "merchant_service_categories";

export type ServiceChange =
  | { action: "add"; table: "merchant_service_areas"; id: string; fields: AreaFields }
  | { action: "add"; table: "merchant_service_categories"; id: string; fields: { category_id: string } }
  | { action: "remove"; table: ServiceTable; id: string };

function matchesServiceRow(value: unknown, businessId: string, change: ServiceChange) {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return row.id === change.id && row.business_id === businessId &&
    (change.action === "remove" || Object.entries(change.fields).every(([key, value]) => row[key] === value));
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

  async function changeService(change: ServiceChange, readOnly: boolean, signal: AbortSignal) {
    const resource = supabase.from(change.table);
    const columns = change.action === "remove" ? "id,business_id" : change.table === "merchant_service_areas"
      ? "id,business_id,city,region,postal_code_prefix,radius_km"
      : "id,business_id,category_id";
    try {
      if (readOnly) {
        // The service rows can be read publicly, so first recheck ownership of the selected business.
        const owner = await supabase.from("businesses").select("id,owner_user_id")
          .eq("id", businessId).eq("owner_user_id", ownerId).abortSignal(signal);
        if (signal.aborted || owner.status !== 200 || owner.error || !Array.isArray(owner.data) || owner.data.length !== 1 ||
            owner.data[0].id !== businessId || owner.data[0].owner_user_id !== ownerId) return "uncertain";
      }
      const query = readOnly
        ? resource.select(columns).eq("id", change.id).eq("business_id", businessId)
        : change.action === "add"
          ? resource.insert({ id: change.id, business_id: businessId, ...change.fields }).select(columns)
          : resource.delete().eq("id", change.id).eq("business_id", businessId).select(columns);
      const { data, error, status } = await query.abortSignal(signal);
      if (signal.aborted) return "uncertain";
      if (!readOnly && change.action === "add" && error?.code === "23505") return "duplicate";
      if (error || status !== (!readOnly && change.action === "add" ? 201 : 200) || !Array.isArray(data)) return "uncertain";
      if (data.length === 0 && readOnly) return change.action === "remove" ? "confirmed" : "unchanged";
      if (data.length !== 1 || !matchesServiceRow(data[0], businessId, change)) return "uncertain";
      return readOnly && change.action === "remove" ? "unchanged" : "confirmed";
    } catch {
      return "uncertain";
    }
  }

  // Refresh only the account and business whose service change was confirmed.
  function refreshAfterChange() {
    return cache.invalidateQueries({ queryKey, exact: true });
  }

  return {
    areas: services.data?.areas ?? [],
    categories: services.data?.categories ?? [],
    loading: services.isPending,
    error: services.isError,
    hasData: services.data !== undefined,
    refresh: services.refetch,
    changeService,
    refreshAfterChange,
  };
};
