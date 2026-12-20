import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type NavigateFunction } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Search, { SearchMapRoute } from "@/pages/Search";
import CategoryPage from "@/pages/CategoryPage";

const requests: {
  url: URL;
  signal?: AbortSignal | null;
  credentials?: RequestCredentials;
  reply: (rows: object[], next?: string | null) => void;
  fail: (status: number, error?: string) => void;
}[] = [];
const categoryLookup = vi.hoisted(() => vi.fn());
const categories = [{ id: "23455678-0000-4000-a000-000000000001", slug: "restaurants", name: "Restaurants", parent_id: null }];
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://example.invalid", "test-key", {
    auth: { persistSession: false },
  }) };
});
vi.mock("@/hooks/useAllCategories", () => ({ useAllCategories: categoryLookup, searchCategories: () => categories }));
vi.mock("@/hooks/useRecommendedBusinesses", () => ({ useRecommendedBusinesses: () => ({ recommended: [], loading: false }) }));
vi.mock("@/components/sponsored/SponsoredListings", () => ({ default: () => null }));
vi.mock("@/components/recommendations/DirectoryRecommendations", () => ({ default: () => null }));
vi.mock("@/components/DirectoryBusinessCard", () => ({
  default: ({ business }: { business: { name: string; isOpen: boolean } }) => <p data-open={business.isOpen}>{business.name}</p>,
}));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/search/CategoryPickerDialog", () => ({ default: () => null }));
vi.mock("@/components/search/SearchFiltersSheet", () => ({
  default: ({ open, onOpenNowChange, onTogglePrice, onMinRatingChange, onClearFilters }: {
    open: boolean; onOpenNowChange: (value: boolean) => void; onTogglePrice: (price: number) => void;
    onMinRatingChange: (value: number) => void; onClearFilters: () => void;
  }) => open ? <>
    <button onClick={() => onOpenNowChange(true)}>Ouvert maintenant</button>
    <button onClick={() => onTogglePrice(2)}>Prix 2</button>
    <button onClick={() => onMinRatingChange(4.5)}>Note 4,5</button>
    <button onClick={onClearFilters}>Effacer</button>
  </> : null,
}));

const listing = (id: string, name: string) => ({ id, name, city: "Laval" });
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

async function mount(path = "/search") {
  let navigate!: NavigateFunction;
  function Page() {
    navigate = useNavigate();
    const { search } = useLocation();
    return <><output aria-label="Filtres de l’adresse">{search}</output><Routes>
      <Route path="/search" element={<Search />} />
      <Route path="/business/:id" element={<p>Fiche de recette</p>} />
      <Route path="/c/:categorySlug" element={<CategoryPage />} />
      <Route path="/city/:citySlug/:categorySlug" element={<CategoryPage />} />
    </Routes></>;
  }
  await act(async () => root.render(<MemoryRouter future={{ v7_startTransition: false, v7_relativeSplatPath: false }} initialEntries={[path]}><Page /></MemoryRouter>));
  return navigate;
}

async function click(label: string) {
  const button = [...host.querySelectorAll("button")].find(node => node.textContent?.trim() === label);
  expect(button, label).toBeDefined();
  await act(async () => button!.click());
}

async function typeSearchField(label: string, value: string, focus = false) {
  const field = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  await act(async () => {
    if (focus) field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function addressFilters() {
  return new URLSearchParams(host.querySelector('output[aria-label="Filtres de l’adresse"]')!.textContent!);
}

beforeEach(() => {
  categoryLookup.mockReset().mockReturnValue({ categories, loading: false, error: false, retry: vi.fn() });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>(resolve => {
      function respond(body: object, status = 200) {
        resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
      }
      requests.push({
        url: new URL(String(input), "https://qmaps.ca"),
        signal: init?.signal,
        credentials: init?.credentials,
        reply: (items, next = null) => respond({ items, next }),
        fail: (status, error) => respond({ error }, status),
      });
    }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  requests.length = 0;
  vi.unstubAllGlobals();
});

describe("directory search requests", () => {
  it.each(["/c/pizza", "/city/montreal/pizza"])("does not carry an unverified category from %s into a normal search", async path => {
    await mount(path);
    expect(host).toHaveTextContent("Catégorie introuvable");
    expect(requests).toHaveLength(0);
    await typeSearchField("Recherche intelligente QMAPS", "PPP Pizzeria");
    if (path.startsWith("/c/")) await typeSearchField("Ville au Québec", "Montreal");
    await click("Rechercher");
    expect(addressFilters().has("category")).toBe(false);
    expect(requests).toHaveLength(1);
    expect(Object.fromEntries(requests[0].url.searchParams)).toMatchObject({ q: "PPP Pizzeria", city: "Montréal" });
  });

  it("keeps a verified category when searching from its hub", async () => {
    await mount("/city/montreal/restaurants");
    expect(requests[0].url.searchParams.get("category")).toBe("restaurants");
    await typeSearchField("Recherche intelligente QMAPS", "Pizza");
    await click("Rechercher");
    expect(addressFilters().get("category")).toBe("restaurants");
    expect(Object.fromEntries(requests.at(-1)!.url.searchParams)).toMatchObject({ q: "Pizza", city: "Montréal", category: "restaurants" });
  });

  it("recovers an explicit stale category only when the visitor removes it, preserving the other filters", async () => {
    await mount("/search?q=PPP+Pizzeria&city=Laval&category=pizza&sort=reviews&price=2&vue=carte");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Cette catégorie n’est plus disponible.");
    expect(host).not.toHaveTextContent("Aucun résultat trouvé");
    expect(requests).toHaveLength(0);
    await click("Rechercher");
    expect(addressFilters().get("category")).toBe("pizza");
    expect(requests).toHaveLength(0);
    await click("Retirer le filtre de catégorie");
    expect(addressFilters().get("vue")).toBe("carte");
    expect(addressFilters().has("category")).toBe(false);
    expect(requests).toHaveLength(1);
    expect(Object.fromEntries(requests[0].url.searchParams)).toMatchObject({ q: "PPP Pizzeria", city: "Laval", sort: "reviews", price: "2" });
    expect(requests[0].url.searchParams.has("category")).toBe(false);
  });

  it.each([
    ["Recherche intelligente QMAPS", "x".repeat(151), "La recherche ne peut pas dépasser 150 caractères."],
    ["Ville au Québec", "x".repeat(121), "La ville ne peut pas dépasser 120 caractères."],
  ])("keeps an over-limit draft and never submits it from %s", async (fieldLabel, value, message) => {
    await mount("/search?q=brunch&city=Laval&price=2&sort=rating");
    await typeSearchField(fieldLabel, value);
    await click("Rechercher");
    const field = host.querySelector<HTMLInputElement>(`input[aria-label="${fieldLabel}"]`)!;
    expect(requests).toHaveLength(1);
    expect(field).toHaveValue(value);
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(document.getElementById(field.getAttribute("aria-describedby")!)).toHaveTextContent(message);
    expect(addressFilters().get("q")).toBe("brunch");
    expect(addressFilters().get("city")).toBe("Laval");
  });

  it("lets a visitor repair both over-limit fields from a direct URL without an invalid read", async () => {
    const q = "x".repeat(151), city = "x".repeat(121);
    const applied = new URLSearchParams({ q, city, price: "2", sort: "reviews", vue: "carte" });
    await mount("/search?" + applied);
    expect(requests).toHaveLength(0);
    expect(host).toHaveTextContent("Corrigez la recherche ou la ville, puis sélectionnez Rechercher.");
    expect(host).not.toHaveTextContent("0 résultats chargés");
    expect(host.querySelector('input[aria-label="Recherche intelligente QMAPS"]')).toHaveValue(q);
    expect(host.querySelector('input[aria-label="Ville au Québec"]')).toHaveValue(city);
    expect(host.querySelectorAll('input[aria-invalid="true"]')).toHaveLength(2);
    await typeSearchField("Recherche intelligente QMAPS", " café ");
    await typeSearchField("Ville au Québec", "Montreal");
    expect(requests).toHaveLength(0);
    await click("Rechercher");
    expect(host.querySelectorAll('input[aria-invalid="true"]')).toHaveLength(0);
    expect(requests).toHaveLength(1);
    const filters = requests[0].url.searchParams;
    expect(Object.fromEntries(filters)).toMatchObject({ q: "café", city: "Montréal", price: "2", sort: "reviews" });
    expect(addressFilters().get("vue")).toBe("carte");
  });

  it("accepts the exact limits after trimming and counts characters rather than UTF-8 bytes", async () => {
    const q = "é".repeat(150), city = "a".repeat(120);
    await mount("/search?" + new URLSearchParams({ q: `  ${q}  `, city: ` ${city} ` }));
    expect(requests).toHaveLength(1);
    expect(requests[0].url.searchParams.get("q")).toBe(q);
    expect(requests[0].url.searchParams.get("city")).toBe(city);
    expect(host.querySelectorAll('input[aria-invalid="true"]')).toHaveLength(0);
  });

  it("keeps explicitly applied filters and the map when submitting new text and city", async () => {
    await mount("/search?q=brunch&city=Laval&sort=reviews&price=3&price=2&price=99&price=3&rating=4&open=1" +
      "&service=Offers+Delivery&service=forged&vue=carte&lat=45.5&lng=-73.6&after=old-page&radius=9");
    const previous = requests[0];
    await typeSearchField("Recherche intelligente QMAPS", " café ");
    await typeSearchField("Ville au Québec", "Quebec");
    await click("Rechercher");

    expect(previous.signal?.aborted).toBe(true);
    const next = requests.at(-1)!.url.searchParams;
    const address = addressFilters();
    for (const params of [next, address]) {
      expect(params.get("q")).toBe("café");
      expect(params.get("city")).toBe("Québec");
      expect(params.get("sort")).toBe("reviews");
      expect(params.getAll("price")).toEqual(["2", "3"]);
      expect(params.get("rating")).toBe("4");
      expect(params.get("open")).toBe("1");
      expect(params.getAll("service")).toEqual(["Offers Delivery"]);
      for (const key of ["lat", "lng", "after", "radius"]) expect(params.has(key)).toBe(false);
    }
    expect(address.get("vue")).toBe("carte");
    expect(next.has("vue")).toBe(false);
    expect(host.querySelector('[role="group"][aria-label="Affichage des résultats"] [aria-pressed="true"]')).toHaveTextContent("Carte");
  });

  it("keeps explicit filters when a category suggestion replaces a text search", async () => {
    await mount("/search?q=brunch&city=Laval&price=2&rating=4.5&open=1&service=Offers+Takeout");
    await typeSearchField("Recherche intelligente QMAPS", "restaurants", true);
    const suggestion = [...host.querySelectorAll("button")].find(el => el.textContent?.trim().endsWith("Restaurants"));
    expect(suggestion).toBeEnabled();
    await act(async () => suggestion!.click());

    const next = requests.at(-1)!.url.searchParams;
    for (const params of [next, addressFilters()]) {
      expect(params.get("category")).toBe("restaurants");
      expect(params.get("q") || "").toBe("");
      expect(params.get("city")).toBe("Laval");
      expect(params.getAll("price")).toEqual(["2"]);
      expect(params.get("rating")).toBe("4.5");
      expect(params.get("open")).toBe("1");
      expect(params.getAll("service")).toEqual(["Offers Takeout"]);
    }
  });

  it("retains the applied filters when opening a listing and coming back", async () => {
    const navigate = await mount("/search?city=Laval");
    await click("Filtres");
    await click("Prix 2");
    await click("Note 4,5");
    await click("Ouvert maintenant");
    expect(requests.at(-1)?.url.searchParams.getAll("price")).toEqual(["2"]);
    expect(requests.at(-1)?.url.searchParams.get("rating")).toBe("4.5");
    expect(requests.at(-1)?.url.searchParams.get("open")).toBe("1");
    await act(async () => navigate("/business/recette"));
    expect(host).toHaveTextContent("Fiche de recette");
    await act(async () => navigate(-1));
    const restored = requests.at(-1)!.url.searchParams;
    expect(restored.get("city")).toBe("Laval");
    expect(restored.getAll("price")).toEqual(["2"]);
    expect(restored.get("rating")).toBe("4.5");
    expect(restored.get("open")).toBe("1");
    await click("Filtres (3)");
    await click("Effacer");
    const cleared = requests.at(-1)!.url.searchParams;
    expect(cleared.get("city")).toBe("Laval");
    for (const key of ["price", "rating", "open"]) expect(cleared.has(key)).toBe(false);
  });

  it("restores the chosen portable sort after opening a listing and returning to results", async () => {
    const navigate = await mount("/search?city=Laval&price=2");
    const select = host.querySelector<HTMLSelectElement>('select[aria-label="Trier les résultats"]')!;
    await act(async () => {
      select.value = "newest";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(addressFilters().get("sort")).toBe("newest");
    expect(requests.at(-1)?.url.searchParams.get("sort")).toBe("newest");
    await act(async () => navigate("/business/recette"));
    expect(host).toHaveTextContent("Fiche de recette");
    await act(async () => navigate(-1));
    expect(host.querySelector('select[aria-label="Trier les résultats"]')).toHaveValue("newest");
    expect(requests.at(-1)?.url.searchParams.get("sort")).toBe("newest");
    expect(requests.at(-1)?.url.searchParams.get("price")).toBe("2");
  });

  it("keeps using distance locally without carrying the sort or coordinates in the return link", async () => {
    vi.stubGlobal("navigator", { userAgent: navigator.userAgent, geolocation: {
      getCurrentPosition: (success: PositionCallback) => success({
        coords: { latitude: 45.5674, longitude: -73.5912 },
      } as GeolocationPosition),
    } });
    const navigate = await mount("/search?city=Laval&sort=rating");
    const select = host.querySelector<HTMLSelectElement>('select[aria-label="Trier les résultats"]')!;
    await act(async () => {
      select.value = "distance";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    for (const key of ["sort", "lat", "lng"]) expect(addressFilters().has(key)).toBe(false);
    expect(requests.at(-1)?.url.searchParams.get("sort")).toBe("distance");
    expect(requests.at(-1)?.url.searchParams.get("lat")).toBe("45.567");
    expect(requests.at(-1)?.url.searchParams.get("lng")).toBe("-73.591");
    await act(async () => navigate("/business/recette"));
    await act(async () => navigate(-1));
    expect(host.querySelector('select[aria-label="Trier les résultats"]')).toHaveValue("recommended");
    expect(requests.at(-1)?.url.searchParams.get("lat")).toBeNull();
  });

  it("reads only valid filter values from a portable search link, without importing coordinates", async () => {
    await mount("/search?city=Laval&sort=distance&price=3&price=99&price=1&price=3&rating=4&open=1&lat=45.5&lng=-73.6");
    const request = requests[0].url.searchParams;
    expect(request.getAll("price")).toEqual(["1", "3"]);
    expect(request.get("rating")).toBe("4");
    expect(request.get("open")).toBe("1");
    expect(request.get("sort")).toBe("recommended");
    expect(request.has("lat")).toBe(false);
    expect(request.has("lng")).toBe(false);
  });

  it("uses the same paginated results on the map, groups markers and preserves search filters", async () => {
    const firstId = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
    const demo = { id: "a9bf0001-0000-4000-8000-000000000002", name: "QMAPS Démo — Café du quartier", city: "Laval", latitude: 45.61, longitude: -73.73 };
    await act(async () => { await import("@/components/search/DirectoryMap"); });
    await mount("/search?category=restaurants&city=Laval");
    await act(async () => requests[0].reply([
      { ...listing(firstId, "Cuisine A"), latitude: 45.57, longitude: -73.68 },
      { ...listing("two", "Cuisine B"), latitude: 45.57, longitude: -73.68 },
      { ...listing("unknown", "Sans coordonnées"), latitude: null, longitude: -73.70 },
      demo,
    ], "extra"));
    expect(host).toHaveTextContent("Sans coordonnées");
    await click("Carte");
    const map = () => host.querySelector('[aria-label="Fiches à l’emplacement choisi"]');
    await vi.waitFor(() => expect(map()).toHaveTextContent("2 fiches au même emplacement"));
    expect(host.querySelector('button[aria-label="Afficher 2 fiches à Laval, dont Cuisine A"]')).toHaveAttribute("aria-pressed", "true");
    expect(host).toHaveTextContent("1 fiche sans coordonnées reste accessible dans Liste");
    expect(host).not.toHaveTextContent("Café du quartier");
    expect(map()?.querySelector('a[href="/business/' + firstId + '?annuaire=qmaps"]')).toHaveTextContent("Cuisine A");
    expect(requests).toHaveLength(1);

    await click("Voir plus de résultats");
    expect(requests[1].url.searchParams.get("category")).toBe("restaurants");
    expect(requests[1].url.searchParams.get("city")).toBe("Laval");
    expect(requests[1].url.searchParams.get("after")).toBe("extra");
    expect(requests[1].url.searchParams.has("vue")).toBe(false);
    await act(async () => requests[1].reply([{ ...listing("three", "Cuisine C"), latitude: 45.62, longitude: -73.72 }]));
    const other = host.querySelector<HTMLButtonElement>('button[aria-label="Afficher Cuisine C à Laval"]')!;
    expect(other).toBeEnabled();
    await act(async () => other.click());
    expect(map()).toHaveTextContent("Cuisine C");
    expect(map()).not.toHaveTextContent("Cuisine A");

    await click("Liste");
    expect(host).toHaveTextContent("Sans coordonnées");
    expect(host).toHaveTextContent("Cuisine C");
    expect(requests).toHaveLength(2);
  });

  it("routes /map to the filter-preserving view and offers the list when none can be mapped", async () => {
    await act(async () => root.render(<MemoryRouter future={{ v7_startTransition: false, v7_relativeSplatPath: false }} initialEntries={["/map?city=Laval&category=restaurants"]}>
      <Routes><Route path="/map" element={<SearchMapRoute />} /><Route path="/search" element={<Search />} /></Routes>
    </MemoryRouter>));
    expect(requests).toHaveLength(1);
    expect(requests[0].url.searchParams.get("city")).toBe("Laval");
    expect(requests[0].url.searchParams.get("category")).toBe("restaurants");
    await act(async () => requests[0].reply([listing("no-coords", "Commerce sans point")]));
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune fiche réelle avec des coordonnées valides à afficher sur la carte."));
    expect(host).toHaveTextContent("1 fiche sans coordonnées valides reste accessible dans Liste.");
    expect(host.querySelector('[role="group"][aria-label="Affichage des résultats"] button[aria-pressed="true"]')).toHaveTextContent("Carte");
    await click("Liste");
    expect(host).toHaveTextContent("Commerce sans point");
    expect(requests).toHaveLength(1);
  });

  it("keeps the city on category matches and ignores late results after navigation", async () => {
    const navigate = await mount("/search?q=restaurants&city=Montreal");
    const first = requests[0];
    expect(first.url.pathname).toBe("/api/v1/browser/directory/results");
    expect(first.url.searchParams.get("limit")).toBe("24");
    expect(first.url.searchParams.get("city")).toBe("Montréal");
    expect(first.url.searchParams.get("q")).toBe("restaurants");
    expect(first.url.searchParams.getAll("match")).toEqual(["23455678-0000-4000-a000-000000000001"]);
    expect(first.url.searchParams.has("lat")).toBe(false);
    await act(async () => navigate("/search?category=restaurants&city=Laval"));
    const next = requests[1];
    expect(first.signal?.aborted).toBe(true);
    expect(next.url.searchParams.get("category")).toBe("restaurants");
    expect(next.url.searchParams.get("city")).toBe("Laval");
    await act(async () => next.reply([listing("new", "Laval result")], "old-scope"));
    await act(async () => first.reply([listing("old", "Stale result")]));
    expect(host).toHaveTextContent("Laval result");
    expect(host).not.toHaveTextContent("Stale result");
    await act(async () => navigate("/search?category=restaurants&city=Laval&service=Offers+Delivery"));
    expect(host).not.toHaveTextContent("Laval result");
    expect(requests).toHaveLength(3);
    expect(requests[2].url.searchParams.getAll("service")).toEqual(["Offers Delivery"]);
    expect(requests[2].url.searchParams.has("after")).toBe(false);
    await act(async () => requests[2].reply([listing("delivery", "Laval delivery")]));
    expect(host).toHaveTextContent("Laval delivery");
  });

  it("still paginates the same directory text search without taxonomy aliases if lookup fails", async () => {
    categoryLookup.mockReturnValue({ categories, loading: false, error: true, retry: vi.fn() });
    const q = "Préparation d'impôts";
    await mount("/search?" + new URLSearchParams({ q, city: "Laval", service: "Offers Delivery" }));
    expect(requests).toHaveLength(1);
    expect(requests[0].url.pathname).toBe("/api/v1/browser/directory/results");
    expect(requests[0].url.searchParams.get("q")).toBe(q);
    expect(requests[0].url.searchParams.get("city")).toBe("Laval");
    expect(requests[0].url.searchParams.get("service")).toBe("Offers Delivery");
    expect(requests[0].url.searchParams.has("match")).toBe(false);
    expect(requests[0].url.searchParams.has("category")).toBe(false);
    await act(async () => requests[0].reply([listing("one", "Conseils fiscaux A")], "after-first"));
    expect(host).toHaveTextContent("Catégories indisponibles. La recherche par texte reste active.");
    expect(host).toHaveTextContent("Conseils fiscaux A");
    await click("Voir plus de résultats");
    expect(requests).toHaveLength(2);
    const { searchParams } = requests[1].url;
    expect(searchParams.get("after")).toBe("after-first");
    searchParams.delete("after");
    expect(searchParams.toString()).toBe(requests[0].url.searchParams.toString());
    await act(async () => requests[1].reply([listing("two", "Conseils fiscaux B")]));
    expect(host).toHaveTextContent("Conseils fiscaux B");
  });

  it.each([
    { category: "restaurants", error: true, message: "Impossible de charger les résultats." },
    { category: "categorie-inconnue", error: false, message: "Cette catégorie n’est plus disponible." },
  ])("does not broaden an explicit $category category when it cannot be verified", async ({ category, error, message }) => {
    categoryLookup.mockReturnValue({ categories, loading: false, error, retry: vi.fn() });
    await mount(`/search?category=${category}&q=Pizza`);
    expect(requests).toHaveLength(0);
    expect(host).toHaveTextContent(message);
    expect(host).not.toHaveTextContent("La recherche par texte reste active");
  });

  it("loads another page only when asked, retries in place and deduplicates reappearing listings", async () => {
    await mount("/search?city=Laval");
    const pageOne = listing("one", "Premier commerce");
    await act(async () => requests[0].reply([pageOne], "continue-1"));
    expect(host).toHaveTextContent("1 résultat affiché");
    expect(requests).toHaveLength(1);
    await click("Voir plus de résultats");
    expect(requests[1].url.searchParams.get("after")).toBe("continue-1");
    expect(requests[1].url.searchParams.get("city")).toBe("Laval");
    await act(async () => requests[1].fail(503));
    expect(host).toHaveTextContent("Premier commerce");
    await click("Réessayer de charger la suite");
    expect(requests[2].url.searchParams.get("after")).toBe("continue-1");
    await act(async () => requests[2].reply([pageOne, listing("two", "Deuxième commerce")]));
    expect(host).toHaveTextContent("2 résultats affichés");
    expect([...host.querySelectorAll("p")].filter(p => p.textContent === "Premier commerce")).toHaveLength(1);
    expect(host).toHaveTextContent("Deuxième commerce");
    expect(host).not.toHaveTextContent("Voir plus de résultats");
  });

  it("does not show the final empty state while the server has more candidates", async () => {
    await mount("/search?service=Offers+Delivery");
    await act(async () => requests[0].reply([], "later"));
    expect(host).toHaveTextContent("D’autres fiches sont à vérifier");
    expect(host).not.toHaveTextContent("Aucun résultat trouvé");
    await click("Voir plus de résultats");
    await act(async () => requests[1].reply([]));
    expect(host).toHaveTextContent("Aucun résultat trouvé");
  });

  it("presents the server-confirmed open status rather than recomputing it against the device timezone", async () => {
    await mount();
    const business = { ...listing("open", "Commerce ouvert"), status: "open", is_open: false };
    await act(async () => requests[0].reply([business]));
    expect(host.querySelector("p[data-open]")).toHaveAttribute("data-open", "false");
    await click("Filtres");
    await click("Ouvert maintenant");
    expect(requests[1].url.searchParams.get("open")).toBe("1");
    await act(async () => requests[1].reply([business]));
    expect(host.querySelector("p[data-open]")).toHaveAttribute("data-open", "true");
  });

  it.each([401, 409])("never appends guest rows when a session continuation returns %s", async status => {
    await mount();
    await act(async () => requests[0].reply([listing("private", "Session listing")], "session-cursor"));
    await click("Voir plus de résultats");
    expect(requests[1].credentials).toBe("same-origin");
    await act(async () => requests[1].fail(status, status === 401 ? "Session expirée" : "Curseur périmé"));
    expect(requests).toHaveLength(2);
    expect(host).not.toHaveTextContent("Session listing");
    await click("Relancer la recherche");
    expect(requests[2].url.searchParams.has("after")).toBe(false);
    expect(requests[2].credentials).toBe("same-origin");
  });

  it("keeps guest credentials on continuations when the initial session is explicitly rejected", async () => {
    await mount();
    await act(async () => requests[0].fail(401, "Session invalide"));
    expect(requests[1].credentials).toBe("omit");
    expect(requests[1].url.searchParams.has("after")).toBe(false);
    await act(async () => requests[1].reply([listing("public", "Guest listing")], "guest-cursor"));
    await click("Voir plus de résultats");
    expect(requests[2].credentials).toBe("omit");
    expect(requests[2].url.searchParams.get("after")).toBe("guest-cursor");
    await act(async () => requests[2].reply([]));
    expect(host).toHaveTextContent("Guest listing");
  });
});
