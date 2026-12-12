import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MerchantHome from "@/pages/MerchantHome";

const fake = vi.hoisted(() => ({
  from: vi.fn(),
  user: { id: "owner-of-recette", email: "recette@example.invalid" },
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: fake.from } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.user, loading: false }) }));
vi.mock("@/hooks/useUnreadCounts", () => ({ useUnreadCounts: () => ({ unreadMessages: 0, unreadNotifications: 0 }) }));

const id = "business-of-recette";
let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;
let operations: Array<[string, string, ...unknown[]]>;
let activityUnavailable = false;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => { act(callback); });
  fake.from.mockReset();
  operations = [];
  activityUnavailable = false;
});
afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
});

function merchantData(reviewsCount: number, events: string[]) {
  fake.from.mockImplementation((table: string) => {
    const data = {
      businesses: [{ id, owner_user_id: fake.user.id, name: "Commerce de recette", city: "Laval", address: "42 rue de Recette",
        is_active: true, avg_rating: 4, reviews_count: reviewsCount }],
      profiles: { display_name: "Marchande de recette" },
      business_menu_items: [],
      business_events: events.map((event_type, index) => ({ id: String(index), business_id: id, event_type,
        source: "recette", created_at: new Date().toISOString() })),
    }[table];
    if (data === undefined) throw new Error("Unexpected fixture table: " + table);
    const query = {
      select: (...args: unknown[]) => chain("select", ...args),
      eq: (...args: unknown[]) => chain("eq", ...args),
      gte: (...args: unknown[]) => chain("gte", ...args),
      order: (...args: unknown[]) => chain("order", ...args),
      limit: (...args: unknown[]) => chain("limit", ...args),
      abortSignal: (...args: unknown[]) => chain("abortSignal", ...args),
      maybeSingle: () => chain("maybeSingle"),
      then: (resolve: (value: unknown) => unknown) => {
        const unavailable = table === "business_events" && activityUnavailable;
        return Promise.resolve({ data: unavailable ? null : data,
          error: unavailable ? { message: "Lecture de recette indisponible" } : null,
          count: table === "business_events" ? events.length : null }).then(resolve);
      },
    };
    const chain = (operation: string, ...args: unknown[]) => {
      operations.push([table, operation, ...args]);
      return query;
    };
    return query;
  });
}

async function open() {
  await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter initialEntries={["/merchant/home"]}
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><MerchantHome /></MemoryRouter></QueryClientProvider>));
  await vi.waitFor(() => expect(host.querySelector("h1")).toHaveTextContent("Marchande de recette"));
}
const stats = () => [...host.querySelectorAll("h3")].find(el => el.textContent === "Performance (7 jours)")?.parentElement?.parentElement;
const metric = (label: string) => [...(stats()?.querySelectorAll("span") ?? [])].find(el => el.textContent === label)?.previousElementSibling;
const noEstimatedMetrics = () => {
  expect(host).not.toHaveTextContent(/Résumé des performances|Derniers 30 jours|Impressions|Prospects|Graphique d’activité|Graphique d'activité|Revenez demain/);
};

describe("merchant home measured performance", () => {
  it("does not turn five existing reviews into traffic or leads without actual events", async () => {
    merchantData(5, []);
    await open();
    await vi.waitFor(() => expect(metric("Vues du profil")).toHaveTextContent(/^0$/));
    expect(host).toHaveTextContent("5 avis");
    expect(operations).toContainEqual(["business_events", "eq", "business_id", id]);
    expect(operations.filter(([table, method]) => table === "business_events" && method === "select")).toHaveLength(1);
    noEstimatedMetrics();
  });
  it("keeps positive, independently measured seven-day events even when the business has no reviews", async () => {
    merchantData(0, ["profile_view", "profile_view", "phone_click"]);
    await open();
    await vi.waitFor(() => expect(metric("Vues du profil")).toHaveTextContent(/^2$/));
    expect(metric("Clics téléphone")).toHaveTextContent(/^1$/);
    expect(metric("Clics site web")).toHaveTextContent(/^0$/);
    expect(host).toHaveTextContent("0 avis");
    noEstimatedMetrics();
  });
  it("keeps the measured summary's error and read-only retry instead of falling back to a review estimate", async () => {
    merchantData(5, ["profile_view"]);
    activityUnavailable = true;
    await open();
    await vi.waitFor(() => expect(stats()?.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger les statistiques."));
    expect(metric("Vues du profil")).toBeUndefined();
    noEstimatedMetrics();
    activityUnavailable = false;
    const retry = [...(stats()?.querySelectorAll("button") ?? [])].find(el => el.textContent === "Réessayer");
    expect(retry).toBeEnabled();
    await act(async () => retry!.click());
    await vi.waitFor(() => expect(metric("Vues du profil")).toHaveTextContent(/^1$/));
    expect(operations.filter(([table, method]) => table === "business_events" && method === "select")).toHaveLength(2);
  });
});
