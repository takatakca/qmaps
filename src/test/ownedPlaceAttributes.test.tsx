import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
const endpoint = `places/${place}/attributes?account=${viewer}`;
const base = (over = {}) => ({ id: place, payment_methods: [], languages: [], accessibility: [], ...over });

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
async function mount() {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <OwnedPlaceAttributes place={place} viewer={viewer} />
  </QueryClientProvider>));
  await vi.waitFor(() => expect(host.querySelector("[aria-label='Modifier mes attributs']")).not.toBeNull());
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
function chip(label: string) {
  const b = [...host.querySelectorAll("button[aria-pressed]")].find(x => x.textContent === label) as HTMLButtonElement;
  b.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}
function saveBtn() { return [...host.querySelectorAll("button")].find(b => b.textContent === "Enregistrer les attributs") as HTMLButtonElement; }
function save() { return act(async () => saveBtn().dispatchEvent(new MouseEvent("click", { bubbles: true }))); }

describe("attributs dans Mon commerce", () => {
  it("envoie les listes choisies avec la version attendue", async () => {
    const saved = base({ payment_methods: ["Espèces"], languages: ["Français"] });
    api.mockResolvedValueOnce(base()).mockResolvedValueOnce(saved);
    const onSave = vi.fn();
    await act(async () => root.render(<QueryClientProvider client={client}>
      <OwnedPlaceAttributes place={place} viewer={viewer} onSave={onSave} />
    </QueryClientProvider>));
    await vi.waitFor(() => expect(host.querySelector("[aria-label='Modifier mes attributs']")).not.toBeNull());
    await act(async () => { chip("Espèces"); });
    await act(async () => { chip("Français"); });
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Attributs enregistrés."));
    const put = api.mock.calls.find(([, m]) => m === "PUT")![2] as { payment_methods: string[]; expected: { payment_methods: string[] } };
    expect(put.payment_methods).toEqual(["Espèces"]);
    expect(put.expected).toEqual({ payment_methods: [], languages: [], accessibility: [] });
    expect(onSave).toHaveBeenCalledExactlyOnceWith(saved);
  });

  it("désactive l’enregistrement sans changement", async () => {
    api.mockResolvedValueOnce(base({ languages: ["Anglais"] }));
    await mount();
    expect(saveBtn()).toBeDisabled();
  });

  it("envoie l’instantané hérité exact et confirme l’ajout moderne avec l’ancienne valeur", async () => {
    const initial = base({ payment_methods: ["Espèces", "Mode historique"] });
    const saved = base({ payment_methods: ["Espèces", "Interac", "Mode historique"] });
    api.mockResolvedValueOnce(initial).mockResolvedValueOnce(saved);
    await mount();
    await act(async () => { chip("Interac"); });
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Attributs enregistrés."));
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      payment_methods: ["Espèces", "Interac"], languages: [], accessibility: [],
      expected: { payment_methods: initial.payment_methods, languages: [], accessibility: [] },
    }, expect.any(AbortSignal));
  });

  it.each(["Mode historique", null])("exige un reçu qui conserve la valeur héritée %s", async legacy => {
    const initial = base({ payment_methods: ["Espèces", legacy] });
    const incomplete = base({ payment_methods: ["Espèces", "Interac"] });
    api.mockResolvedValueOnce(initial).mockResolvedValueOnce(incomplete).mockResolvedValueOnce(incomplete);
    await mount();
    await act(async () => { chip("Interac"); });
    await save();
    await vi.waitFor(() => expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET"]));
    expect(host).not.toHaveTextContent("Attributs enregistrés.");
  });

  it("permet de modifier une langue en conservant l’élément vide hérité dans le reçu", async () => {
    const initial = base({ payment_methods: ["Espèces", null] });
    const saved = base({ payment_methods: ["Espèces", null], languages: ["Français"] });
    api.mockResolvedValueOnce(initial).mockResolvedValueOnce(saved);
    await mount();
    await act(async () => { chip("Français"); });
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Attributs enregistrés."));
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      payment_methods: ["Espèces"], languages: ["Français"], accessibility: [],
      expected: { payment_methods: initial.payment_methods, languages: [], accessibility: [] },
    }, expect.any(AbortSignal));
    expect(api).toHaveBeenCalledTimes(2);
  });

  it("peut tout décocher et envoie des listes vides", async () => {
    api.mockResolvedValueOnce(base({ payment_methods: ["Débit"] })).mockResolvedValueOnce(base());
    await mount();
    await act(async () => { chip("Débit"); });
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Attributs enregistrés."));
    expect((api.mock.calls.find(([, m]) => m === "PUT")![2] as { payment_methods: string[] }).payment_methods).toEqual([]);
  });

  it("recharge après un conflit de version en conservant la saisie", async () => {
    api.mockResolvedValueOnce(base())
      .mockRejectedValueOnce(new QmapsRequestError(409, "La fiche a changé depuis sa lecture"))
      .mockResolvedValueOnce(base({ accessibility: ["Toilettes accessibles"] }));
    await mount();
    await act(async () => { chip("Espèces"); });
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Les attributs ont changé pendant votre modification."));
    const pressed = [...host.querySelectorAll("button[aria-pressed='true']")].map(b => b.textContent);
    expect(pressed).toContain("Espèces");
    expect(api.mock.calls.map(([, m]) => m)).toEqual(["GET", "PUT", "GET"]);
  });

  it("borne le PUT et sa relecture, puis vérifie les attributs sans répéter l’écriture", async () => {
    const edited = base({ languages: ["Français"] });
    const stalled = () => new Promise<never>(() => {});
    api.mockResolvedValueOnce(base())
      .mockImplementationOnce(stalled)
      .mockImplementationOnce(stalled)
      .mockResolvedValueOnce(edited);
    await mount();
    await act(async () => { chip("Français"); });
    vi.useFakeTimers();
    try {
      await save();
      expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT"]);
      await act(async () => vi.advanceTimersByTimeAsync(8_000));
      expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET"]);
      expect(api.mock.calls[1][3]?.aborted).toBe(true);
      await act(async () => vi.advanceTimersByTimeAsync(8_000));
      expect(api.mock.calls[2][3]?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer");
    expect(retry).toBeEnabled();
    await act(async () => retry!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Attributs enregistrés."));
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET", "GET"]);
  });

  it("relit après une réponse perdue et ne confirme que ce qui est réellement enregistré", async () => {
    const edited = base({ payment_methods: ["Espèces"] });
    api.mockResolvedValueOnce(base())
      .mockRejectedValueOnce(new QmapsRequestError(503, "Service indisponible"))
      .mockResolvedValueOnce(edited);
    await mount();
    await act(async () => { chip("Espèces"); });
    await save();
    await vi.waitFor(() => expect(host).toHaveTextContent("Attributs enregistrés."));
    expect(api.mock.calls.map(([, m]) => m)).toEqual(["GET", "PUT", "GET"]);
  });
});
