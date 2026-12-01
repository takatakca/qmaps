import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MerchantMarketplace from "@/pages/MerchantMarketplace";

const fake = vi.hoisted(() => ({ owner: { id: "pro-de-recette" }, fetch: vi.fn() }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.owner, loading: false }) }));
vi.mock("@/components/MerchantBottomNav", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const listing = {
  id: "commerce-de-recette", name: "Café de recette", city: "Montréal", address: "12 rue de recette",
  owner_user_id: fake.owner.id, avg_rating: 0, reviews_count: 0, is_active: true, is_open: true,
  photos: [], amenities: [], is_claimed: false,
};
let claimed: boolean;
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  claimed = false;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  fake.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    expect(options.method).toBe("GET");
    const url = new URL(input);
    if (url.pathname === "/rest/v1/businesses") {
      expect(url.searchParams.get("owner_user_id")).toBe("eq." + fake.owner.id);
      return Response.json([{ ...listing, is_claimed: claimed }]);
    }
    return Response.json([]);
  });
});
afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  vi.unstubAllGlobals();
});

async function show() {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><MerchantMarketplace /></MemoryRouter>
  </QueryClientProvider>));
  await vi.waitFor(() => expect(host.querySelector("h1")).toHaveTextContent(listing.name));
}
const clickButton = async (label: string) => {
  const button = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === label
    || button.getAttribute("aria-label") === label);
  expect(button).toBeEnabled();
  await act(async () => button?.click());
};

it.each([
  [false, "Revendication non confirmée"],
  [true, "Revendication confirmée"],
] as const)("présente uniquement le statut de revendication enregistré (%s)", async (value, label) => {
  claimed = value;
  await show();
  expect(host).toHaveTextContent(label);
  expect(host).not.toHaveTextContent("aujourd'hui");
  expect(host).not.toHaveTextContent("Marquer comme vérifiée");
});

it("ouvre uniquement le formulaire des renseignements depuis la modification du résumé", async () => {
  await show();
  await clickButton("Modifier le résumé");
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog).toHaveTextContent("Informations de base");
  expect(dialog).toHaveTextContent("Cette modification ne confirme pas la revendication de la fiche.");
  expect(dialog).not.toHaveTextContent("QMAPS vérifiera vos modifications");
  expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
});

it("ouvre la visibilité et l’état d’activité sans proposer de vérification", async () => {
  await show();
  expect(host).toHaveTextContent("Ouvert / En opération");
  await clickButton("Modifier l’état d’activité");
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog).toHaveTextContent("Statut de l'entreprise");
  expect(dialog).toHaveTextContent("Masqué de la liste publique");
  expect(dialog).not.toHaveTextContent("Marquer comme vérifiée");
  expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
});
