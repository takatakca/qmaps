import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedSubscriptionStatus from "@/components/account/OwnedSubscriptionStatus";
import { QmapsRequestError } from "@/lib/ownedApi";

const api = vi.fn<(path: string, method: string | undefined, signal: AbortSignal | null | undefined) => Promise<unknown>>();
const place = "a1000000-0000-4000-8000-000000000001";
const ownerA = "b1000000-0000-4000-8000-000000000002";
const ownerB = "b1000000-0000-4000-8000-000000000003";
const endpoint = (viewer: string) => `places/${place}/billing/subscription?account=${viewer}`;

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;

async function mount(viewer = ownerA) {
  await act(async () => root.render(<QueryClientProvider client={client}>
    <OwnedSubscriptionStatus place={place} viewer={viewer} />
  </QueryClientProvider>));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (url: string, request: RequestInit) => {
    try {
      return Response.json(await api(url.replace(/^\/api\/v1\/browser\//, ""), request.method, request.signal));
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
  client.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
  vi.useRealTimers();
  api.mockReset();
});

describe("abonnement propriétaire QMAPS", () => {
  it("reads only the exact owner-scoped projection without a Checkout operation", async () => {
    api.mockResolvedValueOnce({ placeId: place, subscription: {
      plan: "pro", status: "active",
      currentPeriodStart: "2026-11-01T00:00:00.000Z",
      currentPeriodEnd: "2026-12-01T00:00:00.000Z",
      cancelAtPeriodEnd: true,
    } });
    await mount();
    await vi.waitFor(() => expect(host).toHaveTextContent("Annulation à la fin"));
    expect(host).toHaveTextContent("pro");
    expect(host).toHaveTextContent("active");
    expect(host).not.toHaveTextContent("stripe");
    expect(api).toHaveBeenCalledExactlyOnceWith(endpoint(ownerA), "GET", expect.any(AbortSignal));
  });

  it("distinguishes a confirmed empty subscription from errors", async () => {
    api.mockResolvedValueOnce({ placeId: place, subscription: null });
    await mount();
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucun abonnement enregistré pour cette fiche."));
    expect(host).not.toHaveTextContent("Actif");
    expect(api).toHaveBeenCalledExactlyOnceWith(endpoint(ownerA), "GET", expect.any(AbortSignal));
  });

  it.each([
    [401, "Connexion requise", "Connectez-vous de nouveau"],
    [409, "Facturation à vérifier pour cette fiche", "Facturation à vérifier pour cette fiche"],
  ])("does not infer a free plan on rejected private read (%i)", async (status, message, expected) => {
    api.mockRejectedValueOnce(new QmapsRequestError(status, message));
    await mount();
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent(expected));
    expect(host).not.toHaveTextContent("Aucun abonnement enregistré");
    expect(host.querySelector("button")).toBeNull();
  });

  it("can reread the owner's subscription after an unavailable route is deployed", async () => {
    api.mockRejectedValueOnce(new QmapsRequestError(404, "Introuvable"))
      .mockResolvedValueOnce({ placeId: place, subscription: null });
    await mount();
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Statut d’abonnement indisponible"));
    expect(host).not.toHaveTextContent("Aucun abonnement enregistré");
    const retry = host.querySelector("button");
    expect(retry).toHaveTextContent("Réessayer");
    await act(async () => retry!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucun abonnement enregistré pour cette fiche."));
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([
      [endpoint(ownerA), "GET"], [endpoint(ownerA), "GET"],
    ]);
  });

  it("allows only an explicit GET to recover a suspended subscription read", async () => {
    vi.useFakeTimers();
    let finishOld: (value: unknown) => void = () => {};
    api.mockReturnValueOnce(new Promise(resolve => { finishOld = resolve; }))
      .mockResolvedValueOnce({ placeId: place, subscription: null });
    await mount();

    expect(host).toHaveTextContent("Vérification de l’abonnement…");
    expect(host.querySelector("button")).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(8_100));

    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de vérifier l’abonnement");
    expect(api).toHaveBeenCalledTimes(1);
    expect(api.mock.calls[0][2]?.aborted).toBe(true);
    expect(host).not.toHaveTextContent("Aucun abonnement enregistré");
    const retry = host.querySelector("button");
    expect(retry).toHaveTextContent("Réessayer de vérifier");
    await act(async () => retry!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucun abonnement enregistré pour cette fiche."));

    await act(async () => finishOld({ placeId: place, subscription: {
      plan: "premium", status: "active", currentPeriodStart: null, currentPeriodEnd: null, cancelAtPeriodEnd: false,
    } }));
    expect(host).not.toHaveTextContent("premium");
    expect(api.mock.calls.map(([path, method]) => [path, method])).toEqual([
      [endpoint(ownerA), "GET"], [endpoint(ownerA), "GET"],
    ]);
  });

  it("refuses wrong place IDs and unexpected provider identifiers", async () => {
    api.mockResolvedValueOnce({ placeId: ownerA, subscription: null });
    await mount();
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de vérifier"));
    expect(host).not.toHaveTextContent("Aucun abonnement enregistré");

    api.mockResolvedValueOnce({ placeId: place, subscription: {
      plan: "pro", status: "active", currentPeriodStart: null,
      currentPeriodEnd: null, cancelAtPeriodEnd: false, providerCustomerId: "cus_private",
    } });
    await act(async () => root.render(<QueryClientProvider client={client}>
      <OwnedSubscriptionStatus key="new" place={place} viewer={ownerB} />
    </QueryClientProvider>));
    await vi.waitFor(() => expect(api).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de vérifier"));
    expect(host).not.toHaveTextContent("cus_private");
  });

  it("never displays a late receipt from the previous account", async () => {
    let finishOld: (value: unknown) => void = () => {};
    const oldRequest = new Promise<unknown>(resolve => { finishOld = resolve; });
    api.mockImplementation(async path => path.includes(ownerA) ? await oldRequest : {
      placeId: place, subscription: { plan: "starter", status: "incomplete",
        currentPeriodStart: null, currentPeriodEnd: null, cancelAtPeriodEnd: false },
    });
    await mount(ownerA);
    await vi.waitFor(() => expect(api).toHaveBeenCalledTimes(1));
    await mount(ownerB);
    await vi.waitFor(() => expect(host).toHaveTextContent("starter"));
    await act(async () => finishOld({ placeId: place, subscription: {
      plan: "premium", status: "active", currentPeriodStart: null,
      currentPeriodEnd: null, cancelAtPeriodEnd: false,
    } }));
    expect(host).toHaveTextContent("starter");
    expect(host).not.toHaveTextContent("premium");
    expect(api.mock.calls.every(([, method]) => method === "GET")).toBe(true);
  });
});
