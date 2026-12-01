import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useSearchParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NewMessage from "@/pages/NewMessage";
import { clientAuthDestination } from "@/lib/clientAuthDestination";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(), createConversation: vi.fn(), user: { id: "client-a" } as { id: string } | null, authLoading: false,
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.user, loading: fake.authLoading }) }));
vi.mock("@/hooks/useConversations", () => ({ useConversations: () => ({ createConversation: fake.createConversation }) }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://recette.invalid", "factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const first = { id: "profil-c", display_name: "Alain de recette" };
const last = { id: "profil-z", display_name: "Zoé de recette" };
const other = { id: "profil-d", display_name: "Compte B : autre liste" };
let refused: boolean;
let searchGate: Promise<void> | undefined;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.user = { id: "client-a" };
  fake.authLoading = false;
  refused = false;
  searchGate = undefined;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fake.createConversation.mockReset().mockResolvedValue("fil-de-recette");
  fake.fetch.mockReset().mockImplementation(async (source: string, options: RequestInit) => {
    const url = new URL(source);
    expect(url.pathname).toBe("/rest/v1/profiles");
    expect(options.method).toBe("GET");
    const filter = url.searchParams.get("display_name");
    const viewer = url.searchParams.get("id");
    if (filter && viewer === "neq.client-a") await searchGate;
    if (refused) return Response.json({ message: "Lecture indisponible" }, { status: 503 });
    if (viewer === "neq.client-b") return Response.json([other]);
    return Response.json(filter?.includes("Zoé") ? [last] : filter ? [] : [first]);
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
    <MemoryRouter initialEntries={["/messages/new"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/messages/new" element={<NewMessage />} />
        <Route path="/auth" element={<SignIn />} />
        <Route path="/messages/:id" element={<p>Fil confirmé</p>} />
      </Routes>
    </MemoryRouter>,
  ));
}
const button = (name: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim().includes(name));
async function press(name: string) {
  const item = button(name);
  expect(item, name).toBeEnabled();
  await act(async () => item!.click());
}
async function find(value: string) {
  const field = host.querySelector<HTMLInputElement>("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("Rechercher");
}
const lastUrl = () => new URL(fake.fetch.mock.lastCall![0]);

describe("recherche de destinataire", () => {
  it("attend la connexion sans donner une recherche vide à l’invité", async () => {
    fake.user = null;
    fake.authLoading = true;
    await render();
    expect(host).toHaveTextContent("Vérification de la connexion");
    fake.authLoading = false;
    await render();
    const link = host.querySelector<HTMLAnchorElement>('a[href="/auth?next=new-message"]');
    expect(link).toHaveTextContent("Se connecter");
    expect(host.querySelector("input")).toBeNull();
    await act(async () => link!.click());
    expect(host).toHaveTextContent("Reprendre après connexion /messages/new");
    expect(fake.fetch).not.toHaveBeenCalled();
    expect(fake.createConversation).not.toHaveBeenCalled();
  });

  it("cherche via le serveur plutôt que dans les 25 premiers profils", async () => {
    await render();
    expect(host).toHaveTextContent(first.display_name);
    await find(" Zoé ");
    expect(host).toHaveTextContent(last.display_name);
    expect(host).not.toHaveTextContent(first.display_name);
    const url = lastUrl();
    expect(url.searchParams.get("display_name")).toBe("ilike.%Zoé%");
    expect(url.searchParams.get("limit")).toBe("25");
    expect(url.searchParams.get("select")).toBe("id,display_name");
    expect(url.searchParams.get("id")).toBe("neq.client-a");
    expect(fake.createConversation).not.toHaveBeenCalled();
  });

  it("cherche les caractères spéciaux comme du texte et signale un résultat vide", async () => {
    await render();
    await find("Zo_%");
    expect(lastUrl().searchParams.get("display_name")).toBe("ilike.%Zo\\_\\%%");
    expect(host).toHaveTextContent("Aucun destinataire trouvé.");
  });

  it("un refus se distingue d’un résultat vide et relance la recherche sans mutation", async () => {
    await render();
    refused = true;
    await find("Zoé");
    expect(host).toHaveTextContent("Impossible de rechercher des destinataires.");
    expect(host).not.toHaveTextContent("Aucun destinataire trouvé.");
    refused = false;
    await press("Réessayer la recherche");
    expect(host).toHaveTextContent(last.display_name);
    expect(fake.createConversation).not.toHaveBeenCalled();
  });

  it("ignore une recherche tardive lorsque le compte change", async () => {
    let finish!: () => void;
    searchGate = new Promise<void>(resolve => { finish = resolve; });
    await render();
    await find("Zoé");
    fake.user = { id: "client-b" };
    await render();
    expect(host).toHaveTextContent(other.display_name);
    await act(async () => finish());
    expect(host).toHaveTextContent(other.display_name);
    expect(host).not.toHaveTextContent(last.display_name);
  });

  it("n’ouvre pas un fil confirmé pour l’ancien compte après le changement de session", async () => {
    let finish!: (id: string) => void;
    fake.createConversation.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await render();
    await press(first.display_name);
    fake.user = { id: "client-b" };
    await render();
    await act(async () => finish("ancien-fil"));
    expect(host).toHaveTextContent(other.display_name);
    expect(host).not.toHaveTextContent("Fil confirmé");
    expect(fake.createConversation).toHaveBeenCalledExactlyOnceWith(first.id);
  });

  it("n’ouvre pas deux fils lors de deux clics et rend la main si la création échoue", async () => {
    let fail!: (error: Error) => void;
    fake.createConversation.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
    await render();
    const recipient = button(first.display_name)!;
    await act(async () => { recipient.click(); recipient.click(); });
    expect(fake.createConversation).toHaveBeenCalledExactlyOnceWith(first.id);
    expect(recipient).toBeDisabled();
    await act(async () => fail(new Error("Non confirmé")));
    expect(host).toHaveTextContent("Impossible de confirmer l’ouverture de cette conversation.");
    expect(recipient).toBeEnabled();
    await press(first.display_name);
    expect(host).toHaveTextContent("Fil confirmé");
  });
});
