import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminReports from "@/pages/admin/AdminReports";

const api = vi.hoisted(() => ({ from: vi.fn(), update: vi.fn(), eq: vi.fn(), reply: vi.fn(), list: vi.fn(), audit: vi.fn(), toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const report = { id: "qa-report", status: "open", target_type: "project_request", target_id: "qa-project", reason: "Signalement de recette", details: null, internal_note: null, created_at: "2026-11-28", updated_at: "2026-11-29T04:01:00+00:00" };
const note = "Vérifier auprès du demandeur.";
const receipt = { id: report.id, status: "resolved", reviewed_by: "qa-admin", internal_note: note };
type Reply = { data: typeof receipt | null; error: null };
let rows: typeof report[];
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  rows = [report];
  api.audit.mockResolvedValue({ error: null });
  api.list.mockImplementation(async () => ({ data: rows, error: null }));
  const list = { order: () => list, limit: () => list, eq: () => list, then: (fn: (value: { data: typeof rows }) => unknown) => api.list().then(fn) };
  const mutation = { eq: api.eq, select: () => ({ maybeSingle: api.reply }), then: (fn: (value: { error: null }) => unknown) => Promise.resolve({ error: null }).then(fn) };
  api.eq.mockReturnValue(mutation);
  api.update.mockReturnValue(mutation);
  api.from.mockImplementation((table: string) => {
    if (table === "admin_audit_logs") return { insert: api.audit };
    if (table === "reports") return { select: () => list, update: api.update };
    throw new Error("Unexpected table " + table);
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const button = (label: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
async function click(label: string) {
  expect(button(label), label).toBeEnabled();
  await act(async () => button(label)!.click());
}
async function draftDecision() {
  await act(async () => root.render(<AdminReports />));
  await click("Modérer");
  const field = host.querySelector("textarea");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, note);
    field!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(field).toHaveValue(note);
}

describe("classic general report decision", () => {
  it.each([null, { ...receipt, id: "other-report" }, { ...receipt, status: "reviewing" }, { ...receipt, reviewed_by: "other-admin" }, { ...receipt, internal_note: "Autre note" }])(
    "does not claim or audit an unconfirmed write (%j), preserves the note, and can re-read only", async data => {
      api.reply.mockResolvedValueOnce({ data, error: null });
      await draftDecision();
      await click("Résolu");
      expect(api.audit).not.toHaveBeenCalled();
      expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Signalement mis à jour" }));
      expect(host.querySelector("textarea")).toHaveValue(note);
      expect(host.querySelector('[role="alert"]')).toHaveTextContent("Décision non confirmée");
      expect(button("Résolu")).toBeDisabled();
      await click("Actualiser les signalements");
      expect(button("Résolu")).toBeEnabled();
      expect(api.update).toHaveBeenCalledTimes(1);
      expect(host.querySelector("textarea")).toHaveValue(note);
    },
  );

  it("reports a failed read separately from an empty queue and offers a read-only retry", async () => {
    api.list.mockResolvedValueOnce({ data: null, error: new Error("Lecture interrompue") });
    await act(async () => root.render(<AdminReports />));
    expect(host).toHaveTextContent("Impossible d’actualiser les signalements.");
    expect(host).not.toHaveTextContent("Aucun signalement.");
    await click("Relire les signalements");
    expect(host).toHaveTextContent(report.reason);
    expect(api.update).not.toHaveBeenCalled();
  });

  it("keeps the confirmed decision separate from a refused audit with no replay", async () => {
    api.reply.mockImplementationOnce(async () => { rows = []; return { data: receipt, error: null }; });
    api.audit.mockRejectedValueOnce(new Error("Audit indisponible"));
    await draftDecision();
    await click("Résolu");
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Signalement mis à jour, audit non confirmé", variant: "destructive" }));
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(api.audit).toHaveBeenCalledTimes(1);
    expect(host).toHaveTextContent("Aucun signalement.");
  });

  it("checks the displayed revision, locks pending actions, and audits only the exact decision", async () => {
    let finish!: (reply: Reply) => void;
    api.reply.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await draftDecision();
    await click("Résolu");
    expect(button("Résolu")).toBeDisabled();
    await act(async () => button("Résolu")!.click());
    expect(api.update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "resolved", reviewed_by: "qa-admin", internal_note: note }));
    expect(api.eq.mock.calls).toEqual([["id", report.id], ["status", report.status], ["updated_at", report.updated_at]]);
    expect(api.audit).not.toHaveBeenCalled();
    rows = [];
    await act(async () => finish({ data: receipt, error: null }));
    expect(api.audit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: "report_reviewed", target_id: report.id }));
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Signalement mis à jour" }));
    expect(host).toHaveTextContent("Aucun signalement.");
  });
});
