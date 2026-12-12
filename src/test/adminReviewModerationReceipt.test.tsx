import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminReviews from "@/pages/admin/AdminReviews";

const fixture = vi.hoisted(() => ({ from: vi.fn(), update: vi.fn(), eq: vi.fn(), receipt: vi.fn(), audit: vi.fn(), toast: vi.fn(), prompt: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: fixture.from } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fixture.toast }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const review = { id: "qa-review", moderation_status: "visible", rating: 3, body: "Avis de recette", created_at: "2026-11-28", updated_at: "2026-11-29T02:07:33+00:00", business_id: "qa-business", user_id: "qa-reviewer", hidden_reason: null };
const reason = "Motif de recette";
const receipt = { id: review.id, moderation_status: "hidden", hidden_by: "qa-admin", hidden_reason: reason };
let rows: Array<typeof review>;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("prompt", fixture.prompt);
  fixture.prompt.mockReturnValue(reason);
  rows = [review];
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fixture.audit.mockResolvedValue({ error: null });
  const mutation = { eq: fixture.eq, select: () => ({ maybeSingle: fixture.receipt }), then: (fn: (value: { error: null }) => unknown) => Promise.resolve({ error: null }).then(fn) };
  fixture.eq.mockReturnValue(mutation);
  fixture.update.mockReturnValue(mutation);
  fixture.from.mockImplementation((table: string) => {
    if (table === "admin_audit_logs") return { insert: fixture.audit };
    if (table !== "reviews") throw new Error("Unexpected table " + table);
    return { select: () => ({ order: () => ({ order: () => ({ limit: async () => ({ data: rows, error: null }) }) }) }), update: fixture.update };
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const button = (label: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
async function click(label: string) {
  expect(button(label), label).toBeInTheDocument();
  await act(async () => button(label)!.click());
}
async function open() { await act(async () => root.render(<AdminReviews />)); }

describe("Classic admin review visibility receipt", () => {
  it.each([null, { ...receipt, id: "other-review" }, { ...receipt, moderation_status: "visible" }, { ...receipt, hidden_by: "other-admin" }])(
    "does not audit or announce an unconfirmed hide (%j)", async data => {
      fixture.receipt.mockResolvedValueOnce({ data, error: null });
      await open();
      await click("Masquer");
      expect(fixture.audit).not.toHaveBeenCalled();
      expect(fixture.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Avis masqué" }));
      expect(fixture.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Visibilité non confirmée", variant: "destructive" }));
    },
  );

  it("keeps the reason for a deliberate retry without replaying an unconfirmed decision", async () => {
    fixture.receipt.mockResolvedValueOnce({ data: null, error: null });
    fixture.prompt.mockReturnValueOnce(reason).mockReturnValueOnce(null);
    await open();
    await click("Masquer");
    expect(fixture.update).toHaveBeenCalledTimes(1);
    await click("Masquer");
    expect(fixture.prompt).toHaveBeenLastCalledWith("Raison du masquage ?", reason);
    expect(fixture.update).toHaveBeenCalledTimes(1);
    expect(fixture.audit).not.toHaveBeenCalled();
  });

  it("guards the displayed revision and blocks a second decision until its exact receipt", async () => {
    let finish!: (response: { data: typeof receipt; error: null }) => void;
    fixture.receipt.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await open();
    await click("Masquer");
    expect(button("Masquer")).toBeDisabled();
    await click("Masquer");
    expect(fixture.update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ moderation_status: "hidden", hidden_reason: reason, hidden_by: "qa-admin" }));
    expect(fixture.eq.mock.calls).toEqual([["id", review.id], ["updated_at", review.updated_at]]);
    expect(fixture.audit).not.toHaveBeenCalled();
    rows = [{ ...review, moderation_status: "hidden", hidden_reason: reason }];
    await act(async () => finish({ data: receipt, error: null }));
    expect(fixture.audit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: "review_hidden", target_id: review.id }));
    expect(fixture.toast).toHaveBeenCalledWith({ title: "Avis masqué" });
    expect(button("Restaurer")).toBeEnabled();
  });

  it("confirms the restore independently of a refused audit without replaying the review write", async () => {
    rows = [{ ...review, moderation_status: "hidden", hidden_reason: reason }];
    fixture.receipt.mockImplementationOnce(async () => {
      rows = [review];
      return { data: { ...receipt, moderation_status: "visible", hidden_by: null, hidden_reason: null }, error: null };
    });
    fixture.audit.mockResolvedValueOnce({ error: { message: "Audit indisponible" } });
    await open();
    await click("Restaurer");
    expect(fixture.update).toHaveBeenCalledTimes(1);
    expect(fixture.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Avis restauré, audit non confirmé", variant: "destructive" }));
  });
});
