import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageThread } from "@/components/business/BusinessMailbox";

const fake = vi.hoisted(() => ({ fetch: vi.fn(), session: vi.fn() }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const supabase = createClient("https://business-mailbox-recette.example.invalid", "fake-public-fixture-key", {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: { fetch: (...args) => fake.fetch(...args) },
  });
  vi.spyOn(supabase.auth, "getSession").mockImplementation(() => fake.session());
  return { supabase };
});

const thread = { business_id: "45190001-7a12-4e77-a040-000000000001", merchant_id: "merchant-recette", customer_id: "client-recette" };
const viewer = thread.merchant_id;
const account = (userId: string) => ({
  data: { session: { user: { id: userId }, access_token: `fixture-${userId}` } }, error: null,
});
const first = "Premier message de recette";
const second = "Brouillon de recette suivant";
const verifyLabel = "Vérifier l’envoi";
type Posted = typeof thread & { id: string; body: string };
type Receipt = Posted & { author_id: string; created_at: string };
let posted: Posted[];
let persisted: Receipt[];
let requests: { method: string | undefined; url: URL; authorization: string | null; sessionReads: number; signal?: AbortSignal | null }[];
let response: (row: Receipt) => Response;
let receiptRows: ((id: string) => Receipt[]) | undefined;
let firstGate: Promise<void> | undefined;
let release: () => void;
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  posted = [];
  persisted = [];
  requests = [];
  fake.session.mockReset().mockResolvedValue(account(viewer));
  firstGate = undefined;
  receiptRows = undefined;
  response = row => Response.json(row, { status: 201 });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  notifyManager.setScheduler(callback => callback());
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  fake.fetch.mockReset().mockImplementation(async (input: string, req: RequestInit) => {
    const url = new URL(input);
    const authorization = new Headers(req.headers).get("Authorization");
    requests.push({ method: req.method, url, authorization, sessionReads: fake.session.mock.calls.length, signal: req.signal });
    expect(url.pathname).toBe("/rest/v1/business_mail");
    if (req.method === "GET") {
      const id = url.searchParams.get("id")?.replace(/^eq\./, "");
      return Response.json(id ? (receiptRows?.(id) ?? persisted.filter(row => row.id === id)) : persisted);
    }
    expect(req.method).toBe("POST");
    const item = JSON.parse(String(req.body)) as Posted;
    posted.push(item);
    if (posted.length === 1) await firstGate;
    const author = authorization === `Bearer fixture-${thread.customer_id}` ? thread.customer_id : viewer;
    const row = { ...item, author_id: author, created_at: "2026-12-02T14:00:00Z" };
    return response(row);
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setScheduler(callback => setTimeout(callback, 0));
  vi.unstubAllGlobals();
});

const findButton = (text: string) =>
  [...host.querySelectorAll("button")].find(node => node.textContent?.trim() === text);
const composer = () => host.querySelector("textarea")!;
async function render(target = thread) {
  await act(async () => root.render(<QueryClientProvider client={cache}><MessageThread thread={target} userId={viewer} /></QueryClientProvider>));
}
async function typeDraft(value: string) {
  expect(composer()).toBeEnabled();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(composer(), value);
    composer().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function click(label: string) {
  expect(findButton(label)).toBeEnabled();
  await act(async () => findButton(label)!.click());
}

describe("Classic business mailbox delivery", () => {
  it("does not read the old conversation with a replacement account", async () => {
    fake.session.mockResolvedValue(account(thread.customer_id));
    await render();
    expect(requests).toEqual([]);
    expect(findButton("Recharger la conversation")).toBeEnabled();
  });

  it("never dispatches an old draft from a just-replaced session", async () => {
    await render();
    await typeDraft(first);
    fake.session.mockResolvedValue(account(thread.customer_id));

    await click("Envoyer");
    expect(posted).toEqual([]);
    expect(composer()).toHaveValue(first);
    expect(host).toHaveTextContent("Impossible de confirmer le compte actif.");
  });

  it("uses the matching session at dispatch even if SDK token selection sees a replacement", async () => {
    await render();
    await typeDraft(first);
    fake.session.mockClear().mockResolvedValueOnce(account(viewer)).mockResolvedValue(account(thread.customer_id));

    await click("Envoyer");
    const send = requests.find(r => r.method === "POST");
    expect(send?.sessionReads).toBe(2);
    expect(send?.authorization).toBe(`Bearer fixture-${viewer}`);
    expect(send?.signal).toBeInstanceOf(AbortSignal);
    expect(posted.map(item => item.body)).toEqual([first]);
    expect(composer()).toHaveValue("");
  });

  it("abandons pending session selection when switching threads without sending into either thread", async () => {
    await render();
    await typeDraft(first);
    let finishSession!: (result: ReturnType<typeof account>) => void;
    fake.session.mockImplementationOnce(() => new Promise(resolve => { finishSession = resolve; }));
    await click("Envoyer");
    expect(findButton("Envoyer")).toBeDisabled();
    expect(requests.find(r => r.method === "GET")?.signal).toBeInstanceOf(AbortSignal);

    await render({ ...thread, customer_id: "another-fixture-customer" });
    await act(async () => finishSession(account(viewer)));
    expect(posted).toEqual([]);
    expect(composer()).toHaveValue("");
    expect(host).not.toHaveTextContent("Envoi non confirmé.");
  });

  it("does not reconcile an uncertain send using another signed-in account", async () => {
    await render();
    await typeDraft(first);
    response = () => Response.json({ message: "Reçu indisponible" }, { status: 503 });
    await click("Envoyer");
    expect(findButton(verifyLabel)).toBeEnabled();
    fake.session.mockResolvedValue(account(thread.customer_id));

    await click(verifyLabel);
    expect(requests.filter(r => r.url.searchParams.has("id"))).toEqual([]);
    expect(posted).toHaveLength(1);
    expect(composer()).toHaveValue(first);
    expect(host).toHaveTextContent("Impossible de confirmer le compte actif.");
  });

  it("retains a newer draft after the delayed exact receipt and gives its deliberate send a fresh ID", async () => {
    firstGate = new Promise(resolve => { release = resolve; });
    response = row => { persisted.push(row); return Response.json(row, { status: 201 }); };
    await render();
    await typeDraft(first);
    await click("Envoyer");
    expect(posted.map(item => item.body)).toEqual([first]);

    await typeDraft(second);
    await act(async () => release());
    expect(host).toHaveTextContent(first);
    expect(composer()).toHaveValue(second);
    await click("Envoyer");
    expect(posted.map(item => item.body)).toEqual([first, second]);
    expect(posted[1].id).not.toBe(posted[0].id);
    expect(composer()).toHaveValue("");
  });

  it("never submits the newer draft with the lost attempt's ID and verifies the original content", async () => {
    firstGate = new Promise(resolve => { release = resolve; });
    response = row => {
      if (posted.length === 1) {
        persisted.push(row);
        return Response.json({ message: "Reçu indisponible" }, { status: 503 });
      }
      // PostgREST refuses reusing the original primary key for new content.
      if (persisted.some(item => item.id === row.id))
        return Response.json({ code: "23505", message: "Identifiant déjà enregistré" }, { status: 409 });
      persisted.push(row);
      return Response.json(row, { status: 201 });
    };
    await render();
    await typeDraft(first);
    await click("Envoyer");
    await typeDraft(second);
    await act(async () => release());
    expect(composer()).toHaveValue(second);
    await act(async () => findButton("Envoyer")!.click());
    expect(posted.slice(1).map(item => ({ body: item.body, reused: item.id === posted[0].id }))).toEqual([]);
    expect(findButton("Envoyer")).toBeDisabled();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Envoi non confirmé.");

    await click(verifyLabel);
    const checked = requests.find(({ url }) => url.searchParams.has("id"))!;
    expect(checked.method).toBe("GET");
    for (const [key, value] of Object.entries({ ...thread, id: posted[0].id, author_id: viewer }))
      expect(checked.url.searchParams.get(key)).toBe(`eq.${value}`);
    expect(posted).toHaveLength(1);
    expect(composer()).toHaveValue(second);
    expect(host).toHaveTextContent(first);
    await click("Envoyer");
    expect(posted.map(item => item.body)).toEqual([first, second]);
    expect(posted[1].id).not.toBe(posted[0].id);
  });

  it("rejects a different author and reuses the original ID only for an intentional retry of unchanged text", async () => {
    response = row => posted.length === 1 ? new Response(null, { status: 204 }) : Response.json(row, { status: 201 });
    await render();
    await typeDraft(first);
    await click("Envoyer");
    expect(composer()).toHaveValue(first);
    expect(findButton("Envoyer")).toBeDisabled();
    receiptRows = () => [{ ...posted[0], author_id: thread.customer_id, created_at: "2026-12-02T14:00:00Z" }];
    await click(verifyLabel);
    expect(host).toHaveTextContent("La vérification est indisponible pour le moment.");
    expect(findButton("Envoyer")).toBeDisabled();
    expect(posted).toHaveLength(1);
    receiptRows = () => [];
    await click(verifyLabel);
    expect(host).toHaveTextContent("Aucun reçu correspondant trouvé. Votre brouillon est conservé.");
    expect(posted).toHaveLength(1);
    expect(composer()).toHaveValue(first);
    await click("Envoyer");
    expect(posted.map(item => item.id)).toEqual([posted[0].id, posted[0].id]);
    expect(posted.map(item => item.body)).toEqual([first, first]);
    expect(composer()).toHaveValue("");
  });
});
