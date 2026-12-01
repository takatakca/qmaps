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
const otherPlace = { id: "a2a3ae0f-80fa-44b3-ad30-4bc96ab23c29", name: "Deuxième commerce de recette", city: "Québec" };
const otherOwner = { ...owner, id: "280cd2cc-aec0-4efa-a18c-083d6b6f5bba" };
const draft = { title: "Annonce de recette", body: "Nous avons un nouvel horaire." };

let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  sessionStorage.clear();
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => { act(callback); });
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  sessionStorage.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
});

async function open(publish: (draft: { title: string; body: string }) => Response | Promise<Response>, account = owner, selected = place,
  readPosts: (id: string) => Response = () => Response.json([])) {
  const send = vi.fn(publish);
  const request = vi.fn(async (url: string, options: RequestInit) => {
    if (url === api + "me") return Response.json(account);
    if (url === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
    if (url === api + "me/places?account=" + account.id) return Response.json([place, otherPlace]);
    if (url.endsWith("/guest-settings")) return Response.json({ waitlist: false });
    if (url.endsWith("/profile?account=" + account.id)) return Response.json({ id: selected.id, name: selected.name, description: null });
    if (url.endsWith("/posts") && options.method === "GET") return readPosts(url.split("/").at(-2)!);
    if (url === api + "places/" + selected.id + "/posts" && options.method === "POST") return send(JSON.parse(String(options.body)));
    throw new Error("Unexpected merchant request: " + url);
  });
  vi.stubGlobal("fetch", request);
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[ownedListingManageUrl(selected.id)]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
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

function restart() {
  act(() => root.unmount());
  cache.clear();
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function button(label: string) {
  return [...host.querySelectorAll("button")].find(element => element.textContent === label);
}

const accepted = () => Response.json({ id: "44ec79c7-11f9-402f-9236-2d50cbf4afaf", title: draft.title }, { status: 201 });

describe("publishing from the native merchant workspace", () => {
  it("attributes a late confirmation to the submitted listing and does not reload the newly selected listing", async () => {
    let finish!: (result: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const read = vi.fn((_id: string) => Response.json([]));
    const editor = await open(() => pending, owner, place, read);
    await vi.waitFor(() => expect(read).toHaveBeenCalledWith(place.id));
    editor.title.value = draft.title;
    editor.body.value = draft.body;
    await act(async () => { editor.submit(); });
    await act(async () => button("Retour aux fiches")!.click());
    await act(async () => [...host.querySelectorAll("button")].find(b => b.textContent?.includes(otherPlace.name))!.click());
    await vi.waitFor(() => expect(read).toHaveBeenCalledWith(otherPlace.id));
    const before = read.mock.calls.filter(([id]) => id === otherPlace.id).length;

    await act(async () => finish(accepted()));
    expect(host.querySelector("h2")).toHaveTextContent(otherPlace.name);
    expect(host).not.toHaveTextContent("Actualité publiée");
    expect(read.mock.calls.filter(([id]) => id === otherPlace.id)).toHaveLength(before);
    expect(editor.send).toHaveBeenCalledExactlyOnceWith(draft);
    expect(cache.getQueryState(["qmaps-owned-posts", place.id])?.isInvalidated).toBe(true);

    await act(async () => button("Retour aux fiches")!.click());
    await act(async () => [...host.querySelectorAll("button")].find(b => b.textContent?.includes(place.name))!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Actualité publiée"));
    expect(host.querySelector("h2")).toHaveTextContent(place.name);
    expect(editor.send).toHaveBeenCalledTimes(1);
  });

  it("keeps a confirmed publication if its list fails to reload and retries only the read", async () => {
    const record = { id: "44ec79c7-11f9-402f-9236-2d50cbf4afaf", ...draft };
    const read = vi.fn((_id: string) => Response.json([record]))
      .mockImplementationOnce(() => Response.json([]))
      .mockImplementationOnce(() => Response.json({ error: "Liste temporairement indisponible" }, { status: 503 }));
    const editor = await open(accepted, owner, place, read);
    await vi.waitFor(() => expect(read).toHaveBeenCalledWith(place.id));
    editor.title.value = draft.title;
    editor.body.value = draft.body;
    await act(async () => { editor.submit(); });

    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de charger les actualités publiées."));
    expect(host).toHaveTextContent("Actualité publiée");
    expect(host).not.toHaveTextContent("Aucune actualité publiée.");
    await act(async () => button("Réessayer de charger les actualités")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(draft.title));
    expect(read.mock.calls).toEqual([[place.id], [place.id], [place.id]]);
    expect(editor.send).toHaveBeenCalledExactlyOnceWith(draft);
  });

  it("restores an explicitly saved draft only to that account and listing, without any publication", async () => {
    const original = await open(accepted);
    original.title.value = draft.title;
    original.body.value = draft.body;
    expect(button("Enregistrer le brouillon")).toBeDefined();
    await act(async () => button("Enregistrer le brouillon")!.click());
    expect(host).toHaveTextContent("Brouillon enregistré dans cet onglet.");
    expect(original.send).not.toHaveBeenCalled();

    restart();
    const otherListing = await open(accepted, owner, otherPlace);
    expect(otherListing.title.value).toBe("");
    expect(otherListing.body.value).toBe("");
    expect(otherListing.send).not.toHaveBeenCalled();
    restart();
    const secondAccount = await open(accepted, otherOwner);
    expect(secondAccount.title.value).toBe("");
    expect(secondAccount.body.value).toBe("");
    expect(secondAccount.send).not.toHaveBeenCalled();
    restart();
    const restored = await open(accepted);
    expect(restored.title.value).toBe(draft.title);
    expect(restored.body.value).toBe(draft.body);
    expect(restored.send).not.toHaveBeenCalled();
  });

  it("keeps the saved draft after a failed publication and removes it only when publication is confirmed", async () => {
    let denied = true;
    const editor = await open(() => denied
      ? Response.json({ error: "Publication temporairement indisponible" }, { status: 503 })
      : accepted());
    editor.title.value = draft.title;
    editor.body.value = draft.body;
    await act(async () => button("Enregistrer le brouillon")?.click());
    await act(async () => { editor.submit(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Publication temporairement indisponible"));
    restart();
    denied = false;
    const restored = await open(accepted);
    expect(restored.title.value).toBe(draft.title);
    expect(restored.body.value).toBe(draft.body);
    await act(async () => { restored.submit(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Actualité publiée"));
    expect(restored.title.value).toBe("");
    expect(restored.body.value).toBe("");
    expect(restored.send).toHaveBeenCalledExactlyOnceWith(draft);
    restart();
    const blank = await open(accepted);
    expect(blank.title.value).toBe("");
    expect(blank.body.value).toBe("");
  });

  it("cannot erase a newer saved draft when an earlier publication completes after navigation", async () => {
    let finish!: (result: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const original = await open(() => pending);
    original.title.value = draft.title;
    original.body.value = draft.body;
    await act(async () => button("Enregistrer le brouillon")!.click());
    await act(async () => { original.submit(); });
    expect(original.send).toHaveBeenCalledExactlyOnceWith(draft);

    restart();
    const newEditor = await open(accepted);
    // Re-saving the same text creates a new local draft after navigation.
    await act(async () => button("Enregistrer le brouillon")!.click());
    await act(async () => finish(accepted()));
    expect(newEditor.send).not.toHaveBeenCalled();
    restart();
    const restored = await open(accepted);
    expect(restored.title.value).toBe(draft.title);
    expect(restored.body.value).toBe(draft.body);
    await act(async () => button("Effacer le brouillon")!.click());
    expect(restored.title.value).toBe("");
    expect(restored.body.value).toBe("");
    expect(restored.send).not.toHaveBeenCalled();
    restart();
    expect((await open(accepted)).title.value).toBe("");
  });

  it("does not clear a saved draft on a response without a confirmed publication id", async () => {
    const editor = await open(() => Response.json({ title: draft.title }, { status: 201 }));
    editor.title.value = draft.title;
    editor.body.value = draft.body;
    await act(async () => button("Enregistrer le brouillon")!.click());
    await act(async () => { editor.submit(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("La publication n’a pas pu être confirmée."));
    expect(host).not.toHaveTextContent("Actualité publiée");
    restart();
    expect((await open(accepted)).body.value).toBe(draft.body);
  });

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
