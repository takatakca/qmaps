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
