import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MerchantMore from "@/pages/MerchantMore";

const fake = vi.hoisted(() => ({
  user: { id: "merchant-a", email: "a@example.invalid" },
  from: vi.fn(), businesses: vi.fn(), profile: vi.fn(), signOut: vi.fn(), navigate: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.user, loading: false, signOut: fake.signOut }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: fake.from } }));
vi.mock("react-router-dom", () => ({ useNavigate: () => fake.navigate, Navigate: () => null }));
vi.mock("@/components/MerchantBottomNav", () => ({ default: () => null }));
vi.mock("@/components/merchant/layout/MerchantPageHeader", () => ({
  default: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

function listing(owner: string, name: string) {
  return { id: owner + "-listing", owner_user_id: owner, name, address: "Rue de recette",
    city: "Laval", avg_rating: 4, reviews_count: 2, image_url: null };
}
const a = listing("merchant-a", "Commerce A de recette");
const b = listing("merchant-b", "Commerce B de recette");
const profile = (id: string, displayName: string) => ({ id, display_name: displayName });
type BusinessReply = { data: [typeof a] | [] | null; error: { message: string } | null };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.user = { id: "merchant-a", email: "a@example.invalid" };
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fake.from.mockImplementation((table: string) => ({
    select: () => ({
      eq: (field: string, id: string) => {
        if (table === "businesses" && field === "owner_user_id") return { order: () => fake.businesses(id) };
        if (table === "profiles" && field === "id") return { maybeSingle: () => fake.profile(id) };
        throw new Error("Lecture inattendue");
      },
    }),
  }));
  fake.profile.mockResolvedValue({ data: profile("merchant-a", "Marchand A"), error: null });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function open() {
  await act(async () => root.render(<MerchantMore />));
}

describe("lectures du menu marchand", () => {
  it("ne confond pas une lecture indisponible avec l’absence de fiche et peut relire le même compte", async () => {
    fake.businesses.mockResolvedValueOnce({ data: null, error: { message: "Service indisponible" } })
      .mockResolvedValueOnce({ data: [a], error: null });
    await open();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger votre commerce.");
    expect(host).toHaveTextContent("Facturation");
    expect(host).toHaveTextContent("Se déconnecter (Marchand A)");
    const retry = [...host.querySelectorAll("button")].find(node => node.textContent === "Réessayer");
    expect(retry).toBeEnabled();
    await act(async () => retry!.click());
    expect(host).toHaveTextContent(a.name);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(fake.businesses.mock.calls).toEqual([["merchant-a"], ["merchant-a"]]);
  });

  it("ne remplace pas le commerce et le profil actifs avec une réponse retardée de l’autre compte", async () => {
    let releaseOld!: (reply: BusinessReply) => void;
    fake.businesses.mockImplementation((id: string) => id === "merchant-a"
      ? new Promise<BusinessReply>(resolve => { releaseOld = resolve; })
      : Promise.resolve({ data: [b], error: null }));
    fake.profile.mockImplementation((id: string) => Promise.resolve({
      data: profile(id, id === "merchant-a" ? "Marchand A" : "Marchand B"), error: null,
    }));
    await open();
    fake.user = { id: "merchant-b", email: "b@example.invalid" };
    await open();
    expect(host).toHaveTextContent(b.name);
    expect(host).toHaveTextContent("Se déconnecter (Marchand B)");
    await act(async () => releaseOld({ data: [a], error: null }));
    expect(host).toHaveTextContent(b.name);
    expect(host).toHaveTextContent("Se déconnecter (Marchand B)");
    expect(host).not.toHaveTextContent(a.name);
    expect(host).not.toHaveTextContent("Se déconnecter (Marchand A)");
  });

  it("garde le commerce confirmé si seule la lecture du profil échoue", async () => {
    fake.businesses.mockResolvedValue({ data: [a], error: null });
    fake.profile.mockResolvedValueOnce({ data: null, error: { message: "Profil indisponible" } });
    await open();
    expect(host).toHaveTextContent(a.name);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger votre profil.");
    expect(host).toHaveTextContent("Se déconnecter (a)");
  });
});
