import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ownedMerchantUrl } from "@/lib/ownedRoutes";
import CategoryPage from "@/pages/CategoryPage";
import CityPage from "@/pages/CityPage";

const { topPlaces, directoryResults, useAllCategories } = vi.hoisted(() => ({
  topPlaces: vi.fn(),
  directoryResults: vi.fn(),
  useAllCategories: vi.fn(),
}));

vi.mock("@/lib/ownedDirectory", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/ownedDirectory")>(), topPlaces, directoryResults,
}));
vi.mock("@/hooks/useAllCategories", () => ({ useAllCategories }));
vi.mock("@/hooks/useRecommendedBusinesses", () => ({
  useRecommendedBusinesses: () => ({ recommended: [], loading: false }),
}));
vi.mock("@/components/SearchBar", () => ({ default: () => null }));
vi.mock("@/components/BusinessCard", () => ({ default: ({ business }: { business: { name: string } }) => <p data-business>{business.name}</p> }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/Seo", () => ({ default: () => null }));
vi.mock("@/components/sponsored/SponsoredListings", () => ({ default: () => null }));
vi.mock("@/components/recommendations/DirectoryRecommendations", () => ({ default: () => null }));

const restaurants = { id: "41adb0c2-5c03-47ab-b3d0-cba7cb42d308", slug: "restaurants", name: "Restaurants" };
let host: HTMLDivElement;
let root: Root;

function AccountDestination() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}

async function open(path: string) {
  await act(async () => root.render(
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/city/:citySlug" element={<CityPage />} />
        <Route path="/c/:categorySlug" element={<CategoryPage />} />
        <Route path="/city/:citySlug/:categorySlug" element={<CategoryPage />} />
        <Route path="/compte" element={<AccountDestination />} />
      </Routes>
    </MemoryRouter>,
  ));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  topPlaces.mockReset().mockResolvedValue([]);
  directoryResults.mockReset().mockResolvedValue({ items: [], next: null });
  useAllCategories.mockReset().mockReturnValue({ categories: [restaurants], loading: false, error: false });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function expectNoMerchantAction() {
  expect(host.querySelector(`a[href="${ownedMerchantUrl}"]`)).toBeNull();
  expect(host.querySelector('a[href="/add-business"]')).toBeNull();
}

describe("merchant entry from the public QMAPS directory", () => {
  it.each([
    ["/city/montreal", "city=Montr%C3%A9al", 20],
    ["/c/restaurants", "category=restaurants&sort=rating", null],
    ["/city/montreal/restaurants", "category=restaurants&city=Montr%C3%A9al&sort=rating", null],
  ] as const)("opens the owned account from empty %s", async (path, query, limit) => {
    await open(path);

    if (limit === null) {
      expect(directoryResults).toHaveBeenCalledExactlyOnceWith(query, expect.any(AbortSignal));
      expect(topPlaces).not.toHaveBeenCalled();
    } else {
      expect(topPlaces).toHaveBeenCalledExactlyOnceWith(new URLSearchParams(query), limit, expect.any(AbortSignal));
      expect(directoryResults).not.toHaveBeenCalled();
    }
    expect(host.querySelector('a[href="/add-business"]')).toBeNull();
    const action = host.querySelector<HTMLAnchorElement>(`a[href="${ownedMerchantUrl}"]`);
    expect(action).toHaveTextContent(/ajouter une entreprise/i);
    await act(async () => action!.click());
    expect(host.querySelector("output")).toHaveTextContent(ownedMerchantUrl);
  });

  it("does not offer registration for an unknown category", async () => {
    await open("/c/introuvable");
    expect(host).toHaveTextContent("Catégorie introuvable");
    expect(topPlaces).not.toHaveBeenCalled();
    expect(directoryResults).not.toHaveBeenCalled();
    expectNoMerchantAction();
  });

  it.each([
    ["/city/montreal", "Impossible de charger les commerces de cette ville."],
    ["/c/restaurants", "Impossible de charger cette catégorie pour le moment."],
    ["/city/montreal/restaurants", "Impossible de charger cette catégorie pour le moment."],
  ] as const)("does not present a directory failure as an empty %s", async (path, message) => {
    topPlaces.mockRejectedValue(new Error("Annuaire indisponible"));
    directoryResults.mockRejectedValue(new Error("Annuaire indisponible"));
    await open(path);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent(message);
    expectNoMerchantAction();
  });

  it("does not offer registration when the public taxonomy is unavailable", async () => {
    useAllCategories.mockReturnValue({ categories: [], loading: false, error: true });
    await open("/city/montreal/restaurants");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger cette catégorie");
    expect(topPlaces).not.toHaveBeenCalled();
    expect(directoryResults).not.toHaveBeenCalled();
    expectNoMerchantAction();
  });
});


describe("city and category continuation", () => {
  const place = (id: string, name: string) => ({ id, name, city: "Montréal", slug: id, business_categories: [] });
  const continuation = { after: "safe-opaque-cursor", credentials: "same-origin" };
  const filters = "category=restaurants&city=Montr%C3%A9al&sort=rating";

  function findButton(text: string) {
    return [...host.querySelectorAll<HTMLButtonElement>("button")].find(el => el.textContent === text);
  }

  it("appends results only on demand, with the same city and category and without duplicates", async () => {
    const first = place("p-one", "Première fiche");
    directoryResults.mockResolvedValueOnce({ items: [first], next: continuation });
    directoryResults.mockResolvedValueOnce({ items: [first, place("p-two", "Deuxième fiche")], next: null });
    await open("/city/montreal/restaurants");
    expect(directoryResults).toHaveBeenCalledTimes(1);
    await act(async () => findButton("Voir plus de résultats")!.click());
    expect(directoryResults).toHaveBeenNthCalledWith(2, filters, expect.any(AbortSignal), continuation);
    expect([...host.querySelectorAll("[data-business]")].map(item => item.textContent)).toEqual(["Première fiche", "Deuxième fiche"]);
    expect(findButton("Voir plus de résultats")).toBeUndefined();
  });

  it("keeps the first page visible if the next page fails and uses the same cursor on retry", async () => {
    const first = place("p-one", "Première fiche");
    directoryResults.mockResolvedValueOnce({ items: [first], next: continuation });
    directoryResults.mockRejectedValueOnce(new Error("Lecture interrompue"));
    directoryResults.mockResolvedValueOnce({ items: [place("p-two", "Deuxième fiche")], next: null });
    await open("/city/montreal/restaurants");
    await act(async () => findButton("Voir plus de résultats")!.click());
    expect(host.querySelector("[role='alert']")).toHaveTextContent("Impossible de charger la suite");
    expect(host.querySelector("[data-business]")).toHaveTextContent("Première fiche");
    await act(async () => findButton("Réessayer de charger la suite")!.click());
    expect(directoryResults).toHaveBeenNthCalledWith(3, filters, expect.any(AbortSignal), continuation);
    expect(host.querySelectorAll("[data-business]")).toHaveLength(2);
  });

  it("lets a visitor bypass an empty category without losing the city", async () => {
    await open("/city/montreal/restaurants");
    const search = [...host.querySelectorAll("a")].find(link => link.textContent === "Chercher un commerce par nom");
    expect(search?.getAttribute("href")).toBe("/search?city=Montr%C3%A9al");
  });

  it("recovers the same city after a failed read without presenting empty results", async () => {
    topPlaces.mockRejectedValueOnce(new Error("Lecture interrompue"));
    topPlaces.mockResolvedValueOnce([place("p-one", "Première fiche")]);
    await open("/city/montreal");
    expect(host.querySelector("[role='alert']")).toHaveTextContent("Impossible de charger les commerces de cette ville");
    expectNoMerchantAction();
    const retry = findButton("Réessayer de charger les commerces");
    expect(retry).toBeEnabled();
    await act(async () => retry!.click());
    expect(topPlaces).toHaveBeenNthCalledWith(2, new URLSearchParams({ city: "Montréal" }), 20, expect.any(AbortSignal));
    expect(host.querySelector("[data-business]")).toHaveTextContent("Première fiche");
    expect(host.querySelector("[role='alert']")).toBeNull();
  });

  it("rereads the taxonomy before retrieving the same filtered category", async () => {
    const retry = vi.fn(() => {
      useAllCategories.mockReturnValue({ categories: [restaurants], loading: false, error: false, retry });
    });
    useAllCategories.mockReturnValue({ categories: [], loading: false, error: true, retry });
    directoryResults.mockResolvedValue({ items: [place("p-one", "Première fiche")], next: null });
    await open("/city/montreal/restaurants");
    expect(host.querySelector("[role='alert']")).toHaveTextContent("Impossible de charger cette catégorie");
    expectNoMerchantAction();
    expect(directoryResults).not.toHaveBeenCalled();
    const retryButton = findButton("Recharger les catégories");
    expect(retryButton).toBeEnabled();
    await act(async () => retryButton!.click());
    expect(retry).toHaveBeenCalledOnce();
    // Re-render after the mocked hook publishes its new status.
    await open("/city/montreal/restaurants");
    expect(directoryResults).toHaveBeenCalledExactlyOnceWith(filters, expect.any(AbortSignal));
    expect(host.querySelector("[data-business]")).toHaveTextContent("Première fiche");
  });

  it("links the limited city selection to the full paginated search", async () => {
    await open("/city/montreal");
    const search = [...host.querySelectorAll("a")].find(link => link.textContent === "Parcourir toutes les fiches à Montréal");
    expect(search?.getAttribute("href")).toBe("/search?city=Montr%C3%A9al");
  });
});
