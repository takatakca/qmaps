import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminOwnerTransfers from "@/pages/admin/AdminOwnerTransfers";

const api = vi.hoisted(() => ({ from: vi.fn(), select: vi.fn(), readExact: vi.fn(), rpc: vi.fn(), update: vi.fn(), toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from, rpc: api.rpc } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const transfer = { id: "qa-transfer", business_id: "qa-business", claim_request_id: null, current_owner_user_id: "qa-merchant", requested_owner_user_id: "qa-new-owner", status: "pending", reason: "Reprise officielle", admin_note: null, created_at: "2026-11-28" };
let queueError: string | null;
let currentTransfers: typeof transfer[];
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("confirm", () => true);
  vi.resetAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  queueError = null;
  currentTransfers = [transfer];
  api.select.mockImplementation((columns: string) => {
    if (columns.includes("reviewed_by")) return { eq: (key: string, value: string) => ({
      maybeSingle: () => api.readExact(key, value),
    }) };
    const fail = queueError ?? (columns.includes("business:business_id(") ? "PGRST200" : null);
    const result = { data: fail ? null : currentTransfers, error: fail ? { message: fail } : null };
    const query = { order: () => query, limit: () => query, eq: () => Promise.resolve(result) };
    return query;
  });
  api.from.mockImplementation(table => {
    if (table === "business_owner_transfer_requests") return { select: api.select, update: api.update };
    if (table === "businesses") return { select: () => ({ in: async () => ({ data: [{ id: "qa-business", name: "Commerce de recette", city: "Laval" }], error: null }) }), update: api.update };
    throw new Error("Unexpected table " + table);
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function click(label: string) {
  const button = [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
  expect(button, label).toBeEnabled();
  await act(async () => button!.click());
}

describe("classic admin owner transfer receipts", () => {
  it("reads a queue without an undeclared PostgREST relationship", async () => {
    await act(async () => root.render(<AdminOwnerTransfers />));
    expect(host).toHaveTextContent("Commerce de recette");
    expect(host).toHaveTextContent("Reprise officielle");
    expect(api.select.mock.calls[0][0]).not.toContain("business:business_id(");
  });

  it("reports a refused queue read and retries without making a decision", async () => {
    queueError = "Lecture indisponible";
    await act(async () => root.render(<AdminOwnerTransfers />));
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger les demandes de transfert");
    expect(host).not.toHaveTextContent("Aucune demande.");
    queueError = null;
    await click("Réessayer");
    expect(host).toHaveTextContent("Commerce de recette");
    expect(api.rpc).not.toHaveBeenCalled();
  });

  it.each([{ data: null, error: { code: "PGRST202" } }, { data: "stale", error: null }, { data: "rejected", error: null }])(
    "fails closed without legacy writes or false approval on %j", async (reply) => {
      api.rpc.mockResolvedValueOnce(reply);
      await act(async () => root.render(<AdminOwnerTransfers />));
      await click("Approuver");
      expect(api.rpc).toHaveBeenCalledExactlyOnceWith("qmaps_decide_owner_transfer", { p_request: transfer.id, p_decision: "approved", p_note: null });
      expect(api.update).not.toHaveBeenCalled();
      expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Transfert approuvé" }));
      expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));
      expect(host).toHaveTextContent("Reprise officielle");
    },
  );

  const approvedTransfer = { id: transfer.id, business_id: transfer.business_id,
    status: "approved", reviewed_by: "qa-admin", admin_note: null };

  it("reconciles a committed transfer with a lost response by reading the exact recorded decision once", async () => {
    api.rpc.mockImplementationOnce(async () => { currentTransfers = []; throw new TypeError("Reçu perdu"); });
    api.readExact.mockResolvedValueOnce({ data: approvedTransfer, error: null });
    await act(async () => root.render(<AdminOwnerTransfers />));
    await click("Approuver");
    expect(api.readExact).toHaveBeenCalledExactlyOnceWith("id", transfer.id);
    expect(api.rpc).toHaveBeenCalledTimes(1);
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Transfert approuvé" }));
    expect(host).toHaveTextContent("Aucune demande.");
  });

  it.each([{ reviewed_by: "qa-autre-admin" }, { admin_note: "Autre décision" }, { business_id: "qa-autre-commerce" }])(
    "does not confirm a different recorded transfer decision after a lost response (%j)", async mismatch => {
      api.rpc.mockImplementationOnce(async () => { currentTransfers = []; throw new TypeError("Reçu perdu"); });
      api.readExact.mockResolvedValueOnce({ data: { ...approvedTransfer, ...mismatch }, error: null });
      await act(async () => root.render(<AdminOwnerTransfers />));
      await click("Approuver");
      expect(api.readExact).toHaveBeenCalledExactlyOnceWith("id", transfer.id);
      expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Transfert approuvé" }));
      expect(api.rpc).toHaveBeenCalledTimes(1);
    },
  );

  it("keeps the exact read-only recovery available when the pending queue no longer includes the request", async () => {
    api.rpc.mockImplementationOnce(async () => { currentTransfers = []; return { data: null, error: { code: "PGRST000" } }; });
    api.readExact.mockResolvedValueOnce({ data: null, error: { code: "PGRST000" } })
      .mockResolvedValueOnce({ data: approvedTransfer, error: null });
    await act(async () => root.render(<AdminOwnerTransfers />));
    await click("Approuver");
    expect(host).toHaveTextContent("Aucune demande.");
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Transfert approuvé" }));
    await click("Relire cette demande de transfert");
    expect(api.readExact.mock.calls).toEqual([["id", transfer.id], ["id", transfer.id]]);
    expect(api.rpc).toHaveBeenCalledTimes(1);
    expect(api.update).not.toHaveBeenCalled();
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Transfert approuvé" }));
    expect(host).not.toHaveTextContent("Relire cette demande de transfert");
  });

  it("keeps a displayed transfer locked when the exact read is still pending", async () => {
    api.rpc.mockRejectedValueOnce(new TypeError("Reçu perdu"));
    api.readExact.mockRejectedValueOnce(new TypeError("Lecture indisponible"))
      .mockResolvedValueOnce({ data: { ...approvedTransfer, status: "pending", reviewed_by: null }, error: null })
      .mockImplementationOnce(async () => { currentTransfers = []; return { data: approvedTransfer, error: null }; });
    await act(async () => root.render(<AdminOwnerTransfers />));
    await click("Approuver");
    const disabled = (label: string) => [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === label);
    expect(disabled("Approuver")).toBeDisabled();
    expect(disabled("Rejeter")).toBeDisabled();
    await click("Relire cette demande de transfert");
    expect(disabled("Approuver")).toBeDisabled();
    expect(disabled("Rejeter")).toBeDisabled();
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Transfert approuvé" }));
    await click("Relire cette demande de transfert");
    expect(host).not.toHaveTextContent("Relire cette demande de transfert");
    expect(api.rpc).toHaveBeenCalledTimes(1);
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Transfert approuvé" }));
  });

  it("accepts an exact receipt and only reloads the verified queue", async () => {
    api.rpc.mockImplementationOnce(async () => { currentTransfers = []; return { data: "approved", error: null }; });
    await act(async () => root.render(<AdminOwnerTransfers />));
    await click("Approuver");
    expect(api.rpc).toHaveBeenCalledTimes(1);
    expect(api.update).not.toHaveBeenCalled();
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Transfert approuvé" }));
    expect(host).toHaveTextContent("Aucune demande.");
  });
});
