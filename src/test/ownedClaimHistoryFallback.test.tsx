import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";

const api = "/api/v1/browser/";
const place = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const demo = "a9bf0001-0000-4000-8000-000000000001";
const client = { id: "1c94d892-3bc2-5237-99a2-71502232c0cc", handle: "qa-history-a", roles: ["user"] };
const observer = { id: "780b1e80-27f4-4922-8629-1ea7dd0324f3", handle: "qa-history-b", roles: ["user"] };
const detail = (viewer = client) => `${api}places/${place}?account=${viewer.id}`;
const claim = (viewer = client) => `${api}places/${place}/claim?account=${viewer.id}`;
const page = (id = place) => `/compte?fiche=${id}&mode=revendication`;
const missing = () => Response.json({ error: "Fiche introuvable" }, { status: 404 });
const label = "Cette fiche n’est pas accessible dans l’annuaire.";
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => act(callback));
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => callback());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function open(path = page()) {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OwnedWorkspace />
    </MemoryRouter>
  </QueryClientProvider>));
}

const button = (text: string) => [...host.querySelectorAll("button")].find(item => item.textContent === text);
const noPrivateManagement = () => {
  expect(host).not.toHaveTextContent("Nom privé inattendu");
  expect(host).not.toHaveTextContent("synthétique@example.test");
  expect(host.querySelector('a[href*="mode=gestion"], form, #claim-email')).toBeNull();
};

describe("private history of a listing absent from the public directory", () => {
  it.each(["none", "rejected"] as const)("hides a listing removed during the first eligibility check (%s)", async status => {
    let reads = 0;
    let published = false;
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === api + "me") return Response.json(client);
      if (url === detail()) {
        const listed = ++reads === 1 || published;
        return Response.json({ id: place, name: published ? "Fiche republiée" : "Nom privé inattendu",
          claimable: listed, operating_status: listed ? "open" : null });
      }
      if (url === claim()) return Response.json({ status });
      throw new Error("Unexpected read");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent(label));
    noPrivateManagement();
    expect(host).not.toHaveTextContent("Retour à la fiche");
    expect(reads).toBe(2);
    if (status === "rejected") {
      await vi.waitFor(() => expect(button("Actualiser le statut")).toBeEnabled());
      published = true;
      await act(async () => button("Actualiser le statut")!.click());
      await vi.waitFor(() => expect(button("Soumettre une nouvelle demande")).toBeEnabled());
      expect(host).toHaveTextContent("Fiche republiée");
    }
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it("finds a hidden listing’s existing private claim from the account without remembering its link", async () => {
    const list = api + "me/claims?account=" + client.id;
    const history = "/compte?onglet=revendications";
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === api + "me") return Response.json({ ...client, claim_history_available: true });
      if (url.split("?")[0] === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
      if (url.startsWith(api + "places?")) return Response.json([]);
      if (url === detail()) return missing();
      if (url === claim()) return Response.json({ status: "pending" });
      if (url === list) return Response.json({ items: [{
        placeId: place, name: null, status: "pending", createdAt: "2026-12-01T20:00:00.000Z",
      }], nextAfter: null });
      throw new Error("Unexpected private history request");
    });
    vi.stubGlobal("fetch", request);
    await open("/compte");
    await vi.waitFor(() => expect(host).toHaveTextContent("Mon commerce"));
    expect(request.mock.calls.some(([url]) => url === list)).toBe(false);
    const discover = host.querySelector<HTMLAnchorElement>(`a[href="${history}"]`);
    expect(discover).toHaveTextContent("Mes demandes de gestion");
    await act(async () => discover!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Fiche indisponible dans l’annuaire"));
    expect(host).toHaveTextContent("En cours de vérification");
    const follow = host.querySelector<HTMLAnchorElement>(`a[href="${page()}"]`);
    expect(follow).toHaveTextContent("Suivre cette demande");
    await act(async () => follow!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification."));
    expect(host).toHaveTextContent(label);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
    expect(request.mock.calls.filter(([url]) => url === list || url === detail() || url === claim()).map(([url]) => url))
      .toEqual([list, detail(), claim()]);
  });

  it.each([
    [503, { error: "Service indisponible" }],
    [429, { error: "Trop de demandes" }],
    [200, { status: "inconnu" }],
    [200, {}],
    [202, { status: "approved" }],
    [204, null],
  ] as const)("reprend le suivi hors annuaire après une lecture non confirmée (%i, %j)", async (http, body) => {
    const list = api + "me/claims?account=" + client.id;
    let reads = 0;
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === api + "me") return Response.json({ ...client, claim_history_available: true });
      if (url === list) return Response.json({ items: [{
        placeId: place, name: null, status: "pending", createdAt: "2026-12-01T20:00:00.000Z",
      }], nextAfter: null });
      if (url === detail()) return missing();
      if (url === claim()) return ++reads === 1 ? (body ? Response.json(body, { status: http }) : new Response(null, { status: http }))
        : Response.json({ status: "pending" });
      throw new Error("Unexpected private history request");
    });
    vi.stubGlobal("fetch", request);
    await open("/compte?onglet=revendications");
    const follow = () => host.querySelector<HTMLAnchorElement>(`a[href="${page()}"]`);
    await vi.waitFor(() => expect(follow()).toHaveTextContent("Suivre cette demande"));
    await act(async () => follow()!.click());
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Fiche introuvable"));
    expect(host).not.toHaveTextContent("Votre demande est en cours de vérification.");
    noPrivateManagement();
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", list, detail(), claim()]);
    expect(host).not.toHaveTextContent("Votre demande a été approuvée.");
    expect(button("Réessayer le suivi")).toBeEnabled();
    expect(host).toHaveTextContent("Le suivi privé est temporairement indisponible.");

    await act(async () => button("Réessayer le suivi")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification."));
    expect(host).toHaveTextContent(label);
    expect(host).not.toHaveTextContent("Fiche introuvable");
    noPrivateManagement();
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual(
      [api + "me", list, detail(), claim(), claim()].map(url => [url, "GET"]),
    );
  });

  it("keeps an approved listing private when its canonical detail resolves outside the directory", async () => {
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === api + "me") return Response.json({ ...client, claim_history_available: true });
      if (url === detail()) return Response.json({
        id: place, name: "Nom privé inattendu", operating_status: null, claimable: false,
      });
      if (url === claim()) return Response.json({ status: "approved", managementAvailable: true });
      throw new Error("Unexpected private history request");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande a été approuvée."));
    noPrivateManagement();
    expect(host).toHaveTextContent(label);
    expect(host.querySelector('a[href*="fiche="]')).toBeNull();
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", detail(), claim()]);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it("does not open a private receipt for two listing parameters outside the directory", async () => {
    const request = vi.fn(async (url: string) => {
      if (url === api + "me") return Response.json(client);
      if (url === detail()) return Response.json({ id: place, name: "Nom privé inattendu", operating_status: null });
      throw new Error("Unexpected private lookup");
    });
    vi.stubGlobal("fetch", request);
    await open(page() + "&fiche=" + place);
    await vi.waitFor(() => expect(host).toHaveTextContent(label));
    noPrivateManagement();
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", detail()]);
  });

  it("does not promise an empty history on the old API", async () => {
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === api + "me") return Response.json(client);
      throw new Error("Unexpected private history request");
    });
    vi.stubGlobal("fetch", request);
    await open("/compte?onglet=revendications");
    await vi.waitFor(() => expect(host).toHaveTextContent("Le suivi des demandes n’est pas disponible"));
    expect(host).not.toHaveTextContent("Aucune demande de gestion enregistrée");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([503, 409])("binds the next history page to the same account (HTTP %s)", async code => {
    const list = api + "me/claims?account=" + client.id;
    const row = (i: number) => ({
      placeId: "00000000-0000-4000-8000-" + String(i).padStart(12, "0"), name: "Fiche de suivi " + i,
      status: "approved", createdAt: "2026-12-01T20:00:00.000Z",
    });
    const items = Array.from({ length: 20 }, (_, i) => row(i + 1));
    const next = list + "&after=" + items[19].placeId;
    let nextReads = 0;
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === api + "me") return Response.json({ ...client, claim_history_available: true });
      if (url === list) return Response.json({ items, nextAfter: items[19].placeId });
      if (url === next) return ++nextReads === 1 ? Response.json({ error: "Suivi indisponible" }, { status: code })
        : Response.json({ items: [row(21)], nextAfter: null });
      throw new Error("Unexpected private history request");
    });
    vi.stubGlobal("fetch", request);
    await open("/compte?onglet=revendications");
    await vi.waitFor(() => expect(button("Voir les demandes suivantes")).toBeEnabled());
    expect(host.querySelectorAll('a[href*="mode=revendication"]')).toHaveLength(20);
    await act(async () => button("Voir les demandes suivantes")!.click());
    if (code === 409) {
      await vi.waitFor(() => expect(host).toHaveTextContent("Reconnectez-vous au compte qui a envoyé ces demandes."));
      expect(host.querySelectorAll('a[href*="mode=revendication"]')).toHaveLength(0);
      expect(button("Voir les demandes suivantes")).toBeUndefined();
      expect(button("Vérifier ma connexion")).toBeUndefined();
    } else {
      await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de charger la suite de vos demandes."));
      expect(host.querySelectorAll('a[href*="mode=revendication"]')).toHaveLength(20);
      await act(async () => button("Réessayer")!.click());
      await vi.waitFor(() => expect(host).toHaveTextContent("Fiche de suivi 21"));
      expect(host.querySelectorAll('a[href*="mode=revendication"]')).toHaveLength(21);
    }
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      [api + "me", "GET"], [list, "GET"], [next, "GET"], ...(code === 503 ? [[next, "GET"]] : []),
    ]);
  });

  it.each([false, true])("unlocks a stalled claim history page and retries the same cursor (next: %s)", async isNext => {
    const list = api + "me/claims?account=" + client.id;
    const row = (i: number) => ({
      placeId: "00000000-0000-4000-8000-" + String(i).padStart(12, "0"),
      name: "Dossier de reprise " + i, status: "pending", createdAt: "2026-12-01T20:00:00.000Z",
    });
    const items = Array.from({ length: 20 }, (_, i) => row(i + 1));
    const next = list + "&after=" + items[19].placeId;
    const stalled = isNext ? next : list;
    let reads = 0;
    let stalledSignal: AbortSignal | null | undefined;
    let respondLate!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { respondLate = resolve; });
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json({ ...client, claim_history_available: true });
      if (url === stalled && ++reads === 1) {
        stalledSignal = options.signal;
        return pending;
      }
      if (url === list && isNext) return Response.json({ items, nextAfter: items[19].placeId });
      if (url === stalled) return Response.json({ items: [row(21)], nextAfter: null });
      throw new Error("Lecture inattendue du suivi");
    });
    vi.stubGlobal("fetch", request);
    vi.useFakeTimers();
    try {
      await open("/compte?onglet=revendications");
      if (isNext) {
        await vi.waitFor(() => expect(button("Voir les demandes suivantes")).toBeEnabled());
        await act(async () => button("Voir les demandes suivantes")!.click());
      }
      await vi.waitFor(() => expect(stalledSignal?.aborted).toBe(false));
      await act(async () => vi.advanceTimersByTimeAsync(8_000));
      expect(stalledSignal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
    await vi.waitFor(() => expect(button("Réessayer")).toBeEnabled());
    expect(host).toHaveTextContent(isNext ? "Impossible de charger la suite de vos demandes." : "Impossible de vérifier vos demandes.");
    expect(host.querySelectorAll('a[href*="mode=revendication"]')).toHaveLength(isNext ? 20 : 0);
    await act(async () => button("Réessayer")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Dossier de reprise 21"));
    await act(async () => respondLate(Response.json({ items: [{ ...row(22), name: "Réponse arrivée trop tard" }], nextAfter: null })));
    expect(host).not.toHaveTextContent("Réponse arrivée trop tard");
    expect(host.querySelectorAll('a[href*="mode=revendication"]')).toHaveLength(isNext ? 21 : 1);
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual(
      [api + "me", ...(isNext ? [list] : []), stalled, stalled].map(url => [url, "GET"]),
    );
  });

  it("cancels the claim history read when leaving and ignores the previous response on return", async () => {
    const history = "/compte?onglet=revendications";
    const list = api + "me/claims?account=" + client.id;
    let reads = 0;
    let firstSignal: AbortSignal | null | undefined;
    let respondLate!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { respondLate = resolve; });
    const record = (name: string) => ({
      items: [{ placeId: place, name, status: "pending", createdAt: "2026-12-01T20:00:00.000Z" }],
      nextAfter: null,
    });
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.method).toBe("GET");
      if (url === api + "me") return Response.json({ ...client, claim_history_available: true });
      if (url.split("?")[0] === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
      if (url.startsWith(api + "places?")) return Response.json([]);
      if (url === list && ++reads === 1) {
        firstSignal = options.signal;
        return pending;
      }
      if (url === list) return Response.json(record("Dossier relu après navigation"));
      throw new Error("Lecture inattendue du suivi");
    });
    vi.stubGlobal("fetch", request);
    await open(history);
    await vi.waitFor(() => expect(firstSignal?.aborted).toBe(false));
    await act(async () => host.querySelector<HTMLAnchorElement>('a[href="/compte"]')!.click());
    await vi.waitFor(() => expect(firstSignal?.aborted).toBe(true));
    await act(async () => host.querySelector<HTMLAnchorElement>(`a[href="${history}"]`)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Dossier relu après navigation"));
    await act(async () => respondLate(Response.json(record("Dossier d’une réponse périmée"))));
    expect(host).not.toHaveTextContent("Dossier d’une réponse périmée");
    expect(request.mock.calls.filter(([url]) => url === list)).toHaveLength(2);
  });

  it.each([401, 409])("relit la session avant de rouvrir un historique privé refusé (%i)", async code => {
    const path = "/compte?onglet=revendications";
    const first = api + "me/claims?account=" + client.id;
    const other = api + "me/claims?account=" + observer.id;
    const items = Array.from({ length: 20 }, (_, i) => ({
      placeId: "00000000-0000-4000-8000-" + String(i + 1).padStart(12, "0"), name: "Ancien dossier " + i,
      status: "pending", createdAt: "2026-12-01T20:00:00.000Z",
    }));
    const next = first + "&after=" + items[19].placeId;
    let current: typeof client | null = client;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.method).toBe("GET");
      if (url === api + "me") return current ? Response.json({ ...current, claim_history_available: true })
        : Response.json({ error: "Connexion requise" }, { status: 401 });
      if (url === first) return Response.json({ items, nextAfter: items[19].placeId });
      if (url === next) {
        current = code === 401 ? null : observer;
        return Response.json({ error: code === 401 ? "Connexion requise" : "Session modifiée" }, { status: code });
      }
      if (url === other) return Response.json({ items: [{ ...items[0], placeId: place, name: "Dossier du compte courant" }], nextAfter: null });
      throw new Error("Lecture inattendue du suivi");
    });
    vi.stubGlobal("fetch", request);
    await open(path);
    await vi.waitFor(() => expect(button("Voir les demandes suivantes")).toBeEnabled());
    await act(async () => button("Voir les demandes suivantes")!.click());
    await vi.waitFor(() => expect(button("Vérifier ma connexion")).toBeEnabled());
    expect(host).not.toHaveTextContent("Ancien dossier");
    expect(button("Voir les demandes suivantes")).toBeUndefined();
    await act(async () => button("Vérifier ma connexion")!.click());
    if (code === 401) {
      await vi.waitFor(() => expect(host).toHaveTextContent("Connectez-vous à votre compte QMAPS pour retrouver vos demandes de gestion."));
    } else {
      await vi.waitFor(() => expect(host).toHaveTextContent("Dossier du compte courant"));
      expect(host.querySelectorAll('a[href*="mode=revendication"]')).toHaveLength(1);
    }
    expect(host).not.toHaveTextContent("Ancien dossier");
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      api + "me", first, next, api + "me", ...(code === 409 ? [other] : []),
    ]);
  });

  it.each([
    [{ status: "pending" }, "Votre demande est en cours de vérification."],
    [{ status: "approved", managementAvailable: true }, "Votre demande a été approuvée."],
    [{ status: "rejected" }, "Votre demande n’a pas été approuvée."],
    [{ status: "rejected", reason: "superseded" }, "La fiche a été attribuée à une autre personne."],
  ] as const)("shows only confirmed history for %j", async (receipt, copy) => {
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === api + "me") return Response.json(client);
      if (url === detail()) return missing();
      if (url === claim()) return Response.json({ ...receipt, name: "Nom privé inattendu", email: "synthétique@example.test" });
      throw new Error("Unexpected private history request");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent(copy));
    expect(host).toHaveTextContent(label);
    noPrivateManagement();
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      [api + "me", "GET"], [detail(), "GET"], [claim(), "GET"],
    ]);
  });

  it.each([
    [200, { status: "none" }], [401, { error: "Connexion requise" }], [403, { error: "Accès refusé" }],
    [404, { error: "Introuvable" }], [503, { error: "Service indisponible" }],
    [409, { error: "Session modifiée", status: "approved" }],
    [409, { error: "Demande déjà traitée", status: "approved" }],
  ] as const)("keeps the actual public error for private response HTTP %s", async (status, receipt) => {
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === api + "me") return Response.json(client);
      if (url === detail()) return missing();
      if (url === claim()) return Response.json(receipt, { status });
      throw new Error("Unexpected private history request");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith(claim(), expect.objectContaining({ method: "GET" })));
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Fiche introuvable"));
    expect(host).not.toHaveTextContent(label);
    if (status === 503) expect(button("Réessayer le suivi")).toBeEnabled();
    else expect(button("Réessayer le suivi")).toBeUndefined();
    if (status === 401 || (status === 409 && receipt.error === "Session modifiée")) {
      expect(button("Vérifier ma connexion")).toBeEnabled();
    } else expect(button("Vérifier ma connexion")).toBeUndefined();
    expect(host).not.toHaveTextContent("Votre demande a été approuvée");
    noPrivateManagement();
  });

  it("restores the same exact hidden claim link only after the expired account signs in again", async () => {
    let current: typeof client | null = client;
    let reads = 0;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return current ? Response.json(current)
        : Response.json({ error: "Connexion requise" }, { status: 401 });
      if (url === detail()) return missing();
      if (url === claim() && ++reads === 1) {
        current = null;
        return Response.json({ error: "Connexion requise" }, { status: 401 });
      }
      if (url === api + "accounts/login" && options.method === "POST") {
        current = client;
        return Response.json({});
      }
      if (url === claim() && current === client) return Response.json({ status: "pending" });
      throw new Error("Unexpected private history request");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Fiche introuvable"));
    expect(button("Vérifier ma connexion")).toBeEnabled();
    noPrivateManagement();
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", detail(), claim()]);

    await act(async () => button("Vérifier ma connexion")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Connectez-vous ou créez un compte QMAPS pour demander la gestion de cette fiche."));
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", detail(), claim(), api + "me"]);
    const form = host.querySelector<HTMLInputElement>("#q-handle")!.form!;
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification."));
    expect(host).toHaveTextContent(label);
    noPrivateManagement();
    expect(request.mock.calls.filter(([url]) => url !== detail()).map(([url, options]) => [url, options.method])).toEqual([
      [api + "me", "GET"], [claim(), "GET"], [api + "me", "GET"],
      [api + "accounts/login", "POST"], [api + "me", "GET"], [claim(), "GET"],
    ]);
  });

  it("drops the prior account’s hidden claim receipt and opens only the newly confirmed account", async () => {
    let current = client;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.method).toBe("GET");
      if (url === api + "me") return Response.json(current);
      if (url === detail(current)) return missing();
      if (url === claim()) return current === client ? Response.json({ status: "approved" })
        : Response.json({ error: "Session modifiée", status: "approved" }, { status: 409 });
      if (url === claim(observer) && current === observer) return Response.json({ status: "pending" });
      throw new Error("Unexpected private history request");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande a été approuvée."));
    current = observer;
    await act(async () => {
      await cache.refetchQueries({ queryKey: ["qmaps-own-unavailable-claim-history", client.id, place], exact: true });
    });
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Fiche introuvable"));
    expect(host).not.toHaveTextContent("Votre demande a été approuvée");
    expect(button("Vérifier ma connexion")).toBeEnabled();
    noPrivateManagement();
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", detail(), claim(), claim()]);

    await act(async () => button("Vérifier ma connexion")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande est en cours de vérification."));
    expect(host).not.toHaveTextContent("Votre demande a été approuvée");
    noPrivateManagement();
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      api + "me", detail(), claim(), claim(), api + "me", detail(observer), claim(observer),
    ]);
  });

  it.each([page(demo), `${page()}&fiche=${demo}`, `${page()}&mode=revendication`])(
    "does not read private history for an example or ambiguous URL", async path => {
      const request = vi.fn(async (url: string) => url === api + "me" ? Response.json(client)
        : url.split("?")[0] === api + "me/publication-terms" ? Response.json({ version: "qa", accepted: true }) : missing());
      vi.stubGlobal("fetch", request);
      await open(path);
      await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Fiche introuvable"));
      expect(request.mock.calls.some(([url]) => url.includes("/claim?"))).toBe(false);
    },
  );

  it("does not use the claim fallback for a public availability failure other than 404", async () => {
    const request = vi.fn(async (url: string) => url === api + "me" ? Response.json(client)
      : Response.json({ error: "Service indisponible" }, { status: 503 }));
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Service indisponible"));
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", detail()]);
  });

  it("ignores a timed-out history response even if the old request later succeeds", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | null | undefined;
    let release!: (response: Response) => void;
    const held = new Promise<Response>(resolve => { release = resolve; });
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(client);
      if (url === detail()) return missing();
      if (url === claim()) { signal = options.signal; return held; }
      throw new Error("Unexpected private history request");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(signal).toBeDefined());
    await act(async () => { await vi.advanceTimersByTimeAsync(8_001); });
    expect(signal?.aborted).toBe(true);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Fiche introuvable");
    expect(button("Réessayer le suivi")).toBeEnabled();
    await act(async () => { release(Response.json({ status: "approved" })); });
    expect(host).not.toHaveTextContent("Votre demande a été approuvée");
    expect(button("Réessayer le suivi")).toBeEnabled();
  });

  it("cancels a private lookup on sign-out and ignores it after another account signs in", async () => {
    let current = client;
    let signal: AbortSignal | null | undefined;
    let release!: (response: Response) => void;
    const held = new Promise<Response>(resolve => { release = resolve; });
    let finishObserver!: (response: Response) => void;
    const observerLookup = new Promise<Response>(resolve => { finishObserver = resolve; });
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(current);
      if (url === api + "accounts/logout") return new Response(null, { status: 204 });
      if (url === api + "accounts/login") { current = observer; return Response.json({}); }
      if (url === detail(current)) return missing();
      if (url === claim()) { signal = options.signal; return held; }
      if (url === claim(observer)) return observerLookup;
      throw new Error("Unexpected private history request");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(signal).toBeDefined());
    await act(async () => button("Se déconnecter")!.click());
    await vi.waitFor(() => expect(signal?.aborted).toBe(true));
    const form = host.querySelector<HTMLInputElement>("#q-handle")!.form!;
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith(claim(observer), expect.objectContaining({ method: "GET" })));
    await vi.waitFor(() => expect(host.querySelector('[role="status"]')).toHaveTextContent("Vérification de votre demande…"));
    await act(async () => {
      release(Response.json({ status: "approved", managementAvailable: true, name: "Nom privé inattendu", email: "synthétique@example.test" }));
      await held;
    });
    expect(host.querySelector('[role="status"]')).toHaveTextContent("Vérification de votre demande…");
    expect(host).not.toHaveTextContent("Votre demande a été approuvée");
    noPrivateManagement();

    await act(async () => finishObserver(Response.json({ status: "none" })));
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Fiche introuvable"));
    expect(host).not.toHaveTextContent("Votre demande a été approuvée");
    noPrivateManagement();
    expect(request.mock.calls.filter(([url]) => url.startsWith(`${api}places/${place}/claim?`)).map(([url, options]) => [url, options.method]))
      .toEqual([[claim(), "GET"], [claim(observer), "GET"]]);
  });
});
