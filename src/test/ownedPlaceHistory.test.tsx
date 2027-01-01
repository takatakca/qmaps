import { QueryClient, QueryClientProvider, notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceHistory from "@/components/account/OwnedPlaceHistory";
import { currentDirectoryAccount } from "@/hooks/useDirectoryAccount";
import { ownedApi, QmapsRequestError, withOwnedRequestDeadline } from "@/lib/ownedApi";

vi.mock("@/hooks/useDirectoryAccount", () => ({ currentDirectoryAccount: vi.fn() }));
vi.mock("@/lib/ownedApi", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/ownedApi")>(),
  ownedApi: vi.fn(),
  ownedApiWithDeadline: (path: string, signal: AbortSignal, method = "GET", body?: unknown) =>
    withOwnedRequestDeadline(signal, bounded => ownedApi(path, method, body, bounded)),
}));

const api = vi.mocked(ownedApi);
const account = vi.mocked(currentDirectoryAccount);
const place = "a6000000-0000-4000-8000-000000000001";
const viewer = "b6000000-0000-4000-8000-000000000002";
const endpoint = `places/${place}/history?account=${viewer}`;
const legacyYear = 9999;
const legacyStory = "  Récit Classic\u0085\r\nSeconde ligne.  ";
const loaded = (founding_year: number | null, business_history: string | null) => ({
  id: place, founding_year, business_history,
});

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
async function mount(Editor = OwnedPlaceHistory) {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <Editor place={place} viewer={viewer} />
  </QueryClientProvider>));
  await vi.waitFor(() => expect(host.querySelector('[aria-label="Modifier l’histoire du commerce"]')).not.toBeNull());
}
function setValue(selector: string, value: string) {
  const input = host.querySelector(selector) as HTMLInputElement | HTMLTextAreaElement;
  const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
function clickSave() {
  saveButton().dispatchEvent(new MouseEvent("click", { bubbles: true }));
}
function saveButton() {
  return [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === "Enregistrer l’histoire")!;
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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
  vi.useRealTimers();
  host.remove();
  client.clear();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
});

describe("histoire du commerce dans Mon commerce", () => {
  it("ne reprend pas une histoire absente via le cache et ne vérifie la gestion qu’une fois par tentative", async () => {
    const check = vi.fn(async () => true);
    const missing = new QmapsRequestError(404, "Fiche introuvable");
    const data = loaded(1985, "Histoire initiale");
    api.mockResolvedValueOnce(data).mockRejectedValueOnce(missing).mockRejectedValueOnce(missing).mockResolvedValueOnce(data);
    await act(async () => root.render(<QueryClientProvider client={client}>
      <OwnedPlaceHistory place={place} viewer={viewer} onManagementMissing={check} />
    </QueryClientProvider>));
    await vi.waitFor(() => expect(host.querySelector("textarea")).toHaveValue("Histoire initiale"));
    await act(async () => setValue("textarea", "Histoire corrigée"));
    await act(async () => clickSave());
    const retry = () => [...host.querySelectorAll("button")].find(item => item.textContent === "Réessayer")!;
    await vi.waitFor(() => expect(retry()).toBeEnabled());
    await act(async () => { await client.refetchQueries(); });
    expect(api).toHaveBeenCalledTimes(2);
    await act(async () => retry().click());
    await vi.waitFor(() => expect(retry()).toBeEnabled());
    expect(check).toHaveBeenCalledTimes(2);
    expect(saveButton()).toBeDisabled();
    await act(async () => retry().click());
    await vi.waitFor(() => expect(saveButton()).toBeEnabled());
    expect(host.querySelector("textarea")).toHaveValue("Histoire corrigée");
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET", "GET"]);
  });

  it("relit une histoire enregistrée après un PUT et un GET de confirmation suspendus", async () => {
    const story = "🌿".repeat(2000);
    const previous = loaded(1985, "Récit précédent");
    api.mockResolvedValueOnce(previous).mockReturnValueOnce(new Promise(() => {}))
      .mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(loaded(1985, story));
    await mount();
    await act(async () => setValue("textarea", story));
    vi.useFakeTimers();
    await act(async () => clickSave());
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Vérification de l’enregistrement…");
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Votre brouillon est conservé dans l’attente de la vérification.");
    expect(host.querySelector("textarea")).toHaveValue(story);
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Vérifier l’enregistrement");
    expect(retry).toBeEnabled();
    await act(async () => retry!.click());
    expect(host).toHaveTextContent("Historique enregistré.");
    expect(api.mock.calls.map(([path, method]) => [path, method]))
      .toEqual([[endpoint, "GET"], [endpoint, "PUT"], [endpoint, "GET"], [endpoint, "GET"]]);
    expect(api.mock.calls.slice(1, 3).map(call => call[3]?.aborted)).toEqual([true, true]);
    expect(api.mock.calls[1][2]).toEqual({ founding_year: 1985, business_history: story,
      expected: { founding_year: 1985, business_history: previous.business_history } });
  });

  it("enregistre année et histoire avec le reçu exact", async () => {
    api.mockResolvedValueOnce(loaded(null, null)).mockImplementationOnce(async (_path, method, body) => {
      if (method === "PUT") {
        const data = body as { founding_year: number | null; business_history: string | null };
        return loaded(data.founding_year, data.business_history);
      }
      return loaded(null, null);
    });
    await mount();
    await act(async () => setValue('input[type="number"]', "1985"));
    await act(async () => setValue("textarea", "Fondé à Montréal.\nUne histoire locale."));
    await act(async () => clickSave());
    await vi.waitFor(() => expect(host.textContent).toContain("Historique enregistré."));
    const put = api.mock.calls.find(([, method]) => method === "PUT");
    expect(put?.[0]).toBe(endpoint);
    expect((put?.[2] as { expected: unknown }).expected).toEqual({ founding_year: null, business_history: null });
    expect(put?.[2]).toMatchObject({ founding_year: 1985, business_history: "Fondé à Montréal.\nUne histoire locale." });
  });

  it("confirme un reçu de sauvegarde incomplet par relecture de la fiche", async () => {
    api.mockResolvedValueOnce(loaded(null, null))
      .mockResolvedValueOnce({ id: place, founding_year: 1985 })
      .mockResolvedValueOnce(loaded(1985, null));
    await mount();
    await act(async () => setValue('input[type="number"]', "1985"));
    await act(async () => clickSave());

    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([
      [endpoint, "GET"], [endpoint, "PUT"], [endpoint, "GET"],
    ]);
    expect(host.textContent).toContain("Historique enregistré.");
    expect(saveButton()).toBeDisabled();
  });

  it("attend la relecture d’une sauvegarde incertaine sans renvoyer le PUT", async () => {
    api.mockResolvedValueOnce(loaded(null, null))
      .mockResolvedValueOnce(loaded(1980, null))
      .mockRejectedValueOnce(new QmapsRequestError(503, "Lecture momentanément indisponible"))
      .mockResolvedValueOnce(loaded(1985, null));
    await mount();
    await act(async () => setValue('input[type="number"]', "1985"));
    await act(async () => clickSave());

    expect(saveButton()).toBeDisabled();
    expect(host.querySelector('input[type="number"]')).toHaveValue(1985);
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Vérifier l’enregistrement");
    expect(retry).toBeDefined();
    await act(async () => retry?.click());

    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET", "GET"]);
    expect(host.textContent).toContain("Historique enregistré.");
  });

  it("rend le refus de sauvegarde sans réclamer un reçu par relecture", async () => {
    api.mockResolvedValueOnce(loaded(null, null))
      .mockRejectedValueOnce(new QmapsRequestError(403, "Enregistrement refusé"));
    await mount();
    await act(async () => setValue('input[type="number"]', "1985"));
    await act(async () => clickSave());

    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT"]);
    expect(host.textContent).toContain("Enregistrement refusé");
    expect(host.textContent).not.toContain("Historique enregistré.");
  });

  it("conserve le brouillon lors d’un conflit de version", async () => {
    api.mockResolvedValueOnce(loaded(null, null))
      .mockRejectedValueOnce(new QmapsRequestError(409, "La fiche a changé depuis sa lecture"));
    await mount();
    await act(async () => setValue('input[type="number"]', "1985"));
    await act(async () => clickSave());
    await vi.waitFor(() => expect(host.textContent).toContain("a changé depuis sa lecture"));
    expect((host.querySelector('input[type="number"]') as HTMLInputElement).value).toBe("1985");
  });

  it.each([
    { previousYear: 1980, previousStory: legacyStory, description: "récit de provenance Classic" },
    { previousYear: legacyYear, previousStory: legacyStory, description: "ancienne année future" },
    { previousYear: 1980, previousStory: "🍁".repeat(2000), description: "ancien récit de 2 000 points de code" },
  ])("corrige l’année en conservant le récit historique exact ($description)", async ({ previousYear, previousStory }) => {
    api.mockResolvedValueOnce(loaded(previousYear, previousStory))
      .mockResolvedValueOnce(loaded(1985, previousStory));
    await mount();
    expect(host.querySelector('input[type="number"]')).toHaveValue(previousYear);
    expect(saveButton()).toBeDisabled();

    await act(async () => setValue('input[type="number"]', "1985"));
    expect(saveButton()).toBeEnabled();
    await act(async () => clickSave());

    expect(api).toHaveBeenLastCalledWith(endpoint, "PUT", {
      founding_year: 1985,
      business_history: previousStory,
      expected: { founding_year: previousYear, business_history: previousStory },
    }, expect.any(AbortSignal));
    expect(host.textContent).toContain("Historique enregistré.");
  });

  it("modifie le récit en conservant l’année future enregistrée", async () => {
    api.mockResolvedValueOnce(loaded(legacyYear, legacyStory))
      .mockResolvedValueOnce(loaded(legacyYear, "Récit corrigé."));
    await mount();
    await act(async () => setValue("textarea", "  Récit corrigé.  "));
    expect(saveButton()).toBeEnabled();
    await act(async () => clickSave());

    expect(api).toHaveBeenLastCalledWith(endpoint, "PUT", {
      founding_year: legacyYear,
      business_history: "Récit corrigé.",
      expected: { founding_year: legacyYear, business_history: legacyStory },
    }, expect.any(AbortSignal));
    expect(host.textContent).toContain("Historique enregistré.");
  });

  it.each(["999", String(legacyYear)])("refuse une nouvelle année hors plage (%s)", async value => {
    api.mockResolvedValueOnce(loaded(null, null));
    await mount();
    await act(async () => setValue('input[type="number"]', value));
    expect(saveButton()).toBeDisabled();
    expect(host.textContent).toContain("comprise entre 1000");
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("permet la saisie et l’envoi de 2 000 points de code avec des caractères supplémentaires", async () => {
    const story = "é".repeat(1500) + "🍁".repeat(500);
    api.mockResolvedValueOnce(loaded(1985, null)).mockResolvedValueOnce(loaded(1985, story));
    await mount();
    const input = host.querySelector("textarea")!;
    expect(input).not.toHaveAttribute("maxlength");
    const oversized = "🍁".repeat(2001);
    await act(async () => setValue("textarea", oversized));
    expect(input).toHaveValue(oversized);
    expect(saveButton()).toBeDisabled();
    expect(host.textContent).toContain("2001 / 2000 caractères");
    await act(async () => setValue("textarea", story));
    expect(saveButton()).toBeEnabled();
    await act(async () => clickSave());
    expect(api).toHaveBeenLastCalledWith(endpoint, "PUT", {
      founding_year: 1985,
      business_history: story,
      expected: { founding_year: 1985, business_history: null },
    }, expect.any(AbortSignal));
    expect(host.textContent).toContain("Historique enregistré.");
  });

  it.each([
    ["avec un caractère de contrôle interdit", "Nouveau récit\u0085."],
    ["de plus de 2000 caractères", "é".repeat(2001)],
  ])("refuse un nouveau récit %s", async (_label, value) => {
    api.mockResolvedValueOnce(loaded(1985, legacyStory));
    await mount();
    await act(async () => setValue("textarea", value));
    expect(saveButton()).toBeDisabled();
    expect(host.textContent).toContain("au maximum 2000 caractères");
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("accepte la nouvelle année dans le même éditeur après le 1er janvier", async () => {
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59));
    vi.resetModules();
    try {
      const { default: Editor } = await import("@/components/account/OwnedPlaceHistory");
      api.mockResolvedValueOnce(loaded(1985, legacyStory)).mockResolvedValueOnce(loaded(2027, "Récit corrigé."));
      await mount(Editor);
      const year = 'input[type="number"]';
      expect(host.querySelector(year)).toHaveAttribute("max", "2026");
      await act(async () => setValue(year, "2027"));
      expect(saveButton()).toBeDisabled();

      vi.setSystemTime(new Date(2027, 0, 1));
      await act(async () => setValue("textarea", "Récit corrigé."));
      expect(host.querySelector(year)).toHaveAttribute("max", "2027");
      expect(saveButton()).toBeEnabled();
      await act(async () => setValue(year, "2028"));
      expect(saveButton()).toBeDisabled();
      expect(host.textContent).toContain("L’année doit être comprise entre 1000 et 2027.");
      await act(async () => setValue(year, "2027"));
      await act(async () => clickSave());

      expect(api).toHaveBeenCalledTimes(2);
      expect(api).toHaveBeenLastCalledWith(endpoint, "PUT", {
        founding_year: 2027,
        business_history: "Récit corrigé.",
        expected: { founding_year: 1985, business_history: legacyStory },
      }, expect.any(AbortSignal));
      expect(host.textContent).toContain("Historique enregistré.");
    } finally {
      vi.useRealTimers();
    }
  });
});
