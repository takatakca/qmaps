import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useSearchParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Notifications from "@/pages/Notifications";
import { clientAuthDestination } from "@/lib/clientAuthDestination";
import type { NotificationRecord } from "@/lib/social";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(),
  user: { id: "owner-a" } as { id: string } | null,
  authLoading: false,
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.user, loading: fake.authLoading }) }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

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
  notifyManager.setNotifyFunction(callback => { act(callback); });
  fake.user = { id: "owner-a" };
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
    const url = new URL(raw);
    expect(url.pathname).toBe("/rest/v1/notifications");
    const owner = url.searchParams.get("user_id");
    const owned = rows.filter(row => owner === "eq." + row.user_id);
    if (options.method === "GET") {
      if (failRead) return Response.json({ message: "Panne de recette" }, { status: 503 });
      return Response.json(owned);
    }
    expect(options.method).toBe("PATCH");
    expect(JSON.parse(String(options.body))).toEqual({ is_read: true });
    await writeGate;
    if (failWrite) return Response.json([]);
    const target = owned.find(row => url.searchParams.get("id") === "eq." + row.id);
    if (target) target.is_read = true;
    return Response.json(target ? [{ id: target.id }] : []);
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  cache.clear();
  notifyManager.setNotifyFunction(callback => callback());
  vi.unstubAllGlobals();
});

function SignIn() {
  const [params] = useSearchParams();
  return <p>Reprendre après connexion {clientAuthDestination(params.get("next"))}</p>;
}

async function render() {
  await act(async () => root.render(
    <MemoryRouter initialEntries={["/notifications"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <QueryClientProvider client={cache}>
        <Routes>
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/projects/new" element={<p>Destination ouverte</p>} />
          <Route path="/auth" element={<SignIn />} />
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
    expect(host).toHaveTextContent("Connectez-vous pour consulter vos notifications.");
    expect(host).not.toHaveTextContent("Aucune notification");
    const link = host.querySelector<HTMLAnchorElement>('a[href="/auth?next=notifications"]');
    expect(link).toHaveTextContent("Se connecter");
    await act(async () => link!.click());
    expect(host).toHaveTextContent("Reprendre après connexion /notifications");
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
    expect(fake.fetch.mock.calls.map(([raw]) => new URL(raw).searchParams.get("user_id"))).toEqual(["eq.owner-a", "eq.owner-a"]);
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
    fake.user = { id: "owner-b" };
    await render();
    await shown("Mise à jour du second compte");
    await act(async () => finish());
    expect(host).not.toHaveTextContent("Destination ouverte");
    expect(host).not.toHaveTextContent("Un devis est disponible");
    expect(rows.find(row => row.id === "note-c")?.is_read).toBe(false);
  });
});
