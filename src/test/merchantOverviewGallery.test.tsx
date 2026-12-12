import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MerchantOverview from "@/components/merchant/MerchantOverview";
import MerchantPhotos from "@/pages/MerchantPhotos";
import type { Tables } from "@/integrations/supabase/types";

const fake = vi.hoisted(() => ({ fetch: vi.fn(), toast: vi.fn() }));
const owner = "pro-de-recette";
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: owner }, loading: false }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const original = "https://photos.invalid/vue-initiale.jpg";
const concurrent = "https://photos.invalid/autre-onglet.jpg";
const unrelated = "https://photos.invalid/autre-commerce.jpg";
const displayed = {
  id: "fiche-ouverte", owner_user_id: owner, name: "Fiche ouverte", photos: [original], avg_rating: 0, reviews_count: 0,
  updated_at: "2026-12-12T08:00:00.123456+00:00",
} as Tables<"businesses">;
const other = { id: "autre-fiche", photos: [unrelated], updated_at: displayed.updated_at };

let host: HTMLDivElement;
let root: Root;
let stored: Pick<Tables<"businesses">, "id" | "photos" | "updated_at">;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  stored = { id: displayed.id, photos: [original, concurrent], updated_at: "2026-12-12T08:01:00.987654+00:00" };
  vi.clearAllMocks();

  fake.fetch.mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === "/rest/v1/business_categories") return Response.json([]);
    if (url.pathname.startsWith("/storage/v1/object/photos/")) return Response.json({ Key: url.pathname.split("/object/")[1] });
    expect(url.pathname).toBe("/rest/v1/businesses");
    if (options.method === "GET") return Response.json([other, stored]);
    expect(options.method).toBe("PATCH");
    expect(url.searchParams.get("id")).toBe("eq." + displayed.id);
    const revision = url.searchParams.get("updated_at");
    if (revision && revision !== "eq." + stored.updated_at) return Response.json([]);
    stored = { ...stored, photos: JSON.parse(String(options.body)).photos, updated_at: "2026-12-12T08:03:00.987654+00:00" };
    return revision ? Response.json([stored]) : new Response(null, { status: 204 });
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(<MemoryRouter initialEntries={["/merchant"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <Routes>
      <Route path="/merchant" element={<MerchantOverview business={displayed} reviews={[]} />} />
      <Route path="/merchant/photos" element={<MerchantPhotos />} />
    </Routes>
  </MemoryRouter>));
}

async function chooseImage() {
  const picker = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(picker, "files", { value: [new File(["photo"], "recette.jpg", { type: "image/jpeg" })] });
  await act(async () => picker.dispatchEvent(new Event("change", { bubbles: true })));
}

async function clickShortcut(label: string) {
  const shortcut = [...host.querySelectorAll("button")].find(button =>
    button.getAttribute("aria-label") === label || button.textContent?.trim().startsWith(label));
  expect(shortcut).toBeDefined();
  await act(async () => shortcut!.click());
}

it.each(["Ajouter photo", "Voir tout", "Gérer les photos", "Photos & Vidéos", "Ajouter une photo à la galerie"])(
  "ouvre la galerie de la fiche affichée via %s", async shortcut => {
    await render();
    await clickShortcut(shortcut);
    expect(host).toHaveTextContent("Téléverser une photo");
    expect([...host.querySelectorAll("li img")].map(img => img.getAttribute("src"))).toEqual([original, concurrent]);
    expect(host.querySelector(`img[src="${unrelated}"]`)).toBeNull();
    const galleryRead = fake.fetch.mock.calls.find(([address]) => new URL(address).pathname === "/rest/v1/businesses");
    expect(new URL(String(galleryRead?.[0])).searchParams.get("owner_user_id")).toBe("eq." + owner);
    expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  },
);

it("conserve la photo publiée entre le chargement de l’aperçu et le téléversement dans la galerie", async () => {
  await render();
  await clickShortcut("Ajouter une photo à la galerie");
  const currentRevision = stored.updated_at;
  await chooseImage();
  const write = fake.fetch.mock.calls.find(([, options]) => options.method === "PATCH");
  const scope = new URL(String(write?.[0])).searchParams;
  expect(scope.get("updated_at")).toBe("eq." + currentRevision);
  expect(scope.get("owner_user_id")).toBe("eq." + owner);
  expect(fake.toast).toHaveBeenCalledWith({ title: "Photo ajoutée!" });
  expect(stored.photos).toEqual([original, concurrent, expect.stringContaining(`/photos/business-photos/${displayed.id}/`)]);
});
