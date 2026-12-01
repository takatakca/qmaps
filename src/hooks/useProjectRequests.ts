import { useCallback, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

export interface ProjectRequest {
  id: string;
  user_id: string;
  category_id: string | null;
  title: string;
  description: string | null;
  city: string | null;
  region: string | null;
  postal_code: string | null;
  latitude: number | null;
  longitude: number | null;
  budget_min: number | null;
  budget_max: number | null;
  urgency: string;
  preferred_contact_method: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectRequestInput {
  category_id?: string | null;
  title: string;
  description?: string | null;
  city?: string | null;
  region?: string | null;
  postal_code?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  budget_min?: number | null;
  budget_max?: number | null;
  urgency?: string;
  preferred_contact_method?: string;
}

const REFRESH_EVENT = "qmaps:project-requests-updated";
const noRequests: ProjectRequest[] = [];
const loadError = "Impossible de charger vos projets.";

/**
 * Manages the current user's project requests (briefs they posted).
 */
export const useProjectRequests = () => {
  const { user, loading: authLoading } = useAuth();
  const viewer = user?.id;
  const enabled = Boolean(viewer && !authLoading);
  const query = useQuery({
    queryKey: ["classic-project-requests", enabled ? viewer : undefined],
    enabled,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.from("project_requests").select("*")
        .eq("user_id", viewer!).order("created_at", { ascending: false }).abortSignal(signal);
      if (error || !Array.isArray(data) || data.some(project => project.user_id !== viewer)) throw new Error(loadError);
      return data as ProjectRequest[];
    },
  });
  const { refetch } = query;
  const fetchRequests = useCallback(() => {
    if (enabled) return refetch({ cancelRefetch: false });
  }, [enabled, refetch]);

  useEffect(() => {
    const handler = () => { void fetchRequests(); };
    window.addEventListener(REFRESH_EVENT, handler);
    return () => window.removeEventListener(REFRESH_EVENT, handler);
  }, [fetchRequests]);

  const createRequest = useCallback(
    async (input: ProjectRequestInput) => {
      if (!user) return { error: "Not authenticated" as const, data: null };
      const payload = { ...input, user_id: user.id };
      const { data, error } = await supabase
        .from("project_requests")
        .insert(payload)
        .select()
        .single();
      if (!error) window.dispatchEvent(new Event(REFRESH_EVENT));
      return { data: (data as unknown) as ProjectRequest | null, error: error?.message ?? null };
    },
    [user],
  );

  const updateRequest = useCallback(
    async (id: string, patch: Partial<ProjectRequestInput> & { status?: string }) => {
      const { data, error } = await supabase
        .from("project_requests")
        .update(patch)
        .eq("id", id)
        .select()
        .single();
      if (!error) window.dispatchEvent(new Event(REFRESH_EVENT));
      return { data: (data as unknown) as ProjectRequest | null, error: error?.message ?? null };
    },
    [],
  );

  const deleteRequest = useCallback(async (id: string) => {
    const { error } = await supabase.from("project_requests").delete().eq("id", id);
    if (!error) window.dispatchEvent(new Event(REFRESH_EVENT));
    return { error: error?.message ?? null };
  }, []);

  return {
    requests: enabled && !query.isError ? query.data ?? noRequests : noRequests,
    loading: enabled && (query.isPending || query.isFetching),
    error: enabled && query.isError ? loadError : null,
    refresh: fetchRequests,
    createRequest,
    updateRequest,
    deleteRequest,
  };
};
