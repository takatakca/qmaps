import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Settings from "@/pages/Settings";
import ClearHistory from "@/pages/settings/ClearHistory";
import EmailNotifications from "@/pages/settings/EmailNotifications";
import PrivacySettings from "@/pages/settings/PrivacySettings";

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "client-confidentialite-recette" }, loading: false, signOut: vi.fn(), isMerchant: false }),
}));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: () => {
    const query = { select: () => query, eq: () => query, in: () => query, order: () => query, limit: () => query,
      abortSignal: async () => ({ data: [], error: null }) };
    return query;
  } },
}));

const title = "Paramètres de confidentialité";
const privacyRoutes = [
  ["Lire la politique de confidentialité", "/privacy", "Politique de confidentialité"],
  ["Gérer la fermeture du compte", "/settings/delete-account", "Fermeture du compte"],
  ["Consulter le soutien", "/support-policy", "Soutien QMAPS"],
] as const;
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  notifyManager.setScheduler(callback => callback());
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  cache.clear();
  notifyManager.setScheduler(callback => setTimeout(callback, 0));
  vi.unstubAllGlobals();
});

async function mount(path = "/settings") {
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={[path]} future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        <Routes>
          <Route path="/settings" element={<Settings />} />
          <Route path="/settings/clear-history" element={<ClearHistory />} />
          <Route path="/settings/email-notifications" element={<EmailNotifications />} />
          <Route path="/settings/privacy" element={<PrivacySettings />} />
          {privacyRoutes.map(([, target, heading]) => <Route key={target} path={target} element={<h1>{heading}</h1>} />)}
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  ));
}
const item = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")]
  .find(el => el.textContent?.trim() === name);
const link = (name: string) => [...host.querySelectorAll<HTMLAnchorElement>("a")]
  .find(el => (el.getAttribute("aria-label") || el.textContent?.trim()) === name);
async function click(el: HTMLElement | undefined | null) {
  expect(el).toBeInTheDocument();
  await act(async () => el!.click());
}

describe("Classic privacy settings links", () => {
  it("opens the legacy search history route without labelling it an erasure action", async () => {
    await mount();
    await click(item("Historique de recherche"));
    expect(host.querySelector("h1")).toHaveTextContent("Historique de recherche");
    expect(host).toHaveTextContent("Aucun effacement n’est proposé depuis cette page.");
  });

  it("does not offer a contact preference that silently resets when reopened from the signed-in settings", async () => {
    await mount();
    await click(item(title));
    expect(host.querySelector("h1")).toHaveTextContent(title);
    const legacyOptOut = host.querySelector<HTMLButtonElement>('[id="2-no"][role="radio"]');
    // On the affected revision the apparent opt-out works until leaving the page.
    if (legacyOptOut) {
      await click(legacyOptOut);
      expect(legacyOptOut).toHaveAttribute("aria-checked", "true");
    }
    await click(link("Retour aux paramètres") ?? host.querySelector<HTMLButtonElement>("div.sticky button"));
    await click(item(title));
    expect(host.querySelector('[id="2-yes"][role="radio"]')?.getAttribute("aria-checked")).not.toBe("true");
    expect(host.querySelector('[role="radio"], [role="switch"], input')).toBeNull();
    expect(host).toHaveTextContent("Vous ne pouvez pas modifier ces choix depuis cette page.");
    expect(host).toHaveTextContent("Le contact par les commerces");
    expect(host).not.toHaveTextContent("Vous envoyer des messages directs en réponse");
  });

  it("does not present email subscriptions that silently reactivate when the signed-in customer reopens settings", async () => {
    await mount();
    await click(item("Notifications email"));
    expect(host.querySelector("h1")).toHaveTextContent("Notifications email");
    const legacyEmailSwitch = host.querySelector<HTMLButtonElement>('[role="switch"]');
    if (legacyEmailSwitch) {
      await click(legacyEmailSwitch);
      expect(legacyEmailSwitch).toHaveAttribute("aria-checked", "false");
    }
    await click(link("Retour aux paramètres") ?? host.querySelector<HTMLButtonElement>("div.sticky button"));
    await click(item("Notifications email"));
    expect(host.querySelector('[role="switch"]')?.getAttribute("aria-checked")).not.toBe("true");
    expect(host.querySelector('[role="switch"]')).toBeNull();
    expect(host).toHaveTextContent("La gestion des notifications par courriel est indisponible dans les paramètres QMAPS.");
    const support = link("Contacter le soutien");
    expect(support).toHaveAttribute("href", "/support-policy");
    await click(support);
    expect(host.querySelector("h1")).toHaveTextContent("Soutien QMAPS");
  });

  it.each(privacyRoutes)("provides an actual destination for %s", async (name, path, heading) => {
    await mount("/settings/privacy");
    const target = link(name);
    expect(target).toHaveAttribute("href", path);
    await click(target);
    expect(host.querySelector("h1")).toHaveTextContent(heading);
  });
});
