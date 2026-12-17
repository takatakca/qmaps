import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation, useNavigate, type NavigateFunction } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BusinessDetail from "@/pages/BusinessDetail";
import BusinessCard from "@/components/BusinessCard";
import DirectoryMap from "@/components/search/DirectoryMap";
import { directoryAccountKey } from "@/hooks/useDirectoryAccount";
import { ownedListingReturnToSearch, ownedListingUrl } from "@/lib/ownedRoutes";

const legacy = vi.hoisted(() => ({
  from: vi.fn(),
  reviews: vi.fn(),
  profileView: vi.fn(),
  recommendation: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: legacy.from } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/lib/reviewsWithAuthors", () => ({ fetchReviewsWithAuthors: legacy.reviews }));
vi.mock("@/lib/analytics", () => ({ trackBusinessEvent: legacy.profileView }));
vi.mock("@/hooks/useRecommendationEvents", () => ({ trackRecommendationEvent: legacy.recommendation }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/business/DirectoryBookmark", () => ({ default: () => null }));
vi.mock("@/components/business/BookmarkButton", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedGallery", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedReviews", () => ({ default: () => null }));

const first = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const second = "e01de00e-6de9-5663-b09b-18284e356a83";
const endpoint = (id: string) => "/api/v1/browser/places/" + id;
const directoryDetail = (id: string) => "/api/v1/browser/directory/" + id;
const accountEndpoint = "/api/v1/browser/me";
const visitEndpoint = (id: string) => accountEndpoint + "/directory-preferences/" + id;
const guest = () => Response.json({ error: "Connexion requise" }, { status: 401 });
const postsEndpoint = (id: string) => endpoint(id) + "/posts";
const guestSettingsEndpoint = (id: string) => endpoint(id) + "/guest-settings";
const noWaitlist = () => Response.json({ waitlist: false });
const updatedAmenities = (id: string, name: string) => Response.json({ id, name, status: "open",
  attributes: { boolean: { "Wheelchair Accessible": true } } });
const place = (id: string, name: string) => Response.json({ id, name, city: "Montréal" });
const legacyResult = (result: Promise<{ data: null; error: null }>) => {
  legacy.from.mockReturnValue({
    select: () => ({ eq: () => ({ maybeSingle: () => result }) }),
  });
};

let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  legacyResult(Promise.resolve({ data: null, error: null }));
  legacy.reviews.mockResolvedValue([]);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  vi.unstubAllGlobals();
});

function TestCatalogue() {
  const location = useLocation();
  const mapped = new URLSearchParams(location.search).get("vue") === "carte";
  return <>
    <output aria-label="Recherche en cours">{location.pathname + location.search}</output>
    {mapped ? <DirectoryMap places={[{ id: first, name: "Fiche QMAPS", city: "Montréal", address: "",
      latitude: 45.51, longitude: -73.57 }]} /> : <BusinessCard ownedDirectory business={{
      id: first, name: "Fiche QMAPS", category: "Restaurants", image: "/placeholder.svg",
      rating: 0, reviewCount: 0, neighborhood: "Montréal", priceLevel: "", isOpen: false,
      address: "", phone: "", hours: "", description: "", amenities: [], photos: [],
    }} />}
  </>;
}

async function mount(path: string) {
  let navigate!: NavigateFunction;
  function Detail() { navigate = useNavigate(); return <BusinessDetail />; }
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter future={{ v7_startTransition: false, v7_relativeSplatPath: false }} initialEntries={[path]}>
      <Routes>
        <Route path="/business/:id" element={<Detail />} />
        <Route path="/search" element={<TestCatalogue />} />
        <Route path="/city/:citySlug" element={<TestCatalogue />} />
        <Route path="/city/:citySlug/:categorySlug" element={<TestCatalogue />} />
        <Route path="/c/:categorySlug" element={<TestCatalogue />} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>));
  return navigate;
}

describe("business detail catalogue routing", () => {
  it("opens a portable owned link without reading or logging against the legacy catalogue", async () => {
    const request = vi.fn(async (url: string, _options: RequestInit) =>
      url === accountEndpoint ? guest() : url === postsEndpoint(first) ? Response.json([]) :
        url === guestSettingsEndpoint(first) ? noWaitlist() : url === directoryDetail(first)
          ? updatedAmenities(first, "Vrai établissement QMAPS") : place(first, "Vrai établissement QMAPS"));
    vi.stubGlobal("fetch", request);
    await mount(ownedListingUrl(first));
    expect(request.mock.calls.filter(([url]) => url !== accountEndpoint).map(([url, options]) => [url, options.method, options.credentials])).toEqual([
      [endpoint(first), "GET", "same-origin"],
      [guestSettingsEndpoint(first), "GET", "same-origin"],
      [directoryDetail(first), "GET", "same-origin"],
      [postsEndpoint(first), "GET", "same-origin"],
    ]);
    expect(request).toHaveBeenCalledWith(accountEndpoint, expect.objectContaining({ method: "GET" }));
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
    expect(host.querySelector("h1")).toHaveTextContent("Vrai établissement QMAPS");
    expect(host.querySelector('section[aria-label="Commodités"]')).toHaveTextContent("Accessible en fauteuil roulant");
    expect([...host.querySelectorAll("a")].find(link => link.textContent === "Retour à la recherche"))
      .toHaveAttribute("href", "/search?city=Montr%C3%A9al");
    expect(document.head.querySelector("link[rel='canonical']")?.getAttribute("href")).toBe("https://qmaps.ca" + ownedListingUrl(first));
    expect(document.head.querySelector("meta[name='robots']")?.getAttribute("content")).toBe("index,follow");
    expect(legacy.from).not.toHaveBeenCalled();
    expect(legacy.reviews).not.toHaveBeenCalled();
    expect(legacy.profileView).not.toHaveBeenCalled();
  });

  it.each([
    "/search?q=pizza&city=Laval&price=2&rating=4&open=1",
    "/search?q=pizza&city=Laval&price=2&rating=4&open=1&vue=carte",
    "/search",
  ])("keeps the list or map filters via the actual detail return link (%s)", async search => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      url === accountEndpoint ? guest() : url === postsEndpoint(first) ? Response.json([]) : place(first, "Fiche QMAPS")));
    await mount(search);
    const link = host.querySelector<HTMLAnchorElement>('a[href="' + ownedListingUrl(first) + '"]')!;
    expect(link).toHaveTextContent("Fiche QMAPS");
    await act(async () => link.click());
    const back = [...host.querySelectorAll("a")].find(link => link.textContent === "Retour à la recherche");
    expect(back).toHaveAttribute("href", search);
    expect(document.head.querySelector("link[rel='canonical']")).toHaveAttribute("href", "https://qmaps.ca" + ownedListingUrl(first));
    await act(async () => back!.click());
    expect(host.querySelector("output")).toHaveTextContent(search);
  });

  it("keeps the original search filters if an opened listing is unavailable", async () => {
    const search = "/search?city=Laval&price=2";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Indisponible" }, { status: 503 })));
    await mount(search);
    const link = host.querySelector<HTMLAnchorElement>('a[href="' + ownedListingUrl(first) + '"]')!;
    await act(async () => link.click());
    expect(host.querySelector("h1")).toHaveTextContent("Impossible de charger la fiche");
    const back = [...host.querySelectorAll("a")].find(link => link.textContent === "Retour à la recherche");
    expect(back).toHaveAttribute("href", search);
  });

  it.each([
    ["/city/montreal", "Retour à la ville"],
    ["/city/montreal/restaurants", "Retour à la catégorie"],
    ["/c/restaurants", "Retour à la catégorie"],
  ])("returns from a real listing to the originating discovery page (%s)", async (origin, label) => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      url === accountEndpoint ? guest() : url === postsEndpoint(first) ? Response.json([]) :
        url === guestSettingsEndpoint(first) ? noWaitlist() : place(first, "Fiche QMAPS")));
    await mount(origin);
    const card = host.querySelector<HTMLAnchorElement>('a[href="' + ownedListingUrl(first) + '"]')!;
    await act(async () => card.click());
    const back = [...host.querySelectorAll("a")].find(link => link.textContent === label);
    expect(back).toHaveAttribute("href", origin);
    expect(document.head.querySelector("link[rel='canonical']")).toHaveAttribute("href", "https://qmaps.ca" + ownedListingUrl(first));
    await act(async () => back!.click());
    expect(host.querySelector("output")).toHaveTextContent(origin);
  });

  it("keeps the category return when its opened listing cannot be read", async () => {
    const origin = "/city/montreal/restaurants";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Indisponible" }, { status: 503 })));
    await mount(origin);
    const card = host.querySelector<HTMLAnchorElement>('a[href="' + ownedListingUrl(first) + '"]')!;
    await act(async () => card.click());
    expect(host.querySelector("h1")).toHaveTextContent("Impossible de charger la fiche");
    expect([...host.querySelectorAll("a")].find(link => link.textContent === "Retour à la catégorie"))
      .toHaveAttribute("href", origin);
  });

  it("does not treat an unrelated screen as a directory return destination", () => {
    expect(ownedListingReturnToSearch({ directoryPath: "/notifications" }, "Laval"))
      .toEqual({ pathname: "/search", search: "?city=Laval" });
  });

  it.each([first, first.toUpperCase()])("records the direct visit %s for the freshly verified account", async id => {
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === accountEndpoint) return Response.json({ id: "account-direct" });
      if (url === visitEndpoint(first) && options.method === "PUT") return new Response(null, { status: 204 });
      const readPath = url.toLowerCase();
      if (readPath === endpoint(first) || readPath === directoryDetail(first)) return place(first, "Fiche en lien direct");
      if (readPath === guestSettingsEndpoint(first)) return noWaitlist();
      if (readPath === postsEndpoint(first)) return Response.json([]);
      throw new Error("Requête de fiche inattendue");
    });
    vi.stubGlobal("fetch", request);
    const invalidate = vi.spyOn(cache, "invalidateQueries");
    await mount(ownedListingUrl(id));
    expect(host.querySelector("h1")).toHaveTextContent("Fiche en lien direct");
    expect(request.mock.calls.filter(([, options]) => options.method === "PUT")).toEqual([
      [visitEndpoint(first), expect.objectContaining({
        credentials: "same-origin", body: JSON.stringify({ action: "view", accountId: "account-direct" }),
      })],
    ]);
    expect(document.head.querySelector("link[rel='canonical']")).toHaveAttribute("href", "https://qmaps.ca" + ownedListingUrl(first));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["qmaps-directory-preferences", "account-direct"] });
  });

  it.each(["A", "guest", "unavailable", "pending"] as const)(
    "never records the same consultation in account B when the opening session is %s", async initial => {
      let browserAccount = "A";
      let finishDetail!: (response: Response) => void;
      let finishIdentity!: (response: Response) => void;
      const deferredDetail = new Promise<Response>(resolve => { finishDetail = resolve; });
      const deferredIdentity = new Promise<Response>(resolve => { finishIdentity = resolve; });
      const saved: Array<{ id: string; accountId: string }> = [];
      const attempts: Array<{ id: string; accountId: string; viewer: string }> = [];
      const request = vi.fn(async (url: string, options: RequestInit) => {
        if (url === accountEndpoint) {
          if (browserAccount === "B") return Response.json({ id: "B" });
          if (initial === "guest") return guest();
          if (initial === "unavailable") return Response.json({ error: "Indisponible" }, { status: 503 });
          if (initial === "pending") return deferredIdentity;
          return Response.json({ id: "A" });
        }
        if (url === endpoint(first)) return deferredDetail;
        if (url === endpoint(second)) return place(second, "Fiche choisie par B");
        if (options.method === "PUT" && [visitEndpoint(first), visitEndpoint(second)].includes(url)) {
          const id = url.slice(url.lastIndexOf("/") + 1);
          const body = JSON.parse(String(options.body));
          expect(body).toEqual({ action: "view", accountId: expect.any(String) });
          attempts.push({ id, accountId: body.accountId, viewer: browserAccount });
          // Match the API guard: the authenticated browser account must equal the supplied scope.
          if (body.accountId !== browserAccount) return Response.json({ error: "Session modifiée" }, { status: 409 });
          saved.push({ id, accountId: body.accountId });
          return new Response(null, { status: 204 });
        }
        if ([guestSettingsEndpoint(first), guestSettingsEndpoint(second)].includes(url)) return noWaitlist();
        if ([postsEndpoint(first), postsEndpoint(second)].includes(url)) return Response.json([]);
        throw new Error("Requête de fiche inattendue");
      });
      vi.stubGlobal("fetch", request);
      const invalidate = vi.spyOn(cache, "invalidateQueries");
      const navigate = await mount(ownedListingUrl(first));
      expect(request).toHaveBeenCalledWith(endpoint(first), expect.objectContaining({ method: "GET" }));
      expect(attempts).toEqual([]);

      browserAccount = "B";
      await act(async () => finishDetail(place(first, "Fiche ouverte avant le changement")));
      expect(host.querySelector("h1")).toHaveTextContent("Fiche ouverte avant le changement");
      if (initial === "pending") {
        expect(attempts).toEqual([]); // The account read never blocks the public page.
        await act(async () => finishIdentity(Response.json({ id: "A" })));
      }
      expect(saved).toEqual([]);
      const refused = initial === "A" || initial === "pending" ? [{ id: first, accountId: "A", viewer: "B" }] : [];
      expect(attempts).toEqual(refused);
      expect(invalidate).not.toHaveBeenCalled();

      await act(async () => navigate(ownedListingUrl(second)));
      expect(host.querySelector("h1")).toHaveTextContent("Fiche choisie par B");
      expect(attempts).toEqual([...refused, { id: second, accountId: "B", viewer: "B" }]);
      expect(saved).toEqual([{ id: second, accountId: "B" }]);
      expect(invalidate).toHaveBeenCalledExactlyOnceWith({ queryKey: ["qmaps-directory-preferences", "B"] });
    },
  );

  it("does not record a failed detail when the directory card has a cached account", async () => {
    cache.setQueryData(directoryAccountKey, "account-stale");
    const request = vi.fn(async (url: string, options: RequestInit) => options.method === "PUT"
      ? new Response(null, { status: 204 }) : url === accountEndpoint ? Response.json({ id: "account-fresh" })
        : Response.json({ error: "Introuvable" }, { status: 404 }));
    vi.stubGlobal("fetch", request);
    await mount("/search");
    const link = host.querySelector<HTMLAnchorElement>("h3 a");
    expect(link?.getAttribute("href")).toBe(ownedListingUrl(first));
    await act(async () => link!.click());
    expect(host.querySelector("h1")).toHaveTextContent("Commerce introuvable");
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      [endpoint(first), "GET"], [accountEndpoint, "GET"],
    ]);
  });

  it("renders the guest fallback after session expiry without attempting to write a visit", async () => {
    cache.setQueryData(directoryAccountKey, "account-stale");
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (options.credentials === "same-origin") return Response.json({ error: "Session expirée" }, { status: 401 });
      return url === postsEndpoint(first) ? Response.json([]) :
        url === guestSettingsEndpoint(first) ? noWaitlist() : url === directoryDetail(first)
          ? updatedAmenities(first, "Fiche publique de secours") : place(first, "Fiche publique de secours");
    });
    vi.stubGlobal("fetch", request);
    await mount(ownedListingUrl(first));
    expect(host.querySelector("h1")).toHaveTextContent("Fiche publique de secours");
    expect(host.querySelector('section[aria-label="Commodités"]')).toHaveTextContent("Accessible en fauteuil roulant");
    expect(request.mock.calls.map(([url, options]) => [url, options.method, options.credentials])).toEqual([
      [endpoint(first), "GET", "same-origin"],
      [accountEndpoint, "GET", "same-origin"],
      [endpoint(first), "GET", "omit"],
      [guestSettingsEndpoint(first), "GET", "omit"],
      [directoryDetail(first), "GET", "omit"],
      [postsEndpoint(first), "GET", "omit"],
    ]);
  });

  it("does not fall back to a legacy row for a withdrawn owned listing", async () => {
    const request = vi.fn(async (url: string, _options: RequestInit) =>
      url === accountEndpoint ? guest() : Response.json({ error: "Introuvable" }, { status: 404 }));
    vi.stubGlobal("fetch", request);
    await mount(ownedListingUrl(first));
    expect(host.querySelector("h1")).toHaveTextContent("Commerce introuvable");
    expect(document.head.querySelector("meta[name='robots']")?.getAttribute("content")).toBe("noindex,follow");
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      [endpoint(first), "GET"], [accountEndpoint, "GET"],
    ]);
    expect(legacy.from).not.toHaveBeenCalled();
    expect(legacy.reviews).not.toHaveBeenCalled();
  });

  it("retries an unavailable owned detail with the same source only", async () => {
    let detailReads = 0;
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === endpoint(first)) return detailReads++ === 0
        ? Response.json({ error: "Indisponible" }, { status: 503 }) : place(first, "Fiche QMAPS de retour");
      if (url === directoryDetail(first)) return Response.json({ error: "Introuvable" }, { status: 404 });
      return url === accountEndpoint ? guest() : url === guestSettingsEndpoint(first) ? noWaitlist() : Response.json([]);
    });
    vi.stubGlobal("fetch", request);
    await mount(ownedListingUrl(first));
    expect(host.querySelector("h1")).toHaveTextContent("Impossible de charger la fiche");
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer");
    expect(retry).toBeDefined();
    await act(async () => retry!.click());
    expect(host.querySelector("h1")).toHaveTextContent("Fiche QMAPS de retour");
    expect(host.querySelector('section[aria-label="Commodités"]')).toBeNull();
    expect(document.head.querySelector("meta[name='robots']")?.getAttribute("content")).toBe("index,follow");
    expect(request.mock.calls.filter(([url]) => url !== accountEndpoint).map(([url]) => url)).toEqual([
      endpoint(first), endpoint(first), guestSettingsEndpoint(first), directoryDetail(first), postsEndpoint(first),
    ]);
    expect(request.mock.calls.filter(([url]) => url === accountEndpoint).map(([, options]) => options.method)).toEqual(["GET", "GET"]);
    expect(legacy.from).not.toHaveBeenCalled();
  });

  it("keeps the legacy path for unmarked deep links, including the reviews tab", async () => {
    let finishLegacy!: (value: { data: null; error: null }) => void;
    const pending = new Promise<{ data: null; error: null }>(resolve => { finishLegacy = resolve; });
    legacyResult(pending);
    const request = vi.fn(async (url: string) =>
      url === accountEndpoint ? guest() : url === postsEndpoint(first) ? Response.json([]) : place(first, "Fallback QMAPS existant"));
    vi.stubGlobal("fetch", request);
    await mount("/business/" + first + "?tab=reviews");
    expect(legacy.from).toHaveBeenCalledExactlyOnceWith("businesses");
    expect(legacy.reviews).toHaveBeenCalledExactlyOnceWith(first);
    expect(legacy.profileView).toHaveBeenCalledExactlyOnceWith(first, "profile_view", { source: "business_detail" });
    expect(request).not.toHaveBeenCalled();
    await act(async () => finishLegacy({ data: null, error: null }));
    expect(host.querySelector("h1")).toHaveTextContent("Fallback QMAPS existant");
  });

  it("records only one visit with the verified identity after opening a directory card", async () => {
    cache.setQueryData(directoryAccountKey, "account-stale");
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === accountEndpoint) return Response.json({ id: "account-test" });
      if (options.method === "PUT") return new Response(null, { status: 204 });
      return url === postsEndpoint(first) ? Response.json([]) : place(first, "Fiche QMAPS");
    });
    vi.stubGlobal("fetch", request);
    await mount("/search");
    const link = host.querySelector<HTMLAnchorElement>("h3 a");
    expect(link?.getAttribute("href")).toBe(ownedListingUrl(first));
    await act(async () => link!.click());
    expect(host.querySelector("h1")).toHaveTextContent("Fiche QMAPS");
    expect(request).toHaveBeenCalledWith("/api/v1/browser/me/directory-preferences/" + first, expect.objectContaining({
      method: "PUT", credentials: "same-origin", body: JSON.stringify({ action: "view", accountId: "account-test" }),
    }));
    expect(request.mock.calls.filter(([, options]) => options.method === "PUT")).toHaveLength(1);
    expect(request).toHaveBeenCalledWith(endpoint(first), expect.objectContaining({ method: "GET" }));
    expect(legacy.from).not.toHaveBeenCalled();
  });

  it("ignores an outdated account lookup after opening another listing", async () => {
    let completeAccount!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { completeAccount = resolve; });
    let accountReads = 0;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === accountEndpoint) return accountReads++ === 0 ? pending : Response.json({ id: "account-current" });
      if (options.method === "PUT") return new Response(null, { status: 204 });
      if (url === endpoint(first)) return place(first, "Première fiche");
      if (url === endpoint(second)) return place(second, "Deuxième fiche");
      return Response.json([]);
    });
    vi.stubGlobal("fetch", request);
    const navigate = await mount(ownedListingUrl(first));
    expect(host.querySelector("h1")).toHaveTextContent("Première fiche");
    await act(async () => navigate(ownedListingUrl(second)));
    await act(async () => completeAccount(Response.json({ id: "account-prior" })));
    expect(request.mock.calls.find(([url]) => url === accountEndpoint)?.[1].signal?.aborted).toBe(true);
    expect(request.mock.calls.filter(([, options]) => options.method === "PUT")).toEqual([
      [visitEndpoint(second), expect.objectContaining({
        body: JSON.stringify({ action: "view", accountId: "account-current" }),
      })],
    ]);
  });

  it("discards an already loading detail after a second owned link opens", async () => {
    let completeFirst!: (response: Response) => void;
    const initial = new Promise<Response>(resolve => { completeFirst = resolve; });
    const request = vi.fn((url: string, _options: RequestInit) => {
      if (url === endpoint(first)) return initial;
      if (url === accountEndpoint) return Promise.resolve(guest());
      return Promise.resolve(url === postsEndpoint(second) ? Response.json([]) :
        url === guestSettingsEndpoint(second) ? noWaitlist() : url === directoryDetail(second)
          ? updatedAmenities(second, "Deuxième fiche") : place(second, "Deuxième fiche"));
    });
    vi.stubGlobal("fetch", request);
    const navigate = await mount(ownedListingUrl(first));
    await act(async () => navigate(ownedListingUrl(second)));
    expect(request.mock.calls[0][1].signal?.aborted).toBe(true);
    await act(async () => completeFirst(place(first, "Ancienne navigation")));
    expect(host.querySelector("h1")).toHaveTextContent("Deuxième fiche");
    expect(host).not.toHaveTextContent("Ancienne navigation");
    expect(host.querySelector('section[aria-label="Commodités"]')).toHaveTextContent("Accessible en fauteuil roulant");
    expect(request.mock.calls.filter(([url]) => url !== accountEndpoint).map(([url]) => url)).toEqual([
      endpoint(first), endpoint(second), guestSettingsEndpoint(second), directoryDetail(second), postsEndpoint(second),
    ]);
    expect(legacy.from).not.toHaveBeenCalled();
  });
});
