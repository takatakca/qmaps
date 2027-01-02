import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedGallery from "@/components/account/OwnedGallery";
import ErrorBoundary from "@/components/ErrorBoundary";

const id = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const publishedPhoto = "87aa7cd1-24d5-4d0a-88d8-bfd0c4228fa0";
const priorCover = "a7aa7cd1-24d5-4d0a-88d8-bfd0c4228fa0";
const galleryPath = "/api/v1/browser/places/" + id + "/photos";
const firstPage = galleryPath + "?offset=0&account=qa-gallery";
const coverPath = "/api/v1/browser/photos/" + publishedPhoto + "/cover?account=qa-gallery";
const removePath = "/api/v1/browser/photos/" + publishedPhoto + "?account=qa-gallery";
const presencePath = "/api/v1/browser/me/places/" + id + "/photos/" + publishedPhoto + "?account=qa-gallery";
const failure = () => Response.json({ error: "Service indisponible" }, { status: 503 });
const photo = (id: string) => ({ id, merchant_photo: false, mine: false, cover: false });
const gallery = (ids: string[], next: number | null = null) => Response.json({ photos: ids.map(photo), next });
const coverPage = (cover = priorCover, next: number | null = null) => Response.json({
  photos: [cover, cover === priorCover ? publishedPhoto : priorCover].map(id => ({
    id, mine: true, merchant_photo: true, cover: id === cover,
  })), next,
});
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

async function mount(readOnly = true, place = id, viewer = "qa-gallery") {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <ErrorBoundary>
      <h1>Fiche de recette</h1>
      <OwnedGallery place={place} viewer={viewer} readOnly={readOnly} publicCredentials={readOnly ? "omit" : undefined} />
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

  it("keeps the selected file and does not publish under the account from another tab", async () => {
    let signedIn = "qa-gallery";
    const publishedBy: string[] = [];
    const request = vi.fn(async (path: string, options: RequestInit) => {
      const url = new URL(path, "https://qmaps.ca");
      expect(url.pathname).toBe(galleryPath);
      const account = url.searchParams.get("account");
      if (account !== null && account !== signedIn)
        return Response.json({ error: "Session modifiée" }, { status: 409 });
      if (options.method === "POST") {
        publishedBy.push(signedIn);
        return Response.json({ id: publishedPhoto }, { status: 201 });
      }
      return gallery([]);
    });
    vi.stubGlobal("fetch", request);
    await mount(false);
    await until(() => expect(host).toHaveTextContent("Aucune photo publiée."));
    const form = host.querySelector("form")!;
    const reset = vi.spyOn(form, "reset");
    const submit = selectTestPhoto(form);

    signedIn = "qa-other-gallery";
    await act(async () => submit());
    expect(publishedBy).toEqual([]);
    await until(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Session modifiée"));
    expect(host).not.toHaveTextContent("Photo publiée");
    expect(reset).not.toHaveBeenCalled();
    expect(form.querySelector('input[type="file"]')).not.toBeNull();
    expect(button("Publier la photo")).toBeDisabled();
    await act(async () => submit());
    expect(request.mock.calls.map(([path, options]) => [path, options.method])).toEqual([
      [galleryPath + "?offset=0&account=qa-gallery", "GET"], [galleryPath + "?account=qa-gallery", "POST"],
    ]);
  });

  it("stops offering account actions after a scoped gallery read reports a switched session", async () => {
    const request = vi.fn<(path: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({
        photos: [{ id: publishedPhoto, merchant_photo: true, mine: true, cover: false }], next: null,
      }))
      .mockResolvedValueOnce(Response.json({ error: "Session modifiée" }, { status: 409 }));
    vi.stubGlobal("fetch", request);
    await mount(false);
    await until(() => expect(button("Retirer ma photo")).toBeEnabled());
    await act(async () => { await cache.invalidateQueries({ queryKey: ["qmaps-gallery", id, "qa-gallery"], exact: true }); });
    await until(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Session modifiée"));
    expect(button("Retirer ma photo")).toBeUndefined();
    expect(button("Choisir comme couverture")).toBeUndefined();
    expect(button("Réessayer la lecture des photos")).toBeUndefined();
    expect(button("Publier la photo")).toBeDisabled();
    expect(request.mock.calls.map(([path, options]) => [path, options.method])).toEqual([
      [galleryPath + "?offset=0&account=qa-gallery", "GET"], [galleryPath + "?offset=0&account=qa-gallery", "GET"],
    ]);
  });

  it("ne confond pas un conflit de photo avec un changement de compte", async () => {
    const request = vi.fn<(path: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({
        photos: [{ id: publishedPhoto, merchant_photo: true, mine: true, cover: false }], next: null,
      }))
      .mockResolvedValueOnce(Response.json({ error: "Conflit" }, { status: 409 }));
    vi.stubGlobal("fetch", request);
    await mount(false);
    await until(() => expect(button("Choisir comme couverture")).toBeEnabled());
    await act(async () => button("Choisir comme couverture")!.click());
    await until(() => expect(host).toHaveTextContent("Conflit"));
    expect(host).not.toHaveTextContent("Session modifiée");
    expect(button("Choisir comme couverture")).toBeEnabled();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each([
    { label: "Choisir comme couverture", action: "/cover", method: "PUT", mine: true },
    { label: "Confirmer le retrait", action: "", method: "DELETE", mine: true },
    { label: "Signaler", action: "/report", method: "POST", mine: false },
  ])("uses the displayed account for $label and does not retry a refused action", async ({ label, action, method, mine }) => {
    const request = vi.fn<(path: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({
        photos: [{ id: publishedPhoto, merchant_photo: mine, mine, cover: false }], next: null,
      }))
      .mockResolvedValueOnce(Response.json({ error: "Session modifiée" }, { status: 409 }));
    vi.stubGlobal("fetch", request);
    await mount(false);
    if (method === "DELETE") {
      await until(() => expect(button("Retirer ma photo")).toBeEnabled());
      await act(async () => button("Retirer ma photo")!.click());
    }
    await until(() => expect(button(label)).toBeEnabled());
    await act(async () => button(label)!.click());
    await until(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Session modifiée"));
    expect(button(label)).toBeUndefined();
    expect(request.mock.calls.map(([path, options]) => [path, options.method])).toEqual([
      [galleryPath + "?offset=0&account=qa-gallery", "GET"],
      ["/api/v1/browser/photos/" + publishedPhoto + action + "?account=qa-gallery", method],
    ]);
  });

  it("checks the exact photo after an ambiguous deletion without replaying the DELETE", async () => {
    let persisted = true;
    const request = vi.fn(async (path: string, options: RequestInit) => {
      if (path === removePath && options.method === "DELETE") {
        persisted = false;
        return failure();
      }
      if (path === presencePath) return Response.json({ id: publishedPhoto, placeId: id, present: persisted });
      return persisted ? Response.json({ photos: [{ ...photo(publishedPhoto), mine: true }], next: null }) : failure();
    });
    vi.stubGlobal("fetch", request);
    await mount(false);
    await until(() => expect(button("Retirer ma photo")).toBeEnabled());
    await act(async () => button("Retirer ma photo")!.click());
    await act(async () => button("Confirmer le retrait")!.click());
    expect(persisted).toBe(false);
    await until(() => expect(host).toHaveTextContent("Votre photo n’est plus dans cette galerie."));
    expect(button("Confirmer le retrait")).toBeUndefined();
    expect(urls()).toEqual([]);
    expect(request.mock.calls.map(([path, options]) => [path, options.method])).toEqual([
      [firstPage, "GET"], [removePath, "DELETE"], [presencePath, "GET"], [firstPage, "GET"],
    ]);
  });

  it.each([
    () => Response.json({ error: "Introuvable" }, { status: 404 }),
    () => Response.json({ id: publishedPhoto, placeId: id, present: false }, { status: 201 }),
    () => Response.json({ id: priorCover, placeId: id, present: false }),
    () => Response.json({ id: publishedPhoto, placeId: id, present: "false" }),
    () => Response.json({ id: publishedPhoto, placeId: id, present: false, other: true }),
  ])("requires a concordant private check before confirming the photo is absent", async invalid => {
    const request = vi.fn<(path: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(coverPage()).mockResolvedValueOnce(failure()).mockResolvedValueOnce(invalid())
      .mockResolvedValueOnce(Response.json({ id: publishedPhoto, placeId: id, present: false }))
      .mockResolvedValueOnce(gallery([priorCover]));
    vi.stubGlobal("fetch", request);
    await mount(false);
    await until(() => expect(button("Retirer ma photo")).toBeEnabled());
    await act(async () => {
      const photo = [...host.querySelectorAll("figure")].find(item => item.querySelector("img")?.src.endsWith(publishedPhoto))!;
      photo.querySelector<HTMLButtonElement>("button:last-child")!.click();
    });
    await act(async () => button("Confirmer le retrait")!.click());
    await until(() => expect(button("Vérifier le retrait de la photo")).toBeEnabled());
    expect(button("Confirmer le retrait")).toBeDisabled();
    expect(host).toHaveTextContent("Le retrait de la photo reste à vérifier.");
    await act(async () => button("Vérifier le retrait de la photo")!.click());
    await until(() => expect(urls()).toEqual(["/api/v1/photos/" + priorCover]));
    expect(request.mock.calls.map(([path, options]) => [path, options.method])).toEqual([
      [firstPage, "GET"], [removePath, "DELETE"], [presencePath, "GET"], [presencePath, "GET"], [firstPage, "GET"],
    ]);
  });

  it("restarts pagination at zero when a removal shifts the next page", async () => {
    const secondPage = galleryPath + "?offset=24&account=qa-gallery";
    const request = vi.fn<(path: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(Response.json({ photos: [{ ...photo(publishedPhoto), mine: true }], next: 24 }))
      .mockResolvedValueOnce(gallery(["ancienne-suite"]))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(gallery(["première-page-refaite"], 24));
    vi.stubGlobal("fetch", request);
    await mount(false);
    await until(() => expect(button("Voir plus de photos")).toBeEnabled());
    await act(async () => button("Voir plus de photos")!.click());
    await until(() => expect(urls()).toContain("/api/v1/photos/ancienne-suite"));
    await act(async () => button("Retirer ma photo")!.click());
    await act(async () => button("Confirmer le retrait")!.click());
    await until(() => expect(urls()).toEqual(["/api/v1/photos/première-page-refaite"]));
    expect(host).toHaveTextContent("Photo retirée");
    expect(button("Voir plus de photos")).toBeEnabled();
    expect(request.mock.calls.map(([path, options]) => [path, options.method])).toEqual([
      [firstPage, "GET"], [secondPage, "GET"], [removePath, "DELETE"], [firstPage, "GET"],
    ]);
  });

  it("does not label a former merchant's visitor photo as the cover on an older API", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      photos: [{ ...photo(priorCover), cover: true }], next: null,
    })));
    await mount();
    await until(() => expect(host).toHaveTextContent("Visiteur"));
    expect(urls()).toEqual(["/api/v1/photos/" + priorCover]);
    expect(host).not.toHaveTextContent("Couverture");
  });

  it("refreshes a stale gallery after a cover refusal and drops former merchant controls", async () => {
    const request = vi.fn<(path: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(coverPage())
      .mockResolvedValueOnce(Response.json({ error: "Une photo de votre commerce est requise" }, { status: 403 }))
      .mockResolvedValueOnce(Response.json({
        photos: [{ ...photo(publishedPhoto), mine: true }], next: null,
      }));
    vi.stubGlobal("fetch", request);
    await mount(false);
    await until(() => expect(button("Choisir comme couverture")).toBeEnabled());
    await act(async () => button("Choisir comme couverture")!.click());
    await until(() => expect(host).toHaveTextContent("Cette photo ne peut plus servir de couverture."));
    expect(button("Choisir comme couverture")).toBeUndefined();
    expect(button("Retirer ma photo")).toBeEnabled();
    expect(host).toHaveTextContent("Visiteur");
    expect(request.mock.calls.map(([path, options]) => [path, options.method])).toEqual([
      [firstPage, "GET"], [coverPath, "PUT"], [firstPage, "GET"],
    ]);
  });

  it("allows an explicit retry only after the server confirms the cover change was not attempted", async () => {
    const request = vi.fn<(path: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(coverPage())
      .mockResolvedValueOnce(Response.json({ error: "Interruption", code: "gallery_cover_not_attempted" }, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(coverPage(publishedPhoto));
    vi.stubGlobal("fetch", request);
    await mount(false);
    await until(() => expect(button("Choisir comme couverture")).toBeEnabled());
    await act(async () => button("Choisir comme couverture")!.click());
    await until(() => expect(host).toHaveTextContent("La couverture n’a pas été modifiée. Vous pouvez réessayer."));
    expect(button("Choisir comme couverture")).toBeEnabled();
    expect(request).toHaveBeenCalledTimes(2);
    await act(async () => button("Choisir comme couverture")!.click());
    await until(() => expect(host).toHaveTextContent("La photo choisie est actuellement en couverture."));
    expect(request.mock.calls.map(([path, options]) => [path, options.method])).toEqual([
      [firstPage, "GET"], [coverPath, "PUT"], [coverPath, "PUT"], [firstPage, "GET"],
    ]);
  });

  it.each([
    [500, "gallery_cover_not_attempted", {}],
    [503, "other_not_attempted", {}],
    [503, "gallery_cover_not_attempted", { extra: true }],
  ] as const)("rechecks an ambiguous cover response (%s, %s) without resending", async (status, code, extra) => {
    const request = vi.fn<(path: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(coverPage())
      .mockResolvedValueOnce(Response.json({ error: "Interruption", code, ...extra }, { status }))
      .mockResolvedValueOnce(coverPage(publishedPhoto));
    vi.stubGlobal("fetch", request);
    await mount(false);
    await until(() => expect(button("Choisir comme couverture")).toBeEnabled());
    await act(async () => button("Choisir comme couverture")!.click());
    await until(() => expect(host).toHaveTextContent("La photo choisie est actuellement en couverture."));
    expect(request.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "PUT", "GET"]);
  });

  it("confirms only the chosen current cover after a lost PUT, rereading only the account's first page", async () => {
    const request = vi.fn<(path: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(coverPage(priorCover, 24)).mockResolvedValueOnce(gallery(["next"]))
      .mockResolvedValueOnce(failure()).mockResolvedValueOnce(coverPage(publishedPhoto, 24));
    vi.stubGlobal("fetch", request);
    await mount(false);
    await until(() => expect(button("Voir plus de photos")).toBeEnabled());
    await act(async () => button("Voir plus de photos")!.click());
    await until(() => expect(urls()).toContain("/api/v1/photos/next"));
    await act(async () => { button("Choisir comme couverture")!.click(); button("Choisir comme couverture")!.click(); });
    await until(() => expect(host).toHaveTextContent("La photo choisie est actuellement en couverture."));
    expect(host).not.toHaveTextContent("Couverture modifiée");
    expect(urls()).toEqual(["/api/v1/photos/" + publishedPhoto, "/api/v1/photos/" + priorCover]);
    expect(request.mock.calls.map(([path, options]) => [path, options.method])).toEqual([
      [firstPage, "GET"], [galleryPath + "?offset=24&account=qa-gallery", "GET"], [coverPath, "PUT"], [firstPage, "GET"],
    ]);
  });

  it("keeps an inconclusive cover locked until a read-only retry, without attributing a different cover", async () => {
    const request = vi.fn<(path: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(coverPage()).mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(failure()).mockResolvedValueOnce(coverPage());
    vi.stubGlobal("fetch", request);
    await mount(false);
    await until(() => expect(button("Choisir comme couverture")).toBeEnabled());
    await act(async () => button("Choisir comme couverture")!.click());
    await until(() => expect(button("Vérifier la couverture")).toBeEnabled());
    expect(button("Choisir comme couverture")).toBeDisabled();
    expect(host).not.toHaveTextContent(/Couverture modifiée|est actuellement en couverture\./);
    await act(async () => { button("Vérifier la couverture")!.click(); button("Vérifier la couverture")!.click(); });
    await until(() => expect(host).toHaveTextContent("La couverture choisie n’a pas été confirmée."));
    expect(button("Choisir comme couverture")).toBeEnabled();
    expect(request.mock.calls.map(([path, options]) => [path, options.method])).toEqual([
      [firstPage, "GET"], [coverPath, "PUT"], [firstPage, "GET"], [firstPage, "GET"],
    ]);
  });

  it("verifies the original session before reopening an uncertain private cover", async () => {
    const request = vi.fn<(path: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(coverPage()).mockResolvedValueOnce(failure())
      .mockResolvedValueOnce(Response.json({ error: "Session modifiée" }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ id: "another-account" }))
      .mockResolvedValueOnce(Response.json({ id: "qa-gallery" }))
      .mockResolvedValueOnce(coverPage(publishedPhoto));
    vi.stubGlobal("fetch", request);
    await mount(false);
    await until(() => expect(button("Choisir comme couverture")).toBeEnabled());
    await act(async () => button("Choisir comme couverture")!.click());
    await until(() => expect(button("Vérifier ma connexion")).toBeEnabled());
    expect(urls()).toEqual([]);
    await act(async () => button("Vérifier ma connexion")!.click());
    expect(urls()).toEqual([]);
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      firstPage, coverPath, firstPage, "/api/v1/browser/me",
    ]);
    await act(async () => button("Vérifier ma connexion")!.click());
    await until(() => expect(host).toHaveTextContent("La photo choisie est actuellement en couverture."));
    expect(request.mock.calls.map(([path, options]) => [path, options.method])).toEqual([
      [firstPage, "GET"], [coverPath, "PUT"], [firstPage, "GET"],
      ["/api/v1/browser/me", "GET"], ["/api/v1/browser/me", "GET"], [firstPage, "GET"],
    ]);
  });

  it("recovers from a suspended cover PUT and first read without sending another PUT", async () => {
    const pending = new Promise<Response>(() => {});
    const request = vi.fn<(path: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(coverPage())
      .mockReturnValueOnce(pending).mockReturnValueOnce(pending)
      .mockResolvedValueOnce(coverPage(publishedPhoto));
    vi.stubGlobal("fetch", request);
    await mount(false);
    await until(() => expect(button("Choisir comme couverture")).toBeEnabled());

    vi.useFakeTimers();
    try {
      await act(async () => button("Choisir comme couverture")!.click());
      await act(async () => { await vi.advanceTimersByTimeAsync(8_001); });
      expect(request.mock.calls[1][1].signal?.aborted).toBe(true);
      await act(async () => { await vi.advanceTimersByTimeAsync(8_001); });
      expect(request.mock.calls[2][1].signal?.aborted).toBe(true);
      expect(button("Vérifier la couverture")).toBeEnabled();
      expect(button("Choisir comme couverture")).toBeDisabled();
      await act(async () => button("Vérifier la couverture")!.click());
      expect(host).toHaveTextContent("La photo choisie est actuellement en couverture.");
      expect(request.mock.calls.map(([path, options]) => [path, options.method])).toEqual([
        [firstPage, "GET"], [coverPath, "PUT"], [firstPage, "GET"], [firstPage, "GET"],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows retrying a suspended session check before reading the cover", async () => {
    const pending = new Promise<Response>(() => {});
    const me = "/api/v1/browser/me";
    const request = vi.fn<(path: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(coverPage())
      .mockResolvedValueOnce(Response.json({ error: "Connexion requise" }, { status: 401 }))
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce(Response.json({ id: "qa-gallery" }))
      .mockResolvedValueOnce(coverPage(publishedPhoto));
    vi.stubGlobal("fetch", request);
    await mount(false);
    await until(() => expect(button("Choisir comme couverture")).toBeEnabled());
    await act(async () => button("Choisir comme couverture")!.click());
    await until(() => expect(button("Vérifier ma connexion")).toBeEnabled());

    vi.useFakeTimers();
    try {
      await act(async () => button("Vérifier ma connexion")!.click());
      await act(async () => { await vi.advanceTimersByTimeAsync(8_001); });
      expect(request.mock.calls[2][1].signal?.aborted).toBe(true);
      expect(button("Vérifier ma connexion")).toBeEnabled();
      expect(urls()).toEqual([]);
      await act(async () => button("Vérifier ma connexion")!.click());
      expect(host).toHaveTextContent("La photo choisie est actuellement en couverture.");
      expect(request.mock.calls.map(([path, options]) => [path, options.method])).toEqual([
        [firstPage, "GET"], [coverPath, "PUT"], [me, "GET"], [me, "GET"], [firstPage, "GET"],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels an old listing's ongoing cover read and does not apply it to the next account or place", async () => {
    let finish!: (value: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const otherPlace = "7444a6d1-a00d-49b9-84b0-c480074e3f26";
    const nextPage = `/api/v1/browser/places/${otherPlace}/photos?offset=0&account=other-viewer`;
    const request = vi.fn<(path: string, options: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(coverPage()).mockResolvedValueOnce(failure())
      .mockReturnValueOnce(pending).mockResolvedValueOnce(gallery(["updated-place"]));
    vi.stubGlobal("fetch", request);
    await mount(false);
    await until(() => expect(button("Choisir comme couverture")).toBeEnabled());
    await act(async () => button("Choisir comme couverture")!.click());
    await until(() => expect(request).toHaveBeenCalledTimes(3));
    const signal = request.mock.calls[2][1].signal;
    expect(signal?.aborted).toBe(false);
    await mount(false, otherPlace, "other-viewer");
    expect(signal?.aborted).toBe(true);
    await act(async () => finish(coverPage(publishedPhoto)));
    await until(() => expect(urls()).toEqual(["/api/v1/photos/updated-place"]));
    expect(host).not.toHaveTextContent("La photo choisie est actuellement en couverture.");
    expect(request.mock.calls.map(([path, options]) => [path, options.method])).toEqual([
      [firstPage, "GET"], [coverPath, "PUT"], [firstPage, "GET"], [nextPage, "GET"],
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
      [galleryPath + "?account=qa-gallery", expect.objectContaining({ body: expect.any(File), credentials: "same-origin" })],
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
    expect(attempted()).toEqual([[galleryPath + "?offset=0&account=qa-gallery", "GET"], [galleryPath + "?account=qa-gallery", "POST"]]);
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
      [galleryPath + "?offset=0&account=qa-gallery", "GET"], [galleryPath + "?account=qa-gallery", "POST"],
      [galleryPath + "?offset=0&account=qa-gallery", "GET"], [galleryPath + "?offset=0&account=qa-gallery", "GET"],
    ]);
  });
});
