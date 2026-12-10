import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MerchantNotifications from "@/pages/MerchantNotifications";
import type { NotificationRecord } from "@/lib/social";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(),
  user: { id: "owner-a", handle: "owner-a", roles: ["merchant"] } as { id: string; handle: string; roles: string[] } | null,
  authLoading: false,
}));
vi.mock("@/hooks/useOwnedAccount", () => ({ useOwnedAccount: () => ({ user: fake.user, loading: fake.authLoading, refresh: vi.fn() }) }));
vi.mock("@/components/MerchantBottomNav", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedMessagingLogin", () => ({ default: () => <p>Connexion QMAPS indépendante</p> }));

const alert = (id: string, owner: string, title: string, link: string | null = null): NotificationRecord => ({
  id, user_id: owner, title, link, body: "Information enregistrée du compte.", type: "system",
  image_url: null, is_read: false, created_at: "2026-11-30T12:00:00Z",
});

let rows: NotificationRecord[];
let readDenied: boolean;
let writeMode: "allow" | "deny" | "empty";
let readA: Promise<void> | null;
let writeGate: Promise<void> | null;
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.user = { id: "owner-a", handle: "owner-a", roles: ["merchant"] };
  fake.authLoading = false;
  readDenied = false;
  writeMode = "allow";
  readA = null;
  writeGate = null;
  rows = [
    alert("a-one", "owner-a", "Un client vous a écrit", "/merchant/messages"),
    alert("a-two", "owner-a", "Mise à jour du commerce", "//example.ca"),
    alert("b-one", "owner-b", "Notification de l’autre compte"),
  ];
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  fake.fetch.mockReset().mockImplementation(async (raw: string, options: RequestInit) => {
    const url = new URL(raw, "https://qmaps.invalid");
    expect(url.pathname.startsWith("/api/v1/browser/me/notifications")).toBe(true);
    expect(options.credentials).toBe("same-origin");
    expect(options.cache).toBe("no-store");
    const account = url.searchParams.get("account");
    if (!account) throw new Error("Aucun compte QMAPS");
    const owned = rows.filter(item => item.user_id === account);
    if ((options.method ?? "GET") === "GET") {
      if (readDenied) return Response.json({ error: "Denied" }, { status: 403 });
      if (account === "owner-a" && readA) await readA;
      return Response.json(owned);
    }
    expect(options.method).toBe("PATCH");
    if (writeGate) await writeGate;
    if (writeMode === "deny") return Response.json({ error: "Denied" }, { status: 403 });
    if (url.pathname === "/api/v1/browser/me/notifications/read") {
      if (writeMode === "empty") return Response.json([]);
      const changed = owned.filter(item => !item.is_read);
      for (const item of changed) item.is_read = true;
      return Response.json({ updatedCount: changed.length });
    }
    if (writeMode === "empty") return Response.json([]);
    const match = url.pathname.match(/\/api\/v1\/browser\/me\/notifications\/([^/]+)\/read$/);
    if (!match) throw new Error("Route de notification inattendue");
    const target = owned.find(item => item.id === decodeURIComponent(match[1]));
    if (!target) return Response.json({ error: "Introuvable" }, { status: 404 });
    target.is_read = true;
    return Response.json({ id: target.id, is_read: true });
  });
  vi.stubGlobal("fetch", fake.fetch);
});

afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(
    <MemoryRouter initialEntries={["/merchant/notifications"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <QueryClientProvider client={cache}>
        <Routes>
          <Route path="/merchant/notifications" element={<MerchantNotifications />} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  ));
}

const button = (label: string) => Array.from(host.querySelectorAll("button"))
  .find(item => item.textContent?.trim() === label);

async function click(label: string) {
  const action = button(label);
  expect(action).toBeDefined();
  await act(async () => { action?.click(); });
}

async function show(text: string) {
  for (let attempt = 0; attempt < 100 && !host.textContent?.includes(text); attempt++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  expect(host).toHaveTextContent(text);
}

describe("Notifications réelles du compte marchand", () => {
  it("attend la session et n’affiche que les notifications et liens internes autorisés", async () => {
    fake.authLoading = true;
    await render();
    expect(host).toHaveTextContent("Chargement de la session");
    expect(fake.fetch).not.toHaveBeenCalled();

    fake.authLoading = false;
    await render();
    await show("Un client vous a écrit");
    expect(host).toHaveTextContent("Mise à jour du commerce");
    expect(host).not.toHaveTextContent("Notification de l’autre compte");
    expect(host).not.toHaveTextContent("Paiement confirmé");
    const links = [...host.querySelectorAll("li a")].map(node => node.getAttribute("href"));
    expect(links).toEqual(["/merchant/messages"]);
  });

  it("écarte une lecture de l’ancien compte encore en attente et masque tout après déconnexion", async () => {
    let finishA!: () => void;
    readA = new Promise(resolve => { finishA = resolve; });
    await render();
    await show("Chargement des notifications");
    expect(fake.fetch).toHaveBeenCalledTimes(1);

    fake.user = { id: "owner-b", handle: "owner-b", roles: ["merchant"] };
    await render();
    await show("Notification de l’autre compte");
    await act(async () => finishA());
    expect(host).not.toHaveTextContent("Un client vous a écrit");
    expect(host).toHaveTextContent("Notification de l’autre compte");

    fake.user = null;
    await render();
    await show("Connexion QMAPS indépendante");
    expect(host).not.toHaveTextContent("Notification de l’autre compte");
    expect(fake.fetch).toHaveBeenCalledTimes(2);
  });

  it("distingue un refus de lecture d’une liste réellement vide et permet de réessayer", async () => {
    readDenied = true;
    rows = [];
    await render();
    await show("Impossible de charger les notifications.");
    expect(host).not.toHaveTextContent("Aucune notification");
    readDenied = false;
    await click("Réessayer");
    await show("Aucune notification");
    expect(host).not.toHaveTextContent("Tout marquer comme lu");
  });

  it("ne change pas la lecture avant l’accusé de réception et la conserve après un nouvel accès", async () => {
    const dispatch = vi.spyOn(window, "dispatchEvent");
    let confirm!: () => void;
    writeGate = new Promise(resolve => { confirm = resolve; });
    await render();
    await show("2 non lues");
    await click("Marquer comme lue");
    expect(host).toHaveTextContent("2 non lues");
    expect(button("Marquer comme lue")).toBeDisabled();
    await act(async () => confirm());
    await show("1 non lue");
    expect(rows.find(row => row.id === "a-one")?.is_read).toBe(true);
    expect(rows.find(row => row.id === "b-one")?.is_read).toBe(false);
    expect(dispatch.mock.calls.some(([event]) => event.type === "qmaps:notifications-updated")).toBe(true);

    await act(async () => root.render(null));
    cache.clear();
    await render();
    await show("1 non lue");
  });

  it.each(["deny", "empty"] as const)("signale l’écriture %s sans marquer la notification comme lue", async mode => {
    const dispatch = vi.spyOn(window, "dispatchEvent");
    writeMode = mode;
    await render();
    await show("2 non lues");
    await click("Marquer comme lue");
    await show("Impossible de confirmer la lecture.");
    expect(host).toHaveTextContent("2 non lues");
    expect(button("Marquer comme lue")).toBeEnabled();
    expect(dispatch.mock.calls.some(([event]) => event.type === "qmaps:notifications-updated")).toBe(false);
  });

  it("marque en lot uniquement les notifications non lues du compte actif", async () => {
    await render();
    await show("2 non lues");
    await click("Tout marquer comme lu");
    await show("0 non lues");
    expect(rows.map(row => row.is_read)).toEqual([true, true, false]);
    expect(button("Tout marquer comme lu")).toBeUndefined();
    expect(button("Marquer comme lue")).toBeUndefined();
  });
});
