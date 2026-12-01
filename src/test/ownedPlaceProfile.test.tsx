import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceProfile from "@/components/account/OwnedPlaceProfile";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

vi.mock("@/lib/ownedApi", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/ownedApi")>(),
  ownedApi: vi.fn(),
}));

const api = vi.mocked(ownedApi);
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
    });
    expect(onSave).toHaveBeenCalledWith(saved);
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
    api.mockResolvedValueOnce(initial).mockResolvedValueOnce(reply);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => type("#owned-profile-name", HTMLInputElement.prototype, "Nouvelle enseigne"));
    await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Les modifications n’ont pas été confirmées."));
    expect(host.querySelector("#owned-profile-name")).toHaveValue("Nouvelle enseigne");
    expect(onSave).not.toHaveBeenCalled();
    expect(client.getQueryData(["qmaps-owned-place-profile", viewer, place])).toEqual(initial);
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT"]);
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
    });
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

  it("does not treat a session change as a successful edit", async () => {
    api.mockResolvedValueOnce({ id: place, name: "Marché", description: null })
      .mockRejectedValueOnce(new QmapsRequestError(409, "Session modifiée"));
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => type("#owned-profile-name", HTMLInputElement.prototype, "Nouvelle enseigne"));
    await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Session modifiée"));
    expect(onSave).not.toHaveBeenCalled();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT"]);
    expect(host.querySelector("#owned-profile-name")).toHaveValue("Nouvelle enseigne");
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
