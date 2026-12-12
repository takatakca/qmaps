import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceAddress from "@/components/account/OwnedPlaceAddress";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

vi.mock("@/lib/ownedApi", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/ownedApi")>(),
  ownedApi: vi.fn(),
}));

const api = vi.mocked(ownedApi);
const place = "a3000000-0000-4000-8000-000000000001";
const viewer = "b3000000-0000-4000-8000-000000000002";
const endpoint = `places/${place}/address?account=${viewer}`;
const base = { id: place, address: "1 rue A", city: "Montréal", region: "Québec", postal_code: "H1H 1H1", latitude: 45.5, longitude: -73.5 };

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function mount() {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <OwnedPlaceAddress place={place} viewer={viewer} />
  </QueryClientProvider>));
  await vi.waitFor(() => expect(host.querySelector("form")).not.toBeNull());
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
function type(selector: string, value: string) {
  const input = host.querySelector(selector)! as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
async function submit() {
  await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

describe("adresse dans Mon commerce", () => {
  it("plie l’adresse 2 et envoie la version attendue", async () => {
    const saved = { ...base, address: "2 rue B, Ste 200", city: "Laval", latitude: null, longitude: null };
    api.mockResolvedValueOnce(base).mockResolvedValueOnce(saved);
    await mount();
    await act(async () => { type("#owned-address-line1", "2 rue B"); type("#owned-address-line2", "Ste 200"); type("#owned-address-city", "Laval"); });
    await submit();
    await vi.waitFor(() => expect(host).toHaveTextContent("Adresse enregistrée."));
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      address: "2 rue B, Ste 200", city: "Laval", region: "Québec", postal_code: "H1H 1H1",
      expected: { address: base.address, city: base.city, region: base.region, postal_code: base.postal_code },
    });
  });

  it("enregistre le complément d’unité seul sans avertissement de déplacement", async () => {
    const saved = { ...base, address: "1 rue A, Ste 200" };
    api.mockResolvedValueOnce(base).mockResolvedValueOnce(saved);
    await mount();
    await act(async () => type("#owned-address-line2", "Ste 200"));
    expect(host).not.toHaveTextContent("L’ancien repère sera retiré");
    await submit();
    await vi.waitFor(() => expect(host).toHaveTextContent("Adresse enregistrée."));
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      address: "1 rue A, Ste 200", city: base.city, region: base.region, postal_code: base.postal_code,
      expected: { address: base.address, city: base.city, region: base.region, postal_code: base.postal_code },
    });
  });

  it("remplace le complément d’unité enregistré sans doubler l’adresse ni retirer son repère", async () => {
    const initial = { ...base, address: "1 rue A, Ste 200" };
    const saved = { ...base, address: "1 rue A, Unité #12-B" };
    api.mockResolvedValueOnce(initial).mockResolvedValueOnce(saved);
    await mount();
    await act(async () => type("#owned-address-line2", "Unité #12-B"));
    expect(host).not.toHaveTextContent("L’ancien repère sera retiré");
    await submit();
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      address: saved.address, city: base.city, region: base.region, postal_code: base.postal_code,
      expected: { address: initial.address, city: base.city, region: base.region, postal_code: base.postal_code },
    });
    await vi.waitFor(() => expect(host).toHaveTextContent("Adresse enregistrée."));
    expect(host.querySelector("#owned-address-line1")).toHaveValue("1 rue A");
    expect(host.querySelector("#owned-address-line2")).toHaveValue("Unité #12-B");
    expect(host).not.toHaveTextContent("L’ancien repère sera retiré");
  });

  it("conserve l’adresse héritée verbatim quand le complément affiché reste inchangé", async () => {
    const initial = { ...base, address: "1  rue A,  STE.  200" };
    const saved = { ...initial, city: "Laval", latitude: null, longitude: null };
    api.mockResolvedValueOnce(initial).mockResolvedValueOnce(saved);
    await mount();
    expect(host.querySelector("#owned-address-line1")).toHaveValue("1  rue A");
    expect(host.querySelector("#owned-address-line2")).toHaveValue("STE.  200");
    await act(async () => type("#owned-address-city", "Laval"));
    await submit();
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      address: initial.address, city: saved.city, region: base.region, postal_code: base.postal_code,
      expected: { address: initial.address, city: base.city, region: base.region, postal_code: base.postal_code },
    });
  });

  it("traite un complément non reconnu comme un changement d’adresse", async () => {
    const initial = { ...base, address: "1 rue A, entrée nord" };
    api.mockResolvedValueOnce(initial);
    await mount();
    expect(host.querySelector("#owned-address-line1")).toHaveValue(initial.address);
    expect(host.querySelector("#owned-address-line2")).toHaveValue("");
    await act(async () => type("#owned-address-line2", "2 rue B"));
    expect(host).toHaveTextContent("L’ancien repère sera retiré");
  });

  it("avertit que le repère sera retiré lors d’un déplacement réel", async () => {
    api.mockResolvedValueOnce(base);
    await mount();
    await act(async () => type("#owned-address-city", "Québec"));
    expect(host.querySelector("[role=status]")).toHaveTextContent("L’ancien repère sera retiré");
  });

  it("n’avertit pas pour une simple correction de forme (QC ↔ Québec, espaces)", async () => {
    api.mockResolvedValueOnce(base);
    await mount();
    await act(async () => { type("#owned-address-postal", "h1h1h1"); });
    const region = host.querySelector("#owned-address-region") as HTMLSelectElement;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(region, "Québec");
    expect(host.textContent).not.toContain("repère sera retiré");
  });

  it("bloque l’envoi quand l’adresse ou la ville manque", async () => {
    api.mockResolvedValueOnce(base);
    await mount();
    await act(async () => type("#owned-address-line1", "   "));
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    await submit();
    expect(api.mock.calls.map(([, m]) => m)).toEqual(["GET"]);
  });

  it("recharge après un conflit de version en conservant le brouillon", async () => {
    const concurrent = { ...base, city: "Gatineau" };
    api.mockResolvedValueOnce(base)
      .mockRejectedValueOnce(new QmapsRequestError(409, "La fiche a changé depuis sa lecture"))
      .mockResolvedValueOnce(concurrent);
    await mount();
    await act(async () => type("#owned-address-city", "Sherbrooke"));
    await submit();
    await vi.waitFor(() => expect(host).toHaveTextContent("L’adresse a changé pendant votre modification."));
    expect(host.querySelector("#owned-address-city")).toHaveValue("Sherbrooke");
    expect(api.mock.calls.map(([, m]) => m)).toEqual(["GET", "PUT", "GET"]);
  });
});
