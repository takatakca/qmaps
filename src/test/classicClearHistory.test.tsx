import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ClearHistory from "@/pages/settings/ClearHistory";

vi.mock("@/components/BottomNav", () => ({ default: () => null }));

const destinations = [
  ["Retour aux paramètres", "/settings", "Paramètres de recette"],
  ["Lire la politique de confidentialité", "/privacy", "Confidentialité de recette"],
  ["Consulter le soutien", "/support-policy", "Soutien de recette"],
] as const;
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function openFromDirectLink() {
  await act(async () => root.render(
    <MemoryRouter initialEntries={["/settings/clear-history"]} future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
      <Routes>
        <Route path="/settings/clear-history" element={<ClearHistory />} />
        {destinations.map(([, path, title]) => <Route key={path} path={path} element={<h1>{title}</h1>} />)}
      </Routes>
    </MemoryRouter>,
  ));
}

describe("Classic search history settings", () => {
  it("offers no fake command or promise of erasure at the existing URL", async () => {
    await openFromDirectLink();
    expect(host.querySelector("h1")).toHaveTextContent("Historique de recherche");
    expect(host).toHaveTextContent("Aucun effacement n’est proposé depuis cette page.");
    expect(host).not.toHaveTextContent("Vous pouvez effacer l'historique");
    expect(host.querySelector("button, [role=button], form")).toBeNull();
  });

  it.each(destinations)("opens the actual destination for %s", async (label, path, title) => {
    await openFromDirectLink();
    const link = host.querySelector<HTMLAnchorElement>(`a[href="${path}"]`);
    expect(link).toHaveAccessibleName(label);
    await act(async () => link!.click());
    expect(host.querySelector("h1")).toHaveTextContent(title);
  });
});
