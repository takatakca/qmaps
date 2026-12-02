import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useNavigate, useSearchParams } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import BusinessDetail from "@/pages/BusinessDetail";
import { clientAuthDestination } from "@/lib/clientAuthDestination";
import { exampleListings } from "@/lib/ownedListingIdentity.mjs";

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
  photos: [], owner_user_id: null as string | null, avg_rating: 0, reviews_count: 0, business_history: null as string | null,
};
let listing = { ...draft };
let lookupId = place;
let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  listing = { ...draft };
  lookupId = place;
  fake.owner = member;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  fake.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    if (options.method !== "GET") return new Response(null, { status: 201 });
    if (url.pathname === "/rest/v1/businesses" && url.searchParams.get("id") === "eq." + lookupId)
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
    <MemoryRouter initialEntries={["/business/" + lookupId]}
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

const specialties = "Pain au levain façonné sur place.\nPâtisseries sans gluten le samedi.";

it("affiche une seule fois la description Classic publique, distincte de l’historique et du SEO", async () => {
  fake.owner = null;
  listing = { ...listing, is_claimed: true, description: specialties, business_history: "Notre atelier a ouvert en 2004." };
  await show();
  const description = host.querySelector('section[aria-label="À propos du commerce"]');
  expect(description?.querySelector("p")?.textContent).toBe(specialties);
  expect(host.textContent?.split(specialties)).toHaveLength(2);
  expect(host).toHaveTextContent("Notre atelier a ouvert en 2004.");
  expect(document.head.querySelector('meta[name="description"]')?.getAttribute("content")).toBe(specialties);
  expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
});

it.each(["hidden", "demo", "different-id", "blank"])("n’affiche pas de description Classic inadmissible (%s)", async mode => {
  listing.description = specialties;
  if (mode === "hidden") {
    listing.is_active = false;
    listing.owner_user_id = member.id;
  } else if (mode === "demo") {
    [lookupId, listing.name] = Object.entries(exampleListings as Record<string, string>)[0];
    listing.id = lookupId;
  } else if (mode === "different-id") {
    listing.id = "d042ac19-4827-4d1c-8f00-9ff7ca3053b4";
  } else {
    listing.description = "  \n ";
  }
  await show();
  expect(host.querySelector('section[aria-label="À propos du commerce"]')).toBeNull();
  expect(host.textContent).not.toContain(specialties);
});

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
