import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceCategories from "@/components/account/OwnedPlaceCategories";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

vi.mock("@/lib/ownedApi", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/ownedApi")>(),
  ownedApi: vi.fn(),
}));

const api = vi.mocked(ownedApi);
const place = "a4000000-0000-4000-8000-000000000001";
const viewer = "b4000000-0000-4000-8000-000000000002";
const endpoint = `places/${place}/categories?account=${viewer}`;
const A = "c0000000-0000-4000-8000-00000000000a";
const B = "c0000000-0000-4000-8000-00000000000b";
const catalogue = [
  { id: A, slug: "restaurants", name: "Restaurants", icon: "🍽️" },
  { id: B, slug: "cafes", name: "Cafés", icon: "☕" },
];
const loaded = (ids: string[]) => ({ id: place, category_ids: ids, catalogue });

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
async function mount() {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <OwnedPlaceCategories place={place} viewer={viewer} />
  </QueryClientProvider>));
  await vi.waitFor(() => expect(host.querySelector("[aria-label='Catégories']")).not.toBeNull());
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(cb => { act(cb); });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  client.clear();
  notifyManager.setNotifyFunction(cb => { cb(); });
  vi.unstubAllGlobals();
  api.mockReset();
});
function clickCategory(name: string) {
  const btn = [...host.querySelectorAll("button[aria-pressed]")].find(b => b.textContent?.includes(name))! as HTMLButtonElement;
  btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}
function save() {
  const btn = [...host.querySelectorAll("button")].find(b => b.textContent === "Enregistrer les catégories")! as HTMLButtonElement;
  return act(async () => btn.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

describe("catégories dans Mon commerce", () => {
  it("envoie l’ensemble sélectionné avec la version attendue", async () => {
    api.mockResolvedValueOnce(loaded([A])).mockResolvedValueOnce({ id: place, category_ids: [A, B] });
    const onSave = vi.fn();
    await act(async () => root.render(<QueryClientProvider client={client}>
      <OwnedPlaceCategories place={place} viewer={viewer} onSave={onSave} />
    </QueryClientProvider>));
    await vi.waitFor(() => expect(host.querySelector("[aria-label='Catégories']")).not.toBeNull());
    await act(async () => clickCategory("Cafés"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Catégories enregistrées."));
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", { category_ids: [A, B].sort(), expected: [A] });
    expect(onSave).toHaveBeenCalledExactlyOnceWith([A, B]);
  });

  it("désactive l’enregistrement sans changement", async () => {
    api.mockResolvedValueOnce(loaded([A]));
    await mount();
    const btn = [...host.querySelectorAll("button")].find(b => b.textContent === "Enregistrer les catégories");
    expect(btn).toBeDisabled();
  });

  it("peut tout retirer et envoie un ensemble vide", async () => {
    api.mockResolvedValueOnce(loaded([A])).mockResolvedValueOnce({ id: place, category_ids: [] });
    await mount();
    await act(async () => clickCategory("Restaurants"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Catégories enregistrées."));
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", { category_ids: [], expected: [A] });
  });

  it("recharge après un conflit de version en conservant les choix", async () => {
    api.mockResolvedValueOnce(loaded([]))
      .mockRejectedValueOnce(new QmapsRequestError(409, "La fiche a changé depuis sa lecture"))
      .mockResolvedValueOnce(loaded([B]));
    await mount();
    await act(async () => clickCategory("Restaurants"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Les catégories ont changé pendant votre modification."));
    expect(host.querySelector("button[aria-pressed='true']")).toHaveTextContent("Restaurants");
    expect(api.mock.calls.map(([, m]) => m)).toEqual(["GET", "PUT", "GET"]);
  });

  it("relit après une réponse perdue et ne confirme que l’ensemble réellement enregistré", async () => {
    api.mockResolvedValueOnce(loaded([]))
      .mockRejectedValueOnce(new QmapsRequestError(503, "Service indisponible"))
      .mockResolvedValueOnce(loaded([A]));
    await mount();
    await act(async () => clickCategory("Restaurants"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Catégories enregistrées."));
    expect(api.mock.calls.map(([, m]) => m)).toEqual(["GET", "PUT", "GET"]);
  });
});
