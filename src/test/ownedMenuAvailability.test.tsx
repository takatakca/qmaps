import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";
import { ownedListingManageUrl } from "@/lib/ownedRoutes";

vi.mock("@/components/account/OwnedGallery", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedReviews", () => ({ default: () => null }));
const api = "/api/v1/browser/";
const place = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const viewer = { id: "e962bb74-d5d0-4d10-bfe3-cc48d86c7782", handle: "gestion-recette", roles: ["owner"] };
const other = { ...viewer, id: "d962bb74-d5d0-4d10-bfe3-cc48d86c7782" };
const shop = { id: place, name: "Commerce de recette", city: "Montréal" };
const itemId = "0c8b1665-bed9-4c2b-8095-d12c563d0503";
const secondId = "2c8b1665-bed9-4c2b-8095-d12c563d0503";
const rev = "2026-12-10T14:01:29.123456Z";
const newer = "2026-12-10T14:01:29.123457Z";
const item = { itemId, name: "Soupe maison", description: "Bol du jour", category: "Entrées",
  priceCents: 0, currency: "CAD", isAvailable: true, revision: rev };
const another = { ...item, itemId: secondId, name: "Tarte de recette", isAvailable: false };
const list = (items = [item, another], nextCursor: string | null = null, account = viewer.id) =>
  ({ account, placeId: place, items, nextCursor });
const receipt = (account = viewer.id, isAvailable = false, revision = newer) => ({ account, placeId: place, itemId, isAvailable, revision });
const base = api + `places/${place}/owner-menu`;
const context = "?account=" + viewer.id;
const firstPage = base + context, exactItem = base + "/" + itemId + context;
const cursor = "WzAsIjBjOGIxNjY1LWJlZDktNGMyYi04MDk1LWQxMmM1NjNkMDUwMyJd";
const failed = (status: number, error: string) => Response.json({ error }, { status });
const panel = () => host.querySelector('[aria-label="Disponibilité du menu"]');
const button = (label: string) => [...host.querySelectorAll("button")].find(x => x.textContent === label);
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => { act(callback); });
});
afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
});

async function mount(handler: (req: RequestInit, url: string) => Response | Promise<Response>, options?: {
  capable?: boolean; user?: () => typeof viewer; present?: boolean; path?: string;
}) {
  const fetcher = vi.fn(async (url: string, req: RequestInit) => {
    if (url === api + "me") return Response.json(options?.user?.() ?? viewer);
    if (url === api + "me/places?account=" + viewer.id)
      return Response.json(options?.present === false ? [] : [{ ...shop, owner_menu_availability_available: options?.capable !== false }]);
    if (url.startsWith(base)) return handler(req, url);
    if (url.startsWith(api + "me/publication-terms?")) return Response.json({ version: "test", accepted: true });
    if (url.startsWith(api + `places/${place}/posts`)) return Response.json([]);
    return failed(404, "Introuvable");
  });
  vi.stubGlobal("fetch", fetcher);
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[options?.path ?? ownedListingManageUrl(place)]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OwnedWorkspace />
    </MemoryRouter>
  </QueryClientProvider>));
  return () => fetcher.mock.calls.filter(([url]) => url.startsWith(base)).map(([url, req]) => [req.method, url]);
}
async function click(label: string) {
  await vi.waitFor(() => expect(button(label)).toBeEnabled());
  await act(async () => button(label)!.click());
}
async function review() {
  await click("Gérer la disponibilité du menu");
  await click("Marquer indisponible");
}

describe("availability of existing menu items for the verified merchant", () => {
  it.each(["direct", "lost"])("confirms a single exact change after review (%s)", async mode => {
    const reads = await mount((req, url) => {
      if (url === firstPage) return Response.json(list());
      expect(url).toBe(exactItem);
      if (req.method === "GET") return Response.json(receipt());
      expect(JSON.parse(String(req.body))).toEqual({ expected: { isAvailable: true, revision: rev }, isAvailable: false, confirmed: true });
      return mode === "lost" ? failed(408, "Réponse perdue") : Response.json(receipt());
    });
    await vi.waitFor(() => expect(button("Gérer la disponibilité du menu")).toBeEnabled());
    expect(reads()).toEqual([]);
    await review();
    expect(panel()).toHaveTextContent("Soupe maison");
    expect(panel()).toHaveTextContent("Bol du jour");
    expect(reads()).toEqual([["GET", firstPage]]);
    await click("Confirmer la disponibilité");
    expect(panel()).toHaveTextContent(mode === "direct" ? "Disponibilité enregistrée." : "La disponibilité actuelle correspond à votre choix.");
    expect(reads()).toEqual(mode === "direct" ? [["GET", firstPage], ["PUT", exactItem]]
      : [["GET", firstPage], ["PUT", exactItem], ["GET", exactItem]]);
  });
  it("does not load private articles without capability for this exact listing", async () => {
    const reads = await mount(() => Response.json(list()), { capable: false });
    await vi.waitFor(() => expect(host).toHaveTextContent(shop.name));
    expect(button("Gérer la disponibilité du menu")).toBeUndefined();
    expect(reads()).toEqual([]);
  });
  it("only appends a same-account page, using the exact issued cursor", async () => {
    const reads = await mount((_req, url) => url === firstPage ? Response.json(list([item], cursor))
      : Response.json(list([another], null, other.id)));
    await click("Gérer la disponibilité du menu");
    await click("Articles suivants");
    expect(panel()).not.toHaveTextContent(another.name);
    expect(reads()).toEqual([["GET", firstPage], ["GET", firstPage + "&cursor=" + cursor]]);
  });
  it("does not trust a wrong-account receipt or repeat the write", async () => {
    let correct = false;
    const reads = await mount((_req, url) => url === firstPage ? Response.json(list())
      : Response.json(receipt(correct ? viewer.id : other.id)));
    await review();
    await click("Confirmer la disponibilité");
    expect(panel()).toHaveTextContent("La disponibilité n’a pas été confirmée.");
    expect(panel()).not.toHaveTextContent("Disponibilité enregistrée.");
    correct = true;
    await click("Relire la disponibilité");
    expect(panel()).toHaveTextContent("La disponibilité actuelle correspond à votre choix.");
    expect(reads()).toEqual([["GET", firstPage], ["PUT", exactItem], ["GET", exactItem], ["GET", exactItem]]);
  });
  it("reopens review after an exact reread confirms the previous availability and revision", async () => {
    let rereadAvailable = false;
    let writes = 0;
    const reads = await mount((req, url) => {
      if (url === firstPage) return Response.json(list());
      expect(url).toBe(exactItem);
      if (req.method === "GET") return rereadAvailable ? Response.json(receipt(viewer.id, true, rev))
        : failed(503, "Lecture indisponible");
      expect(JSON.parse(String(req.body))).toEqual({ expected: { isAvailable: true, revision: rev }, isAvailable: false, confirmed: true });
      return ++writes === 1 ? failed(503, "Réponse indisponible") : Response.json(receipt());
    });
    await review();
    await click("Confirmer la disponibilité");
    expect(button("Marquer indisponible")).toBeDisabled();
    expect(reads()).toEqual([["GET", firstPage], ["PUT", exactItem], ["GET", exactItem]]);
    rereadAvailable = true;
    await click("Relire la disponibilité");
    expect(button("Marquer indisponible")).toBeEnabled();
    expect(panel()).toHaveTextContent(another.name);
    expect(writes).toBe(1);
    await click("Marquer indisponible");
    expect(writes).toBe(1);
    await click("Confirmer la disponibilité");
    expect(panel()).toHaveTextContent("Disponibilité enregistrée.");
    expect(reads()).toEqual([["GET", firstPage], ["PUT", exactItem], ["GET", exactItem], ["GET", exactItem], ["PUT", exactItem]]);
  });
  it("can reopen a verified menu if only the article disappeared during confirmation", async () => {
    let removed = false;
    const reads = await mount((req, url) => {
      if (url === firstPage) return Response.json(list(removed ? [another] : [item, another]));
      if (req.method === "PUT") {
        removed = true;
        return failed(503, "Réponse interrompue");
      }
      return failed(404, "Introuvable");
    });
    await review();
    await click("Confirmer la disponibilité");
    await vi.waitFor(() => expect(button("Relire la liste")).toBeEnabled());
    expect(panel()).not.toHaveTextContent(item.name);
    expect(panel()).not.toHaveTextContent(another.name);
    expect(button("Fermer la gestion du menu")).toBeEnabled();
    await click("Relire la liste");
    expect(panel()).not.toHaveTextContent(item.name);
    expect(panel()).toHaveTextContent(another.name);
    expect(reads()).toEqual([["GET", firstPage], ["PUT", exactItem], ["GET", exactItem], ["GET", firstPage]]);
  });

  it("does not reuse a newer revision with stale displayed article content", async () => {
    const fresh = { ...item, name: "Soupe du soir", revision: newer };
    let wrote = false;
    const reads = await mount((req, url) => {
      if (url === firstPage) return Response.json(list(wrote ? [fresh, another] : [item, another]));
      if (req.method === "GET") return Response.json(receipt(viewer.id, true, newer));
      wrote = true;
      return failed(409, "La disponibilité de cet article a changé depuis sa lecture");
    });
    await review();
    await click("Confirmer la disponibilité");
    expect(button("Marquer indisponible")).toBeDisabled();
    expect(panel()).toHaveTextContent("Relisez la liste avant de modifier sa disponibilité.");
    await click("Relire la liste");
    expect(panel()).toHaveTextContent("Soupe du soir");
    expect(reads()).toEqual([["GET", firstPage], ["PUT", exactItem], ["GET", exactItem], ["GET", firstPage]]);
  });
  it("keeps the menu readable when publication is suspended", async () => {
    const reads = await mount((_req, url) => url === firstPage ? Response.json(list())
      : failed(403, "Publication suspendue"));
    await click("Gérer la disponibilité du menu");
    await click("Marquer disponible");
    await click("Confirmer la disponibilité");
    expect(panel()).toHaveTextContent("Publication suspendue");
    expect(panel()).toHaveTextContent(item.name);
    expect(Array.from(panel()!.querySelectorAll("button")).some(candidate => candidate.textContent === "Vérifier ma connexion")).toBe(false);
    expect(reads()).toEqual([["GET", firstPage], ["PUT", base + "/" + secondId + context]]);
  });
  it("keeps menu articles private after a refused session and verifies the same account before the receipt", async () => {
    let actual = viewer;
    const reads = await mount((req, url) => url === firstPage ? Response.json(list())
      : req.method === "GET" ? Response.json(receipt()) : failed(409, "Session modifiée"), { user: () => actual });
    await review();
    await click("Confirmer la disponibilité");
    expect(panel()).not.toHaveTextContent(item.name);
    actual = other;
    await click("Vérifier ma connexion");
    expect(reads()).toEqual([["GET", firstPage], ["PUT", exactItem]]);
    actual = viewer;
    await click("Vérifier ma connexion");
    expect(panel()).toHaveTextContent("La disponibilité actuelle correspond à votre choix.");
    expect(reads()).toEqual([["GET", firstPage], ["PUT", exactItem], ["GET", exactItem]]);
  });
});
