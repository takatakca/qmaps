import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicOwnedListing from "@/components/business/PublicOwnedListing";

vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedGallery", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedWaitlistAvailability", () => ({ default: () => null }));

const placeA = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const placeB = "e01de00e-6de9-5663-b09b-18284e356a83";
const prefix = "/api/v1/browser/places/";
const visitorPath = "/api/v1/browser/me";
const five = { id: "b9d45c4c-2b6e-46d3-bcdb-737a2c791101", rating: 5, author: "Camille",
  body: "Très bon accueil. ".repeat(15) + "Conclusion de Camille.", owner_reply: "Merci de votre visite.", mine: false };
const one = { id: "04f41950-23a4-4b3c-9d4a-becc31b07d02", rating: 1, author: "Morgan",
  body: null, owner_reply: null, mine: false };
const region = () => [...host.querySelectorAll("h3")]
  .find(heading => heading.textContent === "Avis de la communauté")?.parentElement;
const filter = () => region()?.querySelector("select");
const button = (label: string) => [...(region()?.querySelectorAll("button") ?? [])]
  .find(item => item.textContent === label);
let host: HTMLElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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

function mockReads(reviews: (id: string) => Response | Promise<Response>, guestFallback = false) {
  const request = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method !== "GET") throw new Error("Unexpected write");
    if (url === visitorPath) return Response.json({ error: "Connexion requise" }, { status: 401 });
    for (const [id, name] of [[placeA, "Commerce Alpha"], [placeB, "Commerce Bravo"]]) {
      if (url === prefix + id) return guestFallback && init.credentials !== "omit"
        ? Response.json({ error: "Session expirée" }, { status: 401 }) : Response.json({ id, name, city: "Montréal" });
      if (url === prefix + id + "/reviews") return reviews(id);
      if (url === prefix + id + "/posts") return Response.json([]);
      if (url === `/api/v1/browser/directory/${id}`) return Response.json({ id, name, status: "open" });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal("fetch", request);
  return request;
}

async function show(id: string) {
  await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <PublicOwnedListing id={id} />
  </MemoryRouter></QueryClientProvider>));
}

async function observe(check: () => void) {
  await vi.waitFor(async () => {
    // TanStack batches its observer notification on a timer, after fetch settles.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 4)); });
    check();
  }, { interval: 1 });
}

async function select(rating: string) {
  const input = filter();
  expect(input).toBeDefined();
  await act(async () => {
    input!.value = rating;
    input!.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("avis de la fiche publique QMAPS canonique", () => {
  it("filters the loaded ratings locally, distinguishes a filtered empty result, and does not write or read any private review", async () => {
    const request = mockReads(() => Response.json([five, one]));
    await show(placeA);
    await observe(() => expect(region()).toHaveTextContent("Morgan"));
    expect(filter()).toHaveAccessibleName("Filtrer les avis par note");
    expect(filter()).toHaveAccessibleDescription("Le filtre s’applique uniquement aux avis chargés sur cette fiche.");
    const calls = request.mock.calls.length;

    await select("5");
    expect(region()).toHaveTextContent("Camille · 5/5");
    expect(region()).not.toHaveTextContent("Morgan");
    await select("1");
    expect(region()).toHaveTextContent("Morgan · 1/5");
    expect(region()).not.toHaveTextContent("Camille");
    await select("3");
    expect(region()).toHaveTextContent("Aucun avis chargé ne correspond à cette note.");
    expect(region()).not.toHaveTextContent("Aucun avis publié.");
    await select("all");
    expect(region()).toHaveTextContent("Morgan");
    expect(region()).toHaveTextContent("Camille");
    expect(region()?.querySelector("form")).toBeNull();
    expect(request.mock.calls.length).toBe(calls);
    expect(request.mock.calls.filter(([url]) => url.includes("/reviews"))).toEqual([
      [prefix + placeA + "/reviews", expect.objectContaining({ method: "GET", credentials: "same-origin" })],
    ]);
  });

  it("discloses only the long review on demand, keeps the reply, and resets on opening a different place", async () => {
    const next = { ...five, author: "Alix", body: "Avis de Bravo. ".repeat(21) + "Conclusion de Bravo." };
    const request = mockReads(id => Response.json(id === placeA ? [five, one] : [next, one]), true);
    await show(placeA);
    await observe(() => expect(region()).toHaveTextContent("Très bon accueil"));
    expect(region()).not.toHaveTextContent("Conclusion de Camille.");
    const more = button("Lire plus");
    expect(more).toHaveAttribute("aria-expanded", "false");
    const target = document.getElementById(more!.getAttribute("aria-controls")!);
    expect(target).toHaveTextContent("Très bon accueil");
    expect(region()).toHaveTextContent("Réponse du commerce · Merci de votre visite.");
    await act(async () => more!.click());
    expect(target).toHaveTextContent("Conclusion de Camille.");
    expect(button("Lire moins")).toHaveAttribute("aria-expanded", "true");
    await act(async () => button("Lire moins")!.click());
    expect(target).not.toHaveTextContent("Conclusion de Camille.");

    await act(async () => button("Lire plus")!.click());
    await select("5");
    await show(placeB);
    await observe(() => expect(region()).toHaveTextContent("Alix"));
    expect(filter()?.value).toBe("all");
    expect(region()).toHaveTextContent("Morgan");
    expect(region()).not.toHaveTextContent(/Conclusion de Camille|Conclusion de Bravo/);
    expect(button("Lire plus")).toHaveAttribute("aria-expanded", "false");
    expect(request.mock.calls.filter(([url]) => url.includes("/reviews"))).toEqual([
      [prefix + placeA + "/reviews", expect.objectContaining({ method: "GET", credentials: "omit" })],
      [prefix + placeB + "/reviews", expect.objectContaining({ method: "GET", credentials: "omit" })],
    ]);
  });

  it("keeps loading/error and verified no published reviews as distinct states", async () => {
    let finishFirst!: (response: Response) => void;
    const first = new Promise<Response>(resolve => { finishFirst = resolve; });
    let fail = true;
    const request = mockReads(() => fail ? first : Response.json([]));
    await show(placeA);
    await observe(() => expect(region()).toHaveTextContent("Chargement des avis…"));
    expect(region()).not.toHaveTextContent("Aucun avis publié.");
    await act(async () => finishFirst(Response.json({ error: "Indisponible" }, { status: 503 })));
    await observe(() => expect(region()).toHaveTextContent("Impossible de charger les avis."));
    expect(region()).not.toHaveTextContent("Aucun avis publié.");
    expect(filter()).toBeNull();
    fail = false;
    await act(async () => button("Réessayer la lecture des avis")!.click());
    await observe(() => expect(region()).toHaveTextContent("Aucun avis publié."));
    expect(filter()).toBeNull();
    expect(request.mock.calls.filter(([url]) => url.endsWith("/reviews"))).toHaveLength(2);
  });
});
