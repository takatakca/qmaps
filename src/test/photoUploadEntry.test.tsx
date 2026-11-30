import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AddPhoto from "@/pages/AddPhoto";
import { clientAuthDestination } from "@/lib/clientAuthDestination";

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  loading: true,
  fetch: vi.fn(),
  nearby: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: state.user, loading: state.loading }) }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/hooks/useNearbyBusinesses", () => ({ useNearbyBusinesses: state.nearby }));
vi.mock("@/components/media/BusinessMediaUploader", () => ({
  default: ({ businessId, userId }: { businessId: string; userId: string }) => <p>Envoi pour {businessId} par {userId}</p>,
}));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "public-fixture-key", {
    auth: { persistSession: false }, global: { fetch: state.fetch },
  }) };
});

const business = (id: string, name: string) => ({ id, name, image_url: null, address: "Adresse de recette" });
function AuthDestination() {
  const { search } = useLocation();
  return <p>Après connexion {clientAuthDestination(new URLSearchParams(search).get("next"))}</p>;
}

let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.user = null;
  state.loading = true;
  state.fetch.mockReset();
  state.nearby.mockReset().mockReturnValue({
    businesses: [], loading: false, error: "Position indisponible.", refresh: vi.fn(),
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient();
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
  vi.unstubAllGlobals();
});
const render = () => act(async () => root.render(
  <QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={["/add-photo"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/add-photo" element={<AddPhoto />} />
        <Route path="/auth" element={<AuthDestination />} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>,
));

async function show(text: string) {
  for (let i = 0; i < 60 && !host.textContent?.includes(text); i += 1)
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 4)); });
  expect(host).toHaveTextContent(text);
}

async function type(value: string) {
  const field = host.querySelector<HTMLInputElement>('input[aria-label="Chercher un commerce"]');
  expect(field).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("entrée et recherche pour ajouter un média", () => {
  it("waits for auth hydration without querying nearby, then lets the restored account proceed", async () => {
    await render();
    expect(host).toHaveTextContent("Vérification de votre session");
    expect(state.nearby).not.toHaveBeenCalled();
    expect(state.fetch).not.toHaveBeenCalled();
    state.loading = false;
    state.user = { id: "compte-photo" };
    await render();
    expect(host).toHaveTextContent("Ajouter photo ou vidéo");
    expect(state.nearby).toHaveBeenCalled();
    expect(host).not.toHaveTextContent("Après connexion");
  });

  it("redirects a confirmed guest to an allowlisted sign-in destination", async () => {
    await render();
    state.loading = false;
    await render();
    await show("/add-photo");
    expect(state.nearby).not.toHaveBeenCalled();
    expect(clientAuthDestination("review")).toBe("/add-review");
    expect(clientAuthDestination("console")).toBe("/console");
    expect(clientAuthDestination("https://example.invalid")).toBe("/");
    expect(clientAuthDestination("//example.invalid")).toBe("/");
  });

  it("keeps the latest active listing results despite a late earlier response", async () => {
    state.loading = false;
    state.user = { id: "compte-photo" };
    let oldReply: (value: Response) => void = () => undefined;
    let first: AbortSignal | undefined;
    state.fetch.mockImplementation(async (raw: string, options: RequestInit) => {
      const url = new URL(raw);
      expect(url.searchParams.get("is_active")).toBe("eq.true");
      expect(url.searchParams.get("limit")).toBe("10");
      if (url.searchParams.get("name") === "ilike.%Épicerie%") {
        first = options.signal ?? undefined;
        return new Promise(resolve => { oldReply = resolve; });
      }
      expect(url.searchParams.get("name")).toBe("ilike.%Boulangerie%");
      return Response.json([business("bon", "Boulangerie active")]);
    });
    await render();
    await type("Épicerie");
    for (let i = 0; i < 30 && !first; i += 1)
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 4)); });
    expect(first).toBeDefined();
    await type("  Boulangerie  ");
    await show("Boulangerie active");
    await act(async () => oldReply(Response.json([business("ancien", "Ancien résultat")])));
    expect(first?.aborted).toBe(true);
    expect(host).not.toHaveTextContent("Ancien résultat");
    const selected = [...host.querySelectorAll("button")].find(button => button.textContent?.includes("Boulangerie active"));
    expect(selected).toBeDefined();
    await act(async () => selected!.click());
    await show("Envoi pour bon par compte-photo");
  });

  it("reports a search error separately from geolocation and retries the same term", async () => {
    state.loading = false;
    state.user = { id: "compte-photo" };
    state.fetch.mockResolvedValueOnce(Response.json({ message: "Recette" }, { status: 503 }));
    await render();
    await type("Marché");
    await show("Impossible de chercher les commerces.");
    expect(host).not.toHaveTextContent("Position indisponible.");
    expect(host).not.toHaveTextContent("Aucun commerce ne correspond");
    state.fetch.mockResolvedValueOnce(Response.json([]));
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer la recherche");
    await act(async () => retry!.click());
    await show("Aucun commerce ne correspond");
    const terms = state.fetch.mock.calls.map(([url]) => new URL(String(url)).searchParams.get("name"));
    expect(terms).toEqual(["ilike.%Marché%", "ilike.%Marché%"]);
  });
});
