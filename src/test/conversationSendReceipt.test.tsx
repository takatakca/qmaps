import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useSearchParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Conversation from "@/pages/Conversation";
import { clientAuthDestination } from "@/lib/clientAuthDestination";
import type { MessageRecord } from "@/lib/social";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(), user: { id: "client-a" } as { id: string } | null, authLoading: false,
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.user, loading: fake.authLoading }) }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://recette.invalid", "factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const thread = "c304a271-f425-4f2c-b573-fb6d6d9a99ec";
const body = "Message de recette";
type Write = Pick<MessageRecord, "id" | "conversation_id" | "sender_id" | "body">;
let posted: Write[];
let persisted: MessageRecord[];
let host: HTMLDivElement;
let root: Root;
let rejectRead: boolean;
let hasMembership: boolean;
let persist: boolean;
let writeGate: Promise<void> | undefined;
let reply: ((row: MessageRecord) => Response) | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.user = { id: "client-a" };
  fake.authLoading = false;
  posted = [];
  persisted = [];
  rejectRead = false;
  hasMembership = true;
  persist = false;
  writeGate = undefined;
  reply = undefined;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fake.fetch.mockReset().mockImplementation(async (source: string, options: RequestInit) => {
    const url = new URL(source);
    expect(url.searchParams.get("conversation_id")).toBe(url.pathname.endsWith("/profiles") || options.method === "POST" ? null : "eq." + thread);
    if (url.pathname.endsWith("/conversation_participants")) {
      return Response.json(hasMembership ? [{ user_id: fake.user?.id }, { user_id: "client-c" }] : []);
    }
    if (url.pathname.endsWith("/profiles")) return Response.json([{ id: "client-c", display_name: "Destinataire" }]);
    expect(url.pathname).toBe("/rest/v1/messages");
    if (options.method === "GET") {
      if (rejectRead) return Response.json({ message: "Lecture impossible" }, { status: 503 });
      const requested = url.searchParams.get("id")?.slice(3);
      const sender = url.searchParams.get("sender_id")?.slice(3);
      return Response.json(requested ? persisted.filter(row => row.id === requested && row.sender_id === sender) : persisted);
    }
    if (options.method === "PATCH") return new Response(null, { status: 204 });
    expect(options.method).toBe("POST");
    const data = JSON.parse(String(options.body)) as Write;
    posted.push(data);
    await writeGate;
    const row: MessageRecord = { ...data, is_read: false, created_at: "2026-11-30T10:00:00Z" };
    if (persist) persisted.push(row);
    return reply?.(row) ?? Response.json([row], { status: 201 });
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function SignIn() {
  const [params] = useSearchParams();
  return <p>Reprendre après connexion {clientAuthDestination(params.get("next"))}</p>;
}
async function render() {
  await act(async () => root.render(
    <MemoryRouter initialEntries={["/messages/" + thread]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/messages/:id" element={<Conversation />} />
        <Route path="/auth" element={<SignIn />} />
      </Routes>
    </MemoryRouter>,
  ));
}
const field = () => host.querySelector<HTMLInputElement>('input[placeholder="Écrire un message"]');
const send = () => host.querySelector<HTMLButtonElement>('button[aria-label="Envoyer le message"]') ?? [...host.querySelectorAll("button")].at(-1);
async function write() {
  expect(field()).toBeEnabled();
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

describe("reçus de messagerie classique", () => {
  it("ne montre pas de composition ni de faux fil vide sans session", async () => {
    fake.user = null;
    await render();
    expect(field()).not.toBeInTheDocument();
    const link = host.querySelector<HTMLAnchorElement>('a[href="/auth?next=messages"]');
    expect(link).toHaveTextContent("Se connecter");
    await act(async () => link!.click());
    expect(host).toHaveTextContent("Reprendre après connexion /messages");
    expect(fake.fetch).not.toHaveBeenCalled();
  });

  it("ne propose pas d’envoi lorsqu’une lecture du fil a échoué ou que le fil n’est pas accessible", async () => {
    rejectRead = true;
    await render();
    expect(host).toHaveTextContent("Impossible de charger cette conversation.");
    expect(field()).not.toBeInTheDocument();
    expect(host).not.toHaveTextContent("Aucun message pour l'instant.");
    rejectRead = false;
    hasMembership = false;
    const retry = [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === "Relire la conversation");
    await act(async () => retry!.click());
    expect(field()).not.toBeInTheDocument();
    expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it.each([
    { label: "vide", value: () => new Response(null, { status: 204 }) },
    { label: "d’un autre compte", value: (row: MessageRecord) => Response.json([{ ...row, sender_id: "client-b" }]) },
    { label: "d’un autre fil", value: (row: MessageRecord) => Response.json([{ ...row, conversation_id: "autre-fil" }]) },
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
    expect(fake.fetch.mock.calls.map(([, options]) => options.method)).toEqual(["GET"]);
    const url = new URL(fake.fetch.mock.lastCall![0]);
    expect(url.searchParams.get("id")).toBe("eq." + posted[0].id);
    expect(url.searchParams.get("sender_id")).toBe("eq.client-a");
    expect(posted).toHaveLength(1);
  });

  it("un renvoi volontaire après vérification réutilise le même identifiant sans rejeu automatique", async () => {
    reply = () => new Response(null, { status: 204 });
    await render();
    await write();
    await act(async () => send()!.click());
    await check();
    expect(posted).toHaveLength(1);
    expect(send()).toBeEnabled();
    expect(field()).toHaveValue(body);
    reply = undefined;
    await act(async () => send()!.click());
    expect(posted).toHaveLength(2);
    expect(posted[0].id).toBe(posted[1].id);
  });

  it("n’affiche pas le reçu d’un message lancé par le compte précédent", async () => {
    let finish!: () => void;
    writeGate = new Promise<void>(resolve => { finish = resolve; });
    await render();
    await write();
    await act(async () => send()!.click());
    fake.user = { id: "client-b" };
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
    expect(posted[0]).toMatchObject({ conversation_id: thread, sender_id: "client-a", body });
    expect(posted[0].id).toMatch(/^[a-f0-9-]{36}$/i);
  });
});
