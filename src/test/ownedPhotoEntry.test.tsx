import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicOwnedListing from "@/components/business/PublicOwnedListing";
import OwnedWorkspace from "@/pages/OwnedWorkspace";
import { ownedListingPhotoUrl, ownedListingUrl, wantsOwnedPhoto } from "@/lib/ownedRoutes";

vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedLogin", () => ({
  default: ({ onReady }: { onReady: () => void }) => <button onClick={onReady}>Session de recette prête</button>,
}));

const api = "/api/v1/browser/";
const listing = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const example = "a9bf0001-0000-4000-8000-000000000001";
const viewer = { id: "1c94d892-3bc2-5237-99a2-71502232c0cc", handle: "qa-photo", roles: ["user"] };
const photoId = "c1da0001-0000-4000-8000-000000000001";
let activeSession: boolean;
let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  activeSession = false;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  host.remove();
  vi.unstubAllGlobals();
});

function mockRequest(id: string, placeStatus = 200, detailResponses?: readonly unknown[]) {
  let hasPhoto = false;
  let detailReads = 0;
  const placePath = api + "places/" + id;
  const request = vi.fn(async (raw: string, options: RequestInit) => {
    const url = new URL(raw, "https://example.invalid");
    if (url.pathname === api + "me") return activeSession
      ? Response.json(viewer)
      : Response.json({ error: "Connexion requise" }, { status: 401 });
    if (url.pathname === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
    if (url.pathname === placePath) return placeStatus === 200
      ? Response.json(detailResponses
        ? detailResponses[Math.min(detailReads++, detailResponses.length - 1)]
        : { id, name: id === example ? "Bistro de nuit" : "Commerce photo", city: "Montréal" })
      : Response.json({ error: "Fiche introuvable" }, { status: placeStatus });
    if (url.pathname === placePath + "/photos") {
      if (options.method === "POST") {
        expect(activeSession).toBe(true);
        expect(options.credentials).toBe("same-origin");
        expect(options.body).toBeInstanceOf(File);
        hasPhoto = true;
        return Response.json({ id: photoId }, { status: 201 });
      }
      return Response.json({ photos: hasPhoto ? [{ id: photoId, mine: true, merchant_photo: false }] : [], next: null });
    }
    if ([placePath + "/reviews", placePath + "/posts"].includes(url.pathname)) return Response.json([]);
    throw new Error("Requête de recette inattendue");
  });
  vi.stubGlobal("fetch", request);
  return request;
}

function render(path: string, id = listing) {
  return act(async () => root.render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/business/:id" element={<PublicOwnedListing id={id} />} />
          <Route path="/compte" element={<OwnedWorkspace />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  ));
}

async function show(text: string) {
  for (let i = 0; i < 45 && !host.textContent?.includes(text); i += 1)
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 4)); });
  expect(host).toHaveTextContent(text);
}
const action = (label: string) => [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === label);

describe("photo de la bonne fiche QMAPS", () => {
  it("keeps the exact listing through guest navigation, sign-in and publication", async () => {
    const request = mockRequest(listing);
    await render(ownedListingUrl(listing));
    await show("Commerce photo");
    const destination = ownedListingPhotoUrl(listing);
    const link = host.querySelector<HTMLAnchorElement>(`a[href="${destination}"]`);
    expect(link).toHaveTextContent("Ajouter une photo");
    expect(host.querySelector('input[type="file"]')).toBeNull();
    await act(async () => link!.click());
    await show("Connectez-vous ou créez un compte QMAPS pour ajouter une photo à cette fiche.");
    expect(host.querySelector('input[type="file"]')).toBeNull();
    activeSession = true;
    await act(async () => action("Session de recette prête")!.click());
    await show("Ajouter une photo à cette fiche");
    expect(host).toHaveTextContent("Commerce photo");
    const form = host.querySelector('input[type="file"]')!.closest("form")!;
    const file = new File(["png de recette"], "photo.png", { type: "image/png" });
    const NativeFormData = globalThis.FormData;
    vi.stubGlobal("FormData", class FormDataFixture extends NativeFormData {
      constructor(element?: HTMLFormElement) {
        super(element);
        if (element === form) this.set("photo", file);
      }
    });
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await show("Photo publiée");
    expect(host.querySelector(`img[src="/api/v1/photos/${photoId}"]`)).not.toBeNull();
    expect(request.mock.calls.filter(([, options]) => options.method === "POST").map(([url]) => url))
      .toEqual([api + "places/" + listing + "/photos?account=" + viewer.id]);
    expect(host.querySelector(`a[href="${ownedListingUrl(listing)}"]`)).toHaveTextContent("Retour à la fiche");
  });

  it("never offers the native contribution link on an example listing", async () => {
    mockRequest(example);
    await render(ownedListingUrl(example), example);
    await show("Fiche d’exemple");
    expect(host.querySelector(`a[href="${ownedListingPhotoUrl(example)}"]`)).toBeNull();
  });

  it("refuses a direct photo entry for an example instead of offering an upload", async () => {
    activeSession = true;
    const request = mockRequest(example);
    await render(ownedListingPhotoUrl(example), example);
    await show("Aucune photo ne peut être déposée depuis une fiche d’exemple.");
    expect(host.querySelector('input[type="file"]')).toBeNull();
    expect(request.mock.calls.every(([url]) => !new URL(url, "https://qmaps.ca").pathname.endsWith("/photos"))).toBe(true);
  });

  it("does not expose the composer when the place cannot be loaded", async () => {
    activeSession = true;
    const request = mockRequest(listing, 404);
    await render(ownedListingPhotoUrl(listing));
    await show("Fiche introuvable");
    expect(host.querySelector('input[type="file"]')).toBeNull();
    expect(request.mock.calls.every(([url]) => !new URL(url, "https://qmaps.ca").pathname.endsWith("/photos"))).toBe(true);
    expect(wantsOwnedPhoto(new URLSearchParams("onglet=photo&fiche=a&fiche=b"))).toBe(false);
    expect(wantsOwnedPhoto(new URLSearchParams("onglet=photo&fiche=a&mode=gestion"))).toBe(false);
  });

  it.each([
    ["another listing", { id: "e01de00e-6de9-5663-b09b-18284e356a83", name: "Autre commerce" }],
    ["a malformed ID", { id: "not-a-listing-id", name: "Autre commerce" }],
    ["a blank name", { id: listing, name: "  " }],
  ] as const)("withholds the photo form for %s until an exact GET succeeds", async (_label, wrongDetail) => {
    activeSession = true;
    const request = mockRequest(listing, 200, [wrongDetail, { id: listing, name: "Commerce photo", city: "Montréal" }]);
    const placePath = api + "places/" + listing;
    const detailAndGalleryReads = () => request.mock.calls.filter(([url]) => url === placePath || url.startsWith(placePath + "/photos"))
      .map(([url, options]) => [url, options.method]);
    await render(ownedListingPhotoUrl(listing));

    await show("Ajouter une photo à cette fiche");
    expect(host.querySelector('input[type="file"]')).toBeNull();
    expect(action("Réessayer")).toBeEnabled();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de vérifier la fiche pour l’ajout d’une photo.");
    expect(host).not.toHaveTextContent("Autre commerce");
    expect(detailAndGalleryReads()).toEqual([[placePath, "GET"]]);

    await act(async () => action("Réessayer")!.click());
    await show("Aucune photo publiée.");
    expect(host).toHaveTextContent("Commerce photo");
    expect(host.querySelector('input[type="file"]')).not.toBeNull();
    expect(detailAndGalleryReads()).toEqual([
      [placePath, "GET"], [placePath, "GET"], [placePath + "/photos?offset=0&account=" + viewer.id, "GET"],
    ]);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });
});
