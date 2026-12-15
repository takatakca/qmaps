import { QueryClient, QueryClientProvider, notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceSpecialHours from "@/components/account/OwnedPlaceSpecialHours";
import { QmapsRequestError } from "@/lib/ownedApi";

const api = vi.fn<(path: string, method: string, body: unknown, signal?: AbortSignal) => Promise<unknown>>();
const account = vi.fn<(signal?: AbortSignal) => Promise<string | null>>();
const place = "a5000000-0000-4000-8000-000000000001";
const viewer = "b5000000-0000-4000-8000-000000000002";
const endpoint = `places/${place}/special-hours?account=${viewer}`;
const loaded = (special_hours: unknown) => ({ id: place, special_hours });

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
async function mount(waitForForm = true) {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <OwnedPlaceSpecialHours place={place} viewer={viewer} />
  </QueryClientProvider>));
  if (waitForForm) await vi.waitFor(() => expect(host.querySelector('[aria-label="Modifier mes heures spéciales"]')).not.toBeNull());
}
function setValue(selector: string, value: string) {
  const input = host.querySelector(selector) as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
function clickButton(label: string) {
  button(label)?.click();
}
const button = (label: string) => [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === label);
const query = ["qmaps-owned-place-special-hours", viewer, place];
const dated = (date: string, note = "") => ({ [date]: { closed: true, blocks: [], note } });
const note = 'input[placeholder="Ex. : jour férié"]';
const allSaves = () => api.mock.calls.filter(([, method]) => method === "PUT");
const start = async (value: string) => {
  await act(async () => setValue('input[aria-label="Nouvelle date spéciale"]', "2026-12-25"));
  await act(async () => clickButton("Ajouter une date"));
  await act(async () => setValue(note, value));
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (url: string, request: RequestInit) => {
    const path = url.replace(/^\/api\/v1\/browser\//, "");
    const body = typeof request.body === "string" ? JSON.parse(request.body) : undefined;
    try {
      const signal = request.signal ?? undefined;
      const reply = path === "me" ? { id: await account(signal) } : await api(path, request.method ?? "GET", body, signal);
      return reply === undefined ? new Response(null, { status: 204 }) : Response.json(reply);
    } catch (error) {
      if (error instanceof QmapsRequestError) return Response.json({ error: error.message }, { status: error.status });
      throw error;
    }
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => { act(callback); });
  api.mockReset();
  account.mockReset();
  account.mockResolvedValue(viewer);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  client.clear();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("heures spéciales dans Mon commerce", () => {
  it("permet de reprendre la lecture initiale suspendue", async () => {
    vi.useFakeTimers();
    api.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce(loaded(null));
    await mount(false);
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Impossible de charger les heures spéciales.");
    expect(api.mock.calls[0][3]?.aborted).toBe(true);
    await act(async () => clickButton("Réessayer"));
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune date spéciale."));
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([[endpoint, "GET"], [endpoint, "GET"]]);
  });

  it("rend la main après une vérification de connexion suspendue avant le PUT", async () => {
    vi.useFakeTimers();
    account.mockImplementationOnce(() => new Promise(() => {}));
    api.mockResolvedValueOnce(loaded(null));
    await mount();
    await start("Jour férié");
    await act(async () => clickButton("Enregistrer les heures spéciales"));
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Délai de réponse dépassé.");
    expect(account.mock.calls[0][0]?.aborted).toBe(true);
    expect(host.querySelector(note)).toHaveValue("Jour férié");
    expect(button("Enregistrer les heures spéciales")).toBeEnabled();
    expect(allSaves()).toHaveLength(0);
  });

  it("conserve la date et la note si le PUT et sa relecture sont suspendus", async () => {
    vi.useFakeTimers();
    const saved = loaded(dated("2026-12-25", "Noël"));
    let late: ((value: unknown) => void) | undefined;
    api.mockResolvedValueOnce(loaded(null))
      .mockImplementationOnce(() => new Promise(resolve => { late = resolve; }))
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce(saved);
    await mount();
    await start("Noël");
    await act(async () => clickButton("Enregistrer les heures spéciales"));
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(api.mock.calls[1][3]?.aborted).toBe(true);
    expect(host).toHaveTextContent("Vérification de l’enregistrement…");
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(api.mock.calls[2][3]?.aborted).toBe(true);
    expect(host.querySelector(note)).toHaveValue("Noël");
    expect(button("Enregistrer les heures spéciales")).toBeDisabled();
    await act(async () => clickButton("Vérifier l’enregistrement"));
    await vi.waitFor(() => expect(host).toHaveTextContent("Heures spéciales enregistrées."));
    await act(async () => late?.(saved));
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([
      [endpoint, "GET"], [endpoint, "PUT"], [endpoint, "GET"], [endpoint, "GET"],
    ]);
  });

  it("ajoute une exception ouverte et envoie la version attendue", async () => {
    api.mockResolvedValueOnce(loaded(null)).mockImplementationOnce(async (_path, method, body) => {
      if (method === "PUT") return loaded((body as { special_hours: unknown }).special_hours);
      return loaded(null);
    });
    await mount();
    await act(async () => setValue('input[aria-label="Nouvelle date spéciale"]', "2026-12-25"));
    await act(async () => clickButton("Ajouter une date"));
    const toggle = host.querySelector('[role="switch"]')!;
    await act(async () => toggle.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await act(async () => setValue('input[aria-label="Ouverture 2026-12-25, plage 1"]', "18:00"));
    await act(async () => setValue('input[aria-label="Fermeture 2026-12-25, plage 1"]', "03:00"));
    expect(host.textContent).toContain("À (lendemain)");
    await act(async () => setValue('input[placeholder="Ex. : jour férié"]', "Noël"));
    await act(async () => clickButton("Enregistrer les heures spéciales"));
    await vi.waitFor(() => expect(host.textContent).toContain("Heures spéciales enregistrées."));
    const put = api.mock.calls.find(([, method]) => method === "PUT");
    expect(put?.[0]).toBe(endpoint);
    expect((put?.[2] as { expected: unknown }).expected).toBeNull();
    expect((put?.[2] as { special_hours: Record<string, { blocks: { open: string; close: string }[]; note: string }> }).special_hours["2026-12-25"])
      .toMatchObject({ blocks: [{ open: "18:00", close: "03:00" }], note: "Noël" });
  });

  it("conserve le brouillon lorsqu'un conflit de version survient", async () => {
    api.mockResolvedValueOnce(loaded(null))
      .mockRejectedValueOnce(new QmapsRequestError(409, "La fiche a changé depuis sa lecture"));
    await mount();
    await act(async () => setValue('input[aria-label="Nouvelle date spéciale"]', "2026-12-25"));
    await act(async () => clickButton("Ajouter une date"));
    await act(async () => clickButton("Enregistrer les heures spéciales"));
    await vi.waitFor(() => expect(host.textContent).toContain("ont changé"));
    expect(host.textContent).toContain("2026-12-25");
  });

  it("ne permet pas d'enregistrer une plage égale", async () => {
    api.mockResolvedValueOnce(loaded({ "2026-12-25": { closed: false, blocks: [{ open: "09:00", close: "17:00" }] } }));
    await mount();
    await act(async () => setValue('input[aria-label="Fermeture 2026-12-25, plage 1"]', "09:00"));
    const save = [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === "Enregistrer les heures spéciales") as HTMLButtonElement;
    expect(save).toBeDisabled();
  });

  it.each([false, true])("garde le brouillon après relecture de la fiche (version changée %s)", async changed => {
    const fetched = changed ? dated("2026-12-31", "Version de l’autre onglet") : null;
    api.mockResolvedValueOnce(loaded(null)).mockResolvedValueOnce(loaded(fetched));
    await mount();
    await start("Saisie à conserver");
    await act(async () => { await client.refetchQueries({ queryKey: query, exact: true }); });
    await vi.waitFor(() => {
      expect(host.querySelector(note)).toHaveValue("Saisie à conserver");
      if (changed) expect(button("Enregistrer les heures spéciales")).toBeDisabled();
      else expect(button("Enregistrer les heures spéciales")).toBeEnabled();
    });
    if (changed) {
      expect(host).toHaveTextContent("ont changé");
      await act(async () => clickButton("Charger la version actuelle"));
      await vi.waitFor(() => expect(host.querySelector(note)).toHaveValue("Version de l’autre onglet"));
    }
    expect(allSaves()).toHaveLength(0);
  });

  it.each(["lost", "wrong receipt"])("confirme une écriture ambiguë (%s) par GET exact sans rejouer le PUT", async mode => {
    api.mockResolvedValueOnce(loaded(null));
    if (mode === "lost") api.mockRejectedValueOnce(new QmapsRequestError(408, "Délai dépassé"));
    else api.mockResolvedValueOnce({ id: "wrong-listing", special_hours: dated("2026-12-25", "Noël") });
    api.mockRejectedValueOnce(new TypeError("Réseau indisponible"))
      .mockResolvedValueOnce(loaded(dated("2026-12-25", "Noël")));
    await mount();
    await start("Noël");
    await act(async () => clickButton("Enregistrer les heures spéciales"));
    await vi.waitFor(() => expect(button("Vérifier l’enregistrement")).toBeEnabled());
    expect(host.querySelector(note)).toHaveValue("Noël");
    expect(button("Enregistrer les heures spéciales")).toBeDisabled();
    await act(async () => clickButton("Vérifier l’enregistrement"));
    await vi.waitFor(() => expect(host).toHaveTextContent("Heures spéciales enregistrées."));
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([
      [endpoint, "GET"], [endpoint, "PUT"], [endpoint, "GET"], [endpoint, "GET"],
    ]);
    expect(allSaves()).toHaveLength(1);
  });

  it("ne confond pas un reçu incomplet avec un retrait de la dernière date", async () => {
    api.mockResolvedValueOnce(loaded(dated("2026-12-25", "Noël")))
      .mockResolvedValueOnce({ id: place }).mockResolvedValueOnce(loaded(null));
    await mount();
    await act(async () => clickButton("Retirer"));
    await act(async () => clickButton("Enregistrer les heures spéciales"));
    await vi.waitFor(() => expect(host).toHaveTextContent("Heures spéciales enregistrées."));
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET"]);
  });

  it.each([true, false])("ne révèle la saisie refusée qu’après vérification du même compte (%s)", async sameViewer => {
    api.mockResolvedValueOnce(loaded(null)).mockRejectedValueOnce(new QmapsRequestError(401, "Connexion requise"));
    if (sameViewer) api.mockResolvedValueOnce(loaded(null));
    await mount();
    await start("Brouillon du commerçant");
    await act(async () => clickButton("Enregistrer les heures spéciales"));
    await vi.waitFor(() => expect(button("Vérifier ma connexion")).toBeEnabled());
    expect(host.querySelector(note)).toBeNull();
    const newViewer = "b5000000-0000-4000-8000-000000000003";
    account.mockResolvedValueOnce(sameViewer ? viewer : newViewer);
    await act(async () => clickButton("Vérifier ma connexion"));
    if (sameViewer) await vi.waitFor(() => expect(host.querySelector(note)).toHaveValue("Brouillon du commerçant"));
    else await vi.waitFor(() => expect(host).toHaveTextContent("Le compte a changé"));
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([
      [endpoint, "GET"], [endpoint, "PUT"], ...(sameViewer ? [[endpoint, "GET"]] : []),
    ]);
  });
});
