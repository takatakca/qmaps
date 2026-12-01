import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useSearchParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MyReviews from "@/pages/MyReviews";
import { clientAuthDestination } from "@/lib/clientAuthDestination";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(), user: { id: "client-a" } as { id: string } | null, authLoading: false,
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.user, loading: fake.authLoading }) }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://recette.invalid", "factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

type Row = {
  id: string;
  user_id: string;
  rating: number;
  body: string;
  created_at: string;
  businesses: { id: string; name: string; image_url: string | null } | null;
};
const row = (user = "client-a"): Row => ({
  id: "avis-" + user,
  user_id: user,
  rating: 4,
  body: "Avis du compte " + user,
  created_at: "2026-11-30T13:00:00Z",
  businesses: { id: "commerce-" + user, name: "Commerce " + user, image_url: null },
});
let items: Row[];
let override: Response | undefined;
let gate: Promise<void> | undefined;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.user = { id: "client-a" };
  fake.authLoading = false;
  items = [row(), row("client-b")];
  override = undefined;
  gate = undefined;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fake.fetch.mockReset().mockImplementation(async (source: string, options: RequestInit) => {
    const url = new URL(source);
    expect(url.pathname).toBe("/rest/v1/reviews");
    expect(options.method).toBe("GET");
    const owner = url.searchParams.get("user_id")?.slice(3);
    const response = override ?? Response.json(items.filter(item => item.user_id === owner));
    if (owner === "client-a") await gate;
    return response;
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function SignIn() {
  const [params] = useSearchParams();
  return <p>Reprendre après connexion {clientAuthDestination(params.get("next"))}</p>;
}

async function render() {
  await act(async () => root.render(
    <MemoryRouter initialEntries={["/my-reviews"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/my-reviews" element={<MyReviews />} />
        <Route path="/auth" element={<SignIn />} />
        <Route path="/business/:id" element={<p>Fiche ouverte</p>} />
      </Routes>
    </MemoryRouter>,
  ));
}

function button(label: string) {
  return [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
}

describe("historique des avis du compte", () => {
  it("attend la session puis propose de se connecter sans lire les avis", async () => {
    fake.user = null;
    fake.authLoading = true;
    await render();
    expect(host).toHaveTextContent("Vérification de la connexion");
    expect(fake.fetch).not.toHaveBeenCalled();
    fake.authLoading = false;
    await render();
    const link = host.querySelector<HTMLAnchorElement>('a[href="/auth?next=my-reviews"]');
    expect(link).toHaveTextContent("Se connecter");
    await act(async () => link!.click());
    expect(host).toHaveTextContent("Reprendre après connexion /my-reviews");
    expect(fake.fetch).not.toHaveBeenCalled();
  });

  it.each([
    { name: "erreur réseau", reply: () => Response.json({ message: "Indisponible" }, { status: 503 }) },
    { name: "ligne d’un autre compte", reply: () => Response.json([row("client-b")]) },
    { name: "réponse illisible", reply: () => Response.json({ items: [] }) },
  ])("rend l’historique relançable après $name et ne présente pas un faux vide", async ({ reply }) => {
    override = reply();
    await render();
    expect(host).toHaveTextContent("Impossible de charger vos avis.");
    expect(host).not.toHaveTextContent("Aucun avis");
    expect(host).not.toHaveTextContent("Avis du compte client-b");
    override = undefined;
    const retry = button("Relire mes avis");
    expect(retry).toBeEnabled();
    await act(async () => retry!.click());
    expect(host).toHaveTextContent("Avis du compte client-a");
    expect(fake.fetch.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "GET"]);
  });

  it("affiche chaque avis une fois et garde le texte quand la fiche n’est plus disponible", async () => {
    const current = row();
    items = [current, { ...current }, { ...current, id: "sans-fiche", body: "Avis sans fiche", businesses: null }];
    await render();
    expect(host.querySelectorAll("li")).toHaveLength(2);
    expect(host).toHaveTextContent("Avis sans fiche");
    expect(host).toHaveTextContent("Fiche indisponible");
    const link = host.querySelector<HTMLAnchorElement>('a[href="/business/commerce-client-a"]');
    expect(link).toHaveTextContent("Commerce client-a");
    await act(async () => link!.click());
    expect(host).toHaveTextContent("Fiche ouverte");
  });

  it("ignore une réponse du compte précédent", async () => {
    let finish!: () => void;
    gate = new Promise<void>(resolve => { finish = resolve; });
    await render();
    fake.user = { id: "client-b" };
    await render();
    expect(host).toHaveTextContent("Avis du compte client-b");
    await act(async () => finish());
    expect(host).not.toHaveTextContent("Avis du compte client-a");
    expect(host).toHaveTextContent("Avis du compte client-b");
  });

  it("annonce la liste vide seulement après un vrai succès", async () => {
    items = [];
    await render();
    expect(host).toHaveTextContent("Aucun avis");
    expect(host).not.toHaveTextContent("Impossible de charger vos avis.");
  });
});
