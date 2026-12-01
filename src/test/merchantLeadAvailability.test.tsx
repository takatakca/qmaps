import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MerchantLeads from "@/pages/MerchantLeads";

const fake = vi.hoisted(() => ({ fetch: vi.fn(), owner: { id: "pro-de-recette" } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.owner }) }));
vi.mock("@/components/projects/SubmitQuoteSheet", () => ({ default: () => null }));
vi.mock("@/components/MerchantBottomNav", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const request = {
  id: "demande-de-recette", user_id: "client-de-recette", category_id: null, title: "Réparer une clôture",
  city: "Québec", region: "QC", postal_code: "G1A 1A1", urgency: "normal", created_at: "2026-11-30T08:00:00Z",
};
const area = { business_id: "commerce-de-recette", city: "Québec", region: null as string | null, postal_code_prefix: null as string | null };
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;
let failing: string | undefined;
let nextPageUnavailable: boolean;
let open: boolean;
let areas: typeof area[];
let requests: (Omit<typeof request, "city" | "region" | "postal_code"> & {
  city: string | null; region: string | null; postal_code: string | null;
})[];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => { act(callback); });
  failing = undefined;
  nextPageUnavailable = false;
  open = true;
  areas = [area];
  requests = [request];
  fake.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    const table = url.pathname.replace("/rest/v1/", "");
    expect(options.method).toBe("GET");
    if (table === failing) return Response.json({ message: "Service temporairement indisponible" }, { status: 503 });
    if (table === "businesses") {
      expect(url.searchParams.get("owner_user_id")).toBe("eq." + fake.owner.id);
      return Response.json([{ id: "commerce-de-recette" }]);
    }
    if (table === "merchant_service_areas" || table === "project_quotes") {
      expect(url.searchParams.get("business_id")).toBe("in.(commerce-de-recette)");
      return Response.json(table === "merchant_service_areas"
        ? areas
        : [{ project_request_id: request.id }]);
    }
    if (table === "project_requests") {
      expect(url.searchParams.get("user_id")).toBe("neq." + fake.owner.id);
      expect(url.searchParams.get("status")).toBe("eq.open");
      const offset = Number(url.searchParams.get("offset") ?? "0");
      const limit = Number(url.searchParams.get("limit") ?? String(requests.length));
      if (offset > 0 && nextPageUnavailable) return Response.json({ message: "Lot indisponible" }, { status: 503 });
      return Response.json(open ? requests.slice(offset, offset + limit) : []);
    }
    throw new Error("Unexpected route");
  });
});
afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><MerchantLeads /></MemoryRouter>
  </QueryClientProvider>));
}
const button = (label: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label);

it.each(["businesses", "merchant_service_areas", "project_quotes", "project_requests"])(
  "ne présente ni liste vide ni action de devis si la lecture %s échoue, puis relance la lecture",
  async table => {
    failing = table;
    await render();
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger les demandes de projet."));
    expect(host).not.toHaveTextContent("Aucune demande pour le moment.");
    expect(host).not.toHaveTextContent(request.title);
    expect(button("Envoyer un devis")).toBeUndefined();
    if (table !== "project_requests")
      expect(fake.fetch.mock.calls.some(([input]) => new URL(String(input)).pathname.endsWith("/project_requests"))).toBe(false);

    failing = undefined;
    await act(async () => button("Réessayer")?.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(request.title));
    expect(button("Devis envoyé")).toBeDisabled();
    expect(button("Envoyer un devis")).toBeUndefined();
    expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  },
);

it("affiche l’état vide après une lecture de demandes réussie mais sans résultat", async () => {
  open = false;
  await render();
  await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande pour le moment."));
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it("permet de retrouver une demande locale après 200 demandes hors zone sans écrire", async () => {
  requests = [...Array.from({ length: 200 }, (_, index) => ({
    ...request, id: `autre-zone-${index}`, city: "Laval", title: "Demande à Laval",
  })), request];
  await render();
  await vi.waitFor(() => expect(button("Voir plus de demandes")).toBeEnabled());
  expect(host).not.toHaveTextContent("Aucune demande pour le moment.");
  expect(host).not.toHaveTextContent(request.title);
  await act(async () => button("Voir plus de demandes")?.click());
  await vi.waitFor(() => expect(host).toHaveTextContent(request.title));
  expect(host).not.toHaveTextContent("Demande à Laval");
  expect(button("Voir plus de demandes")).toBeUndefined();
  const reads = fake.fetch.mock.calls.map(([input]) => new URL(String(input))).filter(url => url.pathname.endsWith("/project_requests"));
  expect(reads.map(url => url.searchParams.get("offset"))).toEqual(["0", "200"]);
  expect(reads.every(url => url.searchParams.get("order") === "created_at.desc,id.desc")).toBe(true);
  expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
});

it("conserve les demandes déjà visibles si le lot suivant échoue et ne relit que ce lot de demandes", async () => {
  requests = [request, ...Array.from({ length: 199 }, (_, index) => ({
    ...request, id: `autre-zone-${index}`, city: "Laval", title: "Demande à Laval",
  })), { ...request, id: "autre-demande-locale", title: "Repeindre une porte" }];
  nextPageUnavailable = true;
  await render();
  await vi.waitFor(() => expect(button("Voir plus de demandes")).toBeEnabled());
  await act(async () => button("Voir plus de demandes")?.click());
  await vi.waitFor(() => expect(button("Réessayer le lot suivant")).toBeEnabled());
  expect(host).toHaveTextContent(request.title);
  expect(host).not.toHaveTextContent("Repeindre une porte");
  nextPageUnavailable = false;
  await act(async () => button("Réessayer le lot suivant")?.click());
  await vi.waitFor(() => expect(host).toHaveTextContent("Repeindre une porte"));
  const readOffsets = fake.fetch.mock.calls.map(([input]) => new URL(String(input)))
    .filter(url => url.pathname.endsWith("/project_requests")).map(url => url.searchParams.get("offset"));
  expect(readOffsets).toEqual(["0", "200", "200"]);
});

it.each([
  ["la ville sans accent", { city: "Montréal", region: "QC", postal_code_prefix: "H2X" }, { city: "Montreal", region: "QC", postal_code: "H2X 1A1" }],
  ["le nom de province plutôt que le code", { city: "Montréal", region: "QC", postal_code_prefix: "H2X" }, { city: "Montréal", region: "Québec", postal_code: "H2X 1A1" }],
  ["le préfixe postal sans espace", { city: "Montréal", region: "QC", postal_code_prefix: "H2X 1" }, { city: "Montréal", region: "QC", postal_code: "H2X1A1" }],
] as const)("retrouve une demande dans la même zone quand le client saisit %s", async (_label, configured, location) => {
  areas = [{ ...area, ...configured }];
  requests = [
    { ...request, ...location },
    { ...request, ...location, id: "autre-ville", title: "Demande à Laval", city: "Laval" },
    { ...request, ...location, id: "autre-province", title: "Demande en Ontario", region: "ON" },
    { ...request, ...location, id: "hors-code-postal", title: "Demande hors secteur postal", postal_code: "H7A 1A1" },
    { ...request, ...location, id: "sans-province", title: "Demande sans province", region: null },
  ];
  await render();
  await vi.waitFor(() => expect(host).toHaveTextContent(request.title));
  expect(host).not.toHaveTextContent("Demande à Laval");
  expect(host).not.toHaveTextContent("Demande en Ontario");
  expect(host).not.toHaveTextContent("Demande hors secteur postal");
  expect(host).not.toHaveTextContent("Demande sans province");
  expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
});
