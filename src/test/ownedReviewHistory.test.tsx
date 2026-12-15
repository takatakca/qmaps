import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";

const api = "/api/v1/browser/";
const route = "/compte?onglet=mes-avis";
const viewer = { id: "1c94d892-3bc2-5237-99a2-71502232c0cc", handle: "recette", roles: ["user"], own_review_history_available: true };
const other = { ...viewer, id: "780b1e80-27f4-4922-8629-1ea7dd0324f3" };
const placeId = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const published = { reviewId: "f6710fe2-821b-4e44-bba6-d71252229fe9", placeId, placeName: "Commerce visible de recette",
  status: "visible", createdAt: "2026-12-10T16:12:00.000Z", updatedAt: "2026-12-10T17:12:00.000Z",
  rating: 5, body: "Mon avis publié en recette.", bodyTruncated: false };
const missing = { ...published, reviewId: "e6710fe2-821b-4e44-bba6-d71252229fe9", placeId: null, placeName: null,
  status: "hidden", rating: 1, body: "Mon avis masqué en recette." };
const pathFor = (account = viewer.id) => api + "me/reviews?account=" + account;
const page = (items = [published, missing], account = viewer.id, truncated = false) => Response.json({ account, items, truncated });
const fail = (status: number, error: string) => Response.json({ error }, { status });
const link = () => host.querySelector<HTMLAnchorElement>(`a[href="${route}"]`);
const panel = () => host.querySelector('section[aria-labelledby="qmaps-my-reviews"]');
const button = (label: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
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
  notifyManager.setNotifyFunction(callback => callback());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function open({ url = route, identity = () => viewer, reviews = () => page() }: {
  url?: string;
  identity?: (signal: AbortSignal | null | undefined) => typeof viewer | null | Promise<typeof viewer | null>;
  reviews?: (signal: AbortSignal | null | undefined) => Response | Promise<Response>;
} = {}) {
  const requests = vi.fn(async (path: string, init: RequestInit) => {
    if (path === api + "me") {
      const current = await identity(init.signal);
      return current ? Response.json(current) : fail(401, "Connexion requise");
    }
    if (path.startsWith(api + "places?")) return Response.json([]);
    if (path.startsWith(api + "me/publication-terms?")) return Response.json({ version: "qa", accepted: true });
    if (path === pathFor() && init.method === "GET") return reviews(init.signal);
    if (path === pathFor(other.id)) throw new Error("Unexpected read with another account");
    return fail(404, "Introuvable");
  });
  vi.stubGlobal("fetch", requests);
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[url]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OwnedWorkspace />
    </MemoryRouter>
  </QueryClientProvider>));
  return {
    history: () => requests.mock.calls.filter(([path]) => path.startsWith(api + "me/reviews")),
    all: () => requests.mock.calls,
  };
}

async function click(label: string) {
  await vi.waitFor(() => expect(button(label)).toBeEnabled());
  await act(async () => button(label)!.click());
}

describe("my QMAPS reviews without a Classic identity", () => {
  it("permet de relire les avis du même compte après un GET suspendu", async () => {
    vi.useFakeTimers();
    let reads = 0;
    let late: ((response: Response) => void) | undefined;
    const request = await open({ reviews: () => ++reads === 1 ? new Promise(resolve => { late = resolve; }) : page() });
    await vi.waitFor(() => expect(request.history()).toHaveLength(1));
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(request.history()[0][1].signal?.aborted).toBe(true);
    expect(panel()).toHaveTextContent("Impossible de vérifier vos avis.");
    expect(panel()).not.toHaveTextContent("Aucun avis enregistré");
    await click("Relire mes avis");
    await vi.waitFor(() => expect(panel()).toHaveTextContent(published.body));
    await act(async () => late?.(page([])));
    expect(panel()).toHaveTextContent(published.body);
    expect(request.history().map(([url]) => url)).toEqual([pathFor(), pathFor()]);
    expect(request.all().every(([, init]) => init.method === "GET")).toBe(true);
  });

  it("rend la main après une vérification suspendue et relit uniquement pour le compte d’origine", async () => {
    vi.useFakeTimers();
    let reads = 0;
    let identities = 0;
    let held: AbortSignal | null | undefined;
    const request = await open({
      identity: signal => {
        switch (++identities) {
          case 2:
            held = signal;
            return new Promise(() => {});
          case 3:
            return other;
          default:
            return viewer;
        }
      },
      reviews: () => ++reads === 1 ? fail(401, "Connexion requise") : page(),
    });
    await vi.waitFor(() => expect(panel()).toHaveTextContent("Reconnectez-vous au compte qui a écrit ces avis."));
    await click("Vérifier ma connexion");
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(held?.aborted).toBe(true);
    expect(panel()).toHaveTextContent("Impossible de vérifier votre connexion.");
    expect(panel()).not.toHaveTextContent(published.body);
    expect(request.history()).toHaveLength(1);
    await click("Vérifier ma connexion");
    expect(panel()).toHaveTextContent("Reconnectez-vous au compte qui a écrit ces avis.");
    expect(request.history()).toHaveLength(1);
    await click("Vérifier ma connexion");
    await vi.waitFor(() => expect(panel()).toHaveTextContent(published.body));
    expect(request.history().map(([url]) => url)).toEqual([pathFor(), pathFor()]);
    expect(request.all().every(([, init]) => init.method === "GET")).toBe(true);
  });

  it("discovers the private list on request and shows no link for an unavailable listing", async () => {
    const request = await open({ url: "/compte" });
    await vi.waitFor(() => expect(link()).toHaveAccessibleName("Mes avis"));
    expect(request.history()).toEqual([]);
    await act(async () => link()!.click());
    await vi.waitFor(() => expect(panel()).toHaveTextContent(published.body));
    const [publicReview, unavailableReview] = panel()!.querySelectorAll("li");
    expect(publicReview).toHaveTextContent(published.placeName);
    expect(publicReview.querySelector("a")).toHaveAttribute("href", `/business/${placeId}?annuaire=qmaps`);
    expect(unavailableReview).toHaveTextContent("Fiche indisponible dans l’annuaire");
    expect(unavailableReview).toHaveTextContent("Avis masqué");
    expect(unavailableReview).toHaveTextContent(missing.body);
    expect(unavailableReview.querySelector("a")).toBeNull();
    expect(request.history()).toEqual([[pathFor(), expect.objectContaining({ method: "GET", cache: "no-store", credentials: "same-origin" })]]);
    expect(request.all().every(([url, init]) => url.startsWith(api) && init.method === "GET")).toBe(true);
  });

  it("does not read a private list as a guest", async () => {
    const request = await open({ identity: () => null });
    await vi.waitFor(() => expect(host).toHaveTextContent("Connectez-vous à votre compte QMAPS pour retrouver vos avis."));
    expect(request.history()).toEqual([]);
  });

  it("does not try the route on a legacy API", async () => {
    const request = await open({ identity: () => ({ ...viewer, own_review_history_available: false }) });
    await vi.waitFor(() => expect(panel()).toHaveTextContent("L’historique des avis n’est pas disponible sur ce serveur."));
    expect(request.history()).toEqual([]);
  });

  it("distinguishes a refused route from a confirmed empty list", async () => {
    let available = false;
    const request = await open({ reviews: () => available ? page([]) : fail(503, "Service indisponible") });
    await vi.waitFor(() => expect(panel()).toHaveTextContent("Impossible de vérifier vos avis."));
    expect(panel()).not.toHaveTextContent("Vous n’avez encore publié aucun avis.");
    available = true;
    await click("Relire mes avis");
    await vi.waitFor(() => expect(panel()).toHaveTextContent("Aucun avis enregistré pour ce compte."));
    expect(request.history()).toHaveLength(2);
  });

  it.each([
    () => page([published], other.id),
    () => page([{ ...missing, placeName: "Ne pas afficher le nom d’une fiche inaccessible" }]),
  ])("hides a mismatched or malformed response", async reviews => {
    const request = await open({ reviews });
    await vi.waitFor(() => expect(panel()).toHaveTextContent("Impossible de vérifier vos avis."));
    expect(panel()).not.toHaveTextContent("Commerce visible de recette");
    expect(panel()).not.toHaveTextContent("fiche inaccessible");
    expect(panel()).not.toHaveTextContent(missing.body);
    expect(request.history()).toHaveLength(1);
  });

  it("discards prior results on refusal and accepts a new read only after the same account is verified", async () => {
    let reads = 0;
    let current = viewer;
    const request = await open({ identity: () => current, reviews: () => ++reads === 2 ? fail(409, "Session modifiée") : page() });
    await vi.waitFor(() => expect(panel()).toHaveTextContent(published.body));
    await click("Relire mes avis");
    await vi.waitFor(() => expect(panel()).toHaveTextContent("Reconnectez-vous au compte qui a écrit ces avis."));
    expect(panel()).not.toHaveTextContent(published.body);
    current = other;
    await click("Vérifier ma connexion");
    expect(panel()).toHaveTextContent("Reconnectez-vous au compte qui a écrit ces avis.");
    expect(request.history()).toHaveLength(2);
    current = viewer;
    await click("Vérifier ma connexion");
    await vi.waitFor(() => expect(panel()).toHaveTextContent(published.body));
    expect(request.history().map(([url]) => url)).toEqual([pathFor(), pathFor(), pathFor()]);
  });
});
