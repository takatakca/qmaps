import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";
import RecentDirectory from "@/pages/RecentDirectory";
import { directoryPreferenceKey } from "@/hooks/useRecommendedBusinesses";

vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedGallery", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedReviews", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedWaitlistAvailability", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedPlaceProfile", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedPublicListingLink", () => ({ default: () => null }));

const api = "/api/v1/browser/";
const accountA = "ca100000-0000-4000-8000-000000000001";
const accountB = "ca100000-0000-4000-8000-000000000002";
const listing = { id: "ca100000-0000-4000-8000-000000000003", name: "Librairie du catalogue", city: "Laval" };
const demo = { id: "a9bf0001-0000-4000-8000-000000000001", name: "QMAPS Démo — Bistro de nuit", city: "Laval" };
const preference = "me/directory-preferences";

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

async function open(path = "/compte") {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Link to="/historique">Voir mon historique</Link>
      <Routes>
        <Route path="/compte" element={<OwnedWorkspace />} />
        <Route path="/historique" element={<RecentDirectory />} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>));
}

const control = (label: string) => [...host.querySelectorAll("button, a")].find(node => node.textContent?.trim() === label);
const listingButton = (name: string) => [...host.querySelectorAll("button")].find(node => node.querySelector("span")?.textContent === name);
async function click(get: () => Element | undefined) {
  await vi.waitFor(() => expect(get()).toBeDefined());
  await act(async () => (get() as HTMLElement).click());
}

function fixture() {
  let principal = accountA;
  let withdrawn = false;
  let holdReceipt: Promise<void> | undefined;
  const visits = new Map<string, string[]>();
  const writes: { path: string; accountId: string; principal: string; signal?: AbortSignal | null }[] = [];
  const request = vi.fn(async (raw: string, options?: RequestInit) => {
    const { pathname, searchParams } = new URL(raw, "https://qmaps.ca");
    const path = pathname.slice(api.length);
    if (path === "me") return Response.json({ id: principal, handle: "recette", roles: ["user"] });
    if (path.split("?")[0] === "me/publication-terms") return Response.json({ version: "recette", accepted: true });
    if (path === "places") return Response.json([listing, demo]);
    if (path === "me/places" && searchParams.get("account") === principal) return Response.json([listing]);
    if (path === "places/" + listing.id || path === "directory/" + listing.id) return Response.json(listing);
    if (path.endsWith("/posts")) return Response.json([]);
    if (path === preference && searchParams.get("account") === principal)
      return Response.json((visits.get(principal) ?? []).map(id => ({ id, city: null, dismissed: false, category_ids: [] })));
    if (path.startsWith(preference + "/") && options?.method === "PUT") {
      const submitted = JSON.parse(String(options.body));
      expect(submitted).toEqual({ action: "view", accountId: expect.any(String) });
      writes.push({ path, accountId: submitted.accountId, principal, signal: options.signal });
      if (submitted.accountId !== principal) return Response.json({ error: "Session modifiée" }, { status: 409 });
      if (withdrawn || path !== preference + "/" + listing.id) return Response.json({ error: "Introuvable" }, { status: 404 });
      visits.set(principal, [listing.id]);
      await holdReceipt;
      return new Response(null, { status: 204 });
    }
    throw new Error("Requête inattendue de recette");
  });
  vi.stubGlobal("fetch", request);
  return {
    visits, writes,
    switchAccount: () => { principal = accountB; },
    withdrawListing: () => { withdrawn = true; },
    pauseReceipt: () => {
      let finish!: () => void;
      holdReceipt = new Promise(resolve => { finish = resolve; });
      return finish;
    },
  };
}

describe("consultations from the signed-in discovery catalogue", () => {
  it("records an explicit real listing once, and the signed-in history reads it", async () => {
    const { visits, writes } = fixture();
    await open();
    await vi.waitFor(() => expect(listingButton(listing.name)).toBeDefined());
    expect(writes).toHaveLength(0);
    await click(() => listingButton("Bistro de nuit"));
    expect(host.querySelector("h2")).toHaveTextContent("Bistro de nuit");
    expect(writes).toHaveLength(0);
    await click(() => control("Retour aux fiches"));
    await vi.waitFor(() => expect(listingButton(listing.name)).toBeDefined());
    await act(async () => {
      const card = listingButton(listing.name)!;
      card.click();
      card.click();
    });
    expect(host.querySelector("h2")).toHaveTextContent(listing.name);
    await vi.waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({ path: preference + "/" + listing.id, accountId: accountA, principal: accountA });
    expect(visits.get(accountA)).toEqual([listing.id]);

    await act(async () => { await cache.invalidateQueries({ queryKey: ["qmaps-owned-places"] }); });
    expect(writes).toHaveLength(1);
    await click(() => control("Voir mon historique"));
    await vi.waitFor(() => expect(host.querySelector("li")).toHaveTextContent(listing.name));
    expect(writes).toHaveLength(1);
  });

  it.each(["account", "visibility"] as const)("keeps a stale %s rejection out of both histories", async stale => {
    const setup = fixture();
    const invalidate = vi.spyOn(cache, "invalidateQueries");
    await open();
    await vi.waitFor(() => expect(listingButton(listing.name)).toBeDefined());
    if (stale === "account") setup.switchAccount();
    else setup.withdrawListing();
    await click(() => listingButton(listing.name));
    await vi.waitFor(() => expect(setup.writes).toHaveLength(1));
    expect(setup.writes[0]).toMatchObject({ accountId: accountA, principal: stale === "account" ? accountB : accountA });
    expect(setup.visits.size).toBe(0);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it.each(["Retour aux fiches", "Voir mon historique"])("stops observing a pending receipt when leaving via %s", async controlLabel => {
    const setup = fixture();
    const finish = setup.pauseReceipt();
    const invalidate = vi.spyOn(cache, "invalidateQueries");
    await open();
    await click(() => listingButton(listing.name));
    await vi.waitFor(() => expect(setup.writes).toHaveLength(1));
    await click(() => control(controlLabel));
    expect(setup.writes[0].signal?.aborted).toBe(true);
    await act(async () => finish());
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: [...directoryPreferenceKey, accountA] });
    expect(setup.writes).toHaveLength(1);
  });

  it("does not count direct workspace deep links or a merchant opening their management view", async () => {
    const { writes } = fixture();
    await open("/compte?fiche=" + listing.id);
    await vi.waitFor(() => expect(host.querySelector("h2")).toHaveTextContent(listing.name));
    expect(writes).toHaveLength(0);

    await click(() => control("Mon commerce"));
    await click(() => listingButton(listing.name));
    await vi.waitFor(() => expect(host.querySelector("h2")).toHaveTextContent(listing.name));
    expect(host).toHaveTextContent("Nouvelle actualité");
    expect(writes).toHaveLength(0);
  });
});
