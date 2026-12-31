import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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
    option: () => screen.getByRole("button", { name: "Français" }), selected: "aria-pressed",
  },
  {
    section: "amenities", Editor: OwnedPlaceAmenities,
    initial: { id: place, attributes: empty, expected: empty },
    option: () => screen.getByRole("switch", { name: "Wheelchair Accessible" }), selected: "aria-checked",
  },
];
const verify = () => screen.getByRole("button", { name: "Vérifier ma connexion" });
const save = () => screen.queryByRole("button", { name: /^Enregistrer les/ });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  api.mockReset();
});

describe.each(sections)("Session pendant la sauvegarde de $section", ({ section, Editor, initial, option, selected }) => {
  const endpoint = `places/${place}/${section}?account=${viewer}`;
  const calls = () => api.mock.calls.map(([path, method]) => [path, method]);
  async function refused(status: number) {
    const client = new QueryClient();
    const onSave = vi.fn();
    api.mockResolvedValueOnce(initial).mockRejectedValueOnce(
      new QmapsRequestError(status, status === 401 ? "Connexion requise" : "Session modifiée"),
    );
    render(<QueryClientProvider client={client}>
      <Editor place={place} viewer={viewer} onSave={onSave} />
    </QueryClientProvider>);
    await waitFor(() => expect(option()).toBeEnabled());
    fireEvent.click(option());
    fireEvent.click(save()!);
    await waitFor(() => expect(save()).toBeNull());
    expect(verify()).toBeEnabled();
    await act(async () => client.refetchQueries());
    expect(calls()).toEqual([[endpoint, "GET"], [endpoint, "PUT"]]);
    return onSave;
  }

  it.each([403, 404])("retire les commandes si la gestion n’est plus disponible (%s)", async status => {
    api.mockResolvedValueOnce(initial).mockRejectedValueOnce(new QmapsRequestError(status, "Fiche introuvable"));
    render(<QueryClientProvider client={new QueryClient()}>
      <Editor place={place} viewer={viewer} />
    </QueryClientProvider>);
    await waitFor(() => expect(option()).toBeEnabled());
    fireEvent.click(option());
    fireEvent.click(save()!);
    await waitFor(() => expect(save()).toBeNull());
    expect(screen.getByRole("alert")).toHaveTextContent("Cette section n’est plus disponible");
    expect(calls()).toEqual([[endpoint, "GET"], [endpoint, "PUT"]]);
  });

  it("ne montre plus la saisie et ne relit pas la fiche si un autre compte est connecté", async () => {
    const onSave = await refused(409);
    api.mockResolvedValueOnce({ id: other });
    fireEvent.click(verify());
    expect(await screen.findByText(/Le compte a changé/)).toBeVisible();
    expect(save()).toBeNull();
    expect(calls()).toEqual([[endpoint, "GET"], [endpoint, "PUT"], ["me", "GET"]]);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("attend le même compte et une relecture réussie avant de rendre le brouillon modifiable", async () => {
    const onSave = await refused(401);
    api.mockResolvedValueOnce({ id: viewer }).mockRejectedValueOnce(new Error("Hors ligne"))
      .mockResolvedValueOnce({ id: viewer }).mockResolvedValueOnce(initial);
    fireEvent.click(verify());
    expect(await screen.findByText(/Impossible de vérifier la session/)).toBeVisible();
    expect(save()).toBeNull();
    fireEvent.click(verify());
    await waitFor(() => expect(save()).toBeEnabled());
    expect(option()).toHaveAttribute(selected, "true");
    expect(calls()).toEqual([[endpoint, "GET"], [endpoint, "PUT"], ["me", "GET"], [endpoint, "GET"],
      ["me", "GET"], [endpoint, "GET"]]);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("ferme l’éditeur si la relecture du même compte confirme la perte de la fiche", async () => {
    const onSave = await refused(401);
    api.mockResolvedValueOnce({ id: viewer }).mockRejectedValueOnce(new QmapsRequestError(404, "Fiche introuvable"));
    fireEvent.click(verify());
    expect(await screen.findByText(/Cette section n’est plus disponible/)).toBeVisible();
    expect(save()).toBeNull();
    expect(calls()).toEqual([[endpoint, "GET"], [endpoint, "PUT"], ["me", "GET"], [endpoint, "GET"]]);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("permet de revérifier après une lecture de session suspendue sans rejouer la sauvegarde", async () => {
    await refused(409);
    vi.useFakeTimers();
    api.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.click(verify());
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(api.mock.calls[2][3]?.aborted).toBe(true);
    expect(verify()).toBeEnabled();
    expect(save()).toBeNull();
    expect(api).toHaveBeenCalledTimes(3);
  });
});
