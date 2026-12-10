import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";
import { ownedListingReviewUrl, ownedListingUrl } from "@/lib/ownedRoutes";

const api = "/api/v1/browser/";
const listing = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const other = "e01de00e-6de9-5663-b09b-18284e356a83";
const demo = "a9bf0001-0000-4000-8000-000000000001";
const viewer = { id: "1c94d892-3bc2-5237-99a2-71502232c0cc", handle: "qa-review-entry", roles: ["user"] };
const detail = (id: string) => api + "places/" + id;
let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
  vi.unstubAllGlobals();
});

async function open(id: string) {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[ownedListingReviewUrl(id)]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OwnedWorkspace />
    </MemoryRouter>
  </QueryClientProvider>));
}

function fixture(id: string, readDetail: () => Response) {
  const request = vi.fn(async (raw: string, options: RequestInit) => {
    expect(options.method).toBe("GET");
    const path = new URL(raw, "https://example.invalid").pathname;
    if (path === api + "me") return Response.json(viewer);
    if (path === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
    if (path === detail(id)) return readDetail();
    if (path === api + "places" || /\/(reviews|posts)$/.test(path)) return Response.json([]);
    if (path.endsWith("/photos")) return Response.json({ photos: [], next: null });
    if (path.endsWith("/guest-settings")) return Response.json({ reservations: false, waitlist: false });
    throw new Error("Unexpected review entry fixture request");
  });
  vi.stubGlobal("fetch", request);
  return request;
}

const composer = () => host.querySelector('form textarea[name="review"]');
const retry = () => [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer");
async function waitUntil(ready: () => boolean) {
  for (let i = 0; i < 100 && !ready(); i++)
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 4)); });
  expect(ready()).toBe(true);
}

describe("linked review verification in the independent workspace", () => {
  it.each([
    ["another listing", { id: other, name: "Autre commerce" }],
    ["a malformed ID", { id: "not-a-listing-id", name: "Fiche invalide" }],
    ["a blank name", { id: listing, name: " " }],
  ] as const)("does not open reviews for %s and retries only the requested detail", async (_label, wrong) => {
    let reads = 0;
    // UUID case does not change identity. Child routes still use the canonical ID.
    const request = fixture(listing, () => Response.json(++reads === 1 ? wrong
      : { id: listing.toUpperCase(), name: "Commerce confirmé", city: "Montréal" }));
    const placeRequests = () => request.mock.calls.filter(([url]) => url.startsWith(api + "places/")).map(([url]) => url);
    await open(listing);
    await waitUntil(() => Boolean(retry() || composer()));

    expect(composer()).toBeNull();
    expect(host).not.toHaveTextContent("Autre commerce");
    expect(host).not.toHaveTextContent("Fiche invalide");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de vérifier la fiche pour cet avis.");
    expect(retry()).toBeEnabled();
    expect(host.querySelector(`a[href="${ownedListingUrl(listing)}"]`)).toHaveTextContent("Retour à la fiche");
    expect(placeRequests()).toEqual([detail(listing)]);

    await act(async () => retry()!.click());
    await waitUntil(() => Boolean(composer()));
    expect(host).toHaveTextContent("Commerce confirmé");
    expect(placeRequests().slice(0, 2)).toEqual([detail(listing), detail(listing)]);
    expect(placeRequests().every(url => url === detail(listing) || url.startsWith(detail(listing) + "/"))).toBe(true);
    expect(placeRequests().filter(url => url.includes("/reviews"))).toEqual([
      `${detail(listing)}/reviews?account=${viewer.id}`,
    ]);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it("keeps the original 404 recovery without reading review, gallery or post data", async () => {
    const request = fixture(listing, () => Response.json({ error: "Fiche introuvable" }, { status: 404 }));
    await open(listing);
    await waitUntil(() => host.textContent?.includes("Fiche introuvable") === true);

    expect(composer()).toBeNull();
    expect(retry()).toBeEnabled();
    expect(request.mock.calls.filter(([url]) => url.startsWith(api + "places/")).map(([url]) => url)).toEqual([detail(listing)]);
  });

  it("still opens the confirmed example's reviews read-only", async () => {
    const request = fixture(demo, () => Response.json({ id: demo, name: "Bistro de nuit", city: "Montréal" }));
    await open(demo);
    await waitUntil(() => host.textContent?.includes("Aucun avis publié.") === true);

    expect(host).toHaveTextContent("Fiche d’exemple");
    expect(composer()).toBeNull();
    expect(request.mock.calls.filter(([url]) => url.includes("/reviews")).map(([url]) => url)).toEqual([detail(demo) + "/reviews"]);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });
});
