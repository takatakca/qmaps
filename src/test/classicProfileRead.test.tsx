import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Profile from "@/pages/Profile";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(), user: null as { id: string } | null, loading: false, signOut: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => fake }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://recette.invalid", "factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const a = "50505050-a0a0-4a0a-8a0a-505050501001";
const b = "50505050-b0b0-4b0b-8b0b-505050501002";
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

const profile = (id: string, display_name: string) => Response.json([{ id, display_name }]);
const tally = (count: number) => new Response(null, { headers: { "content-range": `*/${count}` } });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.user = { id: a };
  fake.loading = false;
  fake.fetch.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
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

async function render() {
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={["/profile"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Profile />
      </MemoryRouter>
    </QueryClientProvider>,
  ));
}

function intercept(handler: (resource: string, account: string | null, init: RequestInit) => Response | Promise<Response>) {
  fake.fetch.mockImplementation(async (url: string, options: RequestInit) => {
    const target = new URL(url);
    const table = target.pathname.split("/").pop() ?? "";
    expect(target.origin).toBe("https://recette.invalid");
    expect(["GET", "HEAD"]).toContain(options.method);
    const account = target.searchParams.get(table === "profiles" ? "id" : "user_id")?.slice(3) ?? null;
    return handler(table, account, options);
  });
}

function contributions() {
  return [...host.querySelectorAll("button")].find(el => /^Avis\s*[08—]/.test(el.textContent ?? ""));
}

describe("lectures du profil client Classic", () => {
  it("retire aussitôt le profil du compte quitté, puis affiche le compte confirmé", async () => {
    let release!: () => void;
    const next = new Promise<void>(ready => { release = ready; });
    intercept(async (resource, account) => {
      if (account === b) await next;
      return resource === "profiles" ? profile(account!, account === a ? "Client A" : "Client B") : tally(account === a ? 8 : 0);
    });
    await render();
    await vi.waitFor(() => {
      expect(host.querySelector("h1")).toHaveTextContent("Client A");
      expect(contributions()).toHaveTextContent("8");
    });
    fake.user = { id: b };
    await render();
    expect(host.querySelector("h1")).not.toHaveTextContent("Client A");
    expect(contributions()).not.toHaveTextContent("8");
    await act(async () => release());
    await vi.waitFor(() => {
      expect(host.querySelector("h1")).toHaveTextContent("Client B");
      expect(contributions()).toHaveTextContent("0");
    });
  });

  it("écarte une réponse de profil retardée après un changement normal de compte", async () => {
    let release!: () => void;
    const delayed = new Promise<void>(ready => { release = ready; });
    let signal: AbortSignal | null | undefined;
    intercept(async (resource, account, init) => {
      if (resource === "profiles" && account === a) {
        signal = init.signal;
        await delayed;
        return profile(a, "Ancien profil retardé");
      }
      return resource === "profiles" ? profile(b, "Profil courant") : tally(0);
    });
    await render();
    await vi.waitFor(() => expect(fake.fetch.mock.calls.some(([url]) => String(url).includes("profiles"))).toBe(true));
    fake.user = { id: b };
    await render();
    await vi.waitFor(() => expect(host.querySelector("h1")).toHaveTextContent("Profil courant"));
    await act(async () => release());
    expect(host.querySelector("h1")).toHaveTextContent("Profil courant");
    expect(host).not.toHaveTextContent("Ancien profil retardé");
    expect(signal?.aborted).toBe(true);
  });

  it("distingue un compteur indisponible d’un zéro confirmé et ne relit que ce compteur", async () => {
    let available = false;
    intercept((resource, account) => {
      if (resource === "profiles") return profile(account!, "Profil consultable");
      return available ? tally(0) : Response.json({ message: "Indisponible" }, { status: 503 });
    });
    await render();
    await vi.waitFor(() => {
      expect(host.querySelector("h1")).toHaveTextContent("Profil consultable");
      expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de lire le nombre d’avis.");
      expect(contributions()).toHaveTextContent("—");
    });
    const retry = [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === "Relire le nombre d’avis");
    expect(retry).toBeEnabled();
    available = true;
    await act(async () => retry!.click());
    await vi.waitFor(() => {
      expect(host.querySelector('[role="alert"]')).toBeNull();
      expect(contributions()).toHaveTextContent("0");
    });
    const requests = fake.fetch.mock.calls.map(([url, options]) => [new URL(String(url)).pathname, options.method]);
    expect(requests).toHaveLength(3);
    expect(requests.slice(0, 2)).toEqual(expect.arrayContaining([
      ["/rest/v1/profiles", "GET"], ["/rest/v1/reviews", "HEAD"],
    ]));
    expect(requests[2]).toEqual(["/rest/v1/reviews", "HEAD"]);
  });
});
