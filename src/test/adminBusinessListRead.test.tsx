import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AdminBusinesses from "@/pages/admin/AdminBusinesses";

const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://recette.invalid", "fixture-public-key", {
    auth: { persistSession: false }, global: { fetch: api.fetch },
  }) };
});
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));

const business = {
  id: "8c9bfd00-00a0-4a2f-8748-03efe1928787", name: "Commerce de recette", city: "Laval",
  is_active: true, is_claimed: false, owner_user_id: null, takatak_client_id: null, created_at: "2026-12-10T11:00:00Z",
};
let host: HTMLDivElement;
let root: Root;
let businessesResponse: () => Response;
let requests: string[];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  requests = [];
  businessesResponse = () => Response.json([business]);
  api.fetch.mockImplementation(async (raw: string, init: RequestInit) => {
    const url = new URL(raw);
    expect(init.method).toBe("GET");
    requests.push(url.pathname);
    if (url.pathname === "/rest/v1/businesses") {
      expect(url.searchParams.get("order")).toBe("created_at.desc");
      expect(url.searchParams.get("limit")).toBe("100");
      return businessesResponse();
    }
    expect(url.pathname).toBe("/rest/v1/business_claims");
    return Response.json([]);
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function open() {
  await act(async () => root.render(<MemoryRouter initialEntries={["/admin/businesses"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <AdminBusinesses />
  </MemoryRouter>));
}
const retry = () => [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer la lecture des entreprises");

it("distinguishes an unavailable list from a confirmed empty list and retries only GET businesses", async () => {
  businessesResponse = () => Response.json({ message: "Service indisponible" }, { status: 503 });
  await open();
  expect(host).not.toHaveTextContent("Aucune entreprise.");
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de lire les entreprises.");
  expect(retry()).toBeEnabled();
  const previous = requests.length;

  businessesResponse = () => Response.json([business]);
  await act(async () => retry()!.click());
  expect(requests.slice(previous)).toEqual(["/rest/v1/businesses"]);
  expect(host).toHaveTextContent(business.name);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(host).not.toHaveTextContent("Aucune entreprise.");
});

it("shows an empty state only when the response confirms an empty businesses array", async () => {
  businessesResponse = () => Response.json([]);
  await open();
  expect(host).toHaveTextContent("Aucune entreprise.");
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it("does not treat an empty HTTP 204 response as a confirmed empty collection", async () => {
  businessesResponse = () => new Response(null, { status: 204 });
  await open();
  expect(host).not.toHaveTextContent("Aucune entreprise.");
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de lire les entreprises.");
  expect(retry()).toBeEnabled();
});
