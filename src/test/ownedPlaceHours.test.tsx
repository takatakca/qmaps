import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceHours from "@/components/account/OwnedPlaceHours";
import { QmapsRequestError } from "@/lib/ownedApi";
import { summarizeWeeklyHours, type WeeklyHours } from "@/lib/businessHours";

const api = vi.fn<(path: string, method: string, body: unknown, signal?: AbortSignal) => Promise<unknown>>();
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
async function mount(expectForm = true, onSave?: Parameters<typeof OwnedPlaceHours>[0]["onSave"],
  selectedPlace = place) {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <OwnedPlaceHours place={selectedPlace} viewer={viewer} onSave={onSave} />
  </QueryClientProvider>));
  if (expectForm) await vi.waitFor(() => expect(host.querySelector("[aria-label='Modifier mes heures']")).not.toBeNull());
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (url: string, request: RequestInit) => {
    const path = url.replace(/^\/api\/v1\/browser\//, "");
    const body = typeof request.body === "string" ? JSON.parse(request.body) : undefined;
    try {
      const reply = await api(path, request.method ?? "GET", body, request.signal ?? undefined);
      return reply === undefined ? new Response(null, { status: 204 }) : Response.json(reply);
    } catch (error) {
      if (error instanceof QmapsRequestError) return Response.json({ error: error.message }, { status: error.status });
      throw error;
    }
  });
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
  vi.useRealTimers();
  api.mockReset();
});
function setTime(id: string, value: string) {
  const input = host.querySelector(id)! as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
function saveBtn() { return [...host.querySelectorAll("button")].find(b => b.textContent === "Enregistrer les heures") as HTMLButtonElement; }
function save() { return act(async () => saveBtn().dispatchEvent(new MouseEvent("click", { bubbles: true }))); }


async function clickButton(label: string) {
  const button = [...host.querySelectorAll("button")].find(candidate => candidate.textContent === label);
  expect(button).toBeEnabled();
  await act(async () => button!.click());
}
const requestPaths = () => api.mock.calls.map(([path, method]) => [path, method]);

describe("heures dans Mon commerce", () => {
  it("permet de reprendre la lecture initiale qui ne répond pas", async () => {
    vi.useFakeTimers();
    api.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce(loaded(week));
    await mount(false);
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Impossible de charger les heures.");
    expect(api.mock.calls[0][3]?.aborted).toBe(true);
    await clickButton("Réessayer");
    await vi.waitFor(() => expect(host.querySelector("#h-monday-0-o")).toHaveValue("09:00"));
    expect(requestPaths()).toEqual([[endpoint, "GET"], [endpoint, "GET"]]);
  });

  it("garde la saisie après un PUT et une relecture suspendus et confirme seulement la semaine reçue", async () => {
    vi.useFakeTimers();
    const edited = loaded({ ...week, monday: day("08:00", "17:00") });
    let respond: ((value: unknown) => void) | undefined;
    api.mockResolvedValueOnce(loaded(week))
      .mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }))
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce(edited);
    const onSave = vi.fn();
    await mount(true, onSave);
    await act(async () => setTime("#h-monday-0-o", "08:00"));
    await save();

    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(api.mock.calls[1][3]?.aborted).toBe(true);
    expect(host).toHaveTextContent("Vérification de l’enregistrement…");
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(api.mock.calls[2][3]?.aborted).toBe(true);
    expect(host).toHaveTextContent("Impossible de revérifier les heures. Votre saisie est conservée.");
    expect(host.querySelector("#h-monday-0-o")).toHaveValue("08:00");
    expect(saveBtn()).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();

    await clickButton("Réessayer");
    await vi.waitFor(() => expect(host).toHaveTextContent("Heures enregistrées."));
    await act(async () => respond?.(edited));
    expect(onSave).toHaveBeenCalledExactlyOnceWith(edited);
    expect(requestPaths()).toEqual([[endpoint, "GET"], [endpoint, "PUT"], [endpoint, "GET"], [endpoint, "GET"]]);
  });

  it("annule le PUT si le commerçant ouvre une autre fiche et ignore son reçu tardif", async () => {
    const other = "a5000000-0000-4000-8000-000000000003";
    const edited = loaded({ ...week, monday: day("08:00", "17:00") });
    let respond: ((value: unknown) => void) | undefined;
    api.mockResolvedValueOnce(loaded(week))
      .mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }))
      .mockResolvedValueOnce({ ...loaded(week), id: other });
    const onSave = vi.fn();
    await mount(true, onSave);
    await act(async () => setTime("#h-monday-0-o", "08:00"));
    await save();
    await mount(true, onSave, other);
    expect(api.mock.calls[1][3]?.aborted).toBe(true);
    await act(async () => respond?.(edited));
    expect(onSave).not.toHaveBeenCalled();
    expect(host.querySelector("#h-monday-0-o")).toHaveValue("09:00");
    expect(requestPaths()).toEqual([
      [endpoint, "GET"], [endpoint, "PUT"], [`places/${other}/hours?account=${viewer}`, "GET"],
    ]);
  });

  it.each([
    { status: 401, message: "Connexion requise", sameAccount: true },
    { status: 409, message: "Session modifiée", sameAccount: false },
  ])("garde le brouillon hors de l’écran après un PUT refusé ($status)", async ({ status, message, sameAccount }) => {
    const other = "b5000000-0000-4000-8000-000000000003";
    api.mockResolvedValueOnce(loaded(week))
      .mockRejectedValueOnce(new QmapsRequestError(status, message))
      .mockResolvedValueOnce({ id: sameAccount ? viewer : other });
    if (sameAccount) api.mockResolvedValueOnce(loaded(week));
    const onSave = vi.fn();
    await mount(true, onSave);
    await act(async () => setTime("#h-monday-0-o", "08:00"));
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Vérifiez votre connexion avant de relire les heures."));
    expect(host.querySelector("#h-monday-0-o")).toBeNull();
    const query = { queryKey: ["qmaps-owned-place-hours", viewer, place], exact: true };
    await act(async () => client.refetchQueries(query));
    const attempted = [[endpoint, "GET"], [endpoint, "PUT"]];
    expect(requestPaths()).toEqual(attempted);

    await clickButton("Vérifier ma connexion");
    if (sameAccount) {
      await vi.waitFor(() => expect(host.querySelector("#h-monday-0-o")).toHaveValue("08:00"));
      expect(saveBtn()).toBeEnabled();
      expect(requestPaths()).toEqual([...attempted, ["me", "GET"], [endpoint, "GET"]]);
    } else {
      await vi.waitFor(() => expect(host).toHaveTextContent("Le compte a changé."));
      expect(host.querySelector("#h-monday-0-o")).toBeNull();
      expect(requestPaths()).toEqual([...attempted, ["me", "GET"]]);
    }
    expect(onSave).not.toHaveBeenCalled();
  });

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
