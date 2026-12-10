import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminReviewModeration from "@/pages/admin/AdminReviewModeration";

const api = vi.hoisted(() => ({
  from: vi.fn(), getUser: vi.fn(), getSession: vi.fn(), score: vi.fn(), visibility: vi.fn(), audit: vi.fn(), auditRead: vi.fn(),
  account: "admin-a",
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: api.from, auth: { getUser: api.getUser, getSession: api.getSession } },
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isAdmin: true, user: { id: api.account } }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const id = "f8133d71-1382-490c-981f-47bb7e0681a9";
const review = { id, body: "Avis à examiner", rating: 3, user_id: "reviewer", business_id: "cafe", moderation_status: "visible", created_at: "2026-11-27", updated_at: "review-revision" };
const score = { review_id: id, status: "visible", updated_at: "score-revision" };
const reason = "Motif de recette";
type Result = { data: unknown; error: { message: string } | null };
type Write = (payload: Record<string, unknown>, filters: Array<[string, string]>, token: string) => Promise<Result>;
const refused = { data: null, error: { message: "Écriture refusée" } };
let host: HTMLDivElement;
let root: Root;

function mutation(handler: Write, payload: Record<string, unknown>) {
  const filters: Array<[string, string]> = [];
  let token = "";
  const run = () => handler(payload, filters, token);
  const query = {
    eq: (key: string, value: string) => { filters.push([key, value]); return query; },
    select: () => query,
    setHeader: (name: string, value: string) => { if (name.toLowerCase() === "authorization") token = value; return query; },
    maybeSingle: run,
    then: (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) => run().then(resolve, reject),
  };
  return query;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.account = "admin-a";
  api.getUser.mockImplementation(async () => ({ data: { user: { id: api.account } }, error: null }));
  api.getSession.mockImplementation(async () => ({ data: { session: { user: { id: api.account }, access_token: "local-fixture-" + api.account } }, error: null }));
  api.score.mockImplementation(async (payload: object) => ({ data: { review_id: id, ...payload }, error: null }));
  api.visibility.mockImplementation(async (payload: object) => ({ data: { id, ...payload }, error: null }));
  api.audit.mockImplementation(async (payload: object) => ({ data: payload, error: null }));
  api.auditRead.mockResolvedValue({ data: null, error: null });
  const tableRows: Record<string, unknown[]> = {
    review_trust_scores: [score], reviews: [review], businesses: [], profiles: [], review_moderation_signals: [], review_moderation_actions: [],
  };
  api.from.mockImplementation((table: string) => {
    const read = { data: tableRows[table], error: null };
    const filters: Array<[string, string]> = [];
    const query = {
      select: () => query, order: () => query, in: () => query, limit: () => query,
      eq: (key: string, value: string) => { filters.push([key, value]); return query; }, setHeader: () => query,
      then: (resolve: (value: Result) => unknown) => Promise.resolve(read).then(resolve),
      maybeSingle: () => table === "review_moderation_actions" ? api.auditRead(filters) : Promise.resolve({ data: read.data[0], error: null }),
      update: (value: Record<string, unknown>) => mutation(table === "review_trust_scores" ? api.score : api.visibility, value),
      insert: (value: Record<string, unknown>) => mutation(api.audit, value),
    };
    return query;
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const button = (container: ParentNode, label: string) => [...container.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
async function click(container: ParentNode, label: string) {
  const target = button(container, label);
  expect(target, label).toBeInTheDocument();
  await act(async () => target!.click());
}

async function open(action: "Masquer" | "Restaurer") {
  await act(async () => root.render(<AdminReviewModeration />));
  await click(host, action);
  expect(dialog()).toBeInTheDocument();
  if (action === "Masquer") {
    const field = dialog()!.querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, reason);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(field).toHaveValue(reason);
  }
}

describe("Classic review moderation decision receipts", () => {
  it.each(["Masquer", "Restaurer"] as const)("keeps a refused %s open and never writes later stages", async action => {
    api.score.mockResolvedValueOnce(refused);
    await open(action);
    await click(dialog()!, action);
    expect(dialog()?.querySelector('[role="alert"]')).toHaveTextContent("statut de modération n’a pas été confirmé");
    expect(api.score).toHaveBeenCalledTimes(1);
    expect(api.visibility).not.toHaveBeenCalled();
    expect(api.audit).not.toHaveBeenCalled();
    if (action === "Masquer") expect(dialog()?.querySelector("textarea")).toHaveValue(reason);
    expect(button(dialog()!, action)).toBeDisabled();
    await click(dialog()!, "Relire cet avis");
    expect(dialog()?.querySelector('[role="status"]')).toHaveTextContent("Modération : Visible. Avis : Visible.");
    expect(api.score).toHaveBeenCalledTimes(1);
  });

  it("explains partial effects on a mismatched public row and does not write an audit", async () => {
    api.visibility.mockResolvedValueOnce({ data: { id: "different-review", moderation_status: "hidden" }, error: null });
    await open("Masquer");
    await click(dialog()!, "Masquer");
    expect(dialog()?.querySelector('[role="alert"]')).toHaveTextContent("visibilité publique n’a pas été confirmée");
    expect(button(dialog()!, "Masquer")).toBeDisabled();
    expect(api.score).toHaveBeenCalledTimes(1);
    expect(api.visibility).toHaveBeenCalledTimes(1);
    expect(api.audit).not.toHaveBeenCalled();
    await click(dialog()!, "Relire cet avis");
    expect(api.score).toHaveBeenCalledTimes(1);
    expect(api.visibility).toHaveBeenCalledTimes(1);
  });

  it("does not accept a restore receipt that leaves the hiding metadata in place", async () => {
    api.visibility.mockResolvedValueOnce({ data: { id, moderation_status: "visible", hidden_at: null, hidden_by: "previous-admin", hidden_reason: null }, error: null });
    await open("Restaurer");
    await click(dialog()!, "Restaurer");
    expect(dialog()?.querySelector('[role="alert"]')).toHaveTextContent("visibilité publique n’a pas été confirmée");
    expect(api.audit).not.toHaveBeenCalled();
  });

  it("confirms a lost audit response only by rereading the exact same audit, with no write replay", async () => {
    api.audit.mockRejectedValueOnce(new Error("Lost response"));
    await open("Restaurer");
    await click(dialog()!, "Restaurer");
    expect(dialog()?.querySelector('[role="alert"]')).toHaveTextContent("inscription dans l’historique n’a pas été confirmée");
    expect(button(dialog()!, "Restaurer")).toBeDisabled();
    const receipt = api.audit.mock.calls[0][0];
    api.auditRead.mockResolvedValueOnce({ data: { ...receipt, actor_user_id: "other-admin" }, error: null });
    api.auditRead.mockResolvedValueOnce({ data: receipt, error: null });
    await click(dialog()!, "Vérifier l’historique");
    expect(dialog()?.querySelector('[role="alert"]')).toBeInTheDocument();
    await click(dialog()!, "Vérifier l’historique");
    expect(dialog()).toBeNull();
    expect(host.querySelector('[role="status"]')).toHaveTextContent("Décision confirmée et consignée");
    expect(api.auditRead.mock.calls).toEqual([[[["id", receipt.id]]], [[["id", receipt.id]]]]);
    expect(api.score).toHaveBeenCalledTimes(1);
    expect(api.visibility).toHaveBeenCalledTimes(1);
    expect(api.audit).toHaveBeenCalledTimes(1);
  });

  it("requires exact rows and a single same-account write at each stage before reporting success", async () => {
    let finish!: (result: Result) => void;
    api.score.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await open("Masquer");
    await click(dialog()!, "Masquer");
    expect(button(dialog()!, "Masquer")).toBeDisabled();
    await click(dialog()!, "Masquer");
    expect(api.score).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "hidden", reviewed_by: "admin-a" }), [["review_id", id], ["updated_at", score.updated_at]], "Bearer local-fixture-admin-a");
    expect(api.visibility).not.toHaveBeenCalled();
    await act(async () => finish({ data: { review_id: id, ...api.score.mock.calls[0][0] }, error: null }));
    expect(api.visibility).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ moderation_status: "hidden", hidden_reason: reason, hidden_by: "admin-a" }), [["id", id], ["updated_at", review.updated_at]], "Bearer local-fixture-admin-a");
    expect(api.audit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ review_id: id, actor_user_id: "admin-a", action: "hide_review", reason, previous_status: "visible", new_status: "hidden" }), [], "Bearer local-fixture-admin-a");
    expect(dialog()).toBeNull();
    expect(host.querySelector('[role="status"]')).toHaveTextContent("Décision confirmée et consignée");
  });

  it("stops later writes after an account change and does not show the old account’s dialog or receipt", async () => {
    let finish!: (result: Result) => void;
    api.score.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await open("Masquer");
    await click(dialog()!, "Masquer");
    api.account = "admin-b";
    await act(async () => root.render(<AdminReviewModeration />));
    expect(dialog()).toBeNull();
    await act(async () => finish({ data: { review_id: id, ...api.score.mock.calls[0][0] }, error: null }));
    expect(api.visibility).not.toHaveBeenCalled();
    expect(api.audit).not.toHaveBeenCalled();
    expect(host.querySelector('[role="status"]')).not.toBeInTheDocument();
  });

  it("refuses a server-verified identity that differs from the visible administrator before any write", async () => {
    api.getUser.mockResolvedValueOnce({ data: { user: { id: "admin-b" } }, error: null });
    await open("Masquer");
    await click(dialog()!, "Masquer");
    expect(dialog()?.querySelector('[role="alert"]')).toHaveTextContent("Aucune décision n’a été envoyée");
    expect(api.getUser).toHaveBeenCalledExactlyOnceWith("local-fixture-admin-a");
    expect(api.score).not.toHaveBeenCalled();
    expect(api.visibility).not.toHaveBeenCalled();
    expect(api.audit).not.toHaveBeenCalled();
  });
});
