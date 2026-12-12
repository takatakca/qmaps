import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceAmenities from "@/components/account/OwnedPlaceAmenities";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

vi.mock("@/lib/ownedApi", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/ownedApi")>(),
  ownedApi: vi.fn(),
}));

const api = vi.mocked(ownedApi);
const place = "a6000000-0000-4000-8000-000000000001";
const viewer = "b6000000-0000-4000-8000-000000000002";
const endpoint = `places/${place}/amenities?account=${viewer}`;
const empty = { boolean: {}, single: {}, multi: {} };
const loaded = (attributes = empty, expected = empty) => ({ id: place, attributes, expected });

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
async function mount() {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <OwnedPlaceAmenities place={place} viewer={viewer} />
  </QueryClientProvider>));
  await vi.waitFor(() => expect(host.querySelector("[aria-label='Modifier mes commodités']")).not.toBeNull());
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
function toggle(label: string) {
  const sw = [...host.querySelectorAll("[role=switch]")].find(s => s.getAttribute("aria-label") === label) as HTMLElement;
  sw.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}
function saveBtn() { return [...host.querySelectorAll("button")].find(b => b.textContent === "Enregistrer les commodités") as HTMLButtonElement; }
function save() { return act(async () => saveBtn().dispatchEvent(new MouseEvent("click", { bubbles: true }))); }

describe("commodités dans Mon commerce", () => {
  it("envoie les commodités cochées avec la projection attendue", async () => {
    const saved = loaded({ boolean: { "Wheelchair Accessible": true }, single: {}, multi: {} });
    api.mockResolvedValueOnce(loaded()).mockResolvedValueOnce(saved);
    await mount();
    await act(async () => toggle("Wheelchair Accessible"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Commodités enregistrées."));
    const put = api.mock.calls.find(([, m]) => m === "PUT")!;
    expect(put[0]).toBe(endpoint);
    expect((put[2] as { attributes: { boolean: Record<string, boolean> } }).attributes.boolean).toEqual({ "Wheelchair Accessible": true });
    expect((put[2] as { expected: unknown }).expected).toEqual(empty);
  });

  it("désactive l’enregistrement sans changement", async () => {
    api.mockResolvedValueOnce(loaded({ boolean: { "Has TV": true }, single: {}, multi: {} }));
    await mount();
    expect(saveBtn()).toBeDisabled();
  });

  it("peut tout décocher et envoie des commodités vides", async () => {
    api.mockResolvedValueOnce(loaded({ boolean: { "Has TV": true }, single: {}, multi: {} }))
      .mockResolvedValueOnce(loaded());
    await mount();
    await act(async () => toggle("Has TV"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Commodités enregistrées."));
    expect((api.mock.calls.find(([, m]) => m === "PUT")![2] as { attributes: unknown }).attributes).toEqual(empty);
  });

  it("envoie la version héritée et retire seulement la dernière commodité éditable", async () => {
    const historic = "Commodité de l’ancien catalogue";
    const attributes = { ...empty, boolean: { "Has TV": true, [historic]: true } };
    const expected = { ...empty, legacyAmenities: [historic, "Has TV"] };
    const savedExpected = { ...empty, legacyAmenities: [historic] };
    api.mockResolvedValueOnce(loaded(attributes, expected))
      .mockResolvedValueOnce(loaded({ ...empty, boolean: { [historic]: true } }, savedExpected));
    await mount();
    await act(async () => toggle("Has TV"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Commodités enregistrées."));
    expect(api.mock.calls.find(([, method]) => method === "PUT")?.[2]).toEqual({
      attributes: { ...empty, boolean: { [historic]: true } }, expected,
    });
  });

  it("confirme les mêmes cases dans l’ordre de restitution PostgreSQL", async () => {
    const saved = loaded({ ...empty, boolean: { "Has TV": true, "Wheelchair Accessible": true } });
    api.mockResolvedValueOnce(loaded()).mockResolvedValue(saved);
    await mount();
    await act(async () => toggle("Wheelchair Accessible"));
    await act(async () => toggle("Has TV"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Commodités enregistrées."));
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT"]);
  });

  it("recharge après un conflit de version en conservant la saisie", async () => {
    api.mockResolvedValueOnce(loaded())
      .mockRejectedValueOnce(new QmapsRequestError(409, "La fiche a changé depuis sa lecture"))
      .mockResolvedValueOnce(loaded({ boolean: { "Has ATM": true }, single: {}, multi: {} },
        { boolean: { "Has ATM": true }, single: {}, multi: {} }));
    await mount();
    await act(async () => toggle("Wheelchair Accessible"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Les commodités ont changé pendant votre modification."));
    const sw = [...host.querySelectorAll("[role=switch]")].find(s => s.getAttribute("aria-label") === "Wheelchair Accessible")!;
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(api.mock.calls.map(([, m]) => m)).toEqual(["GET", "PUT", "GET"]);
  });

  it("relit après une réponse perdue et ne confirme que ce qui est réellement enregistré", async () => {
    const edited = loaded({ boolean: { "Wheelchair Accessible": true }, single: {}, multi: {} });
    api.mockResolvedValueOnce(loaded())
      .mockRejectedValueOnce(new QmapsRequestError(503, "Service indisponible"))
      .mockResolvedValueOnce(edited);
    await mount();
    await act(async () => toggle("Wheelchair Accessible"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Commodités enregistrées."));
    expect(api.mock.calls.map(([, m]) => m)).toEqual(["GET", "PUT", "GET"]);
  });
});
