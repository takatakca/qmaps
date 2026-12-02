import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";

vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedGallery", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedReviews", () => ({ default: () => null }));

const api = "/api/v1/browser/";
const place = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const endpoint = api + "places/" + place;
const guest = { id: "d9c48b2f-e28d-4d89-aa06-725a2e3f966c", handle: "qa-guest", roles: ["user"] };
const receipt = () => Response.json({ id: "1756a3d2-f75c-4dad-9d9f-61baab34da84", status: "pending" }, { status: 201 });
let root: Root;
let host: HTMLDivElement;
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

async function mount(respond: () => Response | Promise<Response>, enabled: unknown = true) {
  const post = vi.fn(async (_options: RequestInit) => respond());
  const fetch = vi.fn(async (url: string, options: RequestInit) => {
    if (url === api + "me") return Response.json(guest);
    if (url.split("?")[0] === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
    if (url === endpoint) return Response.json({ id: place, name: "Café de recette", city: "Montréal" });
    if (url === endpoint + "/guest-settings") return Response.json({ waitlist: enabled });
    if (url === endpoint + "/posts") return Response.json([]);
    if (url === endpoint + "/waitlist" && options.method === "POST") return post(options);
    if (url.startsWith(api + "places?")) return Response.json([]);
    throw new Error("Requête de recette inattendue");
  });
  vi.stubGlobal("fetch", fetch);
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={["/compte?fiche=" + place]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OwnedWorkspace />
    </MemoryRouter>
  </QueryClientProvider>));
  return { post, fetch };
}

const button = () => [...host.querySelectorAll("button")].find(b => b.textContent === "Joindre la liste d’attente");

function fill(name: string, people: number) {
  const form = button()!.closest("form")!;
  const nameField = form.querySelector<HTMLInputElement>('[name="name"]')!;
  nameField.value = name;
  const NativeFormData = globalThis.FormData;
  vi.stubGlobal("FormData", class WaitlistFormData extends NativeFormData {
    constructor(element?: HTMLFormElement) {
      super(element);
      if (element === form) {
        this.set("name", name);
        this.set("people", String(people));
      }
    }
  });
  return () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

describe("native waitlist request confirmation", () => {
  it("sends one request even on a repeated submit and stops offering another after confirmation", async () => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const { post } = await mount(() => pending);
    await vi.waitFor(() => expect(button()).toBeEnabled());
    const submit = fill(" Accueil recette ", 4);
    await act(async () => { submit(); submit(); });
    expect(post).toHaveBeenCalledTimes(1);

    await act(async () => finish(receipt()));
    await vi.waitFor(() => expect(host).toHaveTextContent("Demande reçue pour 4 personnes."));
    expect(button()).toBeUndefined();
    expect(post.mock.calls[0][0].body).toBe(JSON.stringify({ name: "Accueil recette", party_size: 4 }));
  });

  it("retains the entered name and does not announce success when the receipt is incomplete", async () => {
    const { post } = await mount(() => Response.json({ status: "pending" }, { status: 201 }));
    await vi.waitFor(() => expect(button()).toBeEnabled());
    const submit = fill("Accueil recette", 2);
    await act(async () => { submit(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("La demande n’a pas été confirmée."));
    expect(host).not.toHaveTextContent("Demande envoyée");
    expect(host.querySelector('input[name="name"]')).toHaveValue("Accueil recette");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("does not expose waitlist input when service availability is not explicitly true", async () => {
    const { fetch, post } = await mount(receipt, "false");
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith(endpoint + "/guest-settings", expect.anything()));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    expect(button()).toBeUndefined();
    expect(post).not.toHaveBeenCalled();
  });
});
