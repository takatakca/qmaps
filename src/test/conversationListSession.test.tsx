import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Messages from "@/pages/Messages";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(),
  user: { id: "client-a" } as { id: string } | null,
  loading: false,
  failed: false,
  empty: false,
  messageA: "Message privé A",
}));

vi.mock("@/hooks/useOwnedAccount", () => ({
  useOwnedAccount: () => ({ user: fake.user, loading: fake.loading, error: false, refresh: vi.fn() }),
}));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/business/BusinessMailbox", () => ({ BusinessInbox: () => null }));
vi.mock("@/components/account/OwnedMessagingLogin", () => ({
  default: () => <p>Connexion QMAPS indépendante</p>,
}));

type Gate = { promise: Promise<Response>; release: (response: Response) => void };
let responseGate: Gate | undefined;
let host: HTMLDivElement;
let root: Root;
const timestamp = "2026-12-10T12:00:00Z";

function deferred(): Gate {
  let release!: (response: Response) => void;
  const promise = new Promise<Response>(resolve => { release = resolve; });
  return { promise, release };
}

function summary(account: string, message: string) {
  const suffix = account.slice(-1).toUpperCase();
  return [{
    id: "thread-" + account,
    created_at: timestamp,
    updated_at: timestamp,
    last_message: message,
    last_message_at: timestamp,
    unread_count: account === "client-b" ? 2 : 1,
    participants: [{ id: "contact-" + account, display_name: "Contact " + suffix, avatar_url: null }],
  }];
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.user = { id: "client-a" };
  fake.loading = false;
  fake.failed = false;
  fake.empty = false;
  fake.messageA = "Message privé A";
  responseGate = undefined;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fake.fetch.mockReset().mockImplementation(async (source: string, options: RequestInit) => {
    const url = new URL(source, "https://qmaps.invalid");
    expect(url.pathname).toBe("/api/v1/browser/me/conversations");
    expect(options.method ?? "GET").toBe("GET");
    expect(options.credentials).toBe("same-origin");
    expect(options.cache).toBe("no-store");
    expect(options.headers).toEqual({});
    const account = url.searchParams.get("account");
    expect(account).toBeTruthy();
    if (fake.failed) return Response.json({ error: "Lecture indisponible" }, { status: 503 });
    if (responseGate && account === "client-a") return responseGate.promise;
    if (fake.empty) return Response.json([]);
    const message = account === "client-a" ? fake.messageA : "Message privé B";
    return Response.json(summary(account!, message));
  });
  vi.stubGlobal("fetch", fake.fetch);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
    responseGate?.release(Response.json([]));
  });
  host.remove();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Messages />
    </MemoryRouter>,
  ));
}

describe("liste des conversations liée à la session QMAPS indépendante", () => {
  it("affiche les aperçus du compte courant en lecture seule", async () => {
    await render();
    await vi.waitFor(() => expect(host).toHaveTextContent("Contact A"));
    await vi.waitFor(() => expect(host).toHaveTextContent("Message privé A"));
    expect(host).not.toHaveTextContent("Impossible de charger les conversations.");
    expect(fake.fetch).toHaveBeenCalledTimes(1);
    expect(fake.fetch.mock.calls[0][0]).toContain("account=client-a");
    expect(fake.fetch.mock.calls.every(([, options]) => (options as RequestInit).method === "GET")).toBe(true);
  });

  it("ignore l’aperçu tardif de A lorsque B a déjà chargé ses conversations", async () => {
    responseGate = deferred();
    await render();
    expect(fake.fetch).toHaveBeenCalledTimes(1);
    const held = fake.fetch.mock.calls[0];
    expect((held[1] as RequestInit).signal?.aborted).toBe(false);

    fake.user = { id: "client-b" };
    await render();
    await vi.waitFor(() => expect(host).toHaveTextContent("Message privé B"));
    await act(async () => responseGate!.release(Response.json(summary("client-a", fake.messageA))));
    expect(host).toHaveTextContent("Message privé B");
    expect(host).not.toHaveTextContent("Message privé A");
    expect((held[1] as RequestInit).signal?.aborted).toBe(true);
  });

  it("ne réaffiche pas l’aperçu après la déconnexion", async () => {
    responseGate = deferred();
    await render();
    fake.user = null;
    await render();
    expect(host).toHaveTextContent("Connexion QMAPS indépendante");
    expect(host).not.toHaveTextContent("Message privé A");
    await act(async () => responseGate!.release(Response.json(summary("client-a", fake.messageA))));
    expect(host).not.toHaveTextContent("Message privé A");
    expect(host).not.toHaveTextContent("Contact A");
  });

  it("garde la relecture la plus récente du même compte", async () => {
    responseGate = deferred();
    await render();
    fake.messageA = "Dernier aperçu confirmé";
    responseGate = undefined;
    await act(async () => window.dispatchEvent(new Event("focus")));
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier aperçu confirmé"));
    expect(host).not.toHaveTextContent("Message privé A");
  });

  it("ne lit rien tant que la session indépendante est en cours de vérification", async () => {
    fake.loading = true;
    await render();
    expect(fake.fetch).not.toHaveBeenCalled();
    expect(host).not.toHaveTextContent("Message privé A");
    fake.loading = false;
    await render();
    expect(host).toHaveTextContent("Message privé A");
    fake.loading = true;
    await render();
    expect(host).not.toHaveTextContent("Message privé A");
  });

  it("une panne de lecture ne devient pas une boîte vide et peut être relue", async () => {
    fake.failed = true;
    await render();
    expect(host).toHaveTextContent("Impossible de charger les conversations.");
    expect(host).not.toHaveTextContent("Aucun message pour l'instant!");
    expect(host).not.toHaveTextContent("Message privé A");
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Relire les conversations");
    expect(retry).toBeEnabled();
    fake.failed = false;
    await act(async () => retry!.click());
    expect(host).toHaveTextContent("Message privé A");
    expect(host).not.toHaveTextContent("Impossible de charger les conversations.");
  });

  it("présente une liste vide seulement après une lecture réussie sans participation", async () => {
    fake.empty = true;
    await render();
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucun message pour l'instant!"));
    expect(host).not.toHaveTextContent("Impossible de charger les conversations.");
    expect(fake.fetch).toHaveBeenCalledTimes(1);
  });
});
