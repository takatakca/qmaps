import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceAmenities from "@/components/account/OwnedPlaceAmenities";
import OwnedPlaceAttributes from "@/components/account/OwnedPlaceAttributes";
import { ownedApi, QmapsRequestError, withOwnedRequestDeadline } from "@/lib/ownedApi";

vi.mock("@/lib/ownedApi", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/ownedApi")>(),
  ownedApi: vi.fn(),
  ownedApiWithDeadline: (path: string, signal: AbortSignal, method = "GET", body?: unknown) =>
    withOwnedRequestDeadline(signal, bounded => ownedApi(path, method, body, bounded)),
}));

const api = vi.mocked(ownedApi);
const place = "a7000000-0000-4000-8000-000000000001";
const viewer = "b7000000-0000-4000-8000-000000000002";
const other = "b7000000-0000-4000-8000-000000000003";
const empty = { boolean: {}, single: {}, multi: {} };
const sections = [
  {
    section: "attributes", Editor: OwnedPlaceAttributes,
    initial: { id: place, payment_methods: [], languages: [], accessibility: [] },
    option: () => button("Français"), selected: "aria-pressed",
  },
  {
    section: "amenities", Editor: OwnedPlaceAmenities,
    initial: { id: place, attributes: empty, expected: empty },
    option: () => host.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Wheelchair Accessible"]'), selected: "aria-checked",
  },
];
let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
const button = (text: string) => [...host.querySelectorAll("button")].find(node => node.textContent === text);
const verify = () => button("Vérifier ma connexion");
const save = () => [...host.querySelectorAll("button")].find(node => node.textContent?.startsWith("Enregistrer les"));
const click = (node: HTMLButtonElement | null | undefined) => act(async () => {
  expect(node).toBeEnabled();
  node!.click();
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  client = new QueryClient();
  notifyManager.setNotifyFunction(callback => act(callback));
});

afterEach(() => {
  act(() => root.unmount());
  client.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => callback());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  api.mockReset();
});

describe.each(sections)("Session pendant la sauvegarde de $section", ({ section, Editor, initial, option, selected }) => {
  const endpoint = `places/${place}/${section}?account=${viewer}`;
  const calls = () => api.mock.calls.map(([path, method]) => [path, method]);
  async function refused(status: number) {
    const onSave = vi.fn();
    api.mockResolvedValueOnce(initial).mockRejectedValueOnce(
      new QmapsRequestError(status, status === 401 ? "Connexion requise" : "Session modifiée"),
    );
    await act(async () => root.render(<QueryClientProvider client={client}>
      <Editor place={place} viewer={viewer} onSave={onSave} />
    </QueryClientProvider>));
    await vi.waitFor(() => expect(option()).toBeEnabled());
    await click(option());
    await click(save());
    await vi.waitFor(() => expect(save()).toBeUndefined());
    if (status === 401 || status === 409) expect(verify()).toBeEnabled();
    await act(async () => client.refetchQueries());
    expect(calls()).toEqual([[endpoint, "GET"], [endpoint, "PUT"]]);
    return onSave;
  }

  const missing = new QmapsRequestError(404, "Fiche introuvable");
  async function mount(checkManagement: () => Promise<boolean>) {
    await act(async () => root.render(<QueryClientProvider client={client}>
      <Editor place={place} viewer={viewer} onManagementMissing={checkManagement} />
    </QueryClientProvider>));
  }

  it("ignore une section jamais proposée sans relire le catalogue", async () => {
    const check = vi.fn().mockResolvedValue(true);
    api.mockRejectedValueOnce(missing);
    await mount(check);
    await vi.waitFor(() => expect(host).toBeEmptyDOMElement());
    expect(check).not.toHaveBeenCalled();
    expect(calls()).toEqual([[endpoint, "GET"]]);
  });

  it.each([[false, false], [false, true], [true, false], [true, true]])(
    "protège la saisie après un 404 et relit la gestion (reçu perdu %s, panne %s)", async (lost, outage) => {
      const check = vi.fn().mockResolvedValue(!outage);
      if (outage) check.mockRejectedValueOnce(new TypeError("Hors ligne"));
      api.mockResolvedValueOnce(initial);
      if (lost) api.mockRejectedValueOnce(new QmapsRequestError(503, "Indisponible"));
      api.mockRejectedValueOnce(missing).mockResolvedValueOnce(initial);
      await mount(check);
      await vi.waitFor(() => expect(option()).toBeEnabled());
      await click(option());
      await click(save());
      expect(check).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => expect(button("Réessayer")).toBeEnabled());
      expect(option()).toHaveAttribute(selected, "true");
      expect(save()).toBeDisabled();
      await act(async () => client.refetchQueries());
      const before = [[endpoint, "GET"], [endpoint, "PUT"], ...(lost ? [[endpoint, "GET"]] : [])];
      expect(calls()).toEqual(before);
      if (outage) {
        await click(button("Réessayer"));
        expect(save()).toBeDisabled();
        expect(calls()).toEqual(before);
      }
      check.mockResolvedValue(true);
      await click(button("Réessayer"));
      await vi.waitFor(() => expect(save()).toBeEnabled());
      expect(check).toHaveBeenCalledTimes(outage ? 3 : 2);
      expect(option()).toHaveAttribute(selected, "true");
      expect(host).not.toHaveTextContent("Fiche introuvable");
      expect(calls()).toEqual([...before, [endpoint, "GET"]]);
    });

  it("ne vérifie le catalogue qu’une fois par nouvelle lecture encore refusée", async () => {
    const check = vi.fn().mockResolvedValue(true);
    api.mockResolvedValueOnce(initial).mockRejectedValueOnce(missing).mockRejectedValueOnce(missing).mockResolvedValueOnce(initial);
    await mount(check);
    await vi.waitFor(() => expect(option()).toBeEnabled());
    await click(option());
    await click(save());
    await vi.waitFor(() => expect(button("Réessayer")).toBeEnabled());
    await click(button("Réessayer"));
    await vi.waitFor(() => expect(button("Réessayer")).toBeEnabled());
    expect(save()).toBeDisabled();
    expect(check).toHaveBeenCalledTimes(2);
    vi.useFakeTimers();
    await click(button("Réessayer"));
    await act(async () => vi.advanceTimersByTimeAsync(50));
    expect(option()).toHaveAttribute(selected, "true");
    expect(save()).toBeEnabled();
    expect(calls()).toEqual([[endpoint, "GET"], [endpoint, "PUT"], [endpoint, "GET"], [endpoint, "GET"]]);
  });

  it("relit la gestion après la vérification du compte sans perdre la saisie", async () => {
    const check = vi.fn().mockResolvedValue(true);
    api.mockResolvedValueOnce(initial).mockRejectedValueOnce(new QmapsRequestError(401, "Connexion requise"))
      .mockResolvedValueOnce({ id: viewer }).mockRejectedValueOnce(missing).mockResolvedValueOnce(initial);
    await mount(check);
    await vi.waitFor(() => expect(option()).toBeEnabled());
    await click(option());
    await click(save());
    await click(verify());
    expect(check).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(button("Réessayer")).toBeEnabled());
    expect(save()).toBeDisabled();
    await click(button("Réessayer"));
    await vi.waitFor(() => expect(save()).toBeEnabled());
    expect(option()).toHaveAttribute(selected, "true");
    expect(calls()).toEqual([[endpoint, "GET"], [endpoint, "PUT"], ["me", "GET"], [endpoint, "GET"], [endpoint, "GET"]]);
  });

  it.each([403, 404])("retire les commandes si la gestion n’est plus disponible (%s)", async status => {
    const onSave = await refused(status);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Cette section n’est plus disponible");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("ne montre plus la saisie et ne relit pas la fiche si un autre compte est connecté", async () => {
    const onSave = await refused(409);
    api.mockResolvedValueOnce({ id: other });
    await click(verify());
    await vi.waitFor(() => expect(host).toHaveTextContent("Le compte a changé"));
    expect(save()).toBeUndefined();
    expect(calls()).toEqual([[endpoint, "GET"], [endpoint, "PUT"], ["me", "GET"]]);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("attend le même compte et une relecture réussie avant de rendre le brouillon modifiable", async () => {
    const onSave = await refused(401);
    api.mockResolvedValueOnce({ id: viewer }).mockRejectedValueOnce(new Error("Hors ligne"))
      .mockResolvedValueOnce({ id: viewer }).mockResolvedValueOnce(initial);
    await click(verify());
    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier la session"));
    expect(save()).toBeUndefined();
    await click(verify());
    await vi.waitFor(() => expect(save()).toBeEnabled());
    expect(option()).toHaveAttribute(selected, "true");
    expect(calls()).toEqual([[endpoint, "GET"], [endpoint, "PUT"], ["me", "GET"], [endpoint, "GET"],
      ["me", "GET"], [endpoint, "GET"]]);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("ferme l’éditeur si la relecture du même compte confirme la perte de la fiche", async () => {
    const onSave = await refused(401);
    api.mockResolvedValueOnce({ id: viewer }).mockRejectedValueOnce(new QmapsRequestError(404, "Fiche introuvable"));
    await click(verify());
    await vi.waitFor(() => expect(host).toHaveTextContent("Cette section n’est plus disponible"));
    expect(save()).toBeUndefined();
    expect(calls()).toEqual([[endpoint, "GET"], [endpoint, "PUT"], ["me", "GET"], [endpoint, "GET"]]);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("permet de revérifier après une lecture de session suspendue sans rejouer la sauvegarde", async () => {
    await refused(409);
    vi.useFakeTimers();
    api.mockReturnValueOnce(new Promise(() => {}));
    await click(verify());
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(api.mock.calls[2][3]?.aborted).toBe(true);
    expect(verify()).toBeEnabled();
    expect(save()).toBeUndefined();
    expect(api).toHaveBeenCalledTimes(3);
  });
});
