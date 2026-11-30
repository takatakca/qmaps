import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";
import { ownedListingManageUrl } from "@/lib/ownedRoutes";

vi.mock("@/components/account/OwnedGallery", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedReviews", () => ({ default: () => null }));
const api = "/api/v1/browser/";
const owner = { id: "1c94d892-3bc2-5237-99a2-71502232c0cc", handle: "qa-owner", roles: ["user"] };
const place = { id: "1944a6d1-a00d-49b9-84b0-c480074e3f26", name: "Commerce de recette", city: "Montréal" };
const posts = api + "places/" + place.id + "/posts";
const draft = { title: "Annonce de recette", body: "Nous avons un nouvel horaire." };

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

async function open(publish: (draft: { title: string; body: string }) => Response | Promise<Response>) {
  const send = vi.fn(publish);
  const request = vi.fn(async (url: string, options: RequestInit) => {
    if (url === api + "me") return Response.json(owner);
    if (url === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
    if (url === api + "me/places?account=" + owner.id) return Response.json([place]);
    if (url.endsWith("/guest-settings")) return Response.json({ waitlist: false });
    if (url.endsWith("/profile?account=" + owner.id)) return Response.json({ id: place.id, name: place.name, description: null });
    if (url === posts && options.method === "GET") return Response.json([]);
    if (url === posts && options.method === "POST") return send(JSON.parse(String(options.body)));
    throw new Error("Unexpected merchant request: " + url);
  });
  vi.stubGlobal("fetch", request);
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[ownedListingManageUrl(place.id)]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OwnedWorkspace />
    </MemoryRouter>
  </QueryClientProvider>));
  await vi.waitFor(() => expect(host).toHaveTextContent("Nouvelle actualité"));
  const title = host.querySelector<HTMLInputElement>("#post-title")!;
  const body = host.querySelector<HTMLTextAreaElement>("#post-body")!;
  const form = title.form!;
  const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  return { send, title, body, form, submit };
}

const accepted = () => Response.json({ id: "44ec79c7-11f9-402f-9236-2d50cbf4afaf", title: draft.title }, { status: 201 });

describe("publishing from the native merchant workspace", () => {
  it("clears a confirmed publication and cannot send the old text a second time", async () => {
    const { send, title, body, submit } = await open(accepted);
    title.value = draft.title;
    body.value = draft.body;
    await act(async () => { submit(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Actualité publiée"));

    expect(title.value).toBe("");
    expect(body.value).toBe("");
    await act(async () => { submit(); });
    expect(send).toHaveBeenCalledExactlyOnceWith(draft);
  });

  it("keeps the draft after a refused request and clears it only on a successful retry", async () => {
    let reject = true;
    const { send, title, body, submit } = await open(() => reject
      ? Response.json({ error: "Service temporairement indisponible" }, { status: 503 })
      : accepted());
    title.value = draft.title;
    body.value = draft.body;
    await act(async () => { submit(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Service temporairement indisponible"));
    expect(title.value).toBe(draft.title);
    expect(body.value).toBe(draft.body);
    expect(host).not.toHaveTextContent("Actualité publiée");
    reject = false;
    await act(async () => { submit(); });
    await vi.waitFor(() => expect(title.value).toBe(""));
    expect(body.value).toBe("");
    expect(send.mock.calls).toEqual([[draft], [draft]]);
  });

  it("keeps a pending submission single and leaves its inputs untouched until confirmation", async () => {
    let finish!: (result: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const { send, title, body, form, submit } = await open(() => pending);
    title.value = draft.title;
    body.value = draft.body;
    await act(async () => { submit(); submit(); });
    expect(send).toHaveBeenCalledExactlyOnceWith(draft);
    expect(title).toBeDisabled();
    expect(body).toBeDisabled();
    expect(form).toHaveAttribute("aria-busy", "true");
    expect(title.value).toBe(draft.title);
    await act(async () => finish(accepted()));
    await vi.waitFor(() => expect(title).toBeEnabled());
    expect(title.value).toBe("");
    expect(body.value).toBe("");
  });
});
