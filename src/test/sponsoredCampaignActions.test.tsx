import { act, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MerchantSponsored from "@/pages/MerchantSponsored";
import AdminSponsored from "@/pages/admin/AdminSponsored";
import { createSponsoredCampaignDraft, useApprovedSponsoredListings } from "@/hooks/useSponsoredCampaigns";
import { cityLabelFromSlug } from "@/lib/localSearch";
import { saveMerchantBusinessId } from "@/lib/merchantSelection";

const fixture = vi.hoisted(() => ({
  user: { id: "merchant-test" },
  business: { id: "business-test", name: "Commerce de recette", city: "Montréal", is_active: true, is_claimed: true },
  status: "approved",
  adminBusinessVisible: true,
  campaignPlacement: "all",
  campaignReadError: null as { message: string } | null,
  emptyCampaigns: false,
  readBusinesses: vi.fn(),
  readCampaigns: vi.fn(),
  readMetrics: vi.fn(),
  simulateApproval: false,
  hiddenBeforeEligible: false,
  publicDelay: undefined as Promise<void> | undefined,
  mutation: { data: null, error: null } as {
    data: { id: string; status?: string; reviewed_by?: string; admin_note?: string | null } | null;
    error: { message: string } | null;
  },
  update: vi.fn(),
  updateFilter: vi.fn(),
  insert: vi.fn(),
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
    business: fixture.adminBusinessVisible ? fixture.business : null,
    placement: fixture.campaignPlacement,
    status: fixture.status,
    headline: "Campagne de recette",
    created_at: "2026-11-30T12:00:00Z",
    updated_at: "2026-11-30T12:00:00.654321+00:00",
    admin_note: null,
  });
  const campaigns = () => ({
    data: fixture.campaignReadError ? null : fixture.emptyCampaigns ? [] : [campaign()],
    error: fixture.campaignReadError,
  });

  return {
    supabase: {
      auth: { getUser: async () => ({ data: { user: fixture.user }, error: null }) },
      from(table: string) {
        switch (table) {
          case "businesses":
            return { select: () => ({ eq: fixture.readBusinesses }) };
          case "sponsored_campaign_events": {
            return { select: () => ({ eq: (_column: string, id: string) => {
              const query = (since?: string, until?: string, after?: string) => ({
                then: (fulfilled: (value: unknown) => unknown, rejected: (error: unknown) => unknown) => {
                  const period = !since ? "all" : until && Date.now() - Date.parse(until) > 86400000 ? "previous" : "current";
                  const result = after ? { data: [], error: null } : fixture.readMetrics(id, period);
                  return Promise.resolve(result).then(fulfilled, rejected);
                },
                gte: (_field: string, value: string) => query(value, until, after),
                lt: (_field: string, value: string) => query(since, value, after),
                gt: (_field: string, value: string) => query(since, until, value),
                order: () => query(since, until, after),
                limit: () => query(since, until, after),
              });
              return query();
            } }) };
          }
          case "sponsored_campaigns":
            return {
              select: (columns: string) => columns.includes("avg_rating") ? {
                eq: (field: string, status: string) => ({
                  in: (_field: string, placements: string[]) => {
                    const query = (targets: Record<string, string | null> = {}, max = Infinity, activeOnly = false) => ({
                      limit: (count: number) => query(targets, count, activeOnly),
                      eq: (column: string, value: boolean) => query(targets, max, column === "business.is_active" && value),
                      is: (column: string, value: null) => query({ ...targets, [column]: value }, max, activeOnly),
                      or: (filter: string) => {
                        const rule = filter.split(",")[1].split(".eq.");
                        return query({ ...targets, [rule[0]]: rule[1] }, max, activeOnly);
                      },
                      then: async (resolve: (result: unknown) => unknown) => {
                        if (fixture.hiddenBeforeEligible) {
                          const rows = [
                            ...["a", "b", "c"].map(id => ({ ...campaign(), id, headline: "Annonce sans fiche", business: null })),
                            { ...campaign(), id: "inactive", headline: "Annonce de fiche inactive", business: { ...fixture.business, is_active: false } },
                            { ...campaign(), id: "eligible", headline: "Annonce visible après trois fiches masquées", business: { ...fixture.business, is_active: true } },
                          ];
                          return resolve({ data: rows.filter(row =>
                            (!columns.includes("businesses!inner") || row.business !== null)
                            && (!activeOnly || row.business?.is_active === true)).slice(0, max), error: null });
                        }
                        const draft = fixture.insert.mock.calls[0]?.[0];
                        const eligible = (key: string) =>
                          !(key in targets) || draft?.[key] == null || draft[key] === targets[key];
                        const visible = field === "status" && status === "approved" && fixture.simulateApproval
                          && draft && eligible("target_city") && eligible("target_category_id") && placements.includes(draft.placement);
                        await fixture.publicDelay;
                        return resolve({ data: visible ? [{ ...campaign(), ...draft, status, business: fixture.business }] : [], error: null });
                      },
                    });
                    return query();
                  },
                }),
              } : columns === "*"
                ? { eq: (column: string, businessId: string) => ({ order: async () => {
                  fixture.readCampaigns(column, businessId);
                  return campaigns();
                } }) }
                : { order: () => ({ order: () => ({ limit: () => ({ eq: async () => campaigns() }) }) }) },
              update: fixture.update,
              insert: fixture.insert,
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
    root.render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>{page}</MemoryRouter>);
  });
}

function button(label: string) {
  return Array.from(document.querySelectorAll("button"))
    .find(item => item.textContent?.trim() === label);
}

async function click(label: string) {
  const action = button(label);
  expect(action).toBeDefined();
  await act(async () => { action?.click(); });
}

async function enterField(selector: string, value: string) {
  const field = document.querySelector<HTMLInputElement>(selector);
  expect(field).not.toBeNull();
  if (!field) throw new Error("Champ introuvable");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const enterBudget = (value: string) => enterField("#budget", value);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.status = "approved";
  fixture.adminBusinessVisible = true;
  fixture.campaignPlacement = "all";
  fixture.campaignReadError = null;
  fixture.emptyCampaigns = false;
  fixture.simulateApproval = false;
  fixture.hiddenBeforeEligible = false;
  fixture.publicDelay = undefined;
  fixture.readBusinesses.mockReset();
  fixture.readBusinesses.mockResolvedValue({ data: [fixture.business], error: null });
  fixture.readMetrics.mockReset();
  fixture.readMetrics.mockResolvedValue({ data: [], error: null });
  fixture.mutation = { data: null, error: null };
  fixture.returning.mockImplementation(() => ({ maybeSingle: async () => fixture.mutation }));
  const updateRequest = { select: fixture.returning, eq: fixture.updateFilter };
  fixture.updateFilter.mockReturnValue(updateRequest);
  fixture.update.mockReturnValue(updateRequest);
  fixture.insert.mockImplementation(() => ({ select: () => ({ single: async () => ({
    data: { id: "draft-test", business_id: fixture.business.id, user_id: fixture.user.id, status: "draft" },
    error: null,
  }) }) }));
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

const impression = { id: "event-1", event_type: "impression", placement: "home", created_at: "2026-11-30T12:00:00Z" };
const clickEvent = { ...impression, id: "event-2", event_type: "click" };
const deniedMetrics = { data: null, error: { message: "Lecture statistique refusée" } };
const loadedMetrics = { data: [impression, clickEvent], error: null };

describe("Statistiques de campagne sponsorisée", () => {
  it("signale une lecture refusée au commerçant sans faux zéros et recharge les valeurs confirmées", async () => {
    fixture.readMetrics.mockResolvedValueOnce(deniedMetrics).mockResolvedValue(loadedMetrics);
    await open(<MerchantSponsored />);

    expect(host.querySelector("[role=alert]")).toHaveTextContent("Impossible de charger les statistiques de cette campagne.");
    expect(host).not.toHaveTextContent("Aucun événement sur cette période.");
    expect(button("Exporter CSV")).toBeUndefined();

    await click("Réessayer");
    expect(fixture.readMetrics).toHaveBeenLastCalledWith("campaign-test", "all");
    expect(host).toHaveTextContent("1 imp · 1 clic");
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(button("Exporter CSV")).toBeEnabled();
  });

  it("n’exporte pas les anciennes mesures sous une nouvelle période pendant une lecture en cours", async () => {
    fixture.readMetrics.mockResolvedValue(loadedMetrics);
    await open(<MerchantSponsored />);
    expect(button("Exporter CSV")).toBeEnabled();

    let finish!: (value: unknown) => void;
    fixture.readMetrics.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await click("7 j");
    expect(host.querySelector("[role=status]")).toHaveTextContent("Chargement des statistiques");
    expect(host).not.toHaveTextContent("1 imp · 1 clic");
    expect(button("Exporter CSV")).toBeUndefined();

    await act(async () => { finish({ data: [], error: null }); });
    expect(host).toHaveTextContent("Aucun événement sur cette période.");
    expect(button("Exporter CSV")).toBeDisabled();
  });

  it("conserve les chiffres vérifiés lorsque seule la comparaison échoue", async () => {
    fixture.readMetrics.mockImplementation(async (_id, period) => period === "previous" ? deniedMetrics : loadedMetrics);
    await open(<MerchantSponsored />);
    await click("7 j");

    expect(host).toHaveTextContent("Comparaison avec la période précédente indisponible.");
    expect(host).toHaveTextContent("1 imp · 1 clic");
    expect(host).not.toHaveTextContent(/nouveau/i);
    expect(button("Exporter CSV")).toBeEnabled();
  });

  it("distingue aussi un refus de lecture des vrais zéros dans la liste administrateur", async () => {
    fixture.readMetrics.mockResolvedValueOnce(deniedMetrics).mockResolvedValue(loadedMetrics);
    await open(<AdminSponsored />);

    expect(host.querySelector("[role=alert]")).toHaveTextContent("Impossible de charger les statistiques de cette campagne.");
    expect(host).not.toHaveTextContent("0 imp");

    await click("Réessayer");
    expect(fixture.readMetrics).toHaveBeenLastCalledWith("campaign-test", "previous");
    expect(host).toHaveTextContent("1 imp");
    expect(host.querySelector("[role=alert]")).toBeNull();
  });
});

const PublicCityFixture = ({ slug }: { slug: string }) => {
  const { listings } = useApprovedSponsoredListings({ placement: "city", city: cityLabelFromSlug(slug) });
  return <>{listings.map(row => <p key={row.id}>{row.headline}</p>)}</>;
};

describe("Ciblage public de campagne", () => {
  function PublicSlot({ city, categoryId, placement = "home", onRender }: {
    city?: string; categoryId?: string; placement?: "home" | "city" | "category"; onRender?: (headlines: string[]) => void;
  }) {
    const { listings } = useApprovedSponsoredListings({ placement, city, categoryId });
    onRender?.(listings.map(row => row.headline ?? ""));
    return <>{listings.map(row => <p key={row.id}>{row.headline}</p>)}</>;
  }

  it.each([
    ["ville", { target_city: "Montréal" }, { placement: "city" as const, city: "Montréal" }],
    ["catégorie", { target_category_id: "restaurants" }, { placement: "category" as const, categoryId: "restaurants" }],
  ])("ne diffuse pas une annonce ciblée par %s sur l’accueil général", async (_label, targeting, matchingSlot) => {
    fixture.simulateApproval = true;
    await createSponsoredCampaignDraft({ business_id: fixture.business.id, placement: "all",
      headline: "Annonce locale de recette", ...targeting }, fixture.user.id);
    await open(<PublicSlot />);
    expect(host).not.toHaveTextContent("Annonce locale de recette");
    await act(async () => root.render(<PublicSlot {...matchingSlot} />));
    expect(host).toHaveTextContent("Annonce locale de recette");
  });

  it("diffuse toujours une campagne sans ciblage sur l’accueil général", async () => {
    fixture.simulateApproval = true;
    await createSponsoredCampaignDraft({ business_id: fixture.business.id, placement: "all",
      headline: "Annonce générale de recette" }, fixture.user.id);
    await open(<PublicSlot />);
    expect(host).toHaveTextContent("Annonce générale de recette");
  });

  it("applique le plafond après l’exclusion des fiches absentes ou inactives", async () => {
    fixture.hiddenBeforeEligible = true;
    await open(<PublicSlot />);
    expect(host).toHaveTextContent("Annonce visible après trois fiches masquées");
    expect(host).not.toHaveTextContent("Annonce de fiche inactive");
    expect(host).not.toHaveTextContent("Annonce sans fiche");
    expect(fixture.insert).not.toHaveBeenCalled();
    expect(fixture.update).not.toHaveBeenCalled();
  });

  it("ne rend pas l’ancienne annonce dans la nouvelle ville avant la fin de la lecture", async () => {
    fixture.simulateApproval = true;
    await createSponsoredCampaignDraft({ business_id: fixture.business.id, placement: "all",
      headline: "Annonce montréalaise de recette", target_city: "Montréal" }, fixture.user.id);
    await open(<PublicSlot placement="city" city="Montréal" />);
    expect(host).toHaveTextContent("Annonce montréalaise de recette");
    let finish!: () => void;
    fixture.publicDelay = new Promise<void>(resolve => { finish = resolve; });
    const renders: string[][] = [];
    await act(async () => root.render(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <PublicSlot placement="city" city="Laval" onRender={rows => renders.push(rows)} />
      </MemoryRouter>,
    ));
    const previousRows = renders.flat();
    await act(async () => finish());
    expect(previousRows).toEqual([]);
    expect(host).not.toHaveTextContent("Annonce montréalaise de recette");
  });

  it("refuse un brouillon limité à l’accueil avec une ville", async () => {
    await expect(createSponsoredCampaignDraft({ business_id: fixture.business.id, placement: "home",
      target_city: "Montréal" }, fixture.user.id)).rejects.toThrow("unsupported_sponsored_targeting");
    expect(fixture.insert).not.toHaveBeenCalled();
  });


  it.each([
    ["  montreal  ", "montreal", "Montréal"],
    ["Trois Rivieres", "trois-rivieres", "Trois-Rivières"],
  ])("retrouve une campagne approuvée sous la ville choisie pour %s", async (typed, slug, name) => {
    await open(<MerchantSponsored />);
    await click("Nouvelle");
    await enterField("#headline", "Campagne locale de recette");
    await enterField("#city", typed);
    await click("Créer le brouillon");
    fixture.simulateApproval = true;

    await act(async () => root.render(<PublicCityFixture slug={slug} />));
    expect(host).toHaveTextContent("Campagne locale de recette");
    expect(fixture.insert).toHaveBeenCalledWith(expect.objectContaining({ target_city: name, status: "draft" }));

    await act(async () => root.render(<PublicCityFixture slug="laval" />));
    expect(host).not.toHaveTextContent("Campagne locale de recette");
  });

  it("enregistre les espaces seuls comme absence de ville", async () => {
    await open(<MerchantSponsored />);
    await click("Nouvelle");
    await enterField("#city", "   ");
    await click("Créer le brouillon");

    expect(fixture.insert).toHaveBeenCalledWith(expect.objectContaining({ target_city: null }));
  });

  it("ne transforme pas une ville invalide en campagne sans ciblage", async () => {
    await open(<MerchantSponsored />);
    await click("Nouvelle");
    await enterField("#city", "!!!");
    await click("Créer le brouillon");

    expect(fixture.insert).not.toHaveBeenCalled();
    const city = document.querySelector("#city");
    expect(city).toHaveValue("!!!");
    expect(city).toHaveAttribute("aria-invalid", "true");
  });
});

describe("Emplacements disponibles pour un nouveau brouillon", () => {
  it("offre seulement les emplacements réellement affichés sur QMAPS", async () => {
    await open(<MerchantSponsored />);
    await click("Nouvelle");
    const trigger = document.querySelector<HTMLButtonElement>('[role="combobox"]');
    expect(trigger).toBeDefined();
    const previousScroll = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = vi.fn();
    try {
      await act(async () => {
        trigger?.focus();
        trigger?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
    } finally {
      if (previousScroll) HTMLElement.prototype.scrollIntoView = previousScroll;
      else delete HTMLElement.prototype.scrollIntoView;
    }

    const options = [...document.querySelectorAll('[role="option"]')].map(option => option.textContent?.trim());
    expect(options).toContain("Accueil");
    expect(options).toContain("Ville");
    expect(options).toContain("Catégorie");
    expect(options).not.toContain("Recherche");
    expect(options).not.toContain("Fiche entreprise");
    expect(options).toContain("Tous les emplacements disponibles");
  });

  it.each([["search", "Recherche"], ["business_detail", "Fiche entreprise"]])(
    "laisse lisible l’ancien emplacement %s dans l’historique",
    async (placement, label) => {
      fixture.campaignPlacement = placement;
      await open(<MerchantSponsored />);
      expect(host).toHaveTextContent("Campagne de recette");
      expect(host).toHaveTextContent(label);
    },
  );

  it.each(["search", "business_detail"])("refuse de créer un brouillon pour l’ancien emplacement %s", async placement => {
    await expect(createSponsoredCampaignDraft({
      business_id: fixture.business.id, placement: placement as never,
    }, fixture.user.id)).rejects.toThrow("unsupported_sponsored_placement");
    expect(fixture.insert).not.toHaveBeenCalled();
  });
});

describe("Actions de campagne sponsorisée", () => {
  it("ne transfère pas un brouillon non soumis vers un autre commerce et le restaure au retour", async () => {
    const other = { id: "business-bravo", name: "Commerce Bravo" };
    fixture.readBusinesses.mockResolvedValue({ data: [fixture.business, other], error: null });
    fixture.insert.mockImplementation((row) => ({ select: () => ({ single: async () => ({
      data: { id: "draft-bravo", business_id: row.business_id, user_id: fixture.user.id, status: "draft" }, error: null,
    }) }) }));
    await open(<MerchantSponsored />);
    await click("Nouvelle");
    await enterField("#headline", "Campagne du premier commerce");
    await enterField("#city", "Laval");
    await enterBudget("12,50");
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    const selectBusiness = async (name: string) => {
      const trigger = host.querySelector<HTMLButtonElement>('[role="combobox"]')!;
      const previousScroll = HTMLElement.prototype.scrollIntoView;
      HTMLElement.prototype.scrollIntoView = vi.fn();
      try {
        await act(async () => {
          trigger.focus();
          trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        });
        const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')]
          .find(item => item.textContent?.trim() === name)!;
        expect(option).toBeDefined();
        await act(async () => option.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
        expect(trigger).toHaveTextContent(name);
      } finally {
        if (previousScroll) HTMLElement.prototype.scrollIntoView = previousScroll;
        else delete HTMLElement.prototype.scrollIntoView;
      }
    };
    await selectBusiness(other.name);
    await click("Nouvelle");
    expect(fixture.insert).not.toHaveBeenCalled();
    const visibleFields = ["#headline", "#city", "#budget"].map(selector => document.querySelector<HTMLInputElement>(selector)?.value);
    await enterField("#headline", "Campagne Bravo");
    await click("Créer le brouillon");
    expect(fixture.insert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      business_id: other.id, user_id: fixture.user.id, status: "draft", headline: "Campagne Bravo",
      target_city: null, daily_budget_cents: null,
    }));
    expect(visibleFields).toEqual(["", "", ""]);
    await selectBusiness(fixture.business.name);
    await click("Nouvelle");
    expect(document.querySelector("#headline")).toHaveValue("Campagne du premier commerce");
    expect(document.querySelector("#city")).toHaveValue("Laval");
    expect(document.querySelector("#budget")).toHaveValue("12,50");
    expect(fixture.insert).toHaveBeenCalledTimes(1);
    expect(fixture.update).not.toHaveBeenCalled();
  });

  it("ne confond pas un catalogue marchand indisponible avec une absence de commerce et le recharge", async () => {
    saveMerchantBusinessId(fixture.user.id, fixture.business.id);
    fixture.readBusinesses.mockResolvedValueOnce({ data: null, error: { message: "Catalogue indisponible" } })
      .mockResolvedValueOnce({ data: [{ id: "autre-commerce", name: "Autre commerce" }, fixture.business], error: null });
    await open(<MerchantSponsored />);

    expect(host.querySelector("[role=alert]")).toHaveTextContent("Impossible de charger vos commerces.");
    expect(host).not.toHaveTextContent("Vous devez d'abord revendiquer une entreprise");
    expect(button("Nouvelle")).toBeUndefined();
    expect(fixture.readCampaigns).not.toHaveBeenCalled();

    await click("Réessayer");
    expect(fixture.readBusinesses.mock.calls).toEqual([
      ["owner_user_id", fixture.user.id], ["owner_user_id", fixture.user.id],
    ]);
    expect(fixture.readCampaigns).toHaveBeenCalledExactlyOnceWith("business_id", fixture.business.id);
    expect(host).toHaveTextContent("Campagne de recette");
    expect(button("Nouvelle")).toBeEnabled();
    expect(fixture.insert).not.toHaveBeenCalled();
    expect(fixture.update).not.toHaveBeenCalled();
  });

  it("conserve l’instruction de revendication après un catalogue confirmé vide", async () => {
    fixture.readBusinesses.mockResolvedValue({ data: [], error: null });
    await open(<MerchantSponsored />);

    expect(host).toHaveTextContent("Vous devez d'abord revendiquer une entreprise");
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(fixture.readCampaigns).not.toHaveBeenCalled();
  });

  it("ne présente pas une lecture refusée comme une liste vide et relance la lecture du même commerce", async () => {
    fixture.campaignReadError = { message: "Lecture refusée en recette" };
    await open(<MerchantSponsored />);

    expect(host.querySelector("[role=alert]")).toHaveTextContent("Impossible de charger les campagnes");
    expect(host).not.toHaveTextContent("Aucune campagne pour le moment");
    expect(fixture.readCampaigns).toHaveBeenCalledWith("business_id", fixture.business.id);

    fixture.campaignReadError = null;
    await click("Réessayer");
    expect(fixture.readCampaigns).toHaveBeenCalledTimes(2);
    expect(fixture.readCampaigns).toHaveBeenLastCalledWith("business_id", fixture.business.id);
    expect(host).toHaveTextContent("Campagne de recette");
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(fixture.insert).not.toHaveBeenCalled();
    expect(fixture.update).not.toHaveBeenCalled();
  });

  it("conserve l’état vide lorsque la lecture réussit sans aucune campagne", async () => {
    fixture.emptyCampaigns = true;
    await open(<MerchantSponsored />);

    expect(host).toHaveTextContent("Aucune campagne pour le moment");
    expect(host.querySelector("[role=alert]")).toBeNull();
    expect(button("Réessayer")).toBeUndefined();
  });

  it("signale la pause administrateur sans proposer de bouton de pause au commerçant", async () => {
    await open(<MerchantSponsored />);

    expect(host.textContent).toContain("L’équipe QMAPS peut mettre cette campagne en pause.");
    expect(button("Mettre en pause")).toBeUndefined();
    expect(fixture.update).not.toHaveBeenCalled();
  });

  it.each([
    ["draft", "search", "Recherche", "Soumettre"],
    ["paused", "business_detail", "Fiche entreprise", "Resoumettre"],
  ])("garde l’historique d’une ancienne campagne %s sans la remettre en file (%s)", async (status, placement, label, action) => {
    fixture.status = status;
    fixture.campaignPlacement = placement;
    await open(<MerchantSponsored />);

    expect(host).toHaveTextContent("Campagne de recette");
    expect(host).toHaveTextContent(label);
    expect(button(action)).toBeUndefined();
    expect(host).toHaveTextContent("Cet emplacement n’est plus diffusé.");
    await click("Nouvelle");
    expect(document.querySelector('[role="dialog"]')).toHaveTextContent("Nouvelle campagne");
    expect(fixture.update).not.toHaveBeenCalled();
    expect(fixture.insert).not.toHaveBeenCalled();
  });

  it.each([
    ["draft", "all", "Soumettre"],
    ["paused", "city", "Resoumettre"],
  ])("envoie encore en révision une campagne %s destinée à %s", async (status, placement, action) => {
    fixture.status = status;
    fixture.campaignPlacement = placement;
    fixture.mutation = { data: { id: "campaign-test" }, error: null };
    fixture.returning.mockImplementation(() => ({ maybeSingle: async () => {
      fixture.status = "pending_review";
      return fixture.mutation;
    } }));
    await open(<MerchantSponsored />);
    await click(action);

    expect(fixture.update).toHaveBeenCalledExactlyOnceWith({ status: "pending_review" });
    expect(fixture.updateFilter.mock.calls).toEqual([
      ["id", "campaign-test"], ["business_id", fixture.business.id], ["placement", placement], ["status", status],
    ]);
    expect(button("En attente de révision")).toBeDisabled();
    expect(fixture.insert).not.toHaveBeenCalled();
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

  it.each(["-2", "1.005"])("ne sauvegarde pas un budget indicatif invalide (%s)", async value => {
    await open(<MerchantSponsored />);
    await click("Nouvelle");
    await enterBudget(value);
    await click("Créer le brouillon");

    expect(fixture.insert).not.toHaveBeenCalled();
    const budget = document.querySelector("#budget");
    expect(budget).toHaveValue(value);
    expect(budget).toHaveAttribute("aria-invalid", "true");
    expect(document.querySelector("[role=alert]")).toHaveTextContent("au plus deux décimales");
  });

  it.each([
    ["12,50", 1250],
    ["", null],
  ])("sauvegarde le budget exact ou son absence (%s)", async (value, cents) => {
    await open(<MerchantSponsored />);
    await click("Nouvelle");
    await enterBudget(value);
    await click("Créer le brouillon");

    expect(fixture.insert).toHaveBeenCalledWith(expect.objectContaining({
      business_id: fixture.business.id, status: "draft", daily_budget_cents: cents,
    }));
    expect(fixture.toast).toHaveBeenCalledWith({ title: "Brouillon créé" });
  });

  it("laisse modérer une campagne dont la fiche est masquée, sans autoriser son approbation", async () => {
    fixture.adminBusinessVisible = false;
    fixture.status = "pending_review";
    fixture.mutation = { data: { id: "campaign-test", status: "paused", reviewed_by: fixture.user.id, admin_note: null }, error: null };
    await open(<AdminSponsored />);

    expect(host).toHaveTextContent("Campagne de recette");
    expect(host).toHaveTextContent("Fiche du commerce non visible");
    expect(host).toHaveTextContent(fixture.business.id);
    expect(host).not.toHaveTextContent(fixture.business.name);
    expect(button("Approuver")).toBeDisabled();
    await click("Approuver");
    expect(fixture.update).not.toHaveBeenCalled();

    expect(button("Terminer")).toBeEnabled();
    expect(button("Rejeter")).toBeEnabled();
    await click("Mettre en pause");
    expect(fixture.update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "paused" }));
    expect(fixture.toast).toHaveBeenCalledWith({ title: "Campagne en pause" });
  });

  it("ne confirme pas une décision administrative lorsque la mutation ne retourne aucune campagne", async () => {
    fixture.status = "pending_review";
    await open(<AdminSponsored />);

    await click("Mettre en pause");

    expect(fixture.toast).toHaveBeenCalledWith({
      title: "Décision non confirmée",
      description: "La liste est relue sans rejouer la décision. Votre note est conservée.",
      variant: "destructive",
    });
    expect(fixture.toast).toHaveBeenCalledTimes(1);
    expect(fixture.update).toHaveBeenCalledWith(expect.objectContaining({ status: "paused" }));
    expect(fixture.returning).toHaveBeenCalledWith("id,status,reviewed_by,admin_note");
    expect(fixture.updateFilter.mock.calls).toEqual([
      ["id", "campaign-test"],
      ["status", "pending_review"],
      ["updated_at", "2026-11-30T12:00:00.654321+00:00"],
    ]);
  });

  it("confirme une pause administrateur qui retourne bien sa campagne", async () => {
    fixture.status = "pending_review";
    fixture.mutation = { data: { id: "campaign-test", status: "paused", reviewed_by: fixture.user.id, admin_note: null }, error: null };
    await open(<AdminSponsored />);

    await click("Mettre en pause");

    expect(fixture.toast).toHaveBeenCalledWith({ title: "Campagne en pause" });
  });
});
