import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveMerchantBusinessId } from "@/lib/merchantSelection";
import MerchantAds from "@/pages/MerchantAds";

const fixture = vi.hoisted(() => ({
  owners: [
    { id: "business-a", name: "Premier commerce", description: null, city: "Laval" },
    { id: "business-b", name: "Boulangerie de recette", description: "Pain au levain.", city: "Montréal" },
  ],
  load: vi.fn(),
  ownerFilter: vi.fn(),
  getUser: vi.fn(),
  insert: vi.fn(),
  selectReceipt: vi.fn(),
  receipt: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "owner-a" }, loading: false }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getUser: fixture.getUser },
    from(table: string) {
      if (table === "businesses") {
        return { select: () => ({ eq: fixture.ownerFilter }) };
      }
      if (table === "sponsored_campaigns") return { insert: fixture.insert };
      throw new Error("Table de recette inattendue");
    },
  },
}));

const confirmed = {
  data: { id: "draft-test", user_id: "owner-a", business_id: "business-b", status: "draft" },
  error: null,
};

let host: HTMLDivElement;
let root: Root;

async function open() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <MerchantAds />
      </MemoryRouter>,
    );
  });
}

function button(name: string) {
  return Array.from(host.querySelectorAll("button")).find(el => el.textContent?.trim() === name);
}

async function click(name: string) {
  const el = button(name);
  expect(el).toBeDefined();
  await act(async () => { el?.click(); });
}

async function fill(id: string, value: string) {
  const el = host.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(`#${id}`);
  expect(el).not.toBeNull();
  if (!el) throw new Error("Champ introuvable");
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set?.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}

async function openReview() {
  await open();
  await click("Suivant");
  await click("Suivant");
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  saveMerchantBusinessId("owner-a", "business-b");
  fixture.ownerFilter.mockReturnValue({ order: fixture.load });
  fixture.load.mockResolvedValue({ data: fixture.owners, error: null });
  fixture.getUser.mockResolvedValue({ data: { user: { id: "owner-a" } }, error: null });
  fixture.insert.mockReturnValue({ select: fixture.selectReceipt });
  fixture.selectReceipt.mockReturnValue({ single: fixture.receipt });
  fixture.receipt.mockResolvedValue(confirmed);
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("Assistant publicitaire marchand", () => {
  it("crée uniquement le brouillon de la fiche sélectionnée et confirme après la réponse de la base", async () => {
    await open();
    expect(fixture.ownerFilter).toHaveBeenCalledWith("owner_user_id", "owner-a");
    expect(host.querySelector("#ad-headline")).toHaveValue("Boulangerie de recette");
    await fill("ad-headline", "  Notre four est ouvert  ");
    await fill("ad-description", "  Aide à la révision.  ");
    await click("Suivant");
    await fill("ad-placement", "city");
    await fill("ad-city", "montreal");
    await fill("ad-budget", "12,50");
    await click("Suivant");

    expect(host).toHaveTextContent("Page d’une ville · Montréal");
    expect(host).toHaveTextContent("sans paiement ni publication");
    expect(fixture.insert).not.toHaveBeenCalled();

    let resolveReceipt!: (value: typeof confirmed) => void;
    fixture.receipt.mockReturnValue(new Promise(resolve => { resolveReceipt = resolve; }));
    const save = button("Enregistrer le brouillon");
    expect(save).toBeDefined();
    await act(async () => {
      save?.click();
      save?.click();
    });
    expect(button("Enregistrement…")).toBeDisabled();
    expect(host).not.toHaveTextContent("Brouillon enregistré");
    expect(fixture.insert).toHaveBeenCalledTimes(1);
    expect(fixture.insert).toHaveBeenCalledWith({
      business_id: "business-b", user_id: "owner-a", status: "draft",
      headline: "Notre four est ouvert", description: "Aide à la révision.",
      placement: "city", target_city: "Montréal", target_category_id: null, daily_budget_cents: 1250,
    });
    expect(fixture.selectReceipt).toHaveBeenCalledWith("id, business_id, user_id, status");

    await act(async () => { resolveReceipt(confirmed); });
    expect(host.querySelector("[role=status]")).toHaveTextContent("Brouillon enregistré");
    expect(host.querySelector("a")).toHaveAttribute("href", "/merchant/sponsored");
    expect(host).toHaveTextContent("ni publiée ni facturée");
  });

  it.each([
    ["retour vide", { data: null, error: null }],
    ["écriture refusée", { data: null, error: { message: "denied" } }],
    ["mauvaise fiche confirmée", { ...confirmed, data: { ...confirmed.data, business_id: "business-a" } }],
  ])("ne confirme pas si la réponse est un %s et garde les saisies", async (_label, response) => {
    fixture.receipt.mockResolvedValue(response);
    await openReview();
    await click("Enregistrer le brouillon");

    expect(host.querySelector("[role=alert]")).toHaveTextContent("Impossible de confirmer l’enregistrement.");
    expect(host).toHaveTextContent("Pain au levain.");
    expect(host).not.toHaveTextContent("Brouillon enregistré");
    expect(button("Enregistrer le brouillon")).toBeEnabled();
  });

  it("refuse une session qui a changé avant l’insertion", async () => {
    fixture.getUser.mockResolvedValue({ data: { user: { id: "owner-b" } }, error: null });
    await openReview();
    await click("Enregistrer le brouillon");
    expect(host.querySelector("[role=alert]")).toHaveTextContent("Impossible de confirmer");
    expect(fixture.insert).not.toHaveBeenCalled();
  });

  it("n’ouvre pas le brouillon pour une fiche absente des résultats propriétaires", async () => {
    fixture.load.mockResolvedValue({ data: [], error: null });
    await open();
    expect(host).toHaveTextContent("une fiche d’entreprise à votre nom");
    expect(host.querySelector("form")).toBeNull();
    expect(fixture.insert).not.toHaveBeenCalled();
  });

  it("refuse un budget invalide sans effacer le titre ni appeler la base", async () => {
    await open();
    await fill("ad-headline", "Texte confirmé");
    await click("Suivant");
    await fill("ad-budget", "-1");
    await click("Suivant");
    expect(host.querySelector("[role=alert]")).toHaveTextContent("budget positif");
    expect(fixture.insert).not.toHaveBeenCalled();
    await click("Précédent");
    expect(host.querySelector("#ad-headline")).toHaveValue("Texte confirmé");
  });
});
