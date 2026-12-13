import { QueryClient, QueryClientProvider, notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProjectDetail from "@/pages/ProjectDetail";

const fixture = vi.hoisted(() => ({ fetch: vi.fn(), viewer: "qa-customer" }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: fixture.viewer }, loading: false }) }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/lib/analytics", () => ({ trackBusinessEvent: vi.fn() }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://classic.example.test", "fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: fixture.fetch },
  }) };
});

const projectId = "c6409452-2c8b-475c-98da-57bf934b24d8";
const quoteId = "9f92a867-b4a3-4a85-b643-21cd706a7876";
const quote = { id: quoteId, project_request_id: projectId, business_id: "qa-business", status: "sent", message: "Offre Classic" };
const reply = "Merci pour ce devis.";
type Message = { id: string; quote_id: string; sender_user_id: string; body: string };
let posted: Message[];
let stored: Message[];
let commitFirst: boolean;
let firstPostReply: Response | undefined;
let verificationReply: Response | undefined;
let firstPostGate: Promise<void> | undefined;
let finishBusinessRead: ((response: Response) => void) | undefined;
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.viewer = "qa-customer";
  posted = [];
  stored = [];
  commitFirst = true;
  firstPostReply = undefined;
  verificationReply = undefined;
  firstPostGate = undefined;
  finishBusinessRead = undefined;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => { act(callback); });
  fixture.fetch.mockReset().mockImplementation(async (address: string, options: RequestInit) => {
    const url = new URL(address);
    if (url.pathname === "/rest/v1/project_requests" && options.method === "GET") {
      return Response.json([{ id: projectId, user_id: fixture.viewer, title: "Projet Classic", urgency: "flexible", status: "open" }]);
    }
    if (url.pathname === "/rest/v1/project_quotes" && options.method === "GET") return Response.json([quote]);
    if (url.pathname === "/rest/v1/businesses" && options.method === "GET") {
      return new Promise<Response>(resolve => { finishBusinessRead = resolve; });
    }
    if (url.pathname === "/rest/v1/project_quote_messages") {
      if (options.method === "GET") {
        expect(url.searchParams.get("quote_id")).toBe("eq." + quoteId);
        if (!url.searchParams.has("id")) return Response.json(stored.filter(row => row.sender_user_id === fixture.viewer));
        expect(url.searchParams.get("sender_user_id")).toBe("eq." + fixture.viewer);
        expect(url.searchParams.get("id")).toBe("eq." + posted[0].id);
        return verificationReply ?? Response.json(stored.filter(row => row.id === posted[0].id));
      }
      if (options.method === "POST") {
        const input = JSON.parse(String(options.body)) as Omit<Message, "id"> & { id?: string };
        const row = { ...input, id: input.id ?? "server-message-" + String(stored.length + 1) };
        posted.push(row);
        if (posted.length === 1) {
          await firstPostGate;
          if (firstPostReply) return firstPostReply;
          if (commitFirst) stored.push(row);
          throw new Error("Synthetic lost response");
        }
        if (stored.some(message => message.id === row.id)) {
          return Response.json({ code: "23505", message: "Duplicate reply ID" }, { status: 409 });
        }
        stored.push(row);
        return Response.json([row], { status: 201 });
      }
    }
    throw new Error("Unexpected request in the local Classic quote fixture");
  });
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
});

async function mount() {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={["/projects/" + projectId]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes><Route path="/projects/:id" element={<ProjectDetail />} /></Routes>
    </MemoryRouter>
  </QueryClientProvider>));
}

const button = (label: string) => [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === label);
async function click(label: string) {
  await vi.waitFor(() => expect(button(label), label).toBeEnabled());
  await act(async () => button(label)!.click());
}
const shown = (text: string) => vi.waitFor(() => expect(host).toHaveTextContent(text));
async function draft(text: string) {
  const field = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function openDiscussion() {
  await shown("Offre Classic");
  await vi.waitFor(() => expect(finishBusinessRead).toBeDefined());
  const finishRead = finishBusinessRead!;
  finishBusinessRead = undefined;
  await act(async () => finishRead(Response.json([])));
  await click("Discussion");
  await shown("Aucun message.");
}

describe("Classic customer quote replies", () => {
  it("keeps a committed reply unique when its response is lost", async () => {
    await mount();
    await openDiscussion();
    await draft(reply);
    await click("Envoyer");
    expect(posted).toHaveLength(1);
    expect(stored).toHaveLength(1);
    expect(host.querySelector("textarea")).toHaveValue(reply);
    expect(button("Envoyer")).toBeDisabled();
    expect(posted[0].id).toMatch(/^[a-f0-9-]{36}$/);
    await click("Vérifier l’envoi");
    await vi.waitFor(() => expect(host.querySelector("textarea")).toHaveValue(""));
    await shown(reply);
    expect(posted).toHaveLength(1);
    expect(stored).toHaveLength(1);
  });

  it("permits only an intentional same-ID resend after an exact empty read", async () => {
    commitFirst = false;
    await mount();
    await openDiscussion();
    await draft(reply);
    await click("Envoyer");

    verificationReply = Response.json([{ ...posted[0], body: "Texte différent" }]);
    await click("Vérifier l’envoi");
    expect(button("Envoyer")).toBeDisabled();
    expect(host.querySelector("textarea")).toHaveValue(reply);
    verificationReply = new Response(null, { status: 204 });
    await click("Vérifier l’envoi");
    expect(button("Renvoyer")).toBeUndefined();
    verificationReply = undefined;
    await click("Vérifier l’envoi");
    expect(button("Renvoyer")).toBeEnabled();
    expect(posted).toHaveLength(1);

    await click("Renvoyer");
    await vi.waitFor(() => expect(host.querySelector("textarea")).toHaveValue(""));
    await shown(reply);
    expect(posted).toHaveLength(2);
    expect(posted[1]).toEqual(posted[0]);
    expect(stored).toHaveLength(1);
  });

  it("finds the original reply when it commits between an empty read and a resend", async () => {
    commitFirst = false;
    await mount();
    await openDiscussion();
    await draft(reply);
    await click("Envoyer");
    await click("Vérifier l’envoi");
    expect(button("Renvoyer")).toBeEnabled();

    stored.push(posted[0]);
    await click("Renvoyer");
    expect(posted[1]).toEqual(posted[0]);
    expect(button("Envoyer")).toBeDisabled();
    await click("Vérifier l’envoi");
    await shown(reply);
    expect(posted).toHaveLength(2);
    expect(stored).toHaveLength(1);
  });

  it("keeps the draft editable after a confirmed rejection of the first write", async () => {
    firstPostReply = Response.json({ code: "23514", message: "Synthetic validation error" }, { status: 400 });
    await mount();
    await openDiscussion();
    await draft(reply);
    await click("Envoyer");
    expect(host.querySelector("textarea")).toBeEnabled();
    expect(host.querySelector("textarea")).toHaveValue(reply);
    expect(button("Vérifier l’envoi")).toBeUndefined();

    await draft("Merci pour la proposition.");
    await click("Envoyer");
    await shown("Merci pour la proposition.");
    expect(posted[1].id).not.toBe(posted[0].id);
    expect(stored).toHaveLength(1);
  });

  it("aborts a pending reply on account change and keeps the old draft out of the new discussion", async () => {
    let release!: () => void;
    firstPostGate = new Promise<void>(resolve => { release = resolve; });
    await mount();
    await openDiscussion();
    await draft(reply);
    await click("Envoyer");

    const write = fixture.fetch.mock.calls.find(([address, options]) =>
      new URL(address).pathname.endsWith("/project_quote_messages") && options.method === "POST");
    fixture.viewer = "qa-other";
    await mount();
    await openDiscussion();
    expect(write?.[1].signal.aborted).toBe(true);
    await act(async () => release());
    expect(host.querySelector("textarea")).toHaveValue("");
    expect(button("Vérifier l’envoi")).toBeUndefined();
    expect(host).not.toHaveTextContent(reply);
  });
});
