import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminSponsored from "@/pages/admin/AdminSponsored";

const fixture = vi.hoisted(() => ({ from: vi.fn(), update: vi.fn(), toast: vi.fn(), placement: "all" }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: fixture.from } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "qa-admin" } }) }));
vi.mock("@/hooks/use-toast", () => ({ toast: fixture.toast }));
vi.mock("@/hooks/useSponsoredCampaigns", () => ({ useSponsoredCampaignMetrics: () => ({ loading: true }) }));
vi.mock("@/components/admin/AdminLayout", () => ({ default: ({ children }: { children: ReactNode }) => <main>{children}</main> }));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.placement = "all";
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fixture.from.mockImplementation((table: string) => {
    expect(table).toBe("sponsored_campaigns");
    return {
      select: () => ({ order: () => ({ limit: () => ({ eq: async () => ({
        data: [{ id: "qa-campaign", business_id: "qa-business", user_id: "qa-merchant", status: "pending_review",
          placement: fixture.placement, headline: "Campagne de recette", created_at: "2026-11-28T12:00:00Z",
          business: { id: "qa-business", name: "Commerce de recette", city: "Laval" } }], error: null,
      }) }) }) }),
      update: fixture.update,
    };
  });
  fixture.update.mockReturnValue({ eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: { id: "qa-campaign" }, error: null }) }) }) });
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
});
