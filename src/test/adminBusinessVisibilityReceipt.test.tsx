import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminBusinesses from "@/pages/admin/AdminBusinesses";

const api = vi.hoisted(() => ({ from: vi.fn(), update: vi.fn(), filter: vi.fn(), returning: vi.fn(), receive: vi.fn(), read: vi.fn(), readFilter: vi.fn(), toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from } }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));

const business = { id: "qa-listing", name: "Commerce de recette", city: "Laval", is_active: true, is_claimed: true, owner_user_id: "qa-owner", takatak_client_id: null, created_at: "2026-11-28" };
type Reply = { data: { id: string; is_active: boolean } | null; error: { code: string } | null };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const builder = {
    eq: api.filter, select: api.returning,
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve),
  };
  api.filter.mockReturnValue(builder);
  api.returning.mockReturnValue({ maybeSingle: api.receive });
  api.update.mockReturnValue(builder);
  api.readFilter.mockReturnValue({ maybeSingle: api.read });
  api.read.mockResolvedValue({ data: { id: business.id, is_active: true }, error: null });
  api.from.mockImplementation((table: string) => {
    if (table === "business_claims") return { select: () => ({ eq: () => ({ order: async () => ({ data: [] }) }) }) };
    if (table !== "businesses") throw new Error("Unexpected table " + table);
    return { update: api.update, select: (columns: string) => columns === "id,is_active"
      ? { eq: api.readFilter }
      : { order: () => ({ order: () => ({ limit: async () => ({ data: [business] }) }) }) } };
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
async function open() {
  await act(async () => root.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <AdminBusinesses />
  </MemoryRouter>));
}

describe("Classic admin listing visibility receipts", () => {
  it.each<Reply>([
    { data: null, error: null },
    { data: { id: "another-listing", is_active: false }, error: null },
    { data: { id: business.id, is_active: true }, error: null },
    { data: null, error: { code: "42501" } },
  ])("does not announce or audit an unconfirmed change (%j)", async reply => {
    api.receive.mockResolvedValueOnce(reply);
    await open();
    await click("Désactiver");
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Désactivée" }));
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Visibilité non confirmée", variant: "destructive" }));
    expect(button("Désactiver")).toBeEnabled();
    expect(api.readFilter).toHaveBeenCalledExactlyOnceWith("id", business.id);
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(api.from.mock.calls.some(([table]) => table === "admin_audit_logs")).toBe(false);
  });

  it("waits for the exact ID and state, locks duplicates, and can confirm a later explicit reactivation", async () => {
    let finish!: (reply: Reply) => void;
    api.receive.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await open();
    await click("Désactiver");
    expect(button("Vérification…")).toBeDisabled();
    await click("Vérification…");
    expect(api.update).toHaveBeenCalledExactlyOnceWith({ is_active: false });
    expect(api.filter.mock.calls).toEqual([["id", business.id], ["is_active", true]]);
    expect(api.returning).toHaveBeenCalledExactlyOnceWith("id,is_active");
    expect(api.toast).not.toHaveBeenCalled();
    await act(async () => finish({ data: { id: business.id, is_active: false }, error: null }));
    expect(api.toast).toHaveBeenCalledWith({ title: "Désactivée" });
    expect(button("Réactiver")).toBeEnabled();
    expect(api.read).not.toHaveBeenCalled();
    api.receive.mockResolvedValueOnce({ data: { id: business.id, is_active: true }, error: null });
    await click("Réactiver");
    expect(api.filter.mock.calls.slice(2)).toEqual([["id", business.id], ["is_active", false]]);
    expect(api.toast).toHaveBeenCalledWith({ title: "Réactivée" });
    expect(button("Désactiver")).toBeEnabled();
  });

  it("locks a stale action if the re-read is unconfirmed and can re-read without replaying it", async () => {
    api.receive.mockResolvedValueOnce({ data: null, error: null });
    api.read.mockResolvedValueOnce({ data: { id: "unrelated-listing", is_active: false }, error: null });
    await open();
    await click("Désactiver");
    expect(host).toHaveTextContent("Visibilité à vérifier");
    expect(button("Désactiver")).toBeDisabled();
    api.read.mockResolvedValueOnce({ data: { id: business.id, is_active: false }, error: null });
    await click("Relire la visibilité");
    expect(api.read).toHaveBeenCalledTimes(2);
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(button("Réactiver")).toBeEnabled();
    expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Désactivée" }));
  });
});
