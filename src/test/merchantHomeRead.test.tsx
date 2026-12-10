import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MerchantHome from "@/pages/MerchantHome";

const fake = vi.hoisted(() => ({
  from: vi.fn(),
  user: null as { id: string; email?: string } | null,
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: fake.from } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.user, loading: false }) }));
vi.mock("@/hooks/useUnreadCounts", () => ({ useUnreadCounts: () => ({ unreadMessages: 0, unreadNotifications: 0 }) }));

const a = "owner-recette-a";
const b = "owner-recette-b";
const business = (owner: string) => ({
  id: "commerce-" + owner, owner_user_id: owner, name: owner === a ? "Commerce de recette A" : "Commerce de recette B",
  city: "Laval", address: "42 rue de Recette", is_active: true, avg_rating: 0, reviews_count: 0,
});
const get = (data: unknown, error: unknown = null) => ({ data, error, count: 0 });
const pending = () => {
  let resolve!: (r: ReturnType<typeof get>) => void;
  const promise = new Promise<ReturnType<typeof get>>(done => { resolve = done; });
  return { promise, resolve };
};
let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;
let catalogueReads: Array<{ viewer: string; signal?: AbortSignal }>;
let menuReads: string[];
const button = (text: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === text);
const fallback = "Créer mon entreprise";
const retry = "Réessayer de charger mes commerces";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => { act(callback); });
  catalogueReads = [];
  menuReads = [];
  fake.from.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
});

function mockCatalogue(respond: (viewer: string) => ReturnType<typeof get> | Promise<ReturnType<typeof get>>) {
  fake.from.mockImplementation((table: string) => {
    const filters = new Map<string, string>();
    let signal: AbortSignal | undefined;
    const query = {
      select: () => query,
      order: () => query,
      gte: () => query,
      limit: () => query,
      maybeSingle: () => query,
      eq: (key: string, id: string) => { filters.set(key, id); return query; },
      abortSignal: (nextSignal: AbortSignal) => { signal = nextSignal; return query; },
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => {
        if (table === "businesses") {
          const viewer = filters.get("owner_user_id")!;
          catalogueReads.push({ viewer, signal });
          return Promise.resolve(respond(viewer)).then(resolve, reject);
        }
        if (table === "profiles") return Promise.resolve(get({ display_name: filters.get("id") })).then(resolve, reject);
        if (table === "business_menu_items") menuReads.push(filters.get("business_id")!);
        if (table === "business_events" || table === "business_menu_items") return Promise.resolve(get([])).then(resolve, reject);
        return Promise.reject(new Error("Unexpected fixture table: " + table)).then(resolve, reject);
      },
    };
    return query;
  });
}
async function open(viewer: string) {
  fake.user = { id: viewer, email: `${viewer}@recipe.invalid` };
  await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter initialEntries={["/merchant/home"]}
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><MerchantHome /></MemoryRouter></QueryClientProvider>));
}

async function checkFailure() {
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger vos commerces."));
  expect(button(fallback)).toBeUndefined();
  expect(button(retry)).toBeEnabled();
}

describe("merchant home private catalogue reads", () => {
  it.each([503, 403])("distinguishes a failed catalogue (%i) from a verified empty list and retries only the read", async status => {
    let reads = 0;
    mockCatalogue(() => ++reads === 1 ? get(null, { status, message: "Détail backend non affiché" }) : get([business(a)]));
    await open(a);
    await checkFailure();
    expect(host).not.toHaveTextContent("Détail backend non affiché");
    expect(menuReads).toEqual([]);
    await act(async () => button(retry)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(business(a).name));
    expect(button(fallback)).toBeUndefined();
    expect(catalogueReads.map(read => read.viewer)).toEqual([a, a]);
    expect(menuReads).toEqual([business(a).id]);
  });

  it("drops the previous ready business immediately while a replacement account is being read", async () => {
    const next = pending();
    mockCatalogue(viewer => viewer === a ? get([business(a)]) : next.promise);
    await open(a);
    await vi.waitFor(() => expect(host).toHaveTextContent(business(a).name));
    await open(b);
    await vi.waitFor(() => expect(catalogueReads.map(read => read.viewer)).toEqual([a, b]));
    expect(host).not.toHaveTextContent(business(a).name);
    expect(button(fallback)).toBeUndefined();
    await act(async () => next.resolve(get(null, { status: 503 })));
    await checkFailure();
    expect(host).not.toHaveTextContent(business(a).name);
  });

  it("cancels the old request and ignores its late result once the new account's empty catalogue was confirmed", async () => {
    const old = pending();
    mockCatalogue(viewer => viewer === a ? old.promise : get([]));
    await open(a);
    await vi.waitFor(() => expect(catalogueReads).toHaveLength(1));
    const signal = catalogueReads[0].signal;
    await open(b);
    await vi.waitFor(() => expect(button(fallback)).toBeEnabled());
    await act(async () => old.resolve(get([business(a)])));
    expect(host).not.toHaveTextContent(business(a).name);
    expect(button(fallback)).toBeEnabled();
    expect(signal?.aborted).toBe(true);
    expect(menuReads).toEqual([]);
  });

  it.each([get(null), get([business(a)])])("does not interpret a missing or foreign payload as a confirmed catalogue (%j)", async response => {
    mockCatalogue(() => response);
    await open(b);
    await checkFailure();
    expect(host).not.toHaveTextContent(business(a).name);
    expect(menuReads).toEqual([]);
  });

  it("offers onboarding only after the current account's exact empty read completes", async () => {
    const first = pending();
    mockCatalogue(() => first.promise);
    await open(a);
    expect(button(fallback)).toBeUndefined();
    await act(async () => first.resolve(get([])));
    await vi.waitFor(() => expect(button(fallback)).toBeEnabled());
    expect(button(retry)).toBeUndefined();
  });
});
