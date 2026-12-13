import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminBusinesses from "@/pages/admin/AdminBusinesses";

const api = vi.hoisted(() => ({ from: vi.fn(), queue: vi.fn(), read: vi.fn(), write: vi.fn(), receipt: vi.fn(), filters: vi.fn(), toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from } }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "qa-admin" }, session: { user: { id: "qa-admin" }, access_token: "qa-token" } }),
}));

const claim = {
  id: "qa-claim", business_id: "qa-listing", user_id: "qa-applicant", status: "pending",
  note: "Dossier de recette", created_at: "2026-12-01T12:00:00Z", updated_at: "2026-12-01T13:00:00Z",
};
const rejected = { ...claim, status: "rejected", updated_at: "2026-12-01T14:00:00Z" };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  api.queue.mockResolvedValue({ data: [claim], error: null });
  api.read.mockResolvedValue({ data: null, error: null });
  const mutation = {
    eq: (...filter: unknown[]) => { api.filters(...filter); return mutation; },
    select: () => ({ maybeSingle: api.receipt }),
    then: (resolve: (value: unknown) => void) => Promise.resolve({ data: null, error: null }).then(resolve),
  };
  api.write.mockReturnValue(mutation);
  api.from.mockImplementation((table: string) => {
    if (table === "businesses") return { select: () => ({ order: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) };
    if (table !== "business_claims") throw new Error("Unexpected table " + table);
    return {
      select: () => ({ eq: (field: string, value: string) => field === "id" ? { maybeSingle: () => api.read(value) } : { order: api.queue } }),
      update: api.write,
    };
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const button = (label: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
async function click(label: string) {
  const action = button(label);
  expect(action, label).toBeInTheDocument();
  await act(async () => action!.click());
}
async function open() {
  await act(async () => root.render(<MemoryRouter initialEntries={["/admin/businesses?tab=claims"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <AdminBusinesses />
  </MemoryRouter>));
}

describe("Classic pending claim decisions", () => {
  it("distinguishes a failed queue and recovers explicitly before confirming empty", async () => {
    api.queue.mockResolvedValueOnce({ data: null, error: { message: "Service indisponible" } });
    await open();
    expect(host).not.toHaveTextContent("Aucune réclamation en attente.");
    expect(host.querySelector("[role=alert]")).toHaveTextContent("Impossible de lire les réclamations.");
    api.queue.mockResolvedValueOnce({ data: [], error: null });
    await click("Réessayer la lecture des réclamations");
    expect(host).toHaveTextContent("Aucune réclamation en attente.");
    expect(api.write).not.toHaveBeenCalled();
  });

  it("locks an ambiguous rejection and lets the reviewer re-read the same claim without another write", async () => {
    api.receipt.mockResolvedValueOnce({ data: null, error: null });
    await open();
    await click("Rejeter");
    expect(api.write).toHaveBeenCalledExactlyOnceWith({ status: "rejected" });
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Réclamation rejetée" }));
    expect(button("Rejeter")).toBeDisabled();
    expect(button("Approuver")).toBeDisabled();
    api.read.mockResolvedValueOnce({ data: rejected, error: null });
    await click("Relire la réclamation");
    expect(api.read.mock.calls).toEqual([[claim.id], [claim.id]]);
    expect(api.write).toHaveBeenCalledTimes(1);
    expect(host).toHaveTextContent("Aucune réclamation en attente.");
  });

  it("confirms only the exact guarded receipt", async () => {
    api.receipt.mockResolvedValueOnce({ data: rejected, error: null });
    await open();
    await click("Rejeter");
    expect(api.filters.mock.calls).toEqual([
      ["id", claim.id], ["business_id", claim.business_id], ["user_id", claim.user_id],
      ["status", "pending"], ["updated_at", claim.updated_at],
    ]);
    expect(api.toast).toHaveBeenCalledWith({ title: "Réclamation rejetée" });
    expect(api.read).not.toHaveBeenCalled();
    expect(host).toHaveTextContent("Aucune réclamation en attente.");
  });

  it("ignores a receipt for a different application and does not retry automatically after reading pending", async () => {
    api.receipt.mockResolvedValueOnce({ data: { ...rejected, user_id: "other-applicant" }, error: null });
    api.read.mockResolvedValueOnce({ data: { ...claim, updated_at: rejected.updated_at }, error: null });
    await open();
    await click("Rejeter");
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Réclamation rejetée" }));
    expect(button("Rejeter")).toBeEnabled();
    expect(api.write).toHaveBeenCalledTimes(1);
    api.receipt.mockResolvedValueOnce({ data: rejected, error: null });
    await click("Rejeter");
    expect(api.filters.mock.calls.at(-1)).toEqual(["updated_at", rejected.updated_at]);
    expect(api.write).toHaveBeenCalledTimes(2);
  });
});
