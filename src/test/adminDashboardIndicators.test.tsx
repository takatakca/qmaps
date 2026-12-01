import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminDashboard from "@/pages/admin/AdminDashboard";
import AdminBusinesses from "@/pages/admin/AdminBusinesses";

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

function NavigationControls() {
  const navigate = useNavigate();
  const location = useLocation();
  return <>
    <output data-testid="location">{location.pathname}{location.search}</output>
    <button type="button" onClick={() => navigate(-1)}>Page précédente</button>
    <button type="button" onClick={() => navigate(1)}>Page suivante</button>
  </>;
}

async function mountDashboardRoutes(entry: string) {
  fixture.business_claims = {
    count: 1, error: null,
    data: [{ id: "qa-claim", business_id: "qa-business", user_id: "qa-claimant", note: "Dossier de recette" }],
  };
  await act(async () => root.render(<MemoryRouter initialEntries={[entry]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <NavigationControls />
    <Routes>
      <Route path="/admin" element={<AdminDashboard />} />
      <Route path="/admin/businesses" element={<AdminBusinesses />} />
    </Routes>
  </MemoryRouter>));
}

function value(label: string) {
  return [...host.querySelectorAll("a p")].find(el => el.textContent === label)?.nextElementSibling;
}

const activeTab = () => host.querySelector('[role="tab"][aria-selected="true"]');
const location = () => host.querySelector('[data-testid="location"]');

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

  it("opens the Classic complaint queue from its counter, without changing the structured claims target", async () => {
    await mountDashboardRoutes("/admin");
    expect(value("Réclamations en attente")).toHaveTextContent(/^1$/);
    expect(value("Demandes structurées")?.closest("a")).toHaveAttribute("href", "/admin/claims");
    const legacy = value("Réclamations en attente")!.closest("a")!;
    await act(async () => legacy.click());
    expect(activeTab()).toHaveTextContent("Réclamations (1)");
    expect(host).toHaveTextContent("Dossier de recette");
    expect(location()).toHaveTextContent("/admin/businesses?tab=claims");
  });

  it.each(["/admin/businesses", "/admin/businesses?tab=unrecognized"])("starts in Entreprises for %s", async entry => {
    await mountDashboardRoutes(entry);
    expect(activeTab()).toHaveTextContent("Entreprises");
    expect(host).not.toHaveTextContent("Dossier de recette");
  });

  it("keeps the direct claims tab and other query values through normal back and forward", async () => {
    await mountDashboardRoutes("/admin/businesses?tab=claims&source=qa");
    expect(activeTab()).toHaveTextContent("Réclamations (1)");
    const businesses = [...host.querySelectorAll('[role="tab"]')].find(el => el.textContent === "Entreprises")!;
    await act(async () => businesses.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
    expect(activeTab()).toHaveTextContent("Entreprises");
    expect(location()).toHaveTextContent("/admin/businesses?source=qa");
    const step = async (label: string) => {
      const button = [...host.querySelectorAll("button")].find(el => el.textContent === label)!;
      await act(async () => button.click());
    };
    await step("Page précédente");
    expect(activeTab()).toHaveTextContent("Réclamations (1)");
    expect(location()).toHaveTextContent("/admin/businesses?tab=claims&source=qa");
    await step("Page suivante");
    expect(activeTab()).toHaveTextContent("Entreprises");
  });
});
