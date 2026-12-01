import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MerchantHighlights from "@/pages/MerchantHighlights";

const fake = vi.hoisted(() => ({ fetch: vi.fn(), owner: { id: "marchand-de-recette" } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.owner }) }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://test.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const original = "https://images.invalid/logo-actuel.png";
const edited = "https://images.invalid/logo-revise.png";
const business = { id: "fiche-de-recette", name: "Commerce de recette", is_active: true };
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;
let reply: "missing" | "old-fields" | "exact";
let hold: Promise<void> | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  reply = "exact";
  hold = undefined;
  let stored = { id: business.id, logo_url: original, profile_highlights: ["family"] };
  fake.fetch.mockReset().mockImplementation(async (input: string, options: RequestInit) => {
    const url = new URL(input);
    expect(url.pathname).toBe("/rest/v1/businesses");
    expect(url.searchParams.get("owner_user_id")).toBe("eq." + fake.owner.id);
    if (options.method === "GET") {
      return Response.json(url.searchParams.has("id") ? stored : [business]);
    }
    expect(options.method).toBe("PATCH");
    expect(url.searchParams.get("id")).toBe("eq." + business.id);
    const update = JSON.parse(String(options.body));
    await hold;
    if (reply === "missing") return new Response(null, { status: 204 });
    if (reply === "exact") stored = { ...stored, ...update };
    return Response.json(stored);
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
  vi.unstubAllGlobals();
});

const logo = () => host.querySelector<HTMLInputElement>('input[type="url"]');
const submit = () => host.querySelector<HTMLButtonElement>("form button");
async function waitUntil(predicate: () => boolean) {
  for (let i = 0; i < 60 && !predicate(); i++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
  }
  expect(predicate()).toBe(true);
}
async function open() {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <MerchantHighlights />
    </MemoryRouter>
  </QueryClientProvider>));
  await waitUntil(() => logo()?.value === original);
}
async function editLogo() {
  await act(async () => {
    const input = logo()!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, edited);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("garde le texte intact en rendant le champ logo non modifiable pendant l’écriture", async () => {
  let release: () => void;
  hold = new Promise<void>(resolve => { release = resolve; });
  await open();
  await editLogo();
  await act(async () => submit()?.click());
  try {
    await waitUntil(() => !!submit()?.disabled);
    expect(logo()).toBeDisabled();
    expect(logo()).toHaveValue(edited);
  } finally {
    await act(async () => release());
  }
});

it.each(["missing", "old-fields"] as const)("refuse un reçu sans les valeurs sauvegardées (%s)", async response => {
  reply = response;
  await open();
  await editLogo();
  await act(async () => submit()?.click());
  await waitUntil(() => !!host.querySelector('[role="alert"], [role="status"]'));
  expect(host).not.toHaveTextContent("Profil enregistré.");
  expect(host.querySelector('[role="alert"]')).toHaveTextContent("Votre saisie est conservée.");
  expect(logo()).toHaveValue(edited);
  expect(submit()).not.toBeDisabled();
});

it("affiche le profil confirmé avec les valeurs retournées par le serveur", async () => {
  await open();
  await editLogo();
  const localOwnership = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1];
  await act(async () => localOwnership.click());
  await act(async () => submit()?.click());
  await waitUntil(() => !!host.querySelector('[role="status"]'));
  expect(host.querySelector('[role="status"]')).toHaveTextContent("Profil enregistré.");
  expect(logo()).toHaveValue(edited);
  expect(localOwnership).toBeChecked();
  const changes = fake.fetch.mock.calls.filter(([, options]) => options.method === "PATCH");
  expect(changes).toHaveLength(1);
  expect(JSON.parse(String(changes[0][1].body))).toEqual({ logo_url: edited, profile_highlights: ["family", "local"] });
});
