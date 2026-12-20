import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";
import { directoryPreferenceKey } from "@/hooks/useRecommendedBusinesses";
import { ownedFavoritesUrl } from "@/lib/ownedRoutes";

const prefix = "/api/v1/browser/";
const me = prefix + "me";
const logout = prefix + "accounts/logout";
const owner = { id: "34be938c-6a0a-42d2-80e7-000000000001", handle: "compte-recette-a", roles: ["user"] };
const other = { id: "34be938c-6a0a-42d2-80e7-000000000002", handle: "compte-recette-b", roles: ["user"] };
const guest = () => Response.json({ error: "Connexion requise" }, { status: 401 });
const unavailable = () => Response.json({ error: "Réponse de recette indisponible" }, { status: 503 });
const oldFavorites = ["qmaps-public-bookmarks", owner.id];
const oldRecommendations = [...directoryPreferenceKey, owner.id];
const oldOwnedCatalogue = ["qmaps-owned-places", owner.id, "saved"];
const saved = (id: string) => prefix + "me/bookmarks?account=" + id;
const sourceName = "Commerce du compte de recette A";
let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  notifyManager.setNotifyFunction(callback => { act(callback); });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  cache.setQueryData(oldFavorites, ["historique-synthétique"]);
  cache.setQueryData(oldRecommendations, ["préférences-synthétiques"]);
  cache.setQueryData(oldOwnedCatalogue, ["catalogue-synthétique"]);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => callback());
  vi.unstubAllGlobals();
});

const button = (label: string) => [...host.querySelectorAll("button")].find(node => node.textContent === label);
const out = () => button("Se déconnecter")!;
const deferred = () => {
  let finish!: (value: Response) => void;
  return { response: new Promise<Response>(resolve => { finish = resolve; }), finish };
};

async function open(verify: () => Response | Promise<Response>, submit: () => Response | Promise<Response> = unavailable) {
  let identities = 0;
  const fetch = vi.fn(async (path: string, options: RequestInit) => {
    if (path === me && options.method === "GET") return ++identities === 1 ? Response.json(owner) : verify();
    if (path === logout && options.method === "POST") return submit();
    if (path.startsWith(prefix + "me/publication-terms")) return Response.json({ version: "qa", accepted: true });
    if (path === saved(owner.id)) return Response.json([{
      id: "b46928bc-2a75-478a-a5d3-000000000000", name: sourceName, city: "Montréal",
    }]);
    if (path === saved(other.id)) return Response.json([]);
    throw new Error("Route de recette inattendue");
  });
  vi.stubGlobal("fetch", fetch);
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[ownedFavoritesUrl]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OwnedWorkspace />
    </MemoryRouter>
  </QueryClientProvider>));
  await vi.waitFor(() => expect(host).toHaveTextContent(sourceName));
  const actions = () => fetch.mock.calls.filter(([url]) => [me, logout].includes(url)).map(([url, init]) => [init.method, url]);
  return { actions, fetch };
}

describe("relecture de la déconnexion QMAPS", () => {
  it("borne la déconnexion et sa relecture sans renvoyer le POST ni afficher les anciennes données", async () => {
    const request = deferred();
    const verify = vi.fn(async () => guest()).mockImplementationOnce(() => deferred().response);
    const { actions, fetch } = await open(verify, () => request.response);
    vi.useFakeTimers();
    await act(async () => out().click());
    expect(host).not.toHaveTextContent(sourceName);
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(actions()).toEqual([["GET", me], ["POST", logout], ["GET", me]]);
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Impossible de vérifier la session.");
    expect(host).not.toHaveTextContent(sourceName);
    expect(fetch.mock.calls.filter(([url]) => [me, logout].includes(url)).slice(1).map(([, init]) => init.signal?.aborted))
      .toEqual([true, true]);
    await act(async () => button("Réessayer")!.click());
    expect(host).toHaveTextContent("Connexion par identifiant");
    expect(cache.getQueryData(oldFavorites)).toBeUndefined();
    expect(actions()).toEqual([["GET", me], ["POST", logout], ["GET", me], ["GET", me]]);
  });

  it("vérifie une réponse perdue une seule fois et retire les caches privés après le 401", async () => {
    const pending = deferred();
    const { actions } = await open(guest, () => pending.response);
    const click = out();
    await act(async () => { click.click(); click.click(); });
    expect(out()).toBeDisabled();
    expect(host).not.toHaveTextContent(sourceName);
    await act(async () => pending.finish(unavailable()));
    await vi.waitFor(() => expect(host).toHaveTextContent("Connexion par identifiant"), { timeout: 3000 });
    expect(host).not.toHaveTextContent(sourceName);
    expect(cache.getQueryData(oldFavorites)).toBeUndefined();
    expect(cache.getQueryData(oldRecommendations)).toBeUndefined();
    expect(cache.getQueryData(oldOwnedCatalogue)).toBeUndefined();
    expect(actions()).toEqual([["GET", me], ["POST", logout], ["GET", me]]);
  });

  it("revient à la connexion si le cookie retenu désigne une session révoquée", async () => {
    const { actions } = await open(() => Response.json({ error: "Session expirée" }, { status: 401 }));
    await act(async () => out().click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Connexion par identifiant"));
    expect(host).not.toHaveTextContent(sourceName);
    expect(cache.getQueryData(oldFavorites)).toBeUndefined();
    expect(actions()).toEqual([["GET", me], ["POST", logout], ["GET", me]]);
  });

  it("ne considère pas un 200 inattendu comme un reçu de déconnexion", async () => {
    const { actions } = await open(() => Response.json(owner), () => Response.json({ ok: true }));
    await act(async () => out().click());
    await vi.waitFor(() => expect(host).toHaveTextContent("La session est encore active"), { timeout: 3000 });
    expect(host).not.toHaveTextContent("Connexion par identifiant");
    expect(out()).toBeEnabled();
    expect(actions()).toEqual([["GET", me], ["POST", logout], ["GET", me]]);
  });

  it("garde les données privées fermées si la relecture échoue et peut afficher un autre compte sans le déconnecter", async () => {
    let first = true;
    const { actions, fetch } = await open(() => {
      if (first) { first = false; return unavailable(); }
      return Response.json(other);
    });
    await act(async () => out().click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier la session"), { timeout: 3000 });
    expect(host).not.toHaveTextContent(sourceName);
    expect(out()).toBeUndefined();
    await act(async () => button("Réessayer")!.click());
    await vi.waitFor(() => expect(fetch.mock.calls.some(([url]) => url === saved(other.id))).toBe(true), { timeout: 3000 });
    expect(host).not.toHaveTextContent(sourceName);
    expect(cache.getQueryData(oldRecommendations)).toBeUndefined();
    expect(actions()).toEqual([["GET", me], ["POST", logout], ["GET", me], ["GET", me]]);
  });
});
