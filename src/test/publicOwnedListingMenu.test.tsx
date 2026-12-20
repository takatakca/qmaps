import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicOwnedListing from "@/components/business/PublicOwnedListing";

vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedGallery", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedReviews", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedWaitlistAvailability", () => ({ default: () => null }));

const a = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const b = "e01de00e-6de9-5663-b09b-18284e356a83";
const example = "a9bf0001-0000-4000-8000-000000000002";
const placePath = (id: string) => `/api/v1/browser/places/${id}`;
const menuPath = (id: string) => `${placePath(id)}/menu`;
const place = (id: string, fields: Record<string, unknown> = {}) => ({
  id, name: id === a ? "Commerce A" : "Commerce B", city: "Montréal", ...fields,
});
const menuItem = (suffix: number, name: string, fields: Record<string, unknown> = {}) => ({
  id: `11111111-1111-4111-a111-${String(suffix).padStart(12, "0")}`,
  name, description: null, category: null, price_cents: null, currency: null, ...fields,
});
const menuReply = (placeId: string, items: unknown[]) => Response.json({ placeId, items });
const money = (cents: number, currency: string) => new Intl.NumberFormat("fr-CA", {
  style: "currency", currency,
}).format(cents / 100);

function deferred() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
}

let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient();
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  cache.clear();
  host.remove();
  vi.unstubAllGlobals();
});

function mockReads(respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const request = vi.fn(async (url: string, init: RequestInit) => {
    if (url === "/api/v1/browser/me") return Response.json({ error: "Connexion requise" }, { status: 401 });
    if (url.startsWith("/api/v1/browser/directory/")) return Response.json({}, { status: 404 });
    if (url.endsWith("/posts")) return Response.json([]);
    return respond(url, init);
  });
  vi.stubGlobal("fetch", request);
  return request;
}

async function show(id: string) {
  await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <PublicOwnedListing id={id} />
  </MemoryRouter></QueryClientProvider>));
}

function menuHeading() {
  return [...host.querySelectorAll("h2")].find(heading => heading.textContent === "Menu");
}

describe("canonical public listing menu", () => {
  it("keeps the guest listing visible and retries its exact menu after the menu stops responding", async () => {
    vi.useFakeTimers();
    let menuRequests = 0;
    const request = mockReads((url, options) => {
      if (url === placePath(a)) return options.credentials === "same-origin"
        ? Response.json({ error: "Session expirée" }, { status: 401 })
        : Response.json(place(a, { menu_available: true }));
      if (url === menuPath(a)) {
        return ++menuRequests === 1 ? new Promise(() => {}) : menuReply(a, [menuItem(1, "Menu retrouvé")]);
      }
      throw new Error("Unexpected request");
    });
    await show(a);
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host.querySelector("h1")).toHaveTextContent("Commerce A");
    expect(host).toHaveTextContent("Impossible de charger le menu.");
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer le menu");
    await act(async () => retry!.click());
    expect(host).toHaveTextContent("Menu retrouvé");
    const menuCalls = request.mock.calls.filter(([url]) => url === menuPath(a));
    expect(menuCalls.map(([, options]) => options.credentials)).toEqual(["omit", "omit"]);
    expect(menuCalls[0][1].signal?.aborted).toBe(true);
    expect(request.mock.calls.filter(([url]) => url === placePath(a))).toHaveLength(2);
  });

  it("reads once only after the matching detail advertises the menu, and shows exact public text and prices", async () => {
    const detail = deferred();
    const request = mockReads(url => {
      if (url === placePath(a)) return detail.promise;
      if (url === menuPath(a)) return menuReply(a, [
        menuItem(1, "Pizza aux champignons", {
          category: "Plats", description: "Mozzarella <b>fraîche</b>", price_cents: 1375, currency: "USD",
          photo_url: "https://example.invalid/photo.jpg", url: "https://example.invalid/checkout",
        }),
        menuItem(2, "Verre d’eau", { category: "Boissons", price_cents: 0, currency: "CAD" }),
        menuItem(3, "Plat sur demande", { category: "Plats" }),
        menuItem(4, "Article sans métadonnées fiables", {
          category: { label: "Catégorie illisible" }, description: 987654, price_cents: 9191, currency: "INVALIDE",
        }),
      ]);
      throw new Error("Unexpected request");
    });
    await show(a);
    expect(request).not.toHaveBeenCalledWith(menuPath(a), expect.anything());
    await act(async () => detail.resolve(Response.json(place(a, { menu_available: true }))));

    expect(request.mock.calls.filter(([url]) => url === menuPath(a))).toEqual([[menuPath(a), expect.objectContaining({
      credentials: "same-origin", method: "GET", cache: "no-store", signal: expect.any(AbortSignal),
    })]]);
    expect(menuHeading()).toBeVisible();
    expect(host).toHaveTextContent("Boissons");
    expect(host).toHaveTextContent("Plats");
    expect(host).toHaveTextContent("Pizza aux champignons");
    expect(host).toHaveTextContent("Mozzarella <b>fraîche</b>");
    expect(host).toHaveTextContent("Verre d’eau");
    expect(host).toHaveTextContent("Plat sur demande");
    expect(host).toHaveTextContent("Article sans métadonnées fiables");
    expect(host).not.toHaveTextContent(/Catégorie illisible|987654|91,91|INVALIDE/);
    expect(host.textContent).toContain(money(1375, "USD"));
    expect(host.textContent?.split(money(0, "CAD"))).toHaveLength(2);
    expect(host.querySelector('b, img[src*="example.invalid"], a[href*="example.invalid"]')).toBeNull();
  });

  it("uses the canonical guest credential after an expired browser session", async () => {
    const request = mockReads((url, init) => {
      if (url === placePath(a)) return init.credentials === "same-origin"
        ? Response.json({ error: "Session expirée" }, { status: 401 })
        : Response.json(place(a, { menu_available: true }));
      if (url === menuPath(a)) return menuReply(a, [menuItem(1, "Menu invité")]);
      throw new Error("Unexpected request");
    });
    await show(a);
    expect(request.mock.calls.filter(([url]) => url === placePath(a) || url === menuPath(a)).map(([url, init]) => [url, init.credentials])).toEqual([
      [placePath(a), "same-origin"], [placePath(a), "omit"], [menuPath(a), "omit"],
    ]);
    expect(host).toHaveTextContent("Menu invité");
  });

  it.each([
    ["unadvertised", a, place(a)],
    ["explicitly unavailable", a, place(a, { menu_available: false })],
    ["non-boolean capability", a, place(a, { menu_available: "true" })],
    ["mismatched listing", a, place(b, { menu_available: true })],
    ["seeded example", example, place(example, { name: "QMAPS Démo — Café du quartier", menu_available: true })],
    ["seeded example with upper-case returned ID", example, place(example.toUpperCase(), { name: "Café du quartier", menu_available: true })],
  ])("does not read a menu for a %s detail", async (_label, id, detail) => {
    const request = mockReads(url => {
      if (url === placePath(id)) return Response.json(detail);
      throw new Error("Unexpected request");
    });
    await show(id);
    expect(request.mock.calls.some(([url]) => url.endsWith("/menu"))).toBe(false);
    expect(menuHeading()).toBeUndefined();
  });

  it.each([
    ["old API or withdrawn listing", () => Response.json({ error: "Introuvable" }, { status: 404 })],
    ["expired session", () => Response.json({ error: "Session expirée" }, { status: 401 })],
    ["service unavailable", () => Response.json({ error: "Détail interne confidentiel" }, { status: 503 })],
    ["wrong listing", () => menuReply(b, [menuItem(1, "Article à ne pas afficher")])],
    ["bad item shape", () => menuReply(a, [menuItem(1, "Article à ne pas afficher"), { id: "invalid", name: {} }])],
    ["duplicate item IDs", () => menuReply(a, [menuItem(1, "Article à ne pas afficher"), menuItem(1, "Doublon")])],
    ["HTML fallback", () => new Response("<html>Article à ne pas afficher</html>", { headers: { "Content-Type": "text/html" } })],
    ["empty menu", () => menuReply(a, [])],
  ])("keeps the listing safe without alternate credentials when the menu read returns %s", async (_label, reply) => {
    const request = mockReads(url => {
      if (url === placePath(a)) return Response.json(place(a, { menu_available: true }));
      if (url === menuPath(a)) return reply();
      throw new Error("Unexpected request");
    });
    await show(a);
    expect(host.querySelector("h1")).toHaveTextContent("Commerce A");
    expect(host).not.toHaveTextContent(/Article à ne pas afficher|Détail interne confidentiel/);
    expect(request.mock.calls.filter(([url]) => url === menuPath(a)).map(([, init]) => init.credentials)).toEqual(["same-origin"]);
    if (_label === "old API or withdrawn listing" || _label === "empty menu") {
      expect(menuHeading()).toBeUndefined();
      expect(host).not.toHaveTextContent("Impossible de charger le menu.");
    }
  });

  it("retries only the menu after 503 without changing credentials or refreshing the listing", async () => {
    let attempts = 0;
    const request = mockReads(url => {
      if (url === placePath(a)) return Response.json(place(a, { menu_available: true }));
      if (url === menuPath(a)) return ++attempts === 1
        ? Response.json({ error: "Détail interne confidentiel" }, { status: 503 })
        : menuReply(a, [menuItem(1, "Menu relu")]);
      throw new Error("Unexpected request");
    });
    await show(a);
    expect(host).toHaveTextContent("Impossible de charger le menu.");
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer le menu");
    expect(retry).toBeEnabled();
    await act(async () => retry?.click());
    expect(host).toHaveTextContent("Menu relu");
    expect(host).not.toHaveTextContent("Impossible de charger le menu.");
    expect(request.mock.calls.filter(([url]) => url === placePath(a) || url === menuPath(a)).map(([url, init]) => [url, init.method, init.credentials])).toEqual([
      [placePath(a), "GET", "same-origin"], [menuPath(a), "GET", "same-origin"], [menuPath(a), "GET", "same-origin"],
    ]);
  });

  it("explains the bound when all 60 menu rows are returned", async () => {
    mockReads(url => {
      if (url === placePath(a)) return Response.json(place(a, { menu_available: true }));
      if (url === menuPath(a)) return menuReply(a, Array.from({ length: 60 }, (_, i) => menuItem(i + 1, `Article n°${i + 1}`)));
      throw new Error("Unexpected request");
    });
    await show(a);
    expect(host).toHaveTextContent("Article n°60");
    expect(host).toHaveTextContent("Affichage limité à 60 articles.");
  });

  it("does not expose articles beyond the validated maximum", async () => {
    const request = mockReads(url => {
      if (url === placePath(a)) return Response.json(place(a, { menu_available: true }));
      if (url === menuPath(a)) return menuReply(a, Array.from({ length: 61 }, (_, i) => menuItem(i + 1, `Article n°${i + 1}`)));
      throw new Error("Unexpected request");
    });
    await show(a);
    expect(host).not.toHaveTextContent("Article n°61");
    expect(request).toHaveBeenCalledWith(menuPath(a), expect.anything());
  });

  it("aborts a menu read on navigation and does not display that response even if fetch ignores the signal", async () => {
    const first = deferred();
    const request = mockReads(url => {
      if (url === placePath(a) || url === placePath(b)) return Response.json(place(url === placePath(a) ? a : b, { menu_available: true }));
      if (url === menuPath(a)) return first.promise;
      if (url === menuPath(b)) return menuReply(b, [menuItem(2, "Article du commerce B")]);
      throw new Error("Unexpected request");
    });
    await show(a);
    const firstSignal = request.mock.calls.find(([url]) => url === menuPath(a))?.[1].signal;
    expect(firstSignal?.aborted).toBe(false);
    await show(b);
    expect(firstSignal?.aborted).toBe(true);
    expect(host).toHaveTextContent("Article du commerce B");

    await act(async () => first.resolve(menuReply(a, [menuItem(1, "Ancien menu du commerce A")])));
    expect(host.querySelector("h1")).toHaveTextContent("Commerce B");
    expect(host).toHaveTextContent("Article du commerce B");
    expect(host).not.toHaveTextContent("Ancien menu du commerce A");
  });
});
