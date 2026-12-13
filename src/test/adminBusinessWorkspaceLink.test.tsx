import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminBusinesses from "@/pages/admin/AdminBusinesses";

const api = vi.hoisted(() => ({ from: vi.fn(), update: vi.fn(), eq: vi.fn(), is: vi.fn(), receipt: vi.fn(), readBack: vi.fn(), toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from } }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: api.toast }) }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));

const linked = "10000000-0000-4000-8000-000000000001";
const edited = "1b300000-0000-4000-8000-000000000002";
const other = "1b300000-0000-4000-8000-000000000003";
const listing = { id: "qa-listing", name: "Café de recette", city: "Laval", is_active: true, is_claimed: true, owner_user_id: "qa-owner", created_at: "2026-11-28", takatak_client_id: linked };
let host: HTMLDivElement;
let root: Root;
let initialLink: string | null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  initialLink = linked;
  const builder = { eq: api.eq, is: api.is, select: () => ({ maybeSingle: api.receipt }), then: (fn: (value: { error: null }) => unknown) => Promise.resolve({ error: null }).then(fn) };
  api.eq.mockReturnValue(builder);
  api.is.mockReturnValue(builder);
  api.update.mockReturnValue(builder);
  api.readBack.mockResolvedValue({ data: { id: listing.id, takatak_client_id: linked }, error: null });
  api.from.mockImplementation((table: string) => {
    if (table === "business_claims") return { select: () => ({ eq: () => ({ order: async () => ({ data: [] }) }) }) };
    if (table !== "businesses") throw new Error("Unexpected table " + table);
    return { update: api.update, select: (columns: string) => columns === "id,takatak_client_id"
      ? { eq: () => ({ maybeSingle: api.readBack }) }
      : { order: () => ({ order: () => ({ limit: async () => ({ data: [{ ...listing, takatak_client_id: initialLink }] }) }) }) } };
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const input = () => host.querySelector<HTMLInputElement>('input[aria-label="Espace TAKATAK pour Café de recette"]');
const button = () => [...host.querySelectorAll("button")].find(el => /^(Lier|Enregistrement…)$/.test(el.textContent ?? ""));
async function writeDraft(value: string) {
  await act(async () => root.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <AdminBusinesses />
  </MemoryRouter>));
  const field = input();
  expect(field).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(field).toHaveValue(value);
  await act(async () => button()!.click());
}

describe("Classic admin workspace link", () => {
  it.each([null, { id: "other-listing", takatak_client_id: edited }, { id: listing.id, takatak_client_id: other }])(
    "keeps the draft and re-reads without pretending %j confirms the association",
    async (data) => {
      api.receipt.mockResolvedValueOnce({ data, error: null });
      api.readBack.mockResolvedValueOnce({ data: { id: listing.id, takatak_client_id: other }, error: null });
      await writeDraft(edited);
      expect(api.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Espace TAKATAK enregistré" }));
      expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Association non confirmée", variant: "destructive" }));
      expect(input()).toHaveValue(edited);
      expect(host).toHaveTextContent(other);
      expect(api.readBack).toHaveBeenCalledTimes(1);
      expect(api.update).toHaveBeenCalledTimes(1);
    },
  );

  it("checks the original value and confirms only the exact canonical workspace", async () => {
    initialLink = null;
    api.receipt.mockResolvedValueOnce({ data: { id: listing.id, takatak_client_id: edited }, error: null });
    await writeDraft(edited.toUpperCase());
    expect(api.update).toHaveBeenCalledExactlyOnceWith({ takatak_client_id: edited });
    expect(api.eq).toHaveBeenCalledWith("id", listing.id);
    expect(api.is).toHaveBeenCalledWith("takatak_client_id", null);
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Espace TAKATAK enregistré" }));
    expect(input()).toHaveValue(edited);
    expect(api.readBack).not.toHaveBeenCalled();
  });

  it("only removes the original association once and waits for an exact null receipt", async () => {
    let finish!: (result: { data: { id: string; takatak_client_id: null }; error: null }) => void;
    api.receipt.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await writeDraft("");
    expect(button()).toBeDisabled();
    await act(async () => button()!.click());
    expect(api.update).toHaveBeenCalledExactlyOnceWith({ takatak_client_id: null });
    expect(api.eq).toHaveBeenCalledWith("takatak_client_id", linked);
    expect(api.toast).not.toHaveBeenCalled();
    await act(async () => finish({ data: { id: listing.id, takatak_client_id: null }, error: null }));
    expect(api.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Lien TAKATAK retiré" }));
    expect(input()).toHaveValue("");
  });
});
