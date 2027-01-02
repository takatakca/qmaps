import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedPlaceAddress from "@/components/account/OwnedPlaceAddress";
import { QmapsRequestError } from "@/lib/ownedApi";

const api = vi.fn<(path: string, method: string, body: unknown, signal?: AbortSignal) => Promise<unknown>>();
const place = "a3000000-0000-4000-8000-000000000001";
const viewer = "b3000000-0000-4000-8000-000000000002";
const endpoint = `places/${place}/address?account=${viewer}`;
const base = { id: place, address: "1 rue A", city: "Montréal", region: "Québec", postal_code: "H1H 1H1", latitude: 45.5, longitude: -73.5 };

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function mount(onSave?: Parameters<typeof OwnedPlaceAddress>[0]["onSave"], expectForm = true, selectedPlace = place,
  onAddressVerified?: Parameters<typeof OwnedPlaceAddress>[0]["onAddressVerified"]) {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <OwnedPlaceAddress place={selectedPlace} viewer={viewer} onSave={onSave} onAddressVerified={onAddressVerified} />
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
      if (error instanceof QmapsRequestError) return Response.json({ error: error.message, code: error.code }, { status: error.status });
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
function type(selector: string, value: string) {
  const input = host.querySelector(selector)! as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
async function submit() {
  await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

async function clickButton(label: string) {
  const button = [...host.querySelectorAll("button")].find(target => target.textContent === label);
  expect(button).toBeEnabled();
  await act(async () => button!.click());
}

describe("adresse dans Mon commerce", () => {
  it("conserve la saisie et laisse le propriétaire réessayer si le serveur confirme l’absence d’écriture", async () => {
    const initial = base;
    const saved = { ...initial, city: "Laval", latitude: null, longitude: null };
    const onSave = vi.fn();
    api.mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new QmapsRequestError(503, "Indisponible", "address_update_not_attempted"))
      .mockResolvedValueOnce(saved);
    await mount(onSave);
    await act(async () => type("#owned-address-city", saved.city));
    await submit();
    expect(host).toHaveTextContent("Enregistrement indisponible. Votre brouillon est conservé.");
    expect(host.querySelector("#owned-address-city")).toHaveValue(saved.city);
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT"]);
    expect(onSave).not.toHaveBeenCalled();
    await submit();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "PUT"]);
    expect(api.mock.calls[2][2]).toEqual(api.mock.calls[1][2]);
    expect(onSave).toHaveBeenCalledExactlyOnceWith(saved);
  });

  it("relit la fiche si le code de non-envoi concerne une autre section", async () => {
    const initial = base;
    const saved = { ...initial, city: "Laval", latitude: null, longitude: null };
    const onSave = vi.fn();
    api.mockResolvedValueOnce(initial)
      .mockRejectedValueOnce(new QmapsRequestError(503, "Indisponible", "contact_update_not_attempted"))
      .mockResolvedValueOnce(saved);
    await mount(onSave);
    await act(async () => type("#owned-address-city", saved.city));
    await submit();
    expect(api.mock.calls.map(([, method]) => method)).toEqual(["GET", "PUT", "GET"]);
    expect(onSave).toHaveBeenCalledExactlyOnceWith(saved);
  });

  it("permet de reprendre la lecture initiale qui ne répond pas", async () => {
    vi.useFakeTimers();
    api.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce(base);
    await mount(undefined, false);
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(host).toHaveTextContent("Impossible de charger le formulaire d’adresse.");
    expect(api.mock.calls[0][3]?.aborted).toBe(true);
    await clickButton("Réessayer");
    await vi.waitFor(() => expect(host.querySelector("#owned-address-line1")).toHaveValue(base.address));
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([[endpoint, "GET"], [endpoint, "GET"]]);
  });

  it("préserve le brouillon après un PUT et un GET suspendus et confirme l’adresse exacte au prochain GET", async () => {
    vi.useFakeTimers();
    const saved = { ...base, city: "Laval", latitude: null, longitude: null };
    let respond: ((value: unknown) => void) | undefined;
    api.mockResolvedValueOnce(base)
      .mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }))
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce(saved);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => type("#owned-address-city", saved.city));
    await submit();

    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(api.mock.calls[1][3]?.aborted).toBe(true);
    expect(host).toHaveTextContent("Vérification de l’enregistrement…");
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(api.mock.calls[2][3]?.aborted).toBe(true);
    expect(host).toHaveTextContent("Impossible de revérifier l’adresse. Votre brouillon est conservé.");
    expect(host.querySelector("#owned-address-city")).toHaveValue(saved.city);
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();

    await clickButton("Réessayer");
    await vi.waitFor(() => expect(host).toHaveTextContent("Adresse enregistrée."));
    await act(async () => respond?.(saved));
    expect(onSave).toHaveBeenCalledExactlyOnceWith(saved);
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([
      [endpoint, "GET"], [endpoint, "PUT"], [endpoint, "GET"], [endpoint, "GET"],
    ]);
  });

  it("annule le PUT du formulaire quitté et ignore son reçu tardif", async () => {
    const other = { ...base, id: "a3000000-0000-4000-8000-000000000003", address: "3 rue C" };
    const saved = { ...base, address: "2 rue B", latitude: null, longitude: null };
    let respond: ((value: unknown) => void) | undefined;
    api.mockResolvedValueOnce(base)
      .mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }))
      .mockResolvedValueOnce(other);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => type("#owned-address-line1", saved.address));
    await submit();
    await mount(onSave, true, other.id);
    expect(api.mock.calls[1][3]?.aborted).toBe(true);
    await act(async () => respond?.(saved));
    expect(host.querySelector("#owned-address-line1")).toHaveValue(other.address);
    expect(onSave).not.toHaveBeenCalled();
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([
      [endpoint, "GET"], [endpoint, "PUT"], [`places/${other.id}/address?account=${viewer}`, "GET"],
    ]);
  });

  it.each([
    { code: 401, message: "Session expirée", sameAccount: true },
    { code: 409, message: "Session modifiée", sameAccount: false },
  ])("masque le brouillon d’adresse après un refus de session du PUT ($code)", async ({ code, message, sameAccount }) => {
    vi.useFakeTimers();
    const otherViewer = "b3000000-0000-4000-8000-000000000003";
    const fresh = { ...base, latitude: null, longitude: null };
    const draftStreet = "44 rue Inventée";
    api.mockResolvedValueOnce(base)
      .mockRejectedValueOnce(new QmapsRequestError(code, message))
      .mockResolvedValueOnce({ id: sameAccount ? viewer : otherViewer });
    if (sameAccount) api.mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce({ id: viewer }).mockResolvedValueOnce(fresh);
    const onSave = vi.fn();
    const onAddressVerified = vi.fn();
    const calls = () => api.mock.calls.map(([path, method]) => [path, method]);
    const attempted = [[endpoint, "GET"], [endpoint, "PUT"]];
    const query = { queryKey: ["qmaps-owned-place-address", viewer, place], exact: true };

    await mount(onSave, true, place, onAddressVerified);
    await act(async () => type("#owned-address-line1", draftStreet));
    await submit();
    await vi.waitFor(() => expect(host).toHaveTextContent("Vérifiez votre connexion avant de relire l’adresse. Votre brouillon est conservé."));
    expect(host.querySelector("form")).toBeNull();
    expect(host).not.toHaveTextContent(draftStreet);
    await act(async () => client.refetchQueries(query));
    expect(calls()).toEqual(attempted);
    expect(onAddressVerified).toHaveBeenCalledExactlyOnceWith(base);

    await clickButton("Vérifier ma connexion");
    if (sameAccount) {
      const verification = [...attempted, ["me", "GET"], [endpoint, "GET"]];
      await vi.waitFor(() => expect(calls()).toEqual(verification));
      await act(async () => client.refetchQueries(query));
      expect(calls()).toEqual(verification);
      expect(api.mock.calls[3][3]?.aborted).toBe(false);
      expect(host.querySelector("form")).toBeNull();
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(api.mock.calls[3][3]?.aborted).toBe(true);
      expect(host).toHaveTextContent("Impossible de vérifier la session.");
      expect(host.querySelector("form")).toBeNull();
      await act(async () => client.refetchQueries(query));
      expect(calls()).toEqual(verification);
      expect(onAddressVerified).toHaveBeenCalledExactlyOnceWith(base);

      await clickButton("Vérifier ma connexion");
      await vi.waitFor(() => expect(host.querySelector("#owned-address-line1")).toHaveValue(draftStreet));
      expect(host.querySelector("button[type=submit]")).toBeEnabled();
      expect(onAddressVerified.mock.calls).toEqual([[base], [fresh]]);
      expect(calls()).toEqual([...verification, ["me", "GET"], [endpoint, "GET"]]);
    } else {
      await vi.waitFor(() => expect(host).toHaveTextContent("Le compte a changé. Ouvrez de nouveau la gestion de cette fiche."));
      expect(host.querySelector("form")).toBeNull();
      expect(host).not.toHaveTextContent("Vérifier ma connexion");
      expect(calls()).toEqual([...attempted, ["me", "GET"]]);
      expect(onAddressVerified).toHaveBeenCalledExactlyOnceWith(base);
    }
    expect(onSave).not.toHaveBeenCalled();
    expect(host).not.toHaveTextContent("Adresse enregistrée.");
  });

  it("annule la relecture de session en quittant la fiche et ignore l’adresse et le repère tardifs", async () => {
    const other = { ...base, id: "a3000000-0000-4000-8000-000000000003", address: "3 rue C" };
    const late = { ...base, address: "4 rue D", latitude: null, longitude: null };
    let respond: ((value: unknown) => void) | undefined;
    api.mockResolvedValueOnce(base)
      .mockRejectedValueOnce(new QmapsRequestError(409, "Session modifiée"))
      .mockResolvedValueOnce({ id: viewer })
      .mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }))
      .mockResolvedValueOnce(other);
    const onSave = vi.fn();
    const onAddressVerified = vi.fn();
    await mount(onSave, true, place, onAddressVerified);
    await act(async () => type("#owned-address-line1", "44 rue Inventée"));
    await submit();
    await vi.waitFor(() => expect(host.querySelector("form")).toBeNull());
    await clickButton("Vérifier ma connexion");
    await vi.waitFor(() => expect(respond).toBeTypeOf("function"));
    await mount(onSave, true, other.id, onAddressVerified);
    expect(api.mock.calls[3][3]?.aborted).toBe(true);
    await act(async () => respond?.(late));
    expect(host.querySelector("#owned-address-line1")).toHaveValue(other.address);
    expect(onAddressVerified.mock.calls).toEqual([[base], [other]]);
    expect(onSave).not.toHaveBeenCalled();
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([
      [endpoint, "GET"], [endpoint, "PUT"], ["me", "GET"], [endpoint, "GET"],
      [`places/${other.id}/address?account=${viewer}`, "GET"],
    ]);
  });

  it("plie l’adresse 2 et envoie la version attendue", async () => {
    const saved = { ...base, address: "2 rue B, Ste 200", city: "Laval", latitude: null, longitude: null };
    api.mockResolvedValueOnce(base).mockResolvedValueOnce(saved);
    await mount();
    await act(async () => { type("#owned-address-line1", "2 rue B"); type("#owned-address-line2", "Ste 200"); type("#owned-address-city", "Laval"); });
    await submit();
    await vi.waitFor(() => expect(host).toHaveTextContent("Adresse enregistrée."));
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      address: "2 rue B, Ste 200", city: "Laval", region: "Québec", postal_code: "H1H 1H1",
      expected: { address: base.address, city: base.city, region: base.region, postal_code: base.postal_code },
    }, expect.any(AbortSignal));
  });

  it("enregistre le complément d’unité seul sans avertissement de déplacement", async () => {
    const saved = { ...base, address: "1 rue A, Ste 200" };
    api.mockResolvedValueOnce(base).mockResolvedValueOnce(saved);
    await mount();
    await act(async () => type("#owned-address-line2", "Ste 200"));
    expect(host).not.toHaveTextContent("L’ancien repère sera retiré");
    await submit();
    await vi.waitFor(() => expect(host).toHaveTextContent("Adresse enregistrée."));
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      address: "1 rue A, Ste 200", city: base.city, region: base.region, postal_code: base.postal_code,
      expected: { address: base.address, city: base.city, region: base.region, postal_code: base.postal_code },
    }, expect.any(AbortSignal));
  });

  it("remplace le complément d’unité enregistré sans doubler l’adresse ni retirer son repère", async () => {
    const initial = { ...base, address: "1 rue A, Ste 200" };
    const saved = { ...base, address: "1 rue A, Unité #12-B" };
    api.mockResolvedValueOnce(initial).mockResolvedValueOnce(saved);
    await mount();
    await act(async () => type("#owned-address-line2", "Unité #12-B"));
    expect(host).not.toHaveTextContent("L’ancien repère sera retiré");
    await submit();
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      address: saved.address, city: base.city, region: base.region, postal_code: base.postal_code,
      expected: { address: initial.address, city: base.city, region: base.region, postal_code: base.postal_code },
    }, expect.any(AbortSignal));
    await vi.waitFor(() => expect(host).toHaveTextContent("Adresse enregistrée."));
    expect(host.querySelector("#owned-address-line1")).toHaveValue("1 rue A");
    expect(host.querySelector("#owned-address-line2")).toHaveValue("Unité #12-B");
    expect(host).not.toHaveTextContent("L’ancien repère sera retiré");
  });

  it("conserve l’adresse héritée verbatim quand le complément affiché reste inchangé", async () => {
    const initial = { ...base, address: "1  rue A,  STE.  200" };
    const saved = { ...initial, city: "Laval", latitude: null, longitude: null };
    api.mockResolvedValueOnce(initial).mockResolvedValueOnce(saved);
    await mount();
    expect(host.querySelector("#owned-address-line1")).toHaveValue("1  rue A");
    expect(host.querySelector("#owned-address-line2")).toHaveValue("STE.  200");
    await act(async () => type("#owned-address-city", "Laval"));
    await submit();
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      address: initial.address, city: saved.city, region: base.region, postal_code: base.postal_code,
      expected: { address: initial.address, city: base.city, region: base.region, postal_code: base.postal_code },
    }, expect.any(AbortSignal));
  });

  it.each([
    {
      label: "une province héritée de plus de 80 caractères",
      inherited: { region: "Province héritée dont le nom dépasse de beaucoup la limite actuelle fixée par le contrat serveur" },
      selector: "#owned-address-city", value: "Laval", changes: { city: "Laval", latitude: null, longitude: null },
    },
    {
      label: "une adresse héritée vide",
      inherited: { address: "" },
      selector: "#owned-address-postal", value: "h1h1h1", changes: { postal_code: "h1h1h1" },
    },
    {
      label: "une ville héritée de plus de 120 caractères",
      inherited: { city: "Ville héritée et ancien arrondissement de la fiche ".repeat(3) },
      selector: "#owned-address-postal", value: "h1h1h1", changes: { postal_code: "h1h1h1" },
    },
  ])("enregistre la correction d’un autre champ quand la fiche contient $label", async ({ inherited, selector, value, changes }) => {
    const initial = { ...base, ...inherited };
    const saved = { ...initial, ...changes };
    const expected = { address: initial.address, city: initial.city, region: initial.region, postal_code: initial.postal_code };
    api.mockResolvedValueOnce(initial).mockResolvedValueOnce(saved);
    const onSave = vi.fn();
    await mount(onSave);
    await act(async () => type(selector, value));
    await clickButton("Enregistrer l’adresse");
    expect(api).toHaveBeenNthCalledWith(2, endpoint, "PUT", {
      address: saved.address, city: saved.city, region: saved.region, postal_code: saved.postal_code, expected,
    }, expect.any(AbortSignal));
    await vi.waitFor(() => expect(host).toHaveTextContent("Adresse enregistrée."));
    expect(onSave).toHaveBeenCalledExactlyOnceWith(saved);
  });

  it("garde une nouvelle adresse trop longue dans le brouillon sans envoyer de PUT", async () => {
    api.mockResolvedValueOnce(base);
    await mount();
    const long = "r".repeat(301);
    await act(async () => type("#owned-address-line1", long));
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    expect(host.querySelector("#owned-address-line1")).toHaveValue(long);
    await submit();
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("traite un complément non reconnu comme un changement d’adresse", async () => {
    const initial = { ...base, address: "1 rue A, entrée nord" };
    api.mockResolvedValueOnce(initial);
    await mount();
    expect(host.querySelector("#owned-address-line1")).toHaveValue(initial.address);
    expect(host.querySelector("#owned-address-line2")).toHaveValue("");
    await act(async () => type("#owned-address-line2", "2 rue B"));
    expect(host).toHaveTextContent("L’ancien repère sera retiré");
  });

  it("avertit que le repère sera retiré lors d’un déplacement réel", async () => {
    api.mockResolvedValueOnce(base);
    await mount();
    await act(async () => type("#owned-address-city", "Québec"));
    expect(host.querySelector("[role=status]")).toHaveTextContent("L’ancien repère sera retiré");
  });

  it("n’avertit pas pour une simple correction de forme (QC ↔ Québec, espaces)", async () => {
    api.mockResolvedValueOnce(base);
    await mount();
    await act(async () => { type("#owned-address-postal", "h1h1h1"); });
    const region = host.querySelector("#owned-address-region") as HTMLSelectElement;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(region, "Québec");
    expect(host.textContent).not.toContain("repère sera retiré");
  });

  it("bloque l’envoi quand l’adresse ou la ville manque", async () => {
    api.mockResolvedValueOnce(base);
    await mount();
    await act(async () => type("#owned-address-line1", "   "));
    expect(host.querySelector("button[type=submit]")).toBeDisabled();
    await submit();
    expect(api.mock.calls.map(([, m]) => m)).toEqual(["GET"]);
  });

  it("recharge après un conflit de version en conservant le brouillon", async () => {
    const concurrent = { ...base, city: "Gatineau" };
    api.mockResolvedValueOnce(base)
      .mockRejectedValueOnce(new QmapsRequestError(409, "La fiche a changé depuis sa lecture"))
      .mockResolvedValueOnce(concurrent);
    await mount();
    await act(async () => type("#owned-address-city", "Sherbrooke"));
    await submit();
    await vi.waitFor(() => expect(host).toHaveTextContent("L’adresse a changé pendant votre modification."));
    expect(host.querySelector("#owned-address-city")).toHaveValue("Sherbrooke");
    expect(api.mock.calls.map(([, m]) => m)).toEqual(["GET", "PUT", "GET"]);
  });
});
