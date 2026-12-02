import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useSearchParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AddBusiness from "@/pages/AddBusiness";
import MerchantMore from "@/pages/MerchantMore";
import { getSavedMerchantBusinessId, saveMerchantBusinessId } from "@/lib/merchantSelection";
import { clientAuthDestination } from "@/lib/clientAuthDestination";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(), toast: vi.fn(), user: { id: "client-a" } as { id: string } | null, authLoading: false,
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.user, loading: fake.authLoading }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/MerchantBottomNav", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://recette.invalid", "factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

type Submission = {
  id: string; name: string; address: string; city: string; owner_user_id: string | null; is_claimed: boolean;
};
const details = { name: "Café de recette", address: "180 rue de recette", city: "Gatineau" };
let submissions: Submission[];
let rows: Submission[];
let save: boolean;
let refuseNameSearch: boolean;
let response: ((row: Submission) => Response) | undefined;
let gate: Promise<void> | undefined;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  sessionStorage.clear();
  fake.user = { id: "client-a" };
  fake.authLoading = false;
  fake.toast.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  submissions = [];
  rows = [];
  save = false;
  refuseNameSearch = false;
  response = undefined;
  gate = undefined;
  fake.fetch.mockReset().mockImplementation(async (source: string, options: RequestInit) => {
    const url = new URL(source);
    if (url.pathname === "/rest/v1/profiles" && options.method === "GET") return Response.json([]);
    expect(url.pathname).toBe("/rest/v1/businesses");
    if (url.searchParams.get("owner_user_id") === "eq.client-a" && options.method === "GET") {
      return Response.json([{ id: "ancienne-fiche", name: "Commerce actuel", avg_rating: 0, reviews_count: 0,
        address: "12 rue Premier", city: "Gatineau", owner_user_id: "client-a", is_claimed: true }]);
    }
    if (options.method === "GET") {
      const id = url.searchParams.get("id")?.slice(3);
      return id ? Response.json(rows.filter(row => row.id === id)) : refuseNameSearch
        ? Response.json({ message: "Indisponible" }, { status: 503 }) : Response.json([]);
    }
    expect(options.method).toBe("POST");
    const row = JSON.parse(String(options.body)) as Submission;
    submissions.push(row);
    await gate;
    if (save) rows.push(row);
    return response?.(row) ?? Response.json([row], { status: 201 });
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

function SignIn() {
  const [params] = useSearchParams();
  return <p>Reprendre après connexion {clientAuthDestination(params.get("next"))}</p>;
}
async function render(entry = "/add-business") {
  await act(async () => root.render(
    <MemoryRouter initialEntries={[entry]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/merchant/more" element={<MerchantMore />} />
        <Route path="/merchant/business-info" element={<p>Modifier un emplacement existant</p>} />
        <Route path="/add-business" element={<AddBusiness />} />
        <Route path="/auth" element={<SignIn />} />
        <Route path="/" element={<p>Accueil vérifié</p>} />
        <Route path="/merchant" element={<p>Espace marchand vérifié</p>} />
      </Routes>
    </MemoryRouter>,
  ));
}
const button = (label: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim().includes(label));
const field = (label: string) => host.querySelector<HTMLInputElement>('input[placeholder="' + label + '"]');
const writes = () => fake.fetch.mock.calls.map(([, options]) => options.method);
async function press(label: string) {
  const action = button(label);
  expect(action, label).toBeEnabled();
  await act(async () => action!.click());
}
async function fill(label: string, value: string) {
  const input = field(label);
  expect(input, label).toBeEnabled();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function completeDraft(owner = false) {
  await press(owner ? "Je suis propriétaire ou gestionnaire" : "Je suis un client");
  await press("Commerce introuvable?");
  await fill("Nom du commerce *", details.name);
  await fill("Adresse *", details.address);
  await fill("Ville * (Québec)", details.city);
}
async function draft(owner = false) {
  await render();
  await completeDraft(owner);
}

describe("confirmation de la création de fiche classique", () => {
  it("attend la session puis reprend le même parcours invité", async () => {
    fake.user = null;
    fake.authLoading = true;
    await render();
    expect(host).toHaveTextContent("Vérification de la connexion");
    fake.authLoading = false;
    await render();
    await press("Se connecter");
    expect(host).toHaveTextContent("Reprendre après connexion /add-business");
    expect(fake.fetch).not.toHaveBeenCalled();
  });

  it.each([
    { label: "vide", reply: () => new Response(null, { status: 204 }) },
    { label: "pour un autre commerce", reply: (row: Submission) => Response.json([{ ...row, id: "autre-id" }]) },
    { label: "avec un autre propriétaire", reply: (row: Submission) => Response.json([{ ...row, owner_user_id: "autre-compte" }]) },
  ])("conserve la saisie si le reçu est $label et ne confirme qu’en lecture", async ({ reply }) => {
    response = reply;
    save = true;
    await draft();
    await press("Ajouter le commerce");
    expect(host).not.toHaveTextContent("Accueil vérifié");
    expect(field("Nom du commerce *")).toHaveValue(details.name);
    expect(button("Ajouter le commerce")).toBeDisabled();
    expect(fake.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Commerce ajouté!" }));
    await press("Vérifier l’ajout");
    expect(host).toHaveTextContent("Accueil vérifié");
    expect(writes()).toEqual(["POST", "GET"]);
    const reread = new URL(fake.fetch.mock.lastCall![0]);
    expect(reread.searchParams.get("id")).toBe("eq." + submissions[0].id);
  });

  it("attend un reçu unique pour l’ajout propriétaire, sans le présenter comme vérifié", async () => {
    saveMerchantBusinessId("client-a", "ancienne-fiche");
    let finish!: () => void;
    gate = new Promise<void>(resolve => { finish = resolve; });
    await draft(true);
    const action = button("Ajouter le commerce")!;
    await act(async () => { action.click(); action.click(); });
    expect(submissions).toHaveLength(1);
    expect(submissions[0]).toMatchObject({ ...details, owner_user_id: "client-a", is_claimed: false });
    expect(submissions[0].id).toMatch(/^[a-f0-9-]{36}$/i);
    expect(getSavedMerchantBusinessId("client-a")).toBe("ancienne-fiche");
    await act(async () => finish());
    expect(host).toHaveTextContent("Espace marchand vérifié");
    expect(getSavedMerchantBusinessId("client-a")).toBe(submissions[0].id);
    expect(submissions).toHaveLength(1);
  });

  it("ouvre le formulaire de création depuis Ajouter des emplacements pour un marchand existant", async () => {
    saveMerchantBusinessId("client-a", "ancienne-fiche");
    await render("/merchant/more");
    expect(host).toHaveTextContent("Commerce actuel");
    await press("Ajouter des emplacements");
    expect(host).toHaveTextContent("Quel est votre lien avec ce commerce?");
    expect(host).not.toHaveTextContent("Modifier un emplacement existant");
    expect(writes().every(method => method === "GET")).toBe(true);
    await completeDraft(true);
    await press("Ajouter le commerce");
    expect(host).toHaveTextContent("Espace marchand vérifié");
    expect(submissions).toHaveLength(1);
    expect(submissions[0]).toMatchObject({ ...details, owner_user_id: "client-a", is_claimed: false });
    expect(getSavedMerchantBusinessId("client-a")).toBe(submissions[0].id);
  });

  it("garde l’ancien emplacement jusqu’à la relecture du reçu propriétaire exact", async () => {
    saveMerchantBusinessId("client-a", "ancienne-fiche");
    saveMerchantBusinessId("client-b", "autre-fiche");
    response = () => new Response(null, { status: 204 });
    save = true;
    await draft(true);
    await press("Ajouter le commerce");
    expect(getSavedMerchantBusinessId("client-a")).toBe("ancienne-fiche");
    await press("Vérifier l’ajout");
    expect(getSavedMerchantBusinessId("client-a")).toBe(submissions[0].id);
    expect(getSavedMerchantBusinessId("client-b")).toBe("autre-fiche");
    expect(writes()).toEqual(["POST", "GET"]);
  });

  it("ne navigue pas et ne confirme pas un reçu tardif sous un autre compte", async () => {
    let finish!: () => void;
    gate = new Promise<void>(resolve => { finish = resolve; });
    await draft(true);
    await press("Ajouter le commerce");
    fake.user = { id: "client-b" };
    await render();
    expect(host).toHaveTextContent("Quel est votre lien avec ce commerce?");
    await act(async () => finish());
    expect(host).not.toHaveTextContent("Espace marchand vérifié");
    expect(fake.toast).not.toHaveBeenCalled();
    expect(getSavedMerchantBusinessId("client-a")).toBeNull();
    expect(getSavedMerchantBusinessId("client-b")).toBeNull();
    expect(submissions).toHaveLength(1);
  });

  it("garde le même identifiant si un nouvel envoi volontaire suit une relecture vide", async () => {
    response = () => new Response(null, { status: 204 });
    await draft();
    await press("Ajouter le commerce");
    await press("Vérifier l’ajout");
    expect(host).toHaveTextContent("Aucune fiche correspondante n’a été trouvée.");
    expect(writes()).toEqual(["POST", "GET"]);
    expect(button("Ajouter le commerce")).toBeEnabled();
    response = undefined;
    await press("Ajouter le commerce");
    expect(submissions[0].id).toBe(submissions[1].id);
  });

  it("ne transforme pas une recherche en panne en commerce introuvable", async () => {
    await render();
    await press("Je suis un client");
    refuseNameSearch = true;
    await fill("Chercher un commerce...", "Café");
    expect(button("Commerce introuvable?")).toBeDisabled();
    refuseNameSearch = false;
    await press("Relancer la recherche");
    expect(button("Commerce introuvable?")).toBeEnabled();
    expect(writes()).toEqual(["GET", "GET"]);
  });
});
