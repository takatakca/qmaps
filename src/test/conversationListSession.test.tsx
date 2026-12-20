import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Messages from "@/pages/Messages";
import NewMessage from "@/pages/NewMessage";
import { useConversations } from "@/hooks/useConversations";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(), user: { id: "client-a" } as { id: string } | null, authLoading: false,
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.user, loading: fake.authLoading }) }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/business/BusinessMailbox", () => ({ BusinessInbox: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://recette.invalid", "factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

type Gate = { promise: Promise<void>; release: () => void };
let profileGate: Gate | undefined;
let failedStage: string | undefined;
let empty: boolean;
let messageA: string;
let list: ReturnType<typeof useConversations>;
let host: HTMLDivElement;
let root: Root;
const timestamp = "2026-12-06T12:00:00Z";

function deferred(): Gate {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.user = { id: "client-a" };
  fake.authLoading = false;
  profileGate = undefined;
  failedStage = undefined;
  empty = false;
  messageA = "Message privé A";
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fake.fetch.mockReset().mockImplementation(async (source: string, options: RequestInit) => {
    const url = new URL(source);
    expect(url.origin).toBe("https://recette.invalid");
    expect(options.method).toBe("GET");
    const table = url.pathname.split("/").at(-1);
    const membership = table === "conversation_participants" && url.searchParams.has("user_id");
    const stage = membership ? "membership" : table;
    if (failedStage === stage) return Response.json({ message: "Lecture indisponible" }, { status: 503 });
    const suffix = [...url.searchParams.values()].some(value => value.includes("client-b") || value.includes("fil-b")) ? "b" : "a";
    if (membership) return Response.json(empty ? [] : [{ conversation_id: `fil-${suffix}` }]);
    if (table === "conversations") return Response.json([{
      id: `fil-${suffix}`, created_at: timestamp, updated_at: timestamp,
    }]);
    if (table === "conversation_participants") return Response.json([
      { conversation_id: `fil-${suffix}`, user_id: `client-${suffix}` },
      { conversation_id: `fil-${suffix}`, user_id: `contact-${suffix}` },
    ]);
    if (table === "messages") return Response.json([{
      id: `message-${suffix}`, conversation_id: `fil-${suffix}`, sender_id: `contact-${suffix}`,
      body: suffix === "a" ? messageA : "Message privé B", is_read: false, created_at: timestamp,
    }]);
    expect(table).toBe("profiles");
    // Deliberately ignore cancellation here: even a response already in flight
    // must not replace data from the account that is now on screen.
    if (suffix === "a") await profileGate?.promise;
    return Response.json([
      { id: `client-${suffix}`, display_name: `Client ${suffix.toUpperCase()}` },
      { id: `contact-${suffix}`, display_name: `Contact ${suffix.toUpperCase()}` },
    ]);
  });
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
    profileGate?.release();
  });
  host.remove();
  vi.unstubAllGlobals();
});

function ReadList() {
  list = useConversations();
  return <p>{list.conversations.map(conversation => conversation.last_message).join(" ")}</p>;
}

async function render(readHook = false) {
  await act(async () => root.render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      {readHook ? <ReadList /> : <Messages />}
    </MemoryRouter>,
  ));
}

describe("liste des conversations liée à la session", () => {
  it("affiche les aperçus du compte courant sans écrire de message ni de statut lu", async () => {
    await render();
    expect(host).toHaveTextContent("Contact A");
    expect(host).toHaveTextContent("Message privé A");
    expect(host).not.toHaveTextContent("Impossible de charger les conversations.");
    expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it("ignore l’aperçu tardif de A lorsque B a déjà chargé ses conversations", async () => {
    profileGate = deferred();
    await render();
    const held = fake.fetch.mock.calls.find(([source]) => new URL(source).pathname.endsWith("/profiles"));
    expect(held).toBeDefined();
    fake.user = { id: "client-b" };
    await render();
    expect(host).toHaveTextContent("Message privé B");
    await act(async () => profileGate!.release());
    expect(host).toHaveTextContent("Message privé B");
    expect(host).not.toHaveTextContent("Message privé A");
    expect((held![1] as RequestInit).signal?.aborted).toBe(true);
  });

  it("ne réaffiche pas l’aperçu tardif après la déconnexion", async () => {
    profileGate = deferred();
    await render();
    fake.user = null;
    await render();
    expect(host).not.toHaveTextContent("Message privé A");
    await act(async () => profileGate!.release());
    expect(host).not.toHaveTextContent("Message privé A");
    expect(host).not.toHaveTextContent("Contact A");
  });

  it("garde la relecture la plus récente du même compte", async () => {
    const firstRead = deferred();
    profileGate = firstRead;
    await render(true);
    messageA = "Dernier aperçu confirmé";
    profileGate = undefined;
    await act(async () => list.refresh());
    expect(host).toHaveTextContent(messageA);
    await act(async () => firstRead.release());
    expect(host).toHaveTextContent(messageA);
    expect(host).not.toHaveTextContent("Message privé A");
  });

  it("ne lit rien tant que l’identité est en cours de vérification", async () => {
    fake.authLoading = true;
    await render();
    expect(fake.fetch).not.toHaveBeenCalled();
    expect(host).not.toHaveTextContent("Message privé A");
    fake.authLoading = false;
    await render();
    expect(host).toHaveTextContent("Message privé A");
    fake.authLoading = true;
    await render();
    expect(host).not.toHaveTextContent("Message privé A");
  });

  it.each(["membership", "conversations", "conversation_participants", "messages", "profiles"])(
    "une panne de %s ne devient pas une boîte vide et peut être relue", async stage => {
      failedStage = stage;
      await render();
      expect(host).toHaveTextContent("Impossible de charger les conversations.");
      expect(host).not.toHaveTextContent("Aucun message pour l'instant!");
      expect(host).not.toHaveTextContent("Message privé A");
      const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Relire les conversations");
      expect(retry).toBeEnabled();
      failedStage = undefined;
      await act(async () => retry!.click());
      expect(host).toHaveTextContent("Message privé A");
      expect(host).not.toHaveTextContent("Impossible de charger les conversations.");
    },
  );

  it("présente une liste vide seulement après une lecture réussie sans participation", async () => {
    empty = true;
    await render();
    expect(host).toHaveTextContent("Aucun message pour l'instant!");
    expect(host).not.toHaveTextContent("Impossible de charger les conversations.");
    expect(fake.fetch).toHaveBeenCalledTimes(1);
  });
});

describe("ouverture d’une conversation avec un destinataire", () => {
  const existing = "c304a271-f425-4f2c-b573-fb6d6d9a99ec";
  const created = "c304a271-f425-4f2c-b573-fb6d6d9a99ed";
  const accountId = "client-a";
  const recipient = { id: "contact-a", display_name: "Contact de recette" };
  const recipientButton = () => [...host.querySelectorAll("button")].find(button => button.textContent?.includes(recipient.display_name));
  const writes = () => fake.fetch.mock.calls.filter(([, options]) => options.method !== "GET")
    .map(([source, options]) => `${options.method} ${new URL(source).pathname}`);

  async function openComposer(relationship: "shared" | "own only" | "none" = "shared") {
    let refusedAccount: string | undefined;
    fake.fetch.mockImplementation(async (source: string, options: RequestInit) => {
      const url = new URL(source);
      expect(url.origin).toBe("https://recette.invalid");
      const table = url.pathname.split("/").at(-1);
      if (options.method === "POST" && table === "conversations") {
        expect(JSON.parse(String(options.body))).toEqual({ created_by: accountId });
        return Response.json({ id: created }, { status: 201 });
      }
      if (options.method === "POST" && table === "conversation_participants") {
        expect(JSON.parse(String(options.body))).toEqual([
          { conversation_id: created, user_id: accountId }, { conversation_id: created, user_id: recipient.id },
        ]);
        return new Response(null, { status: 201 });
      }
      expect(options.method).toBe("GET");
      if (table === "conversation_participants") {
        const filter = url.searchParams.get("user_id");
        if (filter === `eq.${refusedAccount}`) {
          refusedAccount = undefined;
          return Response.json({ message: "Lecture indisponible" }, { status: 503 });
        }
        if (filter === `eq.${accountId}`) return Response.json(relationship === "none" ? [] : [{ conversation_id: existing }]);
        if (filter === `eq.${recipient.id}`) {
          expect(url.searchParams.get("conversation_id")).toContain(existing);
          return Response.json(relationship === "shared" ? [{ conversation_id: existing, user_id: recipient.id }] : []);
        }
        return Response.json([{ conversation_id: existing, user_id: accountId }, { conversation_id: existing, user_id: recipient.id }]);
      }
      if (table === "conversations") return Response.json([{ id: existing, created_at: timestamp, updated_at: timestamp }]);
      if (table === "messages") return Response.json([]);
      expect(table).toBe("profiles");
      return Response.json([recipient]);
    });
    function CurrentThread() { return <p>Conversation affichée : {useParams().id}</p>; }
    await act(async () => root.render(
      <MemoryRouter initialEntries={["/messages/new"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/messages/new" element={<NewMessage />} />
          <Route path="/messages/:id" element={<CurrentThread />} />
        </Routes>
      </MemoryRouter>,
    ));
    expect(recipientButton()).toBeEnabled();
    return (account: string) => { refusedAccount = account; };
  }

  it.each([accountId, recipient.id])("préserve le fil existant après une lecture de participation refusée (%s)", async failedAccount => {
    const refuseLookup = await openComposer();
    refuseLookup(failedAccount);
    fake.fetch.mockClear();
    await act(async () => recipientButton()!.click());
    expect(writes()).toEqual([]);
    expect(host).toHaveTextContent("Impossible de confirmer l’ouverture de cette conversation.");
    expect(recipientButton()).toBeEnabled();
    expect(host).not.toHaveTextContent("Conversation affichée");

    await act(async () => recipientButton()!.click());
    expect(host).toHaveTextContent(`Conversation affichée : ${existing}`);
    expect(writes()).toEqual([]);
  });

  it.each(["none", "own only"] as const)("ouvre un nouveau fil uniquement après une recherche vide réussie (%s)", async relationship => {
    await openComposer(relationship);
    await act(async () => recipientButton()!.click());
    expect(host).toHaveTextContent(`Conversation affichée : ${created}`);
    expect(writes()).toEqual(["POST /rest/v1/conversations", "POST /rest/v1/conversation_participants"]);
  });
});
