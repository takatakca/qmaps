import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminDashboard from "@/pages/admin/AdminDashboard";

const api = vi.hoisted(() => ({ from: vi.fn(), select: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

type Reply = { count?: number | null; data?: unknown[] | null; error: unknown };
let fixture: Record<string, Reply>;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fixture = {
    reports: { count: 3, error: null },
    business_claims: { count: 5, error: null },
    business_claim_requests: { count: 7, error: null },
    business_owner_transfer_requests: { count: 0, error: null },
    reviews: { count: 12, error: null },
    businesses: { count: 19, error: null },
    project_requests: { count: 2, error: null },
    categories: { count: 1125, error: null },
    admin_audit_logs: { data: [], error: null },
  };
  api.from.mockImplementation((table: string) => {
    if (!fixture[table]) throw new Error("Unexpected table " + table);
    const query = {
      select: (fields: string, options?: unknown) => { api.select(table, fields, options); return query; },
      eq: () => query, gte: () => query, order: () => query, limit: () => query, abortSignal: () => query,
      then: (resolve: (value: Reply) => unknown) => Promise.resolve(fixture[table]).then(resolve),
    };
    return query;
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function mount() {
  await act(async () => root.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><AdminDashboard /></MemoryRouter>));
}
function value(label: string) {
  return [...host.querySelectorAll("a p")].find(el => el.textContent === label)?.nextElementSibling;
}

describe("classic dashboard indicators", () => {
  it("loads the actual category count and preserves exact zero for a verified empty queue", async () => {
    await mount();
    expect(value("Catégories")).toHaveTextContent(/^1125$/);
    expect(api.select).toHaveBeenCalledWith("categories", "id", { count: "exact", head: true });
    expect(value("Transferts en attente")).toHaveTextContent(/^0$/);
    expect(host).toHaveTextContent("Aucune action récente.");
    expect(value("Catégories")?.closest("a")).toHaveAttribute("href", "/admin/categories");
  });

  it("does not present refused or missing counter and audit readings as verified numbers or empty history", async () => {
    fixture.reports = { count: 35, error: { message: "Service indisponible" } };
    fixture.business_claim_requests = { count: null, error: null };
    fixture.admin_audit_logs = { data: [], error: { message: "Service indisponible" } };
    await mount();
    expect(value("Signalements ouverts")).toHaveTextContent("Non vérifié");
    expect(value("Demandes structurées")).toHaveTextContent("Non vérifié");
    expect(value("Réclamations en attente")).toHaveTextContent(/^5$/);
    expect(host).not.toHaveTextContent("Aucune action récente.");
    expect(host).toHaveTextContent("Historique récent indisponible.");
  });

  it("can retry the dashboard reads and restore verified values", async () => {
    fixture.categories = { count: null, error: { message: "Service indisponible" } };
    await mount();
    expect(value("Catégories")).toHaveTextContent("Non vérifié");
    fixture.categories = { count: 1125, error: null };
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer les lectures");
    expect(retry).toBeEnabled();
    await act(async () => retry!.click());
    expect(value("Catégories")).toHaveTextContent(/^1125$/);
    expect(api.from.mock.calls.filter(([table]) => table === "categories")).toHaveLength(2);
  });
});
