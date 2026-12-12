import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { notifyManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MerchantBusinessInfo from "@/pages/MerchantBusinessInfo";
import { merchantBusinessPreferenceKey, saveMerchantBusinessId } from "@/lib/merchantSelection";

const fixture = vi.hoisted(() => ({
  request: vi.fn(),
  toast: vi.fn(),
  user: null as { id: string } | null,
  loading: false,
}));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "fixture-public-key", {
    auth: { persistSession: false }, global: { fetch: fixture.request },
  }) };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fixture.user, loading: fixture.loading }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fixture.toast }) }));

const ownerA = "owner-recette-a";
const ownerB = "owner-recette-b";
const listing = (owner: string, id: string, name: string) => ({
  id, name, owner_user_id: owner, is_active: true, address: "4 rue de Recette", city: "Laval", region: "Laval",
  attributes: {}, amenities: [], photos: [], special_hours: {}, payment_methods: [], languages: [], accessibility: [],
});
const alpha = listing(ownerA, "recette-a-first", "Boulangerie Alpha");
const selected = listing(ownerA, "recette-a-selected", "Café Alpha préféré");
const bravo = listing(ownerB, "recette-b-one", "Librairie Bravo");
const failure = "Impossible de vérifier vos entreprises.";
const empty = "Aucune entreprise trouvée.";
const backendDetail = "Détail backend réservé à la recette";
const response = (results: unknown, status = 200) => Response.json(results, { status });
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;
const control = (label: string) => [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === label);
const reads = () => fixture.request.mock.calls.map(([input, init]: [string, RequestInit]) => {
  const { pathname, searchParams } = new URL(input);
  return [init.method, pathname, searchParams.get("owner_user_id"), searchParams.get("select"), searchParams.get("order")];
});
const expectedRead = (owner: string) => ["GET", "/rest/v1/businesses", `eq.${owner}`, "*", "name.asc"];

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.user = { id: ownerA };
  fixture.loading = false;
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  notifyManager.setNotifyFunction(callback => { act(callback); });
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  sessionStorage.removeItem(merchantBusinessPreferenceKey(ownerA));
  notifyManager.setNotifyFunction(callback => callback());
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});

async function show() {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={["/merchant/business-info"]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <MerchantBusinessInfo />
    </MemoryRouter>
  </QueryClientProvider>));
}

async function expectFailure() {
  await vi.waitFor(() => expect(host.querySelector("[role=alert]")).toHaveTextContent(failure));
  expect(host).not.toHaveTextContent(empty);
  expect(host).not.toHaveTextContent(backendDetail);
  expect(fixture.toast).not.toHaveBeenCalled();
  expect(control("Réessayer")).toBeEnabled();
}

describe("lecture privée des informations du commerce Classic", () => {
  it("keeps a 503 unconfirmed and performs only one explicit GET, preserving the owner's preferred listing", async () => {
    saveMerchantBusinessId(ownerA, selected.id);
    fixture.request.mockResolvedValueOnce(response({ message: backendDetail }, 503))
      .mockResolvedValueOnce(response([alpha, selected]));
    await show();
    await expectFailure();
    expect(reads()).toEqual([expectedRead(ownerA)]);
    await act(async () => control("Réessayer")!.click());
    await vi.waitFor(() => expect(host.querySelector("h2")).toHaveTextContent(selected.name));
    expect(host).not.toHaveTextContent(alpha.name);
    expect(host).toHaveTextContent("Paiements, langues, accessibilité");
    expect(reads()).toEqual([expectedRead(ownerA), expectedRead(ownerA)]);
  });

  it("shows an empty state only after a successful empty GET", async () => {
    fixture.request.mockResolvedValueOnce(response([]));
    await show();
    await vi.waitFor(() => expect(host).toHaveTextContent(empty));
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(control("Réessayer")).toBeUndefined();
    expect(reads()).toEqual([expectedRead(ownerA)]);
  });

  it("does not lose an owned listing on a valid partial catalogue", async () => {
    fixture.request.mockResolvedValueOnce(response([alpha], 206));
    await show();
    await vi.waitFor(() => expect(host.querySelector("h2")).toHaveTextContent(alpha.name));
    expect(reads()).toEqual([expectedRead(ownerA)]);
  });

  const unusableReads = [
    ["HTTP 403", () => response({ message: backendDetail }, 403)],
    ["HTTP 204", () => new Response(null, { status: 204 })],
    ["empty HTTP 206", () => response([], 206)],
    ["malformed HTTP 200", () => response({ rows: [] })],
    ["inconsistent ownership", () => response([alpha, bravo])],
  ] as const;

  it.each(unusableReads)("does not confirm an unusable response: %s", async (_label, getResponse) => {
    fixture.request.mockResolvedValueOnce(getResponse());
    await show();
    await expectFailure();
    expect(host.querySelector("h2")).toBeNull();
    expect(reads()).toEqual([expectedRead(ownerA)]);
  });

  it("offers recovery instead of waiting indefinitely on a disconnected network", async () => {
    onlineManager.setOnline(false);
    fixture.request.mockRejectedValueOnce(new TypeError(backendDetail));
    await show();
    await expectFailure();
    expect(reads()).toEqual([expectedRead(ownerA)]);
  });

  it("cancels A's pending read and neither reveals late A nor uses its stored choice for B", async () => {
    let sendA!: (result: Response) => void;
    let sendB!: (result: Response) => void;
    const pendingA = new Promise<Response>(resolve => { sendA = resolve; });
    const pendingB = new Promise<Response>(resolve => { sendB = resolve; });
    saveMerchantBusinessId(ownerA, selected.id);
    fixture.request.mockReturnValueOnce(pendingA).mockReturnValueOnce(pendingB);
    await show();
    await vi.waitFor(() => expect(reads()).toEqual([expectedRead(ownerA)]));
    const signal = (fixture.request.mock.calls[0][1] as RequestInit).signal;

    fixture.user = { id: ownerB };
    await show();
    await vi.waitFor(() => expect(reads()).toEqual([expectedRead(ownerA), expectedRead(ownerB)]));
    expect(signal?.aborted).toBe(true);
    expect(host).not.toHaveTextContent(empty);
    expect(host.querySelector("h2")).toBeNull();
    await act(async () => sendB(response([bravo])));
    await vi.waitFor(() => expect(host.querySelector("h2")).toHaveTextContent(bravo.name));
    await act(async () => sendA(response([alpha, selected])));
    expect(host.querySelector("h2")).toHaveTextContent(bravo.name);
    expect(host).not.toHaveTextContent(selected.name);
    expect(reads()).toEqual([expectedRead(ownerA), expectedRead(ownerB)]);
  });
});
