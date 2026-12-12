import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProjectDetail from "@/pages/ProjectDetail";
import type { ProjectQuote } from "@/hooks/useProjectQuotes";

const fixture = vi.hoisted(() => ({
  read: vi.fn(),
  quotes: {
    quotes: [] as ProjectQuote[], loading: false, error: null as string | null,
    refresh: vi.fn(), sendQuoteMessage: vi.fn(), readQuoteMessage: vi.fn(), fetchQuoteMessages: vi.fn(),
  },
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-customer" }, loading: false }) }));
vi.mock("@/hooks/useProjectQuotes", () => ({ useProjectQuotes: () => fixture.quotes }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from(table: string) {
      if (table === "businesses") return { select: () => ({ in: async () => ({ data: [], error: null }) }) };
      expect(table).toBe("project_requests");
      let id = "";
      let signal: AbortSignal | undefined;
      const read = {
        select: () => read,
        eq: (column: string, value: string) => { expect(column).toBe("id"); id = value; return read; },
        abortSignal: (value: AbortSignal) => { signal = value; return read; },
        maybeSingle: () => fixture.read(id, signal),
      };
      return read;
    },
  },
}));

const first = "c6409452-2c8b-475c-98da-57bf934b24d8";
const second = "9f92a867-b4a3-4a85-b643-21cd706a7876";
const data = (id: string, title: string) => ({ id, title, user_id: "qa-customer", urgency: "flexible", status: "open", category_id: null });
let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.read.mockReset();
  fixture.quotes.quotes = [];
  fixture.quotes.loading = false;
  fixture.quotes.error = null;
  fixture.quotes.refresh.mockReset();
  fixture.quotes.sendQuoteMessage.mockReset();
  fixture.quotes.readQuoteMessage.mockReset();
  fixture.quotes.fetchQuoteMessages.mockReset();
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

async function mount(id = first) {
  let navigate!: NavigateFunction;
  function Detail() { navigate = useNavigate(); return <ProjectDetail />; }
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={["/projects/" + id]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes><Route path="/projects/:id" element={<Detail />} /></Routes>
    </MemoryRouter>
  </QueryClientProvider>));
  return navigate;
}
const heading = () => host.querySelector("h1");
const retryButton = () => [...host.querySelectorAll("button")].find(b => b.textContent === "Réessayer la lecture du projet");
const shown = (text: string) => vi.waitFor(() => expect(heading()).toHaveTextContent(text));

describe("classic project detail read", () => {
  it("distinguishes a temporary read failure and retries the exact project", async () => {
    fixture.read.mockResolvedValueOnce({ data: null, error: { message: "Temporary failure" } })
      .mockResolvedValueOnce({ data: data(first, "Mon projet de recette"), error: null });
    await mount();
    await shown("Impossible de charger le projet");
    expect(host).not.toHaveTextContent("Projet introuvable");
    expect(retryButton()).toBeEnabled();
    await act(async () => retryButton()!.click());
    await shown("Mon projet de recette");
    expect(fixture.read.mock.calls.map(call => call[0])).toEqual([first, first]);
  });

  it("keeps a successful empty read as not found or not accessible", async () => {
    fixture.read.mockResolvedValue({ data: null, error: null });
    await mount();
    await shown("Projet introuvable");
    expect(retryButton()).toBeUndefined();
  });

  it("cannot replace the next project with a slow response for the previous project", async () => {
    let finish!: (value: unknown) => void;
    const slow = new Promise(resolve => { finish = resolve; });
    fixture.read.mockImplementation((id: string) => id === first ? slow
      : Promise.resolve({ data: data(second, "Deuxième projet de recette"), error: null }));
    const navigate = await mount();
    await act(async () => navigate("/projects/" + second));
    await shown("Deuxième projet de recette");
    await act(async () => finish({ data: data(first, "Premier projet de recette"), error: null }));
    expect(heading()).toHaveTextContent("Deuxième projet de recette");
    expect(fixture.read.mock.calls[0][1]?.aborted).toBe(true);
  });
});


const offer = (id: string, message: string): ProjectQuote => ({
  id, message, project_request_id: first, business_id: id + "-business", sender_user_id: id + "-sender",
  quoted_price_min: null, quoted_price_max: null, status: "submitted", created_at: "", updated_at: "",
});
const message = (quote_id: string, body: string) => ({ id: quote_id + "-msg", quote_id, body, sender_user_id: "pro", created_at: "" });
const buttons = (label: string) => [...host.querySelectorAll("button")].filter(b => b.textContent?.trim() === label);
async function text(label: string) {
  await vi.waitFor(() => expect(host).toHaveTextContent(label));
}
async function click(label: string) {
  await vi.waitFor(() => expect(buttons(label)[0]).toBeEnabled());
  await act(async () => buttons(label)[0].click());
}

async function writeDraft(body: string) {
  const field = host.querySelector("textarea")!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => {
    setValue.call(field, body);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("project quote discussions", () => {
  beforeEach(() => {
    fixture.read.mockResolvedValue({ data: data(first, "Mon projet de recette"), error: null });
    fixture.quotes.quotes = [offer("offer-a", "Entreprise A déneigement"), offer("offer-b", "Entreprise B déneigement")];
  });

  it("does not show a late first conversation in a different quote", async () => {
    let finishFirst!: (result: unknown) => void;
    const slow = new Promise(resolve => { finishFirst = resolve; });
    fixture.quotes.fetchQuoteMessages.mockImplementation((quote: string) => quote === "offer-a"
      ? slow
      : Promise.resolve({ data: [message(quote, "Conversation du deuxième devis")], error: null }));
    await mount();
    await text("Entreprise A déneigement");
    await click("Discussion");
    await vi.waitFor(() => expect(fixture.quotes.fetchQuoteMessages).toHaveBeenCalled());
    await click("Discussion");
    await text("Conversation du deuxième devis");
    await act(async () => finishFirst({ data: [message("offer-a", "Réponse en retard du premier devis")], error: null }));
    expect(host).toHaveTextContent("Conversation du deuxième devis");
    expect(host).not.toHaveTextContent("Réponse en retard du premier devis");
    expect(fixture.quotes.fetchQuoteMessages.mock.calls[0][1]?.aborted).toBe(true);
  });

  it("keeps a conversation error distinct from having no messages and retries only the selected quote", async () => {
    fixture.quotes.fetchQuoteMessages.mockResolvedValueOnce({ data: [], error: "Service temporairement indisponible" })
      .mockResolvedValueOnce({ data: [message("offer-a", "Conversation relue")], error: null });
    await mount();
    await text("Entreprise A déneigement");
    await click("Discussion");
    await text("Impossible de charger la discussion.");
    expect(host).not.toHaveTextContent("Aucun message.");
    expect(buttons("Envoyer")[0]).toBeDisabled();
    await click("Réessayer la discussion");
    await text("Conversation relue");
    expect(fixture.quotes.fetchQuoteMessages.mock.calls.map(([quote]) => quote)).toEqual(["offer-a", "offer-a"]);
    expect(fixture.quotes.sendQuoteMessage).not.toHaveBeenCalled();
  });

  it("does not describe a failed quote list as empty", async () => {
    fixture.quotes.quotes = [];
    fixture.quotes.error = "Impossible de charger les devis.";
    await mount();
    await text("Impossible de charger les devis.");
    expect(host).not.toHaveTextContent("Aucun devis pour le moment.");
    await click("Relire les devis");
    expect(fixture.quotes.refresh).toHaveBeenCalledTimes(1);
  });

  it("does not move a partially written reply between two quotes", async () => {
    fixture.quotes.fetchQuoteMessages.mockResolvedValue({ data: [], error: null });
    await mount();
    await text("Entreprise A déneigement");
    await click("Discussion");
    await text("Aucun message.");
    await writeDraft("Mon brouillon pour le premier devis");
    expect(buttons("Envoyer")[0]).toBeEnabled();
    await click("Discussion");
    await text("Aucun message.");
    expect(host.querySelector("textarea")).toHaveValue("");
    await click("Discussion");
    await text("Aucun message.");
    expect(host.querySelector("textarea")).toHaveValue("Mon brouillon pour le premier devis");
    expect(fixture.quotes.sendQuoteMessage).not.toHaveBeenCalled();
  });

  it("locks duplicate sends and keeps the draft when a receipt belongs to another quote", async () => {
    let settle!: (value: unknown) => void;
    const reply = "Merci pour ce devis.";
    const pending = new Promise(resolve => { settle = resolve; });
    fixture.quotes.fetchQuoteMessages.mockResolvedValue({ data: [], error: null });
    fixture.quotes.sendQuoteMessage.mockReturnValueOnce(pending);
    fixture.quotes.readQuoteMessage.mockImplementation(async (quote: string, id: string) => ({
      data: [{ ...message(quote, reply), id, sender_user_id: "qa-customer" }], error: null, status: 200,
    }));
    await mount();
    await text("Entreprise A déneigement");
    await click("Discussion");
    await text("Aucun message.");
    await writeDraft(reply);
    const send = buttons("Envoyer")[0];
    await act(async () => { send.click(); send.click(); });
    expect(fixture.quotes.sendQuoteMessage).toHaveBeenCalledExactlyOnceWith("offer-a", expect.any(String), reply, expect.any(AbortSignal));
    const id = fixture.quotes.sendQuoteMessage.mock.calls[0][1];
    await act(async () => settle({ data: [{ ...message("offer-b", reply), id, sender_user_id: "qa-customer" }], error: null, status: 201 }));
    expect(host.querySelector("textarea")).toHaveValue(reply);
    expect(fixture.quotes.fetchQuoteMessages).toHaveBeenCalledTimes(1);
    expect(buttons("Envoyer")[0]).toBeDisabled();
    await click("Vérifier l’envoi");
    await vi.waitFor(() => expect(host.querySelector("textarea")).toHaveValue(""));
    expect(fixture.quotes.fetchQuoteMessages.mock.calls.map(([quote]) => quote)).toEqual(["offer-a", "offer-a"]);
    expect(fixture.quotes.sendQuoteMessage).toHaveBeenCalledTimes(1);
    expect(fixture.quotes.readQuoteMessage).toHaveBeenCalledExactlyOnceWith("offer-a", id, expect.any(AbortSignal));
  });
});
