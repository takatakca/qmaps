import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import BusinessDetail from "@/pages/BusinessDetail";

const fake = vi.hoisted(() => ({
  owner: { id: "client-de-recette", email: "client@example.test" },
  fetch: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.owner }) }));
vi.mock("@/lib/analytics", () => ({ trackBusinessEvent: vi.fn() }));
vi.mock("@/hooks/useRecommendationEvents", () => ({ trackRecommendationEvent: vi.fn() }));
vi.mock("@/lib/reviewsWithAuthors", () => ({ fetchReviewsWithAuthors: async () => [] }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/business/DirectoryBookmark", () => ({ default: () => null }));
vi.mock("@/components/business/BookmarkButton", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const place = "de1b0001-0000-4000-8000-000000000001";
const draft = {
  id: place, name: "Marché de recette", city: "Montréal", address: "12 rue de recette",
  description: "Une fiche locale", country: "CA", is_active: true, is_claimed: false,
  photos: [], owner_user_id: null as string | null, avg_rating: 0, reviews_count: 0,
};
let listing = { ...draft };
let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  listing = { ...draft };
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  fake.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    if (options.method !== "GET") return new Response(null, { status: 201 });
    if (url.pathname === "/rest/v1/businesses" && url.searchParams.get("id") === "eq." + place)
      return Response.json([listing]);
    return Response.json([]);
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  cache.clear();
  vi.unstubAllGlobals();
});

async function show() {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={["/business/" + place]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes><Route path="/business/:id" element={<BusinessDetail />} /></Routes>
    </MemoryRouter>
  </QueryClientProvider>));
  await vi.waitFor(() => expect(host.querySelector("h1")).toHaveTextContent(listing.name));
}

const claimButton = (name: string) => [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === name);
const legacyClaims = () => fake.fetch.mock.calls.filter(([input]) => new URL(String(input)).pathname.endsWith("/business_claims"));

it.each(["Revendiquer", "Revendiquer ce commerce"])("ouvre le formulaire documenté, sans demande automatique (%s)", async label => {
  await show();
  expect(claimButton(label)).toBeEnabled();
  await act(async () => claimButton(label)?.click());
  expect(fake.fetch.mock.calls.filter(([, options]) => options.method !== "GET")).toEqual([]);
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toHaveTextContent("Courriel professionnel"));
  expect(document.querySelector('[role="dialog"]')).toHaveTextContent(listing.name);
  expect(legacyClaims()).toEqual([]);
});

it("ne présente aucun bouton de revendication au propriétaire actuel d’une fiche non vérifiée", async () => {
  listing.owner_user_id = fake.owner.id;
  await show();
  expect(claimButton("Revendiquer")).toBeUndefined();
  expect(claimButton("Revendiquer ce commerce")).toBeUndefined();
  expect(legacyClaims()).toEqual([]);
});
