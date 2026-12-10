import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Conversation from "@/pages/Conversation";
import type { MessageRecord } from "@/lib/social";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(),
  user: { id: "client-a", handle: "qa-client-a", roles: ["user"] } as { id: string; handle: string; roles: string[] } | null,
  loading: false,
}));
vi.mock("@/hooks/useOwnedAccount", () => ({
  useOwnedAccount: () => ({ user: fake.user, loading: fake.loading, refresh: vi.fn() }),
}));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedMessagingLogin", () => ({
  default: () => <p>Connexion QMAPS indépendante</p>,
}));

const thread = "c304a271-f425-4f2c-b573-fb6d6d9a99ec";
const body = "Message de recette";
const accountA = "client-a";
const accountB = "client-b";
type Write = { id: string; body: string };
let posted: Write[];
let persisted: MessageRecord[];
let host: HTMLDivElement;
let root: Root;
let rejectThreadRead: boolean;
let rejectReceiptRead: boolean;
let hasMembership: boolean;
let hasOlderMessages: boolean;
let persist: boolean;
let writeGate: Promise<void> | undefined;
let reply: ((row: MessageRecord) => Response) | undefined;
let delayed: { release: () => void; promise: Promise<void> } | undefined;

const timestamp = "2026-12-10T22:00:00Z";
const rowFor = (data: Write, sender = accountA, conversationId = thread): MessageRecord => ({
  id: data.id, conversation_id: conversationId, sender_id: sender, body: data.body,
  is_read: false, created_at: timestamp,
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.user = { id: accountA, handle: "qa-client-a", roles: ["user"] };
  fake.loading = false;
  posted = [];
  persisted = [];
  rejectThreadRead = false;
  rejectReceiptRead = false;
  hasMembership = true;
  hasOlderMessages = false;
  persist = false;
  writeGate = undefined;
  reply = undefined;
  delayed = undefined;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fake.fetch.mockReset().mockImplementation(async (source: string, options: RequestInit) => {
    const url = new URL(source, "https://qmaps.invalid");
    expect(url.pathname.startsWith("/api/v1/browser/")).toBe(true);
    expect(options.credentials).toBe("same-origin");
    expect(options.cache).toBe("no-store");
    const path = url.pathname.replace("/api/v1/browser/", "");
    if (path === "me/conversations/" + thread && (options.method ?? "GET") === "GET") {
      if (rejectThreadRead) return Response.json({ error: "Lecture impossible" }, { status: 503 });
      if (!hasMembership) return Response.json({ error: "Conversation introuvable" }, { status: 404 });
      return Response.json({
        conversation: { id: thread, created_at: timestamp, updated_at: timestamp },
        participants: [
          { id: fake.user?.id ?? accountA, display_name: "Compte courant", avatar_url: null },
          { id: "client-c", display_name: "Destinataire", avatar_url: null },
        ],
        messages: persisted.filter(row => row.conversation_id === thread),
        hasOlderMessages,
      });
    }
    if (path === "me/conversations/" + thread + "/read") {
      return Response.json({ updatedCount: 0 });
    }
    if (path === "me/conversations/" + thread + "/messages" && options.method === "POST") {
      const data = JSON.parse(String(options.body)) as Write;
      posted.push(data);
      await writeGate;
      if (delayed) await delayed.promise;
      const row = rowFor(data, fake.user?.id ?? accountA);
      if (persist) persisted.push(row);
      return reply?.(row) ?? Response.json(row, { status: 201 });
    }
    if (path.startsWith("me/conversations/" + thread + "/messages/") && options.method === "GET") {
      if (rejectReceiptRead) return Response.json({ error: "Lecture indisponible" }, { status: 503 });
      const id = path.split("/").at(-1);
      const row = persisted.find(item => item.id === id && item.sender_id === fake.user?.id);
      return row ? Response.json(row) : Response.json({ error: "Reçu introuvable" }, { status: 404 });
    }
    throw new Error("Requête API inattendue: " + options.method + " " + path);
  });
  vi.stubGlobal("fetch", fake.fetch);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
    delayed?.release();
    writeGate = undefined;
  });
  host.remove();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(
    <MemoryRouter initialEntries={["/messages/" + thread]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes><Route path="/messages/:id" element={<Conversation />} /></Routes>
    </MemoryRouter>,
  ));
}
const field = () => host.querySelector<HTMLInputElement>('input[placeholder="Écrire un message"]');
const send = () => host.querySelector<HTMLButtonElement>('button[aria-label="Envoyer le message"]');
async function write() {
  await vi.waitFor(() => expect(field()).toBeEnabled());
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), body);
    field()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function check() {
  const button = [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === "Vérifier l’envoi");
  expect(button).toBeEnabled();
  await act(async () => button!.click());
}

describe("reçus de messagerie QMAPS indépendante", () => {
  it("ne montre pas de composition ni de fil vide sans session indépendante", async () => {
    fake.user = null;
    await render();
    expect(field()).not.toBeInTheDocument();
    expect(host).toHaveTextContent("Connexion QMAPS indépendante");
    expect(fake.fetch).not.toHaveBeenCalled();
  });

  it("ne propose pas d’envoi lorsqu’une lecture du fil a échoué ou que le fil est inaccessible", async () => {
    rejectThreadRead = true;
    await render();
    expect(host).toHaveTextContent("Impossible de charger cette conversation.");
    expect(field()).not.toBeInTheDocument();
    expect(host).not.toHaveTextContent("Aucun message pour l'instant.");
    rejectThreadRead = false;
    hasMembership = false;
    const retry = [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === "Relire la conversation");
    await act(async () => retry!.click());
    expect(field()).not.toBeInTheDocument();
    expect(fake.fetch.mock.calls.every(([, options]) => (options as RequestInit).method === "GET")).toBe(true);
  });

  it.each([
    { label: "vide", value: () => new Response(null, { status: 204 }) },
    { label: "d’un autre compte", value: (row: MessageRecord) => Response.json({ ...row, sender_id: accountB }) },
    { label: "d’un autre fil", value: (row: MessageRecord) => Response.json({ ...row, conversation_id: "autre-fil" }) },
  ])("conserve le brouillon après un reçu $label et lève le doute en lecture seule", async ({ value }) => {
    reply = value;
    persist = true;
    await render();
    await write();
    await act(async () => send()!.click());
    expect(field()).toHaveValue(body);
    expect(host).toHaveTextContent("Envoi non confirmé.");
    expect(send()).toBeDisabled();
    fake.fetch.mockClear();
    await check();
    expect(field()).toHaveValue("");
    expect(host).toHaveTextContent(body);
    expect(fake.fetch.mock.calls.map(([, options]) => (options as RequestInit).method)).toEqual(["GET"]);
    const url = new URL(fake.fetch.mock.lastCall![0], "https://qmaps.invalid");
    expect(url.pathname).toBe("/api/v1/browser/me/conversations/" + thread + "/messages/" + posted[0].id);
    expect(url.searchParams.get("account")).toBe(accountA);
    expect(posted).toHaveLength(1);
  });

  it("garde le même identifiant après une lecture 404 et exige un renvoi volontaire", async () => {
    reply = () => new Response(null, { status: 204 });
    await render();
    await write();
    await act(async () => send()!.click());
    await check();
    expect(posted).toHaveLength(1);
    expect(host).toHaveTextContent("Aucun reçu correspondant trouvé.");
    expect(send()).toBeEnabled();
    expect(field()).toHaveValue(body);
    persist = false;
    reply = undefined;
    await act(async () => send()!.click());
    expect(posted).toHaveLength(2);
    expect(posted[0].id).toBe(posted[1].id);
  });

  it("ne confirme pas un envoi lorsque la lecture du reçu est indisponible", async () => {
    reply = () => new Response(null, { status: 204 });
    persist = true;
    rejectReceiptRead = true;
    await render();
    await write();
    await act(async () => send()!.click());
    await check();
    expect(field()).toHaveValue(body);
    expect(host).toHaveTextContent("La vérification est indisponible pour le moment.");
    expect([...host.querySelectorAll("button")].find(el => el.textContent?.trim() === "Vérifier l’envoi")).toBeEnabled();
    expect(posted).toHaveLength(1);
  });

  it("n’affiche pas le reçu d’un message lancé par le compte précédent", async () => {
    let finish!: () => void;
    writeGate = new Promise<void>(resolve => { finish = resolve; });
    await render();
    await write();
    await act(async () => send()!.click());
    fake.user = { id: accountB, handle: "qa-client-b", roles: ["user"] };
    await render();
    expect(field()).toHaveValue("");
    await act(async () => finish());
    expect(field()).toHaveValue("");
    expect(host).not.toHaveTextContent(body);
    expect(host).not.toHaveTextContent("Envoi non confirmé.");
  });

  it("ne soumet pas deux fois et affiche seulement la ligne reçue", async () => {
    let finish!: () => void;
    writeGate = new Promise<void>(resolve => { finish = resolve; });
    await render();
    await write();
    const action = send()!;
    await act(async () => { action.click(); action.click(); });
    expect(posted).toHaveLength(1);
    expect(field()).toHaveValue(body);
    await act(async () => finish());
    expect(field()).toHaveValue("");
    expect(host).toHaveTextContent(body);
    expect(posted[0].id).toMatch(/^[a-f0-9-]{36}$/i);
    expect(posted[0].body).toBe(body);
  });

  it("indique explicitement que les messages plus anciens ne sont pas chargés", async () => {
    hasOlderMessages = true;
    persisted = [rowFor({ id: "message-older", body: "Historique ancien" }, "client-c")];
    await render();
    await vi.waitFor(() => expect(host).toHaveTextContent("Affichage des 500 messages les plus récents."));
  });
});
