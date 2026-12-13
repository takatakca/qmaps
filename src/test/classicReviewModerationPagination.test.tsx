import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AdminReviewModeration from "@/pages/admin/AdminReviewModeration";

const fixture = vi.hoisted(() => ({ fetch: vi.fn(), getUser: vi.fn(), getSession: vi.fn() }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isAdmin: true, user: { id: "admin-de-recette" } }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const supabase = createClient("https://moderation.invalid", "fixture", {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: fixture.fetch },
  });
  supabase.auth.getUser = fixture.getUser;
  supabase.auth.getSession = fixture.getSession;
  return { supabase };
});

const updatedAt = "2026-12-12T15:34:02.123456+00:00";
const reviewId = (index: number) => `00000000-4370-4000-8000-${String(index).padStart(12, "0")}`;
const scores = Array.from({ length: 101 }, (_, offset) => ({
  review_id: reviewId(101 - offset), status: "visible", risk_level: "medium", risk_score: 25,
  updated_at: updatedAt,
}));
const title = (index: number) => `Avis de recette numéro ${index}.`;
const reviews = scores.map(({ review_id }, offset) => ({
  id: review_id, body: title(101 - offset), rating: 3, user_id: "client", business_id: "commerce",
  moderation_status: "visible", created_at: "2026-12-01T00:00:00Z", updated_at: updatedAt,
}));
const expectedCursor = `(updated_at.lt.${updatedAt},and(updated_at.eq.${updatedAt},review_id.lt.${reviewId(2)}))`;
let reads: URLSearchParams[];
let writes: Array<{ method: string | undefined; url: URL }>;
let blockOlder: boolean;
let olderScoreMoved: boolean;
let auditReceipt: object | null;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  reads = [];
  writes = [];
  blockOlder = false;
  olderScoreMoved = false;
  auditReceipt = null;
  fixture.getUser.mockResolvedValue({ data: { user: { id: "admin-de-recette" } }, error: null });
  fixture.getSession.mockResolvedValue({ data: { session: { user: { id: "admin-de-recette" }, access_token: "fixture" } }, error: null });
  fixture.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    if (options.method !== "GET") writes.push({ method: options.method, url });
    if (url.pathname.endsWith("/review_trust_scores") && options.method === "PATCH") {
      olderScoreMoved = true;
      return Response.json({ review_id: reviewId(1), ...JSON.parse(String(options.body)) });
    }
    if (url.pathname.endsWith("/review_moderation_actions") && options.method === "POST") {
      auditReceipt = JSON.parse(String(options.body));
      return new Response(null, { status: 204 });
    }
    if (url.pathname.endsWith("/review_moderation_actions") && url.searchParams.has("id")) {
      return Response.json(auditReceipt ? [auditReceipt] : []);
    }
    if (url.pathname.endsWith("/review_trust_scores") && options.method === "GET") {
      reads.push(url.searchParams);
      if (url.searchParams.has("or")) {
        return blockOlder ? Response.json({ message: "Indisponible" }, { status: 503 })
          : Response.json(olderScoreMoved ? [] : scores.slice(100));
      }
      return Response.json(scores.slice(0, Number(url.searchParams.get("limit"))));
    }
    if (url.pathname.endsWith("/reviews")) {
      const ids = url.searchParams.get("id") ?? "";
      return Response.json(reviews.filter(review => ids.includes(review.id)).reverse());
    }
    return Response.json([]);
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const findButton = (label: string) => [...host.querySelectorAll("button")].find(button => button.textContent === label);
const hasReview = (index: number) => [...host.querySelectorAll("p")].some(row => row.textContent === title(index));
const mount = () => act(async () => root.render(<AdminReviewModeration />));
async function click(label: string) {
  const button = findButton(label);
  expect(button).toBeEnabled();
  await act(async () => button!.click());
}

it("ouvre le 101e avis à la même microseconde et relit le même curseur après un échec", async () => {
  blockOlder = true;
  await mount();
  expect(hasReview(2)).toBe(true);
  expect(hasReview(1)).toBe(false);
  expect([...host.querySelectorAll("p")].filter(row => row.textContent?.startsWith("Avis de recette numéro"))
    .map(row => row.textContent)).toEqual(reviews.slice(0, 100).map(review => review.body));
  await click("Avis à modérer plus anciens");
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger les avis pour la modération.");
  expect(host).not.toHaveTextContent("Aucun avis à examiner");
  blockOlder = false;
  await click("Réessayer de charger les avis");
  expect(hasReview(1)).toBe(true);
  expect(hasReview(2)).toBe(false);
  expect(reads.map(params => params.get("or"))).toEqual([null, expectedCursor, expectedCursor]);
  expect(reads.map(params => params.get("order"))).toEqual(Array(3).fill("updated_at.desc,review_id.desc"));
  expect(reads.every(params => params.get("limit") === "101")).toBe(true);
  await click("Avis à modérer plus récents");
  expect(hasReview(2)).toBe(true);
  expect(reads.at(-1)?.get("or")).toBeNull();
  expect(writes).toEqual([]);
});

it("précise qu’une recherche de texte sans résultat ne porte que sur la page affichée", async () => {
  await mount();
  const search = host.querySelector<HTMLInputElement>('input[placeholder*="Rechercher"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "Avis de recette numéro 1.");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host).toHaveTextContent("Aucun résultat sur cette page.");
  await click("Avis à modérer plus anciens");
  expect(hasReview(1)).toBe(true);
});

it("relit la décision et la même page sans rejouer une écriture incertaine", async () => {
  await mount();
  await click("Avis à modérer plus anciens");
  await click("Ignorer signaux");
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("inscription dans l’historique n’a pas été confirmée");
  await click("Vérifier l’historique");
  expect(host).toHaveTextContent("Décision confirmée et consignée.");
  expect(hasReview(1)).toBe(false);
  expect(host).toHaveTextContent("Aucun avis à examiner sur cette page.");
  expect(findButton("Avis à modérer plus récents")).toBeEnabled();
  expect(reads.map(params => params.get("or"))).toEqual([null, expectedCursor, expectedCursor]);
  expect(writes.map(({ method, url }) => [method, url.pathname.split("/").at(-1)])).toEqual([
    ["PATCH", "review_trust_scores"], ["POST", "review_moderation_actions"],
  ]);
  expect(writes[0].url.searchParams.get("review_id")).toBe(`eq.${reviewId(1)}`);
});
