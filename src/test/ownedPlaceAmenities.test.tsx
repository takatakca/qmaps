import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceAmenities from "@/components/account/OwnedPlaceAmenities";
import { ownedApi, QmapsRequestError, withOwnedRequestDeadline } from "@/lib/ownedApi";

vi.mock("@/lib/ownedApi", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/ownedApi")>(),
  ownedApi: vi.fn(),
  ownedApiWithDeadline: (path: string, signal: AbortSignal, method = "GET", body?: unknown) =>
    withOwnedRequestDeadline(signal, bounded => ownedApi(path, method, body, bounded)),
}));

const api = vi.mocked(ownedApi);
const place = "a6000000-0000-4000-8000-000000000001";
const viewer = "b6000000-0000-4000-8000-000000000002";
const endpoint = `places/${place}/amenities?account=${viewer}`;
const empty = { boolean: {}, single: {}, multi: {} };
const loaded = (attributes = empty, expected: unknown = empty) => ({ id: place, attributes, expected });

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
  vi.useRealTimers();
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
  it("relit les commodités après une lecture initiale suspendue", async () => {
    vi.useFakeTimers();
    api.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(loaded());
    await act(async () => root.render(<QueryClientProvider client={client}>
      <OwnedPlaceAmenities place={place} viewer={viewer} />
    </QueryClientProvider>));
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Impossible de charger les commodités.");
    expect(api.mock.calls[0][3]?.aborted).toBe(true);
    await act(async () => host.querySelector("button")!.click());
    await act(async () => vi.advanceTimersByTimeAsync(50));
    expect(host.querySelector("[aria-label='Modifier mes commodités']")).not.toBeNull();
    expect(api.mock.calls.map(([url, method]) => [url, method])).toEqual([[endpoint, "GET"], [endpoint, "GET"]]);
  });

  it("conserve les cases cochées après une écriture et une relecture suspendues", async () => {
    const edited = loaded({ boolean: { "Wheelchair Accessible": true }, single: {}, multi: {} });
    api.mockResolvedValueOnce(loaded()).mockReturnValueOnce(new Promise(() => {}))
      .mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(edited);
    await mount();
    await act(async () => toggle("Wheelchair Accessible"));
    vi.useFakeTimers();
    await save();
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Vérification de l’enregistrement…");
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Votre saisie est conservée.");
    expect(host.querySelector('[aria-label="Wheelchair Accessible"]')).toHaveAttribute("aria-checked", "true");
    const retry = [...host.querySelectorAll("button")].find(element => element.textContent === "Réessayer");
    expect(retry).toBeEnabled();
    await act(async () => retry!.click());
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(host).toHaveTextContent("Commodités enregistrées.");
    expect(api.mock.calls.slice(1, 3).map(call => call[3]?.aborted)).toEqual([true, true]);
    expect(api.mock.calls.map(([url, method]) => [url, method]))
      .toEqual([[endpoint, "GET"], [endpoint, "PUT"], [endpoint, "GET"], [endpoint, "GET"]]);
  });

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

  it("conserve le brouillon si la relecture change une commodité héritée hors des cases affichées", async () => {
    const historic = { ...empty, boolean: { "Caractéristique héritée": "saisie ailleurs" }, legacyAmenities: [] };
    api.mockResolvedValueOnce(loaded(empty, { ...empty, legacyAmenities: [] }))
      .mockResolvedValueOnce(loaded(empty, historic))
      .mockResolvedValueOnce(loaded({ ...empty, boolean: { "Wheelchair Accessible": true } }));
    await mount();
    await act(async () => toggle("Wheelchair Accessible"));
    await act(async () => {
      await client.refetchQueries({ queryKey: ["qmaps-owned-place-amenities", viewer, place] });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    await save();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "GET"]);
    expect(host).toHaveTextContent("Les commodités ont changé pendant votre modification.");
    expect(host.querySelector('[aria-label="Wheelchair Accessible"]')).toHaveAttribute("aria-checked", "true");
  });

  it("accepte la même révision quand l’ordre des clés JSON change", async () => {
    const expected = { ...empty, boolean: { "Has TV": true, "Has ATM": true }, legacyAmenities: ["Has TV", "Has ATM"] };
    const reordered = { ...expected, boolean: { "Has ATM": true, "Has TV": true } };
    const edited = { ...empty, boolean: { ...expected.boolean, "Wheelchair Accessible": true } };
    api.mockResolvedValueOnce(loaded(expected, expected))
      .mockResolvedValueOnce(loaded(expected, reordered))
      .mockResolvedValueOnce(loaded(edited));
    await mount();
    await act(async () => toggle("Wheelchair Accessible"));
    await act(async () => {
      await client.refetchQueries({ queryKey: ["qmaps-owned-place-amenities", viewer, place] });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(saveBtn()).toBeEnabled();
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Commodités enregistrées."));
    expect(api.mock.calls[2][2]).toMatchObject({ expected });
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
