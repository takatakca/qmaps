import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicOwnedListing from "@/components/business/PublicOwnedListing";

vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedGallery", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedReviews", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedWaitlistAvailability", () => ({ default: () => null }));

const a = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const b = "e01de00e-6de9-5663-b09b-18284e356a83";
const example = "a9bf0001-0000-4000-8000-000000000002";
const placePath = (id: string) => `/api/v1/browser/places/${id}`;
const directoryPath = (id: string) => `/api/v1/browser/directory/${id}`;
const place = (id: string, fields = {}) => ({ id, name: id === a ? "Commerce A" : "Commerce B", city: "Montréal", ...fields });
const directory = (id: string, fields = {}) => place(id, { status: "open", ...fields });
const deferred = () => {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
};
let host: HTMLElement;
let root: Root;
let cache: QueryClient;

const section = () => host.querySelector('section[aria-label="Commodités"]');
const labels = () => [...(section()?.querySelectorAll("li") ?? [])].map(item => item.textContent);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient();
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  vi.unstubAllGlobals();
});

function mockReads(respond: (url: string, options: RequestInit) => Response | Promise<Response>) {
  const request = vi.fn(async (url: string, options: RequestInit) => {
    if (url === "/api/v1/browser/me") return Response.json({ error: "Connexion requise" }, { status: 401 });
    if (url === placePath(a) + "/posts" || url === placePath(b) + "/posts") return Response.json([]);
    return respond(url, options);
  });
  vi.stubGlobal("fetch", request);
  return request;
}

async function show(id: string) {
  await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter future={{ v7_startTransition: false, v7_relativeSplatPath: false }}>
    <PublicOwnedListing id={id} />
  </MemoryRouter></QueryClientProvider>));
}

describe("canonical public amenities", () => {
  it("waits for the exact canonical listing and displays only known positive French labels", async () => {
    const initial = deferred();
    const request = mockReads(url => {
      if (url === placePath(a)) return initial.promise;
      if (url !== directoryPath(a)) throw new Error("Unexpected request");
      return Response.json(directory(a, {
        status: "temporarily_closed",
        attributes: {
          boolean: { "Wheelchair Accessible": true, "High chairs": true, "Offers Delivery": false,
            "Outdoor Seating": "true", "Unknown text <b>": true },
          single: { wifi: "Free", alcohol: "Full Bar" },
          qmaps_directory_import: { internal_note: "Note interne de recette" },
        },
      }));
    });
    await show(a);
    expect(request).not.toHaveBeenCalledWith(directoryPath(a), expect.anything());
    await act(async () => initial.resolve(Response.json(place(a))));

    expect(host.querySelector("h1")).toHaveTextContent("Commerce A");
    expect(request).toHaveBeenCalledWith(directoryPath(a), expect.objectContaining({
      method: "GET", credentials: "same-origin", cache: "no-store", signal: expect.any(AbortSignal),
    }));
    expect(request.mock.calls.filter(([url]) => url === directoryPath(a))).toHaveLength(1);
    expect(labels()).toEqual(["Accessible en fauteuil roulant", "Chaises hautes", "Wi-Fi gratuit"]);
    expect(host).not.toHaveTextContent(/Livraison|Terrasse|Unknown text|Note interne|Full Bar|ouvert maintenant/i);
  });

  it("does not invent amenity data after the canonical detail falls back to a guest read", async () => {
    const request = mockReads((url, options) => {
      if (url === placePath(a)) return options.credentials === "same-origin"
        ? Response.json({ error: "Session expirée" }, { status: 401 }) : Response.json(place(a));
      if (url === directoryPath(a)) return Response.json(directory(a, {
        amenities: ["Offers Takeout", "Offers Takeout", "wifi::No", "Valeur arbitraire"],
      }));
      throw new Error("Unexpected request");
    });
    await show(a);

    expect(request.mock.calls.filter(([url]) => url === directoryPath(a)).map(([, options]) => options.credentials)).toEqual(["omit"]);
    expect(labels()).toEqual(["Pour emporter"]);
  });

  it.each([
    ["wrong canonical ID", a, place(b), 200],
    ["canonical listing absent", a, null, 404],
    ["the real seeded example", example, place(example, { name: "QMAPS Démo — Café du quartier" }), 200],
    ["the same example with an uppercase response ID", example, place(example.toUpperCase(), { name: "Café du quartier" }), 200],
    ["an invalid listing UUID", "invalid-listing", place("invalid-listing"), 200],
  ])("does not request extra details for %s", async (_reason, id, canonical, status) => {
    const request = mockReads(url => {
      if (url === placePath(id)) return Response.json(canonical, { status });
      throw new Error("Unexpected request");
    });
    await show(id);
    expect(request.mock.calls.some(([path]) => path.includes("/directory/"))).toBe(false);
    expect(section()).toBeNull();
  });

  it.each([
    ["absent or hidden", () => Response.json({ error: "Introuvable" }, { status: 404 })],
    ["session refused", () => Response.json({ error: "Session invalide" }, { status: 401 })],
    ["HTTP failure", () => Response.json({ error: "Lecture indisponible" }, { status: 503 })],
    ["wrong directory ID", () => Response.json(directory(b, { amenities: ["High chairs"] }))],
    ["hidden status in an inconsistent payload", () => Response.json(directory(a, { status: "hidden", amenities: ["High chairs"] }))],
    ["malformed payload", () => Response.json({ id: a, status: "open", attributes: [], amenities: "High chairs" })],
    ["not JSON", () => new Response("<html>Fallback</html>", { headers: { "Content-Type": "text/html" } })],
    ["JSON-looking body with the wrong type", () => new Response(JSON.stringify(directory(a, { amenities: ["High chairs"] })), { headers: { "Content-Type": "text/html" } })],
    ["nothing true", () => Response.json(directory(a, { attributes: { boolean: { "High chairs": false }, single: { wifi: "No" } }, amenities: ["High chairs", "wifi::Free"] }))],
  ])("preserves the rest of the listing when the optional read is %s", async (_reason, response) => {
    const request = mockReads(url => {
      if (url === placePath(a)) return Response.json(place(a));
      if (url === directoryPath(a)) return response();
      throw new Error("Unexpected request");
    });
    await show(a);
    expect(host.querySelector("h1")).toHaveTextContent("Commerce A");
    expect(section()).toBeNull();
    expect(request.mock.calls.filter(([path]) => path === directoryPath(a)).map(([, options]) => options.credentials)).toEqual(["same-origin"]);
  });

  it("aborts the first detail on navigation and discards a late answer even if fetch ignores the signal", async () => {
    const first = deferred();
    const request = mockReads(url => {
      if (url === placePath(a)) return Response.json(place(a));
      if (url === placePath(b)) return Response.json(place(b));
      if (url === directoryPath(a)) return first.promise;
      if (url === directoryPath(b)) return Response.json(directory(b, { amenities: ["High chairs"] }));
      throw new Error("Unexpected request");
    });
    await show(a);
    const signal = request.mock.calls.find(([url]) => url === directoryPath(a))?.[1].signal;
    expect(signal?.aborted).toBe(false);
    await show(b);

    expect(signal?.aborted).toBe(true);
    expect(labels()).toEqual(["Chaises hautes"]);
    await act(async () => first.resolve(Response.json(directory(a, { amenities: ["Offers Delivery"] }))));
    expect(host.querySelector("h1")).toHaveTextContent("Commerce B");
    expect(labels()).toEqual(["Chaises hautes"]);
  });
});
