import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NewMessage from "@/pages/NewMessage";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(),
  createConversation: vi.fn(),
  user: { id: "client-a", handle: "client-a", roles: ["user"] } as { id: string; handle: string; roles: string[] } | null,
  authLoading: false,
}));
vi.mock("@/hooks/useOwnedAccount", () => ({
  useOwnedAccount: () => ({ user: fake.user, loading: fake.authLoading, refresh: vi.fn() }),
}));
vi.mock("@/hooks/useConversations", () => ({
  useConversations: () => ({ createConversation: fake.createConversation }),
}));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedMessagingLogin", () => ({
  default: () => <p>Connexion QMAPS indépendante</p>,
}));

const first = { id: "profile-c", display_name: "Alain de recette", avatar_url: null };
const last = { id: "profile-z", display_name: "Zoé de recette", avatar_url: null };
const other = { id: "profile-d", display_name: "Compte B : autre liste", avatar_url: null };
let refused: boolean;
let searchGate: Promise<void> | undefined;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.user = { id: "client-a", handle: "client-a", roles: ["user"] };
  fake.authLoading = false;
  refused = false;
  searchGate = undefined;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fake.createConversation.mockReset().mockResolvedValue("fil-de-recette");
  fake.fetch.mockReset().mockImplementation(async (source: string, options: RequestInit) => {
    const url = new URL(source, "https://qmaps.invalid");
    expect(url.pathname).toBe("/api/v1/browser/me/message-recipients");
    expect(options.method ?? "GET").toBe("GET");
    expect(options.credentials).toBe("same-origin");
    expect(options.cache).toBe("no-store");
    const account = url.searchParams.get("account");
    const term = url.searchParams.get("q") ?? "";
    expect(account).toBeTruthy();
    if (term.trim().length < 2) return Response.json([]);
    if (searchGate && account === "client-a") await searchGate;
    if (refused) return Response.json({ error: "Lecture indisponible" }, { status: 503 });
    if (account === "client-b") return Response.json([other]);
    if (term.includes("Zoé")) return Response.json([last]);
    if (term.includes("Alain")) return Response.json([first]);
    return Response.json([]);
  });
  vi.stubGlobal("fetch", fake.fetch);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(
    <MemoryRouter initialEntries={["/messages/new"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/messages/new" element={<NewMessage />} />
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
const lastUrl = () => new URL(fake.fetch.mock.lastCall![0], "https://qmaps.invalid");

describe("recherche de destinataire QMAPS indépendante", () => {
  it("attend la session QMAPS sans lancer de recherche pour un invité", async () => {
    fake.user = null;
    fake.authLoading = true;
    await render();
    expect(host).toHaveTextContent("Vérification de la connexion");
    fake.authLoading = false;
    await render();
    expect(host).toHaveTextContent("Connexion QMAPS indépendante");
    expect(host.querySelector("input")).toBeNull();
    expect(fake.fetch).not.toHaveBeenCalled();
    expect(fake.createConversation).not.toHaveBeenCalled();
  });

  it("n’énumère aucun compte avant deux caractères puis recherche par l’API", async () => {
    await render();
    expect(host).toHaveTextContent("Saisissez au moins deux caractères");
    expect(fake.fetch).not.toHaveBeenCalled();
    await find(" Zoé ");
    expect(host).toHaveTextContent(last.display_name);
    expect(host).not.toHaveTextContent(first.display_name);
    const url = lastUrl();
    expect(url.searchParams.get("q")).toBe("Zoé");
    expect(url.searchParams.get("account")).toBe("client-a");
    expect(fake.createConversation).not.toHaveBeenCalled();
  });

  it("transmet les caractères spéciaux comme texte et signale un résultat vide", async () => {
    await render();
    await find("Zo_%");
    expect(lastUrl().searchParams.get("q")).toBe("Zo_%");
    expect(host).toHaveTextContent("Aucun destinataire trouvé.");
  });

  it("distingue un refus d’un résultat vide et relance la même recherche", async () => {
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
    fake.user = { id: "client-b", handle: "client-b", roles: ["user"] };
    await render();
    await find("Compte");
    expect(host).toHaveTextContent(other.display_name);
    await act(async () => finish());
    expect(host).toHaveTextContent(other.display_name);
    expect(host).not.toHaveTextContent(last.display_name);
  });

  it("n’ouvre pas un fil confirmé pour l’ancien compte après le changement de session", async () => {
    let finish!: (id: string) => void;
    fake.createConversation.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await render();
    await find("Alain");
    await press(first.display_name);
    fake.user = { id: "client-b", handle: "client-b", roles: ["user"] };
    await render();
    await find("Compte");
    await act(async () => finish("ancien-fil"));
    expect(host).toHaveTextContent(other.display_name);
    expect(host).not.toHaveTextContent("Fil confirmé");
    expect(fake.createConversation).toHaveBeenCalledExactlyOnceWith(first.id);
  });

  it("n’ouvre pas deux fils lors de deux clics et rend la main si la création échoue", async () => {
    let fail!: (error: Error) => void;
    fake.createConversation.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
    await render();
    await find("Alain");
    const recipient = button(first.display_name)!;
    await act(async () => { recipient.click(); recipient.click(); });
    expect(fake.createConversation).toHaveBeenCalledExactlyOnceWith(first.id);
    expect(recipient).toBeDisabled();
    await act(async () => fail(new Error("Non confirmé")));
    expect(host).toHaveTextContent("Impossible de confirmer l’ouverture de cette conversation.");
    expect(button(first.display_name)).toBeEnabled();
    await press(first.display_name);
    expect(host).toHaveTextContent("Fil confirmé");
  });
});
