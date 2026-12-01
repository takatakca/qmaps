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
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://recette.invalid", "factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const id = "cec8ebda-b55d-4539-a718-191339c10439";
const account = "50505050-a0a0-4a0a-8a0a-505050501001";
const collectionUrl = (key: string) => `/collections?collection=${key}`;
const metaRow = (isPublic: boolean) => ({ id, name: isPublic ? "Ateliers publics" : "Sorties personnelles", user_id: account, is_public: isPublic });
const item = { business_id: "40000000-0000-4000-8000-000000000004", businesses: { name: "Commerce de recette" } };
const authLink = () => host.querySelector<HTMLAnchorElement>('a[href^="/auth"]');
const button = (name: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === name);

let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.user = null;
  fake.loading = false;
  fake.fetch.mockReset();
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

function intercept(rows: (table: string, url: URL) => object[] | Response) {
  fake.fetch.mockImplementation(async (input: string, init: RequestInit) => {
    expect(init.method).toBe("GET");
    const url = new URL(input);
    const table = url.pathname.split("/").at(-1)!;
    const result = rows(table, url);
    if (result instanceof Response) return result;
    if (new Headers(init.headers).get("accept") === "application/vnd.pgrst.object+json") {
      return result.length === 1 ? Response.json(result[0]) : Response.json({ code: "PGRST116" }, { status: 406 });
    }
    return Response.json(result);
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
    intercept(table => table === "bookmarks" ? [item] : []);
    await open("saved");
    expect(authLink()).toHaveAttribute("href", "/auth?next=collection%3Asaved");
    expect(fake.fetch).not.toHaveBeenCalled();
    await signIn();
    await vi.waitFor(() => expect(host).toHaveTextContent("Commerce de recette"));
    expect(host).toHaveTextContent("Mes favoris");
    const saved = fake.fetch.mock.calls.map(([url]) => new URL(url)).find(url => url.pathname.endsWith("/bookmarks"));
    expect(saved?.searchParams.get("user_id")).toBe(`eq.${account}`);
  });

  it("ne révèle rien d’une collection inaccessible et reprend le même UUID après connexion", async () => {
    intercept((table, url) => table === "collections" ? (fake.user ? [metaRow(false)] : []) : (
      url.searchParams.get("collection_id") === `eq.${id}` ? [item] : []
    ));
    await open(id);
    await vi.waitFor(() => expect(authLink()).toHaveAttribute("href", `/auth?next=collection%3A${id}`));
    expect(host).toHaveTextContent("Collection introuvable ou non accessible.");
    expect(host).not.toHaveTextContent("Sorties personnelles");
    expect(fake.fetch.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(["/rest/v1/collections"]);
    expect(new URL(fake.fetch.mock.calls[0][0]).searchParams.get("is_public")).toBe("eq.true");
    await signIn();
    await vi.waitFor(() => expect(host).toHaveTextContent("Commerce de recette"));
    expect(host).toHaveTextContent("Sorties personnelles");
  });

  it("ne lit le contenu public qu’après avoir confirmé la collection et garde les pannes distinctes", async () => {
    let available = false;
    intercept(table => table === "collections" ? (available ? [metaRow(true)] : Response.json({ code: "mock" }, { status: 503 })) : [item]);
    await open(id);
    await vi.waitFor(() => expect(button("Réessayer")).toBeEnabled());
    expect(authLink()).toBeNull();
    expect(fake.fetch.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(["/rest/v1/collections"]);
    available = true;
    await act(async () => button("Réessayer")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Commerce de recette"));
    expect(host).toHaveTextContent("Ateliers publics");
    expect(authLink()).toBeNull();
    expect(fake.fetch.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      "/rest/v1/collections", "/rest/v1/collections", "/rest/v1/collection_items",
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
