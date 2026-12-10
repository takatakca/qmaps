import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Notifications from "@/pages/Notifications";
import type { NotificationRecord } from "@/lib/social";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(),
  user: { id: "owner-a", handle: "owner-a", roles: ["user"] } as { id: string; handle: string; roles: string[] } | null,
  authLoading: false,
}));
vi.mock("@/hooks/useOwnedAccount", () => ({ useOwnedAccount: () => ({ user: fake.user, loading: fake.authLoading, refresh: vi.fn() }) }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedMessagingLogin", () => ({ default: () => <p>Connexion QMAPS indépendante</p> }));

const item = (id: string, viewer: string, title: string, link: string | null = null): NotificationRecord => ({
  id, user_id: viewer, title, link, body: "Donnée de recette.",
  type: "system", image_url: null, is_read: false, created_at: "2026-11-30T12:00:00Z",
});

let rows: NotificationRecord[];
let failRead: boolean;
let failWrite: boolean;
let writeGate: Promise<void> | undefined;
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.user = { id: "owner-a", handle: "owner-a", roles: ["user"] };
  fake.authLoading = false;
  failRead = false;
  failWrite = false;
  writeGate = undefined;
  rows = [
    item("note-a", "owner-a", "Un devis est disponible", "/projects/new"),
    item("note-b", "owner-a", "Message pour vous", "https://example.invalid/"),
    item("note-c", "owner-b", "Mise à jour du second compte"),
  ];
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fake.fetch.mockReset().mockImplementation(async (raw: string, options: RequestInit) => {
    const url = new URL(raw, "https://qmaps.invalid");
    expect(url.pathname.startsWith("/api/v1/browser/me/notifications")).toBe(true);
    expect(options.credentials).toBe("same-origin");
    expect(options.cache).toBe("no-store");
    const account = url.searchParams.get("account");
    expect(account).toBeTruthy();
    const owned = rows.filter(row => row.user_id === account);
    if ((options.method ?? "GET") === "GET") {
      if (failRead) return Response.json({ error: "Panne de recette" }, { status: 503 });
      return Response.json(owned);
    }
    expect(options.method).toBe("PATCH");
    await writeGate;
    if (failWrite) return Response.json({ error: "Refus de recette" }, { status: 503 });
    if (url.pathname === "/api/v1/browser/me/notifications/read") {
      const changed = owned.filter(row => !row.is_read);
      for (const row of changed) row.is_read = true;
      return Response.json({ updatedCount: changed.length });
    }
    const match = url.pathname.match(/\/api\/v1\/browser\/me\/notifications\/([^/]+)\/read$/);
    if (!match) throw new Error("Route de notification inattendue");
    const target = owned.find(row => row.id === decodeURIComponent(match[1]));
    if (!target) return Response.json({ error: "Introuvable" }, { status: 404 });
    target.is_read = true;
    return Response.json({ id: target.id, is_read: true });
  });
  vi.stubGlobal("fetch", fake.fetch);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  cache.clear();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(
    <MemoryRouter initialEntries={["/notifications"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <QueryClientProvider client={cache}>
        <Routes>
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/projects/new" element={<p>Destination ouverte</p>} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  ));
}

const shown = (text: string) => vi.waitFor(() => expect(host).toHaveTextContent(text));
const buttons = (label: string) => [...host.querySelectorAll("button")].filter(button => button.textContent?.trim() === label);
const methods = () => fake.fetch.mock.calls.map(([, options]) => options.method);

describe("notifications du compte client", () => {
  it("identifies the guest sign-in requirement without a private read or a false empty list", async () => {
    fake.user = null;
    await render();
    expect(host).toHaveTextContent("Connexion QMAPS indépendante");
    expect(host).not.toHaveTextContent("Aucune notification");
    expect(fake.fetch).not.toHaveBeenCalled();
  });

  it("reports a read failure and retries only a read for the same account", async () => {
    failRead = true;
    await render();
    await shown("Impossible de charger vos notifications.");
    expect(host).not.toHaveTextContent("Aucune notification");
    failRead = false;
    await act(async () => buttons("Relire mes notifications")[0].click());
    await shown("Un devis est disponible");
    expect(methods()).toEqual(["GET", "GET"]);
    expect(fake.fetch.mock.calls.map(([raw]) => new URL(raw, "https://qmaps.invalid").searchParams.get("account"))).toEqual(["owner-a", "owner-a"]);
  });

  it("does not mark twice or follow a notification after an unconfirmed write", async () => {
    let finish!: () => void;
    writeGate = new Promise(resolve => { finish = resolve; });
    failWrite = true;
    await render();
    await shown("Un devis est disponible");
    const mark = buttons("Marquer comme lue")[0];
    expect(mark).toBeEnabled();
    await act(async () => { mark.click(); mark.click(); });
    expect(methods().filter(method => method === "PATCH")).toHaveLength(1);
    await act(async () => finish());
    await shown("La lecture n’a pas été confirmée.");
    expect(buttons("Marquer comme lue")[0]).toBeEnabled();
    expect(host).not.toHaveTextContent("Destination ouverte");
    expect(rows[0].is_read).toBe(false);
  });

  it("removes only the confirmed mark action and keeps its link available", async () => {
    await render();
    await shown("Un devis est disponible");
    await act(async () => buttons("Marquer comme lue")[0].click());
    await vi.waitFor(() => expect(buttons("Marquer comme lue")).toHaveLength(1));
    expect(rows.find(row => row.id === "note-a")?.is_read).toBe(true);
    expect(rows.find(row => row.id === "note-b")?.is_read).toBe(false);
    expect(host.querySelector('a[href="/projects/new"]')).toBeInTheDocument();
    expect(host).not.toHaveTextContent("La lecture n’a pas été confirmée.");
    expect(host).not.toHaveTextContent("Destination ouverte");
  });

  it("opens a same-site destination separately and never writes when opening it", async () => {
    await render();
    await shown("Un devis est disponible");
    const links = [...host.querySelectorAll("a")].map(link => link.getAttribute("href"));
    expect(links).toEqual(["/projects/new"]);
    await act(async () => host.querySelector<HTMLAnchorElement>('a[href="/projects/new"]')!.click());
    await shown("Destination ouverte");
    expect(methods()).toEqual(["GET"]);
  });

  it("keeps read receipts separate if the account changes during an update", async () => {
    let finish!: () => void;
    writeGate = new Promise(resolve => { finish = resolve; });
    await render();
    await shown("Un devis est disponible");
    await act(async () => buttons("Marquer comme lue")[0].click());
    fake.user = { id: "owner-b", handle: "owner-b", roles: ["user"] };
    await render();
    await shown("Mise à jour du second compte");
    await act(async () => finish());
    expect(host).not.toHaveTextContent("Destination ouverte");
    expect(host).not.toHaveTextContent("Un devis est disponible");
    expect(rows.find(row => row.id === "note-c")?.is_read).toBe(false);
  });
});
