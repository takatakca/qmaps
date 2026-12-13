import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useNavigate, useSearchParams } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Collections from "@/pages/Collections";
import { clientAuthDestination } from "@/lib/clientAuthDestination";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(), user: null as { id: string } | null, loading: false,
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => fake }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/business/BookmarkButton", () => ({ default: () => null }));

const id = "cec8ebda-b55d-4539-a718-191339c10439";
const account = "50505050-a0a0-4a0a-8a0a-505050501001";
const businessId = "40000000-0000-4000-8000-000000000004";
const collectionUrl = (key: string) => `/collections?collection=${key}`;
const metaRow = (isPublic: boolean) => ({ id, name: isPublic ? "Ateliers publics" : "Sorties personnelles", user_id: account, is_public: isPublic });
const savedItem = { id: businessId, name: "Commerce de recette", city: "" };
const listedItem = { business_id: businessId, name: "Commerce de recette" };
const absent = () => Response.json({ error: "Collection introuvable" }, { status: 404 });
const authLink = () => host.querySelector<HTMLAnchorElement>('a[href^="/auth"]');
const button = (name: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === name);
const paths = () => fake.fetch.mock.calls.map(([url]) => new URL(String(url), "http://localhost").pathname);

let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.user = null;
  fake.loading = false;
  fake.fetch.mockReset();
  vi.stubGlobal("fetch", fake.fetch);
  root = createRoot(host = document.body.appendChild(document.createElement("div")));
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => act(callback));
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => callback());
  vi.unstubAllGlobals();
});

// Every collection read is a GET against the independent browser API; each test
// supplies the response for a given pathname.
function intercept(handler: (path: string, url: URL) => Response) {
  fake.fetch.mockImplementation(async (input: string, init: RequestInit) => {
    expect(init?.method ?? "GET").toBe("GET");
    const url = new URL(String(input), "http://localhost");
    return handler(url.pathname, url);
  });
}

function SignIn() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  return <button onClick={() => {
    fake.user = { id: account };
    navigate(clientAuthDestination(params.get("next")));
  }}>Connexion classique simulée</button>;
}

async function open(key: string) {
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={[collectionUrl(key)]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/collections" element={<Collections />} />
          <Route path="/auth" element={<SignIn />} />
          <Route path="/" element={<p>Accueil</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  ));
}

async function signIn() {
  await act(async () => authLink()!.click());
  await act(async () => button("Connexion classique simulée")!.click());
}

describe("entrée dans une collection classique", () => {
  it("reprend des favoris privés après connexion sans lire de compte invité", async () => {
    intercept((path) => {
      if (path.endsWith("/me/bookmarks")) return Response.json([savedItem]);
      if (path.endsWith("/me/collection-names")) return Response.json([]);
      return Response.json([]);
    });
    await open("saved");
    expect(authLink()).toHaveAttribute("href", "/auth?next=collection%3Asaved");
    expect(fake.fetch).not.toHaveBeenCalled();
    await signIn();
    await vi.waitFor(() => expect(host).toHaveTextContent("Commerce de recette"));
    expect(host).toHaveTextContent("Mes favoris");
    expect(paths().some(p => p.endsWith("/me/bookmarks"))).toBe(true);
  });

  it("ne révèle rien d’une collection inaccessible et reprend le même UUID après connexion", async () => {
    intercept((path) => {
      if (path === `/api/v1/browser/collections/${id}`) return fake.user ? Response.json(metaRow(false)) : absent();
      if (path === `/api/v1/browser/collections/${id}/items`) return Response.json([listedItem]);
      return Response.json([]);
    });
    await open(id);
    await vi.waitFor(() => expect(authLink()).toHaveAttribute("href", `/auth?next=collection%3A${id}`));
    expect(host).toHaveTextContent("Collection introuvable ou non accessible.");
    expect(host).not.toHaveTextContent("Sorties personnelles");
    expect(paths()).toEqual([`/api/v1/browser/collections/${id}`]);
    await signIn();
    await vi.waitFor(() => expect(host).toHaveTextContent("Commerce de recette"));
    expect(host).toHaveTextContent("Sorties personnelles");
  });

  it("ne lit le contenu public qu’après avoir confirmé la collection et garde les pannes distinctes", async () => {
    let available = false;
    intercept((path) => {
      if (path === `/api/v1/browser/collections/${id}`)
        return available ? Response.json(metaRow(true)) : Response.json({ code: "mock" }, { status: 503 });
      if (path === `/api/v1/browser/collections/${id}/items`) return Response.json([listedItem]);
      return Response.json([]);
    });
    await open(id);
    await vi.waitFor(() => expect(button("Réessayer")).toBeEnabled());
    expect(authLink()).toBeNull();
    expect(paths()).toEqual([`/api/v1/browser/collections/${id}`]);
    available = true;
    await act(async () => button("Réessayer")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Commerce de recette"));
    expect(host).toHaveTextContent("Ateliers publics");
    expect(authLink()).toBeNull();
    expect(paths()).toEqual([
      `/api/v1/browser/collections/${id}`,
      `/api/v1/browser/collections/${id}`,
      `/api/v1/browser/collections/${id}/items`,
    ]);
  });

  it("refuse les intentions qui ne désignent pas un identifiant de collection exact", async () => {
    for (const unsafe of ["collection://example.invalid", "collection:https://example.invalid", "collection:../saved", `collection:${id}&next=/`, "collection:%73aved"]) {
      expect(clientAuthDestination(unsafe)).toBe("/");
    }
    await open("introuvable");
    expect(fake.fetch).not.toHaveBeenCalled();
    expect(authLink()).toBeNull();
  });
});
