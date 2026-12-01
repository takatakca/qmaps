import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Projects from "@/pages/Projects";

const fixture = vi.hoisted(() => ({
  user: null as { id: string } | null,
  authLoading: false,
  projects: vi.fn(),
  refresh: vi.fn(),
  categories: [
    { id: "contractors-test", slug: "contractors", name: "Entrepreneurs généraux" },
    { id: "roof-test", slug: "roofing", name: "Couvreurs" },
    { id: "hvac-test", slug: "hvac", name: "Chauffage" },
    { id: "handyman-test", slug: "handyman", name: "Homme à tout faire" },
    { id: "cleaning-test", slug: "cleaning", name: "Nettoyage" },
  ],
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fixture.user, loading: fixture.authLoading }) }));
vi.mock("@/hooks/useProjectRequests", () => ({ useProjectRequests: fixture.projects }));
vi.mock("@/hooks/useProjectCategories", () => ({
  useProjectCategories: () => ({ categories: fixture.categories }),
}));
vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/Seo", () => ({ default: () => null }));
vi.mock("@/components/projects/StartProjectSheet", () => ({
  default: ({ open, onOpenChange, defaultCategoryId }: {
    open: boolean; onOpenChange: (open: boolean) => void; defaultCategoryId?: string | null;
  }) => !open ? null : <section role="dialog">
    Démarrer un projet, catégorie {defaultCategoryId ?? "non choisie"}
    <button onClick={() => onOpenChange(false)}>Fermer</button>
  </section>,
}));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.user = null;
  fixture.authLoading = false;
  fixture.refresh.mockReset();
  fixture.projects.mockReset().mockReturnValue({
    requests: [], loading: false, error: null, refresh: fixture.refresh,
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function mount() {
  await act(async () => root.render(<MemoryRouter initialEntries={["/projects"]}
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Projects /></MemoryRouter>));
}
const dialog = () => host.querySelector("[role=dialog]");
const button = (caption: string) => [...host.querySelectorAll("button")].find(node => node.textContent?.trim() === caption);
const card = (title: string) => [...host.querySelectorAll("p")].find(node => node.textContent === title)?.parentElement;

describe("project launch entry", () => {
  it.each([
    ["Rénovez votre cuisine", "contractors-test"], ["Embellissez l'espace", "handyman-test"],
    ["Profitez du plein air", "non choisie"], ["Coin détente", "non choisie"],
    ["Devancez les fuites", "roof-test"], ["Gardez la forme", "non choisie"],
    ["Chaleur ou fraîcheur", "hvac-test"], ["Rénovez le décor", "non choisie"],
  ])("opens the existing project entry from %s with only a confirmed category", async (label, selected) => {
    await mount();
    await act(async () => card(label)!.querySelector("button")!.click());
    expect(dialog()).toHaveTextContent("catégorie " + selected);
  });

  it("switches presets between different entry cards without reusing an old service", async () => {
    await mount();
    await act(async () => card("Devancez les fuites")!.querySelector("button")!.click());
    expect(dialog()).toHaveTextContent("roof-test");
    await act(async () => button("Fermer")!.click());
    await act(async () => card("Nettoyage résidentiel")!.parentElement!.querySelector("button")!.click());
    expect(dialog()).toHaveTextContent("cleaning-test");
  });

  it("shows a private list outage as a retryable read, not a disappearance of Mes projets", async () => {
    fixture.user = { id: "classic-test" };
    fixture.projects.mockReturnValue({ requests: [], loading: false, error: "unavailable", refresh: fixture.refresh });
    await mount();
    expect(host).toHaveTextContent("Mes projets");
    expect(host.querySelector("[role=alert]")).toHaveTextContent("Impossible de charger vos projets.");
    expect(host).not.toHaveTextContent("Vous n’avez publié aucun projet.");
    await act(async () => button("Relire mes projets")!.click());
    expect(fixture.refresh).toHaveBeenCalledOnce();
  });

  it("distinguishes a successful empty list and hides a stale account during authentication", async () => {
    fixture.user = { id: "classic-test" };
    await mount();
    expect(host).toHaveTextContent("Vous n’avez publié aucun projet.");
    fixture.authLoading = true;
    await mount();
    expect(host).not.toHaveTextContent("Mes projets");
  });
});
