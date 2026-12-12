import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MerchantPhotos from "@/pages/MerchantPhotos";

const fake = vi.hoisted(() => ({ fetch: vi.fn(), toast: vi.fn(), owner: { id: "pro-de-recette" } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.owner, loading: false }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const original = "https://photos.invalid/couverture.jpg";
const next = "https://photos.invalid/nouvelle.jpg";
const firstRevision = "2026-12-12T08:00:00.123456+00:00";
const secondRevision = "2026-12-12T08:01:00.987654+00:00";
const thirdRevision = "2026-12-12T08:02:00.654321+00:00";
const business = { id: "commerce-de-recette", photos: [original], updated_at: firstRevision };

let host: HTMLDivElement;
let root: Root;
let catalogueFailed: boolean;
let receipt: "exact" | "absent" | "null" | "wrong-order" | "old-revision";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.owner = { id: "pro-de-recette" };
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  catalogueFailed = false;
  receipt = "exact";
  fake.toast.mockClear();
  fake.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    if (url.pathname.startsWith(`/storage/v1/object/photos/business-photos/${business.id}/`)) {
      expect(options.method).toBe("POST");
      return Response.json({ Key: url.pathname.split("/object/")[1] });
    }
    expect(url.pathname).toBe("/rest/v1/businesses");
    if (options.method === "GET") return catalogueFailed
      ? Response.json({ message: "temporairement indisponible" }, { status: 503 })
      : Response.json([business]);
    expect(options.method).toBe("PATCH");
    expect(url.searchParams.get("id")).toBe("eq." + business.id);
    expect(url.searchParams.get("updated_at")).toBe("eq." + firstRevision);
    const photos = JSON.parse(String(options.body)).photos as string[];
    if (receipt === "absent") return new Response(null, { status: 204 });
    if (receipt === "null") return Response.json(null);
    return Response.json([{ ...business, updated_at: receipt === "old-revision" ? firstRevision : secondRevision,
      photos: receipt === "wrong-order" ? [...photos].reverse() : photos }]);
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(target = root) {
  await act(async () => target.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <MerchantPhotos />
  </MemoryRouter>));
}
const button = (name: string, scope = host) => [...scope.querySelectorAll("button")].find(item => item.textContent?.trim() === name);
const urlField = (scope = host) => scope.querySelector<HTMLInputElement>('input[placeholder*="ajouter par URL"]');
async function submitPhoto(url = next, scope = host) {
  const field = urlField(scope)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, url);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => button("Ajouter", scope)?.click());
}

it("ne perd pas la photo ajoutée depuis la même galerie dans un autre onglet", async () => {
  const otherPhoto = "https://photos.invalid/second-onglet.jpg";
  let stored = { ...business };
  fake.fetch.mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    expect(url.searchParams.get("owner_user_id")).toBe("eq." + fake.owner.id);
    if (options.method === "GET") {
      if (url.searchParams.has("id")) expect(url.searchParams.get("id")).toBe("eq." + business.id);
      return Response.json([stored]);
    }
    expect(options.method).toBe("PATCH");
    const expected = url.searchParams.get("updated_at");
    if (expected !== "eq." + stored.updated_at) {
      return Response.json([]);
    }
    stored = { ...stored, ...JSON.parse(String(options.body)),
      updated_at: stored.updated_at === firstRevision ? secondRevision : thirdRevision };
    return Response.json([stored]);
  });

  const otherHost = document.body.appendChild(document.createElement("div"));
  const otherRoot = createRoot(otherHost);
  try {
    await render();
    await render(otherRoot);
    await submitPhoto();
    await submitPhoto(otherPhoto, otherHost);
    expect(stored.photos).toEqual([original, next]);
    expect(fake.toast).toHaveBeenCalledExactlyOnceWith({ title: "Photo ajoutée!" });
    expect(otherHost.querySelector('[role="alert"]')).toHaveTextContent("La galerie a changé. Relisez-la avant de modifier les photos.");
    expect(urlField(otherHost)).toHaveValue(otherPhoto);
    expect(button("Ajouter", otherHost)).toBeDisabled();
    await act(async () => button("Relire la galerie", otherHost)?.click());
    const reads = fake.fetch.mock.calls.map(([address, options]) => ({ url: new URL(address), method: options.method }));
    expect(reads.map(call => call.method)).toEqual(["GET", "GET", "PATCH", "PATCH", "GET"]);
    expect(reads[4].url.searchParams.get("id")).toBe("eq." + business.id);
    expect(urlField(otherHost)).toHaveValue(otherPhoto);
    expect([...otherHost.querySelectorAll("img")].map(image => image.src)).toEqual([original, next]);

    expect(button("Ajouter", otherHost)).toBeEnabled();
    await act(async () => button("Ajouter", otherHost)?.click());
    expect(new URL(fake.fetch.mock.calls[5][0]).searchParams.get("updated_at")).toBe("eq." + secondRevision);
    expect(stored.photos).toEqual([original, next, otherPhoto]);
  } finally {
    act(() => otherRoot.unmount());
    otherHost.remove();
  }
});

it("distingue le catalogue indisponible d’une galerie vide et relance seulement la lecture", async () => {
  catalogueFailed = true;
  await render();
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger les photos du commerce.");
  expect(host).not.toHaveTextContent("Aucune photo");
  expect(button("Téléverser une photo")).toBeUndefined();
  catalogueFailed = false;
  await act(async () => button("Réessayer")?.click());
  expect(host.querySelector("img")).toHaveAttribute("src", original);
  expect(fake.fetch.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "GET"]);
});

it.each(["absent", "null", "wrong-order", "old-revision"] as const)("ne confirme pas une photo ni ne perd sa saisie sans reçu exact (%s)", async response => {
  receipt = response;
  await render();
  await submitPhoto();
  expect(fake.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Photo ajoutée!" }));
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("La mise à jour des photos n’a pas été confirmée.");
  expect(urlField()).toHaveValue(next);
  expect(button("Ajouter")).toBeDisabled();
  expect(button("Relire la galerie")).toBeEnabled();
  expect([...host.querySelectorAll("img")].map(image => image.src)).toEqual([original]);
});

it("affiche la photo enregistrée seulement après le reçu exact et respecte l’ordre", async () => {
  await render();
  await submitPhoto();
  expect(fake.toast).toHaveBeenCalledWith({ title: "Photo ajoutée!" });
  expect(new URL(String(fake.fetch.mock.calls[1][0])).searchParams.get("owner_user_id")).toBe("eq." + fake.owner.id);
  expect(urlField()).toHaveValue("");
  expect([...host.querySelectorAll("img")].map(image => image.src)).toEqual([original, next]);
});

it("garde l’URL du fichier téléversé si la galerie doit être relue avant la publication", async () => {
  receipt = "absent";
  await render();
  const file = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(file, "files", { value: [new File(["photo"], "recette.jpg", { type: "image/jpeg" })] });
  await act(async () => file.dispatchEvent(new Event("change", { bubbles: true })));

  const upload = fake.fetch.mock.calls.find(([, options]) => options.method === "POST");
  expect(upload).toBeDefined();
  const publicPath = new URL(upload![0]).pathname.replace("/object/", "/object/public/");
  expect(urlField()).toHaveValue("https://test.invalid" + publicPath);
  expect(button("Relire la galerie")).toBeEnabled();
  await act(async () => button("Relire la galerie")?.click());
  expect(urlField()).toHaveValue("https://test.invalid" + publicPath);
  expect(fake.fetch.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "POST", "PATCH", "GET"]);
});

it("change la première photo de la galerie sans modifier la bannière du commerce", async () => {
  fake.fetch.mockResolvedValueOnce(Response.json([{ ...business, photos: [original, next] }]));
  await render();
  expect(host).toHaveTextContent("Pour modifier la bannière, retournez dans la Vitrine.");
  expect(host).not.toHaveTextContent("sert de couverture");
  expect(host.querySelector("li")).toHaveTextContent("Première photo");
  await act(async () => button("Mettre en première position")?.click());

  expect(fake.toast).toHaveBeenCalledWith({ title: "Ordre des photos mis à jour" });
  expect([...host.querySelectorAll("li img")].map(image => (image as HTMLImageElement).src)).toEqual([next, original]);
  const writes = fake.fetch.mock.calls.filter(([, options]) => options.method === "PATCH");
  expect(writes).toHaveLength(1);
  expect(JSON.parse(String(writes[0][1].body))).toEqual({ photos: [next, original] });
});

it("écarte la réponse tardive de l’ancienne galerie après un changement de compte", async () => {
  const other = { id: "second-commerce", photos: ["https://photos.invalid/autre.jpg"], updated_at: firstRevision };
  let finish!: () => void;
  const slow = new Promise<void>(resolve => { finish = resolve; });
  const scopes: string[] = [];
  fake.fetch.mockImplementation(async (input: string, options: RequestInit) => {
    expect(options.method).toBe("GET");
    const ownerId = new URL(input).searchParams.get("owner_user_id");
    expect(["eq.pro-de-recette", "eq.autre-pro"]).toContain(ownerId);
    scopes.push(ownerId!);
    if (ownerId === "eq.pro-de-recette") {
      await slow;
      return Response.json([business]);
    }
    return Response.json([other]);
  });
  await render();
  fake.owner = { id: "autre-pro" };
  await render();
  expect(host.querySelector("img")).toHaveAttribute("src", other.photos[0]);
  await act(async () => finish());
  expect(host.querySelector("img")).toHaveAttribute("src", other.photos[0]);
  expect(scopes).toEqual(["eq.pro-de-recette", "eq.autre-pro"]);
});
