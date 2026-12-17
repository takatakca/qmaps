import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import BusinessDetail from "@/pages/BusinessDetail";

const fixture = vi.hoisted(() => ({ fetch: vi.fn(), toast: vi.fn(), viewer: { id: "" }, reactionRenders: 0 }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fixture.viewer }) }));
vi.mock("@/hooks/useReviewReactions", async importOriginal => {
  const actual = await importOriginal<typeof import("@/hooks/useReviewReactions")>();
  return { useReviewReactions: (ids: string[]) => {
    if (++fixture.reactionRenders > 40) throw new Error("La fiche rend continuellement les réactions pour les mêmes avis.");
    return actual.useReviewReactions(ids);
  } };
});
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fixture.toast }) }));
vi.mock("@/lib/analytics", () => ({ trackBusinessEvent: vi.fn() }));
vi.mock("@/hooks/useRecommendationEvents", () => ({ trackRecommendationEvent: vi.fn() }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/business/DirectoryBookmark", () => ({ default: () => null }));
vi.mock("@/components/business/BookmarkButton", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://recette.invalid", "fixture-public-key", {
    auth: { persistSession: false }, global: { fetch: fixture.fetch },
  }) };
});

const business = "f47229f7-c769-4e56-8184-581dfe3c744e";
const account = "5ccfba2f-c005-4987-84c7-413f25b00041";
const otherAccount = "e446b6c8-9751-4d20-a409-af42cd0112f0";
const reviewId = "6d7c5831-409c-4288-86f9-bf87703229c6";
const draft = "Une expérience de recette.";
const receipt = { id: reviewId, business_id: business, user_id: account, rating: 4, body: draft };
const listing = {
  id: business, name: "Marché de recette", city: "Montréal", address: "12 rue de recette",
  country: "CA", is_active: true, is_claimed: true, photos: [], avg_rating: 0, reviews_count: 0,
};
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;
let insert: ReturnType<typeof vi.fn>;
let reread: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(crypto, "randomUUID").mockReturnValue(reviewId);
  fixture.viewer = { id: account };
  fixture.reactionRenders = 0;
  fixture.toast.mockReset();
  insert = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  reread = vi.fn().mockResolvedValueOnce(Response.json([]));
  fixture.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    expect(url.origin).toBe("https://recette.invalid");
    if (url.pathname === "/rest/v1/reviews" && options.method === "POST") return insert(url, options);
    expect(options.method).toBe("GET");
    if (url.pathname === "/rest/v1/reviews" && url.searchParams.has("user_id")) return reread(url, options);
    if (url.pathname === "/rest/v1/businesses" && url.searchParams.get("id") === "eq." + business) return Response.json([listing]);
    return Response.json([]);
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function show() {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[`/business/${business}?tab=reviews`]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes><Route path="/business/:id" element={<BusinessDetail />} /></Routes>
    </MemoryRouter>
  </QueryClientProvider>));
  await vi.waitFor(() => expect(host.querySelector("h1")).toHaveTextContent(listing.name));
}

const reviewCard = () => [...host.querySelectorAll("h3")].find(h => h.textContent === "Laisser un avis")!.parentElement!;
const reviewAction = (text: string) => [...reviewCard().querySelectorAll("button")].find(button => button.textContent?.trim() === text);
const refreshes = () => fixture.fetch.mock.calls.filter(([input]) => {
  const url = new URL(input);
  return url.pathname === "/rest/v1/reviews" && url.searchParams.get("select") === "*";
}).length;

async function press(label: string) {
  const button = reviewAction(label);
  expect(button, label).toBeEnabled();
  await act(async () => button!.click());
}

async function prepareAndSubmit() {
  await show();
  const stars = [...reviewCard().querySelectorAll("button")].filter(button => button.querySelector("svg.lucide-star"));
  await act(async () => stars[3].click());
  const field = reviewCard().querySelector("textarea");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, draft);
    field!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("Publier l'avis");
}

it("ouvre l’onglet Avis même si le commerce n’a encore aucun avis", async () => {
  await show();
  expect(reviewCard()).toHaveTextContent("Laisser un avis");
  expect(refreshes()).toBe(1);
});

it("distingue les clés du fil et des médias pendant la consultation des avis", async () => {
  const errors = vi.spyOn(console, "error");
  await show();
  await show();
  expect(reviewCard()).toHaveTextContent("Laisser un avis");
  expect(errors.mock.calls.flat().join(" ")).not.toMatch(/two children with the same key/i);
});

it("garde le brouillon dans la fiche lorsque le serveur répond 204 sans reçu", async () => {
  await prepareAndSubmit();
  expect(fixture.toast).not.toHaveBeenCalled();
  expect(reviewCard().querySelector("textarea")).toHaveValue(draft);
  expect(reviewCard().querySelector("[role=alert]")).toHaveTextContent("L’enregistrement de votre avis n’a pas été confirmé.");
  expect(reviewAction("Publier l'avis")).toBeDisabled();
  expect(reviewAction("Relire mon avis")).toBeEnabled();
  expect(insert).toHaveBeenCalledTimes(1);
  expect(refreshes()).toBe(1);
});

it("confirme la relecture de la même ligne sans renvoyer le formulaire ni accepter un autre auteur", async () => {
  reread.mockReset().mockResolvedValueOnce(Response.json([{ ...receipt, user_id: otherAccount }]))
    .mockResolvedValueOnce(Response.json([receipt]));
  await prepareAndSubmit();
  await press("Relire mon avis");
  expect(fixture.toast).not.toHaveBeenCalled();
  expect(reviewCard().querySelector("textarea")).toHaveValue(draft);
  await press("Relire mon avis");
  expect(fixture.toast).toHaveBeenCalledExactlyOnceWith({ title: "Avis enregistré" });
  expect(reviewCard().querySelector("textarea")).toBeNull();
  expect(refreshes()).toBe(2);
  expect(insert).toHaveBeenCalledTimes(1);
  const [target, options] = insert.mock.calls[0] as [URL, RequestInit];
  expect(target.searchParams.get("select")).toBe("id,business_id,user_id,rating,body");
  expect(JSON.parse(String(options.body))).toEqual(receipt);
  expect(reread).toHaveBeenCalledTimes(2);
  for (const [url, read] of reread.mock.calls as [URL, RequestInit][]) {
    expect(url.searchParams.get("id")).toBe("eq." + reviewId);
    expect(url.searchParams.get("business_id")).toBe("eq." + business);
    expect(url.searchParams.get("user_id")).toBe("eq." + account);
    expect(read.body).toBeUndefined();
  }
});

it("confirme un reçu 201 exact et recharge les avis de la fiche", async () => {
  insert.mockResolvedValueOnce(Response.json(receipt, { status: 201 }));
  await prepareAndSubmit();
  expect(fixture.toast).toHaveBeenCalledExactlyOnceWith({ title: "Avis enregistré" });
  expect(reviewCard().querySelector("textarea")).toBeNull();
  expect(refreshes()).toBe(2);
  expect(reread).not.toHaveBeenCalled();
});

it("conserve la saisie après une relecture vide sans réexécuter l’écriture", async () => {
  reread.mockReset().mockResolvedValueOnce(Response.json(null)).mockResolvedValueOnce(Response.json([]));
  await prepareAndSubmit();
  await press("Relire mon avis");
  expect(reviewAction("Publier l'avis")).toBeDisabled();
  await press("Relire mon avis");
  expect(reviewCard().querySelector("[role=alert]")).toHaveTextContent("Aucun avis n’a été retrouvé pour cette tentative.");
  expect(reviewCard().querySelector("textarea")).toHaveValue(draft);
  expect(reviewAction("Publier l'avis")).toBeEnabled();
  expect(fixture.toast).not.toHaveBeenCalled();
  expect(insert).toHaveBeenCalledTimes(1);
  expect(refreshes()).toBe(1);
});

it("garde le brouillon si le client a déjà laissé un avis", async () => {
  insert.mockResolvedValueOnce(Response.json({ code: "23505", message: "Clé déjà utilisée" }, { status: 409 }));
  await prepareAndSubmit();
  expect(fixture.toast).toHaveBeenCalledExactlyOnceWith({ title: "Erreur", description: "Vous avez déjà laissé un avis", variant: "destructive" });
  expect(reviewCard().querySelector("textarea")).toHaveValue(draft);
  expect(refreshes()).toBe(1);
  expect(reread).not.toHaveBeenCalled();
});

it("ignore un reçu arrivé après le changement de compte sur la même fiche", async () => {
  let confirm!: (response: Response) => void;
  insert.mockImplementationOnce(() => new Promise<Response>(resolve => { confirm = resolve; }));
  await prepareAndSubmit();
  expect(insert).toHaveBeenCalledTimes(1);
  const [, options] = insert.mock.calls[0] as [URL, RequestInit];
  expect(options.signal?.aborted).toBe(false);
  fixture.viewer = { id: otherAccount };
  await show();
  expect(options.signal?.aborted).toBe(true);
  await act(async () => confirm(Response.json(receipt, { status: 201 })));
  expect(fixture.toast).not.toHaveBeenCalled();
  expect(reviewCard().querySelector("textarea")).toBeNull();
  expect(refreshes()).toBe(2);
});
