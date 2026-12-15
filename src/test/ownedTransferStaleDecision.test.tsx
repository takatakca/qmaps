import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedTransferQueue from "@/components/account/OwnedTransferQueue";
import OwnedWorkspace from "@/pages/OwnedWorkspace";

const base = "/api/v1/browser/console/owner-transfers";
const admin = "381a0000-0000-4000-8000-000000000001";
const otherAdmin = "381a0000-0000-4000-8000-000000000002";
const queue = base + "?account=" + admin;
const row = {
  id: "381a0000-0000-4000-8000-000000000010", placeId: "381a0000-0000-4000-8000-000000000011",
  currentOwnerId: "381a0000-0000-4000-8000-000000000012", requestedOwnerId: "381a0000-0000-4000-8000-000000000013",
  placeName: "Premier commerce", reason: null, createdAt: "2026-12-10T14:20:30Z", approvalAvailable: true,
};
const next = { ...row, id: "381a0000-0000-4000-8000-000000000020", placeId: "381a0000-0000-4000-8000-000000000021", placeName: "Second commerce" };
const { id, placeId, currentOwnerId, requestedOwnerId } = row;
const parties = { placeId, currentOwnerId, requestedOwnerId };
const pending = { id, ...parties, status: "pending", decidedByViewer: false, decidedAt: null, note: null, attributionConfirmed: false };
const exact = base + "/" + id + "?account=" + admin;
const approve = base + "/" + id + "/approve?account=" + admin;
const reject = base + "/" + id + "/reject?account=" + admin;
const stale = "La demande ou le propriétaire a changé.";
const confirmed = "Transfert approuvé et attribution confirmée.";
const approved = { ...pending, status: "approved", decidedByViewer: true,
  decidedAt: "2026-12-10T15:00:00Z", attributionConfirmed: true };
const examine = "Examiner le transfert";
const reread = "Relire le reçu du transfert";
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

const item = (name: string) => [...host.querySelectorAll("li")].find(node => node.querySelector("a")?.textContent === name) ?? null;
const button = (label: string, inArea: ParentNode | null = host) => [...inArea?.querySelectorAll("button") ?? []]
  .find(candidate => candidate.textContent?.trim() === label);
const responseError = (status: number, error: string) => Response.json({ error }, { status });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient();
  notifyManager.setNotifyFunction(callback => { act(callback); });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  cache.clear();
  notifyManager.setNotifyFunction(callback => callback());
  vi.unstubAllGlobals();
});

async function mount(viewer = admin) {
  await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <OwnedTransferQueue userId={viewer} onVerifySession={vi.fn()} />
  </MemoryRouter></QueryClientProvider>));
}
async function mountWorkspace() {
  await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter initialEntries={["/console"]}
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Routes>
    <Route path="/console" element={<OwnedWorkspace />} />
    <Route path="/compte" element={<OwnedWorkspace />} />
  </Routes></MemoryRouter></QueryClientProvider>));
}
function serve(send: (url: string, options: RequestInit) => Response | Promise<Response>) {
  const request = vi.fn(async (url: string, options: RequestInit) => send(url, options));
  vi.stubGlobal("fetch", request);
  return {
    request,
    reads: () => request.mock.calls.filter(([, options]) => (options.method ?? "GET") === "GET").map(([url]) => url),
    writes: () => request.mock.calls.filter(([, options]) => (options.method ?? "GET") !== "GET").map(([url]) => url),
  };
}

async function click(label: string, listingName = row.placeName) {
  const get = () => button(label, item(listingName));
  await vi.waitFor(() => expect(get(), label).toBeEnabled());
  await act(async () => get()!.click());
}
async function confirmDecision(label: string) {
  const consent = item(row.placeName)!.querySelector<HTMLInputElement>('input[type="checkbox"]');
  await act(async () => consent!.click());
  await click(label);
}
async function approveFirst() {
  await click(examine);
  await click("Approuver le transfert");
  await confirmDecision("Confirmer le transfert");
}

describe("reprise des décisions de transfert dans la console autonome", () => {
  it("refreshes a definitive 409 and permits an explicit rejection without repeating the approval", async () => {
    let available = true;
    let rejected = false;
    const { reads, writes } = serve((url, options) => {
      if (url === queue) return Response.json(rejected ? [next] : [{ ...row, approvalAvailable: available }, next]);
      if (url === exact) return Response.json(pending);
      if (url === approve && options.method === "POST") {
        expect(JSON.parse(String(options.body))).toEqual({ confirmed: true, note: null, expected: parties });
        available = false;
        return responseError(409, stale);
      }
      if (url === reject && options.method === "POST") {
        rejected = true;
        return Response.json({ ...pending, status: "rejected", decidedAt: "2026-12-10T15:00:00Z", decidedByViewer: true });
      }
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mount();
    await approveFirst();
    await vi.waitFor(() => expect(host).toHaveTextContent(stale));
    expect(host).not.toHaveTextContent(confirmed);
    expect(button(reread)).toBeUndefined();
    expect(reads()).toEqual([queue, queue]);
    expect(writes()).toEqual([approve]);

    await click(examine);
    expect(button("Approuver le transfert", item(row.placeName))).toBeDisabled();
    expect(item(row.placeName)).toHaveTextContent("Le transfert ne peut pas être approuvé dans l’état actuel.");
    await click("Refuser le transfert");
    expect(writes()).toEqual([approve]);
    await confirmDecision("Confirmer le refus du transfert");
    await vi.waitFor(() => {
      expect(host).toHaveTextContent("Refus du transfert confirmé.");
      expect(item(row.placeName)).toBeNull();
      expect(button(examine, item(next.placeName))).toBeEnabled();
    });
    expect(writes()).toEqual([approve, reject]);
    expect(reads()).toEqual([queue, queue, queue]);
  });

  it.each([409, 503])("preserves an ambiguous decision and blocks any other send after HTTP %s", async status => {
    const { reads, writes } = serve((url, options) => {
      if (url === queue) return Response.json([row, next]);
      if (url === approve && options.method === "POST") return responseError(status, "Réponse de recette non confirmée");
      if (url === exact) return Response.json(pending);
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mount();
    await approveFirst();
    await vi.waitFor(() => expect(button(reread)).toBeEnabled());
    expect(button(examine, item(row.placeName))).toBeDisabled();
    expect(button(examine, item(next.placeName))).toBeDisabled();
    await act(async () => button(examine, item(next.placeName))!.click());
    await act(async () => button(reread)!.click());
    await vi.waitFor(() => expect(button(reread)).toBeEnabled());
    expect(reads()).toEqual([queue, exact, exact]);
    expect(writes()).toEqual([approve]);
    expect(host).not.toHaveTextContent(confirmed);
  });

  it("keeps the pending receipt available when the public listing is opened", async () => {
    const { writes } = serve((url, options) => {
      if (url === queue) return Response.json([row]);
      if (url === approve && options.method === "POST") return responseError(503, "Réponse de recette non confirmée");
      if (url === exact) return responseError(503, "Reçu temporairement indisponible");
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mount();
    await vi.waitFor(() => expect(item(row.placeName)?.querySelector("a")).toBeInTheDocument());
    expect(item(row.placeName)?.querySelector("a")).not.toHaveAttribute("target");
    await approveFirst();
    await vi.waitFor(() => expect(button(reread)).toBeEnabled());
    const listing = item(row.placeName)?.querySelector("a");
    expect(listing).toHaveAttribute("href", `/business/${placeId}?annuaire=qmaps`);
    expect(listing).toHaveAttribute("target", "_blank");
    expect(listing).toHaveAttribute("rel", "noopener");
    expect(listing).toHaveAccessibleName(`${row.placeName} (nouvel onglet)`);
    expect(writes()).toEqual([approve]);
  });

  it.each([false, true])("reopens the exact receipt after navigating away, with first read still in flight: %s", async held => {
    let committed = false;
    let readsOfReceipt = 0;
    let firstSignal: AbortSignal | null | undefined;
    let finishFirst!: (value: Response) => void;
    const firstRead = new Promise<Response>(resolve => { finishFirst = resolve; });
    const { reads, writes } = serve((url, options) => {
      if (url === "/api/v1/browser/me") return Response.json({ id: admin, handle: "qa-admin", roles: ["admin"] });
      if (url === `/api/v1/browser/console?account=${admin}`)
        return Response.json({ places: 2, accounts: 4, media: 0, database: "PostgreSQL", owner_transfers_available: true });
      if (url === queue) return Response.json(committed ? [next] : [row, next]);
      if (url === approve && options.method === "POST") {
        committed = true;
        return responseError(503, "Réponse de recette non confirmée");
      }
      if (url === exact) {
        if (++readsOfReceipt > 1) return Response.json(approved);
        firstSignal = options.signal;
        return held ? firstRead : responseError(503, "Reçu temporairement indisponible");
      }
      if (options.method === "GET") return Response.json([]);
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mountWorkspace();
    await approveFirst();
    await vi.waitFor(() => {
      expect(readsOfReceipt).toBe(1);
      if (held) expect(button(reread)).toBeDisabled();
      else expect(button(reread)).toBeEnabled();
    });

    await act(async () => host.querySelector<HTMLAnchorElement>('header a[href="/compte"]')!.click());
    await vi.waitFor(() => expect(host.querySelector("h1")).toHaveTextContent("Mon espace QMAPS"));
    expect(button(reread)).toBeUndefined();
    await act(async () => host.querySelector<HTMLAnchorElement>('header a[href="/console"]')!.click());
    await vi.waitFor(() => expect(item(next.placeName)).toBeInTheDocument());
    expect(button(reread)).toBeEnabled();
    expect(button(examine, item(next.placeName))).toBeDisabled();
    expect(item(row.placeName)).toBeNull();
    expect(reads().filter(url => url === exact)).toEqual([exact]);
    if (held) {
      expect(firstSignal?.aborted).toBe(true);
      await act(async () => { finishFirst(Response.json(approved)); await firstRead; });
      expect(button(reread)).toBeEnabled();
      expect(host).not.toHaveTextContent(confirmed);
    }

    await act(async () => button(reread)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(confirmed));
    expect(button(examine, item(next.placeName))).toBeEnabled();
    expect(button(reread)).toBeUndefined();
    expect(reads().filter(url => url === exact)).toEqual([exact, exact]);
    expect(writes()).toEqual([approve]);
  });

  it("does not restore the old receipt after another verified administrator takes over", async () => {
    let viewer = admin;
    const newQueue = base + "?account=" + otherAdmin;
    const { reads, writes } = serve((url, options) => {
      if (url === "/api/v1/browser/me") return Response.json({ id: viewer, handle: "qa-admin", roles: ["admin"] });
      if (url.startsWith("/api/v1/browser/console?account="))
        return Response.json({ places: 2, accounts: 4, media: 0, database: "PostgreSQL", owner_transfers_available: true });
      if (url === queue) return Response.json([row]);
      if (url === newQueue) return Response.json([next]);
      if (url === approve && options.method === "POST") return responseError(503, "Réponse de recette non confirmée");
      if (url === exact) return viewer === admin ? responseError(503, "Reçu temporairement indisponible")
        : responseError(409, "Session modifiée");
      if (options.method === "GET") return Response.json([]);
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mountWorkspace();
    await approveFirst();
    await vi.waitFor(() => expect(button(reread)).toBeEnabled());
    viewer = otherAdmin;
    await act(async () => button(reread)!.click());
    const verify = () => host.querySelector<HTMLButtonElement>('button[aria-label="Vérifier ma connexion pour les transferts de gestion"]');
    await vi.waitFor(() => expect(verify()).toBeEnabled());
    await act(async () => verify()!.click());
    await vi.waitFor(() => expect(button(examine, item(next.placeName))).toBeEnabled());
    expect(button(reread)).toBeUndefined();
    expect(item(row.placeName)).toBeNull();
    expect(reads().filter(url => url === exact)).toEqual([exact, exact]);
    expect(writes()).toEqual([approve]);
  });

  it("does not reload the old administrator's queue after an exact conflict arrives after a change of account", async () => {
    const newQueue = base + "?account=" + otherAdmin;
    let finish!: (value: Response) => void;
    const late = new Promise<Response>(resolve => { finish = resolve; });
    const { request, reads, writes } = serve((url, options) => {
      if (url === queue) return Response.json([row]);
      if (url === newQueue) return Response.json([next]);
      if (url === approve && options.method === "POST") return late;
      throw new Error("Unexpected synthetic HTTP request");
    });
    await mount();
    await approveFirst();
    const active = request.mock.calls.find(([url]) => url === approve)?.[1].signal;
    expect(active?.aborted).toBe(false);
    await mount(otherAdmin);
    await vi.waitFor(() => expect(button(examine, item(next.placeName))).toBeEnabled());
    expect(active?.aborted).toBe(true);
    await act(async () => finish(responseError(409, stale)));
    expect(reads()).toEqual([queue, newQueue]);
    expect(writes()).toEqual([approve]);
    expect(host).not.toHaveTextContent(stale);
    expect(host).not.toHaveTextContent(row.placeName);
    expect(button(examine, item(next.placeName))).toBeEnabled();
  });
});
