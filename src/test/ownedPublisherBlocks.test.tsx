import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";

const api = "/api/v1/browser/";
const entry = "/compte?onglet=editeurs-bloques";
const viewer = { id: "1c94d892-3bc2-5237-99a2-71502232c0cc", handle: "recette", roles: ["user"], publisher_block_management_available: true };
const other = { ...viewer, id: "780b1e80-27f4-4922-8629-1ea7dd0324f3" };
const block = { id: "1944a6d1-a00d-49b9-84b0-c480074e3f26", label: "Éditeur privé de recette" };
const listPath = (account = viewer.id) => api + "me/publisher-blocks?account=" + account;
const deletePath = api + `me/publisher-blocks/${block.id}?account=${viewer.id}`;
const rows = (items = [block], account = viewer.id) => Response.json({ account, items });
const button = (label: string) => [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === label);
const manageLink = () => host.querySelector<HTMLAnchorElement>(`a[href="${entry}"]`);
const unblock = () => button("Débloquer");
const confirm = () => button("Confirmer le déblocage");
const retry = () => button("Relire les éditeurs bloqués");
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => { act(callback); });
});
afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => callback());
  vi.unstubAllGlobals();
});

async function open({ route = entry, getViewer = () => viewer, reads = () => rows(), remove = () =>
  Response.json({ account: viewer.id, id: block.id, status: "unblocked" }) }: {
  route?: string; getViewer?: () => typeof viewer | null; reads?: () => Response | Promise<Response>;
  remove?: () => Response | Promise<Response>;
} = {}) {
  const request = vi.fn(async (url: string, options: RequestInit) => {
    if (url === api + "me") {
      const account = getViewer();
      return account ? Response.json(account) : Response.json({ error: "Connexion requise" }, { status: 401 });
    }
    if (url.startsWith(api + "places?")) return Response.json([]);
    if (url.startsWith(api + "me/publication-terms")) return Response.json({ version: "qa", accepted: true });
    if (url === listPath() && options.method === "GET") return reads();
    if (url === listPath(other.id) && options.method === "GET") return rows([], other.id);
    if (url === deletePath && options.method === "DELETE") return remove();
    throw new Error("Unexpected publisher blocks fixture request");
  });
  vi.stubGlobal("fetch", request);
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={[route]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <OwnedWorkspace />
      </MemoryRouter>
    </QueryClientProvider>,
  ));
  return request;
}

async function click(get: () => HTMLButtonElement | undefined) {
  await vi.waitFor(() => expect(get()).toBeEnabled());
  await act(async () => get()!.click());
}

describe("independent Web management of blocked publishers", () => {
  it("opens a private account list and requires explicit confirmation before unblocking exactly its selected row", async () => {
    const request = await open({ route: "/compte" });
    await vi.waitFor(() => expect(manageLink()).toHaveTextContent("Éditeurs bloqués"));
    expect(request.mock.calls.some(([url]) => url === listPath())).toBe(false);
    await act(async () => manageLink()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(block.label));
    expect(confirm()).toBeUndefined();
    await click(unblock);
    expect(request.mock.calls.every(([, init]) => init.method === "GET")).toBe(true);
    await act(async () => { const control = confirm()!; control.click(); control.click(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Éditeur débloqué."));
    expect(host).not.toHaveTextContent(block.label);
    expect(host).toHaveTextContent("Aucun éditeur bloqué.");
    const scoped = request.mock.calls.filter(([url]) => url.includes("publisher-blocks"));
    expect(scoped.map(([url, init]) => [init.method, url])).toEqual([["GET", listPath()], ["DELETE", deletePath]]);
    expect(scoped[0][1]).toMatchObject({ method: "GET", credentials: "same-origin", cache: "no-store", signal: expect.any(AbortSignal) });
  });

  it.each([
    ["a lost response", () => Promise.reject(new TypeError("Réponse perdue"))],
    ["another-account receipt", () => Response.json({ account: other.id, id: block.id, status: "unblocked" })],
  ])("only rereads after %s and does not confirm when the same row remains", async (_kind, remove) => {
    let state = [block];
    const request = await open({ reads: () => rows(state), remove });
    await click(unblock);
    await click(confirm);
    await vi.waitFor(() => expect(retry()).toBeEnabled());
    expect(host).toHaveTextContent("Le déblocage n’a pas pu être confirmé.");
    expect(host).not.toHaveTextContent("Éditeur débloqué.");
    expect(unblock()).toBeDisabled();
    expect(confirm()).toBeUndefined();
    expect(request.mock.calls.filter(([url]) => url.includes("publisher-blocks")).map(([, init]) => init.method)).toEqual(["GET", "DELETE", "GET"]);
    state = [];
    await click(retry);
    await vi.waitFor(() => expect(host).toHaveTextContent("Cet éditeur n’est plus bloqué pour ce compte."));
    expect(host).not.toHaveTextContent("Éditeur débloqué.");
    expect(request.mock.calls.filter(([url]) => url.includes("publisher-blocks")).map(([, init]) => init.method)).toEqual(["GET", "DELETE", "GET", "GET"]);
  });

  it("bounds stalled response bodies and confirms absence through a manual reread without sending another DELETE", async () => {
    const openBodies: ReadableStreamDefaultController<Uint8Array>[] = [];
    const stalledBody = () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        openBodies.push(controller);
        controller.enqueue(new TextEncoder().encode('{"account":'));
      },
    }), { headers: { "Content-Type": "application/json" } });
    let reads = 0;
    const request = await open({ reads: () => {
      reads += 1;
      return reads === 1 ? rows() : reads === 2 ? stalledBody() : rows([]);
    }, remove: stalledBody });
    const calls = () => request.mock.calls.filter(([url]) => url.includes("publisher-blocks"));
    await click(unblock);
    vi.useFakeTimers();
    try {
      await act(async () => confirm()!.click());
      expect(calls().map(([, init]) => init.method)).toEqual(["GET", "DELETE"]);
      await act(async () => vi.advanceTimersByTimeAsync(8_000));
      expect(calls().map(([, init]) => init.method)).toEqual(["GET", "DELETE", "GET"]);
      expect(calls()[1][1].signal?.aborted).toBe(true);
      expect(calls()[2][1].signal?.aborted).toBe(false);
      await act(async () => vi.advanceTimersByTimeAsync(8_000));
      expect(calls()[2][1].signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
      openBodies.forEach(controller => controller.close());
    }
    expect(host).toHaveTextContent("Impossible de vérifier les éditeurs bloqués.");
    await click(retry);
    await vi.waitFor(() => expect(host).toHaveTextContent("Cet éditeur n’est plus bloqué pour ce compte."));
    expect(host).not.toHaveTextContent("Éditeur débloqué.");
    expect(calls().map(([url, init]) => [init.method, url]))
      .toEqual([["GET", listPath()], ["DELETE", deletePath], ["GET", listPath()], ["GET", listPath()]]);
  });

  it("rejects a malformed or other-account list before showing any private detail", async () => {
    let finish!: (response: Response) => void;
    const first = new Promise<Response>(resolve => { finish = resolve; });
    let attempt = 0;
    const request = await open({ reads: () => ++attempt === 1 ? first : rows([]) });
    await vi.waitFor(() => expect(request.mock.calls.some(([url]) => url === listPath())).toBe(true));
    expect(host).not.toHaveTextContent(block.label);
    await act(async () => finish(rows([block], other.id)));
    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier les éditeurs bloqués."));
    expect(unblock()).toBeUndefined();
    expect(host).not.toHaveTextContent(block.label);
    await click(retry);
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucun éditeur bloqué."));
    expect(request.mock.calls.every(([, init]) => init.method === "GET")).toBe(true);
  });

  it("clears old details and never rereads or replays a changed account’s decision", async () => {
    let current = viewer;
    const request = await open({ getViewer: () => current, remove: () => {
      current = other;
      return Response.json({ error: "Session modifiée" }, { status: 409 });
    } });
    await click(unblock);
    await click(confirm);
    await vi.waitFor(() => expect(button("Vérifier ma connexion")).toBeEnabled());
    expect(host).not.toHaveTextContent(block.label);
    expect(unblock()).toBeUndefined();
    expect(confirm()).toBeUndefined();
    expect(request.mock.calls.filter(([url]) => url.includes("publisher-blocks")).map(([, init]) => init.method)).toEqual(["GET", "DELETE"]);
    await click(() => button("Vérifier ma connexion"));
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucun éditeur bloqué."));
    expect(request.mock.calls.filter(([url]) => url.includes("publisher-blocks")).map(([url, init]) => [init.method, url]))
      .toEqual([["GET", listPath()], ["DELETE", deletePath], ["GET", listPath(other.id)]]);
  });

  it("rereads the same verified account without restoring an old confirmation", async () => {
    let reads = 0;
    const fresh = { ...block, label: "Libellé frais de recette" };
    const request = await open({ reads: () => rows(++reads === 1 ? [block] : [fresh]),
      remove: () => Response.json({ error: "Connexion requise" }, { status: 401 }) });
    await click(unblock);
    await click(confirm);
    expect(host).not.toHaveTextContent(block.label);
    await click(() => button("Vérifier ma connexion"));
    await vi.waitFor(() => expect(host).toHaveTextContent(fresh.label));
    expect(confirm()).toBeUndefined();
    expect(unblock()).toBeEnabled();
    expect(request.mock.calls.map(([url, init]) => [init.method, url]))
      .toEqual([["GET", api + "me"], ["GET", listPath()], ["DELETE", deletePath], ["GET", api + "me"], ["GET", listPath()]]);
  });

  it.each([null, { ...viewer, publisher_block_management_available: false }])("never attempts the private Web route for an unsupported or anonymous account", async account => {
    const request = await open({ getViewer: () => account });
    await vi.waitFor(() => expect(host).toHaveTextContent(account ? "Ce parcours n’est pas disponible" : "Identifiant"));
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me"]);
    expect(unblock()).toBeUndefined();
  });
});
