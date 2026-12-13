import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceContact from "@/components/account/OwnedPlaceContact";
import { businessWebsite } from "@/lib/businessWebsite";
import { ownedApi, QmapsRequestError } from "@/lib/ownedApi";

vi.mock("@/lib/ownedApi", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/ownedApi")>(),
  ownedApi: vi.fn(),
}));

const api = vi.mocked(ownedApi);
const place = "a2000000-0000-4000-8000-000000000001";
const viewer = "b2000000-0000-4000-8000-000000000002";
const endpoint = `places/${place}/contact?account=${viewer}`;

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function mount(onSave?: Parameters<typeof OwnedPlaceContact>[0]["onSave"]) {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <OwnedPlaceContact place={place} viewer={viewer} onSave={onSave} />
  </QueryClientProvider>));
  await vi.waitFor(() => expect(host.querySelector("form")).not.toBeNull());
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

function type(selector: string, value: string) {
  const input = host.querySelector(selector)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function submitContact() {
  await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

describe("coordonnées dans Mon commerce", () => {
  it("enregistre un téléphone taillé et un site normalisé avec la version attendue", async () => {
    const initial = { id: place, phone: null, website: null };
    const saved = { id: place, phone: "514 555-0123", website: "https://exemple.ca/" };
    api.mockResolvedValueOnce(initial).mockResolvedValueOnce(saved);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => {
      type("#owned-contact-phone", " 514 555-0123 ");
      type("#owned-contact-website", "exemple.ca");
    });
    await submitContact();
    await vi.waitFor(() => expect(host).toHaveTextContent("Coordonnées enregistrées."));
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      phone: saved.phone, website: saved.website, expected: { phone: null, website: null },
    });
    expect(onSave).toHaveBeenCalledExactlyOnceWith(saved);
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT"]);
  });

  it("préserve verbatim un téléphone hérité hors limites quand seul le site change", async () => {
    const legacyPhone = "  Ancien numéro hérité bien au-delà de la limite actuelle de quarante  ";
    const initial = { id: place, phone: legacyPhone, website: null };
    const saved = { ...initial, website: "https://exemple.ca/" };
    api.mockResolvedValueOnce(initial).mockResolvedValueOnce(saved);
    await mount();
    await act(async () => type("#owned-contact-website", "https://exemple.ca/"));
    await submitContact();
    await vi.waitFor(() => expect(host).toHaveTextContent("Coordonnées enregistrées."));
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      phone: legacyPhone, website: saved.website, expected: { phone: legacyPhone, website: null },
    });
    expect(host.querySelector("#owned-contact-phone")).toHaveValue(legacyPhone);
  });

  it("resoumet verbatim le site encodé par Classic lorsque seul le téléphone change", async () => {
    const website = businessWebsite("https://commerce.example.invalid/catalogue?q=" + "河".repeat(600));
    expect(website?.length).toBeGreaterThan(4096);
    const initial = { id: place, phone: null, website };
    const saved = { ...initial, phone: "514 555-0123" };
    api.mockResolvedValueOnce(initial).mockResolvedValueOnce(saved);
    await mount();
    await act(async () => type("#owned-contact-phone", saved.phone));
    await submitContact();
    await vi.waitFor(() => expect(host).toHaveTextContent("Coordonnées enregistrées."));
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      phone: saved.phone, website, expected: { phone: null, website },
    });
    expect(host.querySelector("#owned-contact-website")).toHaveValue(website);
  });

  it("bloque l’envoi d’un site invalide et d’un téléphone trop long", async () => {
    api.mockResolvedValueOnce({ id: place, phone: null, website: null });
    await mount();
    await act(async () => type("#owned-contact-website", "pas une adresse"));
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    expect(host.querySelector("#owned-contact-website-error")).not.toBeNull();
    await act(async () => {
      type("#owned-contact-website", "");
      type("#owned-contact-phone", "x".repeat(41));
    });
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    await submitContact();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET"]);
  });

  it("recharge après un conflit de version et conserve le brouillon", async () => {
    const initial = { id: place, phone: null, website: null };
    const concurrent = { id: place, phone: "438 555-0100", website: null };
    api.mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new QmapsRequestError(409, "La fiche a changé depuis sa lecture"))
      .mockResolvedValueOnce(concurrent);
    await mount();
    await act(async () => type("#owned-contact-phone", "514 555-0123"));
    await submitContact();
    await vi.waitFor(() => expect(host).toHaveTextContent("Les coordonnées ont changé pendant votre modification."));
    expect(host.querySelector("#owned-contact-phone")).toHaveValue("514 555-0123");
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET"]);
  });

  it("relit après une réponse perdue et ne confirme que le résultat réellement enregistré", async () => {
    const initial = { id: place, phone: null, website: null };
    const saved = { id: place, phone: "514 555-0123", website: null };
    api.mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new QmapsRequestError(503, "Service indisponible"))
      .mockResolvedValueOnce(saved);
    await mount();
    await act(async () => type("#owned-contact-phone", "514 555-0123"));
    await submitContact();
    await vi.waitFor(() => expect(host).toHaveTextContent("Coordonnées enregistrées."));
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET"]);
  });
});
