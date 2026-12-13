import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminSponsored from "@/pages/admin/AdminSponsored";

const fixture = vi.hoisted(() => ({ fetch: vi.fn(), toast: vi.fn(), viewer: "qa-admin-a" }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: fixture.viewer } }) }));
vi.mock("@/hooks/use-toast", () => ({ toast: fixture.toast }));
vi.mock("@/hooks/useSponsoredCampaigns", () => ({ useSponsoredCampaignMetrics: () => ({ loading: true }) }));
vi.mock("@/components/admin/AdminLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fixture.fetch },
  }) };
});

const updatedAt = "2026-11-28T12:00:00.654321+00:00";
const row = (id: string, status: string, headline: string) => ({
  id, status, headline, placement: "all", business_id: "qa-business", user_id: "qa-merchant",
  created_at: "2026-11-28T12:00:00Z", updated_at: updatedAt, admin_note: null,
  business: { id: "qa-business", name: "Café de recette", city: "Laval", is_active: true, is_claimed: true },
});
const pending = row("qa-pending", "pending_review", "Campagne en attente de recette");
const approved = row("qa-approved", "approved", "Campagne approuvée de recette");
const approvedLater = row("qa-approved-latest", "approved", "Liste approuvée actualisée");
const receipt = { id: pending.id, status: "approved", reviewed_by: "qa-admin-a", admin_note: null };
let reply: (status: string | null, url: URL) => Response | Promise<Response>;
let mutate: () => Response | Promise<Response>;
let expectedWrite: { id: string; status: string };
let filters: (string | null)[];
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.toast.mockReset();
  fixture.viewer = "qa-admin-a";
  filters = [];
  reply = status => Response.json(status === "eq.approved" ? [approved] : [pending]);
  mutate = () => Response.json(receipt);
  expectedWrite = { id: pending.id, status: "approved" };
  fixture.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    expect(url.pathname).toBe("/rest/v1/sponsored_campaigns");
    if (options.method === "PATCH") {
      expect(url.searchParams.get("id")).toBe("eq." + expectedWrite.id);
      expect(url.searchParams.get("status")).toBe("eq.pending_review");
      expect(url.searchParams.get("updated_at")).toBe("eq." + updatedAt);
      expect(url.searchParams.get("select")).toBe("id,status,reviewed_by,admin_note");
      expect(JSON.parse(String(options.body))).toMatchObject({ status: expectedWrite.status, reviewed_by: "qa-admin-a" });
      return mutate();
    }
    expect(options.method).toBe("GET");
    const status = url.searchParams.get("status");
    filters.push(status);
    return reply(status, url);
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const mount = () => act(async () => root.render(<AdminSponsored />));
const writes = () => fixture.fetch.mock.calls.filter(([, options]) => options.method === "PATCH");
async function click(label: string) {
  const button = [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label)!;
  expect(button).toBeEnabled();
  await act(async () => { button.click(); });
}

describe("Classic sponsored list follows the active filter", () => {
  it.each([true, false])("keeps the approved filter when the previous read settles (approved first = %s)", async approvedFirst => {
    let finishPending!: (response: Response) => void;
    let finishApproved!: (response: Response) => void;
    reply = status => status === "eq.approved"
      ? new Promise(resolve => { finishApproved = resolve; })
      : new Promise(resolve => { finishPending = resolve; });
    await mount();
    await click("Approuvée");
    expect(filters).toEqual(["eq.pending_review", "eq.approved"]);
    if (approvedFirst) {
      await act(async () => finishApproved(Response.json([approved])));
      expect(host).toHaveTextContent(approved.headline);
    }
    await act(async () => finishPending(Response.json([pending])));
    expect(host).not.toHaveTextContent(pending.headline);
    if (!approvedFirst) {
      expect(host).toHaveTextContent(/Chargement/);
      await act(async () => finishApproved(Response.json([approved])));
    }
    expect(host).toHaveTextContent(approved.headline);
    expect(writes()).toHaveLength(0);
  });

  it("refreshes the filter selected while the confirmed decision was awaiting its receipt", async () => {
    let finish!: (response: Response) => void;
    mutate = () => new Promise(resolve => { finish = resolve; });
    await mount();
    await click("Approuver");
    await click("Approuvée");
    expect(host).toHaveTextContent(approved.headline);
    reply = status => Response.json(status === "eq.approved" ? [approvedLater] : [pending]);
    await act(async () => finish(Response.json(receipt)));
    expect(fixture.toast).toHaveBeenCalledExactlyOnceWith({ title: "Campagne approuvée" });
    expect(filters).toEqual(["eq.pending_review", "eq.approved", "eq.approved"]);
    expect(host).toHaveTextContent(approvedLater.headline);
    expect(host).not.toHaveTextContent(pending.headline);
    expect(writes()).toHaveLength(1);
  });

  it("blocks two simultaneous decision clicks until the one receipt is read", async () => {
    let finish!: (response: Response) => void;
    mutate = () => new Promise(resolve => { finish = resolve; });
    await mount();
    const approve = [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === "Approuver")!;
    await act(async () => { approve.click(); approve.click(); });
    expect(approve).toBeDisabled();
    expect(writes()).toHaveLength(1);
    await act(async () => finish(Response.json(receipt)));
    expect(fixture.toast).toHaveBeenCalledExactlyOnceWith({ title: "Campagne approuvée" });
  });

  it("keeps a failed current-filter read separate from a confirmed empty list and retries that filter", async () => {
    await mount();
    reply = () => Response.json({ message: "Unavailable" }, { status: 503 });
    await click("Approuvée");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger les campagnes.");
    expect(host).not.toHaveTextContent("Aucune campagne.");
    expect(host).not.toHaveTextContent(pending.headline);
    reply = () => Response.json([approved]);
    await click("Réessayer");
    expect(host).toHaveTextContent(approved.headline);
    expect(filters).toEqual(["eq.pending_review", "eq.approved", "eq.approved"]);
    expect(writes()).toHaveLength(0);
  });

  it("does not publish a decision receipt or restart the list after the moderator changes", async () => {
    let finish!: (response: Response) => void;
    mutate = () => new Promise(resolve => { finish = resolve; });
    await mount();
    await click("Approuver");
    fixture.viewer = "qa-admin-b";
    reply = () => Response.json([row("qa-b", "pending_review", "Nouveau compte de recette")]);
    await mount();
    expect(host).toHaveTextContent("Nouveau compte de recette");
    await act(async () => finish(Response.json(receipt)));
    expect(host).toHaveTextContent("Nouveau compte de recette");
    expect(fixture.toast).not.toHaveBeenCalled();
    expect(filters).toEqual(["eq.pending_review", "eq.pending_review"]);
    expect(writes()).toHaveLength(1);
  });
});

const campaignCursorTime = "2026-11-28T12:00:00.123456+00:00";
const candidateId = (index: number) => "00000000-0000-4000-8000-" + index.toString().padStart(12, "0");
const campaignQueue = Array.from({ length: 101 }, (_, offset) => ({
  ...row(candidateId(101 - offset), "pending_review", `Campagne de pagination n°${101 - offset}`),
  created_at: campaignCursorTime,
}));
const expectedCursor = `(created_at.lt.${campaignCursorTime},and(created_at.eq.${campaignCursorTime},id.lt.${candidateId(2)}))`;
const pageReads = () => fixture.fetch.mock.calls
  .filter(([, options]) => options.method === "GET")
  .map(([address]) => new URL(address).searchParams);

describe("Classic sponsored moderation pagination", () => {
  it("atteint la 101e campagne à la même microseconde et permet de relire le même curseur", async () => {
    let unavailable = true;
    reply = (_status, url) => {
      const after = url.searchParams.get("or");
      if (after && unavailable) return Response.json({ message: "Temporary failure" }, { status: 503 });
      return Response.json(after ? campaignQueue.slice(100) : campaignQueue.slice(0, Number(url.searchParams.get("limit"))));
    };
    await mount();
    expect(host).toHaveTextContent(campaignQueue[99].headline);
    expect([...host.querySelectorAll("p")].some(p => p.textContent?.trim() === campaignQueue[100].headline)).toBe(false);
    expect(host.querySelectorAll("textarea")).toHaveLength(100);
    await click("Campagnes plus anciennes");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger les campagnes.");
    expect(host).not.toHaveTextContent("Aucune campagne.");
    unavailable = false;
    await click("Réessayer");
    expect(host).toHaveTextContent(campaignQueue[100].headline);
    expect(host.querySelectorAll("textarea")).toHaveLength(1);
    expect(pageReads().map(params => params.get("or"))).toEqual([null, expectedCursor, expectedCursor]);
    expect(pageReads().map(params => params.get("order"))).toEqual(Array(3).fill("created_at.desc,id.desc"));
    expect(pageReads().map(params => params.get("status"))).toEqual(Array(3).fill("eq.pending_review"));
    expect(pageReads().every(params => params.get("limit") === "101")).toBe(true);
    await click("Campagnes plus récentes");
    expect(host.querySelectorAll("textarea")).toHaveLength(100);
    expect(pageReads().at(-1)?.get("or")).toBeNull();
    expect(writes()).toHaveLength(0);
  });

  it("repart de la première page pour le filtre des campagnes terminées", async () => {
    const ended = row(candidateId(102), "ended", "Campagne terminée de recette");
    reply = (status, url) => Response.json(status === "eq.ended" ? [ended] :
      url.searchParams.has("or") ? campaignQueue.slice(100) : campaignQueue.slice(0, Number(url.searchParams.get("limit"))));
    await mount();
    expect([...host.querySelectorAll("button")].find(button => button.textContent === "Terminée")).toBeEnabled();
    await click("Campagnes plus anciennes");
    expect(host.querySelectorAll("textarea")).toHaveLength(1);
    await click("Terminée");
    expect(host).toHaveTextContent(ended.headline);
    expect(pageReads().at(-1)?.get("status")).toBe("eq.ended");
    expect(pageReads().at(-1)?.get("or")).toBeNull();
    expect(writes()).toHaveLength(0);
  });

  it("relit la page active après un reçu incertain sans renvoyer la décision", async () => {
    expectedWrite = { id: campaignQueue[100].id, status: "paused" };
    mutate = () => Response.json(null);
    reply = (_status, url) => Response.json(url.searchParams.has("or") ? campaignQueue.slice(100) :
      campaignQueue.slice(0, Number(url.searchParams.get("limit"))));
    await mount();
    await click("Campagnes plus anciennes");
    await click("Mettre en pause");
    expect(fixture.toast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "Décision non confirmée" }));
    expect(host).toHaveTextContent(campaignQueue[100].headline);
    expect(pageReads().map(params => params.get("or"))).toEqual([null, expectedCursor, expectedCursor]);
    expect(pageReads().map(params => params.get("status"))).toEqual(Array(3).fill("eq.pending_review"));
    expect(writes()).toHaveLength(1);
  });
});
