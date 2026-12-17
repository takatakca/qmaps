import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useSearchParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EditProfile from "@/pages/EditProfile";
import { clientAuthDestination } from "@/lib/clientAuthDestination";

const fake = vi.hoisted(() => ({
  fetch: vi.fn(), toast: vi.fn(), user: { id: "compte-a" } as { id: string } | null, loading: false,
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fake.user, loading: fake.loading }) }));
vi.mock("@/hooks/use-toast", () => ({ toast: fake.toast }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return { supabase: createClient("https://recette.invalid", "cle-factice", {
    auth: { persistSession: false }, global: { fetch: fake.fetch },
  }) };
});

type Profile = { id: string; display_name: string | null };
let profiles: Record<string, Profile>;
let readResult: Response | undefined;
let writeRows: Profile[] | undefined;
let writeGate: Promise<void> | undefined;
let readGate: Promise<void> | undefined;
let actuallyPersist: boolean;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fake.user = { id: "compte-a" };
  fake.loading = false;
  fake.toast.mockReset();
  profiles = {
    "compte-a": { id: "compte-a", display_name: "Ancien nom" },
    "compte-b": { id: "compte-b", display_name: "Autre profil" },
  };
  readResult = undefined;
  writeRows = undefined;
  readGate = undefined;
  writeGate = undefined;
  actuallyPersist = false;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fake.fetch.mockReset().mockImplementation(async (raw: string, opts: RequestInit) => {
    const url = new URL(raw);
    expect(url.pathname).toBe("/rest/v1/profiles");
    const id = url.searchParams.get("id")!.replace(/^eq\./, "");
    const profile = { ...profiles[id] };
    if (opts.method === "GET") {
      const response = readResult ?? Response.json([profile]);
      if (id === "compte-a") await readGate;
      return response;
    }
    expect(opts.method).toBe("PATCH");
    const { display_name } = JSON.parse(String(opts.body));
    await writeGate;
    const revision = url.searchParams.get("display_name");
    const storedName = profiles[id].display_name;
    if (revision !== null && revision !== (storedName === null ? "is.null" : `eq.${storedName}`)) {
      return Response.json([]);
    }
    if (actuallyPersist) profiles[id] = { id, display_name };
    return Response.json(writeRows ?? [{ id, display_name }]);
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
    <MemoryRouter initialEntries={["/edit-profile"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/edit-profile" element={<EditProfile />} />
        <Route path="/auth" element={<SignIn />} />
        <Route path="/profile" element={<p>Page de votre profil</p>} />
      </Routes>
    </MemoryRouter>,
  ));
}
const input = () => host.querySelector("input");
const button = (label: string) => [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
const methods = () => fake.fetch.mock.calls.map(([, options]) => options.method);
async function press(label: string) {
  expect(button(label), label).toBeEnabled();
  await act(async () => button(label)!.click());
}
async function edit(name = "Nouveau nom") {
  expect(input()).toBeEnabled();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), name);
    input()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("édition du profil client", () => {
  it("attend la session et propose aux invités un retour vers l’éditeur, sans lecture privée", async () => {
    fake.user = null;
    fake.loading = true;
    await render();
    expect(host).toHaveTextContent("Vérification de la connexion");
    expect(fake.fetch).not.toHaveBeenCalled();
    fake.loading = false;
    await render();
    const link = host.querySelector<HTMLAnchorElement>('a[href="/auth?next=profile-edit"]');
    expect(link).toHaveTextContent("Se connecter");
    expect(button("Enregistrer")).toBeUndefined();
    await act(async () => link!.click());
    expect(host).toHaveTextContent("Reprendre après connexion /edit-profile");
    expect(fake.fetch).not.toHaveBeenCalled();
  });

  it.each(["panne", "profil étranger"])("interdit de sauver une lecture invalide (%s) et offre une relecture", async reason => {
    readResult = reason === "panne" ? Response.json({ message: "Indisponible" }, { status: 503 })
      : Response.json([{ id: "compte-b", display_name: "Autre profil" }]);
    await render();
    expect(host).toHaveTextContent("Impossible de charger votre profil.");
    expect(input()).not.toBeInTheDocument();
    readResult = undefined;
    await press("Relire mon profil");
    expect(input()).toHaveValue("Ancien nom");
    expect(methods()).toEqual(["GET", "GET"]);
  });

  it("confirme seulement la mutation exacte et ne répète pas deux clics synchrones", async () => {
    let release!: () => void;
    writeGate = new Promise<void>(resolve => { release = resolve; });
    await render();
    await edit();
    const save = button("Enregistrer")!;
    await act(async () => { save.click(); save.click(); });
    expect(methods()).toEqual(["GET", "PATCH"]);
    expect(fake.toast).not.toHaveBeenCalled();
    await act(async () => { release(); });
    expect(host).toHaveTextContent("Page de votre profil");
    expect(fake.toast).toHaveBeenCalledWith({ title: "Profil mis à jour" });
    expect(methods()).toEqual(["GET", "PATCH"]);
  });

  it.each([
    { rows: [] },
    { rows: [{ id: "compte-b", display_name: "Nouveau nom" }] },
    { rows: [{ id: "compte-a", display_name: "Nom différent" }] },
  ])(
    "conserve la saisie après un reçu sans preuve (%j) et vérifie uniquement en lecture",
    async ({ rows }) => {
      actuallyPersist = true;
      writeRows = rows;
      await render();
      await edit();
      await press("Enregistrer");
      expect(host).toHaveTextContent("Enregistrement non confirmé.");
      expect(input()).toHaveValue("Nouveau nom");
      expect(button("Enregistrer")).toBeDisabled();
      expect(fake.toast).not.toHaveBeenCalled();
      await press("Vérifier mon profil");
      expect(host).toHaveTextContent("Page de votre profil");
      expect(methods()).toEqual(["GET", "PATCH", "GET"]);
    },
  );

  it("conserve le brouillon si la relecture ne confirme pas la première écriture", async () => {
    writeRows = [];
    await render();
    await edit();
    await press("Enregistrer");
    readResult = Response.json({ message: "Lecture indisponible" }, { status: 503 });
    await press("Vérifier mon profil");
    expect(host).toHaveTextContent("Impossible de vérifier votre profil pour le moment.");
    expect(button("Enregistrer")).toBeDisabled();
    expect(input()).toHaveValue("Nouveau nom");
    readResult = undefined;
    await press("Vérifier mon profil");
    expect(host).toHaveTextContent("Le nom enregistré ne correspond pas encore.");
    expect(button("Enregistrer")).toBeEnabled();
    expect(input()).toHaveValue("Nouveau nom");
    expect(methods()).toEqual(["GET", "PATCH", "GET", "GET"]);
    expect(fake.toast).not.toHaveBeenCalled();
  });

  it.each(["Ancien nom", null])(
    "préserve un nom enregistré après la lecture du formulaire (%s)", async previousName => {
      actuallyPersist = true;
      profiles["compte-a"].display_name = previousName;
      await render();
      await edit();

      profiles["compte-a"].display_name = "Nom enregistré par l’autre onglet";
      await press("Enregistrer");
      expect(profiles["compte-a"].display_name).toBe("Nom enregistré par l’autre onglet");
      expect(input()).toHaveValue("Nouveau nom");
      expect(fake.toast).not.toHaveBeenCalled();

      await press("Vérifier mon profil");
      expect(methods()).toEqual(["GET", "PATCH", "GET"]);
      expect(profiles["compte-a"].display_name).toBe("Nom enregistré par l’autre onglet");
      expect(input()).toHaveValue("Nouveau nom");
      await press("Enregistrer");
      expect(methods()).toEqual(["GET", "PATCH", "GET", "PATCH"]);
      expect(profiles["compte-a"].display_name).toBe("Nouveau nom");
      expect(host).toHaveTextContent("Page de votre profil");
    },
  );

  it("enregistre le premier nom quand le profil n’en contient aucun", async () => {
    actuallyPersist = true;
    profiles["compte-a"].display_name = null;
    await render();
    expect(input()).toHaveValue("");
    await edit();
    await press("Enregistrer");
    expect(profiles["compte-a"].display_name).toBe("Nouveau nom");
    const [patch] = fake.fetch.mock.calls[1];
    expect(new URL(patch).searchParams.get("display_name")).toBe("is.null");
    expect(host).toHaveTextContent("Page de votre profil");
  });

  it("ignore un reçu tardif après un changement de compte", async () => {
    let release!: () => void;
    writeGate = new Promise<void>(resolve => { release = resolve; });
    await render();
    await edit();
    await press("Enregistrer");
    fake.user = { id: "compte-b" };
    await render();
    expect(input()).toHaveValue("Autre profil");
    await act(async () => { release(); });
    expect(input()).toHaveValue("Autre profil");
    expect(fake.toast).not.toHaveBeenCalled();
    expect(methods()).toEqual(["GET", "PATCH", "GET"]);
  });

  it("ignore une lecture du compte précédent qui se termine tard", async () => {
    let release!: () => void;
    readGate = new Promise<void>(resolve => { release = resolve; });
    await render();
    fake.user = { id: "compte-b" };
    await render();
    expect(input()).toHaveValue("Autre profil");
    await act(async () => { release(); });
    expect(input()).toHaveValue("Autre profil");
    expect(methods()).toEqual(["GET", "GET"]);
  });
});
