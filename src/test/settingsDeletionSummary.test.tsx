import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Settings from "@/pages/Settings";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(), user: null as { id: string } | null, loading: false, signOut: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ ...fake, isMerchant: false }) }));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://recette.invalid", "factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

const a = "50505050-a0a0-4a0a-8a0a-505050501001";
const b = "50505050-b0b0-4b0b-8b0b-505050501002";
const row = (user_id: string, status = "pending") => ({
  id: "cec8ebda-b55d-4539-a718-191339c10439", user_id, status, requested_at: "2026-11-30T10:00:00Z",
});
const summary = "Demande de fermeture de compte active";

let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.user = { id: a };
  fake.loading = false;
  fake.fetch.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => act(callback));
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => callback());
  vi.unstubAllGlobals();
});

async function render() {
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={["/settings"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/settings" element={<Settings />} />
          <Route path="/settings/delete-account" element={<p>Formulaire de fermeture d’origine</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  ));
}

function intercept(answer: (account: string | undefined, options: RequestInit) => Response | Promise<Response>) {
  fake.fetch.mockImplementation(async (url: string, options: RequestInit) => {
    const target = new URL(url);
    expect(target.pathname).toBe("/rest/v1/account_deletion_requests");
    expect(options.method).toBe("GET");
    return answer(target.searchParams.get("user_id")?.slice(3), options);
  });
}

function button(label: string) {
  return [...host.querySelectorAll("button")].find(el => el.textContent?.trim().startsWith(label));
}

describe("identité du bandeau de fermeture dans les paramètres classiques", () => {
  it("efface immédiatement l’état du compte après déconnexion sans nouvelle lecture", async () => {
    intercept(account => Response.json(account === a ? [row(a)] : []));
    await render();
    await vi.waitFor(() => expect(host).toHaveTextContent(summary));
    expect(host).toHaveTextContent("En attente");

    fake.user = null;
    await render();
    expect(host).not.toHaveTextContent(summary);
    expect(host).not.toHaveTextContent("Soumise le");
    expect(fake.fetch).toHaveBeenCalledTimes(1);
  });

  it("annule une ancienne lecture et n’affiche pas sa réponse tardive dans un autre compte", async () => {
    let releaseA!: () => void;
    const gate = new Promise<void>(done => { releaseA = done; });
    intercept(async account => {
      if (account === a) await gate;
      return Response.json([account === a ? row(a) : row(b, "processing")]);
    });
    await render();
    await vi.waitFor(() => expect(fake.fetch).toHaveBeenCalledTimes(1));
    const initial = fake.fetch.mock.calls[0][1];
    fake.user = { id: b };
    await render();
    await vi.waitFor(() => expect(host).toHaveTextContent("En traitement"));
    await act(async () => releaseA());
    expect(host).toHaveTextContent("En traitement");
    expect(host).not.toHaveTextContent("En attente");
    expect(initial.signal?.aborted).toBe(true);
  });

  it("ne lit rien avant l’authentification et propose une relecture seule en cas de panne", async () => {
    fake.loading = true;
    let recover = false;
    intercept(() => recover ? Response.json([]) : Response.json({ message: "Indisponible" }, { status: 503 }));
    await render();
    expect(fake.fetch).not.toHaveBeenCalled();
    fake.loading = false;
    await render();
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de vérifier la demande de fermeture."));
    expect(host).not.toHaveTextContent(summary);
    recover = true;
    await act(async () => button("Relire l’état")!.click());
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toBeNull());
    expect(host).not.toHaveTextContent(summary);
    expect(fake.fetch).toHaveBeenCalledTimes(2);
    expect(fake.fetch.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it("refuse un reçu étranger puis ouvre le formulaire existant après une lecture valide", async () => {
    let matching = false;
    intercept(() => Response.json([matching ? row(a) : row(b)]));
    await render();
    await vi.waitFor(() => expect(button("Relire l’état")).toBeEnabled());
    expect(host).not.toHaveTextContent(summary);
    matching = true;
    await act(async () => button("Relire l’état")!.click());
    await vi.waitFor(() => expect(button(summary)).toBeEnabled());
    await act(async () => button(summary)!.click());
    expect(host).toHaveTextContent("Formulaire de fermeture d’origine");
  });
});
