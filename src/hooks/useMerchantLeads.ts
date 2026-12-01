import { useCallback, useEffect } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import type { ProjectRequest } from "@/hooks/useProjectRequests";

export interface MerchantLead extends ProjectRequest {
  category_name?: string | null;
  already_quoted?: boolean;
}

interface ServiceArea {
  business_id: string;
  city: string | null;
  region: string | null;
  postal_code_prefix: string | null;
}

const REFRESH_EVENT = "qmaps:project-quotes-updated";

const loadError = "Impossible de charger les demandes de projet.";
const pageSize = 200;

const locationText = (value: string | null) => (value ?? "").normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ").toLowerCase();
const province = (value: string | null) => {
  const text = locationText(value);
  return text === "quebec" ? "qc" : text;
};
const postalCode = (value: string | null) => (value ?? "").replace(/\s+/g, "").toUpperCase();

function matchesArea(req: ProjectRequest, areas: ServiceArea[]): boolean {
  if (!areas.length) return true; // Confirmed no areas configured → don't filter.
  const city = locationText(req.city);
  const region = province(req.region);
  const postal = postalCode(req.postal_code);
  return areas.some(area => {
    const prefix = postalCode(area.postal_code_prefix);
    return (!area.city || (city !== "" && city === locationText(area.city)))
      && (!area.region || (region !== "" && region === province(area.region)))
      && (!area.postal_code_prefix || (prefix !== "" && postal.startsWith(prefix)));
  });
}

async function loadLeads(owner: string, offset: number, signal: AbortSignal) {
  const owned = await supabase.from("businesses").select("id").eq("owner_user_id", owner).abortSignal(signal);
  if (owned.error || !Array.isArray(owned.data)) throw new Error(loadError);
  const ownedIds = owned.data.map(business => business.id);

  let areas: ServiceArea[] = [];
  let quoted = new Set<string>();
  if (ownedIds.length) {
    const [areasResult, quotesResult] = await Promise.all([
      supabase.from("merchant_service_areas")
        .select("business_id, city, region, postal_code_prefix").in("business_id", ownedIds).abortSignal(signal),
      supabase.from("project_quotes")
        .select("project_request_id").in("business_id", ownedIds).abortSignal(signal),
    ]);
    // Unknown service areas or existing quotes are not the same as none.
    if (areasResult.error || quotesResult.error
      || !Array.isArray(areasResult.data) || !Array.isArray(quotesResult.data)) throw new Error(loadError);
    areas = areasResult.data;
    quoted = new Set(quotesResult.data.map(quote => quote.project_request_id));
  }

  // Existing RLS restricts category visibility. This read also narrows to open requests.
  const { data, error } = await supabase.from("project_requests")
    .select("*").neq("user_id", owner).eq("status", "open").order("created_at", { ascending: false })
    .order("id", { ascending: false }).range(offset, offset + pageSize).abortSignal(signal);
  if (error || !Array.isArray(data)) throw new Error(loadError);
  // The look-ahead row is counted before applying the merchant's area filter.
  const inArea: ProjectRequest[] = data.slice(0, pageSize).filter(request => matchesArea(request, areas));

  const catIds = [...new Set(inArea.flatMap(request => request.category_id ? [request.category_id] : []))];
  const catMap = new Map<string, string>();
  if (catIds.length) {
    const categories = await supabase.from("categories").select("id, name").in("id", catIds).abortSignal(signal);
    // Category labels are optional embellishment, not a prerequisite to quote.
    if (!categories.error && Array.isArray(categories.data))
      for (const category of categories.data) catMap.set(category.id, category.name);
  }

  const leads: MerchantLead[] = inArea.map(request => ({
    ...request,
    category_name: catMap.get(request.category_id ?? "") ?? null,
    already_quoted: quoted.has(request.id),
  }));
  return { leads, nextOffset: data.length > pageSize ? offset + pageSize : undefined };
}

export const useMerchantLeads = () => {
  const { user } = useAuth();
  const owner = user?.id;
  const query = useInfiniteQuery({
    queryKey: ["merchant-project-leads", owner],
    initialPageParam: 0,
    queryFn: ({ signal, pageParam }) => loadLeads(owner!, pageParam, signal),
    getNextPageParam: lastPage => lastPage.nextOffset,
    enabled: !!owner,
    retry: false,
  });
  const { refetch } = query;
  const refresh = useCallback(() => {
    if (owner) return refetch({ cancelRefetch: false });
  }, [owner, refetch]);

  useEffect(() => {
    const handler = () => { void refresh(); };
    window.addEventListener(REFRESH_EVENT, handler);
    return () => window.removeEventListener(REFRESH_EVENT, handler);
  }, [refresh]);

  const error = query.isError && !query.isFetchNextPageError ? loadError : null;
  const leads = error ? [] : [...new Map((query.data?.pages ?? []).flatMap(page =>
    page.leads.map(lead => [lead.id, lead] as const),
  )).values()];
  return {
    leads,
    loading: !!owner && (query.isPending || (query.isFetching && !query.isFetchingNextPage)),
    error,
    refresh,
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    moreError: query.isFetchNextPageError,
    loadMore: () => {
      if (!query.isFetching && query.hasNextPage) return query.fetchNextPage({ cancelRefetch: false });
    },
  };
};
