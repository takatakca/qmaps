import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AccountDeletionPolicy from "@/pages/legal/AccountDeletionPolicy";
import Privacy from "@/pages/legal/Privacy";
import Terms from "@/pages/legal/Terms";

vi.mock("@/components/BottomNav", () => ({ default: () => null }));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.removeItem("qmaps:legal-language");
  vi.unstubAllGlobals();
});

function render(page: React.ReactElement, language: "fr" | "en") {
  localStorage.setItem("qmaps:legal-language", language);
  act(() => root.render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      {page}
    </MemoryRouter>,
  ));
}

describe("public account closure guidance", () => {
  it.each([
    { language: "fr" as const, primary: "Demander la suppression de mon compte QMAPS", current: "sur le site ou dans l’application", legacy: "fermer votre ancien compte web dans les paramètres", legacyLogin: "même si vous vous connectez avec Google" },
    { language: "en" as const, primary: "Request deletion of your QMAPS account", current: "on the website or in the app", legacy: "close your legacy web account in Settings", legacyLogin: "including one you access with Google" },
  ])("routes current and legacy accounts separately in $language", ({ language, primary, current, legacy, legacyLogin }) => {
    render(<AccountDeletionPolicy />, language);

    const [primaryLink, legacyLink] = host.querySelectorAll("article a");
    expect(primaryLink).toHaveAttribute("href", "/compte/fermeture");
    expect(primaryLink).toHaveTextContent(primary);
    expect(primaryLink.parentElement).toHaveTextContent(current);
    expect(legacyLink).toHaveAttribute("href", "/settings/delete-account");
    expect(legacyLink).toHaveTextContent(legacy);
    expect(legacyLink.parentElement).toHaveTextContent(legacyLogin);
  });

  it.each([
    { language: "fr" as const, heading: "9. Résiliation", label: "politique de suppression de compte", timing: "à tout moment" },
    { language: "en" as const, heading: "9. Termination", label: "account deletion policy", timing: "at any time" },
  ])("links the $language terms to the public closure instructions", ({ language, heading, label, timing }) => {
    render(<Terms />, language);

    const termination = [...host.querySelectorAll("article h2")]
      .find((element) => element.textContent === heading)?.closest("section");
    const link = termination?.querySelector("a");
    expect(termination).toHaveTextContent(timing);
    expect(link).toHaveAttribute("href", "/account-deletion-policy");
    expect(link).toHaveTextContent(label);
    expect(termination?.querySelectorAll("a")).toHaveLength(1);
  });

  it.each([
    { language: "fr" as const, current: "Sur le site QMAPS et dans les applications Android et iOS, vous utilisez un identifiant QMAPS.", legacy: "Les anciens comptes du site classique" },
    { language: "en" as const, current: "On the QMAPS website and in the Android and iOS apps, you use a QMAPS handle.", legacy: "Legacy web accounts" },
  ])("distinguishes web and app handle accounts from legacy accounts in the $language privacy policy", ({ language, current, legacy }) => {
    render(<Privacy />, language);

    const accountSection = host.querySelector("article section");
    expect(accountSection).toHaveTextContent(current);
    expect(accountSection).toHaveTextContent(legacy);
    expect(host.querySelector('article a[href="/account-deletion-policy"]')).not.toBeNull();
  });
});
