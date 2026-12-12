import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminClaims from "@/pages/admin/AdminClaims";

const api = vi.hoisted(() => ({
  from: vi.fn(), queue: vi.fn(), write: vi.fn(), eq: vi.fn(), receive: vi.fn(), returning: vi.fn(),
  readBusiness: vi.fn(), readFields: vi.fn(), readId: vi.fn(),
  changeBusiness: vi.fn(), businessEq: vi.fn(), businessIs: vi.fn(), businessReturn: vi.fn(), businessReceipt: vi.fn(),
  transfer: vi.fn(), transferReturn: vi.fn(), transferReceipt: vi.fn(), audit: vi.fn(), toast: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const claim = { id: "qa-claim", business_id: "qa-business", user_id: "qa-claimant", status: "pending", contact_name: "Demandeur de recette", business_email: "test@example.test", created_at: "2026-11-28", updated_at: "2026-11-29T10:10:10.123456+00:00", business: { id: "qa-business", name: "Commerce de recette", city: "Laval", is_active: true, is_claimed: true, owner_user_id: "owner-other" as string | null } };
const note = "Note de recette à conserver";
const receipt = { id: claim.id, status: "rejected", reviewed_by: "qa-admin", admin_note: note };
const businessReceipt = { id: claim.business_id, is_active: true, is_claimed: true, owner_user_id: claim.user_id };
const transferReceipt = {
  id: "d6933cdf-6c46-405e-8957-57a50dcd210c", business_id: claim.business_id,
  claim_request_id: claim.id, requested_owner_user_id: claim.user_id,
  current_owner_user_id: claim.business.owner_user_id, status: "pending",
};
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
  api.readBusiness.mockResolvedValue({ data: claim.business, error: null });
  api.readId.mockReturnValue({ maybeSingle: api.readBusiness });
  api.readFields.mockReturnValue({ eq: api.readId });
  api.businessReceipt.mockResolvedValue({ data: businessReceipt, error: null });
  api.transferReceipt.mockResolvedValue({ data: transferReceipt, error: null });
  const businessMutation = {
    eq: api.businessEq, is: api.businessIs, select: api.businessReturn,
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve),
  };
  api.businessEq.mockReturnValue(businessMutation);
  api.businessIs.mockReturnValue(businessMutation);
  api.businessReturn.mockReturnValue({ maybeSingle: api.businessReceipt });
  api.changeBusiness.mockReturnValue(businessMutation);
  api.transferReturn.mockReturnValue({ maybeSingle: api.transferReceipt });
  api.transfer.mockReturnValue({
    select: api.transferReturn,
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve),
  });
  const selection = { order: () => selection, limit: () => selection, eq: async () => ({ data: rows, error: null }) };
  const mutation = { eq: api.eq, select: api.returning, then: (resolve: (value: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve) };
  api.queue.mockReturnValue(selection);
  api.eq.mockReturnValue(mutation);
  api.write.mockReturnValue(mutation);
  api.returning.mockReturnValue({ maybeSingle: api.receive });
  api.from.mockImplementation((table: string) => {
    if (table === "business_claim_requests") return { select: api.queue, update: api.write };
    if (table === "businesses") return { select: api.readFields, update: api.changeBusiness };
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

function acceptedApproval(business = claim.business) {
  rows = [{ ...claim, business }];
  api.readBusiness.mockResolvedValue({ data: business, error: null });
  api.receive.mockResolvedValue({ data: { ...receipt, status: "approved" }, error: null });
}

const assertFollowupUnconfirmed = () => {
  expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({
    title: "Décision enregistrée, suivi non confirmé", variant: "destructive",
  }));
  expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Revendication approuvée" }));
  expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Demande approuvée, transfert propriétaire créé pour révision." }));
  expect(api.audit).not.toHaveBeenCalled();
};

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
    expect(api.readBusiness).not.toHaveBeenCalled();
  });

  it.each([
    { ...claim.business, owner_user_id: "new-owner" },
    { ...claim.business, is_claimed: false },
    { ...claim.business, id: "wrong-listing" },
    null,
  ])("demands confirmation again when the fresh listing does not match the selected context (%j)", async data => {
    acceptedApproval();
    api.readBusiness.mockResolvedValue({ data, error: null });
    await openDraft();
    await click("Approuver");
    expect(api.readFields).toHaveBeenCalledExactlyOnceWith("id,name,city,is_active,is_claimed,owner_user_id");
    expect(api.readId).toHaveBeenCalledExactlyOnceWith("id", claim.business_id);
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({
      title: data?.id === claim.business_id ? "La fiche a changé" : "Fiche non vérifiée",
      variant: "destructive",
    }));
    expect(api.write).not.toHaveBeenCalled();
    expect(api.changeBusiness).not.toHaveBeenCalled();
    expect(api.transfer).not.toHaveBeenCalled();
    expect(api.audit).not.toHaveBeenCalled();
    expect(host.querySelector("textarea")).toHaveValue(note);
  });

  it.each([
    { data: null, error: null },
    { data: null, error: { code: "503" } },
    { data: { ...businessReceipt, id: "another-listing" }, error: null },
    { data: { ...businessReceipt, owner_user_id: "another-owner" }, error: null },
    { data: { ...businessReceipt, is_claimed: false }, error: null },
  ])("does not report successful attribution without the exact business receipt (%j)", async reply => {
    acceptedApproval({ ...claim.business, is_claimed: false, owner_user_id: null });
    api.businessReceipt.mockResolvedValue(reply);
    await openDraft();
    await click("Approuver");
    expect(api.write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "approved" }));
    expect(api.readBusiness.mock.invocationCallOrder[0]).toBeLessThan(api.write.mock.invocationCallOrder[0]);
    expect(api.changeBusiness).toHaveBeenCalledExactlyOnceWith({ is_claimed: true, owner_user_id: claim.user_id });
    expect(api.businessEq).toHaveBeenCalledWith("is_active", true);
    expect(api.businessEq).toHaveBeenCalledWith("id", claim.business_id);
    expect(api.businessEq).toHaveBeenCalledWith("is_claimed", false);
    expect(api.businessIs).toHaveBeenCalledWith("owner_user_id", null);
    expect(api.businessReturn).toHaveBeenCalledExactlyOnceWith("id,is_active,is_claimed,owner_user_id");
    assertFollowupUnconfirmed();
  });

  it("reports the attribution once the verified claimant’s listing receipt matches", async () => {
    acceptedApproval({ ...claim.business, is_claimed: false, owner_user_id: claim.user_id });
    await openDraft();
    await click("Approuver");
    expect(api.changeBusiness).toHaveBeenCalledExactlyOnceWith({ is_claimed: true });
    expect(api.businessEq).toHaveBeenCalledWith("owner_user_id", claim.user_id);
    expect(api.audit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: "claim_approved" }));
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Revendication approuvée" }));
    expect(api.transfer).not.toHaveBeenCalled();
  });

  it.each([
    { data: null, error: null },
    { data: null, error: { code: "503" } },
    { data: { ...transferReceipt, id: null }, error: null },
    { data: { ...transferReceipt, business_id: "another-listing" }, error: null },
    { data: { ...transferReceipt, claim_request_id: "another-claim" }, error: null },
    { data: { ...transferReceipt, requested_owner_user_id: "another-owner" }, error: null },
    { data: { ...transferReceipt, current_owner_user_id: "another-current-owner" }, error: null },
    { data: { ...transferReceipt, status: "approved" }, error: null },
  ])("does not report that a transfer was requested when the exact insert receipt is missing (%j)", async reply => {
    acceptedApproval();
    api.transferReceipt.mockResolvedValue(reply);
    await openDraft();
    await click("Approuver");
    expect(api.transfer).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      business_id: claim.business_id, requested_owner_user_id: claim.user_id, claim_request_id: claim.id,
    }));
    expect(api.transferReturn).toHaveBeenCalledExactlyOnceWith("id,business_id,claim_request_id,requested_owner_user_id,current_owner_user_id,status");
    expect(api.changeBusiness).not.toHaveBeenCalled();
    assertFollowupUnconfirmed();
  });

  it("journals and confirms the exact transfer request after receiving its receipt", async () => {
    acceptedApproval();
    await openDraft();
    await click("Approuver");
    expect(api.readBusiness.mock.invocationCallOrder[0]).toBeLessThan(api.write.mock.invocationCallOrder[0]);
    expect(api.transferReceipt.mock.invocationCallOrder[0]).toBeLessThan(api.audit.mock.invocationCallOrder[0]);
    expect(api.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "owner_transfer_requested", target_id: transferReceipt.id }));
    expect(api.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "claim_approved" }));
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Demande approuvée, transfert propriétaire créé pour révision." }));
    expect(api.changeBusiness).not.toHaveBeenCalled();
  });
});
