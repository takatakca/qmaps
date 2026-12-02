import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Link, MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicOwnedListing from "@/components/business/PublicOwnedListing";
import OwnedWorkspace from "@/pages/OwnedWorkspace";

vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/business/PublicPlacePosts", () => ({ default: () => null }));

const api = "/api/v1/browser/";
const first = "24fcef35-3337-4361-8da1-d7d8fba83479";
const second = "1fccf97e-8bd3-4b86-9896-17100f2a8c3b";
const sample = "a9bf0001-0000-4000-8000-000000000001";
const viewer = { id: "91214d0f-593c-46f0-ac58-a43d965655a5", handle: "recette", roles: ["user"] };
const token = "A".repeat(43);
const place = (id: string) => api + "places/" + id;
const availability = (id: string) => place(id) + "/guest-settings";
const detail = (id: string) => `/business/${id}?annuaire=qmaps`;
const account = (id: string) => `/compte?onglet=attente&fiche=${id}`;
const publicLink = () => host.querySelector<HTMLAnchorElement>('a[href^="/compte?onglet=attente&fiche="]');
const button = (name: string) => [...host.querySelectorAll("button")].find(el => el.textContent === name);

let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;
let authenticated: boolean;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  authenticated = false;
  notifyManager.setNotifyFunction(callback => act(callback));
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => callback());
  vi.unstubAllGlobals();
});

function intercept(settings: (url: string, init: RequestInit) => Response | Promise<Response>, rejected = false) {
  const mock = vi.fn(async (url: string, init: RequestInit) => {
    if (url === api + "me") return authenticated ? Response.json(viewer) : Response.json({ error: "Connexion requise" }, { status: 401 });
    if (url === api + "accounts/login") {
      authenticated = true;
      return Response.json({ token, handle: viewer.handle });
    }
    if (url.split("?")[0] === api + "me/publication-terms") return Response.json({ version: "synthetic", accepted: true });
    if (url.includes("places?")) return Response.json([]);
    if (url.endsWith("/guest-settings")) return settings(url, init);
    if (/\/photos\?/.test(url)) return Response.json({ photos: [], next: null });
    if (/\/(reviews|posts)$/.test(url)) return Response.json([]);
    for (const id of [first, second, sample]) {
      if (url === place(id)) {
        if (rejected && init.credentials === "same-origin") return Response.json({ error: "Session expirée" }, { status: 401 });
        return Response.json({ id, name: id === sample ? "Bistro de nuit" : id === first ? "Commerce A" : "Commerce B", city: "Montréal" });
      }
    }
    throw new Error(`Unexpected test path ${url}`);
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

function Listing() {
  const { id } = useParams();
  return <PublicOwnedListing key={id} id={id!} />;
}

async function open(url = detail(first)) {
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={[url]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Link to={detail(second)}>Autre fiche</Link>
        <Routes>
          <Route path="/business/:id" element={<Listing />} />
          <Route path="/compte" element={<OwnedWorkspace />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  ));
}

describe("public entry into the QMAPS customer waitlist", () => {
  it("preserves the exact place through login, then requires a fresh availability read before showing the form", async () => {
    const request = intercept(() => Response.json({ waitlist: true, reservations: false }));
    await open();
    await vi.waitFor(() => expect(publicLink()).toHaveAttribute("href", account(first)));
    expect(publicLink()).toHaveTextContent("Joindre la liste d’attente");
    await act(async () => publicLink()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Connectez-vous à votre compte QMAPS pour rejoindre la liste d’attente de cette fiche."));
    expect(button("Joindre la liste d’attente")).toBeUndefined();
    const login = host.querySelector("form")!;
    for (const [id, value] of [["q-handle", viewer.handle], ["q-pass", "mot-de-passe-synthétique"]]) {
      const field = login.querySelector<HTMLInputElement>(`#${id}`)!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
      await act(async () => field.dispatchEvent(new Event("input", { bubbles: true })));
    }
    await act(async () => login.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(button("Joindre la liste d’attente")).toBeInTheDocument());
    expect(host).toHaveTextContent("Commerce A");
    expect(request.mock.calls.filter(([url]) => url === availability(first)).map(([, init]) => init.method)).toEqual(["GET", "GET"]);
    expect(request.mock.calls.filter(([, init]) => init.method !== "GET").map(([url]) => url)).toEqual([api + "accounts/login"]);
  });

  it("uses guest credentials after a stale session and drops a late availability response on a new listing", async () => {
    let resolve!: () => void;
    const gate = new Promise<void>(done => { resolve = done; });
    const request = intercept(async url => {
      if (url === availability(first)) await gate;
      return Response.json({ waitlist: url === availability(first) });
    }, true);
    await open();
    await vi.waitFor(() => expect(request.mock.calls.some(([url]) => url === availability(first))).toBe(true));
    const init = request.mock.calls.find(([url]) => url === availability(first))?.[1];
    expect(init?.credentials).toBe("omit");
    await act(async () => host.querySelector<HTMLAnchorElement>(`a[href="${detail(second)}"]`)!.click());
    await vi.waitFor(() => expect(request.mock.calls.some(([url]) => url === availability(second))).toBe(true));
    await act(async () => resolve());
    expect(init?.signal?.aborted).toBe(true);
    expect(host).toHaveTextContent("Commerce B");
    expect(publicLink()).toBeNull();
  });

  it("does not show an entry for an example or an unconfirmed availability, and retries only the read", async () => {
    let unavailable = true;
    const request = intercept(() => unavailable ? Response.json({ waitlist: "true" }) : Response.json({ waitlist: true }));
    await open(detail(sample));
    await vi.waitFor(() => expect(host).toHaveTextContent("Fiche d’exemple"));
    expect(request.mock.calls.some(([url]) => url === availability(sample))).toBe(false);
    expect(publicLink()).toBeNull();
    await act(async () => host.querySelector<HTMLAnchorElement>(`a[href="${detail(second)}"]`)!.click());
    await vi.waitFor(() => expect(button("Vérifier la liste d’attente")).toBeEnabled());
    expect(publicLink()).toBeNull();
    unavailable = false;
    await act(async () => button("Vérifier la liste d’attente")!.click());
    await vi.waitFor(() => expect(publicLink()).toHaveAttribute("href", account(second)));
    expect(request.mock.calls.filter(([url]) => url === availability(second)).map(([, init]) => init.method)).toEqual(["GET", "GET"]);
  });

  it("explains a confirmed closure when availability changes after opening the dedicated link", async () => {
    let readings = 0;
    const request = intercept(() => Response.json({ waitlist: ++readings === 1 }));
    await open();
    await vi.waitFor(() => expect(publicLink()).toHaveAttribute("href", account(first)));
    authenticated = true;
    await act(async () => publicLink()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Ce commerce ne propose pas de liste d’attente en ce moment."));
    expect(button("Joindre la liste d’attente")).toBeUndefined();
    expect(request.mock.calls.every(([, init]) => init.method === "GET")).toBe(true);
  });
});
