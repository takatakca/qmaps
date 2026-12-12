import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MerchantOnboarding from "@/pages/MerchantOnboarding";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(), toast: vi.fn(), refreshRoles: vi.fn(async () => {}),
  owner: { id: "proprietaire-de-recette", email: "pro@example.test", user_metadata: {} },
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: fake.owner, loading: false, refreshRoles: fake.refreshRoles }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/hooks/useAllCategories", () => ({
  useAllCategories: () => ({ categories: [{ id: "cat-1", name: "Marchés", slug: "marches", parent_id: null }], loading: false }),
}));
vi.mock("@/components/media/BusinessMediaUploader", () => ({ default: () => null }));
vi.mock("@/components/auth/PhoneOtpVerification", () => ({ default: () => null }));
vi.mock("@/components/business/AddressAutocomplete", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://example.invalid", "clé-dexemple", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const draft = {
  id: "commerce-de-recette", owner_user_id: fake.owner.id, is_active: false, name: "Marché de recette",
  description: "Démo locale", address: "12 rue de recette", city: "Montréal", country: "CA",
};
let host: HTMLDivElement;
let root: Root;
let categoryRead: () => Response | Promise<Response>;
let receipt: () => Response | Promise<Response>;
let categoryReads: number;
let writes: { method: string; url: URL }[];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  categoryReads = 0;
  writes = [];
  categoryRead = () => Response.json([{ category_id: "cat-1" }]);
  receipt = () => Response.json({ id: draft.id, is_active: true });
  fake.toast.mockReset();
  fake.refreshRoles.mockClear();
  fake.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    const method = String(options.method);
    if (url.pathname === "/rest/v1/businesses" && method === "GET") return Response.json([draft]);
    if (url.pathname === "/rest/v1/business_categories" && method === "GET") {
      expect(url.searchParams.get("business_id")).toBe("eq." + draft.id);
      categoryReads++;
      return categoryReads === 1 ? Response.json([{ category_id: "cat-1" }]) : categoryRead();
    }
    writes.push({ method, url });
    if (url.pathname === "/rest/v1/user_roles") return new Response(null, { status: 201 });
    if (url.pathname === "/rest/v1/businesses" && method === "PATCH") return receipt();
    throw new Error("Unexpected operation from local merchant test");
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const button = (name: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === name);
async function openReview() {
  await act(async () => root.render(<MemoryRouter initialEntries={["/merchant/onboarding"]}
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <Routes>
      <Route path="/merchant/onboarding" element={<MerchantOnboarding />} />
      <Route path="/merchant" element={<p>Tableau de bord professionnel</p>} />
    </Routes>
  </MemoryRouter>));
  await vi.waitFor(() => expect(host).toHaveTextContent("Photos & logo"));
  await act(async () => button("Continuer")?.click());
  await vi.waitFor(() => expect(host).toHaveTextContent("Révision & publication"));
}

it("retains the last review after a categories read outage so the owner can retry once", async () => {
  categoryRead = () => Response.json({ message: "Service indisponible" }, { status: 503 });
  await openReview();
  await act(async () => button("Publier mon profil")?.click());
  expect(host).toHaveTextContent("Révision & publication");
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de vérifier les catégories enregistrées.");
  expect(writes).toEqual([]);
  categoryRead = () => Response.json([{ category_id: "cat-1" }]);
  await act(async () => button("Publier mon profil")?.click());
  await vi.waitFor(() => expect(host).toHaveTextContent("Tableau de bord professionnel"));
  const patch = writes.find(write => write.method === "PATCH")?.url;
  expect(patch?.searchParams.get("id")).toBe("eq." + draft.id);
  expect(patch?.searchParams.get("owner_user_id")).toBe("eq." + fake.owner.id);
  expect(patch?.searchParams.get("select")).toBe("id,is_active");
});

it("goes back to categories only after a confirmed empty selection, without writing", async () => {
  categoryRead = () => Response.json([]);
  await openReview();
  await act(async () => button("Publier mon profil")?.click());
  await vi.waitFor(() => expect(host).toHaveTextContent("Catégories & services"));
  expect(writes).toEqual([]);
});

it.each([
  { id: "autre-commerce", is_active: true },
  { id: draft.id, is_active: false },
  { id: draft.id },
])("does not report published or leave review on a non-confirming receipt %j", async value => {
  receipt = () => Response.json(value);
  await openReview();
  await act(async () => button("Publier mon profil")?.click());
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Publication non confirmée."));
  expect(host).toHaveTextContent("Révision & publication");
  expect(fake.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Profil publié!" }));
  expect(writes.filter(write => write.method === "PATCH")).toHaveLength(1);
});

it("only runs one activation for two immediate confirmations", async () => {
  let complete!: (response: Response) => void;
  const validation = new Promise<Response>(resolve => { complete = resolve; });
  categoryRead = () => validation.then(response => response.clone());
  await openReview();
  await act(async () => {
    const confirm = button("Publier mon profil")!;
    confirm.click();
    confirm.click();
  });
  await act(async () => complete(Response.json([{ category_id: "cat-1" }])));
  await vi.waitFor(() => expect(host).toHaveTextContent("Tableau de bord professionnel"));
  expect(categoryReads).toBe(2);
  expect(writes.filter(write => write.method === "PATCH")).toHaveLength(1);
});
