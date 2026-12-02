import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useNavigate, useSearchParams } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import BusinessDetail from "@/pages/BusinessDetail";
import { clientAuthDestination } from "@/lib/clientAuthDestination";

const fake = vi.hoisted(() => ({
  owner: null as { id: string; email: string } | null,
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

const member = { id: "client-de-recette", email: "client@example.test" };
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
  fake.owner = member;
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

function AuthWitness({ onConfirm }: { onConfirm: () => void }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const intent = params.get("next");
  const destination = clientAuthDestination(intent);
  return <section>
    <output data-intent={intent ?? ""} data-destination={destination}>Connexion de recette</output>
    <button type="button" onClick={() => { onConfirm(); fake.owner = member; navigate(destination); }}>Confirmer la connexion de recette</button>
  </section>;
}

async function show(onConfirm: () => void = () => undefined) {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={["/business/" + place]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/business/:id" element={<BusinessDetail />} />
        <Route path="/auth" element={<AuthWitness onConfirm={onConfirm} />} />
        <Route path="/" element={<h2>Accueil de recette</h2>} />
      </Routes>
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
  listing.owner_user_id = member.id;
  await show();
  expect(claimButton("Revendiquer")).toBeUndefined();
  expect(claimButton("Revendiquer ce commerce")).toBeUndefined();
  expect(legacyClaims()).toEqual([]);
});

it("sends a guest to sign in before collecting claim details and returns to the same listing without a write", async () => {
  fake.owner = null;
  await show();
  await act(async () => claimButton("Revendiquer")!.click());
  const guestFields = document.querySelectorAll('[role="dialog"] input, [role="dialog"] textarea').length;
  // On the broken app the guest has to click the form’s submit before it sends
  // them away. Exercise that actual route to capture the lost return intent.
  if (guestFields) {
    const submit = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
      .find(button => button.textContent?.trim() === "Envoyer la demande");
    await act(async () => submit!.click());
  }
  await vi.waitFor(() => expect(host.querySelector("output")).toHaveTextContent("Connexion de recette"));
  const auth = host.querySelector("output")!;
  expect({
    guestFields,
    intent: auth.dataset.intent,
    destination: auth.dataset.destination,
  }).toEqual({ guestFields: 0, intent: "business-claim:" + place, destination: "/business/" + place + "?revendiquer=1" });
  await act(async () => claimButton("Confirmer la connexion de recette")!.click());
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toHaveTextContent(listing.name));
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toHaveTextContent("Courriel professionnel"));
  expect(document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value).toBe("");
  const reads = fake.fetch.mock.calls.filter(([input]) => new URL(String(input)).pathname.endsWith("/business_claim_requests"));
  expect(reads).toHaveLength(1);
  const [url, options] = reads[0];
  expect(new URL(String(url)).searchParams.get("business_id")).toBe("eq." + place);
  expect(new URL(String(url)).searchParams.get("user_id")).toBe("eq." + member.id);
  expect(options.method).toBe("GET");
  expect(fake.fetch.mock.calls.filter(([, options]) => options.method !== "GET")).toEqual([]);
});


it("checks eligibility again after login and does not open a claimed listing’s form", async () => {
  fake.owner = null;
  await show(() => { listing = { ...listing, is_claimed: true }; });
  await act(async () => claimButton("Revendiquer ce commerce")!.click());
  await vi.waitFor(() => expect(host.querySelector("output")).toHaveTextContent("Connexion de recette"));
  await act(async () => claimButton("Confirmer la connexion de recette")!.click());
  await vi.waitFor(() => expect(host.querySelector("h1")).toHaveTextContent(listing.name));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(claimButton("Revendiquer")).toBeUndefined();
  expect(fake.fetch.mock.calls.some(([input]) => new URL(String(input)).pathname.endsWith("/business_claim_requests"))).toBe(false);
  expect(fake.fetch.mock.calls.filter(([, options]) => options.method !== "GET")).toEqual([]);
});

it("accepts only a complete listing UUID for a relative Classic claim destination", () => {
  expect(clientAuthDestination("business-claim:" + place.toUpperCase())).toBe("/business/" + place + "?revendiquer=1");
  for (const value of ["", "saved", place + "\n", place + "/extra", place + "?tab=reviews", "/business/" + place]) {
    expect(clientAuthDestination("business-claim:" + value)).toBe("/");
  }
  expect(clientAuthDestination("review")).toBe("/add-review");
  expect(clientAuthDestination("photo")).toBe("/add-photo");
  expect(clientAuthDestination("add-business")).toBe("/add-business");
  expect(clientAuthDestination("collection:saved")).toBe("/collections?collection=saved");
});
