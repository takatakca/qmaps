import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceProfile from "@/components/account/OwnedPlaceProfile";
import { QmapsRequestError } from "@/lib/ownedApi";

const api = vi.fn<(path: string, method: string, body: unknown, signal?: AbortSignal) => Promise<unknown>>();
const place = "a1000000-0000-4000-8000-000000000001";
const viewer = "b1000000-0000-4000-8000-000000000002";
const endpoint = `places/${place}/profile?account=${viewer}`;
const writeConflict = () => new QmapsRequestError(409, "La fiche a changé depuis sa lecture");

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function mount(onSave?: Parameters<typeof OwnedPlaceProfile>[0]["onSave"], expectForm = true) {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <OwnedPlaceProfile place={place} viewer={viewer} onSave={onSave} />
  </QueryClientProvider>));
  if (expectForm) await vi.waitFor(() => expect(host.querySelector("form")).not.toBeNull());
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
  notifyManager.setNotifyFunction(callback => { act(callback); });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  client.clear();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
  vi.useRealTimers();
  api.mockReset();
});

function type(selector: string, prototype: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const input = host.querySelector(selector)!;
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function submitProfile() {
  await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

async function profileButton(label: string) {
  const target = [...host.querySelectorAll("button")].find(button => button.textContent === label);
  expect(target, label).toBeEnabled();
  await act(async () => target!.click());
}

describe("édition dans Mon commerce", () => {
  it("reprend la lecture initiale suspendue sur le même compte et la même fiche", async () => {
    vi.useFakeTimers();
    const profile = { id: place, name: "Marché", description: null };
    api.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce(profile);
    await mount(undefined, false);
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Impossible de charger le formulaire de modification.");
    expect(api.mock.calls[0][3]?.aborted).toBe(true);
    await profileButton("Réessayer");
    await vi.waitFor(() => expect(host.querySelector("#owned-profile-name")).toHaveValue(profile.name));
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([[endpoint, "GET"], [endpoint, "GET"]]);
  });

  it("propose de relire le reçu après un PUT puis un GET suspendus et ignore le reçu tardif", async () => {
    vi.useFakeTimers();
    const initial = { id: place, name: "Marché", description: null };
    const saved = { ...initial, description: "Description enregistrée." };
    let respond: ((value: unknown) => void) | undefined;
    api.mockResolvedValueOnce(initial)
      .mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }))
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce(saved);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => type("#owned-profile-description", HTMLTextAreaElement.prototype, saved.description));
    await submitProfile();

    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(api.mock.calls[1][3]?.aborted).toBe(true);
    expect(host).toHaveTextContent("Vérification de l’enregistrement…");
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(api.mock.calls[2][3]?.aborted).toBe(true);
    expect(host).toHaveTextContent("Impossible de revérifier la fiche. Votre brouillon est conservé.");
    expect(host.querySelector("#owned-profile-description")).toHaveValue(saved.description);
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();

    await profileButton("Réessayer");
    await vi.waitFor(() => expect(host).toHaveTextContent("Fiche enregistrée."));
    await act(async () => respond?.(saved));
    expect(onSave).toHaveBeenCalledExactlyOnceWith(saved);
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([
      [endpoint, "GET"], [endpoint, "PUT"], [endpoint, "GET"], [endpoint, "GET"],
    ]);
  });

  it("allows the PostgreSQL character limits without submitting over-limit Unicode edits", async () => {
    const initial = { id: place, name: "Marché", description: null };
    const saved = { id: place, name: "🍎".repeat(512), description: "🍎".repeat(2000) };
    api.mockResolvedValueOnce(initial).mockResolvedValueOnce(saved);
    await mount();
    const name = host.querySelector<HTMLInputElement>("#owned-profile-name")!;
    const description = host.querySelector<HTMLTextAreaElement>("#owned-profile-description")!;
    await act(async () => type("#owned-profile-description", HTMLTextAreaElement.prototype, saved.description + "x"));
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    await submitProfile();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET"]);
    expect(name.maxLength).toBeGreaterThanOrEqual(saved.name.length);
    expect(description.maxLength).toBeGreaterThanOrEqual(saved.description.length);
    await act(async () => {
      type("#owned-profile-name", HTMLInputElement.prototype, saved.name);
      type("#owned-profile-description", HTMLTextAreaElement.prototype, saved.description);
    });
    await submitProfile();
    await vi.waitFor(() => expect(host).toHaveTextContent("Fiche enregistrée."));
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      name: saved.name, description: saved.description, expected: { name: initial.name, description: null },
    }, expect.any(AbortSignal));
  });

  it.each(["  Description héritée\n ", "é".repeat(2001)])("garde la description héritée en renommant la fiche (%#)", async description => {
    const initial = { id: place, name: "Marché", description };
    const saved = { ...initial, name: "Nouvelle enseigne" };
    api.mockResolvedValueOnce(initial).mockResolvedValueOnce(saved);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => type("#owned-profile-name", HTMLInputElement.prototype, saved.name));
    await submitProfile();

    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      name: saved.name, description, expected: { name: initial.name, description },
    }, expect.any(AbortSignal));
    expect(onSave).toHaveBeenCalledExactlyOnceWith(saved);
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT"]);
  });

  it.each(["  Marché du quartier  ", "É".repeat(513)])(
    "préserve le nom hérité lorsque seule la description change (%#)", async name => {
      const initial = { id: place, name, description: null };
      const saved = { ...initial, description: "Nouvelle description." };
      api.mockResolvedValueOnce(initial).mockResolvedValueOnce(saved);
      const onSave = vi.fn();
      await mount(onSave);
      await act(async () => type("#owned-profile-description", HTMLTextAreaElement.prototype, "  Nouvelle description.  "));
      await submitProfile();

      expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
        description: saved.description, expected: { name, description: null },
      }, expect.any(AbortSignal));
      expect(onSave).toHaveBeenCalledExactlyOnceWith(saved);
      expect(host.querySelector("#owned-profile-name")).toHaveValue(name);
      expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT"]);
    },
  );

  it("garde le brouillon si le nom hérité ne peut pas être préservé par l’ancienne API", async () => {
    const initial = { id: place, name: " Marché du quartier ", description: null };
    api.mockResolvedValueOnce(initial).mockRejectedValueOnce(new QmapsRequestError(400, "Champ invalide: name"));
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => type("#owned-profile-description", HTMLTextAreaElement.prototype, "Brouillon de description."));
    await submitProfile();

    expect(host.querySelector("#owned-profile-name")).toHaveValue(initial.name);
    expect(host.querySelector("#owned-profile-description")).toHaveValue("Brouillon de description.");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Cette version ne peut pas conserver le nom actuel. Votre brouillon est conservé.");
    expect(onSave).not.toHaveBeenCalled();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT"]);
  });

  it("ne confirme pas un reçu ou une relecture qui remplace une description NULL par une chaîne vide", async () => {
    const initial = { id: place, name: "Marché", description: null };
    const changed = { ...initial, name: "Nouvelle enseigne", description: "" };
    api.mockResolvedValueOnce(initial).mockResolvedValueOnce(changed).mockResolvedValueOnce(changed);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => type("#owned-profile-name", HTMLInputElement.prototype, changed.name));
    await submitProfile();

    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      name: changed.name, description: "", expected: { name: initial.name, description: null },
    }, expect.any(AbortSignal));
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET"]);
    expect(onSave).not.toHaveBeenCalled();
    expect(host).not.toHaveTextContent("Fiche enregistrée.");
  });

  it.each([null, "", " Ancienne description "])("saves valid changes plus the exact reviewed description (%j)", async description => {
    const initial = { id: place, name: " Marché ", description };
    const saved = { id: place, name: "Marché quartier", description: "Marché de quartier." };
    api.mockResolvedValueOnce(initial).mockResolvedValueOnce(saved);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => {
      type("#owned-profile-name", HTMLInputElement.prototype, " Marché quartier ");
      type("#owned-profile-description", HTMLTextAreaElement.prototype, "Marché de quartier.");
    });
    await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(host).toHaveTextContent("Fiche enregistrée."));
    expect(api).toHaveBeenNthCalledWith(1, endpoint, "GET", undefined, expect.any(AbortSignal));
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      name: saved.name, description: saved.description,
      expected: { name: initial.name, description: initial.description },
    }, expect.any(AbortSignal));
    expect(onSave).toHaveBeenCalledWith(saved);
  });

  it.each([
    [401, "Connexion requise"],
    [409, "Session modifiée"],
  ] as const)("vérifie le compte avant de reprendre la première lecture refusée (%i)", async (code, message) => {
    const profile = { id: place, name: "Marché du quartier", description: null };
    const onSave = vi.fn();
    api.mockRejectedValueOnce(new QmapsRequestError(code, message))
      .mockRejectedValueOnce(new QmapsRequestError(401, "Connexion requise"))
      .mockResolvedValueOnce({ id: viewer }).mockResolvedValueOnce(profile);
    await mount(onSave, false);
    await vi.waitFor(() => expect(host).toHaveTextContent("Vérifiez votre connexion avant de relire la fiche."));
    await act(async () => client.refetchQueries({ queryKey: ["qmaps-owned-place-profile", viewer, place] }));
    await vi.waitFor(() => expect(host.querySelector("button")).toBeEnabled());
    expect(api).toHaveBeenCalledTimes(1);
    await profileButton("Vérifier ma connexion");
    await vi.waitFor(() => expect(host).toHaveTextContent("Reconnectez-vous au compte"));
    expect(host.querySelector("form")).toBeNull();
    await profileButton("Vérifier ma connexion");
    await vi.waitFor(() => expect(host.querySelector("#owned-profile-name")).toHaveValue(profile.name));
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([
      [endpoint, "GET"], ["me", "GET"], ["me", "GET"], [endpoint, "GET"],
    ]);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("ne relit pas le profil après un changement de compte pendant la première lecture", async () => {
    api.mockRejectedValueOnce(new QmapsRequestError(409, "Session modifiée")).mockResolvedValueOnce({ id: "other" });
    await mount(undefined, false);
    await vi.waitFor(() => expect(host.querySelector("button")).toHaveTextContent("Vérifier ma connexion"));
    await profileButton("Vérifier ma connexion");
    await vi.waitFor(() => expect(host).toHaveTextContent("Le compte a changé."));
    expect(host.querySelector("form,button")).toBeNull();
    expect(api.mock.calls.map(([path]) => path)).toEqual([endpoint, "me"]);
  });

  it("limite la durée de vérification du compte et permet une nouvelle tentative", async () => {
    vi.useFakeTimers();
    api.mockRejectedValueOnce(new QmapsRequestError(401, "Connexion requise"))
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce({ id: viewer })
      .mockResolvedValueOnce({ id: place, name: "Atelier", description: null });
    await mount(undefined, false);
    await act(async () => vi.advanceTimersByTimeAsync(10));
    await profileButton("Vérifier ma connexion");
    expect(host.querySelector("button")).toBeDisabled();
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(api.mock.calls[1][3]?.aborted).toBe(true);
    expect(host).toHaveTextContent("Impossible de vérifier la session.");
    await profileButton("Vérifier ma connexion");
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(host.querySelector("#owned-profile-name")).toHaveValue("Atelier");
    expect(api.mock.calls.map(([path]) => path)).toEqual([endpoint, "me", "me", endpoint]);
  });

  it("annule la vérification initiale si une autre fiche est sélectionnée", async () => {
    let finish!: (reply: unknown) => void;
    const next = { id: "a1000000-0000-4000-8000-000000000003", name: "Seconde fiche", description: null };
    api.mockRejectedValueOnce(new QmapsRequestError(401, "Connexion requise"))
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(next);
    await mount(undefined, false);
    await vi.waitFor(() => expect(host.querySelector("button")).toBeEnabled());
    await profileButton("Vérifier ma connexion");
    await act(async () => root.render(<QueryClientProvider client={client}>
      <OwnedPlaceProfile place={next.id} viewer={viewer} />
    </QueryClientProvider>));
    await vi.waitFor(() => expect(host.querySelector("#owned-profile-name")).toHaveValue(next.name));
    expect(api.mock.calls[1][3]?.aborted).toBe(true);
    await act(async () => finish({ id: viewer }));
    expect(api.mock.calls.map(([path]) => path)).toEqual([endpoint, "me", `places/${next.id}/profile?account=${viewer}`]);
    expect(host.querySelector("#owned-profile-name")).toHaveValue(next.name);
  });

  it.each([403, 404, 409])("ne confond pas le refus de la fiche (%i) avec un refus de session", async code => {
    api.mockRejectedValueOnce(new QmapsRequestError(code, "Fiche indisponible"));
    await mount(undefined, false);
    await vi.waitFor(() => expect(host).not.toHaveTextContent("Chargement"));
    expect(host.querySelector("form,button")).toBeNull();
    expect(api).toHaveBeenCalledTimes(1);
  });

  it.each(["unavailable", "incorrect listing"])("retries the initial profile read when %s", async scenario => {
    const profile = { id: place, name: "Marché", description: null };
    if (scenario === "unavailable") api.mockRejectedValueOnce(new QmapsRequestError(503, "Service indisponible"));
    else api.mockResolvedValueOnce({ ...profile, id: viewer, name: "Autre commerce" });
    api.mockResolvedValueOnce(profile);
    await mount(undefined, false);
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger le formulaire de modification."));
    expect(host.querySelector("form")).toBeNull();

    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer");
    expect(retry).toBeEnabled();
    await act(async () => retry?.click());
    await vi.waitFor(() => expect(host.querySelector("#owned-profile-name")).toHaveValue(profile.name));
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "GET"]);
  });

  it.each([
    undefined,
    { id: viewer, name: "Nouvelle enseigne", description: null },
    { id: place, name: "Ancienne enseigne", description: null },
    { id: place, name: "Nouvelle enseigne" },
  ])("keeps the local draft and cache unchanged on an unconfirmed write (%j)", async reply => {
    const initial = { id: place, name: "Ancienne enseigne", description: null };
    api.mockResolvedValueOnce(initial).mockResolvedValueOnce(reply).mockResolvedValueOnce(initial);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => type("#owned-profile-name", HTMLInputElement.prototype, "Nouvelle enseigne"));
    await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Les modifications n’ont pas été confirmées."));
    expect(host.querySelector("#owned-profile-name")).toHaveValue("Nouvelle enseigne");
    expect(onSave).not.toHaveBeenCalled();
    expect(client.getQueryData(["qmaps-owned-place-profile", viewer, place])).toEqual(initial);
    expect(api).toHaveBeenNthCalledWith(3, endpoint, "GET", undefined, expect.any(AbortSignal));
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET"]);
    expect(host.querySelector("button[type=submit]")).toBeEnabled();
  });

  it.each(["503", "réseau", "reçu sans corps", "reçu d’une autre fiche"])(
    "confirme une écriture ambiguë par un GET exact qui retrouve la fiche enregistrée (%s)", async failure => {
      const initial = { id: place, name: "Marché", description: "À effacer" };
      const saved = { id: place, name: "Nouvelle enseigne", description: null };
      api.mockResolvedValueOnce(initial);
      if (failure === "503") api.mockRejectedValueOnce(new QmapsRequestError(503, "Réponse temporairement indisponible"));
      else if (failure === "réseau") api.mockRejectedValueOnce(new TypeError("Connexion interrompue"));
      else if (failure === "reçu sans corps") api.mockResolvedValueOnce(undefined);
      else api.mockResolvedValueOnce({ ...saved, id: viewer });
      api.mockResolvedValueOnce(saved);
      const onSave = vi.fn();
      await mount(onSave);
      await act(async () => {
        type("#owned-profile-name", HTMLInputElement.prototype, ` ${saved.name} `);
        type("#owned-profile-description", HTMLTextAreaElement.prototype, "  ");
      });
      await submitProfile();

      await vi.waitFor(() => expect(onSave).toHaveBeenCalledExactlyOnceWith(saved));
      expect(host.querySelector('[role="alert"]')).toBeNull();
      expect(host.querySelector("#owned-profile-name")).toHaveValue(saved.name);
      expect(host.querySelector("#owned-profile-description")).toHaveValue("");
      expect(host.querySelector("button[type=submit]")).toBeDisabled();
      expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
        name: saved.name, description: "",
        expected: { name: initial.name, description: initial.description },
      }, expect.any(AbortSignal));
      expect(api).toHaveBeenNthCalledWith(3, endpoint, "GET", undefined, expect.any(AbortSignal));
      await submitProfile();
      expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([
        [endpoint, "GET"], [endpoint, "PUT"], [endpoint, "GET"],
      ]);
      expect(onSave).toHaveBeenCalledTimes(1);
    },
  );

  it("affiche immédiatement la fiche confirmée sans attendre l’observateur du cache", async () => {
    const initial = { id: place, name: "Marché", description: "À remplacer" };
    const saved = { id: place, name: "Marché du quartier", description: "Nouvelle description" };
    const newer = { id: place, name: "Marché rénové", description: "Modification ultérieure" };
    api.mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new QmapsRequestError(503, "Réponse temporairement indisponible"))
      .mockResolvedValueOnce(saved)
      .mockResolvedValueOnce(newer);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => {
      type("#owned-profile-name", HTMLInputElement.prototype, ` ${saved.name} `);
      type("#owned-profile-description", HTMLTextAreaElement.prototype, ` ${saved.description} `);
    });

    const scheduled: (() => void)[] = [];
    notifyManager.setScheduler(callback => { scheduled.push(callback); });
    try {
      await submitProfile();
      expect(onSave).toHaveBeenCalledExactlyOnceWith(saved);
      expect(scheduled.length).toBeGreaterThan(0);
      expect(host).toHaveTextContent("Fiche enregistrée.");
      expect(host.querySelector("#owned-profile-name")).toHaveValue(saved.name);
      expect(host.querySelector("#owned-profile-description")).toHaveValue(saved.description);
      expect(host.querySelector('[role="alert"]')).toBeNull();
      expect(host.querySelector("button[type=submit]")).toBeDisabled();
      expect([...host.querySelectorAll("button")].some(button => button.textContent === "Réessayer")).toBe(false);
    } finally {
      notifyManager.setScheduler(callback => setTimeout(callback, 0));
      await act(async () => { scheduled.splice(0).forEach(callback => callback()); });
    }

    const queryKey = ["qmaps-owned-place-profile", viewer, place];
    await act(async () => client.refetchQueries({ queryKey, exact: true }));
    await vi.waitFor(() => expect(host.querySelector("#owned-profile-name")).toHaveValue(newer.name));
    expect(host.querySelector("#owned-profile-description")).toHaveValue(newer.description);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([
      [endpoint, "GET"], [endpoint, "PUT"], [endpoint, "GET"], [endpoint, "GET"],
    ]);
  });

  it("garde une écriture ambiguë en attente si le GET échoue et ne relance que la lecture", async () => {
    const initial = { id: place, name: "Marché", description: null };
    const saved = { id: place, name: "Nouvelle enseigne", description: null };
    api.mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new QmapsRequestError(503, "Réponse temporairement indisponible"))
      .mockRejectedValueOnce(new QmapsRequestError(503, "Lecture temporairement indisponible"))
      .mockResolvedValueOnce(saved);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => type("#owned-profile-name", HTMLInputElement.prototype, saved.name));
    await submitProfile();

    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de revérifier la fiche."));
    expect(host.querySelector("#owned-profile-name")).toHaveValue(saved.name);
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();
    await submitProfile();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET"]);

    await profileButton("Réessayer");
    await vi.waitFor(() => expect(host.querySelector('[role="status"]')).toHaveTextContent("Fiche enregistrée."));
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(onSave).toHaveBeenCalledExactlyOnceWith(saved);
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    expect(api).toHaveBeenNthCalledWith(4, endpoint, "GET", undefined, expect.any(AbortSignal));
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([
      [endpoint, "GET"], [endpoint, "PUT"], [endpoint, "GET"], [endpoint, "GET"],
    ]);
  });

  it("préserve le conflit existant si le GET de vérification retrouve une autre modification", async () => {
    const initial = { id: place, name: "Marché", description: null };
    const sameNameDifferentText = { id: place, name: "Nouvelle enseigne", description: "Une description différente." };
    api.mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new QmapsRequestError(503, "Réponse temporairement indisponible"))
      .mockResolvedValueOnce(sameNameDifferentText);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => {
      type("#owned-profile-name", HTMLInputElement.prototype, sameNameDifferentText.name);
      type("#owned-profile-description", HTMLTextAreaElement.prototype, "Brouillon à conserver.");
    });
    await submitProfile();

    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("La fiche a changé pendant votre modification."));
    expect(host.querySelector("#owned-profile-description")).toHaveValue("Brouillon à conserver.");
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();
    await profileButton("Charger la version actuelle");
    expect(host.querySelector("#owned-profile-description")).toHaveValue(sameNameDifferentText.description);
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET"]);
  });

  it.each([400, 403])("ne relit pas une écriture explicitement refusée (%s)", async code => {
    const initial = { id: place, name: "Marché", description: null };
    api.mockResolvedValueOnce(initial).mockRejectedValueOnce(new QmapsRequestError(code, "Modification refusée"));
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => type("#owned-profile-name", HTMLInputElement.prototype, "Nouvelle enseigne"));
    await submitProfile();
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Modification refusée"));
    expect(host.querySelector("#owned-profile-name")).toHaveValue("Nouvelle enseigne");
    expect(onSave).not.toHaveBeenCalled();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT"]);
  });

  it("ne convertit jamais le refus CAS explicite en succès, même si le GET retrouve les champs voulus", async () => {
    const initial = { id: place, name: "Marché", description: null };
    const saved = { id: place, name: "Nouvelle enseigne", description: null };
    api.mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(writeConflict())
      .mockResolvedValueOnce(saved);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => type("#owned-profile-name", HTMLInputElement.prototype, ` ${saved.name} `));
    await submitProfile();
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("La fiche a changé pendant votre modification."));
    expect(onSave).not.toHaveBeenCalled();
    expect(host.querySelector("#owned-profile-name")).toHaveValue(` ${saved.name} `);
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET"]);
  });

  it("does not repeat a PUT when two submits arrive before React renders", async () => {
    let finish!: (profile: { id: string; name: string; description: null }) => void;
    const writing = new Promise(resolve => { finish = resolve; });
    const saved = { id: place, name: "Nouvelle enseigne", description: null };
    api.mockResolvedValueOnce({ ...saved, name: "Marché" }).mockReturnValue(writing);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => type("#owned-profile-name", HTMLInputElement.prototype, saved.name));
    const submit = () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(async () => { submit(); submit(); });
    await act(async () => finish(saved));
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT"]);
    expect(onSave).toHaveBeenCalledExactlyOnceWith(saved);
    await vi.waitFor(() => expect(host).toHaveTextContent("Fiche enregistrée."));
  });

  it("shows the newly verified profile when the merchant has not edited the form", async () => {
    const first = { id: place, name: "Marché", description: null };
    const current = { id: place, name: "Marché rénové", description: "Texte récent." };
    api.mockResolvedValueOnce(first).mockResolvedValueOnce(current);
    await mount();

    await act(async () => client.refetchQueries({ queryKey: ["qmaps-owned-place-profile", viewer, place], exact: true }));

    await vi.waitFor(() => expect(host.querySelector<HTMLInputElement>("#owned-profile-name")?.value).toBe(current.name));
    expect(host.querySelector<HTMLTextAreaElement>("#owned-profile-description")?.value).toBe(current.description);
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(api).toHaveBeenCalledTimes(2);
  });

  it("preserves a local draft but will not submit over a changed verified profile", async () => {
    const first = { id: place, name: "Marché", description: null };
    const current = { id: place, name: "Marché rénové", description: "Texte récent." };
    const saved = { ...current, description: "Nouveau texte relu." };
    api.mockResolvedValueOnce(first).mockResolvedValueOnce(current).mockResolvedValueOnce(saved);
    await mount();
    await act(async () => type("#owned-profile-description", HTMLTextAreaElement.prototype, "Brouillon local."));

    await act(async () => client.refetchQueries({ queryKey: ["qmaps-owned-place-profile", viewer, place], exact: true }));

    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("La fiche a changé pendant votre modification."));
    expect(host.querySelector<HTMLTextAreaElement>("#owned-profile-description")?.value).toBe("Brouillon local.");
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(api).toHaveBeenCalledTimes(2);

    const loadCurrent = [...host.querySelectorAll("button")].find(b => b.textContent === "Charger la version actuelle")!;
    await act(async () => loadCurrent.click());
    expect(host.querySelector('[role="alert"]')).toBeNull();
    await vi.waitFor(() => expect(host.querySelector<HTMLInputElement>("#owned-profile-name")?.value).toBe(current.name));
    expect(host.querySelector<HTMLTextAreaElement>("#owned-profile-description")?.value).toBe(current.description);
    await act(async () => type("#owned-profile-description", HTMLTextAreaElement.prototype, saved.description));
    await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(api).toHaveBeenNthCalledWith(3, endpoint, "PUT", {
      name: current.name, description: saved.description,
      expected: { name: current.name, description: current.description },
    }, expect.any(AbortSignal));
    expect(host).toHaveTextContent("Fiche enregistrée.");
    expect(client.getQueryData(["qmaps-owned-place-profile", viewer, place])).toEqual(saved);
  });

  it("keeps a local draft after a transient recheck error and enables save only after retry", async () => {
    const profile = { id: place, name: "Marché", description: null };
    api.mockResolvedValueOnce(profile)
      .mockRejectedValueOnce(new QmapsRequestError(503, "Service indisponible"))
      .mockResolvedValueOnce(profile);
    await mount();
    await act(async () => type("#owned-profile-description", HTMLTextAreaElement.prototype, "Brouillon local."));

    await act(async () => client.refetchQueries({ queryKey: ["qmaps-owned-place-profile", viewer, place], exact: true }));

    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Votre brouillon est conservé."));
    expect(host.querySelector<HTMLTextAreaElement>("#owned-profile-description")?.value).toBe("Brouillon local.");
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    const retry = [...host.querySelectorAll("button")].find(b => b.textContent === "Réessayer")!;
    await act(async () => retry.click());
    await vi.waitFor(() => expect(host.querySelector("button[type=submit]")).toBeEnabled());
    expect(host.querySelector<HTMLTextAreaElement>("#owned-profile-description")?.value).toBe("Brouillon local.");
    expect(api).toHaveBeenCalledTimes(3);
  });

  it.each([
    { code: 401, message: "Session expirée", sameAccount: true },
    { code: 409, message: "Session modifiée", sameAccount: false },
  ])("masque le brouillon du profil après un refus de session à l’écriture ($code)", async ({ code, message, sameAccount }) => {
    const initial = { id: place, name: "Marché", description: null };
    const other = "c1000000-0000-4000-8000-000000000003";
    api.mockResolvedValueOnce(initial).mockRejectedValueOnce(new QmapsRequestError(code, message))
      .mockResolvedValueOnce({ id: sameAccount ? viewer : other });
    if (sameAccount) api.mockRejectedValueOnce(new QmapsRequestError(503, "Lecture indisponible"))
      .mockResolvedValueOnce({ id: viewer }).mockResolvedValueOnce(initial);
    const onSave = vi.fn();
    const calls = () => api.mock.calls.map(([path, method]) => [path, method]);
    const firstAttempt = [[endpoint, "GET"], [endpoint, "PUT"]];

    await mount(onSave);
    await act(async () => type("#owned-profile-name", HTMLInputElement.prototype, "Nouvelle enseigne"));
    await submitProfile();
    await vi.waitFor(() => expect(host).toHaveTextContent("Vérifiez votre connexion avant de relire la fiche. Votre brouillon est conservé."));
    expect(host.querySelector("form")).toBeNull();
    await act(async () => client.refetchQueries({ queryKey: ["qmaps-owned-place-profile", viewer, place], exact: true }));
    expect(calls()).toEqual(firstAttempt);

    await profileButton("Vérifier ma connexion");
    if (sameAccount) {
      await vi.waitFor(() => expect(calls()).toEqual([...firstAttempt, ["me", "GET"], [endpoint, "GET"]]));
      expect(host.querySelector("form")).toBeNull();
      await act(async () => client.refetchQueries({ queryKey: ["qmaps-owned-place-profile", viewer, place], exact: true }));
      expect(calls()).toEqual([...firstAttempt, ["me", "GET"], [endpoint, "GET"]]);
      await profileButton("Vérifier ma connexion");
      await vi.waitFor(() => expect(host.querySelector("#owned-profile-name")).toHaveValue("Nouvelle enseigne"));
      expect(host.querySelector("button[type=submit]")).toBeEnabled();
      expect(calls()).toEqual([...firstAttempt, ["me", "GET"], [endpoint, "GET"], ["me", "GET"], [endpoint, "GET"]]);
    } else {
      await vi.waitFor(() => expect(host).toHaveTextContent("Le compte a changé. Ouvrez de nouveau la gestion de cette fiche."));
      expect(host.querySelector("form")).toBeNull();
      expect(host).not.toHaveTextContent("Vérifier ma connexion");
      expect(calls()).toEqual([...firstAttempt, ["me", "GET"]]);
    }
    expect(onSave).not.toHaveBeenCalled();
    expect(host).not.toHaveTextContent("Fiche enregistrée.");
  });

  it("annule la lecture de récupération du profil au changement de commerce", async () => {
    const initial = { id: place, name: "Marché", description: null };
    const next = { id: "d1000000-0000-4000-8000-000000000004", name: "Autre commerce", description: null };
    const nextViewer = "c1000000-0000-4000-8000-000000000003";
    const oldKey = ["qmaps-owned-place-profile", viewer, place];
    let finishRead!: (value: typeof initial) => void;
    api.mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new QmapsRequestError(401, "Session expirée"))
      .mockResolvedValueOnce({ id: viewer })
      .mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }))
      .mockResolvedValueOnce(next);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => type("#owned-profile-name", HTMLInputElement.prototype, "Brouillon de l’ancien commerce"));
    await submitProfile();
    await vi.waitFor(() => expect(host).toHaveTextContent("Vérifier ma connexion"));
    await profileButton("Vérifier ma connexion");
    await vi.waitFor(() => expect(api).toHaveBeenCalledTimes(4));

    await act(async () => root.render(<QueryClientProvider client={client}>
      <OwnedPlaceProfile key={`${nextViewer}:${next.id}`} place={next.id} viewer={nextViewer} onSave={onSave} />
    </QueryClientProvider>));
    await vi.waitFor(() => expect(host.querySelector("#owned-profile-name")).toHaveValue(next.name));
    expect(api.mock.calls[3][3]?.aborted).toBe(true);
    await act(async () => {
      client.setQueryData(oldKey, initial);
      finishRead({ ...initial, name: "Brouillon de l’ancien commerce" });
    });
    expect(client.getQueryData(oldKey)).toEqual(initial);
    expect(host.querySelector("#owned-profile-name")).toHaveValue(next.name);
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([
      [endpoint, "GET"], [endpoint, "PUT"], ["me", "GET"], [endpoint, "GET"],
      [`places/${next.id}/profile?account=${nextViewer}`, "GET"],
    ]);
    expect(onSave).not.toHaveBeenCalled();
  });

  it.each([
    { code: 401, message: "Session expirée", identity: "guest then owner", committed: true },
    { code: 409, message: "Session modifiée", identity: "unavailable then owner", committed: false },
    { code: 409, message: "Session modifiée", identity: "other", committed: false },
  ])("recovers a profile receipt when its read returns $code ($identity)", async ({ code, message, identity, committed }) => {
    const initial = { id: place, name: "Marché", description: null };
    const attempted = { ...initial, description: "Brouillon exact de recette." };
    const onSave = vi.fn();
    const other = "c1000000-0000-4000-8000-000000000003";
    api.mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new QmapsRequestError(503, "Réponse perdue"))
      .mockRejectedValueOnce(new QmapsRequestError(code, message));
    if (identity === "guest then owner") api.mockRejectedValueOnce(new QmapsRequestError(401, "Connexion requise"));
    if (identity === "unavailable then owner") api.mockRejectedValueOnce(new QmapsRequestError(503, "Lecture indisponible"));
    api.mockResolvedValueOnce({ id: identity === "other" ? other : viewer });
    if (identity !== "other") api.mockResolvedValueOnce(committed ? attempted : initial);
    const calls = () => api.mock.calls.map(([path, method]) => [path, method]);
    const firstAttempt = [[endpoint, "GET"], [endpoint, "PUT"], [endpoint, "GET"]];

    await mount(onSave);
    await act(async () => type("#owned-profile-description", HTMLTextAreaElement.prototype, attempted.description));
    await submitProfile();
    await vi.waitFor(() => expect(host).toHaveTextContent("Vérifiez votre connexion avant de relire la fiche. Votre brouillon est conservé."));
    expect(host.querySelector("form")).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
    expect(calls()).toEqual(firstAttempt);
    await act(async () => client.refetchQueries({ queryKey: ["qmaps-owned-place-profile", viewer, place], exact: true }));
    expect(calls()).toEqual(firstAttempt);

    await profileButton("Vérifier ma connexion");
    if (identity !== "other") {
      await vi.waitFor(() => expect(host).toHaveTextContent(identity === "guest then owner"
        ? "Reconnectez-vous au compte qui gère cette fiche, puis vérifiez votre connexion."
        : "Impossible de vérifier la session."));
      expect(host.querySelector("form")).toBeNull();
      expect(calls()).toEqual([...firstAttempt, ["me", "GET"]]);
      await profileButton("Vérifier ma connexion");
      await vi.waitFor(() => expect(host.querySelector("#owned-profile-description")).toHaveValue(attempted.description));
      expect(calls()).toEqual([...firstAttempt, ["me", "GET"], ["me", "GET"], [endpoint, "GET"]]);
      if (committed) {
        expect(host).toHaveTextContent("Fiche enregistrée.");
        expect(onSave).toHaveBeenCalledExactlyOnceWith(attempted);
      } else {
        expect(host).toHaveTextContent("Les modifications n’ont pas été confirmées. Votre brouillon est conservé.");
        expect(onSave).not.toHaveBeenCalled();
      }
    } else {
      await vi.waitFor(() => expect(host).toHaveTextContent("Le compte a changé. Ouvrez de nouveau la gestion de cette fiche."));
      expect(host.querySelector("form")).toBeNull();
      expect([...host.querySelectorAll("button")].some(button => button.textContent === "Vérifier ma connexion")).toBe(false);
      expect(onSave).not.toHaveBeenCalled();
      expect(calls()).toEqual([...firstAttempt, ["me", "GET"]]);
    }
  });

  it("does not offer session recovery for an ownership refusal reading a profile receipt", async () => {
    const initial = { id: place, name: "Marché", description: null };
    api.mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new QmapsRequestError(503, "Réponse perdue"))
      .mockRejectedValueOnce(new QmapsRequestError(403, "Accès refusé"));
    await mount();
    await act(async () => type("#owned-profile-name", HTMLInputElement.prototype, "Nouvelle enseigne"));
    await submitProfile();
    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de charger le formulaire de modification."));
    expect(host.querySelector("form")).toBeNull();
    expect(host).not.toHaveTextContent("Vérifier ma connexion");
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET"]);
  });

  it("relit la même fiche après le conflit d’édition sans rejouer le PUT ou perdre le brouillon", async () => {
    const initial = { id: place, name: "Marché", description: null };
    const current = { id: place, name: "Marché rénové", description: "Description enregistrée ailleurs." };
    api.mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(writeConflict())
      .mockResolvedValueOnce(current);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => type("#owned-profile-description", HTMLTextAreaElement.prototype, "Brouillon à conserver."));
    await submitProfile();

    await vi.waitFor(() => expect(api).toHaveBeenNthCalledWith(3, endpoint, "GET", undefined, expect.any(AbortSignal)));
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("La fiche a changé pendant votre modification."));
    expect(host.querySelector("#owned-profile-description")).toHaveValue("Brouillon à conserver.");
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    await submitProfile();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET"]);
    expect(onSave).not.toHaveBeenCalled();

    await profileButton("Charger la version actuelle");
    expect(host.querySelector("#owned-profile-name")).toHaveValue(current.name);
    expect(host.querySelector("#owned-profile-description")).toHaveValue(current.description);
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    expect(api).toHaveBeenCalledTimes(3);
  });

  it("bloque toute nouvelle écriture après une relecture en échec et relance seulement le GET demandé", async () => {
    const initial = { id: place, name: "Marché", description: "" };
    const current = { id: place, name: "Marché rénové", description: null };
    api.mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(writeConflict())
      .mockRejectedValueOnce(new QmapsRequestError(503, "Service indisponible"))
      .mockResolvedValueOnce(current);
    await mount();
    await act(async () => type("#owned-profile-description", HTMLTextAreaElement.prototype, "Brouillon à conserver."));
    await submitProfile();

    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de revérifier la fiche."));
    expect(host.querySelector("#owned-profile-description")).toHaveValue("Brouillon à conserver.");
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    await submitProfile();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET"]);

    await profileButton("Réessayer");
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("La fiche a changé pendant votre modification."));
    expect(host.querySelector("#owned-profile-description")).toHaveValue("Brouillon à conserver.");
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    expect(api).toHaveBeenNthCalledWith(4, endpoint, "GET", undefined, expect.any(AbortSignal));
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([
      [endpoint, "GET"], [endpoint, "PUT"], [endpoint, "GET"], [endpoint, "GET"],
    ]);
  });
});
