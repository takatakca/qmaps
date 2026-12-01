import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DirectoryRecommendations from "@/components/recommendations/DirectoryRecommendations";
import { useRecommendedBusinesses } from "@/hooks/useRecommendedBusinesses";

vi.mock("@/components/BusinessCard", () => ({
  default: ({ business }: { business: { name: string } }) => <p>{business.name}</p>,
}));

const api = "/api/v1/browser";
const hidden = { id: "hidden-place", name: "Fiche masquée", city: "Laval", avg_rating: 5, reviews_count: 12, business_categories: [] };
const visible = { ...hidden, id: "visible-place", name: "Fiche visible", avg_rating: 4, reviews_count: 6 };
const busy = () => Response.json({ error: "Service indisponible" }, { status: 503 });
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

async function mount() {
  function Rails() {
    const { recommended, trending, loading, retryUnavailable } = useRecommendedBusinesses({ city: "Laval" });
    return <>
      <DirectoryRecommendations title="Recommandé pour vous" loading={loading}
        onRetry={retryUnavailable} items={recommended.map(({ business }) => ({ business }))} />
      <DirectoryRecommendations title="Tendance" loading={loading}
        items={trending.map(business => ({ business }))} />
    </>;
  }
  await act(async () => root.render(<QueryClientProvider client={cache}><Rails /></QueryClientProvider>));
}

function directoryFixture({ viewer = "qa-one", badPreferences = true, badCandidates = false, malformed = false }: {
  viewer?: string | null; badPreferences?: boolean; badCandidates?: boolean; malformed?: boolean;
} = {}) {
  let account = viewer;
  let preferencesUnavailable = badPreferences;
  let candidatesUnavailable = badCandidates;
  let malformedPreferences = malformed;
  const request = vi.fn(async (raw: string, _init: RequestInit) => {
    const url = new URL(raw, "https://qmaps.ca");
    switch (url.pathname) {
      case api + "/me":
        return account ? Response.json({ id: account }) : Response.json({ error: "Connexion requise" }, { status: 401 });
      case api + "/me/directory-preferences":
        expect(url.searchParams.get("account")).toBe(account);
        if (preferencesUnavailable) return busy();
        if (malformedPreferences) return Response.json({ items: [] });
        return Response.json(account === "qa-one" ? [{ id: hidden.id, city: null, dismissed: true, category_ids: [] }] : []);
      case api + "/directory":
        return candidatesUnavailable ? busy() : Response.json({ items: [hidden, visible], next: null });
      case api + "/me/bookmarks": return Response.json([]);
      default: throw new Error("Requête de recette inattendue");
    }
  });
  vi.stubGlobal("fetch", request);
  return { request, setAccount: (id: string | null) => { account = id; },
    restorePreferences: () => { preferencesUnavailable = false; malformedPreferences = false; },
    interruptPreferences: () => { preferencesUnavailable = true; },
    restoreCandidates: () => { candidatesUnavailable = false; },
  };
}
const retryButton = () => [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Réessayer les recommandations");
async function until(assertion: () => void) {
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 4)); });
    assertion();
  });
}

describe("native directory recommendation recovery", () => {
  it("does not show previously dismissed listings while preferences are unavailable, then retries scoped reads", async () => {
    const { request, restorePreferences } = directoryFixture();
    await mount();
    await until(() => expect(Boolean(host.querySelector('[role="alert"]')) || host.textContent?.includes(hidden.name)).toBe(true));
    expect(host).not.toHaveTextContent(hidden.name);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Recommandations temporairement indisponibles.");
    expect(host).not.toHaveTextContent(visible.name);
    expect(retryButton()).toBeEnabled();

    restorePreferences();
    await act(async () => retryButton()!.click());
    await until(() => expect(host).toHaveTextContent(visible.name));
    expect(host).not.toHaveTextContent(hidden.name);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(request.mock.calls.filter(([url]) => url.includes("/directory-preferences")).map(([url]) => url)).toEqual([
      api + "/me/directory-preferences?account=qa-one", api + "/me/directory-preferences?account=qa-one",
    ]);
    expect(request.mock.calls.every(([, init]) => (init.method ?? "GET") === "GET")).toBe(true);
  });

  it("recovers a guest candidate failure without attempting personal preference reads", async () => {
    const { request, restoreCandidates } = directoryFixture({ viewer: null, badCandidates: true });
    await mount();
    await until(() => expect(retryButton()).toBeEnabled());

    restoreCandidates();
    await act(async () => retryButton()!.click());
    await until(() => expect(host).toHaveTextContent(visible.name));
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(request.mock.calls.every(([url]) => !url.includes("/directory-preferences"))).toBe(true);
    expect(request.mock.calls.filter(([url]) => url.startsWith(api + "/directory?"))).toHaveLength(2);
  });

  it("does not mistake a malformed HTTP-success payload for an empty preference list", async () => {
    const { restorePreferences } = directoryFixture({ badPreferences: false, malformed: true });
    await mount();
    await until(() => expect(retryButton()).toBeEnabled());
    expect(host).not.toHaveTextContent(hidden.name);

    restorePreferences();
    await act(async () => retryButton()!.click());
    await until(() => expect(host).toHaveTextContent(visible.name));
    expect(host).not.toHaveTextContent(hidden.name);
  });

  it("keeps the dismissal applied when a fresh read of an already loaded account fails", async () => {
    const { interruptPreferences, restorePreferences } = directoryFixture({ badPreferences: false });
    await mount();
    await until(() => expect(host).toHaveTextContent(visible.name));
    expect(host).not.toHaveTextContent(hidden.name);

    interruptPreferences();
    await act(async () => { await cache.invalidateQueries({ queryKey: ["qmaps-directory-preferences", "qa-one"] }); });
    await until(() => expect(retryButton()).toBeEnabled());
    expect(host).not.toHaveTextContent(hidden.name);

    restorePreferences();
    await act(async () => retryButton()!.click());
    await until(() => expect(host).toHaveTextContent(visible.name));
    expect(host).not.toHaveTextContent(hidden.name);
  });

  it("retries recovery in the current account instead of keeping the old preference scope", async () => {
    const { request, setAccount, restorePreferences } = directoryFixture();
    await mount();
    await until(() => expect(retryButton()).toBeEnabled());

    setAccount("qa-two");
    restorePreferences();
    await act(async () => retryButton()!.click());
    await until(() => expect(host).toHaveTextContent(visible.name));
    expect(host).toHaveTextContent(hidden.name); // This second test account has no dismissal.
    expect(request.mock.calls.filter(([url]) => url.includes("/directory-preferences")).map(([url]) => url)).toEqual([
      api + "/me/directory-preferences?account=qa-one", api + "/me/directory-preferences?account=qa-two",
    ]);
  });
});
