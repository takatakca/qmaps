import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminClaims from "@/pages/admin/AdminClaims";

const api = vi.hoisted(() => ({ from: vi.fn(), queue: vi.fn(), write: vi.fn(), eq: vi.fn(), receive: vi.fn(), returning: vi.fn(), changeBusiness: vi.fn(), transfer: vi.fn(), audit: vi.fn(), toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const claim = { id: "qa-claim", business_id: "qa-business", user_id: "qa-claimant", status: "pending", contact_name: "Demandeur de recette", business_email: "test@example.test", created_at: "2026-11-28", updated_at: "2026-11-29T10:10:10.123456+00:00", business: { id: "qa-business", name: "Commerce de recette", city: "Laval", is_claimed: true, owner_user_id: "owner-other" } };
const note = "Note de recette à conserver";
const receipt = { id: claim.id, status: "rejected", reviewed_by: "qa-admin", admin_note: note };
type Reply = { data: typeof receipt | null; error: { code: string } | null };
let host: HTMLDivElement;
let root: Root;
let rows: Array<typeof claim>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("confirm", () => true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  rows = [claim];
  api.audit.mockResolvedValue({ error: null });
  api.transfer.mockResolvedValue({ error: null });
  api.changeBusiness.mockReturnValue({ eq: async () => ({ error: null }) });
  const selection = { order: () => selection, limit: () => selection, eq: async () => ({ data: rows, error: null }) };
  const mutation = { eq: api.eq, select: api.returning, then: (resolve: (value: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve) };
  api.queue.mockReturnValue(selection);
  api.eq.mockReturnValue(mutation);
  api.write.mockReturnValue(mutation);
  api.returning.mockReturnValue({ maybeSingle: api.receive });
  api.from.mockImplementation((table: string) => {
    if (table === "business_claim_requests") return { select: api.queue, update: api.write };
    if (table === "businesses") return { update: api.changeBusiness };
    if (table === "business_owner_transfer_requests") return { insert: api.transfer };
    if (table === "admin_audit_logs") return { insert: api.audit };
    throw new Error("Unexpected table " + table);
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const button = (label: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
async function click(label: string) {
  const action = button(label);
  expect(action, label).toBeInTheDocument();
  await act(async () => action!.click());
}
async function openDraft() {
  await act(async () => root.render(<AdminClaims />));
  const field = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, note);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("Classic claim decision receipt", () => {
  it.each([null, { ...receipt, id: "other-claim" }, { ...receipt, status: "approved" }, { ...receipt, reviewed_by: "other-admin" }, { ...receipt, admin_note: "Autre note" }])(
    "preserves a draft and never journals an unconfirmed decision (%j)", async data => {
      api.receive.mockResolvedValueOnce({ data, error: null });
      await openDraft();
      await click("Rejeter");
      expect(api.audit).not.toHaveBeenCalled();
      expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Revendication rejetée" }));
      expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Décision non confirmée", variant: "destructive" }));
      expect(host.querySelector("textarea")).toHaveValue(note);
      expect(api.queue).toHaveBeenCalledTimes(2);
      expect(api.write).toHaveBeenCalledTimes(1);
    },
  );

  it("does not continue to attribution or transfer when the approval row lost its pending revision", async () => {
    api.receive.mockImplementationOnce(async () => { rows = []; return { data: null, error: null }; });
    await openDraft();
    await click("Approuver");
    expect(api.eq.mock.calls).toEqual([["id", claim.id], ["status", "pending"], ["updated_at", claim.updated_at]]);
    expect(api.transfer).not.toHaveBeenCalled();
    expect(api.changeBusiness).not.toHaveBeenCalled();
    expect(api.audit).not.toHaveBeenCalled();
    expect(host).toHaveTextContent("Aucune demande.");
  });

  it("waits for the exact receipt before auditing and blocks a competing click", async () => {
    let finish!: (reply: Reply) => void;
    api.receive.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await openDraft();
    await click("Rejeter");
    expect(button("Rejeter")).toBeDisabled();
    expect(button("Approuver")).toBeDisabled();
    await click("Approuver");
    expect(api.eq.mock.calls).toEqual([["id", claim.id], ["status", "pending"], ["updated_at", claim.updated_at]]);
    expect(api.returning).toHaveBeenCalledExactlyOnceWith("id,status,reviewed_by,admin_note");
    expect(api.audit).not.toHaveBeenCalled();
    rows = [];
    await act(async () => finish({ data: receipt, error: null }));
    expect(api.write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "rejected", reviewed_by: "qa-admin", admin_note: note }));
    expect(api.audit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: "claim_rejected", target_id: claim.id }));
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Revendication rejetée" }));
  });
});
