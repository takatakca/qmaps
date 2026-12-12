import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MyActivity from "@/pages/MyActivity";

const fixture = vi.hoisted(() => ({
  fetch: vi.fn(),
  user: { id: "user-a" } as { id: string } | null,
  loading: false,
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fixture.user, loading: fixture.loading }) }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://classic.example.test", "fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: fixture.fetch },
  }) };
});

const profile = (account: string) => ({ id: account, display_name: "Profil " + account });
const review = (account: string) => ({
  id: "avis-" + account, user_id: account, rating: 4, body: "Avis de " + account, businesses: null,
  useful: 0, funny: 0, cool: 0,
});
let host: HTMLDivElement;
let root: Root;
let delayedAccount: Promise<void> | undefined;
let failedTable: "profiles" | "reviews" | null;
let wrongAccountIn: "profiles" | "reviews" | null;
let hasReviews: boolean;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.user = { id: "user-a" };
  fixture.loading = false;
  delayedAccount = undefined;
  failedTable = null;
  wrongAccountIn = null;
  hasReviews = true;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fixture.fetch.mockReset().mockImplementation(async (address: string, options: RequestInit) => {
    const url = new URL(address);
    expect(options.method).toBe("GET");
    const table = url.pathname.split("/").at(-1);
    expect(["profiles", "reviews", "review_reactions"]).toContain(table);
    if (table === "review_reactions") return Response.json([]);
    const isProfile = table === "profiles";
    const account = url.searchParams.get(isProfile ? "id" : "user_id")!.slice(3);
    if (account === "user-a") await delayedAccount;
    if (failedTable === table) return Response.json({ message: "Internal example error" }, { status: 503 });
    const returnedAccount = wrongAccountIn === table ? "user-other" : account;
    if (isProfile) return Response.json([profile(returnedAccount)]);
    return Response.json(hasReviews ? [review(returnedAccount)] : []);
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const mount = () => act(async () => root.render(
  <MemoryRouter initialEntries={["/my-activity"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <MyActivity />
  </MemoryRouter>,
));

const requests = () => fixture.fetch.mock.calls.map(([address, options]) => ({ url: new URL(address), options: options as RequestInit }));

describe("Classic customer activity", () => {
  it("keeps a failed read distinct from an empty activity list and retries only reads for that account", async () => {
    failedTable = "reviews";
    await mount();
    expect(host).not.toHaveTextContent("Aucune activité récente");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger votre activité.");
    expect(host).not.toHaveTextContent("Internal example error");

    failedTable = null;
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Relire mon activité");
    expect(retry).toBeEnabled();
    await act(async () => retry!.click());
    expect(host).toHaveTextContent("Profil user-a");
    expect(host).toHaveTextContent("Avis de user-a");
    const activity = requests().filter(({ url }) => !url.pathname.endsWith("/review_reactions"));
    expect(activity.map(({ url }) => url.href).slice(0, 2).sort())
      .toEqual(activity.map(({ url }) => url.href).slice(2).sort());
    expect(activity).toHaveLength(4);
  });

  it("keeps delayed activity from the first account out of the second account's view", async () => {
    let finishFirst!: () => void;
    delayedAccount = new Promise(resolve => { finishFirst = resolve; });
    await mount();
    expect(fixture.fetch).toHaveBeenCalledTimes(2);
    expect(host).toHaveTextContent("Chargement de votre activité…");

    fixture.user = { id: "user-b" };
    await mount();
    expect(host).toHaveTextContent("Profil user-b");
    expect(host).toHaveTextContent("Avis de user-b");
    expect(requests().slice(0, 2).every(({ options }) => options.signal?.aborted)).toBe(true);

    await act(async () => finishFirst());
    expect(host).not.toHaveTextContent("Profil user-a");
    expect(host).not.toHaveTextContent("Avis de user-a");
    expect(host).toHaveTextContent("Profil user-b");
    expect(host).toHaveTextContent("Avis de user-b");
  });

  it("shows empty activity after a confirmed empty response", async () => {
    hasReviews = false;
    await mount();
    expect(host).toHaveTextContent("Aucune activité récente");
    expect(host.querySelector('[role="alert"]')).not.toBeInTheDocument();
    expect(fixture.fetch).toHaveBeenCalledTimes(2);
  });

  it("refuses review data for another account", async () => {
    wrongAccountIn = "reviews";
    await mount();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger votre activité.");
    expect(host).not.toHaveTextContent("user-other");
    expect(host).not.toHaveTextContent("Aucune activité récente");
  });

  it.each(["wrong account", "failed read"])("keeps verified reviews when the profile returns a %s", async scenario => {
    if (scenario === "wrong account") wrongAccountIn = "profiles";
    else failedTable = "profiles";
    await mount();
    expect(host).not.toHaveTextContent("Profil user-other");
    expect(host).toHaveTextContent("Utilisateur");
    expect(host).toHaveTextContent("Avis de user-a");
  });

  it("waits for authentication and clears loaded activity immediately on sign-out", async () => {
    fixture.loading = true;
    await mount();
    expect(host).toHaveTextContent("Vérification de la connexion…");
    expect(fixture.fetch).not.toHaveBeenCalled();
    fixture.loading = false;
    await mount();
    expect(host).toHaveTextContent("Avis de user-a");

    fixture.user = null;
    await mount();
    expect(host).toHaveTextContent("Connectez-vous pour consulter votre activité.");
    expect(host).not.toHaveTextContent("user-a");
    expect(fixture.fetch).toHaveBeenCalledTimes(3);
  });

  it("settles with a single reactions read for the displayed reviews", async () => {
    await mount();
    expect(host).toHaveTextContent("Avis de user-a");
    expect(host).toHaveTextContent("Utile 0");
    await mount();
    const reactions = requests().filter(({ url }) => url.pathname.endsWith("/review_reactions"));
    expect(reactions).toHaveLength(1);
    expect(reactions[0].url.searchParams.get("review_id")).toBe("in.(avis-user-a)");
  });
});
