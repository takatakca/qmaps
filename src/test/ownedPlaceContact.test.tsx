import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceContact from "@/components/account/OwnedPlaceContact";
import { businessWebsite } from "@/lib/businessWebsite";
import { QmapsRequestError } from "@/lib/ownedApi";

const api = vi.fn<(path: string, method: string, body: unknown, signal?: AbortSignal) => Promise<unknown>>();
const place = "a2000000-0000-4000-8000-000000000001";
const viewer = "b2000000-0000-4000-8000-000000000002";
const endpoint = `places/${place}/contact?account=${viewer}`;

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function render(onSave?: Parameters<typeof OwnedPlaceContact>[0]["onSave"]) {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <OwnedPlaceContact place={place} viewer={viewer} onSave={onSave} />
  </QueryClientProvider>));
}

async function mount(onSave?: Parameters<typeof OwnedPlaceContact>[0]["onSave"]) {
  await render(onSave);
  await vi.waitFor(() => expect(host.querySelector("form")).not.toBeNull());
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (url: string, request: RequestInit) => {
    const route = url.replace(/^\/api\/v1\/browser\//, "");
    const body = typeof request.body === "string" ? JSON.parse(request.body) : undefined;
    try {
      return Response.json(await api(route, request.method ?? "GET", body, request.signal ?? undefined));
    } catch (error) {
      if (error instanceof QmapsRequestError) return Response.json({ error: error.message, code: error.code }, { status: error.status });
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

function type(selector: string, value: string) {
  const input = host.querySelector(selector)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function submitContact() {
  await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

describe("coordonnées dans Mon commerce", () => {
  it("conserve la saisie et laisse le propriétaire réessayer si le serveur confirme l’absence d’écriture", async () => {
    const initial = { id: place, phone: null, website: null };
    const saved = { ...initial, phone: "514 555-0123" };
    const onSave = vi.fn();
    api.mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new QmapsRequestError(503, "Indisponible", "contact_update_not_attempted"))
      .mockResolvedValueOnce(saved);
    await mount(onSave);
    await act(async () => type("#owned-contact-phone", saved.phone));
    await submitContact();
    expect(host).toHaveTextContent("Enregistrement indisponible. Votre brouillon est conservé.");
    expect(host.querySelector("#owned-contact-phone")).toHaveValue(saved.phone);
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT"]);
    expect(onSave).not.toHaveBeenCalled();
    await submitContact();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "PUT"]);
    expect(api.mock.calls[2][2]).toEqual(api.mock.calls[1][2]);
    expect(onSave).toHaveBeenCalledExactlyOnceWith(saved);
  });

  it("relit la fiche si le code de non-envoi concerne une autre section", async () => {
    const initial = { id: place, phone: null, website: null };
    const saved = { ...initial, phone: "514 555-0123" };
    const onSave = vi.fn();
    api.mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new QmapsRequestError(503, "Indisponible", "address_update_not_attempted"))
      .mockResolvedValueOnce(saved);
    await mount(onSave);
    await act(async () => type("#owned-contact-phone", saved.phone));
    await submitContact();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET"]);
    expect(onSave).toHaveBeenCalledExactlyOnceWith(saved);
  });

  it("reprend le même GET après une lecture d’ouverture suspendue", async () => {
    vi.useFakeTimers();
    const initial = { id: place, phone: "514 555-0123", website: null };
    api.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce(initial);
    await render();
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Impossible de charger le formulaire des coordonnées.");
    expect(api.mock.calls[0][3]?.aborted).toBe(true);
    await act(async () => host.querySelector("button")!.click());
    await vi.waitFor(() => expect(host.querySelector("#owned-contact-phone")).toHaveValue(initial.phone));
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([[endpoint, "GET"], [endpoint, "GET"]]);
  });

  it("relit le même commerce après un PUT suspendu et ignore sa réponse tardive", async () => {
    vi.useFakeTimers();
    const initial = { id: place, phone: null, website: null };
    const saved = { ...initial, phone: "514 555-0123" };
    let respond: ((value: unknown) => void) | undefined;
    api.mockResolvedValueOnce(initial)
      .mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }))
      .mockResolvedValueOnce(saved);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => type("#owned-contact-phone", saved.phone));
    await submitContact();
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Coordonnées enregistrées.");
    expect(api.mock.calls[1][3]?.aborted).toBe(true);
    await act(async () => respond?.(saved));
    expect(onSave).toHaveBeenCalledExactlyOnceWith(saved);
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([
      [endpoint, "GET"], [endpoint, "PUT"], [endpoint, "GET"],
    ]);
  });

  it("conserve le brouillon et réessaie uniquement la lecture de confirmation suspendue", async () => {
    vi.useFakeTimers();
    const initial = { id: place, phone: null, website: null };
    const saved = { ...initial, phone: "514 555-0123" };
    api.mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new QmapsRequestError(503, "Service indisponible"))
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce(saved);
    await mount();
    await act(async () => type("#owned-contact-phone", saved.phone));
    await submitContact();
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Impossible de revérifier les coordonnées. Votre brouillon est conservé.");
    expect(host.querySelector("#owned-contact-phone")).toHaveValue(saved.phone);
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Coordonnées enregistrées."));
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([
      [endpoint, "GET"], [endpoint, "PUT"], [endpoint, "GET"], [endpoint, "GET"],
    ]);
  });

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
    }, expect.any(AbortSignal));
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
    }, expect.any(AbortSignal));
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
    }, expect.any(AbortSignal));
    expect(host.querySelector("#owned-contact-website")).toHaveValue(website);
  });

  it("applique la limite du site après encodage avant d’envoyer les coordonnées", async () => {
    const initial = { id: place, phone: null, website: null };
    const website = "https://exemple.ca/" + "é".repeat(338) + "a";
    const normalized = new URL(website).href;
    const saved = { ...initial, website: normalized };
    expect(normalized).toHaveLength(2048);
    expect(new URL(website + "b").href).toHaveLength(2049);
    api.mockResolvedValueOnce(initial).mockImplementation(async (_path, _method, body) => {
      if ((body as { website?: string } | undefined)?.website === normalized) return saved;
      throw new QmapsRequestError(400, "Coordonnées du commerce invalides");
    });
    await mount();

    await act(async () => type("#owned-contact-website", website + "b"));
    await submitContact();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET"]);
    expect(host.querySelector("#owned-contact-website")).toHaveValue(website + "b");
    expect(host.querySelector("#owned-contact-website")).toHaveAttribute("aria-invalid", "true");
    expect(host.querySelector("#owned-contact-website-error")).toHaveTextContent("2 048 caractères après encodage");
    expect(host.querySelector("button[type=submit]")).toBeDisabled();

    await act(async () => type("#owned-contact-website", website));
    expect(host.querySelector("button[type=submit]")).toBeEnabled();
    await submitContact();
    await vi.waitFor(() => expect(host).toHaveTextContent("Coordonnées enregistrées."));
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      phone: null, website: normalized, expected: { phone: null, website: null },
    }, expect.any(AbortSignal));
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT"]);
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

  it.each([
    { code: 401, message: "Session expirée", sameAccount: false },
    { code: 409, message: "Session modifiée", sameAccount: true },
  ])("masque le brouillon des coordonnées après un refus de session à l’écriture ($code)", async ({ code, message, sameAccount }) => {
    const initial = { id: place, phone: null, website: null };
    const other = "c2000000-0000-4000-8000-000000000003";
    const current = { ...initial, phone: "514 555-0123" };
    let finishRead!: (value: typeof current) => void;
    api.mockResolvedValueOnce(initial).mockRejectedValueOnce(new QmapsRequestError(code, message))
      .mockResolvedValueOnce({ id: sameAccount ? viewer : other });
    if (sameAccount) api.mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }))
      .mockResolvedValueOnce(current);
    const onSave = vi.fn();
    const calls = () => api.mock.calls.map(([path, method]) => [path, method]);
    const firstAttempt = [[endpoint, "GET"], [endpoint, "PUT"]];
    const query = { queryKey: ["qmaps-owned-place-contact", viewer, place], exact: true };

    await mount(onSave);
    await act(async () => type("#owned-contact-phone", "514 555-0123"));
    await submitContact();
    await vi.waitFor(() => expect(host).toHaveTextContent("Vérifiez votre connexion avant de relire les coordonnées. Votre brouillon est conservé."));
    expect(host.querySelector("form")).toBeNull();
    await act(async () => client.refetchQueries(query));
    expect(calls()).toEqual(firstAttempt);

    const verify = () => [...host.querySelectorAll("button")].find(button => button.textContent === "Vérifier ma connexion")!;
    await act(async () => verify().click());
    if (sameAccount) {
      const firstVerification = [...firstAttempt, ["me", "GET"], [endpoint, "GET"]];
      await vi.waitFor(() => expect(calls()).toEqual(firstVerification));
      await act(async () => client.refetchQueries(query));
      expect(calls()).toEqual(firstVerification);
      expect(api.mock.calls[3][3]?.aborted).toBe(false);
      expect(host.querySelector("form")).toBeNull();
      expect(verify()).toBeDisabled();
      await act(async () => finishRead(current));
      await vi.waitFor(() => expect(host.querySelector("#owned-contact-phone")).toHaveValue("514 555-0123"));
      expect(host.querySelector("button[type=submit]")).toBeDisabled();
      expect(calls()).toEqual(firstVerification);
    } else {
      await vi.waitFor(() => expect(host).toHaveTextContent("Le compte a changé. Ouvrez de nouveau la gestion de cette fiche."));
      expect(host.querySelector("form")).toBeNull();
      expect(host).not.toHaveTextContent("Vérifier ma connexion");
      expect(calls()).toEqual([...firstAttempt, ["me", "GET"]]);
    }
    expect(onSave).not.toHaveBeenCalled();
    expect(host).not.toHaveTextContent("Coordonnées enregistrées.");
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
