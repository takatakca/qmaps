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

const REPORT_PAGE_SIZE = 200;
const REPORT_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const REPORT_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
type ReportCursor = Pick<ReportRow, "id" | "created_at">;
type ReportPosition = { after: ReportCursor | null; previous: (ReportCursor | null)[] };
const REPORT_START: ReportPosition = { after: null, previous: [] };

const emptyReportView = (key: string) => ({
  key, reports: [] as ReportRow[], position: REPORT_START, next: null as ReportCursor | null,
  loading: true, readError: false, movingPage: false, pageError: false,
});

export const useAdminReports = (filters?: {
  status?: ReportStatus | "all";
  target_type?: ReportTargetType | "all";
}) => {
  const status = filters?.status;
  const targetType = filters?.target_type;
  const filterKey = JSON.stringify([status, targetType]);
  const activeRead = useRef(0);
  const moving = useRef(false);
  const [view, setView] = useState(() => emptyReportView(filterKey));

  const readPage = useCallback(async (position: ReportPosition, changingPage = false) => {
    if (changingPage && moving.current) return false;
    moving.current = changingPage;
    const read = ++activeRead.current;
    setView(previous => ({
      ...(previous.key === filterKey ? previous : emptyReportView(filterKey)),
      loading: !changingPage, readError: false, movingPage: changingPage, pageError: false,
    }));

    try {
      let query = supabase.from("reports").select("*")
        .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(REPORT_PAGE_SIZE + 1);
      if (position.after) {
        const { created_at: time, id } = position.after;
        query = query.or(`created_at.lt.${time},and(created_at.eq.${time},id.lt.${id})`);
      }
      if (status && status !== "all") query = query.eq("status", status);
      if (targetType && targetType !== "all") query = query.eq("target_type", targetType);

      const { data, error } = await query;
      if (error || !Array.isArray(data)) throw new Error("Lecture des signalements non confirmée");
      if (read !== activeRead.current) return false;
      const boundary = data.length > REPORT_PAGE_SIZE ? data[REPORT_PAGE_SIZE - 1] : null;
      if (data.length > REPORT_PAGE_SIZE && (!boundary || !REPORT_ID.test(boundary.id) ||
        !REPORT_TIME.test(boundary.created_at) || boundary.id === position.after?.id)) {
        throw new Error("Curseur non confirmé");
      }
      const next = boundary ? { id: boundary.id, created_at: boundary.created_at } : null;
      setView({
        key: filterKey, reports: data.slice(0, REPORT_PAGE_SIZE) as ReportRow[],
        position, next, loading: false, readError: false, movingPage: false, pageError: false,
      });
      return true;
    } catch {
      if (read === activeRead.current) {
        setView(previous => ({
          ...previous, loading: false, readError: !changingPage, movingPage: false, pageError: changingPage,
        }));
      }
      return false;
    } finally {
      if (read === activeRead.current) moving.current = false;
    }
  }, [filterKey, status, targetType]);

  useEffect(() => {
    void readPage(REPORT_START);
    return () => { activeRead.current += 1; };
  }, [readPage]);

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
  const { position } = view;
  const canMovePage = current && !view.loading && !view.movingPage && !view.readError;
  return {
    reports: current ? view.reports : [],
    loading: !current || view.loading,
    readError: current && view.readError,
    movingPage: current && view.movingPage,
    pageReadInFlight: () => moving.current,
    pageError: current && view.pageError,
    pageNumber: current ? position.previous.length + 1 : 1,
    hasNext: current && view.next !== null,
    refresh: () => readPage(current ? position : REPORT_START),
    nextPage: () => {
      if (canMovePage && view.next) {
        return readPage({ after: view.next, previous: [...position.previous, position.after] }, true);
      }
    },
    previousPage: () => {
      if (canMovePage && position.previous.length) {
        return readPage({
          after: position.previous[position.previous.length - 1], previous: position.previous.slice(0, -1),
        }, true);
      }
    },
    updateStatus,
  };
};
