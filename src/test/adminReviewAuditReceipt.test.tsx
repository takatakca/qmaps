import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminReviews from "@/pages/admin/AdminReviews";

const api = vi.hoisted(() => ({ from: vi.fn(), insert: vi.fn(), written: vi.fn(), read: vi.fn(), select: vi.fn(), eq: vi.fn(), toast: vi.fn(), uuid: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const review = { id: "qa-review", moderation_status: "visible", rating: 3, body: "Avis de recette", created_at: "2026-11-28", updated_at: "2026-11-29T02:07:33+00:00", business_id: "qa-business", user_id: "qa-reviewer", hidden_reason: null };
const auditId = "a8250000-0000-4000-8000-000000000001";
const receipt = { id: auditId, action: "review_reviewed", target_type: "review", target_id: review.id, admin_user_id: "qa-admin" };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("crypto", { randomUUID: api.uuid });
  api.uuid.mockReturnValue(auditId);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  api.read.mockResolvedValue({ data: null, error: null });
  api.written.mockResolvedValue({ data: null, error: null });
  api.insert.mockImplementation(() => ({
    select: () => ({ maybeSingle: api.written }),
    then: (fn: (value: { error: { message: string } }) => unknown) => Promise.resolve({ error: { message: "Audit indisponible" } }).then(fn),
  }));
  api.eq.mockReturnValue({ maybeSingle: api.read });
  api.select.mockReturnValue({ eq: api.eq });
  api.from.mockImplementation((table: string) => {
    if (table === "reviews") return { select: () => ({ order: () => ({ order: () => ({ limit: async () => ({ data: [review], error: null }) }) }) }) };
    if (table === "admin_audit_logs") return { insert: api.insert, select: api.select };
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
async function open() { await act(async () => root.render(<AdminReviews />)); }
function record() { return click(button("Consigner l’examen") ? "Consigner l’examen" : "Marquer vérifié"); }

describe("Classic admin recording of a review examination", () => {
  it.each([null, { ...receipt, admin_user_id: "other-admin" }, { ...receipt, target_id: "other-review" }])(
    "does not announce an unconfirmed or mismatched audit receipt (%j)", async data => {
      api.written.mockResolvedValueOnce({ data, error: null });
      await open();
      await record();
      expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Avis marqué comme vérifié" }));
      expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Examen consigné" }));
      expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Examen non confirmé", variant: "destructive" }));
      expect(api.eq).toHaveBeenCalledExactlyOnceWith("id", auditId);
      expect(api.insert).toHaveBeenCalledTimes(1);
    },
  );

  it("reads the same receipt after a failed reply without repeating the write", async () => {
    api.written.mockRejectedValueOnce(new Error("Réponse perdue"));
    await open();
    await record();
    expect(button("Relire l’examen")).toBeEnabled();
    api.read.mockResolvedValueOnce({ data: receipt, error: null });
    await click("Relire l’examen");
    expect(api.insert).toHaveBeenCalledExactlyOnceWith({ ...receipt, metadata: {} });
    expect(api.eq.mock.calls).toEqual([["id", auditId], ["id", auditId]]);
    expect(api.toast).toHaveBeenCalledWith({ title: "Examen consigné" });
  });

  it("reuses the same identifier for a deliberate retry and reconciles an existing receipt", async () => {
    await open();
    await record();
    api.written.mockResolvedValueOnce({ data: null, error: { code: "23505" } });
    api.read.mockResolvedValueOnce({ data: receipt, error: null });
    await click("Réessayer l’enregistrement");
    expect(api.uuid).toHaveBeenCalledTimes(1);
    expect(api.insert.mock.calls.map(([record]) => record.id)).toEqual([auditId, auditId]);
    expect(api.toast).toHaveBeenCalledWith({ title: "Examen consigné" });
  });

  it("locks repeated actions until the exact audit has been acknowledged", async () => {
    let finish!: (reply: { data: typeof receipt; error: null }) => void;
    api.written.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await open();
    await record();
    expect(button("Vérification…")).toBeDisabled();
    expect(api.toast).not.toHaveBeenCalled();
    await click("Vérification…");
    await act(async () => finish({ data: receipt, error: null }));
    expect(api.insert).toHaveBeenCalledTimes(1);
    expect(api.read).not.toHaveBeenCalled();
    expect(button("Examen consigné")).toBeDisabled();
    expect(api.toast).toHaveBeenCalledWith({ title: "Examen consigné" });
  });
});
