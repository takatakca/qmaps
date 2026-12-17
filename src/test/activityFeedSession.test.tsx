import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Activity from "@/pages/Activity";

const fixture = vi.hoisted(() => ({
  viewer: { id: "029d484e-f904-4cf0-9db1-395a3272a945" },
  fetch: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fixture.viewer }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fixture.fetch },
  }) };
});
vi.mock("@/lib/geo", () => ({ getCurrentPosition: vi.fn(async () => ({ latitude: 45.5, longitude: -73.5 })) }));
vi.mock("@/components/Seo", () => ({ default: () => null }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/social/SuggestedUsersList", () => ({ default: () => null }));
vi.mock("@/components/recommendations/DirectoryRecommendations", () => ({ default: () => null }));
vi.mock("@/hooks/useRecommendedBusinesses", () => ({
  useRecommendedBusinesses: () => ({ trending: [], loading: false }),
}));

const firstViewer = fixture.viewer;
const secondViewer = { id: "ea439a0f-0762-4157-8a03-49be2eac2baf" };
const actorA = "96073063-5d8a-403a-ab29-3cc94d9e1826";
const actorB = "7a140944-a706-4cda-ba5b-767f66faf694";
const businessId = "c846b214-83cd-4782-96b9-6f98b18d8320";
const notes = ["Avis de la première relation de recette", "Avis de la seconde relation de recette"];
const reviewed = [actorA, actorB].map((actor, i) => ({
  id: `${i}`, user_id: actor, business_id: businessId, body: notes[i], rating: 5,
  businesses: { id: businessId, name: "Commerce de recette" }, created_at: "2026-12-01T03:02:01.123456+00:00",
}));
const follows = (actor: string, viewer = firstViewer.id) => Response.json([{ follower_id: viewer, following_id: actor }]);
const router = (children: ReactNode) => <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>{children}</MemoryRouter>;
let host: HTMLDivElement;
let root: Root;
let loadFollows: (viewer: string | null, init: RequestInit) => Response | Promise<Response>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.viewer = firstViewer;
  loadFollows = viewer => viewer === `eq.${firstViewer.id}` ? follows(actorA) : follows(actorB, secondViewer.id);
  fixture.fetch.mockReset().mockImplementation(async (input: string, init: RequestInit) => {
    const url = new URL(input);
    expect(init.method).toBe("GET");
    const table = url.pathname.split("/").at(-1);
    if (table === "follows") {
      expect(url.searchParams.get("select")).toBe("follower_id,following_id");
      return loadFollows(url.searchParams.get("follower_id"), init);
    }
    return Response.json(table === "reviews" ? reviewed : []);
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const mount = () => act(async () => root.render(router(<Activity />)));
const click = async (name: string) => {
  const button = [...host.querySelectorAll("button")].find(element => element.textContent?.trim() === name);
  expect(button).toBeDefined();
  await act(async () => button!.click());
};

describe("Activity uses the current account's follow list", () => {
  it("ignores an old viewer's follow response after the new view has rendered", async () => {
    let finishOld!: (response: Response) => void;
    let oldSignal: AbortSignal | null | undefined;
    loadFollows = (viewer, init) => {
      if (viewer !== `eq.${firstViewer.id}`) return follows(actorB, secondViewer.id);
      oldSignal = init.signal;
      return new Promise(resolve => { finishOld = resolve; });
    };
    await mount();
    await click("AMIS");
    fixture.viewer = secondViewer;
    await mount();
    expect(host).toHaveTextContent(notes[1]);
    expect(host).not.toHaveTextContent(notes[0]);
    await act(async () => finishOld(follows(actorA)));
    expect(host).toHaveTextContent(notes[1]);
    expect(host).not.toHaveTextContent(notes[0]);
    expect(oldSignal?.aborted).toBe(true);
  });

  it("refuses a follow row scoped to a different account", async () => {
    loadFollows = () => follows(actorB, secondViewer.id);
    await mount();
    await click("AMIS");
    expect(host.querySelector("[role=alert]")).toHaveTextContent("Impossible de lire les comptes suivis.");
    expect(host).not.toHaveTextContent(notes[1]);
  });

  it("leaves public activity available and retries a failed private read without inventing an empty follow list", async () => {
    loadFollows = () => Response.json({ message: "Upstream private detail" }, { status: 503 });
    await mount();
    expect(host).toHaveTextContent(notes[0]);
    await click("AMIS");
    expect(host.querySelector("[role=alert]")).toHaveTextContent("Impossible de lire les comptes suivis.");
    expect(host).not.toHaveTextContent("Suivez d'autres utilisateurs");
    expect(host).not.toHaveTextContent("Upstream private detail");
    loadFollows = () => follows(actorA);
    await click("Réessayer l’activité");
    expect(host).toHaveTextContent(notes[0]);
    expect(host).not.toHaveTextContent(notes[1]);
    expect(host.querySelector("[role=alert]")).toBeNull();
  });
});
