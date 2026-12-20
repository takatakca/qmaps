import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { notifyManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QmapsUser } from "@/lib/ownedApi";
import OwnedWorkspace from "@/pages/OwnedWorkspace";

const api = "/api/v1/browser/";
const route = "/compte?onglet=conversations";
const viewer = { id: "05300000-0000-4000-8000-000000000001", handle: "recette-conversations", roles: ["user"], messaging_available: true };
const other = { ...viewer, id: "05300000-0000-4000-8000-000000000002", handle: "autre-compte-recette" };
const peer = { id: "05300000-0000-4000-8000-000000000003", display_name: "Correspondant de recette", avatar_url: null };
const self = { id: viewer.id, display_name: "Compte de recette", avatar_url: null };
const id = "05300000-0000-4000-8000-000000000004";
const unrelatedId = "05300000-0000-4000-8000-000000000005";
const threadRoute = route + "&fil=" + id;
const stamp = "2026-12-20T05:30:00.000Z";
const summary = {
  id, created_at: stamp, updated_at: stamp,
  last_message: "Aperçu privé de la conversation", last_message_at: stamp, unread_count: 1, participants: [peer],
};
const message = {
  id: "05300000-0000-4000-8000-000000000006", conversation_id: id,
  sender_id: peer.id, body: "Message privé du fil exact", is_read: false, created_at: stamp,
};
const conversation = { id, created_at: stamp, updated_at: stamp };
const exactThread = { conversation, participants: [self, peer], messages: [message], hasOlderMessages: false };
const listPath = (account = viewer.id) => api + "me/conversations?account=" + account;
const threadPath = (account = viewer.id) => api + "me/conversations/" + id + "?account=" + account;
const response = (status: number, message: string) => Response.json({ error: message }, { status });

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
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
});

async function open(path: string, {
  identity = () => viewer,
  list = () => Response.json([summary]),
  thread = () => Response.json(exactThread),
}: {
  identity?: () => QmapsUser | null;
  list?: () => Response;
  thread?: () => Response;
} = {}) {
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method !== "GET") throw new Error("Unexpected write: " + url);
    if (url === api + "me") {
      const account = identity();
      return account ? Response.json(account) : response(401, "Connexion requise");
    }
    if (url.startsWith(api + "me/publication-terms?")) return Response.json({ version: "recette", accepted: true });
    if (url.startsWith(api + "places?") || url.startsWith(api + "me/places?")) return Response.json([]);
    if (url === listPath()) return list();
    if (url === listPath(other.id)) return Response.json([]);
    if (url === threadPath()) return thread();
    return response(404, "Route de recette inconnue");
  });
  vi.stubGlobal("fetch", fetcher);
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/compte" element={<OwnedWorkspace />} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>));
  const privateTraffic = () => fetcher.mock.calls.filter(([url]) => url.startsWith(api + "me/conversations"));
  return { all: () => fetcher.mock.calls, privateTraffic };
}

function link(href: string) {
  return host.querySelector<HTMLAnchorElement>('a[href="' + href + '"]');
}

function verifyButton() {
  return [...host.querySelectorAll("button")].find(button => /Vérifier ma connexion/i.test(button.textContent ?? ""));
}

async function follow(href: string) {
  await vi.waitFor(() => expect(link(href)).toBeInTheDocument());
  await act(async () => link(href)!.click());
}

const browserGet = expect.objectContaining({ method: "GET", cache: "no-store", credentials: "same-origin" });
function onlyReads(requests: [string, RequestInit][]) {
  expect(requests.every(([url, init]) => url.startsWith(api) && init.method === "GET")).toBe(true);
  expect(requests.some(([url]) => /\/read(?:\?|$)/.test(url))).toBe(false);
}

describe("consultation des conversations du compte QMAPS", () => {
  it.each([
    { id: viewer.id, handle: viewer.handle, roles: viewer.roles },
    { ...viewer, messaging_available: false },
    null,
  ])("ne lance aucune lecture de conversation sans compte habilité (%j)", async identity => {
    const requests = await open(threadRoute, { identity: () => identity });
    expect(requests.all()).toContainEqual([api + "me", browserGet]);
    expect(link(route)).toBeNull();
    expect(requests.privateTraffic()).toEqual([]);
    expect(host).not.toHaveTextContent(message.body);
    onlyReads(requests.all());
  });

  it("ouvre la liste sur demande, relit le fil exact et revient à la liste sans marquer le message comme lu", async () => {
    const requests = await open("/compte");
    await vi.waitFor(() => expect(link(route)).toHaveAccessibleName("Mes conversations"));
    expect(requests.privateTraffic()).toEqual([]);

    await follow(route);
    await vi.waitFor(() => expect(host).toHaveTextContent(summary.last_message));
    expect(link(threadRoute)).toHaveTextContent(peer.display_name);
    expect(requests.privateTraffic()).toEqual([[listPath(), browserGet]]);

    await follow(threadRoute);
    await vi.waitFor(() => expect(host).toHaveTextContent(message.body));
    expect(requests.privateTraffic().slice(0, 2)).toEqual([[listPath(), browserGet], [threadPath(), browserGet]]);
    const returnLink = [...host.querySelectorAll<HTMLAnchorElement>('a[href="' + route + '"]')]
      .find(anchor => /Retour/i.test(anchor.textContent ?? ""));
    expect(returnLink).toBeInTheDocument();
    await act(async () => returnLink!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(summary.last_message));
    expect(host).not.toHaveTextContent(message.body);
    expect(requests.privateTraffic().filter(([url]) => url.startsWith(api + "me/conversations/"))).toEqual([[threadPath(), browserGet]]);
    onlyReads(requests.all());
  });

  it("affiche l’échec hors ligne et permet de relire la liste par une action explicite", async () => {
    const previousOnlineState = onlineManager.isOnline();
    const list = vi.fn(() => Response.json([summary])).mockImplementationOnce(() => {
      throw new TypeError("Échec réseau simulé");
    });
    const requests = await open("/compte", { list });
    const retry = () => [...host.querySelectorAll("button")]
      .find(button => button.textContent?.trim() === "Relire les conversations");
    try {
      await vi.waitFor(() => expect(link(route)).toBeInTheDocument());
      await act(async () => onlineManager.setOnline(false));
      await follow(route);
      await vi.waitFor(() => expect(retry()).toBeEnabled());
      expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de vérifier cette lecture");
      expect(host).not.toHaveTextContent(summary.last_message);
      expect(requests.privateTraffic()).toEqual([[listPath(), browserGet]]);

      await act(async () => onlineManager.setOnline(true));
      expect(requests.privateTraffic()).toHaveLength(1);
      await act(async () => retry()!.click());
      await vi.waitFor(() => expect(host).toHaveTextContent(summary.last_message));
      expect(requests.privateTraffic()).toEqual([[listPath(), browserGet], [listPath(), browserGet]]);
      onlyReads(requests.all());
    } finally {
      await act(async () => onlineManager.setOnline(previousOnlineState));
    }
  });

  it.each([
    { ...exactThread, conversation: { ...conversation, id: unrelatedId }, messages: [{ ...message, conversation_id: unrelatedId }] },
    { ...exactThread, participants: [peer] },
  ])("refuse une réponse qui ne prouve pas le fil ou la participation du compte", async invalid => {
    const requests = await open(threadRoute, { thread: () => Response.json(invalid) });
    await vi.waitFor(() => expect(requests.privateTraffic()).toContainEqual([threadPath(), browserGet]));
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toBeInTheDocument());
    expect(host).not.toHaveTextContent(message.body);
    onlyReads(requests.all());
  });

  it("écarte une adresse de conversation ambiguë avant toute lecture privée", async () => {
    const requests = await open(threadRoute + "&fil=" + unrelatedId);
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Conversation introuvable."));
    expect(requests.privateTraffic()).toEqual([]);
    onlyReads(requests.all());
  });

  it("relit le même fil après vérification du même compte", async () => {
    const thread = vi.fn(() => Response.json(exactThread));
    thread.mockReturnValueOnce(response(409, "Session modifiée"));
    const requests = await open(threadRoute, { thread });
    await vi.waitFor(() => expect(verifyButton()).toBeEnabled());
    expect(host).not.toHaveTextContent(message.body);

    const before = requests.all().length;
    await act(async () => verifyButton()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(message.body));
    expect(requests.all().slice(before)).toEqual([[api + "me", browserGet], [threadPath(), browserGet]]);
    onlyReads(requests.all());
  });

  it("retire les anciennes données après un refus et ne relit pas l’ancien fil pour le nouveau compte", async () => {
    let current = viewer;
    const requests = await open(route, {
      identity: () => current,
      thread: () => response(401, "Connexion requise"),
    });
    await vi.waitFor(() => expect(host).toHaveTextContent(summary.last_message));
    await follow(threadRoute);
    await vi.waitFor(() => expect(verifyButton()).toBeEnabled());
    expect(host).not.toHaveTextContent(message.body);

    const before = requests.all().length;
    current = other;
    await act(async () => verifyButton()!.click());
    await vi.waitFor(() => expect(requests.all().slice(before)).toContainEqual([api + "me", browserGet]));
    expect(host).not.toHaveTextContent(summary.last_message);
    expect(host).not.toHaveTextContent(message.body);
    expect(host).not.toHaveTextContent(peer.display_name);
    expect(requests.all().slice(before).filter(([url]) => url.startsWith(api + "me/conversations"))
      .every(([url]) => url === listPath(other.id))).toBe(true);
    onlyReads(requests.all());
  });
});
