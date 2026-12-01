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
const business = { id: "commerce-de-recette", photos: [original] };

let host: HTMLDivElement;
let root: Root;
let catalogueFailed: boolean;
let receipt: "exact" | "absent" | "wrong-order";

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
    expect(url.pathname).toBe("/rest/v1/businesses");
    if (options.method === "GET") return catalogueFailed
      ? Response.json({ message: "temporairement indisponible" }, { status: 503 })
      : Response.json([business]);
    expect(options.method).toBe("PATCH");
    expect(url.searchParams.get("id")).toBe("eq." + business.id);
    const photos = JSON.parse(String(options.body)).photos as string[];
    if (receipt === "absent") return new Response(null, { status: 204 });
    return Response.json({ ...business, photos: receipt === "wrong-order" ? [...photos].reverse() : photos });
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <MerchantPhotos />
  </MemoryRouter>));
}
const button = (name: string) => [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === name);
const urlField = () => host.querySelector<HTMLInputElement>('input[placeholder*="ajouter par URL"]');
async function submitPhoto() {
  const field = urlField()!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, next);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => button("Ajouter")?.click());
}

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

it.each(["absent", "wrong-order"] as const)("ne confirme pas une photo ni ne perd sa saisie sans reçu exact (%s)", async response => {
  receipt = response;
  await render();
  await submitPhoto();
  expect(fake.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Photo ajoutée!" }));
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("La mise à jour des photos n’a pas été confirmée.");
  expect(urlField()).toHaveValue(next);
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
  const other = { id: "second-commerce", photos: ["https://photos.invalid/autre.jpg"] };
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
