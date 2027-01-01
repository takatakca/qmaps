import { focusManager, notifyManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DirectoryRecommendations from "@/components/recommendations/DirectoryRecommendations";
import { directoryCandidateKey, directoryPreferenceKey, useRecommendedBusinesses } from "@/hooks/useRecommendedBusinesses";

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
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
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

function focusFixture({ dismissed = true } = {}) {
  const nextListing = { ...visible, id: "account-b-listing", name: "Recommandation du compte B" };
  const guestListing = { ...visible, id: "guest-listing", name: "Recommandation invitée de recette" };
  let viewer: string | null = "qa-one";
  let nextSession: Promise<Response> | undefined;
  let nextPreferences: Promise<Response> | undefined;
  let nextCandidates: Promise<Response> | undefined;
  const requests: Array<{ path: string; account: string | null; method: string }> = [];
  vi.stubGlobal("fetch", vi.fn(async (raw: string, init: RequestInit) => {
    const url = new URL(raw, "https://qmaps.ca");
    const account = url.searchParams.get("account");
    const path = url.pathname.slice(api.length);
    requests.push({ path, account, method: init?.method ?? "GET" });
    switch (path) {
      case "/me": {
        const held = nextSession;
        nextSession = undefined;
        return held ?? (viewer ? Response.json({ id: viewer }) : Response.json({}, { status: 401 }));
      }
      case "/directory": {
        const held = nextCandidates;
        nextCandidates = undefined;
        return held ?? Response.json({ items: account === "qa-one" ? [hidden, visible] : account === "qa-two" ? [nextListing] : [guestListing], next: null });
      }
      case "/me/directory-preferences": {
        const held = nextPreferences;
        nextPreferences = undefined;
        return held ?? Response.json(account === "qa-one" && dismissed ? [{ id: hidden.id, city: null, dismissed: true, category_ids: [] }] : []);
      }
      case "/me/bookmarks": return Response.json([]);
      default: throw new Error("Requête de recette inattendue");
    }
  }));
  return { nextListing, guestListing, requests, setViewer: (value: string | null) => { viewer = value; },
    holdIdentity: () => {
      let finish!: (value: Response) => void;
      nextSession = new Promise(resolve => { finish = resolve; });
      return finish;
    },
    holdPreferences: () => {
      let finish!: (value: Response) => void;
      nextPreferences = new Promise(resolve => { finish = resolve; });
      return finish;
    },
    holdCandidates: () => {
      let finish!: (value: Response) => void;
      nextCandidates = new Promise(resolve => { finish = resolve; });
      return finish;
    },
  };
}

async function browserRefocus() {
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
}

describe("recommendations account verification on browser focus", () => {
  it("reads the dismissal again even if identity completes before the next render", async () => {
    const fixture = focusFixture();
    const finishOld = fixture.holdPreferences();
    const reads = () => fixture.requests.filter(item => item.path === "/me/directory-preferences");
    await mount();
    await until(() => expect(reads()).toHaveLength(1));
    await browserRefocus();
    await until(() => expect(reads()).toHaveLength(2));
    await act(async () => finishOld(Response.json([])));
    await until(() => expect(host).toHaveTextContent(visible.name));
    expect(host).not.toHaveTextContent(hidden.name);
  });

  it.each(["preferences", "candidates"] as const)("discards the pre-focus %s read even when the account has not changed", async source => {
    const preferences = source === "preferences";
    const fixture = focusFixture({ dismissed: preferences });
    const finishOld = preferences ? fixture.holdPreferences() : fixture.holdCandidates();
    const path = preferences ? "/me/directory-preferences" : "/directory";
    const reads = () => fixture.requests.filter(item => item.path === path);
    await mount();
    await until(() => expect(reads()).toHaveLength(1));
    const finishIdentity = fixture.holdIdentity();
    const before = fixture.requests.length;
    await browserRefocus();
    await until(() => expect(fixture.requests.slice(before)).toEqual([{ path: "/me", account: null, method: "GET" }]));
    const finishNew = preferences ? undefined : fixture.holdCandidates();
    await act(async () => finishIdentity(Response.json({ id: "qa-one" })));
    await until(() => expect(reads()).toHaveLength(2));
    if (finishNew) await act(async () => finishNew(Response.json({ items: [visible], next: null })));
    await until(() => expect(host).toHaveTextContent(visible.name));
    expect(host).not.toHaveTextContent(hidden.name);
    await act(async () => finishOld(Response.json(preferences ? [] : { items: [hidden], next: null })));
    expect(host).toHaveTextContent(visible.name);
    expect(host).not.toHaveTextContent(hidden.name);
    expect(fixture.requests.every(item => item.method === "GET")).toBe(true);
  });

  it("waits for current candidates when the same account’s preferences finish first on focus", async () => {
    const fixture = focusFixture({ dismissed: false });
    await mount();
    await until(() => expect(host).toHaveTextContent(hidden.name));
    const finishIdentity = fixture.holdIdentity();
    const finishPreferences = fixture.holdPreferences();
    const finishCandidates = fixture.holdCandidates();
    await browserRefocus();
    await until(() => expect(host).not.toHaveTextContent(hidden.name));

    await act(async () => finishIdentity(Response.json({ id: "qa-one" })));
    await until(() => expect(fixture.requests.filter(item => item.path === "/me/directory-preferences")).toHaveLength(2));
    expect(fixture.requests.filter(item => item.path === "/directory" && item.account === "qa-one")).toHaveLength(2);
    await act(async () => finishPreferences(Response.json([])));
    await until(() => expect(cache.getQueryState([...directoryPreferenceKey, "qa-one"])?.dataUpdateCount).toBe(2));
    expect(host).not.toHaveTextContent(hidden.name);
    expect(host).toHaveTextContent("Chargement…");
    expect(host.querySelector("button")).toBeNull();

    await act(async () => finishCandidates(Response.json({ items: [visible], next: null })));
    await until(() => expect(host).toHaveTextContent(visible.name));
    expect(host).not.toHaveTextContent(hidden.name);
    expect(host).toHaveTextContent("Pas intéressé");
    expect(fixture.requests.every(item => item.method === "GET")).toBe(true);
  });

  it("withholds cached cards and dismissals while only the candidate refresh is paused", async () => {
    const fixture = focusFixture({ dismissed: false });
    await mount();
    await until(() => expect(host).toHaveTextContent(hidden.name));
    onlineManager.setOnline(false);
    await act(async () => { await cache.invalidateQueries({ queryKey: [...directoryCandidateKey, "qa-one"] }); });
    await until(() => expect(host).not.toHaveTextContent(hidden.name));
    expect(host).toHaveTextContent("Chargement…");
    expect(host.querySelector("button")).toBeNull();

    const finish = fixture.holdCandidates();
    await act(async () => { onlineManager.setOnline(true); });
    await act(async () => finish(Response.json({ items: [visible], next: null })));
    await until(() => expect(host).toHaveTextContent(visible.name));
    expect(host).not.toHaveTextContent(hidden.name);
  });

  it.each([
    ["ouverture", "reconnexion"],
    ["retour sur l’onglet", "reconnexion"],
    ["ouverture", "retour sur l’onglet"],
    ["retour sur l’onglet", "retour sur l’onglet"],
  ] as const)(
    "écarte la vérification du compte en cours (%s puis %s)", async (stage, resume) => {
      const fixture = focusFixture();
      if (stage === "retour sur l’onglet") {
        await mount();
        await until(() => expect(host).toHaveTextContent(visible.name));
      }
      const finish = fixture.holdIdentity();
      if (stage === "ouverture") await mount();
      else await browserRefocus();
      await until(() => expect(host).toHaveTextContent("Chargement…"));
      const before = fixture.requests.length;
      fixture.setViewer("qa-two");
      if (resume === "reconnexion") {
        onlineManager.setOnline(false);
        await act(async () => { onlineManager.setOnline(true); });
      } else await browserRefocus();
      await act(async () => finish(Response.json({ id: "qa-one" })));
      await until(() => expect(host).toHaveTextContent(fixture.nextListing.name));
      expect(host).not.toHaveTextContent(visible.name);
      expect(fixture.requests[before]).toEqual({ path: "/me", account: null, method: "GET" });
      expect(fixture.requests.slice(before + 1).every(item => item.account === "qa-two" && item.method === "GET")).toBe(true);
    },
  );

  it("ignore la réponse tardive du compte si l’autre onglet a fermé la session", async () => {
    const fixture = focusFixture();
    const finish = fixture.holdIdentity();
    await mount();
    await until(() => expect(fixture.requests).toHaveLength(1));
    fixture.setViewer(null);
    await browserRefocus();
    await until(() => expect(host).toHaveTextContent(fixture.guestListing.name));
    await act(async () => finish(Response.json({ id: "qa-one" })));
    expect(host).not.toHaveTextContent(visible.name);
    const dismiss = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Pas intéressé");
    await act(async () => dismiss!.click());
    expect(fixture.requests.slice(1)).toEqual([
      { path: "/me", account: null, method: "GET" },
      { path: "/directory", account: "", method: "GET" },
    ]);
  });

  it.each([directoryCandidateKey, directoryPreferenceKey])(
    "attend le compte à la reconnexion avant de reprendre une lecture suspendue de %s", async key => {
      const fixture = focusFixture();
      await mount();
      await until(() => expect(host).toHaveTextContent(visible.name));
      onlineManager.setOnline(false);
      await act(async () => { await cache.invalidateQueries({ queryKey: [key, "qa-one"] }); });
      await until(() => expect(host).not.toHaveTextContent(visible.name));

      const before = fixture.requests.length;
      const finish = fixture.holdIdentity();
      fixture.setViewer("qa-two");
      await act(async () => { onlineManager.setOnline(true); });
      await until(() => expect(fixture.requests.slice(before)).toEqual([{ path: "/me", account: null, method: "GET" }]));
      expect(host.querySelector("button")).toBeNull();
      await act(async () => finish(Response.json({ id: "qa-two" })));
      await until(() => expect(host).toHaveTextContent(fixture.nextListing.name));
      expect(host).not.toHaveTextContent(visible.name);
      expect(fixture.requests.slice(before + 1).every(item => item.account === "qa-two" && item.method === "GET")).toBe(true);
    },
  );

  it("hides the previous account’s cards and actions on offline focus until the new account is verified", async () => {
    const fixture = focusFixture();
    await mount();
    await until(() => expect(host).toHaveTextContent(visible.name));
    expect(host).toHaveTextContent("Pas intéressé");
    const before = fixture.requests.length;
    fixture.setViewer("qa-two");
    onlineManager.setOnline(false);
    await browserRefocus();
    await until(() => expect(host).not.toHaveTextContent(visible.name));
    expect(host.querySelector("button")).toBeNull();
    expect(fixture.requests).toHaveLength(before);

    const finish = fixture.holdIdentity();
    await act(async () => { onlineManager.setOnline(true); });
    await until(() => expect(fixture.requests.slice(before)).toEqual([{ path: "/me", account: null, method: "GET" }]));
    expect(host).not.toHaveTextContent(visible.name);
    await act(async () => finish(Response.json({ id: "qa-two" })));
    await until(() => expect(host).toHaveTextContent(fixture.nextListing.name));
    expect(host).not.toHaveTextContent(visible.name);
    expect(fixture.requests.slice(before + 1).every(item => item.account === "qa-two" && item.method === "GET")).toBe(true);
  });

  it("withholds cached cards during an offline preference refresh until dismissals are known", async () => {
    const fixture = focusFixture({ dismissed: false });
    await mount();
    await until(() => expect(host).toHaveTextContent(hidden.name));
    onlineManager.setOnline(false);
    await act(async () => { await cache.invalidateQueries({ queryKey: ["qmaps-directory-preferences", "qa-one"] }); });
    await until(() => expect(host).not.toHaveTextContent(hidden.name));
    expect(host.querySelector("button")).toBeNull();

    const finish = fixture.holdPreferences();
    await act(async () => { onlineManager.setOnline(true); });
    await act(async () => finish(Response.json([
      { id: hidden.id, city: null, dismissed: true, category_ids: [] },
    ])));
    await until(() => expect(host).toHaveTextContent(visible.name));
    expect(host).not.toHaveTextContent(hidden.name);
  });

  it("does not restore cached recommendations until the same account’s current dismissals are read", async () => {
    const fixture = focusFixture({ dismissed: false });
    await mount();
    await until(() => expect(host).toHaveTextContent(hidden.name));
    const before = fixture.requests.length;
    const finishIdentity = fixture.holdIdentity();
    const finishPreferences = fixture.holdPreferences();
    await browserRefocus();
    await until(() => expect(host).not.toHaveTextContent(hidden.name));
    expect(fixture.requests.slice(before)).toEqual([{ path: "/me", account: null, method: "GET" }]);

    await act(async () => finishIdentity(Response.json({ id: "qa-one" })));
    await until(() => expect(fixture.requests.slice(before + 1)).toContainEqual({
      path: "/me/directory-preferences", account: "qa-one", method: "GET",
    }));
    expect(host).not.toHaveTextContent(hidden.name);
    expect(host).not.toHaveTextContent(visible.name);
    expect(host).toHaveTextContent("Chargement…");
    expect(host.querySelector("button")).toBeNull();

    await act(async () => finishPreferences(Response.json([
      { id: hidden.id, city: null, dismissed: true, category_ids: [] },
    ])));
    await until(() => expect(host).toHaveTextContent(visible.name));
    expect(host).not.toHaveTextContent(hidden.name);
    expect(fixture.requests.slice(before + 1).every(item => item.account === "qa-one" && item.method === "GET")).toBe(true);
  });

  it("rechecks a still-fresh session and does not show or refresh recommendations of the former account", async () => {
    const fixture = focusFixture();
    await mount();
    await until(() => expect(host).toHaveTextContent(visible.name));
    expect(host).not.toHaveTextContent(hidden.name);
    const before = fixture.requests.length;
    fixture.setViewer("qa-two");
    const finish = fixture.holdIdentity();
    await browserRefocus();
    await until(() => expect(fixture.requests.slice(before).some(item => item.path === "/me")).toBe(true));
    await until(() => expect(host).not.toHaveTextContent(visible.name));
    expect(host).toHaveTextContent("Chargement…");
    expect(fixture.requests.slice(before)).toEqual([{ path: "/me", account: null, method: "GET" }]);

    await act(async () => finish(Response.json({ id: "qa-two" })));
    await until(() => expect(host).toHaveTextContent(fixture.nextListing.name));
    expect(host).not.toHaveTextContent(visible.name);
    expect(host).not.toHaveTextContent(hidden.name);
    expect(fixture.requests.slice(before + 1).map(item => item.path).sort()).toEqual([
      "/directory", "/me/bookmarks", "/me/directory-preferences",
    ]);
    expect(fixture.requests.slice(before + 1).every(item => item.account === "qa-two" && item.method === "GET")).toBe(true);
  });

  it("offers a retry when the focus identity read stalls and ignores its late response", async () => {
    const fixture = focusFixture();
    await mount();
    await until(() => expect(host).toHaveTextContent(visible.name));
    const before = fixture.requests.length;
    const finishIdentity = fixture.holdIdentity();

    vi.useFakeTimers();
    try {
      await browserRefocus();
      await act(async () => { await vi.advanceTimersByTimeAsync(8_050); });
    } finally {
      vi.useRealTimers();
    }

    await until(() => expect(retryButton()).toBeEnabled());
    expect(host).not.toHaveTextContent(visible.name);
    expect(host).not.toHaveTextContent(fixture.guestListing.name);
    expect(fixture.requests.slice(before)).toEqual([{ path: "/me", account: null, method: "GET" }]);

    fixture.setViewer("qa-two");
    await act(async () => retryButton()!.click());
    await until(() => expect(host).toHaveTextContent(fixture.nextListing.name));
    await act(async () => finishIdentity(Response.json({ id: "qa-one" })));
    expect(host).toHaveTextContent(fixture.nextListing.name);
    expect(host).not.toHaveTextContent(visible.name);
    expect(fixture.requests.slice(before + 1, before + 2)).toEqual([{ path: "/me", account: null, method: "GET" }]);
    expect(fixture.requests.slice(before + 2).map(item => item.path).sort()).toEqual([
      "/directory", "/me/bookmarks", "/me/directory-preferences",
    ]);
    expect(fixture.requests.slice(before + 2).every(item => item.account === "qa-two" && item.method === "GET")).toBe(true);
  });

  it("offers identity recovery even when preferences of the unconfirmed account are still pending", async () => {
    const fixture = focusFixture();
    const finishObsoletePreferences = fixture.holdPreferences();
    await mount();
    await until(() => expect(fixture.requests).toContainEqual({
      path: "/me/directory-preferences", account: "qa-one", method: "GET",
    }));
    const before = fixture.requests.length;
    const failIdentity = fixture.holdIdentity();
    await browserRefocus();
    await until(() => expect(fixture.requests.slice(before)).toEqual([{ path: "/me", account: null, method: "GET" }]));
    expect(host).toHaveTextContent("Chargement…");

    await act(async () => failIdentity(busy()));
    await until(() => expect(host).toHaveTextContent("Recommandations temporairement indisponibles."));
    expect(retryButton()).toBeEnabled();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Recommandations temporairement indisponibles.");
    expect(host).not.toHaveTextContent(visible.name);
    expect(host).not.toHaveTextContent(hidden.name);
    expect(host).not.toHaveTextContent(fixture.guestListing.name);

    fixture.setViewer("qa-two");
    await act(async () => retryButton()!.click());
    await until(() => expect(host).toHaveTextContent(fixture.nextListing.name));
    await act(async () => finishObsoletePreferences(Response.json([])));
    expect(host).toHaveTextContent(fixture.nextListing.name);
    expect(host).not.toHaveTextContent(visible.name);
    expect(host).not.toHaveTextContent(hidden.name);
    expect(fixture.requests.slice(before + 1, before + 2)).toEqual([{ path: "/me", account: null, method: "GET" }]);
    expect(fixture.requests.slice(before + 2).map(item => item.path).sort()).toEqual([
      "/directory", "/me/bookmarks", "/me/directory-preferences",
    ]);
    expect(fixture.requests.slice(before + 2).every(item => item.account === "qa-two" && item.method === "GET")).toBe(true);
  });

  it("does not treat a failed session recheck as a guest and resumes only guest reads after a real 401", async () => {
    const fixture = focusFixture();
    await mount();
    await until(() => expect(host).toHaveTextContent(visible.name));
    const before = fixture.requests.length;
    const finish = fixture.holdIdentity();
    await browserRefocus();
    await until(() => expect(fixture.requests.slice(before).some(item => item.path === "/me")).toBe(true));
    await act(async () => finish(busy()));
    await until(() => expect(retryButton()).toBeEnabled());
    expect(host).not.toHaveTextContent(visible.name);
    expect(host).not.toHaveTextContent(fixture.guestListing.name);
    expect(fixture.requests.slice(before)).toEqual([{ path: "/me", account: null, method: "GET" }]);

    fixture.setViewer(null);
    await act(async () => retryButton()!.click());
    await until(() => expect(host).toHaveTextContent(fixture.guestListing.name));
    expect(host).not.toHaveTextContent(visible.name);
    expect(fixture.requests.slice(before + 1)).toEqual([
      { path: "/me", account: null, method: "GET" },
      { path: "/directory", account: "", method: "GET" },
    ]);
  });
});

const recommendation = { ...visible, id: "f1f81637-5b5d-490b-91bd-f6b069084bd9", name: "Fiche recommandée de recette" };
const nextAccountRecommendation = { ...visible, id: "b6c50479-02d2-467a-b634-ca48f5d204df", name: "Nouvelle fiche du compte B" };
const preferencePath = api + "/me/directory-preferences";
const dismissalPath = preferencePath + "/" + recommendation.id;
const recordedDismissal = (id: string) => ({ id, city: null, dismissed: true, category_ids: [] });

function dismissalFixture(firstReceipt?: unknown[]) {
  let account = "qa-one";
  let nextAccountOnWrite: string | undefined;
  let failAfterCommit = false;
  let pendingWrite: Promise<void> | undefined;
  let heldRequest: "identity" | "PUT" | "GET" | undefined;
  let receiptSignal: AbortSignal | null | undefined;
  const hiddenBy = new Map<string, Set<string>>();
  const calls: { path: string; method: string; account: string | null; body: unknown }[] = [];
  const request = vi.fn(async (raw: string, init: RequestInit) => {
    const url = new URL(raw, "https://qmaps.ca");
    const method = init.method ?? "GET";
    const body = init.body === undefined ? null : JSON.parse(String(init.body));
    calls.push({ path: url.pathname, method, account: url.searchParams.get("account"), body });
    if (url.pathname === api + "/me") {
      if (heldRequest === "identity") {
        heldRequest = undefined;
        receiptSignal = init.signal;
        return await new Promise<Response>(() => {});
      }
      return Response.json({ id: account });
    }
    if (url.pathname === api + "/me/bookmarks") return Response.json([]);
    if (url.pathname === api + "/directory") return Response.json({
      items: url.searchParams.get("account") === "qa-two" ? [recommendation, nextAccountRecommendation] : [recommendation],
      next: null,
    });
    if (url.pathname === preferencePath && method === "GET") {
      if (url.searchParams.get("account") !== account) return Response.json({ error: "Session modifiée" }, { status: 409 });
      if (heldRequest === "GET" && hiddenBy.get(account)?.has(recommendation.id)) {
        heldRequest = undefined;
        receiptSignal = init.signal;
        return await new Promise<Response>(() => {});
      }
      if (firstReceipt && hiddenBy.get(account)?.has(recommendation.id)) {
        const response = firstReceipt;
        firstReceipt = undefined;
        return Response.json(response);
      }
      return Response.json([...hiddenBy.get(account) ?? []].map(recordedDismissal));
    }
    if (url.pathname === dismissalPath && method === "PUT") {
      if (nextAccountOnWrite) { account = nextAccountOnWrite; nextAccountOnWrite = undefined; }
      if (body.accountId !== account) return Response.json({ error: "Session modifiée" }, { status: 409 });
      const writer = account;
      await pendingWrite;
      const dismissed = hiddenBy.get(writer) ?? new Set<string>();
      hiddenBy.set(writer, dismissed.add(recommendation.id));
      if (heldRequest === "PUT") {
        receiptSignal = init.signal;
        return await new Promise<Response>(() => {});
      }
      return failAfterCommit ? busy() : new Response(null, { status: 204 });
    }
    throw new Error("Requête de retrait inattendue");
  });
  vi.stubGlobal("fetch", request);
  return {
    calls,
    writes: () => calls.filter(call => call.method === "PUT"),
    changeAccount: () => { account = "qa-two"; },
    switchWhenWriting: () => { nextAccountOnWrite = "qa-two"; },
    loseReceipt: () => { failAfterCommit = true; },
    holdRequest: (stage: "identity" | "PUT" | "GET") => { heldRequest = stage; },
    receiptAborted: () => receiptSignal?.aborted,
    pauseReceipt: () => {
      let finish!: () => void;
      pendingWrite = new Promise(resolve => { finish = resolve; });
      return () => act(async () => finish());
    },
  };
}

const withdrawalControls = () => [...host.querySelectorAll("button")].filter(button =>
  button.textContent?.trim() === "Pas intéressé" &&
  button.parentElement?.parentElement?.textContent?.includes(recommendation.name),
);
const appearances = () => [...host.querySelectorAll("p")].filter(node => node.textContent === recommendation.name);
const clickWithdrawal = (control: HTMLButtonElement) => act(async () => { control.click(); });

async function startWithdrawalAndAdvanceDeadline() {
  vi.useFakeTimers();
  try {
    await clickWithdrawal(withdrawalControls()[0]);
    await act(async () => { await vi.advanceTimersByTimeAsync(8_050); });
  } finally {
    vi.useRealTimers();
  }
}

describe("native directory recommendation withdrawal receipts", () => {
  it("retrouve les recommandations du nouveau compte à la reconnexion sans retour de focus", async () => {
    const fixture = dismissalFixture();
    await mount();
    await until(() => expect(withdrawalControls()).toHaveLength(2));
    const before = fixture.calls.length;
    onlineManager.setOnline(false);
    fixture.changeAccount();
    await act(async () => { onlineManager.setOnline(true); });
    await until(() => expect(host).toHaveTextContent(nextAccountRecommendation.name));
    expect(fixture.calls[before]).toMatchObject({ path: api + "/me", method: "GET" });
    expect(fixture.calls.slice(before + 1).every(item => item.account === "qa-two" && item.method === "GET")).toBe(true);
    expect(fixture.calls.slice(before + 1).map(item => item.path).sort()).toEqual([
      api + "/directory", api + "/me/bookmarks", preferencePath,
    ]);
  });

  it.each(["au clic", "avant la vérification", "pendant la vérification"] as const)(
    "ne reporte pas le retrait à la reconnexion si le réseau est perdu %s", async stage => {
      const fixture = dismissalFixture();
      await mount();
      await until(() => expect(withdrawalControls()).toHaveLength(2));
      if (stage === "pendant la vérification") {
        vi.mocked(fetch).mockImplementationOnce(async () => {
          onlineManager.setOnline(false);
          return Response.json({ id: "qa-one" });
        });
      }
      await act(async () => {
        if (stage === "au clic") onlineManager.setOnline(false);
        withdrawalControls()[0].click();
        if (stage === "avant la vérification") onlineManager.setOnline(false);
      });
      const pending = cache.isMutating();
      await act(async () => { onlineManager.setOnline(true); });
      await until(() => expect(cache.isMutating()).toBe(0));
      expect(fixture.writes()).toHaveLength(0);
      expect(pending).toBe(0);
      await until(() => expect(withdrawalControls()[1]).toBeEnabled());

      await clickWithdrawal(withdrawalControls()[1]);
      await until(() => expect(appearances()).toHaveLength(0));
      expect(fixture.writes().map(call => call.body)).toEqual([{ action: "dismiss", accountId: "qa-one" }]);
    },
  );

  it("relit le reçu sans attendre la reconnexion si le réseau est signalé hors ligne après le PUT", async () => {
    const fixture = dismissalFixture();
    const finish = fixture.pauseReceipt();
    await mount();
    await until(() => expect(withdrawalControls()).toHaveLength(2));
    await clickWithdrawal(withdrawalControls()[0]);
    await until(() => expect(fixture.writes()).toHaveLength(1));
    const mark = fixture.calls.length;
    onlineManager.setOnline(false);
    await finish();
    await until(() => expect(cache.isMutating()).toBe(0));
    expect(fixture.calls.slice(mark)).toEqual([{ path: preferencePath, method: "GET", account: "qa-one", body: null }]);
    expect(cache.getMutationCache().getAll()[0]?.state.status).toBe("success");
    expect(appearances()).toHaveLength(0);
    await act(async () => { onlineManager.setOnline(true); });
    expect(fixture.writes()).toHaveLength(1);
  });

  it.each([
    [1, false], [1, true], [2, false], [2, true],
  ] as const)("rechecks a dismissal after %i focus events (changed viewer: %s)", async (interruptions, changed) => {
    const fixture = dismissalFixture();
    await mount();
    await until(() => expect(withdrawalControls()).toHaveLength(2));
    fixture.holdRequest("GET");
    await clickWithdrawal(withdrawalControls()[0]);
    await until(() => expect(fixture.receiptAborted()).toBe(false));
    if (interruptions === 2) {
      const mark = fixture.calls.length;
      fixture.holdRequest("GET");
      await browserRefocus();
      await until(() => {
        expect(fixture.calls.slice(mark)).toContainEqual(expect.objectContaining({ path: preferencePath, account: "qa-one" }));
        expect(fixture.receiptAborted()).toBe(false);
        expect(cache.isMutating()).toBe(1);
      });
    }
    const before = fixture.calls.length;
    if (changed) fixture.changeAccount();
    await browserRefocus();
    await until(() => expect(fixture.receiptAborted()).toBe(true));
    await until(() => expect(cache.isMutating()).toBe(0));
    const reads = fixture.calls.slice(before).filter(call => call.path === preferencePath);
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every(call => call.account === (changed ? "qa-two" : "qa-one"))).toBe(true);
    if (changed) await until(() => expect(host).toHaveTextContent(nextAccountRecommendation.name));
    await until(() => expect(appearances()).toHaveLength(changed ? 2 : 0));
    expect(fixture.writes()).toHaveLength(1);
    expect(cache.getMutationCache().getAll()[0]?.state.status).toBe("success");
  });

  it("stops after three interrupted reads without accepting a cached dismissal as the receipt", async () => {
    const fixture = dismissalFixture();
    const finish = fixture.pauseReceipt();
    const key = [...directoryPreferenceKey, "qa-one"];
    await mount();
    await until(() => expect(withdrawalControls()).toHaveLength(2));
    await clickWithdrawal(withdrawalControls()[0]);
    await until(() => expect(fixture.writes()).toHaveLength(1));
    // Another refresh saw the dismissal before this PUT completed.
    act(() => { cache.setQueryData(key, [recordedDismissal(recommendation.id)]); });
    const mark = fixture.calls.length;
    const reads = () => fixture.calls.slice(mark).filter(call => call.path === preferencePath);
    fixture.holdRequest("GET");
    await finish();
    for (let attempt = 1; attempt <= 3; attempt++) {
      await until(() => expect(reads()).toHaveLength(attempt));
      fixture.holdRequest("GET");
      await act(async () => { await cache.cancelQueries({ queryKey: key, exact: true }); });
    }
    await until(() => expect(cache.isMutating()).toBe(0));
    expect(cache.getMutationCache().getAll()[0]?.state.status).toBe("error");
    expect(reads()).toHaveLength(3);
    expect(fixture.writes()).toHaveLength(1);
  });

  it("does not retry a completed read that lacks the requested dismissal", async () => {
    const fixture = dismissalFixture([]);
    await mount();
    await until(() => expect(withdrawalControls()).toHaveLength(2));
    const mark = fixture.calls.length;
    await clickWithdrawal(withdrawalControls()[0]);
    await until(() => expect(cache.getMutationCache().getAll()[0]?.state.status).toBe("error"));
    expect(fixture.calls.slice(mark).filter(call => call.path === preferencePath)).toHaveLength(1);
    expect(fixture.writes()).toHaveLength(1);
  });

  it("releases the controls when identity cannot be confirmed and sends no withdrawal", async () => {
    const fixture = dismissalFixture();
    await mount();
    await until(() => expect(withdrawalControls()).toHaveLength(2));
    fixture.holdRequest("identity");
    await startWithdrawalAndAdvanceDeadline();

    await until(() => expect(withdrawalControls()[0]).toBeEnabled());
    expect(fixture.receiptAborted()).toBe(true);
    expect(fixture.writes()).toHaveLength(0);
    expect(appearances()).toHaveLength(2);
  });

  it.each(["PUT", "GET"] as const)("recovers a held %s receipt with one withdrawal in the same account", async method => {
    const fixture = dismissalFixture();
    await mount();
    await until(() => expect(withdrawalControls()).toHaveLength(2));
    fixture.holdRequest(method);
    const before = fixture.calls.length;
    await startWithdrawalAndAdvanceDeadline();
    if (method === "GET") {
      await until(() => expect(retryButton()).toBeEnabled());
      expect(host).not.toHaveTextContent(recommendation.name);
      await act(async () => retryButton()!.click());
    }

    await until(() => expect(appearances()).toHaveLength(0));
    expect(retryButton()).toBeUndefined();
    expect(fixture.receiptAborted()).toBe(true);
    expect(fixture.writes().map(call => call.body)).toEqual([{ action: "dismiss", accountId: "qa-one" }]);
    expect(fixture.calls.slice(before).filter(call => call.path === preferencePath)).toEqual(
      Array.from({ length: method === "GET" ? 2 : 1 }, () => ({
        path: preferencePath, method: "GET", account: "qa-one", body: null,
      })),
    );
  });

  it("rechecks a stale withdrawer before writing and waits for a deliberate click in the new account", async () => {
    const fixture = dismissalFixture();
    await mount();
    await until(() => expect(withdrawalControls()).toHaveLength(2));
    const staleControl = withdrawalControls()[0];
    const mark = fixture.calls.length;
    fixture.changeAccount();
    await clickWithdrawal(staleControl);

    expect(fixture.writes()).toEqual([]);
    await until(() => expect(host).toHaveTextContent(nextAccountRecommendation.name));
    expect(fixture.calls.slice(mark).some(call => call.path === api + "/me" && call.method === "GET")).toBe(true);
    expect(fixture.calls.slice(mark).some(call => call.path === preferencePath && call.account === "qa-two")).toBe(true);
    expect(appearances()).toHaveLength(2);

    await clickWithdrawal(withdrawalControls()[0]);
    await until(() => expect(appearances()).toHaveLength(0));
    expect(fixture.writes().map(call => call.body)).toEqual([{ action: "dismiss", accountId: "qa-two" }]);
    expect(host).toHaveTextContent(nextAccountRecommendation.name);
  });

  it("reads the persisted dismissal in the same account when the commit loses its receipt, without replay", async () => {
    const fixture = dismissalFixture();
    fixture.loseReceipt();
    await mount();
    await until(() => expect(withdrawalControls()).toHaveLength(2));
    await clickWithdrawal(withdrawalControls()[0]);
    await until(() => expect(appearances()).toHaveLength(0));

    const write = fixture.writes()[0];
    expect(fixture.writes()).toHaveLength(1);
    expect(write.body).toEqual({ action: "dismiss", accountId: "qa-one" });
    expect(fixture.calls.slice(fixture.calls.indexOf(write) + 1)).toContainEqual(expect.objectContaining({
      path: preferencePath, method: "GET", account: "qa-one",
    }));
  });

  const dismissed = recordedDismissal(recommendation.id);
  it.each([
    ["duplicate", [dismissed, dismissed]],
    ["conflicting UUID case", [dismissed, { ...dismissed, id: recommendation.id.toUpperCase(), dismissed: false }]],
    ["conflicting", [dismissed, { ...dismissed, dismissed: false, city: "Laval" }]],
    ["unredacted city", [{ ...dismissed, city: "Laval" }]],
    ["unredacted categories", [{ ...dismissed, category_ids: [nextAccountRecommendation.id] }]],
    ["unexpected field", [{ ...dismissed, viewed_at: "2026-12-10T12:00:00Z" }]],
  ] as const)("rejects an ambiguous dismissal receipt (%s) and recovers by reading only", async (_, rows) => {
    const fixture = dismissalFixture([...rows]);
    fixture.loseReceipt();
    await mount();
    await until(() => expect(withdrawalControls()).toHaveLength(2));
    await clickWithdrawal(withdrawalControls()[0]);
    await until(() => expect(retryButton()).toBeEnabled());
    expect(cache.getQueryData(["qmaps-directory-preferences", "qa-one"])).toEqual([]);
    expect(host).not.toHaveTextContent(recommendation.name);
    await act(async () => retryButton()!.click());
    await until(() => expect(cache.getQueryData(["qmaps-directory-preferences", "qa-one"])).toEqual([dismissed]));
    expect(retryButton()).toBeUndefined();
    expect(appearances()).toHaveLength(0);
    expect(fixture.writes()).toHaveLength(1);
  });

  it("uses one in-flight write for the same listing across both recommendation rails", async () => {
    const fixture = dismissalFixture();
    const finish = fixture.pauseReceipt();
    await mount();
    await until(() => expect(withdrawalControls()).toHaveLength(2));
    const [first, second] = withdrawalControls();
    await clickWithdrawal(first);
    await until(() => expect(fixture.writes()).toHaveLength(1));
    await clickWithdrawal(second);
    const heldWrites = fixture.writes().length;
    await finish();
    expect(heldWrites).toBe(1);
    await until(() => expect(appearances()).toHaveLength(0));
    expect(fixture.writes()).toHaveLength(1);
    const write = fixture.writes()[0];
    expect(fixture.calls.slice(fixture.calls.indexOf(write) + 1)).toContainEqual(expect.objectContaining({
      path: preferencePath, method: "GET", account: "qa-one",
    }));
  });

  it("recovers a 409 after the account read without repeating the withdrawal in the new account", async () => {
    const fixture = dismissalFixture();
    fixture.switchWhenWriting();
    await mount();
    await until(() => expect(withdrawalControls()).toHaveLength(2));
    const mark = fixture.calls.length;
    await clickWithdrawal(withdrawalControls()[0]);
    await until(() => expect(host).toHaveTextContent(nextAccountRecommendation.name));
    const write = fixture.writes()[0];
    expect(fixture.writes().map(call => call.body)).toEqual([{ action: "dismiss", accountId: "qa-one" }]);
    const index = fixture.calls.indexOf(write);
    expect(fixture.calls.slice(mark, index).some(call => call.path === api + "/me")).toBe(true);
    expect(fixture.calls.slice(index + 1).some(call => call.path === api + "/me")).toBe(true);
    expect(appearances()).toHaveLength(2);
  });
});
