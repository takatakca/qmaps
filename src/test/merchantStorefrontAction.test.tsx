import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import StorefrontActionCard from "@/components/merchant/StorefrontActionCard";
import MerchantMarketplace from "@/pages/MerchantMarketplace";
import MerchantCTA from "@/pages/MerchantCTA";
import { merchantContentKey } from "@/lib/businessContent";
import { getSavedMerchantBusinessId, saveMerchantBusinessId } from "@/lib/merchantSelection";

const mock = vi.hoisted(() => ({ fetch: vi.fn(), user: { id: "owner" } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: mock.user, loading: false }) }));
vi.mock("@/components/MerchantBottomNav", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "test-key", {
    auth: { persistSession: false },
    global: { fetch: mock.fetch },
  }) };
});

const shop = {
  id: "shop-a", owner_user_id: "owner", name: "Mon premier commerce", city: "Laval",
  address: "Rue de recette", avg_rating: 0, reviews_count: 0, is_active: true,
};
const secondShop = { ...shop, id: "shop-b", name: "Commerce de vitrine" };
const savedAction = {
  id: "action-b", kind: "action", business_id: "shop-b", title: "Voir le catalogue", body: "Les nouveautés sont en ligne.",
  link_url: "https://example.ca/catalogue", is_published: true,
};
let actions: (typeof savedAction)[];
let businesses: (typeof shop)[];
let denied: boolean;
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  notifyManager.setNotifyFunction(callback => { act(callback); });
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  actions = [{ ...savedAction }];
  businesses = [shop, secondShop];
  denied = false;
  mock.user = { id: "owner" };
  mock.fetch.mockReset().mockImplementation(async (raw: string, init: RequestInit) => {
    const url = new URL(raw);
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
      status, headers: { "content-type": "application/json" },
    });
    if (init.method !== "GET") throw new Error("Écriture inattendue dans une recette de vitrine");
    if (url.pathname.endsWith("/businesses")) {
      expect(url.searchParams.get("owner_user_id")).toBe("eq." + mock.user.id);
      const id = url.searchParams.get("id");
      return json(businesses.filter(row => row.owner_user_id === mock.user.id && (!id || id === "eq." + row.id)));
    }
    if (url.pathname.endsWith("/business_categories")) return json([]);
    if (url.pathname.endsWith("/business_content")) {
      if (denied) return json({ code: "42501", message: "Denied" }, 403);
      expect(url.searchParams.get("kind")).toBe("eq.action");
      return json(actions.filter(row => "eq." + row.business_id === url.searchParams.get("business_id")));
    }
    throw new Error("Lecture inattendue");
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  notifyManager.setNotifyFunction(callback => { callback(); });
  host.remove();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function open(page: ReactNode, entry = "/merchant/marketplace") {
  await act(async () => root.render(
    <MemoryRouter initialEntries={[entry]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <QueryClientProvider client={cache}>
        <Routes>
          <Route path="/merchant/marketplace" element={page} />
          <Route path="/merchant/cta" element={<MerchantCTA />} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  ));
}

const card = () => host.querySelector('[aria-label="Appel à l’action"]');
const publicLink = () => card()?.querySelector('a[href^="/business/"]');
const manageControl = () => [...(card()?.querySelectorAll("button,a") ?? [])]
  .find(control => control.textContent?.trim() === "Gérer le bouton") as HTMLButtonElement | undefined;
const manage = () => act(async () => manageControl()?.click());
const businessReads = () => mock.fetch.mock.calls.map(([raw]) => new URL(raw)).filter(url => url.pathname.endsWith("/businesses"));
const actionReads = () => mock.fetch.mock.calls.map(([raw]) => new URL(raw)).filter(url => url.pathname.endsWith("/business_content"));
async function show(text: string) {
  for (let attempt = 0; attempt < 100 && !card()?.textContent?.includes(text); attempt++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  expect(card()).toHaveTextContent(text);
}

describe("Appel à l’action de la vitrine", () => {
  it("affiche le bouton réel du commerce sélectionné et ouvre l’éditeur sur ce même commerce", async () => {
    actions.push({ ...savedAction, id: "action-a", business_id: "shop-a", title: "Autre catalogue" });
    saveMerchantBusinessId("owner", "shop-b");
    await open(<MerchantMarketplace />);
    await show("Voir le catalogue");
    expect(card()).toHaveTextContent("Les nouveautés sont en ligne.");
    expect(card()).toHaveTextContent("Visible sur la fiche publique");
    expect(card()).not.toHaveTextContent("Autre catalogue");
    expect(card()).not.toHaveTextContent("10% de réduction");
    expect(publicLink()).toHaveAttribute("href", "/business/shop-b");

    saveMerchantBusinessId("owner", "shop-a");
    expect(manageControl()?.tagName).toBe("BUTTON");
    expect(manageControl()).toHaveAttribute("type", "button");
    await manage();
    await vi.waitFor(() => expect(host).toHaveTextContent("Commerce · Commerce de vitrine"));
    await vi.waitFor(() => expect(host).toHaveTextContent("Voir le catalogue"));
    expect(host).not.toHaveTextContent("Autre catalogue");
    expect(getSavedMerchantBusinessId("owner")).toBe("shop-a");
    expect(businessReads().at(-1)?.searchParams.get("id")).toBe("eq.shop-b");
    expect(host.querySelector("select")).toBeNull();
  });

  it("ne remplace pas la fiche ciblée par un autre commerce si le droit de gérer la première disparaît", async () => {
    saveMerchantBusinessId("owner", "shop-b");
    await open(<MerchantMarketplace />);
    await show("Voir le catalogue");
    businesses = [shop];
    await manage();
    await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche n’est plus disponible."));
    expect(host).not.toHaveTextContent(shop.name);
    expect(host).not.toHaveTextContent("Créer le bouton");
    expect(businessReads().at(-1)?.searchParams.get("id")).toBe("eq.shop-b");
    expect(actionReads().map(url => url.searchParams.get("business_id"))).toEqual(["eq.shop-b"]);
    expect(mock.fetch.mock.calls.every(([, init]) => init.method === "GET")).toBe(true);
  });

  it("ne transmet pas le contexte de vitrine d’un compte précédent au nouvel éditeur", async () => {
    saveMerchantBusinessId("owner", "shop-b");
    await open(<MerchantMarketplace />);
    await show("Voir le catalogue");
    const reads = businessReads().length;
    mock.user = { id: "nouveau-compte" };
    businesses = [{ ...shop, owner_user_id: mock.user.id }];
    await manage();
    await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche n’est plus disponible."));
    expect(businessReads()).toHaveLength(reads);
    expect(actionReads()).toHaveLength(1);
    expect(host).not.toHaveTextContent("Créer le bouton");
  });

  it("garde le choix de commerces dans l’éditeur ouvert par sa route directe", async () => {
    await open(<p>Vitrine hors parcours</p>, "/merchant/cta");
    await vi.waitFor(() => expect(host.querySelector("select")).toHaveValue("shop-a"));
    const select = host.querySelector("select")!;
    await act(async () => {
      select.value = "shop-b";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await vi.waitFor(() => expect(host).toHaveTextContent("Voir le catalogue"));
    expect(getSavedMerchantBusinessId("owner")).toBe("shop-b");
    expect(businessReads().at(-1)?.searchParams.get("id")).toBeNull();
  });

  it.each([
    ["Brouillon · non visible par les clients", { ...savedAction, is_published: false }, true],
    ["Non visible · fiche non publiée", savedAction, false],
    ["Non visible · destination à corriger", { ...savedAction, link_url: "http://example.ca" }, true],
  ])("distingue l’état %s d’un bouton publiquement visible", async (label, action, active) => {
    actions = [action];
    await open(<StorefrontActionCard userId="owner" businessId="shop-b" active={active} />);
    await show(label);
    expect(publicLink()).toBeNull();
  });

  it("ne fabrique pas de bouton absent et sépare une lecture refusée de l’état vide", async () => {
    denied = true;
    actions = [];
    await open(<StorefrontActionCard userId="owner" businessId="shop-b" active />);
    await show("Impossible de charger votre bouton d’action.");
    expect(card()?.querySelector('[role="alert"]')).not.toBeNull();
    expect(card()).not.toHaveTextContent("Aucun bouton");

    denied = false;
    await act(async () => card()?.querySelector("button")?.click());
    await show("Aucun bouton d’action n’est configuré");
    expect(publicLink()).toBeNull();
  });

  it("actualise l’aperçu après l’invalidation du commerce utilisée par l’éditeur", async () => {
    await open(<StorefrontActionCard userId="owner" businessId="shop-b" active />);
    await show("Visible sur la fiche publique");
    actions = [{ ...savedAction, is_published: false, title: "Bouton en cours" }];
    await act(async () => {
      await cache.invalidateQueries({ queryKey: merchantContentKey("owner", "shop-b", "action") });
    });
    await show("Bouton en cours");
    await show("Brouillon · non visible par les clients");
    expect(publicLink()).toBeNull();
  });
});
