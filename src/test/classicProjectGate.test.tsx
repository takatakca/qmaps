import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import StartProjectSheet from "@/components/projects/StartProjectSheet";
import { clientAuthDestination } from "@/lib/clientAuthDestination";

const fixture = vi.hoisted(() => ({
  loading: true,
  user: null as { id: string } | null,
  categories: vi.fn(),
  projects: vi.fn(),
  create: vi.fn(),
  from: vi.fn(),
  storageFrom: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ loading: fixture.loading, user: fixture.user }) }));
vi.mock("@/hooks/useProjectCategories", () => ({ useProjectCategories: fixture.categories }));
vi.mock("@/hooks/useProjectRequests", () => ({ useProjectRequests: fixture.projects }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: fixture.from, storage: { from: fixture.storageFrom } },
}));

let host: HTMLDivElement;
let root: Root;
let storageSet: ReturnType<typeof vi.spyOn>;
let storageRemove: ReturnType<typeof vi.spyOn>;

function AuthDestination() {
  const { search } = useLocation();
  return <p>Après connexion {clientAuthDestination(new URLSearchParams(search).get("next"))}</p>;
}

async function render() {
  await act(async () => root.render(
    <MemoryRouter initialEntries={["/projects/new"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/projects/new" element={
          <StartProjectSheet open onOpenChange={() => undefined} defaultCategoryId="category-fixture" />
        } />
        <Route path="/auth" element={<AuthDestination />} />
      </Routes>
    </MemoryRouter>,
  ));
}

const sheet = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
const titleField = () => sheet()?.querySelector<HTMLInputElement>('input[placeholder^="Ex: Rénovation cuisine"]');
const detailsField = () => sheet()?.querySelector<HTMLTextAreaElement>('textarea[placeholder^="Décrivez"]');
const cityField = () => sheet()?.querySelector<HTMLInputElement>('input[placeholder="Montréal"]');
const publish = () => [...(sheet()?.querySelectorAll("button") ?? [])]
  .find(button => button.textContent === "Publier le projet");
const classicSignIn = () => sheet()?.querySelector<HTMLAnchorElement>('a[href="/auth?next=project"]');

function expectNoComposer() {
  expect(sheet()).not.toBeNull();
  expect(sheet()?.querySelector("input, textarea, select, [role=combobox]")).toBeNull();
  expect(publish()).toBeUndefined();
  expect(fixture.projects).not.toHaveBeenCalled();
  expect(fixture.categories).not.toHaveBeenCalled();
  expect(fixture.create).not.toHaveBeenCalled();
  expect(fixture.from).not.toHaveBeenCalled();
  expect(fixture.storageFrom).not.toHaveBeenCalled();
  expect(fixture.fetch).not.toHaveBeenCalled();
  expect(storageSet).not.toHaveBeenCalled();
  expect(storageRemove).not.toHaveBeenCalled();
}

async function enter(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  fixture.loading = true;
  fixture.user = null;
  fixture.categories.mockReturnValue({ categories: [{ id: "category-fixture", name: "Rénovation", slug: "renovation" }] });
  fixture.projects.mockReturnValue({ createRequest: fixture.create });
  vi.stubGlobal("fetch", fixture.fetch);
  storageSet = vi.spyOn(Storage.prototype, "setItem");
  storageRemove = vi.spyOn(Storage.prototype, "removeItem");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("accès au formulaire de projet classique", () => {
  it("waits for classic auth and never mounts the composer, even with a stale user", async () => {
    fixture.user = { id: "previous-classic-user" };
    await render();
    expect(sheet()?.textContent).toContain("Vérification du compte classique…");
    expect(classicSignIn()).toBeNull();
    expectNoComposer();

    fixture.loading = false;
    fixture.user = null;
    await render();
    expect(sheet()?.textContent).not.toContain("Vérification du compte classique…");
    const title = sheet()?.getAttribute("aria-labelledby");
    expect(title).toBeTruthy();
    expect(document.getElementById(title!)).toHaveTextContent("Démarrer un projet");
    expect(sheet()).toHaveTextContent("Les demandes de devis utilisent le compte classique (connexion par courriel ou Google). L’identifiant QMAPS seul ne donne pas accès à ce formulaire.");
    expect(classicSignIn()).toHaveTextContent("Se connecter au compte classique");
    expectNoComposer();

    await act(async () => classicSignIn()!.click());
    expect(host).toHaveTextContent("Après connexion /projects/new");
    expect(fixture.projects).not.toHaveBeenCalled();
    expect(fixture.create).not.toHaveBeenCalled();
    expect(storageSet).not.toHaveBeenCalled();
  });

  it("keeps the existing project controls for a confirmed classic account", async () => {
    fixture.loading = false;
    fixture.user = { id: "classic-account" };
    await render();
    expect(fixture.categories).toHaveBeenCalled();
    expect(fixture.projects).toHaveBeenCalled();
    expect(sheet()?.querySelector('button[role="combobox"]')).toHaveTextContent("Rénovation");
    expect(titleField()).toBeInTheDocument();
    expect(detailsField()).toBeInTheDocument();
    expect(cityField()).toBeInTheDocument();
    expect(sheet()?.querySelector('input[type="file"]')).toHaveAttribute("accept", "image/*");
    expect(publish()).toBeInTheDocument();
    expect(classicSignIn()).toBeNull();
    expect(fixture.create).not.toHaveBeenCalled();
  });

  it("does not hand typed project content to a different classic account", async () => {
    fixture.loading = false;
    fixture.user = { id: "classic-account-a" };
    await render();
    await enter(titleField()!, "Rénover la cuisine");
    await enter(detailsField()!, "Brouillon du premier compte");
    await enter(cityField()!, "Québec");
    await render();
    expect(titleField()).toHaveValue("Rénover la cuisine");
    expect(detailsField()).toHaveValue("Brouillon du premier compte");
    expect(cityField()).toHaveValue("Québec");

    fixture.user = { id: "classic-account-b" };
    await render();
    expect(titleField()).toHaveValue("");
    expect(detailsField()).toHaveValue("");
    expect(cityField()).toHaveValue("");
    expect(publish()).toBeInTheDocument();
    expect(fixture.create).not.toHaveBeenCalled();
    expect(storageSet).not.toHaveBeenCalled();
  });

  it("allows only the symbolic project login redirect, never raw or external paths", () => {
    expect(clientAuthDestination("project")).toBe("/projects/new");
    expect(clientAuthDestination("review")).toBe("/add-review");
    expect(clientAuthDestination("photo")).toBe("/add-photo");
    expect(clientAuthDestination("console")).toBe("/console");
    for (const unsafe of [
      null, "", "PROJECT", "project ", "project?next=console", "projects",
      "/projects/new", "/projects/new/", "%2Fprojects%2Fnew", "/projects/new?next=console",
      "https://example.invalid/projects/new", "//example.invalid/projects/new",
    ]) expect(clientAuthDestination(unsafe)).toBe("/");
  });
});
