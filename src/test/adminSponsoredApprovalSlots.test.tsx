import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminSponsored from "@/pages/admin/AdminSponsored";

const fixture = vi.hoisted(() => ({
  from: vi.fn(), catalogueSelect: vi.fn(), update: vi.fn(), match: vi.fn(),
  receiptFields: vi.fn(), receive: vi.fn(), toast: vi.fn(), placement: "all",
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: fixture.from } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));
vi.mock("@/hooks/use-toast", () => ({ toast: fixture.toast }));
vi.mock("@/hooks/useSponsoredCampaigns", () => ({ useSponsoredCampaignMetrics: () => ({ loading: true }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: ReactNode }) => <main>{children}</main> }));

let host: HTMLDivElement;
let root: Root;
const currentListing = { id: "qa-business", name: "Commerce de recette", city: "Laval", is_active: true, is_claimed: true };
const revision = "2026-11-29T12:00:00.123456+00:00";
const exactApproval = { id: "qa-campaign", status: "approved", reviewed_by: "qa-admin", admin_note: "Note en attente" };
let business: Partial<typeof currentListing> | null;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.placement = "all";
  business = currentListing;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fixture.catalogueSelect.mockReturnValue({ order: () => ({ order: () => ({ limit: () => ({ eq: async () => ({
    data: [{ id: "qa-campaign", business_id: "qa-business", user_id: "qa-merchant", status: "pending_review",
      placement: fixture.placement, headline: "Campagne de recette", created_at: "2026-11-28T12:00:00Z",
      updated_at: revision, admin_note: "Note en attente", business }], error: null,
  }) }) }) }) });
  fixture.from.mockImplementation((table: string) => {
    expect(table).toBe("sponsored_campaigns");
    return { select: fixture.catalogueSelect, update: fixture.update };
  });
  const mutation = { eq: fixture.match, select: fixture.receiptFields };
  fixture.match.mockReturnValue(mutation);
  fixture.receiptFields.mockReturnValue({ maybeSingle: fixture.receive });
  fixture.update.mockImplementation((patch: { status: string; reviewed_by: string; admin_note?: string }) => {
    fixture.receive.mockResolvedValue({
      data: { ...exactApproval, status: patch.status, reviewed_by: patch.reviewed_by, admin_note: patch.admin_note ?? exactApproval.admin_note },
      error: null,
    });
    return mutation;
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
async function open() { await act(async () => root.render(<AdminSponsored />)); }

describe("Classic sponsored approval by public slot", () => {
  it.each(["search", "business_detail"])("keeps legacy %s readable and stoppable without accepting approval", async placement => {
    fixture.placement = placement;
    await open();
    expect(host).toHaveTextContent("Campagne de recette");
    await click("Approuver");
    expect(fixture.update).not.toHaveBeenCalled();
    expect(button("Approuver")).toBeDisabled();
    expect(host).toHaveTextContent("Cet emplacement historique n’est pas diffusé");
    expect(button("Rejeter")).toBeEnabled();
    expect(button("Terminer")).toBeEnabled();
    await click("Mettre en pause");
    expect(fixture.update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "paused" }));
  });

  it.each(["all", "home", "city", "category"])("preserves the existing approval for the supported %s slot", async placement => {
    fixture.placement = placement;
    await open();
    expect(button("Approuver")).toBeEnabled();
    await click("Approuver");
    expect(fixture.update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "approved" }));
    expect(fixture.toast).toHaveBeenCalledWith({ title: "Campagne approuvée" });
  });

  it.each([
    [{ ...currentListing, is_active: false }, "Ce commerce est masqué. L’approbation est indisponible."],
    [{ ...currentListing, is_claimed: false }, "Ce commerce n’est pas revendiqué. L’approbation est indisponible."],
    [{ ...currentListing, is_active: undefined }, /indisponible/i],
    [{ ...currentListing, is_claimed: undefined }, /indisponible/i],
    [{ ...currentListing, id: "another-business" }, /indisponible/i],
    [null, /indisponible/i],
  ] as const)("ne permet pas l’approbation d’une fiche inéligible (%j)", async (listing, message) => {
    business = listing;
    await open();
    expect(fixture.catalogueSelect).toHaveBeenCalledWith(expect.stringMatching(/is_active.*is_claimed|is_claimed.*is_active/));
    expect(button("Approuver")).toBeDisabled();
    expect(host).toHaveTextContent(message);
    await click("Approuver");
    expect(fixture.update).not.toHaveBeenCalled();
    expect(button("Rejeter")).toBeEnabled();
    expect(button("Mettre en pause")).toBeEnabled();
    expect(button("Terminer")).toBeEnabled();
  });

  it.each([["Rejeter", "rejected"], ["Mettre en pause", "paused"], ["Terminer", "ended"]] as const)(
    "permet encore de modérer sans diffusion avec « %s »", async (label, status) => {
      business = { ...currentListing, is_active: false };
      await open();
      await click(label);
      expect(fixture.update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status }));
    },
  );

  it("confirme la révision, le statut, le réviseur et la note de la même campagne", async () => {
    await open();
    await click("Approuver");
    expect(fixture.match.mock.calls).toEqual([
      ["id", exactApproval.id], ["status", "pending_review"], ["updated_at", revision],
    ]);
    expect(fixture.receiptFields).toHaveBeenCalledExactlyOnceWith("id,status,reviewed_by,admin_note");
    expect(fixture.toast).toHaveBeenCalledWith({ title: "Campagne approuvée" });
  });

  it.each([
    null,
    { ...exactApproval, id: "another-campaign" },
    { ...exactApproval, status: "paused" },
    { ...exactApproval, reviewed_by: "another-reviewer" },
    { ...exactApproval, admin_note: "Une autre note" },
  ])("n’annonce pas de succès si le reçu de modération est absent ou différent (%j)", async data => {
    fixture.receive.mockResolvedValueOnce({ data, error: null });
    await open();
    await click("Approuver");
    expect(fixture.update).toHaveBeenCalledTimes(1);
    expect(fixture.toast).not.toHaveBeenCalledWith({ title: "Campagne approuvée" });
    expect(fixture.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));
  });
});
