import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

export type ReportTargetType =
  | "business"
  | "review"
  | "business_photo"
  | "review_photo"
  | "user"
  | "project_request"
  | "project_quote"
  | "message";

export type ReportStatus = "open" | "reviewing" | "resolved" | "dismissed";

export interface ReportRow {
  id: string;
  reporter_user_id: string;
  target_type: ReportTargetType;
  target_id: string;
  reason: string;
  details: string | null;
  status: ReportStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  internal_note: string | null;
  created_at: string;
  updated_at: string;
}

export const useCreateReport = () => {
  const { user } = useAuth();
  const [submitting, setSubmitting] = useState(false);

  const submit = useCallback(
    async (input: {
      target_type: ReportTargetType;
      target_id: string;
      reason: string;
      details?: string;
    }) => {
      if (!user) throw new Error("not-authenticated");
      setSubmitting(true);
      try {
        const { error } = await supabase.from("reports").insert({
          reporter_user_id: user.id,
          target_type: input.target_type,
          target_id: input.target_id,
          reason: input.reason,
          details: input.details?.trim() || null,
        });
        if (error) throw error;
      } finally {
        setSubmitting(false);
      }
    },
    [user]
  );

  return { submit, submitting };
};

export const useAdminReports = (filters?: {
  status?: ReportStatus | "all";
  target_type?: ReportTargetType | "all";
}) => {
  const status = filters?.status;
  const targetType = filters?.target_type;
  const filterKey = JSON.stringify([status, targetType]);
  const activeRead = useRef(0);
  const [view, setView] = useState<{
    key: string;
    reports: ReportRow[];
    loading: boolean;
    readError: boolean;
  }>({ key: filterKey, reports: [], loading: true, readError: false });

  const refresh = useCallback(async () => {
    const read = ++activeRead.current;
    setView(previous => ({
      key: filterKey,
      reports: previous.key === filterKey ? previous.reports : [],
      loading: true,
      readError: false,
    }));
    let query = supabase
      .from("reports")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);

    if (status && status !== "all") query = query.eq("status", status);
    if (targetType && targetType !== "all") query = query.eq("target_type", targetType);

    try {
      const { data, error } = await query;
      if (error || !Array.isArray(data)) throw new Error("Lecture des signalements non confirmée");
      if (read !== activeRead.current) return false;
      setView({ key: filterKey, reports: data as ReportRow[], loading: false, readError: false });
      return true;
    } catch {
      if (read === activeRead.current) {
        setView(previous => ({ ...previous, loading: false, readError: true }));
      }
      return false;
    }
  }, [filterKey, status, targetType]);

  useEffect(() => {
    void refresh();
    return () => { activeRead.current += 1; };
  }, [refresh]);

  const updateStatus = useCallback(
    async (report: ReportRow, reviewer: string, status: ReportStatus, internalNote: string) => {
      const { data, error } = await supabase.from("reports").update({
        status, reviewed_by: reviewer, reviewed_at: new Date().toISOString(), internal_note: internalNote,
      }).eq("id", report.id).eq("status", report.status).eq("updated_at", report.updated_at)
        .select("id,status,reviewed_by,internal_note").maybeSingle();
      if (error || data?.id !== report.id || data.status !== status || data.reviewed_by !== reviewer ||
          data.internal_note !== internalNote) throw new Error("Décision non confirmée");
    },
    [],
  );

  const current = view.key === filterKey;
  return {
    reports: current ? view.reports : [],
    loading: !current || view.loading,
    readError: current && view.readError,
    refresh,
    updateStatus,
  };
};
