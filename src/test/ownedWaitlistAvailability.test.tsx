import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Link, MemoryRouter } from "react-router-dom";
import { notifyManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";

const api = "/api/v1/browser/";
const place = "24fcef35-3337-4361-8da1-d7d8fba83479";
const second = "1fccf97e-8bd3-4b86-9896-17100f2a8c3b";
const sample = "a9bf0001-0000-4000-8000-000000000001";
const viewer = { id: "91214d0f-593c-46f0-ac58-a43d965655a5", handle: "recette", roles: ["user"] };
const settings = (business = place) => api + "places/" + business + "/guest-settings";
const button = (label: string) => [...host.querySelectorAll("button")].find(el => el.textContent === label);
let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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

function stubSettings(answer: (url: string, options: RequestInit) => Response | Promise<Response>) {
  const request = vi.fn(async (url: string, options: RequestInit) => {
    if (url === api + "me") return Response.json(viewer);
    if (url.includes("places?")) return Response.json([]);
    if (url.endsWith("/guest-settings")) return answer(url, options);
    if (/\/photos(\?|$)/.test(url)) return Response.json({ photos: [], next: null });
    if (/\/(posts|reviews)(\?|$)/.test(url)) return Response.json([]);
    for (const id of [place, second, sample]) {
      if (url === api + "places/" + id) {
        return Response.json({ id, name: id === sample ? "Bistro de nuit" : id === place ? "La fiche A" : "La fiche B", city: "Montréal" });
      }
    }
    throw new Error(`Unexpected route ${url}`);
  });
  vi.stubGlobal("fetch", request);
  return request;
}

async function open(id = place, url = `/compte?fiche=${id}`) {
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={[url]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Link to={`/compte?fiche=${second}`}>Autre fiche</Link><OwnedWorkspace />
      </MemoryRouter>
    </QueryClientProvider>,
  ));
}

describe("availability of the QMAPS customer waitlist", () => {
  it("shows an outage and retries only the availability read before showing the form", async () => {
    let available = false;
    const request = stubSettings(() => available ? Response.json({ waitlist: true, reservations: false }) :
      Response.json({ error: "Indisponible" }, { status: 503 }));
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier la liste d’attente."));
    expect(button("Joindre la liste d’attente")).toBeUndefined();
    available = true;
    await act(async () => button("Vérifier la liste d’attente")!.click());
    await vi.waitFor(() => expect(button("Joindre la liste d’attente")).toBeInTheDocument());
    expect(host).not.toHaveTextContent("Impossible de vérifier la liste d’attente.");
    expect(request.mock.calls.filter(([url]) => url === settings()).map(([, options]) => options.method)).toEqual(["GET", "GET"]);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it("checks the exact linked waitlist while the browser reports offline", async () => {
    const request = stubSettings(() => Response.json({ waitlist: true, reservations: false }));
    act(() => onlineManager.setOnline(false));
    try {
      await open(place, `/compte?onglet=attente&fiche=${place}`);
      await vi.waitFor(() => expect(button("Joindre la liste d’attente")).toBeEnabled());
      expect(host).toHaveTextContent("La fiche A");
      expect(onlineManager.isOnline()).toBe(false);
      expect(request.mock.calls.filter(([url]) => url.endsWith("/guest-settings")).map(([url, options]) => [url, options.method]))
        .toEqual([[settings(), "GET"]]);
      expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
    } finally {
      act(() => onlineManager.setOnline(true));
    }
  });

  it("lets a client retry the same availability read while the browser still reports offline", async () => {
    let available = false;
    const request = stubSettings(() => available ? Response.json({ waitlist: true }) :
      Response.json({ error: "Indisponible" }, { status: 503 }));
    await open();
    await vi.waitFor(() => expect(button("Vérifier la liste d’attente")).toBeEnabled());
    expect(button("Joindre la liste d’attente")).toBeUndefined();
    act(() => onlineManager.setOnline(false));
    try {
      available = true;
      await act(async () => button("Vérifier la liste d’attente")!.click());
      await vi.waitFor(() => expect(button("Joindre la liste d’attente")).toBeEnabled());
      expect(onlineManager.isOnline()).toBe(false);
      expect(request.mock.calls.filter(([url]) => url.endsWith("/guest-settings")).map(([url, options]) => [url, options.method]))
        .toEqual([[settings(), "GET"], [settings(), "GET"]]);
      expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
    } finally {
      act(() => onlineManager.setOnline(true));
    }
  });

  it("distinguishes an invalid receipt from a confirmed disabled option", async () => {
    let response: unknown = { waitlist: "false" };
    const request = stubSettings(() => Response.json(response));
    await open();
    await vi.waitFor(() => expect(button("Vérifier la liste d’attente")).toBeEnabled());
    response = { waitlist: false };
    await act(async () => button("Vérifier la liste d’attente")!.click());
    await vi.waitFor(() => expect(button("Vérifier la liste d’attente")).toBeUndefined());
    expect(host).not.toHaveTextContent("Liste d’attente");
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it("never reads or offers real waitlist admission for a known example", async () => {
    const request = stubSettings(() => Response.json({ waitlist: true }));
    await open(sample);
    await vi.waitFor(() => expect(host).toHaveTextContent("Fiche d’exemple"));
    expect(button("Joindre la liste d’attente")).toBeUndefined();
    expect(request.mock.calls.some(([url]) => url === settings(sample))).toBe(false);
  });

  it("ignores a late result from a previously selected listing", async () => {
    let complete!: () => void;
    const gate = new Promise<void>(resolve => { complete = resolve; });
    const request = stubSettings(async url => {
      if (url === settings()) await gate;
      return Response.json({ waitlist: url === settings() });
    });
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent("Vérification de la liste d’attente…"));
    const initial = request.mock.calls.find(([url]) => url === settings())?.[1];
    await act(async () => host.querySelector<HTMLAnchorElement>(`a[href="/compte?fiche=${second}"]`)!.click());
    await vi.waitFor(() => expect(request.mock.calls.some(([url]) => url === settings(second))).toBe(true));
    await act(async () => complete());
    expect(initial?.signal?.aborted).toBe(true);
    expect(host).toHaveTextContent("La fiche B");
    expect(button("Joindre la liste d’attente")).toBeUndefined();
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });
});
