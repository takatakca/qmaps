import { useCallback, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { trackBusinessEvent } from "@/lib/analytics";

export interface ProjectQuote {
  id: string;
  project_request_id: string;
  business_id: string;
  sender_user_id: string;
  message: string | null;
  quoted_price_min: number | null;
  quoted_price_max: number | null;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectQuoteMessage {
  id: string;
  quote_id: string;
  sender_user_id: string;
  body: string;
  created_at: string;
}

export interface CreateQuoteInput {
  project_request_id: string;
  business_id: string;
  message?: string | null;
  quoted_price_min?: number | null;
  quoted_price_max?: number | null;
}

const REFRESH_EVENT = "qmaps:project-quotes-updated";
const noQuotes: ProjectQuote[] = [];
const loadError = "Impossible de charger les devis.";
const quoteMessageFields = "id,quote_id,sender_user_id,body,created_at";

/**
 * Reads/writes quotes attached to a single project request.
 * Pass a project_request_id to load all quotes for that request.
 */
export const useProjectQuotes = (projectRequestId?: string, businessScope?: readonly string[]) => {
  const { user } = useAuth();
  const viewer = user?.id;
  const enabled = Boolean(viewer && projectRequestId && (businessScope === undefined || businessScope.length));
  const baseKey = ["classic-project-quotes", viewer, projectRequestId];
  const query = useQuery({
    queryKey: businessScope === undefined ? baseKey : [...baseKey, businessScope],
    enabled,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      let read = supabase
        .from("project_quotes")
        .select("*", businessScope === undefined ? undefined : { count: "exact" })
        .eq("project_request_id", projectRequestId!)
        .order("created_at", { ascending: false });
      if (businessScope !== undefined) read = read.in("business_id", businessScope);
      const { data, error, count } = await read.abortSignal(signal);
      if (error || !Array.isArray(data) || data.some(quote => quote?.project_request_id !== projectRequestId) ||
          (businessScope !== undefined && (count !== data.length || data.some(quote => !businessScope.includes(quote.business_id))))) {
        throw new Error(loadError);
      }
      return data as ProjectQuote[];
    },
  });
  const { refetch } = query;
  const fetchQuotes = useCallback(() => {
    if (enabled) return refetch({ cancelRefetch: false });
  }, [enabled, refetch]);

  useEffect(() => {
    const handler = () => { void fetchQuotes(); };
    window.addEventListener(REFRESH_EVENT, handler);
    return () => window.removeEventListener(REFRESH_EVENT, handler);
  }, [fetchQuotes]);

  const createQuote = useCallback(
    async (input: CreateQuoteInput, signal?: AbortSignal) => {
      if (!user) return { error: "Not authenticated" as const, data: null };
      const payload = { ...input, sender_user_id: user.id };
      const write = supabase
        .from("project_quotes")
        .insert(payload)
        .select();
      const { data, error } = await (signal ? write.abortSignal(signal) : write).single();
      const confirmed = !signal?.aborted && !error && typeof data?.id === "string" && !!data.id &&
        data.project_request_id === input.project_request_id && data.business_id === input.business_id && data.sender_user_id === user.id &&
        data.message === (input.message ?? null) && data.quoted_price_min === (input.quoted_price_min ?? null) &&
        data.quoted_price_max === (input.quoted_price_max ?? null);
      if (confirmed) {
        window.dispatchEvent(new Event(REFRESH_EVENT));
        try {
          trackBusinessEvent(input.business_id, "quote_sent", { source: "project_quote" });
        } catch { /* silent */ }
      }
      return confirmed ? { data: data as ProjectQuote, error: null }
        : { data: null, error: error?.message ?? "L’enregistrement du devis n’a pas été confirmé." };
    },
    [user],
  );

  const updateQuoteStatus = useCallback(async (id: string, status: string) => {
    const { error } = await supabase
      .from("project_quotes")
      .update({ status })
      .eq("id", id);
    if (!error) window.dispatchEvent(new Event(REFRESH_EVENT));
    return { error: error?.message ?? null };
  }, []);

  const fetchQuoteMessages = useCallback(async (quoteId: string, signal: AbortSignal) => {
    const { data, error } = await supabase
      .from("project_quote_messages")
      .select("*")
      .eq("quote_id", quoteId)
      .order("created_at", { ascending: true }).abortSignal(signal);
    if (error || !Array.isArray(data)) {
      return { data: [], error: "Impossible de charger la discussion." };
    }
    return { data: data as ProjectQuoteMessage[], error: null };
  }, []);

  const sendQuoteMessage = useCallback(
    async (quoteId: string, id: string, body: string, signal: AbortSignal) => {
      if (!viewer || signal.aborted) throw new Error("Envoi non confirmé");
      return supabase.from("project_quote_messages")
        .insert({ id, quote_id: quoteId, sender_user_id: viewer, body })
        .select(quoteMessageFields).abortSignal(signal);
    },
    [viewer],
  );

  const readQuoteMessage = useCallback(async (quoteId: string, id: string, signal: AbortSignal) => {
    if (!viewer || signal.aborted) throw new Error("Envoi non confirmé");
    return supabase.from("project_quote_messages").select(quoteMessageFields)
      .eq("id", id).eq("quote_id", quoteId).eq("sender_user_id", viewer).limit(2).abortSignal(signal);
  }, [viewer]);

  return {
    quotes: !query.isError ? query.data ?? noQuotes : noQuotes,
    loading: enabled && (query.isPending || query.isFetching),
    error: query.isError ? loadError : null,
    refresh: fetchQuotes,
    createQuote,
    updateQuoteStatus,
    fetchQuoteMessages,
    sendQuoteMessage,
    readQuoteMessage,
  };
};
