import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { notifyManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Collections from "@/pages/Collections";
import OwnedWorkspace from "@/pages/OwnedWorkspace";

let legacyUser: { id: string } | null = null;
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/hooks/useUnreadCounts", () => ({ useUnreadCounts: () => ({ unreadNotifications: 0 }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: legacyUser }) }));
vi.mock("@/hooks/useCollections", () => ({
  useCollections: () => ({
    loading: false, failed: false, bookmarkCount: 2,
    customCollections: [{ id: "legacy-list", name: "Ma liste historique", items_count: 1 }],
    publicCollections: [{ id: "public-list", name: "Collection publique", items_count: 1 }],
  }),
}));
vi.mock("@/hooks/useRecommendedBusinesses", () => ({
  useRecommendedBusinesses: () => ({ becauseYouLiked: [], recommended: [], loading: false }),
  directoryCandidateKey: ["candidates"], directoryPreferenceKey: ["preferences"],
}));
vi.mock("@/components/business/CollectionContents", () => ({
  default: () => <p>Contenu des anciennes collections</p>,
}));
vi.mock("@/components/account/OwnedLogin", () => ({
  default: ({ onReady }: { onReady: () => void }) => <button onClick={onReady}>Session de recette prête</button>,
}));

const api = "/api/v1/browser/";
const entry = "/compte?onglet=favoris";
const viewer = { id: "1c94d892-3bc2-5237-99a2-71502232c0cc", handle: "qa-viewer", roles: ["user"] };
const favorites = api + "me/bookmarks?account=" + viewer.id;
const nativePlace = { id: "1944a6d1-a00d-49b9-84b0-c480074e3f26", name: "Restaurant en favori QMAPS", city: "Montréal" };
let signedIn = false;
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  legacyUser = null;
  signedIn = false;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => { act(callback); });
});
afterEach(() => {
  act(() => root.unmount());
  onlineManager.setOnline(true);
  vi.useRealTimers();
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
});

async function open(path = "/collections") {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/collections" element={<Collections />} />
        <Route path="/compte" element={<OwnedWorkspace />} />
        <Route path="/compte/fermeture" element={<p>Fermeture de recette</p>} />
        <Route path="/auth" element={<p>Connexion historique</p>} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>));
}

function requestFixture(bookmarkStatus = 200) {
  return vi.fn(async (url: string, options: RequestInit) => {
    expect(options.method).toBe("GET");
    if (url === api + "me") return signedIn
      ? Response.json(viewer)
      : Response.json({ error: "Connexion requise" }, { status: 401 });
    if (url.split("?")[0] === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
    if (url === favorites) return bookmarkStatus === 200
      ? Response.json([nativePlace])
      : Response.json({ error: "Session modifiée" }, { status: bookmarkStatus });
    throw new Error("Unexpected account request: " + url);
  });
}

function bookmarkRequest(write: () => Promise<Response>,
  read: () => Response | Promise<Response> = () => Response.json([nativePlace]),
  identity: () => Response | Promise<Response> = () => Response.json(viewer)) {
  const detail = api + "places/" + nativePlace.id;
  return vi.fn(async (url: string, options: RequestInit) => {
    if (url === detail + "/bookmark?account=" + viewer.id && options.method === "DELETE") return write();
    expect(options.method).toBe("GET");
    if (url === api + "me") return identity();
    if (url.split("?")[0] === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
    if (url === favorites) return read();
    if (url.startsWith(detail + "/photos?")) return Response.json({ photos: [], next: null });
    if (url === detail + "/guest-settings") return Response.json({ waitlist: false });
    if ([detail + "/posts", detail + "/reviews?account=" + viewer.id].includes(url)) return Response.json([]);
    throw new Error("Unexpected account request: " + url);
  });
}

const buttonNamed = (text: string) => [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === text);
async function openSavedDetail() {
  await open(entry);
  const select = () => [...host.querySelectorAll("button")].find(button => button.textContent?.includes(nativePlace.name));
  await vi.waitFor(() => expect(select()).toBeDefined());
  await act(async () => select()!.click());
  await vi.waitFor(() => expect(buttonNamed("Retirer des favoris")).toBeDefined());
}

describe("Favorites entry from Collections", () => {
  it.each([
    { entryPath: entry, endpoint: favorites, label: "Recharger les favoris" },
    { entryPath: "/compte", endpoint: api + "places?q=&city=", label: "Recharger les fiches" },
  ])("relance la même lecture après une réponse suspendue ($entryPath)", async ({ entryPath, endpoint, label }) => {
    vi.useFakeTimers();
    let reads = 0;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.method).toBe("GET");
      if (url === api + "me") return Response.json(viewer);
      if (url.split("?")[0] === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
      if (url === endpoint) return ++reads === 1 ? new Promise<Response>(() => {}) : Response.json([nativePlace]);
      throw new Error("Unexpected account request: " + url);
    });
    vi.stubGlobal("fetch", request);
    await open(entryPath);
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(reads).toBe(1);
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Délai de réponse dépassé.");
    expect(buttonNamed(label)).toBeEnabled();
    act(() => onlineManager.setOnline(false));
    await act(async () => buttonNamed(label)!.click());
    await act(async () => vi.advanceTimersByTimeAsync(50));
    expect(host).toHaveTextContent(nativePlace.name);
    const scoped = request.mock.calls.filter(([url]) => url === endpoint);
    expect(scoped).toHaveLength(2);
    expect(scoped[0][1].signal?.aborted).toBe(true);
    expect(request.mock.calls.filter(([url]) => url.startsWith(api + "me/bookmarks") || url.startsWith(api + "places?"))).toEqual(scoped);
  });

  it("rend le retrait disponible après un GET de session suspendu, sans envoyer de retrait tardif", async () => {
    vi.useFakeTimers();
    let identities = 0;
    let finish!: (receipt: Response) => void;
    const identity = new Promise<Response>(resolve => { finish = resolve; });
    const write = vi.fn(async () => new Response(null, { status: 204 }));
    const request = bookmarkRequest(write, undefined, () => ++identities === 1 ? Response.json(viewer) : identity);
    vi.stubGlobal("fetch", request);
    await openSavedDetail();
    await act(async () => buttonNamed("Retirer des favoris")!.click());
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Délai de réponse dépassé.");
    expect(buttonNamed("Retirer des favoris")).toBeEnabled();
    expect(request.mock.calls.filter(([url]) => url === api + "me")[1][1].signal?.aborted).toBe(true);
    await act(async () => finish(Response.json(viewer)));
    expect(write).not.toHaveBeenCalled();
  });

  it("relit les favoris du même compte après un retrait dont la réponse ne revient pas", async () => {
    vi.useFakeTimers();
    let committed = false;
    let finish!: (receipt: Response) => void;
    const receipt = new Promise<Response>(resolve => { finish = resolve; });
    const write = vi.fn(() => { committed = true; return receipt; });
    const request = bookmarkRequest(write, () => Response.json(committed ? [] : [nativePlace]));
    vi.stubGlobal("fetch", request);
    await openSavedDetail();
    await act(async () => buttonNamed("Retirer des favoris")!.click());
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Cette fiche ne figure plus dans vos favoris.");
    expect(host).toHaveTextContent("Aucune fiche dans cette liste.");
    expect(request.mock.calls.filter(([url]) => url === favorites)).toHaveLength(2);
    expect(request.mock.calls.find(([, options]) => options.method === "DELETE")?.[1].signal?.aborted).toBe(true);
    await act(async () => finish(new Response(null, { status: 204 })));
    expect(write).toHaveBeenCalledTimes(1);
  });

  it.each([503, 200])("propose seulement une nouvelle lecture si la vérification du retrait a échoué (%i)", async status => {
    vi.useFakeTimers();
    const write = vi.fn(() => new Promise<Response>(() => {}));
    let reads = 0;
    const request = bookmarkRequest(write, () => {
      if (++reads === 1) return Response.json([nativePlace]);
      if (reads === 2) return status === 503
        ? Response.json({ error: "Favoris temporairement indisponibles" }, { status })
        : Response.json([{ ...nativePlace, id: null }]);
      return Response.json([]);
    });
    vi.stubGlobal("fetch", request);
    await openSavedDetail();
    await act(async () => buttonNamed("Retirer des favoris")!.click());
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("La modification du favori n’a pas été confirmée.");
    expect(buttonNamed("Retirer des favoris")).toBeUndefined();
    expect(buttonNamed("Vérifier le favori")).toBeEnabled();
    await act(async () => buttonNamed("Vérifier le favori")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche ne figure plus dans vos favoris."));
    expect(request.mock.calls.filter(([url]) => url === favorites)).toHaveLength(3);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("ignore la réponse de vérification tardive après avoir quitté le compte", async () => {
    vi.useFakeTimers();
    let reads = 0;
    let finish!: (receipt: Response) => void;
    const verification = new Promise<Response>(resolve => { finish = resolve; });
    const write = vi.fn(() => new Promise<Response>(() => {}));
    const request = bookmarkRequest(write, () => ++reads === 1 ? Response.json([nativePlace]) : verification);
    vi.stubGlobal("fetch", request);
    const publicKey = ["qmaps-public-bookmarks", viewer.id];
    cache.setQueryData(publicKey, [nativePlace]);
    await openSavedDetail();
    await act(async () => buttonNamed("Retirer des favoris")!.click());
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(reads).toBe(2);
    const readSignal = request.mock.calls.filter(([url]) => url === favorites)[1][1].signal;
    const closeAccount = host.querySelector<HTMLAnchorElement>('a[href="/compte/fermeture"]');
    await act(async () => closeAccount!.click());
    expect(host).toHaveTextContent("Fermeture de recette");
    expect(readSignal?.aborted).toBe(true);
    await act(async () => finish(Response.json([])));
    expect(cache.getQueryData(publicKey)).toEqual([nativePlace]);
    expect(reads).toBe(2);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("does not issue two removals from consecutive clicks before re-render", async () => {
    let finish!: (receipt: Response) => void;
    const receipt = new Promise<Response>(resolve => { finish = resolve; });
    const write = vi.fn(() => receipt);
    vi.stubGlobal("fetch", bookmarkRequest(write));
    await openSavedDetail();
    const remove = buttonNamed("Retirer des favoris")!;
    await act(async () => {
      remove.click();
      remove.click();
    });
    const writeCount = write.mock.calls.length;
    await act(async () => finish(new Response(null, { status: 204 })));
    expect(writeCount).toBe(1);
  });

  it.each([null, { ok: true }])("does not treat a JSON 200 as a confirmed removal (%j)", async body => {
    const write = vi.fn(async () => Response.json(body));
    vi.stubGlobal("fetch", bookmarkRequest(write));
    await openSavedDetail();
    await act(async () => buttonNamed("Retirer des favoris")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("La modification du favori n’a pas été confirmée."));
    expect(host).not.toHaveTextContent("Favori retiré");
    expect(buttonNamed("Retirer des favoris")).toBeDefined();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("leaves removed detail only on confirmation and retries a failed list read without removing again", async () => {
    let reads = 0;
    const write = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", bookmarkRequest(write, () => {
      reads++;
      if (reads === 1) return Response.json([nativePlace]);
      if (reads === 2) return Response.json({ error: "Favoris temporairement indisponibles" }, { status: 503 });
      return Response.json([]);
    }));
    await openSavedDetail();
    await act(async () => buttonNamed("Retirer des favoris")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Favori retiré"));
    await vi.waitFor(() => expect(buttonNamed("Recharger les favoris")).toBeDefined());
    expect(host).not.toHaveTextContent(nativePlace.name);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Favoris temporairement indisponibles");
    await act(async () => buttonNamed("Recharger les favoris")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune fiche dans cette liste."));
    expect(host).toHaveTextContent("Favori retiré");
    expect(write).toHaveBeenCalledTimes(1);
    expect(reads).toBe(3);
  });
  it("preserves the native favorites intent across login and reads only the current account", async () => {
    const request = requestFixture();
    vi.stubGlobal("fetch", request);
    await open();
    const link = host.querySelector<HTMLAnchorElement>(`a[href="${entry}"]`);
    expect(link).toHaveTextContent("Favoris QMAPS");
    expect(host).toHaveTextContent("Collection publique");
    expect(request).not.toHaveBeenCalled();
    await act(async () => link!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("retrouver vos favoris de l’annuaire"));
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me"]);
    expect(host).not.toHaveTextContent("Connexion historique");

    signedIn = true;
    await act(async () => [...host.querySelectorAll("button")].find(b => b.textContent === "Session de recette prête")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(nativePlace.name));
    expect(host.querySelector('nav[aria-label="Espace QMAPS"] [aria-pressed="true"]')).toHaveTextContent("Favoris");
    expect(request.mock.calls.map(([url]) => url)).toContain(favorites);
    expect(request.mock.calls.some(([url]) => url === api + "me/bookmarks" || url.startsWith(api + "places?"))).toBe(false);
    expect(host).not.toHaveTextContent("Ma liste historique");
  });

  it("keeps the existing legacy links and lists separate, without reading native favorites up front", async () => {
    legacyUser = { id: "legacy-account" };
    const request = requestFixture();
    vi.stubGlobal("fetch", request);
    await open();
    expect(host.querySelector(`a[href="${entry}"]`)).toHaveTextContent("Favoris QMAPS");
    expect(host.querySelector('a[href="/collections?collection=saved"]')).toHaveTextContent("Mes favoris");
    expect(host.querySelector('a[href="/collections?collection=legacy-list"]')).toHaveTextContent("Ma liste historique");
    expect(request).not.toHaveBeenCalled();
  });

  it("rechecks the session before removing a favourite and does not write with a different account", async () => {
    let actualViewer = viewer;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.method).toBe("GET");
      if (url === api + "me") return Response.json(actualViewer);
      if (url.split("?")[0] === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
      if (url === favorites) return Response.json([nativePlace]);
      const detailPrefix = api + "places/" + nativePlace.id;
      if (url.startsWith(detailPrefix + "/photos?")) return Response.json({ photos: [], next: null });
      if (url === detailPrefix + "/guest-settings") return Response.json({ waitlist: false });
      if ([detailPrefix + "/posts", detailPrefix + "/reviews?account=" + viewer.id].includes(url)) return Response.json([]);
      throw new Error("Unexpected account request: " + url);
    });
    vi.stubGlobal("fetch", request);
    await open(entry);
    const select = () => [...host.querySelectorAll("button")].find(button => button.textContent?.includes(nativePlace.name));
    await vi.waitFor(() => expect(select()).toBeDefined());
    await act(async () => select()!.click());
    actualViewer = { ...viewer, id: "fb8f8330-5c84-49e1-afcc-e0a65ba6fa50" };
    const remove = () => [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Retirer des favoris");
    await vi.waitFor(() => expect(remove()).toBeDefined());
    await act(async () => remove()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Session modifiée. Rechargez la page avant de réessayer."));
    expect(request.mock.calls.some(([, options]) => options.method !== "GET")).toBe(false);
    expect(request.mock.calls.filter(([url]) => url === api + "me")).toHaveLength(2);
  });

  it("does not retry unscoped or show favorites from a stale account on a session mismatch", async () => {
    signedIn = true;
    const request = requestFixture(409);
    vi.stubGlobal("fetch", request);
    await open(entry);
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Session modifiée"));
    expect(host).not.toHaveTextContent(nativePlace.name);
    expect(request.mock.calls.filter(([url]) => url.includes("bookmarks")).map(([url]) => url)).toEqual([favorites]);
  });
});
