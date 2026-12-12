import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceHours from "@/components/account/OwnedPlaceHours";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";
import { summarizeWeeklyHours, type WeeklyHours } from "@/lib/businessHours";

vi.mock("@/lib/ownedApi", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/ownedApi")>(),
  ownedApi: vi.fn(),
}));

const api = vi.mocked(ownedApi);
const place = "a5000000-0000-4000-8000-000000000001";
const viewer = "b5000000-0000-4000-8000-000000000002";
const endpoint = `places/${place}/hours?account=${viewer}`;
const day = (open: string, close: string) => ({ closed: false, blocks: [{ open, close }] });
const closed = { closed: true, blocks: [] as { open: string; close: string }[] };
const week = {
  monday: day("09:00", "17:00"), tuesday: day("09:00", "17:00"), wednesday: day("09:00", "17:00"),
  thursday: day("09:00", "17:00"), friday: day("09:00", "17:00"), saturday: closed, sunday: closed,
};
const loaded = (hours_json: WeeklyHours | null, hours: string | null = summarizeWeeklyHours(hours_json)) =>
  ({ id: place, hours_json, hours });

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
async function mount() {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <OwnedPlaceHours place={place} viewer={viewer} />
  </QueryClientProvider>));
  await vi.waitFor(() => expect(host.querySelector("[aria-label='Modifier mes heures']")).not.toBeNull());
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
function setTime(id: string, value: string) {
  const input = host.querySelector(id)! as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
function saveBtn() { return [...host.querySelectorAll("button")].find(b => b.textContent === "Enregistrer les heures") as HTMLButtonElement; }
function save() { return act(async () => saveBtn().dispatchEvent(new MouseEvent("click", { bubbles: true }))); }

describe("heures dans Mon commerce", () => {
  it("envoie la semaine éditée avec la version attendue brute", async () => {
    const saved = loaded({ ...week, monday: day("10:00", "18:00") });
    api.mockResolvedValueOnce(loaded(week)).mockResolvedValueOnce(saved);
    await mount();
    await act(async () => setTime("#h-monday-0-o", "10:00"));
    await act(async () => setTime("#h-monday-0-c", "18:00"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Heures enregistrées."));
    const putCall = api.mock.calls.find(([, m]) => m === "PUT")!;
    expect(putCall[0]).toBe(endpoint);
    expect((putCall[2] as { expected: unknown }).expected).toEqual(week);
    expect((putCall[2] as { hours_json: { monday: { blocks: unknown; closed: boolean } } }).hours_json.monday)
      .toMatchObject({ closed: false, blocks: [{ open: "10:00", close: "18:00" }] });
  });

  it("désactive l’enregistrement sans changement", async () => {
    api.mockResolvedValueOnce(loaded(week));
    await mount();
    expect(saveBtn()).toBeDisabled();
  });

  it("permet de corriger seulement le résumé public d’une semaine enregistrée", async () => {
    const repaired = loaded(week);
    api.mockResolvedValueOnce(loaded(week, "Ancien résumé")).mockResolvedValueOnce(repaired);
    await mount();
    expect(saveBtn()).toBeEnabled();
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Heures enregistrées."));
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT"]);
    expect(api.mock.calls[1][2]).toMatchObject({ hours_json: week, expected: week });
    expect(saveBtn()).toBeDisabled();
  });

  it("ne permet pas de publier la semaine de saisie par défaut sans modification", async () => {
    api.mockResolvedValueOnce(loaded(null, "Ancien résumé sans semaine"));
    await mount();
    expect(saveBtn()).toBeDisabled();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET"]);
  });

  it.each([
    { ...week, note: null },
    { ...week, monday: { ...week.monday, blocks: [{ ...week.monday.blocks[0], note: null }] } },
  ])("n’active pas la correction automatique d’une semaine avec une note hors du jour (%#)", async legacy => {
    api.mockResolvedValueOnce(loaded(legacy, "Ancien résumé"));
    await mount();
    expect(saveBtn()).toBeDisabled();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET"]);
  });

  it("ne confirme pas une correction lorsque le résumé demeure périmé après la relecture", async () => {
    const outdated = loaded(week, "Ancien résumé");
    api.mockResolvedValueOnce(outdated).mockResolvedValueOnce(outdated).mockResolvedValueOnce(outdated);
    await mount();
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Les heures n’ont pas été entièrement confirmées."));
    expect(host).not.toHaveTextContent("Heures enregistrées.");
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET"]);
  });

  it("relit le résumé public si seul le calendrier correspond au reçu", async () => {
    const edited = { ...week, monday: day("08:00", "17:00") };
    api.mockResolvedValueOnce(loaded(week))
      .mockResolvedValueOnce(loaded(edited, summarizeWeeklyHours(week)))
      .mockResolvedValueOnce(loaded(edited));
    await mount();
    await act(async () => setTime("#h-monday-0-o", "08:00"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Heures enregistrées."));
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET"]);
  });

  it("bloque une plage dont les deux heures sont identiques", async () => {
    api.mockResolvedValueOnce(loaded(week));
    await mount();
    await act(async () => setTime("#h-monday-0-c", "09:00"));
    expect(host.querySelector("[role=alert]")).toHaveTextContent("deux heures valides et différentes");
    expect(saveBtn()).toBeDisabled();
    await save();
    expect(api.mock.calls.filter(([, m]) => m === "PUT")).toHaveLength(0);
  });

  it("recharge après un conflit de version en conservant la saisie", async () => {
    const concurrent = { ...week, tuesday: closed };
    api.mockResolvedValueOnce(loaded(week))
      .mockRejectedValueOnce(new QmapsRequestError(409, "La fiche a changé depuis sa lecture"))
      .mockResolvedValueOnce(loaded(concurrent));
    await mount();
    await act(async () => setTime("#h-monday-0-o", "08:00"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Les heures ont changé pendant votre modification."));
    expect(host.querySelector("#h-monday-0-o")).toHaveValue("08:00");
    expect(api.mock.calls.map(([, m]) => m)).toEqual(["GET", "PUT", "GET"]);
  });

  it("conserve la révision brute si une relecture change une donnée héritée hors des plages affichées", async () => {
    const concurrent = { ...week, monday: { ...week.monday, booking: "Sur rendez-vous" } };
    api.mockResolvedValueOnce(loaded(week)).mockResolvedValueOnce(loaded(concurrent))
      .mockResolvedValueOnce(loaded({ ...week, monday: day("08:00", "17:00") }));
    await mount();
    await act(async () => setTime("#h-monday-0-o", "08:00"));
    await act(async () => {
      await client.refetchQueries({ queryKey: ["qmaps-owned-place-hours", viewer, place] });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    await save();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "GET"]);
    expect(host).toHaveTextContent("Les heures ont changé pendant votre modification.");
    expect(host.querySelector("#h-monday-0-o")).toHaveValue("08:00");
    expect(saveBtn()).toBeDisabled();
  });

  it("ne signale pas de conflit si les mêmes clés reviennent dans un autre ordre", async () => {
    const reordered = Object.fromEntries(Object.entries(week).reverse()) as WeeklyHours;
    const saved = loaded({ ...week, monday: day("08:00", "17:00") });
    api.mockResolvedValueOnce(loaded(week)).mockResolvedValueOnce(loaded(reordered)).mockResolvedValueOnce(saved);
    await mount();
    await act(async () => setTime("#h-monday-0-o", "08:00"));
    await act(async () => {
      await client.refetchQueries({ queryKey: ["qmaps-owned-place-hours", viewer, place] });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(saveBtn()).toBeEnabled();
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Heures enregistrées."));
    expect(api.mock.calls[2][2]).toMatchObject({ expected: week });
  });

  it("relit après une réponse perdue et ne confirme que la semaine réellement enregistrée", async () => {
    const edited = { ...week, monday: day("08:00", "17:00") };
    api.mockResolvedValueOnce(loaded(week))
      .mockRejectedValueOnce(new QmapsRequestError(503, "Service indisponible"))
      .mockResolvedValueOnce(loaded(edited));
    await mount();
    await act(async () => setTime("#h-monday-0-o", "08:00"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Heures enregistrées."));
    expect(api.mock.calls.map(([, m]) => m)).toEqual(["GET", "PUT", "GET"]);
  });
});
