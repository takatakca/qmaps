import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedGallery from "@/components/account/OwnedGallery";
import ErrorBoundary from "@/components/ErrorBoundary";

const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const publishedPhoto = "87aa7cd1-24d5-4d0a-88d8-bfd0c4228fa0";
const galleryPath = "/api/v1/browser/places/" + id + "/photos";
const failure = () => Response.json({ error: "Service indisponible" }, { status: 503 });
const photo = (id: string) => ({ id, merchant_photo: false, mine: false, cover: false });
const gallery = (ids: string[], next: number | null = null) => Response.json({ photos: ids.map(photo), next });
let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  vi.unstubAllGlobals();
});

async function mount(readOnly = true) {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <ErrorBoundary>
      <h1>Fiche de recette</h1>
      <OwnedGallery place={id} viewer="qa-gallery" readOnly={readOnly} publicCredentials={readOnly ? "omit" : undefined} />
    </ErrorBoundary>
  </QueryClientProvider>));
}
const button = (label: string) => [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === label);
function selectTestPhoto(form: HTMLFormElement) {
  const NativeFormData = globalThis.FormData;
  vi.stubGlobal("FormData", class PhotoFormData extends NativeFormData {
    constructor(element?: HTMLFormElement) {
      super(element);
      if (element === form) this.set("photo", new File(["photo de recette"], "test.png", { type: "image/png" }));
    }
  });
  return () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}
async function until(assertion: () => void) {
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 4)); });
    assertion();
  });
}
const urls = () => [...host.querySelectorAll("img")].map(img => img.getAttribute("src"));

describe("QMAPS public and account gallery recovery", () => {
  it("retries the initial guest read with the same anonymous scope and no upload form", async () => {
    const request = vi.fn<(path: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(failure()).mockResolvedValueOnce(gallery(["first"]));
    vi.stubGlobal("fetch", request);
    await mount();
    await until(() => expect(button("Réessayer la lecture des photos")).toBeEnabled());
    await act(async () => button("Réessayer la lecture des photos")!.click());
    await until(() => expect(urls()).toEqual(["/api/v1/photos/first"]));
    expect(host.querySelector("form")).toBeNull();
    expect(request.mock.calls.map(([path, options]) => [path, options.method, options.credentials])).toEqual([
      [galleryPath + "?offset=0", "GET", "omit"], [galleryPath + "?offset=0", "GET", "omit"],
    ]);
  });

  it("keeps loaded photos and retries only the failed continuation", async () => {
    const request = vi.fn<(path: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(gallery(["first"], 12)).mockResolvedValueOnce(failure()).mockResolvedValueOnce(gallery(["next"]));
    vi.stubGlobal("fetch", request);
    await mount();
    await until(() => expect(button("Voir plus de photos")).toBeEnabled());
    await act(async () => button("Voir plus de photos")!.click());
    await until(() => expect(button("Réessayer de charger la suite")).toBeEnabled());
    expect(urls()).toEqual(["/api/v1/photos/first"]);
    await act(async () => button("Réessayer de charger la suite")!.click());
    await until(() => expect(urls()).toEqual(["/api/v1/photos/first", "/api/v1/photos/next"]));
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(request.mock.calls.map(([path, options]) => [path, options.credentials])).toEqual([
      [galleryPath + "?offset=0", "omit"], [galleryPath + "?offset=12", "omit"], [galleryPath + "?offset=12", "omit"],
    ]);
  });

  it("keeps the listing visible and retries only the gallery after an unreadable first page", async () => {
    const request = vi.fn<(path: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({ photos: null, next: null }))
      .mockResolvedValueOnce(gallery(["recovered"]));
    vi.stubGlobal("fetch", request);
    await mount();
    await until(() => expect(host).toHaveTextContent("Impossible de charger les photos."));
    expect(host).toHaveTextContent("Fiche de recette");
    expect(host).not.toHaveTextContent("Aucune photo publiée.");
    await act(async () => button("Réessayer la lecture des photos")!.click());
    await until(() => expect(urls()).toEqual(["/api/v1/photos/recovered"]));
    expect(request.mock.calls.map(([path, options]) => [path, options.method, options.credentials])).toEqual([
      [galleryPath + "?offset=0", "GET", "omit"], [galleryPath + "?offset=0", "GET", "omit"],
    ]);
  });

  it("keeps the first page and retries the same continuation if its cursor does not advance", async () => {
    const request = vi.fn<(path: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(gallery(["first"], 12)).mockResolvedValueOnce(gallery(["unverified"], 12))
      .mockResolvedValueOnce(gallery(["recovered"]));
    vi.stubGlobal("fetch", request);
    await mount();
    await until(() => expect(button("Voir plus de photos")).toBeEnabled());
    await act(async () => button("Voir plus de photos")!.click());
    await until(() => expect(button("Réessayer de charger la suite")).toBeEnabled());
    expect(urls()).toEqual(["/api/v1/photos/first"]);
    await act(async () => button("Réessayer de charger la suite")!.click());
    await until(() => expect(urls()).toEqual(["/api/v1/photos/first", "/api/v1/photos/recovered"]));
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      galleryPath + "?offset=0", galleryPath + "?offset=12", galleryPath + "?offset=12",
    ]);
  });

  it("uploads only once on repeated submit and preserves the confirmation if reloading fails", async () => {
    let started = false;
    let readable = false;
    let done!: (response: Response) => void;
    const upload = new Promise<Response>(resolve => { done = resolve; });
    const request = vi.fn(async (_path: string, options: RequestInit) => {
      if (options.method === "POST") {
        started = true;
        return upload;
      }
      return !started ? gallery([]) : readable ? gallery([publishedPhoto]) : failure();
    });
    vi.stubGlobal("fetch", request);
    await mount(false);
    await until(() => expect(host).toHaveTextContent("Aucune photo publiée."));
    const form = host.querySelector("form")!;
    const reset = vi.spyOn(form, "reset");
    const submit = selectTestPhoto(form);
    await act(async () => { submit(); submit(); });
    expect(request.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1);
    await act(async () => done(Response.json({ id: publishedPhoto }, { status: 201 })));
    await until(() => expect(host).toHaveTextContent("Photo publiée"));
    expect(reset).toHaveBeenCalledTimes(1);
    await until(() => expect(button("Réessayer la lecture des photos")).toBeEnabled());
    readable = true;
    await act(async () => button("Réessayer la lecture des photos")!.click());
    await until(() => expect(urls()).toEqual(["/api/v1/photos/" + publishedPhoto]));
    expect(request.mock.calls.filter(([, options]) => options.method === "POST")).toEqual([
      [galleryPath, expect.objectContaining({ body: expect.any(File), credentials: "same-origin" })],
    ]);
  });

  it.each([
    ["HTTP 204", () => new Response(null, { status: 204 })],
    ["identifiant illisible", () => Response.json({ id: "absent" }, { status: 201 })],
    ["JSON illisible", () => new Response("{", { status: 201 })],
    ["HTTP 408", () => new Response(null, { status: 408 })],
    ["HTTP 503", failure],
  ])("keeps an unconfirmed upload (%s) until a read-only check, never confirming by list alone", async (_case, receipt) => {
    let reads = 0;
    const request = vi.fn(async (_path: string, options: RequestInit) => {
      if (options.method === "POST") return receipt();
      reads++;
      return reads === 1 ? gallery([]) : reads === 2 ? failure() : gallery([publishedPhoto]);
    });
    vi.stubGlobal("fetch", request);
    await mount(false);
    await until(() => expect(host).toHaveTextContent("Aucune photo publiée."));
    const form = host.querySelector("form")!;
    const reset = vi.spyOn(form, "reset");
    const submit = selectTestPhoto(form);
    await act(async () => submit());
    expect(host).toHaveTextContent("La publication de la photo n’a pas été confirmée.");
    expect(host).not.toHaveTextContent("Photo publiée");
    expect(reset).not.toHaveBeenCalled();
    expect(button("Publier la photo")).toBeDisabled();
    const attempted = () => request.mock.calls.map(([path, options]) => [path, options.method]);
    await act(async () => submit());
    expect(attempted()).toEqual([[galleryPath + "?offset=0", "GET"], [galleryPath, "POST"]]);
    await act(async () => button("Réessayer la lecture des photos")!.click());
    await until(() => expect(host).toHaveTextContent("Impossible d’actualiser les photos."));
    expect(button("Publier la photo")).toBeDisabled();
    await act(async () => submit());
    await act(async () => button("Réessayer la lecture des photos")!.click());
    await until(() => expect(urls()).toEqual(["/api/v1/photos/" + publishedPhoto]));
    expect(button("Publier la photo")).toBeEnabled();
    expect(host).toHaveTextContent("Vérifiez si votre photo figure déjà dans la galerie avant de la republier.");
    expect(host).not.toHaveTextContent("Photo publiée");
    expect(reset).not.toHaveBeenCalled();
    expect(attempted()).toEqual([
      [galleryPath + "?offset=0", "GET"], [galleryPath, "POST"],
      [galleryPath + "?offset=0", "GET"], [galleryPath + "?offset=0", "GET"],
    ]);
  });
});
