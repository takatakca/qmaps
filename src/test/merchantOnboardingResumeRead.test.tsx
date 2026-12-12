import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MerchantOnboarding from "@/pages/MerchantOnboarding";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(), toast: vi.fn(), refreshRoles: vi.fn(async () => {}),
  owner: { id: "795a8e10-0000-4000-8000-000000000001", email: "pro@example.test", user_metadata: {} },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: fake.owner, loading: false, refreshRoles: fake.refreshRoles }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/hooks/useAllCategories", () => ({
  useAllCategories: () => ({
    categories: [
      { id: "795a8e10-0000-4000-8000-000000000031", name: "Marchés", slug: "marches", parent_id: null },
      { id: "795a8e10-0000-4000-8000-000000000032", name: "Épiceries", slug: "epiceries", parent_id: null },
    ],
    loading: false,
  }),
}));
vi.mock("@/components/media/BusinessMediaUploader", () => ({ default: () => null }));
vi.mock("@/components/auth/PhoneOtpVerification", async () => {
  const { useState } = await import("react");
  return { default: function PhoneVerification({ initialPhone, verified }: { initialPhone: string; verified: boolean }) {
    const [phone] = useState(initialPhone);
    return verified ? <output aria-label="Téléphone vérifié de recette">{phone}</output> : null;
  } };
});
vi.mock("@/components/business/AddressAutocomplete", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const draft = {
  id: "795a8e10-0000-4000-8000-000000000010", owner_user_id: fake.owner.id, is_active: false,
  name: "Marché du brouillon", description: "Description sauvegardée", address: "12 rue de Recette",
  city: "Montréal", region: "QC", postal_code: "H2X 1Y4", country: "CA",
  phone: "+15145550100", website: "https://commerce.example.test", hours: "Lundi 9 h",
  latitude: 45.5, longitude: -73.5,
};
const firstOwner = { ...fake.owner };
const secondOwner = { id: "795a8e10-0000-4000-8000-000000000002", email: "another@example.test", user_metadata: {} };
const categories = ["795a8e10-0000-4000-8000-000000000031", "795a8e10-0000-4000-8000-000000000032"];
const errorText = "Impossible de reprendre la configuration de votre commerce.";
const retryText = "Relire votre configuration";
const fakeFailure = () => Response.json({ message: "Lecture momentanément indisponible" }, { status: 503 });
let businessRead: () => Response | Promise<Response>;
let categoryRead: () => Response | Promise<Response>;
let profileRead: () => Response | Promise<Response>;
let reads: string[];
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fake.owner = firstOwner;
  businessRead = () => Response.json([draft]);
  categoryRead = () => Response.json(categories.map(category_id => ({ category_id })));
  profileRead = () => Response.json([]);
  reads = [];
  fake.toast.mockReset();
  fake.refreshRoles.mockClear();
  fake.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    expect(url.origin).toBe("https://test.invalid");
    expect(options.method).toBe("GET");
    const route = url.pathname.replace("/rest/v1/", "");
    reads.push(route);
    if (route === "businesses") {
      expect(url.searchParams.get("owner_user_id")).toBe("eq." + fake.owner.id);
      return businessRead();
    }
    if (route === "business_categories") {
      expect(url.searchParams.get("business_id")).toBe("eq." + draft.id);
      return categoryRead();
    }
    if (route === "profiles") {
      expect(url.searchParams.get("id")).toBe("eq." + fake.owner.id);
      return profileRead();
    }
    throw new Error("Unexpected request in the local onboarding fixture");
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(<MemoryRouter initialEntries={["/merchant/onboarding"]}
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <Routes>
      <Route path="/merchant/onboarding" element={<MerchantOnboarding />} />
      <Route path="/merchant" element={<p>Tableau de bord professionnel</p>} />
    </Routes>
  </MemoryRouter>));
}

const button = (label: string) => [...host.querySelectorAll("button")].find(element => element.textContent?.trim() === label);
const heading = () => host.querySelector("h1");
const methods = () => fake.fetch.mock.calls.map(([, options]) => (options as RequestInit).method);

async function expectSavedDraftRestored() {
  await vi.waitFor(() => expect(heading()).toHaveTextContent("Photos & logo"));
  await act(async () => button("Continuer")!.click());
  await vi.waitFor(() => expect(heading()).toHaveTextContent("Révision & publication"));
  expect(host).toHaveTextContent(draft.name);
  expect(host).toHaveTextContent(draft.address);
  expect(host).toHaveTextContent(draft.phone);
  expect(host).toHaveTextContent("Marchés, Épiceries");
  expect(methods().every(method => method === "GET")).toBe(true);
}

it.each(["businesses", "business_categories"] as const)("preserves the existing draft when the %s read fails and recovers it by reading again", async route => {
  if (route === "businesses") businessRead = fakeFailure;
  else categoryRead = fakeFailure;
  await render();
  await vi.waitFor(() => expect(host).not.toHaveTextContent("Chargement..."));
  expect(host.querySelector('[role="alert"]')).toHaveTextContent(errorText);
  expect(host).not.toHaveTextContent("Compte & vérification");
  expect(host).not.toHaveTextContent("Catégories & services");
  expect(button("Continuer")).toBeUndefined();
  expect(button("Publier mon profil")).toBeUndefined();
  expect(reads).toEqual(route === "businesses" ? ["businesses"] : ["businesses", "business_categories"]);
  expect(methods().every(method => method === "GET")).toBe(true);
  if (route === "businesses") businessRead = () => Response.json([draft]);
  else categoryRead = () => Response.json(categories.map(category_id => ({ category_id })));
  await act(async () => button(retryText)!.click());
  await expectSavedDraftRestored();
  expect(reads).not.toContain("profiles");
});

it("opens step one after receiving a valid empty owned-business list", async () => {
  businessRead = () => Response.json([]);
  await render();
  await vi.waitFor(() => expect(heading()).toHaveTextContent("Compte & vérification"));
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(reads).toEqual(["businesses", "profiles"]);
  expect(methods()).toEqual(["GET", "GET"]);
});

it("opens the merchant dashboard after retry confirms an active business", async () => {
  businessRead = fakeFailure;
  await render();
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent(errorText));
  businessRead = () => Response.json([{ ...draft, is_active: true }]);
  await act(async () => button(retryText)!.click());
  await vi.waitFor(() => expect(host).toHaveTextContent("Tableau de bord professionnel"));
  expect(reads).toEqual(["businesses", "businesses"]);
  expect(methods()).toEqual(["GET", "GET"]);
  expect(fake.refreshRoles).not.toHaveBeenCalled();
});

it.each(["verified", "unavailable"] as const)("waits for optional phone prefill before creating the form (%s)", async profile => {
  let finishProfile!: (response: Response) => void;
  const delayed = new Promise<Response>(resolve => { finishProfile = resolve; });
  businessRead = () => Response.json([]);
  profileRead = () => delayed;
  await render();
  await vi.waitFor(() => expect(reads).toEqual(["businesses", "profiles"]));
  expect(heading()).toBeNull();
  await act(async () => finishProfile(profile === "verified"
    ? Response.json([{ phone: draft.phone, phone_verified_at: "2026-12-01T10:00:00Z" }]) : fakeFailure()));
  expect(heading()).toHaveTextContent("Compte & vérification");
  expect(button("Continuer")).toBeEnabled();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  const verifiedPhone = host.querySelector('[aria-label="Téléphone vérifié de recette"]');
  if (profile === "verified") expect(verifiedPhone).toHaveTextContent(draft.phone);
  else expect(verifiedPhone).toBeNull();
  expect(methods()).toEqual(["GET", "GET"]);
});

it("offers category selection for an existing draft only after a valid empty category read", async () => {
  categoryRead = () => Response.json([]);
  await render();
  await vi.waitFor(() => expect(heading()).toHaveTextContent("Catégories & services"));
  expect(host).toHaveTextContent("0/5 sélectionnées");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(reads).toEqual(["businesses", "business_categories"]);
  expect(methods()).toEqual(["GET", "GET"]);
});

it("clears a draft when the account changes while its category read is still running", async () => {
  let finishCategories!: (response: Response) => void;
  const delayed = new Promise<Response>(resolve => { finishCategories = resolve; });
  categoryRead = () => delayed;
  businessRead = () => Response.json(fake.owner.id === firstOwner.id ? [draft] : []);
  await render();
  await vi.waitFor(() => expect(reads).toEqual(["businesses", "business_categories"]));
  fake.owner = secondOwner;
  await render();
  await vi.waitFor(() => expect(heading()).toHaveTextContent("Compte & vérification"));
  await act(async () => finishCategories(Response.json(categories.map(category_id => ({ category_id })))));
  await act(async () => button("Continuer")!.click());
  expect(heading()).toHaveTextContent("Informations de l'entreprise");
  expect(host.querySelector('input[placeholder="Ex: Café Montréal"]')).toHaveValue("");
  expect(host.querySelector("textarea")).toHaveValue("");
  expect(reads).toEqual(["businesses", "business_categories", "businesses", "profiles"]);
  expect(methods()).toEqual(["GET", "GET", "GET", "GET"]);
});
