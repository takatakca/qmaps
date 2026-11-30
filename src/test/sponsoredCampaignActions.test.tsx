import { act, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MerchantSponsored from "@/pages/MerchantSponsored";
import AdminSponsored from "@/pages/admin/AdminSponsored";

const fixture = vi.hoisted(() => ({
  user: { id: "merchant-test" },
  business: { id: "business-test", name: "Commerce de recette", city: "Montréal" },
  status: "approved",
  mutation: { data: null, error: null } as {
    data: { id: string } | null;
    error: { message: string } | null;
  },
  update: vi.fn(),
  returning: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fixture.user }) }));
vi.mock("@/hooks/use-toast", () => ({ toast: fixture.toast }));
vi.mock("@/components/MerchantBottomNav", () => ({ default: () => null }));
vi.mock("@/components/admin/AdminLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("@/integrations/supabase/client", () => {
  const campaign = () => ({
    id: "campaign-test",
    business_id: fixture.business.id,
    user_id: fixture.user.id,
    business: fixture.business,
    placement: "all",
    status: fixture.status,
    headline: "Campagne de recette",
    created_at: "2026-11-30T12:00:00Z",
  });
  const campaigns = () => ({ data: [campaign()], error: null });

  return {
    supabase: {
      from(table: string) {
        switch (table) {
          case "businesses":
            return { select: () => ({ eq: async () => ({ data: [fixture.business], error: null }) }) };
          case "sponsored_campaign_events": {
            const empty = () => Promise.resolve({ data: [], error: null });
            return { select: () => ({ eq: () => Object.assign(empty(), {
              gte: () => Object.assign(empty(), { lt: empty }),
            }) }) };
          }
          case "sponsored_campaigns":
            return {
              select: (columns: string) => columns === "*"
                ? { eq: () => ({ order: async () => campaigns() }) }
                : { order: () => ({ limit: () => ({ eq: async () => campaigns() }) }) },
              update: fixture.update,
            };
          default:
            throw new Error("Table de recette inattendue");
        }
      },
    },
  };
});

let host: HTMLDivElement;
let root: Root;

async function open(page: ReactElement) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<MemoryRouter>{page}</MemoryRouter>);
  });
}

function button(label: string) {
  return Array.from(host.querySelectorAll("button"))
    .find(item => item.textContent?.trim() === label);
}

async function click(label: string) {
  const action = button(label);
  expect(action).toBeDefined();
  await act(async () => { action?.click(); });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.status = "approved";
  fixture.mutation = { data: null, error: null };
  fixture.returning.mockImplementation(() => ({ maybeSingle: async () => fixture.mutation }));
  fixture.update.mockImplementation(() => ({ eq: () => ({ select: fixture.returning }) }));
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("Actions de campagne sponsorisée", () => {
  it("signale la pause administrateur sans proposer de bouton de pause au commerçant", async () => {
    await open(<MerchantSponsored />);

    expect(host.textContent).toContain("L’équipe QMAPS peut mettre cette campagne en pause.");
    expect(button("Mettre en pause")).toBeUndefined();
    expect(fixture.update).not.toHaveBeenCalled();
  });

  it.each([
    [null, "La campagne n’a pas été modifiée."],
    [{ message: "Écriture refusée." }, "Écriture refusée."],
  ] as const)("signale une soumission sans écriture confirmée (%s)", async (error, description) => {
    fixture.status = "draft";
    fixture.mutation = { data: null, error };
    await open(<MerchantSponsored />);

    await click("Soumettre");

    expect(fixture.toast).toHaveBeenCalledWith({
      title: "Impossible de soumettre la campagne", description, variant: "destructive",
    });
    expect(fixture.update).toHaveBeenCalledWith({ status: "pending_review" });
    expect(fixture.returning).toHaveBeenCalledWith("id");
    expect(button("Soumettre")).toBeEnabled();
  });

  it("ne confirme pas une décision administrative lorsque la mutation ne retourne aucune campagne", async () => {
    fixture.status = "pending_review";
    await open(<AdminSponsored />);

    await click("Mettre en pause");

    expect(fixture.toast).toHaveBeenCalledWith({
      title: "Impossible de modifier la campagne",
      description: "La campagne n’a pas été modifiée.",
      variant: "destructive",
    });
    expect(fixture.toast).toHaveBeenCalledTimes(1);
    expect(fixture.update).toHaveBeenCalledWith(expect.objectContaining({ status: "paused" }));
    expect(fixture.returning).toHaveBeenCalledWith("id");
  });

  it("confirme une pause administrateur qui retourne bien sa campagne", async () => {
    fixture.status = "pending_review";
    fixture.mutation = { data: { id: "campaign-test" }, error: null };
    await open(<AdminSponsored />);

    await click("Mettre en pause");

    expect(fixture.toast).toHaveBeenCalledWith({ title: "Campagne en pause" });
  });
});
