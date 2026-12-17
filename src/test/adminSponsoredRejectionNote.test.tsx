import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminSponsored from "@/pages/admin/AdminSponsored";

const fixture = vi.hoisted(() => ({ from: vi.fn(), update: vi.fn(), toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: fixture.from } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));
vi.mock("@/hooks/use-toast", () => ({ toast: fixture.toast }));
vi.mock("@/hooks/useSponsoredCampaigns", () => ({ useSponsoredCampaignMetrics: () => ({ loading: true }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: ReactNode }) => <main>{children}</main> }));

const savedNote = "Lien de destination à corriger.";
let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fixture.from.mockImplementation((table: string) => {
    expect(table).toBe("sponsored_campaigns");
    return {
      select: () => ({ order: () => ({ order: () => ({ limit: () => ({ eq: async () => ({
        data: [{
          id: "qa-campaign", business_id: "qa-business", user_id: "qa-merchant",
          status: "pending_review", placement: "all", headline: "Campagne de recette",
          admin_note: savedNote, created_at: "2026-11-28T12:00:00Z", updated_at: "2026-11-28T12:00:00.654321+00:00",
          business: { id: "qa-business", name: "Commerce de recette", city: "Laval", is_active: true, is_claimed: true },
        }],
        error: null,
      }) }) }) }) }),
      update: fixture.update,
    };
  });
  fixture.update.mockImplementation((patch: { status: string; admin_note?: string }) => {
    const mutation = { eq: () => mutation, select: () => ({ maybeSingle: async () => ({
      data: { id: "qa-campaign", reviewed_by: "qa-admin", status: patch.status, admin_note: patch.admin_note ?? savedNote },
      error: null,
    }) }) };
    return mutation;
  });
  await act(async () => root.render(<AdminSponsored />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const noteField = () => host.querySelector<HTMLTextAreaElement>("textarea")!;
async function editNote(note: string) {
  await act(async () => {
    const field = noteField();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, note);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function choose(label: string) {
  const button = [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
  expect(button).toBeEnabled();
  await act(async () => button!.click());
}

describe("Classic sponsored rejection uses the visible moderation note", () => {
  it("accepts the stored note displayed on a campaign pending review without making the admin retype it", async () => {
    expect(noteField()).toHaveValue(savedNote);
    await choose("Rejeter");
    expect(fixture.update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      status: "rejected", reviewed_by: "qa-admin", admin_note: savedNote,
    }));
    expect(fixture.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Note requise" }));
  });

  it("uses the edited note instead of the stored note", async () => {
    await editNote("  Nouveau motif de refus.  ");
    await choose("Rejeter");
    expect(fixture.update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      status: "rejected", admin_note: "Nouveau motif de refus.",
    }));
  });

  it.each(["", "   "])("does not fall back to a stored note that the admin erased (%j)", async note => {
    await editNote(note);
    await choose("Rejeter");
    expect(fixture.update).not.toHaveBeenCalled();
    expect(fixture.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Note requise" }));
  });

  it("does not unnecessarily rewrite the stored note on a different moderation action", async () => {
    await choose("Mettre en pause");
    expect(fixture.update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "paused" }));
    expect(fixture.update.mock.calls[0][0]).not.toHaveProperty("admin_note");
  });
});
