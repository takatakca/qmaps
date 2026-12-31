import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceAmenities from "@/components/account/OwnedPlaceAmenities";
import OwnedPlaceAttributes from "@/components/account/OwnedPlaceAttributes";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

vi.mock("@/lib/ownedApi", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/ownedApi")>(),
  ownedApi: vi.fn(),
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
