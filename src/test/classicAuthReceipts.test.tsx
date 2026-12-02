import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Auth from "@/pages/Auth";
import MerchantAuth from "@/pages/MerchantAuth";
import ProtectedMerchantRoute from "@/components/ProtectedMerchantRoute";

const fake = vi.hoisted(() => ({
  signIn: vi.fn(), signUp: vi.fn(), getUser: vi.fn(), refreshRoles: vi.fn(), from: vi.fn(), toast: vi.fn(),
  currentUser: null as { id: string } | null, isMerchant: false,
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    signIn: fake.signIn, signUp: fake.signUp, refreshRoles: fake.refreshRoles,
    user: fake.currentUser, isMerchant: fake.isMerchant,
  }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fake.toast }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getUser: fake.getUser }, from: fake.from },
}));

const user = { id: "client-de-recette" };
const receipt = { error: null, data: { user, session: { user } } };
const email = "recette-qmaps@example.invalid";
const testPassword = "mdp-factice-123";
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  fake.currentUser = null;
  fake.isMerchant = false;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  fake.signIn.mockResolvedValue(receipt);
  fake.signUp.mockResolvedValue(receipt);
  fake.getUser.mockResolvedValue({ data: { user: null }, error: { message: "Lecture Auth indisponible" } });
  fake.refreshRoles.mockResolvedValue(undefined);
  const filtered = { limit: () => Promise.resolve({ data: [], error: null }), then: (resolve: (result: unknown) => unknown) => {
    return Promise.resolve({ data: [], error: null }).then(resolve);
  } };
  fake.from.mockReturnValue({ select: () => ({ eq: () => filtered }), upsert: async () => ({ error: null }) });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function CurrentLocation() {
  const { pathname, search } = useLocation();
  return <output aria-label="Adresse de recette">{pathname + search}</output>;
}

async function render(path = "/auth?next=my-reviews") {
  await act(async () => root.render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }} initialEntries={[path]}>
      <CurrentLocation />
      <Routes>
        <Route path="/auth" element={<Auth />} />
        <Route path="/merchant/login" element={<MerchantAuth />} />
        <Route path="/merchant/register" element={<MerchantAuth />} />
        <Route path="/my-reviews" element={<p>Retour aux avis confirmé</p>} />
        <Route path="/business/:id" element={<p>Retour à la fiche confirmé</p>} />
        <Route path="/merchant" element={<p>Espace commerçant</p>} />
        <Route path="/merchant/onboarding" element={<p>Configuration commerçant</p>} />
        <Route path="/merchant/menu" element={<p>Menu commerçant</p>} />
        <Route path="/merchant/sponsored" element={<ProtectedMerchantRoute><p>Annonces privées</p></ProtectedMerchantRoute>} />
        <Route path="/merchant/marketplace" element={<ProtectedMerchantRoute><p>Vitrine marchande protégée</p></ProtectedMerchantRoute>} />
        <Route path="/merchant/billing" element={<ProtectedMerchantRoute><p>Facturation marchande protégée</p></ProtectedMerchantRoute>} />
      </Routes>
    </MemoryRouter>,
  ));
}
const input = (id: string) => host.querySelector<HTMLInputElement>("#" + id);
const submit = () => host.querySelector<HTMLButtonElement>('form button[type="submit"]');

function fixtureRole(data: { role: string }[] | null, error: { message: string } | null) {
  const tables = fake.from.getMockImplementation()!;
  fake.from.mockImplementation((table: string) => table === "user_roles"
    ? { select: () => ({ eq: async () => ({ data, error }) }) }
    : tables(table));
}

async function fill(id: string, value: string) {
  const field = input(id)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function press(label: string) {
  const button = [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
  expect(button, label).toBeEnabled();
  await act(async () => button!.click());
}

describe("connexion et inscription classiques", () => {
  it.each(["/merchant/register", "/merchant/register/?role=client&mode=login"])(
    "ouvre le vrai formulaire d’inscription pro depuis %s sans écrire", async path => {
      await render(path);
      expect(submit()).toHaveTextContent("Créer mon compte pro");
      expect(input("signup-email")).toBeVisible();
      expect(host).toHaveTextContent("Nom de l'entreprise");
      expect(fake.signIn).not.toHaveBeenCalled();
      expect(fake.signUp).not.toHaveBeenCalled();
      expect(fake.from).not.toHaveBeenCalled();
    },
  );

  it("préserve le lien distinct de connexion professionnelle", async () => {
    await render("/merchant/login");
    expect(submit()).toHaveTextContent("Connexion professionnelle");
    expect(input("email")).toBeVisible();
    expect(fake.signUp).not.toHaveBeenCalled();
    expect(fake.from).not.toHaveBeenCalled();
  });

  it("rétablit le parcours client à partir du reçu de connexion sans relire l’API marchande", async () => {
    await render();
    await fill("email", email);
    await fill("password", testPassword);
    await press("Se connecter");
    expect(host).toHaveTextContent("Retour aux avis confirmé");
    expect(fake.signIn).toHaveBeenCalledExactlyOnceWith(email, testPassword);
    expect(fake.getUser).not.toHaveBeenCalled();
    expect(fake.refreshRoles).not.toHaveBeenCalled();
    expect(fake.from).not.toHaveBeenCalled();
  });

  it.each([false, true])("returns to the exact claim listing after sign-in without assigning a role (%s)", async pro => {
    const id = "de1b0001-0000-4000-8000-000000000001";
    const next = new URLSearchParams({ next: "business-claim:" + id });
    await render("/auth?" + next);
    if (pro) await press("Professionnel");
    await fill("email", email);
    await fill("password", testPassword);
    await press(pro ? "Connexion professionnelle" : "Se connecter");
    expect(host).toHaveTextContent("Retour à la fiche confirmé");
    expect(host.querySelector("output")).toHaveTextContent("/business/" + id + "?revendiquer=1");
    expect(fake.signIn).toHaveBeenCalledExactlyOnceWith(email, testPassword);
    expect(fake.refreshRoles).not.toHaveBeenCalled();
    expect(fake.from).not.toHaveBeenCalled();
  });

  it("ne confond pas une ancienne session avec une inscription à confirmer par courriel", async () => {
    fake.signUp.mockResolvedValue({ error: null, data: { user, session: null } });
    fake.getUser.mockResolvedValue({ data: { user: { id: "session-ancienne" } }, error: null });
    await render("/auth?mode=signup&next=my-reviews");
    await fill("signup-email", email);
    await fill("signup-password", testPassword);
    await press("S'inscrire");
    expect(host).not.toHaveTextContent("Retour aux avis confirmé");
    expect(input("email")).toHaveValue(email);
    expect(input("password")).toHaveValue("");
    expect(fake.toast).toHaveBeenCalledWith({
      title: "Confirmez votre courriel",
      description: "Si vous avez reçu un lien de confirmation, ouvrez-le pour activer votre compte QMAPS.",
    });
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(fake.getUser).not.toHaveBeenCalled();
  });

  it.each([false, true])("guide la confirmation de courriel et reprend exactement la fiche après connexion (%s)", async pro => {
    const id = "de1b0001-0000-4000-8000-000000000001";
    const path = "/auth?" + new URLSearchParams({ next: "business-claim:" + id });
    fake.signUp.mockResolvedValue({ error: null, data: { user, session: null } });
    await render(path);
    expect(host.querySelector('[role="status"]')).toBeNull();
    if (pro) await press("Professionnel");
    const loginLabel = pro ? "Connexion professionnelle" : "Se connecter";
    await press(pro ? "Pas encore de compte pro? S'inscrire" : "Pas de compte? S'inscrire");
    await fill("signup-email", email);
    await fill("signup-password", testPassword);
    await press(pro ? "Créer mon compte pro" : "S'inscrire");

    const guidance = () => host.querySelector('[role="status"]');
    expect(guidance()).toBeVisible();
    expect(guidance()).toHaveTextContent("Confirmez votre courriel");
    expect(guidance()).toHaveTextContent("gardant cet onglet ouvert");
    expect(guidance()).toHaveTextContent("Revenez ensuite ici et connectez-vous pour reprendre la revendication de cette fiche.");
    expect(host.querySelector("output")?.textContent).toBe(path);
    expect(input("email")).toHaveValue(email);
    expect(input("password")).toHaveValue("");
    expect(fake.signIn).not.toHaveBeenCalled();
    expect(fake.signUp).toHaveBeenCalledExactlyOnceWith(email, testPassword, "");
    expect(fake.getUser).not.toHaveBeenCalled();
    expect(fake.from).not.toHaveBeenCalled();
    expect(fake.refreshRoles).not.toHaveBeenCalled();

    fake.signIn.mockResolvedValueOnce({ error: { message: "Email not confirmed" }, data: { user: null, session: null } });
    await fill("password", testPassword);
    await press(loginLabel);
    expect(guidance()).toBeVisible();
    expect(host.querySelector("output")?.textContent).toBe(path);

    await press(loginLabel);
    expect(guidance()).toBeNull();
    expect(host.querySelector("output")?.textContent).toBe("/business/" + id + "?revendiquer=1");
    expect(host).toHaveTextContent("Retour à la fiche confirmé");
    expect(fake.signIn.mock.calls).toEqual([[email, testPassword], [email, testPassword]]);
    expect(fake.from).not.toHaveBeenCalled();
    expect(fake.refreshRoles).not.toHaveBeenCalled();
  });

  it("ne montre pas les instructions de reprise pour un identifiant de revendication mal formé", async () => {
    fake.signUp.mockResolvedValue({ error: null, data: { user, session: null } });
    await render("/auth?" + new URLSearchParams({ mode: "signup", next: "business-claim:malforme" }));
    await fill("signup-email", email);
    await fill("signup-password", testPassword);
    await press("S'inscrire");
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(fake.toast).toHaveBeenCalledWith({
      title: "Confirmez votre courriel",
      description: "Si vous avez reçu un lien de confirmation, ouvrez-le pour activer votre compte QMAPS.",
    });
    expect(fake.signIn).not.toHaveBeenCalled();
    expect(fake.from).not.toHaveBeenCalled();
  });

  it("ne déclare pas la connexion lorsque le reçu de session est absent", async () => {
    fake.signIn.mockResolvedValue({ error: null, data: { user, session: null } });
    fake.getUser.mockResolvedValue({ data: { user: { id: "session-ancienne" } }, error: null });
    await render();
    await fill("email", email);
    await fill("password", testPassword);
    await press("Se connecter");
    expect(host).not.toHaveTextContent("Retour aux avis confirmé");
    expect(submit()).toBeEnabled();
    expect(fake.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Bienvenue!" }));
    expect(fake.getUser).not.toHaveBeenCalled();
  });

  it("se remet d’un transport refusé sans soumettre la même connexion deux fois", async () => {
    let reject!: (error: Error) => void;
    fake.signIn.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    await render();
    await fill("email", email);
    await fill("password", testPassword);
    const form = host.querySelector("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(fake.signIn).toHaveBeenCalledTimes(1);
    expect(submit()).toBeDisabled();
    await act(async () => reject(new Error("Hors ligne")));
    expect(submit()).toBeEnabled();
    expect(fake.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Connexion non confirmée" }));
    await press("Se connecter");
    expect(host).toHaveTextContent("Retour aux avis confirmé");
  });

  it("conserve l’entrée marchande pour le rôle vérifié", async () => {
    fixtureRole([{ role: "merchant" }], null);
    await render("/auth?role=merchant");
    await fill("email", email);
    await fill("password", testPassword);
    await press("Connexion professionnelle");
    expect(host).toHaveTextContent("Espace commerçant");
    expect(fake.refreshRoles).toHaveBeenCalledTimes(1);
  });

  it("conserve l’intention annonces quand un invité atteint une route marchande protégée", async () => {
    await render("/merchant/sponsored");
    expect(host.querySelector("output")).toHaveTextContent("/auth?role=merchant&next=merchant-sponsored");
    expect(submit()).toHaveTextContent("Connexion professionnelle");
    expect(host).not.toHaveTextContent("Annonces privées");
    expect(fake.signIn).not.toHaveBeenCalled();
    expect(fake.from).not.toHaveBeenCalled();
  });

  it("conserve l’intention Vitrine sans exposer l’espace marchand à un invité", async () => {
    await render("/merchant/marketplace");
    expect(host.querySelector("output")).toHaveTextContent("/auth?role=merchant&next=merchant-marketplace");
    expect(submit()).toHaveTextContent("Connexion professionnelle");
    expect(host).not.toHaveTextContent("Vitrine marchande protégée");
    expect(fake.signIn).not.toHaveBeenCalled();
    expect(fake.from).not.toHaveBeenCalled();
  });

  it("reprend la Vitrine initialement demandée après validation de la session et du rôle", async () => {
    fixtureRole([{ role: "merchant" }], null);
    fake.refreshRoles.mockImplementationOnce(async () => {
      fake.currentUser = user;
      fake.isMerchant = true;
    });
    await render("/merchant/marketplace");
    await fill("email", email);
    await fill("password", testPassword);
    await press("Connexion professionnelle");
    expect(host.querySelector("output")).toHaveTextContent(/^\/merchant\/marketplace$/);
    expect(host).toHaveTextContent("Vitrine marchande protégée");
    expect(host).not.toHaveTextContent("Espace commerçant");
    expect(fake.refreshRoles).toHaveBeenCalledTimes(1);
  });

  it("reprend le retour Checkout après confirmation du profil marchand sans conserver les autres paramètres", async () => {
    fixtureRole([{ role: "merchant" }], null);
    fake.refreshRoles.mockImplementationOnce(async () => {
      fake.currentUser = user;
      fake.isMerchant = true;
    });
    await render("/merchant/billing?checkout=success&plan=pro");
    expect(host.querySelector("output")).toHaveTextContent(/^\/auth\?role=merchant&next=merchant-checkout-return$/);
    expect(host).not.toHaveTextContent("Facturation marchande protégée");
    expect(fake.from).not.toHaveBeenCalled();

    await fill("email", email);
    await fill("password", testPassword);
    await press("Connexion professionnelle");

    expect(host.querySelector("output")).toHaveTextContent(/^\/merchant\/billing\?checkout=success$/);
    expect(host).toHaveTextContent("Facturation marchande protégée");
    expect(fake.refreshRoles).toHaveBeenCalledExactlyOnceWith();
  });

  it("reprend la facturation ordinaire quand le marqueur Checkout n’est pas un retour unique reconnu", async () => {
    await render("/merchant/billing?checkout=success&checkout=cancel");
    expect(host.querySelector("output")).toHaveTextContent(/^\/auth\?role=merchant&next=merchant-billing$/);
    expect(fake.from).not.toHaveBeenCalled();
  });

  it("revient au menu demandé seulement après confirmation du profil marchand", async () => {
    fixtureRole([{ role: "merchant" }], null);
    await render("/auth?role=merchant&next=merchant-menu");
    await fill("email", email);
    await fill("password", testPassword);
    await press("Connexion professionnelle");
    expect(host).toHaveTextContent("Menu commerçant");
    expect(fake.refreshRoles).toHaveBeenCalledTimes(1);
  });

  it("envoie le nouveau marchand vers la configuration, pas un écran réservé", async () => {
    await render("/auth?role=merchant&next=merchant-menu");
    await fill("email", email);
    await fill("password", testPassword);
    await press("Connexion professionnelle");
    expect(host).toHaveTextContent("Configuration commerçant");
    expect(host).not.toHaveTextContent("Menu commerçant");
  });

  it.each(["//other.example.invalid", "constructor", "merchant-menu/../billing"])(
    "refuse une destination non inscrite même pour un marchand confirmé (%s)", async target => {
      fixtureRole([{ role: "merchant" }], null);
      await render("/auth?role=merchant&next=" + encodeURIComponent(target));
      await fill("email", email);
      await fill("password", testPassword);
      await press("Connexion professionnelle");
      expect(host).toHaveTextContent("Espace commerçant");
    },
  );

  it("ne propose pas l’intégration marchande lorsque la lecture du rôle a échoué", async () => {
    fixtureRole(null, { message: "Catalogue des rôles en panne" });
    await render("/auth?role=merchant");
    await fill("email", email);
    await fill("password", testPassword);
    await press("Connexion professionnelle");
    expect(host).not.toHaveTextContent("Configuration commerçant");
    expect(submit()).toBeEnabled();
    expect(fake.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Connexion non confirmée" }));
    expect(fake.refreshRoles).not.toHaveBeenCalled();
  });

  it("garde le courriel en passant à l’aide ou à l’inscription, sans transférer le mot de passe", async () => {
    await render();
    await fill("email", email);
    await fill("password", testPassword);
    await press("Mot de passe oublié?");
    expect(input("forgot-email")).toHaveValue(email);
    await press("Retour à la connexion");
    expect(input("email")).toHaveValue(email);
    expect(input("password")).toHaveValue("");
    await press("Pas de compte? S'inscrire");
    expect(input("signup-email")).toHaveValue(email);
    expect(input("signup-password")).toHaveValue("");
    expect(fake.signIn).not.toHaveBeenCalled();
    expect(fake.signUp).not.toHaveBeenCalled();
  });
});
