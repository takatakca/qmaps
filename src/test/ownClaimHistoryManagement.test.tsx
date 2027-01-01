import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnClaimHistory from "@/components/account/OwnClaimHistory";

const viewer = "1c94d892-3bc2-5237-99a2-71502232c0cc";
const placeId = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const row = { placeId, name: "Atelier des saisons", createdAt: "2026-12-01T20:00:00.000Z", status: "superseded" };
const page = (entry: unknown) => Response.json({ items: [entry], nextAfter: null });
const history = "/api/v1/browser/me/claims?account=" + viewer;
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;
const manage = () => host.querySelector('a[href*="mode=gestion"]');
const refresh = () => cache.refetchQueries({ queryKey: ["qmaps-own-claim-history", viewer] });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient();
  notifyManager.setNotifyFunction(callback => act(callback));
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => callback());
  vi.unstubAllGlobals();
});

async function open() {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OwnClaimHistory viewer={viewer} available onVerifySession={vi.fn()} />
    </MemoryRouter>
  </QueryClientProvider>));
}

describe("gestion depuis l’historique des revendications", () => {
  const listing = (n: number) => ({ ...row, placeId: "00000000-0000-4000-8000-" + String(n).padStart(12, "0"), name: "Commerce " + n });
  const first = Array.from({ length: 20 }, (_, i) => ({ ...listing(i + 1), managementAvailable: i < 2 }));
  const next = history + "&after=" + first[19].placeId;
  const catalogue = "/api/v1/browser/me/places?account=" + viewer;
  const link = (n: number) => host.querySelector(`a[href="/compte?onglet=commerces&fiche=${listing(n).placeId}&mode=gestion"]`);
  async function click(label: string) {
    const button = () => [...host.querySelectorAll("button")].find(node => node.textContent === label);
    await vi.waitFor(() => expect(button()).toBeEnabled());
    await act(async () => button()!.click());
  }
  function pages(check: () => Response | Promise<Response>, failOnce = false) {
    const request = vi.fn(async (url: string, init: RequestInit) => {
      if (init.method !== "GET") throw new Error("Lecture uniquement");
      if (url === history) return Response.json({ items: first, nextAfter: first[19].placeId });
      if (url === next && failOnce) {
        failOnce = false;
        return Response.json({ error: "Indisponible" }, { status: 503 });
      }
      if (url === next) return page({ ...listing(21), managementAvailable: true });
      if (url === catalogue) return check();
      throw new Error("Lecture inattendue");
    });
    vi.stubGlobal("fetch", request);
    return request;
  }

  it.each([false, true])("revérifie les liens des pages précédentes après transfert (reprise %s)", async retry => {
    let finish!: (value: Response) => void;
    const request = pages(() => new Promise(resolve => { finish = resolve; }), retry);
    await open();
    await vi.waitFor(() => expect(link(1)).toBeInTheDocument());
    await click("Voir les demandes suivantes");
    if (retry) {
      await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de charger la suite"));
      expect(manage()).toBeNull();
      await click("Réessayer");
    }
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    await vi.waitFor(() => expect(manage()).toBeNull());
    await act(async () => finish(Response.json([2, 3, 21].map(n => ({ id: listing(n).placeId })))));
    await vi.waitFor(() => expect(link(21)).toBeInTheDocument());
    expect(link(1)).toBeNull();
    expect(host.querySelector("h3")).toHaveTextContent(/^Commerce 1$/);
    expect(link(2)).toBeInTheDocument();
    expect(link(3)).toBeNull();
    expect(host.querySelectorAll('a[href*="mode=revendication"]')).toHaveLength(21);
    expect(request.mock.calls.map(([url, init]) => [url, init.method])).toEqual(
      [history, ...(retry ? [next] : []), next, catalogue].map(url => [url, "GET"]));
  });

  it.each([
    { label: "transférée", entry: null, title: "Commerce 21", access: false },
    { label: "retirée", entry: { claim_history_visible: false, name: "Nom privé" }, title: "Fiche indisponible dans l’annuaire", access: false },
    { label: "renommée", entry: { claim_history_visible: true, name: "Librairie du Port" }, title: "Librairie du Port", access: true },
    { label: "dans un ancien catalogue", entry: {}, title: "Commerce 21", access: true },
  ])("tient compte du catalogue plus récent pour la fiche $label de la page reçue", async ({ entry, title, access }) => {
    const request = pages(() => Response.json(entry ? [{ id: listing(21).placeId, ...entry }] : []));
    await open();
    await click("Voir les demandes suivantes");
    await vi.waitFor(() => expect(host.querySelectorAll("li")).toHaveLength(21));
    const last = host.querySelectorAll("li")[20];
    expect(last.querySelector("h3")?.textContent).toBe(title);
    expect(!!link(21)).toBe(access);
    expect(last).toHaveTextContent("Suivre cette demande");
    expect(request.mock.calls.map(([url]) => url)).toEqual([history, next, catalogue]);
  });

  it("masque une fiche retirée de l’annuaire et actualise le nom de sa voisine sans modifier le suivi", async () => {
    const request = pages(() => Response.json([
      { id: listing(1).placeId, name: "Nom masqué", claim_history_visible: false },
      { id: listing(2).placeId, name: "Nouvelle enseigne", claim_history_visible: true },
      { id: listing(3).placeId, claim_history_visible: true },
      { id: listing(21).placeId },
    ]));
    await open();
    await vi.waitFor(() => expect(link(1)).toBeInTheDocument());
    await click("Voir les demandes suivantes");
    await vi.waitFor(() => expect(link(21)).toBeInTheDocument());
    const rows = host.querySelectorAll("li");
    expect(link(1)).toBeNull();
    expect(rows[0].querySelector("h3")).toHaveTextContent(/^Fiche indisponible dans l’annuaire$/);
    expect(rows[0]).toHaveTextContent("Attribution précédente à une autre personne");
    expect(rows[1].querySelector("h3")).toHaveTextContent(/^Nouvelle enseigne$/);
    expect(link(2)).toBeInTheDocument();
    expect(link(3)).toBeNull();
    expect(host.querySelectorAll('a[href*="mode=revendication"]')).toHaveLength(21);
    expect(request.mock.calls.map(([url]) => url)).toEqual([history, next, catalogue]);
  });

  it.each([null, "false", 1])("écarte une visibilité invalide (%j) et permet de la revérifier", async invalid => {
    let restored = false;
    pages(() => Response.json([{ id: listing(1).placeId, claim_history_visible: restored ? true : invalid }]));
    await open();
    await click("Voir les demandes suivantes");
    await vi.waitFor(() => expect(link(21)).toBeInTheDocument());
    expect(link(1)).toBeNull();
    expect(host.querySelector("h3")).toHaveTextContent(/^Fiche indisponible dans l’annuaire$/);
    expect(host.querySelectorAll('a[href*="mode=revendication"]')).toHaveLength(21);
    restored = true;
    await click("Vérifier les accès");
    await vi.waitFor(() => expect(link(1)).toBeInTheDocument());
    expect(host.querySelector("h3")).toHaveTextContent(/^Commerce 1$/);
  });

  it("réévalue les deux premières pages quand la troisième est chargée", async () => {
    const second = Array.from({ length: 20 }, (_, i) => ({ ...listing(i + 21), managementAvailable: i === 0 }));
    let checks = 0;
    const request = vi.fn(async (url: string, init: RequestInit) => {
      if (init.method !== "GET") throw new Error("Lecture uniquement");
      if (url === history) return Response.json({ items: first, nextAfter: first[19].placeId });
      if (url === next) return Response.json({ items: second, nextAfter: second[19].placeId });
      if (url === next.replace(first[19].placeId, second[19].placeId)) return page(listing(41));
      if (url === catalogue) return Response.json((++checks === 1 ? [1, 2, 21] : [2]).map(n => ({ id: listing(n).placeId })));
      throw new Error("Lecture inattendue");
    });
    vi.stubGlobal("fetch", request);
    await open();
    await click("Voir les demandes suivantes");
    await vi.waitFor(() => expect(link(21)).toBeInTheDocument());
    expect(link(1)).toBeInTheDocument();
    await click("Voir les demandes suivantes");
    await vi.waitFor(() => expect(host.querySelectorAll("li")).toHaveLength(41));
    expect(link(1)).toBeNull();
    expect(link(21)).toBeNull();
    expect(link(2)).toBeInTheDocument();
    expect(checks).toBe(2);
  });

  it.each(["absent", "ancien"] as const)("conserve le dernier nom ou masque sans reprendre un ancien droit du catalogue %s", async mode => {
    const catalogues = [
      [
        { id: listing(1).placeId, claim_history_visible: false },
        { id: listing(2).placeId, claim_history_visible: true, name: "Enseigne renommée" },
        { id: listing(21).placeId, claim_history_visible: false },
        { id: listing(22).placeId, claim_history_visible: true, name: "Atelier du Lac" },
      ],
      mode === "absent" ? [] : [{ id: listing(1).placeId }, { id: listing(2).placeId }],
      [
        { id: listing(1).placeId, claim_history_visible: true, name: "Atelier rouvert" },
        { id: listing(3).placeId, claim_history_visible: true, name: "Autre fiche" },
      ],
    ];
    const request = vi.fn(async (url: string, init: RequestInit) => {
      if (init.method !== "GET") throw new Error("Lecture uniquement");
      if (url === history) return Response.json({ items: first, nextAfter: first[19].placeId });
      if (url === catalogue) return Response.json(catalogues.shift());
      for (const after of [20, 40]) {
        if (url === history + "&after=" + listing(after).placeId) return Response.json({
          items: Array.from({ length: 20 }, (_, i) => listing(after + i + 1)), nextAfter: listing(after + 20).placeId,
        });
      }
      if (url === history + "&after=" + listing(60).placeId) return page(listing(61));
      throw new Error("Lecture inattendue");
    });
    vi.stubGlobal("fetch", request);
    const title = (n: number) => host.querySelectorAll("li")[n - 1].querySelector("h3");
    await open();
    await vi.waitFor(() => expect(link(1)).toBeInTheDocument());
    for (const size of [40, 60]) {
      await click("Voir les demandes suivantes");
      await vi.waitFor(() => expect(host.querySelectorAll("li")).toHaveLength(size));
      expect(title(1)).toHaveTextContent(/^Fiche indisponible dans l’annuaire$/);
      expect(title(2)).toHaveTextContent(/^Enseigne renommée$/);
      expect(title(21)).toHaveTextContent(/^Fiche indisponible dans l’annuaire$/);
      expect(title(22)).toHaveTextContent(/^Atelier du Lac$/);
      expect(link(22)).toBeNull();
      expect(link(1)).toBeNull();
      if (size === 40 || mode === "ancien") expect(link(2)).toBeInTheDocument();
      else expect(link(2)).toBeNull();
    }
    await click("Voir les demandes suivantes");
    await vi.waitFor(() => expect(host.querySelectorAll("li")).toHaveLength(61));
    expect(title(1)).toHaveTextContent(/^Atelier rouvert$/);
    expect(link(1)).toBeInTheDocument();
    expect(title(2)).toHaveTextContent(/^Enseigne renommée$/);
    expect(link(2)).toBeNull();
    expect(link(3)).toBeNull();
    expect(request).toHaveBeenCalledTimes(7);
  });

  it.each([401, 409])("masque toutes les demandes si le catalogue refuse la session (%i)", async status => {
    pages(() => Response.json({ error: status === 401 ? "Connexion requise" : "Session modifiée" }, { status }));
    await open();
    await click("Voir les demandes suivantes");
    await vi.waitFor(() => expect(host).toHaveTextContent("Vérifier ma connexion"));
    expect(host.querySelector("li")).toBeNull();
    expect(manage()).toBeNull();
  });

  it.each(["503", "invalide"])("garde le suivi et permet de réessayer après un catalogue %s", async failure => {
    let restored = false;
    const request = pages(() => restored ? Response.json([{ id: listing(2).placeId }])
      : failure === "503" ? Response.json({ error: "Indisponible" }, { status: 503 })
        : Response.json([{ id: listing(1).placeId }, null]));
    await open();
    await click("Voir les demandes suivantes");
    await vi.waitFor(() => expect(link(21)).toBeInTheDocument());
    expect(link(1)).toBeNull();
    expect(link(2)).toBeNull();
    expect(host.querySelectorAll("li")).toHaveLength(21);
    restored = true;
    await click("Vérifier les accès");
    await vi.waitFor(() => expect(link(2)).toBeInTheDocument());
    expect(link(1)).toBeNull();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(request.mock.calls.filter(([url]) => url === catalogue)).toHaveLength(2);
  });

  it("distingue une attribution antérieure du droit actuel puis retire le lien dès la relecture", async () => {
    let complete!: (response: Response) => void;
    const request = vi.fn().mockResolvedValueOnce(page({ ...row, managementAvailable: true }))
      .mockImplementationOnce(() => new Promise<Response>(resolve => { complete = resolve; }))
      .mockResolvedValueOnce(page({ ...row, status: "approved" }));
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(manage()).toHaveTextContent("Gérer cette fiche"));
    expect(manage()).toHaveAttribute("href", "/compte?onglet=commerces&fiche=" + placeId + "&mode=gestion");
    expect(host).toHaveTextContent("Attribution précédente");
    expect(host).not.toHaveTextContent("Fiche attribuée à une autre personne");
    expect(host).toHaveTextContent("Suivre cette demande");
    let pending!: Promise<void>;
    await act(async () => { pending = refresh(); });
    await vi.waitFor(() => expect(manage()).toBeNull());
    await act(async () => { complete(Response.json({ error: "Indisponible" }, { status: 503 })); await pending; });
    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier vos demandes"));
    expect(manage()).toBeNull();
    await act(async () => { await refresh(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Approuvée"));
    expect(manage()).toBeNull();
    expect(request.mock.calls.map(([url, init]) => [url, init.method])).toEqual(Array(3).fill([history, "GET"]));
  });

  it("conserve le retrait du titulaire et masque tout le dossier après changement de compte", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(page({
      ...row, status: "rejected", reason: "withdrawn", managementAvailable: true,
    })).mockResolvedValueOnce(Response.json({ error: "Session modifiée" }, { status: 409 })));
    await open();
    await vi.waitFor(() => expect(manage()).toBeInTheDocument());
    expect(host).toHaveTextContent("Retirée par vous");
    await act(async () => { await refresh(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Vérifier ma connexion"));
    expect(host).not.toHaveTextContent(row.name);
    expect(manage()).toBeNull();
  });

  it.each([
    { status: "approved" }, { managementAvailable: false }, { managementAvailable: "true" },
    { name: null, managementAvailable: true },
    { placeId: "a9bf0001-0000-4000-8000-000000000001", name: "Bistro de nuit", managementAvailable: true },
  ])("ne déduit aucun droit de %j", async change => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(page({ ...row, ...change })));
    await open();
    await vi.waitFor(() => expect(host).toHaveTextContent("Suivre cette demande"));
    expect(manage()).toBeNull();
  });
});
