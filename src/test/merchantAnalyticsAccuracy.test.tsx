import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MerchantAnalytics from "@/pages/MerchantAnalytics";
import MerchantBusinessInfo from "@/pages/MerchantBusinessInfo";
import MerchantMenu from "@/pages/MerchantMenu";
import MerchantPhotos from "@/pages/MerchantPhotos";
import MerchantServiceSetup from "@/pages/MerchantServiceSetup";
import AnalyticsCards from "@/components/merchant/AnalyticsCards";
import MerchantPerformance from "@/components/merchant/MerchantPerformance";
import type { Tables } from "@/integrations/supabase/types";
import { merchantBusinessPreferenceKey, saveMerchantBusinessId } from "@/lib/merchantSelection";

const fixture = vi.hoisted(() => ({
  request: vi.fn(),
  user: { id: "owner-a" } as { id: string } | null,
  loading: false,
}));
vi.mock("@/components/MerchantBottomNav", () => ({ default: () => null }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fixture.user, loading: fixture.loading }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "fixture-public-key", {
    auth: { persistSession: false },
    global: { fetch: fixture.request },
  }) };
});

const now = new Date("2026-11-30T19:30:00Z");
const listing = (owner: string) => ({
  id: `listing-${owner}`, name: owner === "owner-a" ? "Commerce A" : "Commerce B", owner_user_id: owner,
  phone: null, website: null, description: null, hours: null, photos: [], image_url: null, reviews_count: 0,
});
const selected = (owner = "owner-a", id = `listing-${owner}`, name = listing(owner).name) => (
  { ...listing(owner), id, name } as Tables<"businesses">
);
const activity = (owner: string, source: string) => ({
  id: `event-${owner}-${source}`, business_id: `listing-${owner}`,
  event_type: "profile_view", source, created_at: "2026-11-29T19:30:00.000Z",
});
const apiJson = (value: unknown, status = 200, range?: string) => Response.json(value, {
  status, headers: range ? { "Content-Range": range } : {},
});
const fail = () => apiJson({ message: "Refus de recette", code: "42501" }, 403);
const filterOwner = (url: URL) => url.searchParams.get("owner_user_id")?.slice(3) ?? "";
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(Date, "now").mockReturnValue(now.getTime());
  fixture.request.mockReset();
  fixture.user = { id: "owner-a" };
  fixture.loading = false;
  cache = new QueryClient();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
  sessionStorage.removeItem(merchantBusinessPreferenceKey("owner-a"));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function render(view = <MerchantAnalytics />, path = "/merchant?tab=performance") {
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        {view}
      </MemoryRouter>
    </QueryClientProvider>,
  ));
}

async function show(text: string) {
  for (let i = 0; i < 40 && !host.textContent?.includes(text); i += 1)
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 4)); });
  expect(host).toHaveTextContent(text);
}
async function click(text: string) {
  const button = [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === text);
  expect(button).toBeDefined();
  await act(async () => button!.click());
}

describe("statistiques commerçant fiables", () => {
  it("does not swap the 30-day numbers with results from an older 7-day request", async () => {
    let slowReply: (response: Response) => void = () => undefined;
    let slowRequest: RequestInit | undefined;
    fixture.request.mockImplementation(async (raw: string, options: RequestInit) => {
      const url = new URL(raw);
      if (url.pathname === "/rest/v1/businesses") return apiJson([listing(filterOwner(url))]);
      expect(url.pathname).toBe("/rest/v1/business_events");
      expect(url.searchParams.get("business_id")).toBe("eq.listing-owner-a");
      if (url.searchParams.get("created_at") === "gte.2026-11-23T19:30:00.000Z") {
        slowRequest = options;
        return new Promise(resolve => { slowReply = resolve; });
      }
      expect(url.searchParams.get("created_at")).toBe("gte.2026-10-31T19:30:00.000Z");
      return apiJson([activity("owner-a", "Période de 30 jours")], 200, "0-0/1");
    });
    await render();
    await show("Commerce A");
    for (let i = 0; i < 30 && !slowRequest; i += 1)
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 4)); });
    expect(slowRequest).toBeDefined();
    await click("30 jours");
    await show("Période de 30 jours");
    await act(async () => { slowReply(apiJson([activity("owner-a", "Trop tard, 7 jours")], 200, "0-0/1")); });
    expect(host).not.toHaveTextContent("Trop tard, 7 jours");
    expect(host).toHaveTextContent("Période de 30 jours");
    expect(slowRequest?.signal?.aborted).toBe(true);
    expect(host.querySelector('[aria-pressed="true"]')).toHaveTextContent("30 jours");
  });

  it("distinguishes rejected reads from no activity and can be retried", async () => {
    let rejectedOwner = true;
    let rejectedEvents = true;
    fixture.request.mockImplementation(async (raw: string) => {
      const url = new URL(raw);
      if (url.pathname === "/rest/v1/businesses")
        return rejectedOwner ? fail() : apiJson([listing(filterOwner(url))]);
      expect(url.pathname).toBe("/rest/v1/business_events");
      return rejectedEvents ? fail() : apiJson([], 200, "*/0");
    });
    await render();
    await show("Impossible de charger les statistiques.");
    expect(host).not.toHaveTextContent("Aucune entreprise");
    expect(fixture.request).toHaveBeenCalledTimes(1);
    rejectedOwner = false;
    await click("Réessayer");
    await show("Commerce A");
    await show("Impossible de charger les statistiques.");
    expect(host).not.toHaveTextContent("Pas encore d'activité");
    rejectedEvents = false;
    await click("Réessayer");
    await show("Pas encore d'activité");
  });

  it("restarts with the new account’s listing and refuses rows outside that selection", async () => {
    fixture.request.mockImplementation(async (raw: string) => {
      const url = new URL(raw);
      if (url.pathname === "/rest/v1/businesses") return apiJson([listing(filterOwner(url))]);
      const id = url.searchParams.get("business_id");
      if (id === "eq.listing-owner-a") return apiJson([activity("owner-a", "Activité de A")]);
      expect(id).toBe("eq.listing-owner-b");
      // A mismatched response must not be silently counted or displayed.
      return apiJson([activity("owner-a", "Réponse incohérente")]);
    });
    await render();
    await show("Activité de A");
    fixture.user = { id: "owner-b" };
    await render();
    await show("Commerce B");
    await show("Impossible de charger les statistiques.");
    expect(host).not.toHaveTextContent("Commerce A");
    expect(host).not.toHaveTextContent("Activité de A");
    expect(host).not.toHaveTextContent("Réponse incohérente");
  });

  it("does not display dashboard zeroes after a denied analytics read", async () => {
    fixture.request.mockResolvedValueOnce(fail());
    await render(<AnalyticsCards businessId="listing-owner-a" />);
    await show("Impossible de charger les statistiques.");
    expect(host).not.toHaveTextContent("Vues du profil");

    fixture.request.mockResolvedValueOnce(apiJson([activity("owner-a", "Vue confirmée")]));
    await click("Réessayer");
    await show("Vues du profil");
    expect(host).not.toHaveTextContent("Impossible de charger");
    expect(fixture.request).toHaveBeenCalledTimes(2);
  });

  it("labels partial totals based on the response count without selecting viewer identity", async () => {
    fixture.request.mockImplementation(async (raw: string, options: RequestInit) => {
      const url = new URL(raw);
      if (url.pathname === "/rest/v1/businesses") return apiJson([listing(filterOwner(url))]);
      expect(url.searchParams.get("limit")).toBe("500");
      expect(url.searchParams.get("select")).toBe("id,business_id,event_type,source,created_at");
      expect(new Headers(options.headers).get("prefer")).toContain("count=exact");
      return apiJson([activity("owner-a", "Événement disponible")], 200, "0-0/501");
    });
    await render();
    await show("Totaux partiels calculés");
    expect(host).toHaveTextContent("Événement disponible");
  });
});

describe("onglet Performance", () => {
  const sevenDays = "gte.2026-11-23T19:30:00.000Z";
  const assertEventsRead = (raw: string, options: RequestInit, placeId: string) => {
    const url = new URL(raw);
    expect(url.pathname).toBe("/rest/v1/business_events");
    expect(url.searchParams.get("business_id")).toBe(`eq.${placeId}`);
    expect(url.searchParams.get("created_at")).toBe(sevenDays);
    expect(options.method).toBe("GET");
  };
  const profileViews = () => [...host.querySelectorAll("span")]
    .find(element => element.textContent === "Vues du profil")?.previousElementSibling;

  beforeEach(() => {
    // The original fixed charts rely on this browser primitive and must render on the red run.
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  });

  it("replaces invented projections with seven days of recorded events for the selected place", async () => {
    let resolveRead: (response: Response) => void = () => undefined;
    const place = selected();
    fixture.request.mockImplementation((raw: string, options: RequestInit) => {
      assertEventsRead(raw, options, place.id);
      return new Promise(resolve => { resolveRead = resolve; });
    });
    await render(<MerchantPerformance business={place} />);
    expect(host).not.toHaveTextContent(/148 fois|206-248|24\$\/jour|Visites de page : vous vs concurrents|Avis récents des concurrents/);
    expect(host).toHaveTextContent("Commerce A");
    expect(host).toHaveTextContent("Performance (7 jours)");
    expect(host).toHaveTextContent("ne mesure pas les impressions");
    expect(profileViews()?.textContent).toBe("—");
    expect(fixture.request).toHaveBeenCalledTimes(1);

    await act(async () => resolveRead(apiJson([activity("owner-a", "Annuaire")], 200, "0-0/1")));
    for (let i = 0; i < 40 && profileViews()?.textContent !== "1"; i += 1)
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 4)); });
    expect(profileViews()?.textContent).toBe("1");
  });

  it("shows an error instead of a zero and retries only the same seven-day read", async () => {
    const place = selected();
    fixture.request.mockImplementationOnce((raw: string, options: RequestInit) => {
      assertEventsRead(raw, options, place.id);
      return Promise.resolve(apiJson({ message: "Indisponible" }, 503));
    }).mockImplementationOnce((raw: string, options: RequestInit) => {
      assertEventsRead(raw, options, place.id);
      return Promise.resolve(apiJson([], 200, "*/0"));
    });
    await render(<MerchantPerformance business={place} />);
    await show("Impossible de charger les statistiques.");
    expect(profileViews()).toBeUndefined();
    await click("Réessayer");
    for (let i = 0; i < 40 && profileViews()?.textContent !== "0"; i += 1)
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 4)); });
    expect(profileViews()?.textContent).toBe("0");
    expect(fixture.request).toHaveBeenCalledTimes(2);
  });

  it("hides a prior place and aborts its pending read on account change without reading that place under the new account", async () => {
    let formerRequest: RequestInit | undefined;
    let finishFormer: (response: Response) => void = () => undefined;
    const placeA = selected();
    const placeB = selected("owner-b");
    fixture.request.mockImplementationOnce((raw: string, options: RequestInit) => {
      assertEventsRead(raw, options, placeA.id);
      formerRequest = options;
      return new Promise(resolve => { finishFormer = resolve; });
    }).mockImplementationOnce((raw: string, options: RequestInit) => {
      assertEventsRead(raw, options, placeB.id);
      return Promise.resolve(apiJson([], 200, "*/0"));
    });
    await render(<MerchantPerformance business={placeA} />);
    expect(fixture.request).toHaveBeenCalledTimes(1);
    expect(host).toHaveTextContent(placeA.name);
    fixture.user = { id: "owner-b" };
    await render(<MerchantPerformance business={placeA} />);
    expect(host).not.toHaveTextContent(placeA.name);
    expect(host.querySelector("a")).toBeNull();
    expect(formerRequest?.signal?.aborted).toBe(true);
    expect(fixture.request).toHaveBeenCalledTimes(1);
    await act(async () => finishFormer(apiJson([activity("owner-a", "Lecture tardive")])));
    await render(<MerchantPerformance business={placeB} />);
    await show(placeB.name);
    expect(host).not.toHaveTextContent(placeA.name);
    expect(fixture.request).toHaveBeenCalledTimes(2);
  });

  it("opens detailed statistics for the selected sibling instead of the saved default", async () => {
    const first = selected();
    const second = selected("owner-a", "a1000000-0000-4000-8000-000000000012", "Autre boutique");
    saveMerchantBusinessId("owner-a", first.id);
    fixture.request.mockImplementation(async (raw: string, options: RequestInit) => {
      const url = new URL(raw);
      if (url.pathname === "/rest/v1/businesses") {
        expect(filterOwner(url)).toBe("owner-a");
        return apiJson([first, second]);
      }
      assertEventsRead(raw, options, second.id);
      return apiJson([], 200, "*/0");
    });
    await render(<Routes>
      <Route path="/merchant" element={<MerchantPerformance business={second} />} />
      <Route path="/merchant/analytics" element={<MerchantAnalytics />} />
    </Routes>);
    const detailLink = host.querySelector("a");
    expect(detailLink).toHaveAttribute("href", `/merchant/analytics?fiche=${second.id}`);
    await act(async () => detailLink!.click());
    await show("Pas encore d'activité");
    expect(host).toHaveTextContent(second.name);
    expect(host).not.toHaveTextContent(first.name);
  });

  describe("continuité des raccourcis des statistiques Classic", () => {
    const first = { ...selected("owner-a", "a1000000-0000-4000-8000-000000000001", "Premier commerce"),
      photos: ["https://fixture.invalid/commerce-a.png"], updated_at: "2026-12-12T20:00:00.000Z" };
    const second = { ...selected("owner-a", "a1000000-0000-4000-8000-000000000002", "Second commerce"),
      photos: ["https://fixture.invalid/commerce-b.png"], updated_at: "2026-12-12T20:00:00.000Z" };
    const guide = () => <Routes>
      <Route path="/merchant/analytics" element={<MerchantAnalytics />} />
      <Route path="/merchant/business-info" element={<MerchantBusinessInfo />} />
      <Route path="/merchant/photos" element={<MerchantPhotos />} />
      <Route path="/merchant/services" element={<MerchantServiceSetup />} />
      <Route path="/merchant/menu" element={<MerchantMenu />} />
    </Routes>;

    beforeEach(() => {
      saveMerchantBusinessId("owner-a", first.id);
      fixture.request.mockImplementation(async (raw: string, options: RequestInit) => {
        const url = new URL(raw);
        const target = url.searchParams.get("id")?.slice(3);
        const businessId = url.searchParams.get("business_id")?.slice(3);
        expect(options.method).toBe("GET");
        if (url.pathname === "/rest/v1/businesses") {
          expect(filterOwner(url)).toBe("owner-a");
          return apiJson(target ? [first, second].filter(row => row.id === target) : [first, second]);
        }
        if (url.pathname === "/rest/v1/business_events") return apiJson([], 200, "*/0");
        if (url.pathname === "/rest/v1/merchant_service_areas") {
          return apiJson([{ id: "area", business_id: businessId, city: businessId === second.id ? "Zone du second" : "Zone du premier" }]);
        }
        return apiJson([]);
      });
    });

    async function openShortcut(label: string) {
      await render(guide(), `/merchant/analytics?fiche=${second.id}`);
      await show("Faites décoller vos statistiques");
      const button = [...host.querySelectorAll("button")].find(item => item.textContent?.startsWith(label));
      expect(button).toBeDefined();
      await act(async () => button!.click());
      expect(sessionStorage.getItem(merchantBusinessPreferenceKey("owner-a"))).toBe(first.id);
    }

    it("ouvre les coordonnées puis le menu de la fiche des statistiques", async () => {
      await openShortcut("Compléter les infos de base");
      await show(second.name);
      expect(host).not.toHaveTextContent(first.name);
      const menu = [...host.querySelectorAll("button")].find(button => button.textContent?.includes("Gérer les articles du menu"));
      expect(menu).toBeDefined();
      await act(async () => menu!.click());
      await show("Menu");
      for (let i = 0; i < 40 && !fixture.request.mock.calls.some(([raw]) => new URL(raw).pathname.endsWith("/business_menu_items")); i += 1)
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 4)); });
      const menuRead = fixture.request.mock.calls.find(([raw]) => new URL(raw).pathname.endsWith("/business_menu_items"));
      expect(new URL(menuRead?.[0]).searchParams.get("business_id")).toBe(`eq.${second.id}`);
    });

    it("lit la galerie correspondant aux statistiques sans changer le commerce mémorisé", async () => {
      await openShortcut("Ajouter au moins 3 photos");
      await show("Photos & Vidéos");
      for (let i = 0; i < 40 && !host.querySelector(`img[src="${second.photos[0]}"]`); i += 1)
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 4)); });
      expect(host.querySelector(`img[src="${second.photos[0]}"]`)).not.toBeNull();
      expect(host.querySelector(`img[src="${first.photos[0]}"]`)).toBeNull();
    });

    it("ouvre la configuration des services de la même fiche", async () => {
      await openShortcut("Configurer vos services");
      await show("Zone du second");
      expect(host).not.toHaveTextContent("Zone du premier");
    });

    it.each(["business-info", "photos", "services", "menu"])("refuse une fiche mal formée, dupliquée ou disparue dans %s", async page => {
      const link = (value: string) => `/merchant/${page}?${value}`;
      const attempts = [link("fiche=pas-un-uuid"), link(`fiche=${first.id}&fiche=${second.id}`),
        link("fiche=a1000000-0000-4000-8000-000000000003")];
      await render(<><Link to={attempts[1]}>Adresse ambiguë</Link><Link to={attempts[2]}>Adresse disparue</Link>{guide()}</>, attempts[0]);
      await show("Cette fiche n’est plus disponible");
      expect(fixture.request).not.toHaveBeenCalled();
      const follow = async (label: string) => {
        const link = [...host.querySelectorAll("a")].find(element => element.textContent === label);
        await act(async () => link!.click());
        await show("Cette fiche n’est plus disponible");
      };
      await follow("Adresse ambiguë");
      expect(fixture.request).not.toHaveBeenCalled();
      await follow("Adresse disparue");
      expect(fixture.request).toHaveBeenCalledTimes(1);
      const requested = new URL(fixture.request.mock.calls[0][0]);
      expect(requested.searchParams.get("id")).toBe("eq.a1000000-0000-4000-8000-000000000003");
      expect(filterOwner(requested)).toBe("owner-a");
      expect(host).not.toHaveTextContent(first.name);
    });

    it("écarte une réponse de l’ancienne fiche reçue pendant le chargement de la nouvelle", async () => {
      let oldSignal: AbortSignal | null | undefined;
      let finishOld: (response: Response) => void = () => undefined;
      fixture.request.mockImplementation(async (raw: string, options: RequestInit) => {
        const url = new URL(raw);
        expect(filterOwner(url)).toBe("owner-a");
        if (url.searchParams.get("id") === `eq.${second.id}`) {
          oldSignal = options.signal;
          return new Promise<Response>(resolve => { finishOld = resolve; });
        }
        expect(url.searchParams.get("id")).toBe(`eq.${first.id}`);
        return apiJson([first]);
      });
      await render(<><Link to={`/merchant/business-info?fiche=${first.id}`}>Changer de fiche</Link>{guide()}</>, `/merchant/business-info?fiche=${second.id}`);
      expect(oldSignal).toBeTruthy();
      const change = [...host.querySelectorAll("a")].find(link => link.textContent === "Changer de fiche");
      await act(async () => change!.click());
      await show(first.name);
      expect(oldSignal?.aborted).toBe(true);
      await act(async () => finishOld(apiJson([second])));
      expect(host).not.toHaveTextContent(second.name);
    });

    it("ferme l’éditeur de l’ancienne fiche lorsqu’une autre fiche est ouverte sur la même page", async () => {
      await render(<><Link to={`/merchant/business-info?fiche=${first.id}`}>Changer de fiche</Link>{guide()}</>, `/merchant/business-info?fiche=${second.id}`);
      await show(second.name);
      const editor = [...host.querySelectorAll("button")].find(button => button.textContent?.startsWith("Informations de base"));
      await act(async () => editor!.click());
      expect(document.querySelector('[role="dialog"]')).not.toBeNull();
      const change = [...host.querySelectorAll("a")].find(link => link.textContent === "Changer de fiche");
      await act(async () => change!.click());
      await show(first.name);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(host).not.toHaveTextContent(second.name);
    });
  });

  it.each(["fiche=listing-owner-b", "fiche=listing-owner-a&fiche=listing-owner-b", "fiche="])(
    "does not substitute a different listing for an unavailable exact link (%s)", async query => {
      fixture.request.mockImplementation(async (raw: string) => {
        const url = new URL(raw);
        expect(url.pathname).toBe("/rest/v1/businesses");
        expect(filterOwner(url)).toBe("owner-a");
        return apiJson([listing("owner-a")]);
      });
      await render(<MerchantAnalytics />, `/merchant/analytics?${query}`);
      await show("Cette fiche n’est pas accessible à votre compte.");
      expect(host).not.toHaveTextContent("Commerce A");
      expect(fixture.request).toHaveBeenCalledTimes(1);
    },
  );
});
