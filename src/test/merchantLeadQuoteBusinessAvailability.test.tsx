import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MerchantLeads from "@/pages/MerchantLeads";
import { saveMerchantBusinessId } from "@/lib/merchantSelection";

const fake = vi.hoisted(() => ({ fetch: vi.fn(), owner: { id: "52603100-0000-4000-8000-000000000001" } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.owner }) }));
vi.mock("@/components/MerchantBottomNav", () => ({ default: () => null }));
vi.mock("@/lib/analytics", () => ({ trackBusinessEvent: vi.fn() }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const alpha = { id: "52603100-0000-4000-8000-000000000010", name: "Commerce Alpha", owner_user_id: fake.owner.id };
const beta = { id: "52603100-0000-4000-8000-000000000020", name: "Commerce Bêta", owner_user_id: fake.owner.id };
const other = { id: "52603100-0000-4000-8000-000000000030", name: "Commerce tiers", owner_user_id: "52603100-0000-4000-8000-000000000003" };
const delta = { id: "52603100-0000-4000-8000-000000000035", name: "Commerce Delta", owner_user_id: fake.owner.id };
const request = {
  id: "52603100-0000-4000-8000-000000000040", user_id: "52603100-0000-4000-8000-000000000004", category_id: null,
  title: "Réparer une clôture", city: "Québec", region: "QC", postal_code: "G1A 1A1",
  urgency: "normal", created_at: "2026-11-30T08:00:00Z",
};
const area = { city: "Québec", region: null, postal_code_prefix: null };
const message = "Nous sommes disponibles la semaine prochaine.";
const quoteButton = "Envoyer un devis";
const writeButton = "Envoyer le devis";
const postgrest = "/rest/v1/";
let quoted: string[];
let owned: (typeof alpha)[];
let unavailable: "lead" | "sheet" | null;
let receiptMode: "confirmed" | "missing" | "wrong-business";
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

function quoteRows(rows: { business_id: string; project_request_id: string }[]) {
  const range = rows.length === 0 ? "*/0" : `0-${rows.length - 1}/${rows.length}`;
  return Response.json(rows, { headers: { "Content-Range": range } });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => { act(callback); });
  quoted = [alpha.id];
  owned = [alpha, beta];
  unavailable = null;
  receiptMode = "confirmed";
  fake.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    expect(url.origin).toBe("https://test.invalid");
    const table = url.pathname.slice(postgrest.length);
    if (table === "businesses") {
      expect(options.method).toBe("GET");
      expect(url.searchParams.get("owner_user_id")).toBe("eq." + fake.owner.id);
      // Model the SDK filters over a catalogue that also contains a third party.
      return Response.json([...owned, other].filter(business => "eq." + business.owner_user_id === url.searchParams.get("owner_user_id")));
    }
    if (table === "merchant_service_areas") {
      expect(options.method).toBe("GET");
      expect(url.searchParams.get("business_id")).toBe(`in.(${owned.map(business => business.id).join(",")})`);
      return Response.json(owned.map(business => ({ ...area, business_id: business.id })));
    }
    if (table === "project_requests") {
      expect(options.method).toBe("GET");
      expect(url.searchParams.get("user_id")).toBe("neq." + fake.owner.id);
      expect(url.searchParams.get("status")).toBe("eq.open");
      return Response.json([request]);
    }
    if (table === "project_quotes" && options.method === "GET") {
      const projectScope = url.searchParams.get("project_request_id");
      const sheet = projectScope === "eq." + request.id;
      if (unavailable === (sheet ? "sheet" : "lead")) return Response.json({ message: "Lecture indisponible" }, { status: 503 });
      const businessScope = url.searchParams.get("business_id");
      const requestedBusinesses = businessScope?.match(/^in\.\(([^)]+)\)$/)?.[1].split(",");
      return quoteRows(quoted.filter(id => !requestedBusinesses || requestedBusinesses.includes(id)).map((id, index) => ({
        id: `52603100-0000-4000-8000-00000000006${index}`, business_id: id, project_request_id: request.id, sender_user_id: fake.owner.id,
        message, quoted_price_min: null, quoted_price_max: null, status: "submitted", created_at: request.created_at,
      })));
    }
    if (table === "project_quotes" && options.method === "POST") {
      const submitted = JSON.parse(String(options.body));
      quoted.push(submitted.business_id);
      if (receiptMode === "missing") return new Response(null, { status: 204 });
      return Response.json({
        id: "52603100-0000-4000-8000-000000000062", ...submitted, status: "submitted",
        ...(receiptMode === "wrong-business" && { business_id: other.id }),
      }, { status: 201 });
    }
    throw new Error(`Unexpected local fixture route ${options.method} ${url.pathname}`);
  });
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  sessionStorage.clear();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><MerchantLeads /></MemoryRouter>
  </QueryClientProvider>));
}

const button = (label: string, scope: ParentNode = host) =>
  [...scope.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
const dialog = () => document.querySelector('[role="dialog"]');
const calls = () => fake.fetch.mock.calls.map(([input, options]) => ({ url: new URL(String(input)), options: options as RequestInit }));
const posts = () => calls().filter(call => call.options.method === "POST");
const exactQuoteReads = () => calls().filter(call => call.options.method === "GET" &&
  call.url.pathname === postgrest + "project_quotes" && new Headers(call.options.headers).get("Prefer")?.includes("count=exact"));

async function openQuote() {
  await vi.waitFor(() => expect(host).toHaveTextContent(request.title));
  expect(button(quoteButton)).toBeEnabled();
  await act(async () => button(quoteButton)!.click());
  await vi.waitFor(() => expect(dialog()).toBeInTheDocument());
}

async function enterMessage() {
  const input = dialog()!.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, message);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("permits the second owned business to quote the same request after the first business replied", async () => {
  saveMerchantBusinessId(fake.owner.id, alpha.id);
  await render();
  await openQuote();
  await vi.waitFor(() => expect(dialog()!.querySelector('[role="combobox"]')).toHaveTextContent(beta.name));
  const readScopes = exactQuoteReads().map(({ url }) => [
    url.searchParams.get("business_id"), url.searchParams.get("project_request_id"),
  ]);
  expect(readScopes).toEqual(expect.arrayContaining([
    [`in.(${alpha.id},${beta.id})`, `in.(${request.id})`],
    [`in.(${beta.id})`, `eq.${request.id}`],
  ]));
  expect(dialog()).not.toHaveTextContent(alpha.name);
  expect(dialog()).not.toHaveTextContent(other.name);
  await enterMessage();
  await act(async () => button(writeButton, dialog()!)!.click());
  await vi.waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0].url.pathname).toBe(postgrest + "project_quotes");
  expect(JSON.parse(String(posts()[0].options.body))).toEqual({
    project_request_id: request.id, business_id: beta.id, sender_user_id: fake.owner.id, message,
    quoted_price_min: null, quoted_price_max: null,
  });
  await vi.waitFor(() => expect(button("Devis envoyé")).toBeDisabled());
});

it("does not offer another write when every owned business has already replied", async () => {
  quoted = [alpha.id, beta.id];
  await render();
  await vi.waitFor(() => expect(button("Devis envoyé")).toBeDisabled());
  expect(button(quoteButton)).toBeUndefined();
  expect(posts()).toEqual([]);
});

it("does not offer a quote if the existing business quote read fails", async () => {
  unavailable = "lead";
  await render();
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger les demandes de projet."));
  expect(button(quoteButton)).toBeUndefined();
  expect(posts()).toEqual([]);
});

it("blocks writes when the sheet cannot refresh the selected project's own quotes", async () => {
  unavailable = "sheet";
  await render();
  await openQuote();
  await vi.waitFor(() => expect(dialog()!.querySelector('[role="alert"]')).toHaveTextContent("Impossible de vérifier quels commerces ont répondu."));
  const submit = button(writeButton, dialog()!);
  expect(submit).toBeDisabled();
  await act(async () => submit!.click());
  expect(posts()).toEqual([]);
  expect(exactQuoteReads().some(({ url }) => url.searchParams.get("project_request_id") === "eq." + request.id)).toBe(true);
  unavailable = null;
  await act(async () => button("Relire les devis", dialog()!)!.click());
  await vi.waitFor(() => expect(dialog()!.querySelector('[role="combobox"]')).toHaveTextContent(beta.name));
  expect(posts()).toEqual([]);
});

it("blocks a stale lead when the last business replied before the sheet opened", async () => {
  await render();
  await vi.waitFor(() => expect(button(quoteButton)).toBeEnabled());
  quoted = [alpha.id, beta.id];
  await openQuote();
  await vi.waitFor(() => expect(dialog()).toHaveTextContent("Aucune fiche disponible pour ce devis."));
  expect(exactQuoteReads().some(({ url }) => url.searchParams.get("project_request_id") === "eq." + request.id)).toBe(true);
  expect(button(writeButton, dialog()!)).toBeDisabled();
  const chooser = dialog()!.querySelector('[role="combobox"]');
  expect(chooser).not.toHaveTextContent(alpha.name);
  expect(chooser).not.toHaveTextContent(beta.name);
  expect(posts()).toEqual([]);
});

it.each(["missing", "wrong-business"] as const)("keeps an uncertain quote attached to the attempted business after a %s receipt", async mode => {
  receiptMode = mode;
  owned = [alpha, beta, delta];
  saveMerchantBusinessId(fake.owner.id, beta.id);
  await render();
  await openQuote();
  await vi.waitFor(() => expect(dialog()!.querySelector('[role="combobox"]')).toHaveTextContent(beta.name));
  await enterMessage();
  await act(async () => button(writeButton, dialog()!)!.click());
  await vi.waitFor(() => expect(dialog()).toHaveTextContent("L’enregistrement du devis n’a pas été confirmé."));
  expect(dialog()!.querySelector("textarea")).toHaveValue(message);
  expect(button(writeButton, dialog()!)).toBeDisabled();
  expect(posts()).toHaveLength(1);
  await act(async () => button("Relire les devis", dialog()!)!.click());
  await vi.waitFor(() => expect(dialog()).toHaveTextContent("Un devis est enregistré pour ce commerce."));
  expect(dialog()!.querySelector('[role="combobox"]')).not.toHaveTextContent(delta.name);
  expect(dialog()!.querySelector("textarea")).toHaveValue(message);
  expect(button(writeButton, dialog()!)).toBeDisabled();
  expect(posts()).toHaveLength(1);
});
