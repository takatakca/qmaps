import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminClaims from "@/pages/admin/AdminClaims";

const api = vi.hoisted(() => ({ from: vi.fn(), select: vi.fn(), ownerEq: vi.fn(), readBusiness: vi.fn(), claimWrite: vi.fn(), businessWrite: vi.fn(), audit: vi.fn(), toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const claim = { id: "qa-claim", business_id: "qa-business", user_id: "qa-claimant", status: "pending", contact_name: "Demandeur de recette", business_email: "test@example.test", created_at: "2026-11-28", updated_at: "2026-11-29T10:10:10.123456+00:00" };
const business = { id: claim.business_id, name: "Commerce de recette", city: "Laval", is_active: true, is_claimed: false, owner_user_id: claim.user_id };
let joinedBusiness: typeof business | null;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("confirm", () => true);
  vi.resetAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  joinedBusiness = null;
  api.audit.mockResolvedValue({ error: null });
  api.claimWrite.mockImplementation((patch: { status: string; reviewed_by: string; admin_note: string | null }) => {
    const mutation = { eq: () => mutation, select: () => ({ maybeSingle: async () => ({
      data: { id: claim.id, status: patch.status, reviewed_by: patch.reviewed_by, admin_note: patch.admin_note }, error: null,
    }) }) };
    return mutation;
  });
  const businessMutation = { eq: () => businessMutation, select: () => ({ maybeSingle: async () => ({
    data: { id: business.id, is_active: true, is_claimed: true, owner_user_id: claim.user_id }, error: null,
  }) }) };
  api.businessWrite.mockReturnValue(businessMutation);
  api.readBusiness.mockResolvedValue({ data: null, error: null });
  api.ownerEq.mockReturnValue({ maybeSingle: api.readBusiness });
  api.select.mockReturnValue({ eq: api.ownerEq });
  api.from.mockImplementation((table: string) => {
    if (table === "business_claim_requests") {
      const query = { order: () => query, limit: () => query, eq: async () => ({ data: [{ ...claim, business: joinedBusiness }], error: null }) };
      return { select: () => query, update: api.claimWrite };
    }
    if (table === "businesses") return { select: api.select, update: api.businessWrite };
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
async function open() { await act(async () => root.render(<AdminClaims />)); }

describe("classic claim verification context", () => {
  it.each([null, { ...business, id: "another-business" }, { ...business, owner_user_id: undefined }])("cannot approve or audit a claim with unconfirmed business context (%j)", async context => {
    joinedBusiness = context;
    await open();
    await click("Approuver");
    expect(api.claimWrite).not.toHaveBeenCalled();
    expect(api.businessWrite).not.toHaveBeenCalled();
    expect(api.audit).not.toHaveBeenCalled();
    expect(button("Approuver")).toBeDisabled();
    expect(host).toHaveTextContent("Fiche non vérifiée");
    expect(host).not.toHaveTextContent(business.name);
  });

  it("checks only the matching business when re-reading and still permits a separate rejection", async () => {
    api.readBusiness.mockResolvedValueOnce({ data: { ...business, id: "another-business" }, error: null });
    await open();
    await click("Relire la fiche");
    expect(api.select).toHaveBeenCalledExactlyOnceWith("id,name,city,is_active,is_claimed,owner_user_id");
    expect(api.ownerEq).toHaveBeenCalledExactlyOnceWith("id", claim.business_id);
    expect(button("Approuver")).toBeDisabled();
    expect(api.claimWrite).not.toHaveBeenCalled();
    expect(api.audit).not.toHaveBeenCalled();
    await click("Rejeter");
    expect(api.claimWrite).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "rejected" }));
    expect(api.businessWrite).not.toHaveBeenCalled();
    expect(api.audit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: "claim_rejected" }));
  });

  it("allows the existing workflow only after an exact separate business read, without auto-approval", async () => {
    api.readBusiness.mockResolvedValue({ data: business, error: null });
    await open();
    await click("Relire la fiche");
    expect(host).toHaveTextContent(business.name);
    expect(button("Approuver")).toBeEnabled();
    expect(api.claimWrite).not.toHaveBeenCalled();
    await click("Approuver");
    expect(api.claimWrite).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "approved" }));
    expect(api.businessWrite).toHaveBeenCalledExactlyOnceWith({ is_claimed: true });
  });
});
