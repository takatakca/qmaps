import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { notifyManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";
import {
  ownedAccountUrl, ownedFavoritesUrl, ownedListingManageUrl, ownedListingReviewManagementUrl,
  ownedListingReviewUrl, ownedMerchantUrl, ownedReviewUrl,
} from "@/lib/ownedRoutes";

vi.mock("@/components/account/OwnedLogin", () => ({
  default: ({ onReady }: { onReady: () => void }) => <button onClick={onReady}>Session de recette prête</button>,
}));
vi.mock("@/components/account/OwnedGallery", () => ({ default: () => <div data-gallery /> }));
vi.mock("@/components/account/OwnedReviews", () => ({
  default: ({ place, readOnly, owner, viewer, ownerPaging }: {
    place: string; readOnly?: boolean; owner: boolean; viewer: string; ownerPaging?: boolean;
  }) => <div data-review={place} data-readonly={String(Boolean(readOnly))} data-owner={String(owner)} data-viewer={viewer}
    data-owner-paging={String(ownerPaging === true)} />,
}));

const placeId = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const ownedPlacesUrl = "/api/v1/browser/me/places?account=qa-owner";
const ownerProfileUrl = "/api/v1/browser/places/" + placeId + "/profile?account=qa-owner";
const ownerContactUrl = "/api/v1/browser/places/" + placeId + "/contact?account=qa-owner";
const ownedPlace = { id: placeId, name: "Commerce de recette", city: "Montréal" };
type Place = { id: string; name: string; city: string; waitlist_queue_available?: unknown; waitlist_settings_available?: unknown };
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;
let signedIn: boolean;

function apiMock(catalogue: Place[] = [], merchantPlaces: Place[] = [], profileAvailable = true) {
  return vi.fn(async (input: string, _options?: RequestInit) => {
    const path = input.replace(/^\/api\/v1\/browser\//, "");
    if (path === "me") return signedIn
      ? Response.json({ id: "qa-owner", handle: "qa-owner", roles: ["user"] })
      : Response.json({ error: "Connexion requise" }, { status: 401 });
    if (path.split("?")[0] === "me/publication-terms") return Response.json({ version: "qa", accepted: true });
    if (input === ownedPlacesUrl) return Response.json(merchantPlaces);
    if (input === ownerProfileUrl) return profileAvailable
      ? Response.json({ id: placeId, name: ownedPlace.name, description: null })
      : Response.json({ error: "Introuvable" }, { status: 404 });
    if (path.startsWith("places?")) return Response.json(catalogue);
    if (path === "places/" + placeId) return Response.json({ id: placeId, name: "Commerce de recette", city: "Montréal" });
    if (path === "places/a9bf0001-0000-4000-8000-000000000001") return Response.json({
      id: "a9bf0001-0000-4000-8000-000000000001", name: "Bistro de nuit", city: "Montréal",
    });
    if (path.endsWith("/guest-settings")) return Response.json({ waitlist: false });
    return Response.json([]);
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  signedIn = false;
  sessionStorage.clear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => { act(callback); });
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
});

function LocationWitness() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return <>
    <output hidden data-workspace-location>{pathname + search}</output>
    <button type="button" onClick={() => navigate(-1)}>Précédent du navigateur</button>
  </>;
}

async function open(path: string, watchLocation = false) {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter future={{ v7_startTransition: false, v7_relativeSplatPath: false }} initialEntries={[path]}>
      {watchLocation && <LocationWitness />}
      <OwnedWorkspace />
    </MemoryRouter>
  </QueryClientProvider>));
}

const listingDraft = { name: "Commerce de recette", city: "Montréal", address: "12 rue de recette" };

function fillCreation() {
  for (const [key, value] of Object.entries(listingDraft)) {
    host.querySelector<HTMLInputElement>(`#place-${key}`)!.value = value;
  }
}

function submitCreation() {
  host.querySelector("details form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

function listedCreation(session: string | null = "qa-owner", list?: () => Response) {
  let current = "qa-owner" as string | null;
  const normal = apiMock();
  const posts = vi.fn(async (_options: RequestInit) => current === "qa-owner"
    ? Response.json(ownedPlace, { status: 201 })
    : Response.json({ error: "Écriture non autorisée dans ce test" }, { status: 409 }));
  const fetchOwned = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === "/api/v1/browser/me") return current
      ? Response.json({ id: current, handle: current, roles: ["user"] })
      : Response.json({ error: "Connexion requise" }, { status: 401 });
    if (url === "/api/v1/browser/places?account=qa-owner" && options?.method === "POST") return posts(options);
    if (url === ownedPlacesUrl && list) return list();
    return normal(url, options);
  });
  return { fetchOwned, posts, changeSession: () => { current = session; }, restoreSession: () => { current = "qa-owner"; } };
}

async function settle() {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}

describe("profil vérifié dans l’en-tête de gestion", () => {
  it("conserve une seule commande de liste d’attente quand le profil actualise l’en-tête", async () => {
    signedIn = true;
    const normal = apiMock([], [{ ...ownedPlace, waitlist_queue_available: true, waitlist_settings_available: true }]);
    let profile = { id: placeId, name: "Café du parc", description: "Terrasse" };
    const fetchOwned = vi.fn((path: string, options?: RequestInit) => {
      if (path === ownerProfileUrl) return Response.json(profile);
      if (path.endsWith("/guest-settings")) return Response.json({ waitlist: false, reservations: true });
      if (path.includes("/waitlist/queue")) return Response.json({ requests: [], nextCursor: null });
      return normal(path, options);
    });
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedListingManageUrl(placeId));
    const settings = () => host.querySelectorAll('section[aria-label="Liste d’attente publique"]');
    await vi.waitFor(() => expect(host.querySelector("h2")).toHaveTextContent(profile.name));
    await vi.waitFor(() => expect(host).toHaveTextContent("Activer la liste d’attente"));
    expect(settings()).toHaveLength(1);
    const panel = settings()[0];
    profile = { ...profile, description: "Terrasse et jardin" };
    await act(async () => cache.refetchQueries({ queryKey: ["qmaps-owned-place-profile", "qa-owner", placeId] }));
    await vi.waitFor(() => expect(host.querySelector("h2 + p + p")).toHaveTextContent(profile.description));
    expect(settings()).toHaveLength(1);
    expect(settings()[0]).toBe(panel);
    expect(fetchOwned.mock.calls.filter(([path]) => path.endsWith("/guest-settings"))
      .map(([, options]) => options?.method)).toEqual(["GET"]);
  });

  it("suit les relectures du profil sans modifier le brouillon ni recharger la liste", async () => {
    signedIn = true;
    const normal = apiMock([], [ownedPlace]);
    let profile: { id: string; name: string; description: string | null } = {
      id: placeId, name: "Café du marché", description: "Cuisine de saison",
    };
    const fetchOwned = vi.fn((path: string, options?: RequestInit) =>
      path === ownerProfileUrl ? Response.json(profile) : normal(path, options));
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedListingManageUrl(placeId));
    await vi.waitFor(() => expect(host.querySelector("#owned-profile-name")).toHaveValue(profile.name));
    expect(host.querySelector("h2")).toHaveTextContent(profile.name);
    expect(host.querySelector("h2 + p + p")).toHaveTextContent("Cuisine de saison");
    const reads = () => fetchOwned.mock.calls.filter(([path]) => path === ownedPlacesUrl).length;
    const before = reads();
    const field = host.querySelector<HTMLInputElement>("#owned-profile-name")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Mon brouillon");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    profile = { id: placeId, name: "Nouvelle enseigne", description: null };
    await act(async () => cache.refetchQueries({ queryKey: ["qmaps-owned-place-profile", "qa-owner", placeId] }));
    await vi.waitFor(() => expect(host).toHaveTextContent("La fiche a changé pendant votre modification."));
    expect(host.querySelector("h2")).toHaveTextContent(profile.name);
    expect(host.querySelector("h2 + p + p")).toBeNull();
    expect(host.querySelector("#owned-profile-description")).toHaveValue("Cuisine de saison");
    expect(field).toHaveValue("Mon brouillon");
    expect(reads()).toBe(before);
    expect(fetchOwned.mock.calls.filter(([path]) => path === ownerProfileUrl)
      .map(([, options]) => options?.method)).toEqual(["GET", "GET"]);
  });
});

describe("transfert pendant l’ouverture ou la modification d’une fiche", () => {
  async function openManagement(direct: boolean) {
    await open(direct ? ownedListingManageUrl(placeId) : ownedMerchantUrl);
    if (!direct) {
      const card = () => [...host.querySelectorAll("button")].find(item => item.textContent?.startsWith(ownedPlace.name));
      await vi.waitFor(() => expect(card()).toBeEnabled());
      await act(async () => card()!.click());
    }
  }

  it.each([
    [true, false], [false, false], [true, true], [false, true],
  ])("revérifie les droits dès le premier GET profil 404 (lien direct %s, session modifiée %s)", async (direct, changed) => {
    signedIn = true;
    const normal = apiMock([], [ownedPlace], false);
    // The transfer completes after all initial catalogue reads but before the
    // very first profile response. No previous profile is available in cache.
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    let transferred = false;
    const fetchOwned = vi.fn(async (path: string, options?: RequestInit) => {
      if (path === ownerProfileUrl) await pending;
      if (transferred && path === ownedPlacesUrl) return changed
        ? Response.json({ error: "Session modifiée" }, { status: 409 }) : Response.json([]);
      return normal(path, options);
    });
    vi.stubGlobal("fetch", fetchOwned);
    await openManagement(direct);
    const calls = fetchOwned.mock.calls;
    await vi.waitFor(() => expect(calls.some(([url]) => url === ownerProfileUrl)).toBe(true));
    const before = calls.length;
    transferred = true;
    await act(async () => release());
    await vi.waitFor(() => expect(host).toHaveTextContent(changed
      ? "Vérifier ma connexion" : /ne fait (pas|plus) partie des commerces/));
    expect(host.querySelector("#owned-profile-name, [data-gallery], #post-title")).toBeNull();
    expect(host).not.toHaveTextContent("Gérer les avis");
    expect(calls.every(([, options]) => options?.method === "GET")).toBe(true);
    expect(calls.slice(before).filter(([url]) => url === ownedPlacesUrl)).toHaveLength(1);
    expect(calls.filter(([url]) => url === ownerProfileUrl)).toHaveLength(1);
  });

  const rightsButtons = () => [...host.querySelectorAll("button")].filter(item => item.textContent === "Revérifier mes droits");

  it.each([403, 503])("relit les droits depuis la fiche ouverte et conserve la saisie si elle reste gérée (%s)", async status => {
    signedIn = true;
    const normal = apiMock();
    let catalogue = () => Promise.resolve(Response.json([ownedPlace]));
    const fetchOwned = vi.fn((path: string, options?: RequestInit) => path === ownedPlacesUrl ? catalogue() : normal(path, options));
    vi.stubGlobal("fetch", fetchOwned);
    await openManagement(false);
    await vi.waitFor(() => expect(host.querySelector("#owned-profile-name")).toHaveValue(ownedPlace.name));
    const field = host.querySelector<HTMLInputElement>("#owned-profile-name")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Mon brouillon");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });

    catalogue = () => Promise.resolve(Response.json({ error: "Catalogue indisponible" }, { status }));
    await act(async () => cache.refetchQueries({ queryKey: ["qmaps-owned-places", "qa-owner", "merchant"], exact: true }));
    await vi.waitFor(() => expect(rightsButtons()).toHaveLength(1));
    expect(host).toHaveTextContent("Impossible de vérifier vos droits de gestion.");
    expect(host).not.toHaveTextContent("Le réglage de la liste d’attente reste à confirmer.");
    expect(field).toHaveValue("Mon brouillon");
    const before = fetchOwned.mock.calls.length;
    let resolve!: (response: Response) => void;
    catalogue = () => new Promise<Response>(finish => { resolve = finish; });
    await act(async () => rightsButtons()[0].click());
    await vi.waitFor(() => expect(rightsButtons()[0]).toBeDisabled());
    await act(async () => resolve(Response.json([ownedPlace])));
    await vi.waitFor(() => expect(rightsButtons()).toHaveLength(0));
    expect(host.querySelector("#owned-profile-name")).toHaveValue("Mon brouillon");
    const calls = fetchOwned.mock.calls.slice(before);
    expect(calls.filter(([path]) => path === ownedPlacesUrl)).toHaveLength(1);
    expect(calls.some(([path]) => path === ownerProfileUrl)).toBe(false);
    expect(calls.every(([, options]) => options?.method === "GET")).toBe(true);
  });

  async function toggleWaitlist(direct: boolean, lost: boolean, catalogue: () => Response, result: "refused" | "saved" | "changed" | "unavailable" = "refused") {
    signedIn = true;
    const normal = apiMock([], [withWaitlist]);
    const settings = "/api/v1/browser/places/" + placeId + "/guest-settings";
    const requests: string[] = [];
    let editing = false;
    vi.stubGlobal("fetch", async (path: string, options?: RequestInit) => {
      if (path === settings + "?account=qa-owner" && options?.method === "PUT") {
        requests.push("PUT réglages");
        if (result === "saved") return new Response(null, { status: 204 });
        if (result === "unavailable") return Response.json({
          code: "guest_settings_update_not_attempted", error: "Service indisponible",
        }, { status: 503 });
        if (lost) throw new TypeError("Réponse interrompue");
        return Response.json({ error: "Accès refusé" }, { status: 403 });
      }
      if (path === settings) {
        if (requests.length || (editing && result === "changed")) requests.push("GET public");
        // An open list after a refusal can belong to the new owner.
        return Response.json({ reservations: true, waitlist: requests.length > 0 });
      }
      if (requests.length && path === ownedPlacesUrl) {
        requests.push("GET catalogue");
        return catalogue();
      }
      return normal(path, options);
    });
    await openManagement(direct);
    const toggle = () => [...host.querySelectorAll("button")].find(item => item.textContent === "Activer la liste d’attente");
    await vi.waitFor(() => expect(toggle()).toBeEnabled());
    const field = host.querySelector<HTMLInputElement>("#owned-profile-name")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Mon brouillon");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    editing = true;
    await act(async () => toggle()!.click());
    return requests;
  }

  it.each([
    ["liste", true, false], ["lecture du brouillon", false, false],
    ["disponibilité", true, false], ["reçu de disponibilité", false, false],
    ["correction", false, false], ["reçu de correction", true, false],
    ["reçu de disponibilité", true, true], ["correction", false, true],
  ] as const)("revérifie la gestion si le menu disparaît pendant %s (lien direct %s, panne du catalogue %s)",
    async (step, direct, outage) => {
      signedIn = true;
      const shop = { ...ownedPlace, owner_menu_availability_available: true, owner_menu_draft_edit_available: true };
      const normal = apiMock([], [shop]);
      const base = "/api/v1/browser/places/" + placeId + "/owner-menu";
      const article = { itemId: "0c8b1665-bed9-4c2b-8095-d12c563d0503", name: "Soupe en préparation", description: null,
        category: null, currency: "CAD", priceCents: 750, revision: "2027-01-01T15:00:00.123456Z", isAvailable: false };
      const scope = { account: "qa-owner", placeId };
      const requests: string[] = [];
      let missing = false;
      let offline = outage;
      const lost = step.startsWith("reçu");
      const editing = step.endsWith("correction") || step === "lecture du brouillon";
      vi.stubGlobal("fetch", async (path: string, options?: RequestInit) => {
        if (missing && path === ownedPlacesUrl) {
          requests.push("GET catalogue");
          return offline ? Response.json({ error: "Indisponible" }, { status: 503 }) : Response.json([]);
        }
        if (!path.startsWith(base)) return normal(path, options);
        if (options?.method === "PUT") {
          requests.push("PUT article");
          if (lost) return Response.json({ error: "Réponse interrompue" }, { status: 503 });
        } else if (step !== "liste" && path === base + "?account=qa-owner") {
          return Response.json({ ...scope, items: [article], nextCursor: null });
        } else if (editing && step !== "lecture du brouillon" && !requests.length) {
          return Response.json({ ...scope, ...article });
        } else requests.push("GET menu");
        missing = true;
        return Response.json({ error: "Introuvable" }, { status: 404 });
      });
      await openManagement(direct);
      async function click(label: string) {
        const button = () => [...host.querySelectorAll("button")].find(el => el.textContent === label);
        await vi.waitFor(() => expect(button()).toBeEnabled());
        await act(async () => button()!.click());
      }
      await click("Gérer la disponibilité du menu");
      if (editing) {
        await click("Corriger le brouillon");
        if (step !== "lecture du brouillon") {
          const name = host.querySelector<HTMLInputElement>('[aria-label="Corrections du brouillon"] input[name=name]')!;
          await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Velouté maison");
            name.dispatchEvent(new Event("input", { bubbles: true }));
          });
          await click("Vérifier les corrections");
          await click("Enregistrer les corrections");
        }
      } else if (step !== "liste") {
        await click("Marquer disponible");
        await click("Confirmer la disponibilité");
      }
      expect(host).not.toHaveTextContent(article.name);
      if (offline) {
        await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier vos droits de gestion."));
        expect(rightsButtons()).toHaveLength(1);
        offline = false;
        await click("Revérifier mes droits");
      }
      await vi.waitFor(() => expect(host).toHaveTextContent(/ne fait (pas|plus) partie des commerces/));
      expect(host.querySelector("#owned-profile-name, [data-gallery], #post-title")).toBeNull();
      expect(requests).toEqual([
        ...(step === "liste" || step === "lecture du brouillon" ? ["GET menu"] : ["PUT article", ...(lost ? ["GET menu"] : [])]),
        "GET catalogue", ...(outage ? ["GET catalogue"] : []),
      ]);
    });

  const withWaitlist = { ...ownedPlace, waitlist_queue_available: true, waitlist_settings_available: true };
  async function decideInQueue(direct: boolean, catalogue: () => Response, lost = false) {
    signedIn = true;
    const normal = apiMock([], [{ ...ownedPlace, waitlist_queue_available: true }]);
    const requests: string[] = [];
    const row = {
      id: "c1000000-0000-4000-8000-000000000003", guest_name: "Cliente de recette",
      status: "pending", party_size: 2, created_at: "2026-12-01T13:00:00.000Z",
    };
    vi.stubGlobal("fetch", async (path: string, options?: RequestInit) => {
      if (path.includes("/waitlist/queue")) {
        if (options?.method === "PATCH") {
          requests.push("PATCH décision");
          if (lost) throw new TypeError("Réponse interrompue");
        } else if (!requests.length) return Response.json({ requests: [row], nextCursor: null });
        else requests.push("GET file");
        return Response.json({ error: "Introuvable" }, { status: 404 });
      }
      if (requests.length && path === ownedPlacesUrl) {
        requests.push("GET catalogue");
        return catalogue();
      }
      return normal(path, options);
    });
    await openManagement(direct);
    for (const label of ["Ouvrir la liste d’attente", "Accepter"]) {
      const button = () => [...host.querySelectorAll("button")].find(el => el.textContent === label);
      await vi.waitFor(() => expect(button()).toBeEnabled());
      await act(async () => button()!.click());
    }
    return requests;
  }

  it.each([[true, false], [false, false], [true, true]])(
    "ferme la gestion après transfert pendant la décision de file (lien direct %s, réponse perdue %s)", async (direct, lost) => {
      const requests = await decideInQueue(direct, () => Response.json([]), lost);
      await vi.waitFor(() => expect(host).toHaveTextContent(/ne fait (pas|plus) partie des commerces/));
      expect(host).not.toHaveTextContent("Cliente de recette");
      expect(host.querySelector("#owned-profile-name")).toBeNull();
      expect(requests).toEqual(["PATCH décision", ...(lost ? ["GET file"] : []), "GET catalogue"]);
    });

  it("ne déduit pas un transfert du seul refus d’une décision et permet de relire le catalogue", async () => {
    let unavailable = true;
    const requests = await decideInQueue(true, () => unavailable
      ? Response.json({ error: "Indisponible" }, { status: 503 }) : Response.json([withWaitlist]));
    await vi.waitFor(() => expect(rightsButtons()).toHaveLength(1));
    expect(host).not.toHaveTextContent("Cliente de recette");
    expect(host.querySelector("#owned-profile-name")).toHaveValue(ownedPlace.name);
    unavailable = false;
    await act(async () => rightsButtons()[0].click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Ouvrir la liste d’attente"));
    expect(requests).toEqual(["PATCH décision", "GET catalogue", "GET catalogue"]);
  });

  it.each([
    [true, false], [false, false], [true, true], [false, true],
  ])("ferme la gestion après transfert pendant le réglage de la liste d’attente (lien direct %s, reçu perdu %s)",
    async (direct, lost) => {
      const requests = await toggleWaitlist(direct, lost, () => Response.json([]));
      await vi.waitFor(() => expect(host).toHaveTextContent(/ne fait (pas|plus) partie des commerces/));
      expect(host.querySelector("#owned-profile-name, [data-gallery], #post-title")).toBeNull();
      expect(host.querySelector('[aria-label="Liste d’attente publique"]')).toBeNull();
      expect(requests).toEqual(["PUT réglages", "GET catalogue"]);
    });

  it.each([true, false])("garde le brouillon si le réglage n’a pas été tenté (lien direct %s)", async direct => {
    const requests = await toggleWaitlist(direct, false, () => Response.json([withWaitlist]), "unavailable");
    await vi.waitFor(() => expect(host).toHaveTextContent("Le réglage n’a pas été enregistré."));
    expect(host.querySelector("#owned-profile-name")).toHaveValue("Mon brouillon");
    expect(host).not.toHaveTextContent("La liste d’attente est ouverte.");
    expect(requests).toEqual(["PUT réglages"]);
  });

  it.each(["saved", "changed"] as const)("revérifie la gestion même si le réglage demandé est déjà enregistré (%s)", async result => {
    const requests = await toggleWaitlist(true, false, () => Response.json([]), result);
    await vi.waitFor(() => expect(host.querySelector("#owned-profile-name")).toBeNull());
    expect(host).toHaveTextContent(/ne fait (pas|plus) partie des commerces/);
    expect(requests).toEqual([result === "saved" ? "PUT réglages" : "GET public", "GET catalogue"]);
  });

  it.each([false, true])("préserve la gestion et relit la liste d’attente si le catalogue confirme encore la fiche (reçu perdu %s)",
    async lost => {
      const requests = await toggleWaitlist(true, lost, () => Response.json([withWaitlist]));
      await vi.waitFor(() => expect(host).toHaveTextContent("La liste d’attente est ouverte."));
      expect(host.querySelector("#owned-profile-name")).toHaveValue("Mon brouillon");
      expect(host.textContent?.includes("Ce compte n’est pas autorisé à modifier la liste")).toBe(!lost);
      expect(requests).toEqual(["PUT réglages", "GET catalogue", "GET public"]);
    });

  it("conserve le brouillon sans confirmer la liste d’attente si le catalogue est indisponible", async () => {
    const requests = await toggleWaitlist(true, true, () => Response.json({ error: "Indisponible" }, { status: 503 }));
    await vi.waitFor(() => expect(host.querySelector('[aria-label="Liste d’attente publique"]')).toBeNull());
    expect(host.querySelector("#owned-profile-name")).toHaveValue("Mon brouillon");
    expect(requests).toEqual(["PUT réglages", "GET catalogue"]);
  });

  it.each([
    [true, false, true], [false, false, false], [true, true, false], [false, true, true],
  ])("propose de relire les droits après une panne du catalogue sans répéter le réglage (lien direct %s, réponse perdue %s, transfert %s)",
    async (direct, lost, transferred) => {
      let offline = true;
      const requests = await toggleWaitlist(direct, lost, () => offline
        ? Response.json({ error: "Indisponible" }, { status: 503 })
        : Response.json(transferred ? [] : [withWaitlist]));
      await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier vos droits de gestion."));
      expect(rightsButtons()).toHaveLength(1);
      expect(host.textContent?.includes("La modification de la liste d’attente a été refusée.")).toBe(!lost);
      expect(host.querySelector("#owned-profile-name")).toHaveValue("Mon brouillon");
      expect(host.querySelector('[aria-label="Liste d’attente publique"]')).toBeNull();
      expect(requests).toEqual(["PUT réglages", "GET catalogue"]);

      offline = false;
      await act(async () => rightsButtons()[0].click());
      if (transferred) {
        await vi.waitFor(() => expect(host).toHaveTextContent(/ne fait (pas|plus) partie des commerces/));
        expect(host.querySelector("#owned-profile-name")).toBeNull();
      } else {
        await vi.waitFor(() => expect(host).toHaveTextContent("La liste d’attente est ouverte."));
        expect(host.querySelector("#owned-profile-name")).toHaveValue("Mon brouillon");
      }
      expect(rightsButtons()).toHaveLength(0);
      expect(requests).toEqual(["PUT réglages", "GET catalogue", "GET catalogue", ...(transferred ? [] : ["GET public"])]);
    });

  const ownerHistoryUrl = "/api/v1/browser/places/" + placeId + "/history?account=qa-owner";
  const ownerSpecialHoursUrl = "/api/v1/browser/places/" + placeId + "/special-hours?account=qa-owner";
  const ownerHoursUrl = "/api/v1/browser/places/" + placeId + "/hours?account=qa-owner";
  const ownerAddressUrl = "/api/v1/browser/places/" + placeId + "/address?account=qa-owner";
  const address = { id: placeId, address: "12 rue de recette", city: ownedPlace.city, region: "Québec",
    postal_code: null, latitude: null, longitude: null };
  const sections = {
    profil: { endpoint: ownerProfileUrl, selector: "#owned-profile-name", initial: ownedPlace.name, draft: "Nouvelle enseigne" },
    coordonnées: { endpoint: ownerContactUrl, selector: "#owned-contact-phone", initial: "", draft: "514 555-0123" },
    "horaires spéciaux": { endpoint: ownerSpecialHoursUrl, selector: "[aria-label='Modifier mes heures spéciales'] input[placeholder]",
      initial: "Fermeture", draft: "Congé exceptionnel" },
    histoire: { endpoint: ownerHistoryUrl, selector: "[aria-label='Modifier l’histoire du commerce'] textarea",
      initial: "Depuis 1990", draft: "Depuis 1991" },
    horaires: { endpoint: ownerHoursUrl, selector: "#h-monday-0-o", initial: "09:00", draft: "08:00" },
    adresse: { endpoint: ownerAddressUrl, selector: "#owned-address-line1", initial: address.address, draft: "24 rue du reçu" },
  };
  async function editBeforeTransfer(direct: boolean, lostReceipt: boolean, catalogue: () => Response,
    section: keyof typeof sections = "profil") {
    const { endpoint, selector, initial, draft } = sections[section];
    signedIn = true;
    const normal = apiMock([], [ownedPlace]);
    const requests: string[] = [];
    let submitted = false;
    let missingOnReadback = lostReceipt;
    vi.stubGlobal("fetch", async (path: string, options?: RequestInit) => {
      if (path === endpoint && options?.method === "PUT") {
        submitted = true;
        requests.push(`PUT ${section}`);
        if (lostReceipt) throw new TypeError("Réponse interrompue");
        return Response.json({ error: "Fiche introuvable" }, { status: 404 });
      }
      if (submitted && path === "/api/v1/browser/me") requests.push("GET session");
      if (submitted && path === ownedPlacesUrl) {
        requests.push("GET catalogue");
        return catalogue();
      }
      if (submitted && path === endpoint) {
        requests.push(`GET ${section}`);
        if (missingOnReadback) {
          missingOnReadback = false;
          return Response.json({ error: "Introuvable" }, { status: 404 });
        }
      }
      if (path === ownerHistoryUrl && section === "histoire") return Response.json({
        id: placeId, founding_year: 1990, business_history: initial,
      });
      if (path === ownerSpecialHoursUrl && section === "horaires spéciaux") return Response.json({
        id: placeId, special_hours: { "2026-12-25": { closed: true, blocks: [], note: initial } },
      });
      if (path === ownerHoursUrl && section === "horaires") return Response.json({ id: placeId, hours_json: null, hours: null });
      if (path === ownerAddressUrl && section === "adresse") return Response.json(address);
      if (path === ownerContactUrl) return Response.json({ id: placeId, phone: null, website: null });
      return normal(path, options);
    });
    await openManagement(direct);
    await vi.waitFor(() => expect(host.querySelector(selector)).toHaveValue(initial));
    const field = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
    const form = field.form ?? field.closest<HTMLElement>("section")!;
    const label = section === "histoire" ? "Enregistrer l’histoire"
      : section === "horaires spéciaux" ? "Enregistrer les heures spéciales" : "Enregistrer les heures";
    const save = field.form ? form.querySelector<HTMLButtonElement>("button[type=submit]")!
      : [...form.querySelectorAll("button")].find(item => item.textContent === label)!;
    const submit = () => field.form ? field.form.requestSubmit() : save.click();
    await act(async () => {
      const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, draft);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(save).toBeEnabled();
    await act(async () => submit());
    return { form, field, requests, save, submit };
  }

  it.each([
    [true, false], [false, false], [true, true], [false, true],
  ])("ferme la gestion après un 404 des coordonnées confirmé par le catalogue (lien direct %s, reçu perdu %s)",
    async (direct, lostReceipt) => {
      const { requests } = await editBeforeTransfer(direct, lostReceipt, () => Response.json([]), "coordonnées");
      await vi.waitFor(() => expect(host).toHaveTextContent(/ne fait (pas|plus) partie des commerces/));
      expect(host.querySelector("#owned-contact-phone, #owned-profile-name, [data-gallery], #post-title")).toBeNull();
      expect(requests).toEqual(["PUT coordonnées", ...(lostReceipt ? ["GET coordonnées"] : []), "GET catalogue"]);
    });

  it.each([true, false])("garde le téléphone en brouillon sans rejouer le PUT des coordonnées (panne %s)", async outage => {
    let unavailable = outage;
    const { form, field, requests, submit } = await editBeforeTransfer(true, false, () => unavailable
      ? Response.json({ error: "Indisponible" }, { status: 503 }) : Response.json([ownedPlace]), "coordonnées");
    const save = form.querySelector("button[type=submit]");
    await vi.waitFor(() => expect(form).toHaveTextContent("Votre brouillon est conservé"));
    await vi.waitFor(() => expect(cache.isFetching()).toBe(0));
    expect(save).toBeDisabled();
    expect(field).toHaveValue("514 555-0123");
    await act(async () => submit());
    expect(requests).toEqual(["PUT coordonnées", "GET catalogue"]);
    unavailable = false;
    const retry = [...form.querySelectorAll("button")].find(item => item.textContent === "Réessayer");
    await act(async () => retry!.click());
    await vi.waitFor(() => expect(save).toBeEnabled());
    expect(field).toHaveValue("514 555-0123");
    expect(form).not.toHaveTextContent("Introuvable");
    expect(requests).toEqual(["PUT coordonnées", "GET catalogue", "GET catalogue", "GET coordonnées"]);
  });

  it("masque la gestion si la session change pendant le contrôle des coordonnées", async () => {
    const { requests } = await editBeforeTransfer(false, false,
      () => Response.json({ error: "Session modifiée" }, { status: 409 }), "coordonnées");
    await vi.waitFor(() => expect(host).toHaveTextContent("Vérifier ma connexion"));
    expect(host.querySelector("#owned-contact-phone, #owned-profile-name, [data-gallery], #post-title")).toBeNull();
    expect(requests).toEqual(["PUT coordonnées", "GET catalogue"]);
  });

  it("tolère une ancienne API sans coordonnées dès la première lecture", async () => {
    signedIn = true;
    const normal = apiMock([], [ownedPlace]);
    const fetchOwned = vi.fn((path: string, options?: RequestInit) => path === ownerContactUrl
      ? Response.json({ error: "Introuvable" }, { status: 404 }) : normal(path, options));
    vi.stubGlobal("fetch", fetchOwned);
    await openManagement(false);
    await vi.waitFor(() => expect(host.querySelector("#owned-profile-name")).toHaveValue(ownedPlace.name));
    await vi.waitFor(() => expect(cache.isFetching()).toBe(0));
    expect(host.querySelector("#owned-contact-phone")).toBeNull();
    expect(fetchOwned.mock.calls.filter(([url]) => url === ownedPlacesUrl)).toHaveLength(1);
    expect(fetchOwned.mock.calls.filter(([url]) => url === ownerContactUrl)).toHaveLength(1);
  });

  describe.each(["adresse", "horaires", "horaires spéciaux", "histoire"] as const)("%s", section => {
    const { endpoint, selector, draft } = sections[section];

    it.each([
      [true, false], [false, false], [true, true], [false, true],
    ])("ferme la gestion après un 404 de la section confirmé par le catalogue (lien direct %s, reçu perdu %s)",
      async (direct, lostReceipt) => {
        const { requests } = await editBeforeTransfer(direct, lostReceipt, () => Response.json([]), section);
        await vi.waitFor(() => expect(host).toHaveTextContent(/ne fait (pas|plus) partie des commerces/));
        expect(host.querySelector(selector)).toBeNull();
        expect(host.querySelector("#h-monday-0-o, #owned-address-line1, #owned-contact-phone, #owned-profile-name, [data-gallery], #post-title")).toBeNull();
        expect(requests).toEqual([`PUT ${section}`, ...(lostReceipt ? [`GET ${section}`] : []), "GET catalogue"]);
      });

    it.each([
      [true, false], [false, false], [true, true], [false, true],
    ])("conserve la saisie sans rejouer le PUT après le 404 (panne %s, reçu perdu %s)", async (outage, lostReceipt) => {
      let unavailable = outage;
      const { form, field, requests, save, submit } = await editBeforeTransfer(true, lostReceipt, () => unavailable
        ? Response.json({ error: "Indisponible" }, { status: 503 }) : Response.json([ownedPlace]), section);
      const beforeRetry = [`PUT ${section}`, ...(lostReceipt ? [`GET ${section}`] : []), "GET catalogue"];
      await vi.waitFor(() => expect(form).toHaveTextContent(section === "adresse" ? "Votre brouillon est conservé" : "Votre saisie est conservée"));
      await vi.waitFor(() => expect(cache.isFetching()).toBe(0));
      if (section === "horaires spéciaux") {
        // Special dates stay hidden until the same account has been verified.
        expect(host.querySelector(selector)).toBeNull();
        expect(save).not.toBeInTheDocument();
        expect(requests).toEqual(beforeRetry);
        const retry = [...form.querySelectorAll("button")].find(item => item.textContent === "Vérifier ma connexion");
        const checks = ["GET session", "GET catalogue"];
        if (unavailable) {
          await act(async () => retry!.click());
          await vi.waitFor(() => expect(retry).toBeEnabled());
          expect(host.querySelector(selector)).toBeNull();
          expect(requests).toEqual([...beforeRetry, ...checks]);
        }
        unavailable = false;
        await act(async () => retry!.click());
        await vi.waitFor(() => expect(host.querySelector(selector)).toHaveValue(draft));
        expect(requests).toEqual([...beforeRetry, ...(outage ? checks : []), ...checks, `GET ${section}`]);
        return;
      }
      expect(form).toBeInTheDocument();
      expect(save).toBeDisabled();
      expect(field).toHaveValue(draft);
      if (section === "adresse") expect(host.querySelector("h2 + p")).not.toHaveTextContent(draft);
      else expect(form).not.toHaveTextContent(section === "histoire" ? "Historique enregistré." : "Heures enregistrées.");
      await act(async () => submit());
      expect(requests).toEqual(beforeRetry);
      unavailable = false;
      const retry = [...form.querySelectorAll("button")].find(item => item.textContent === "Réessayer");
      await act(async () => retry!.click());
      await vi.waitFor(() => expect(save).toBeEnabled());
      expect(field).toHaveValue(draft);
      expect(form).not.toHaveTextContent("Introuvable");
      expect(requests).toEqual([...beforeRetry, ...(section === "histoire" ? ["GET session"] : []), "GET catalogue", `GET ${section}`]);
    });

    it("masque la gestion si la session change pendant le contrôle de la section", async () => {
      const { requests } = await editBeforeTransfer(false, false,
        () => Response.json({ error: "Session modifiée" }, { status: 409 }), section);
      // The special-hours panel also offers this button while the catalogue
      // check is pending. Wait for the account refusal from the workspace.
      await vi.waitFor(() => expect(host).toHaveTextContent("Session modifiée"));
      expect(host).toHaveTextContent("Vérifier ma connexion");
      expect(host.querySelector(selector)).toBeNull();
      expect(host.querySelector("#h-monday-0-o, #owned-address-line1, #owned-profile-name, [data-gallery], #post-title")).toBeNull();
      expect(requests).toEqual([`PUT ${section}`, "GET catalogue"]);
    });

    it("tolère une ancienne API sans cette section dès la première lecture", async () => {
      signedIn = true;
      const normal = apiMock([], [ownedPlace]);
      const fetchOwned = vi.fn((path: string, options?: RequestInit) => path === endpoint
        ? Response.json({ error: "Introuvable" }, { status: 404 }) : normal(path, options));
      vi.stubGlobal("fetch", fetchOwned);
      await openManagement(false);
      await vi.waitFor(() => expect(host.querySelector("#owned-profile-name")).toHaveValue(ownedPlace.name));
      await vi.waitFor(() => expect(cache.isFetching()).toBe(0));
      expect(host.querySelector(selector)).toBeNull();
      if (section === "horaires spéciaux") expect(host.querySelector("[aria-label='Modifier mes heures spéciales']")).toBeNull();
      expect(fetchOwned.mock.calls.filter(([url]) => url === ownedPlacesUrl)).toHaveLength(1);
      expect(fetchOwned.mock.calls.filter(([url]) => url === endpoint)).toHaveLength(1);
    });
  });

  it.each([true, false])("ferme la gestion après un PUT 404 et un retrait confirmé du catalogue (lien direct %s)", async direct => {
    const { requests } = await editBeforeTransfer(direct, false, () => Response.json([]));
    await vi.waitFor(() => expect(host).toHaveTextContent(/ne fait (pas|plus) partie des commerces/));
    expect(host.querySelector("#owned-profile-name, [data-gallery], #post-title")).toBeNull();
    expect(requests).toEqual(["PUT profil", "GET catalogue"]);
  });

  it("revérifie aussi la gestion si la relecture du reçu échoue en 404", async () => {
    const { requests } = await editBeforeTransfer(false, true, () => Response.json([]));
    await vi.waitFor(() => expect(host).toHaveTextContent("ne fait plus partie des commerces"));
    expect(requests).toEqual(["PUT profil", "GET profil", "GET catalogue"]);
  });

  it.each([true, false])("préserve le brouillon après un catalogue 503 sans renvoyer le PUT (lien direct %s)", async direct => {
    let outage = true;
    const { form, field, requests, submit } = await editBeforeTransfer(direct, false, () => outage
      ? Response.json({ error: "Indisponible" }, { status: 503 }) : Response.json([ownedPlace]));
    const save = form.querySelector("button[type=submit]");
    await vi.waitFor(() => expect(form).toHaveTextContent("Votre brouillon est conservé"));
    await vi.waitFor(() => expect(cache.isFetching()).toBe(0));
    expect(field).toHaveValue("Nouvelle enseigne");
    expect(save).toBeDisabled();
    await act(async () => submit());
    expect(requests).toEqual(["PUT profil", "GET catalogue"]);
    expect(form).toBeInTheDocument();
    outage = false;
    const retry = [...form.querySelectorAll("button")].find(item => item.textContent === "Réessayer");
    await act(async () => retry!.click());
    await vi.waitFor(() => expect(save).toBeEnabled());
    expect(field).toHaveValue("Nouvelle enseigne");
    expect(form).not.toHaveTextContent("Introuvable");
    expect(requests).toEqual(["PUT profil", "GET catalogue", "GET catalogue", "GET profil"]);
  });

  it.each([
    [true, 409], [false, 409], [true, 401], [false, 401],
  ] as const)("retire les commandes en cas de refus de session (lien direct %s, statut %s)", async (direct, status) => {
    const { requests } = await editBeforeTransfer(direct, false,
      () => Response.json({ error: status === 409 ? "Session modifiée" : "Session expirée" }, { status }));
    await vi.waitFor(() => expect(host).toHaveTextContent("Vérifier ma connexion"));
    expect(host).not.toHaveTextContent("Revérifier mes droits");
    expect(host.querySelector("#owned-profile-name, [data-gallery], #post-title")).toBeNull();
    expect(requests).toEqual(["PUT profil", "GET catalogue"]);
  });
});

describe("verified address in the merchant heading", () => {
  const other = { id: "a54c1742-3806-4e7c-87f5-e31707c803dc", name: "Autre commerce", city: "Québec" };
  const original = { id: placeId, address: "12 rue de recette", city: ownedPlace.city, region: "Québec",
    postal_code: null, latitude: null, longitude: null };
  const moved = { ...original, address: "24 rue du reçu", city: "Laval" };
  const newer = { ...original, address: "36 rue de la relecture", city: "Longueuil" };
  const otherAddress = { ...original, id: other.id, address: "45 rue de l’autre commerce", city: other.city };
  const endpoint = (id: string) => `/api/v1/browser/places/${id}/address?account=qa-owner`;
  const headerAddress = () => host.querySelector("h2")?.nextElementSibling;
  const hasButton = (label: string) => [...host.querySelectorAll("button")].find(button => button.textContent?.trim() === label);
  const listingCard = (name: string) => [...host.querySelectorAll("button")].find(button => button.textContent?.startsWith(name));
  function prepare(readAddress: () => Response, writeAddress: () => Response | Promise<Response>, catalogue = ownedPlace) {
    signedIn = true;
    const normal = apiMock([], [catalogue, other]);
    const fetchOwned = vi.fn((path: string, options?: RequestInit) => {
      if (path === endpoint(placeId)) return options?.method === "PUT" ? writeAddress() : readAddress();
      if (path === endpoint(other.id) && options?.method === "GET") return Response.json(otherAddress);
      return normal(path, options);
    });
    vi.stubGlobal("fetch", fetchOwned);
    return fetchOwned;
  }
  async function edit() {
    await vi.waitFor(() => expect(host.querySelector("#owned-address-line1")).toHaveValue(original.address));
    await act(async () => {
      for (const [field, value] of [["line1", moved.address], ["city", moved.city]]) {
        const input = host.querySelector<HTMLInputElement>(`#owned-address-${field}`)!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    expect(hasButton("Enregistrer l’adresse")).toBeEnabled();
  }

  it.each(["direct receipt", "exact readback"])("shows the confirmed street and city without refreshing ownership or trusting draft input (%s)", async result => {
    let source = original;
    const fetchOwned = prepare(() => Response.json(source), () => {
      source = moved;
      return result === "exact readback" ? Response.json({ error: "Réponse perdue" }, { status: 408 }) : Response.json(moved);
    });
    await open(ownedListingManageUrl(placeId));
    await edit();
    expect(headerAddress()).toHaveTextContent(ownedPlace.city);
    expect(headerAddress()).not.toHaveTextContent(moved.city);
    expect(headerAddress()).not.toHaveTextContent(moved.address);
    const catalogueReads = fetchOwned.mock.calls.filter(([path]) => path === ownedPlacesUrl).length;
    await act(async () => hasButton("Enregistrer l’adresse")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Adresse enregistrée."));
    expect(headerAddress()).toHaveTextContent(`${moved.city} · ${moved.address}`);
    expect(fetchOwned.mock.calls.filter(([path]) => path === ownedPlacesUrl)).toHaveLength(catalogueReads);
    expect(fetchOwned.mock.calls.filter(([path]) => path === endpoint(placeId)).map(([, options]) => options?.method))
      .toEqual(result === "exact readback" ? ["GET", "PUT", "GET"] : ["GET", "PUT"]);
  });

  it("omits a formerly displayed street if the exact address read returns null", async () => {
    const prior = { ...ownedPlace, address: original.address };
    const fetchOwned = prepare(() => Response.json({ ...original, address: null, city: moved.city }), vi.fn(), prior);
    await open(ownedListingManageUrl(placeId));
    await vi.waitFor(() => expect(host.querySelector("#owned-address-line1")).toHaveValue(""));
    expect(headerAddress()?.textContent?.trim()).toBe(moved.city);
    expect(fetchOwned.mock.calls.filter(([path]) => path === endpoint(placeId)).map(([, options]) => options?.method)).toEqual(["GET"]);
  });

  it.each(["different", "same"])("does not replace a fresh header when an older save arrives after selecting a %s listing", async selection => {
    let returnWrite!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { returnWrite = resolve; });
    let source = original;
    const fetchOwned = prepare(() => Response.json(source), () => pending);
    await open(ownedMerchantUrl);
    await vi.waitFor(() => expect(listingCard(ownedPlace.name)).toBeEnabled());
    await act(async () => listingCard(ownedPlace.name)!.click());
    await edit();
    await act(async () => hasButton("Enregistrer l’adresse")!.click());
    await vi.waitFor(() => expect(fetchOwned.mock.calls.some(([path, options]) => path === endpoint(placeId) && options?.method === "PUT")).toBe(true));
    await act(async () => hasButton("Retour aux fiches")!.click());
    source = newer;
    const place = selection === "different" ? other : ownedPlace;
    const current = selection === "different" ? otherAddress : newer;
    await act(async () => listingCard(place.name)!.click());
    await vi.waitFor(() => expect(host.querySelector("#owned-address-line1")).toHaveValue(current.address));
    await act(async () => returnWrite(Response.json(moved)));
    await settle();
    expect(host.querySelector("h2")).toHaveTextContent(place.name);
    expect(headerAddress()).toHaveTextContent(`${current.city} · ${current.address}`);
    expect(host.querySelector("#owned-address-line1")).toHaveValue(current.address);
    expect(fetchOwned.mock.calls.filter(([, options]) => options?.method === "PUT").map(([path]) => path)).toEqual([endpoint(placeId)]);
  });
});

describe("entry to the owned merchant catalogue", () => {
  it.each([ownedListingManageUrl(placeId), ownedListingReviewManagementUrl(placeId)])(
    "offers a private catalogue retry when the browser reports an offline network (%s)", async path => {
      signedIn = true;
      const normal = apiMock([], [ownedPlace]);
      let attempts = 0;
      const fetchOwned = vi.fn(async (url: string, options?: RequestInit) => {
        if (url === ownedPlacesUrl && ++attempts === 1) throw new TypeError("Lecture interrompue");
        return normal(url, options);
      });
      vi.stubGlobal("fetch", fetchOwned);
      const wasOnline = onlineManager.isOnline();
      try {
        await act(async () => onlineManager.setOnline(false));
        await open(path);
        const retry = () => [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer");
        await vi.waitFor(() => expect(retry()).toBeEnabled());
        expect(host).not.toHaveTextContent(ownedPlace.name);
        expect(host.querySelector("[data-review]")).toBeNull();
        expect(attempts).toBe(1);

        await act(async () => retry()!.click());
        await vi.waitFor(() => expect(host).toHaveTextContent(ownedPlace.name));
        const catalogueReads = fetchOwned.mock.calls.filter(([url]) => url.startsWith("/api/v1/browser/me/places"));
        expect(catalogueReads.length).toBeGreaterThanOrEqual(2);
        expect(catalogueReads.every(([url, options]) => url === ownedPlacesUrl && options?.method === "GET")).toBe(true);
        expect(fetchOwned.mock.calls.every(([, options]) => options?.method === "GET")).toBe(true);
      } finally {
        await act(async () => onlineManager.setOnline(wasOnline));
      }
    },
  );

  it("keeps the merchant destination through login and opens the owned creation form", async () => {
    const fetchOwned = apiMock();
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedMerchantUrl);
    expect(host.textContent).toContain("ajouter votre entreprise à l’annuaire");
    expect(host.querySelector("summary")).toBeNull();
    expect(fetchOwned.mock.calls.map(([url]) => url)).toEqual(["/api/v1/browser/me"]);

    signedIn = true;
    const login = Array.from(host.querySelectorAll("button")).find(b => b.textContent === "Session de recette prête");
    expect(login).toBeDefined();
    await act(async () => login?.click());
    await settle();

    expect(host.querySelector('nav[aria-label="Espace QMAPS"] [aria-pressed="true"]')?.textContent).toBe("Mon commerce");
    expect(host.querySelector("summary")?.textContent?.trim()).toBe("Créer ma fiche");
    expect(fetchOwned.mock.calls.map(([url]) => url)).toContain(ownedPlacesUrl);
    expect(fetchOwned.mock.calls.some(([url]) => url.startsWith("/api/v1/browser/places?"))).toBe(false);
  });

  it("rechecks an expired merchant catalogue session and restores the same merchant URL after login", async () => {
    const identity = "/api/v1/browser/me";
    const normal = apiMock([], [ownedPlace]);
    const button = (label: string) => [...host.querySelectorAll("button")].find(item => item.textContent === label);
    const address = () => host.querySelector("[data-workspace-location]")?.textContent;
    const requests = () => fetchOwned.mock.calls.map(([path]) => path)
      .filter(path => path === identity || path === ownedPlacesUrl);
    signedIn = true;
    let expired = false;
    const fetchOwned = vi.fn(async (path: string, options?: RequestInit) => {
      if (path === ownedPlacesUrl && !expired) {
        expired = true;
        signedIn = false;
        return Response.json({ error: "Session expirée" }, { status: 401 });
      }
      return normal(path, options);
    });
    vi.stubGlobal("fetch", fetchOwned);

    await open(ownedMerchantUrl, true);
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Session expirée"));
    expect(button("Vérifier ma connexion")).toBeEnabled();
    expect(button("Réessayer de charger mes commerces")).toBeUndefined();
    expect(host.querySelector("details form")).toBeNull();
    expect(requests()).toEqual([identity, ownedPlacesUrl]);

    await act(async () => button("Vérifier ma connexion")!.click());
    await vi.waitFor(() => expect(button("Session de recette prête")).toBeEnabled());
    expect(host.textContent).toContain("ajouter votre entreprise à l’annuaire");
    expect(address()).toBe(ownedMerchantUrl);
    expect(requests()).toEqual([identity, ownedPlacesUrl, identity]);

    signedIn = true;
    await act(async () => button("Session de recette prête")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(ownedPlace.name));
    expect(address()).toBe(ownedMerchantUrl);
    expect(requests()).toEqual([identity, ownedPlacesUrl, identity, identity, ownedPlacesUrl]);
    expect(fetchOwned.mock.calls.every(([, options]) => options?.method === "GET")).toBe(true);
  });

  it("rechecks a changed merchant opened from the internal tab before loading only the new account’s listings", async () => {
    const identity = "/api/v1/browser/me";
    const otherCatalogue = "/api/v1/browser/me/places?account=qa-other";
    const otherPlace = { id: "603be0b3-4f8d-4aa4-993b-1cacbb1878a9", name: "Commerce du nouveau compte", city: "Laval" };
    const normal = apiMock();
    let current = "qa-owner";
    const fetchOwned = vi.fn(async (path: string, options?: RequestInit) => {
      if (path === identity) return Response.json({ id: current, handle: current, roles: ["user"] });
      if (path === ownedPlacesUrl) return current === "qa-owner" ? Response.json([ownedPlace])
        : Response.json({ error: "Session modifiée" }, { status: 409 });
      if (path === otherCatalogue) return Response.json([otherPlace]);
      return normal(path, options);
    });
    const button = (label: string) => [...host.querySelectorAll("button")].find(item => item.textContent === label);
    const requests = () => fetchOwned.mock.calls.map(([path]) => path)
      .filter(path => path === identity || path === ownedPlacesUrl || path === otherCatalogue);
    vi.stubGlobal("fetch", fetchOwned);

    await open(ownedAccountUrl, true);
    await vi.waitFor(() => expect(button("Mon commerce")).toBeEnabled());
    await act(async () => button("Mon commerce")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(ownedPlace.name));
    current = "qa-other";
    await act(async () => { await cache.refetchQueries({ queryKey: ["qmaps-owned-places", "qa-owner", "merchant"], exact: true }); });
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("Session modifiée"));
    expect(button("Vérifier ma connexion")).toBeEnabled();
    expect(button("Réessayer de charger mes commerces")).toBeUndefined();
    expect(host).not.toHaveTextContent(ownedPlace.name);
    expect(host.querySelector("details form")).toBeNull();
    expect(requests()).toEqual([identity, ownedPlacesUrl, ownedPlacesUrl]);

    await act(async () => button("Vérifier ma connexion")!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(otherPlace.name));
    expect(host.querySelector("[data-workspace-location]")?.textContent).toBe(ownedMerchantUrl);
    expect(host.querySelector('nav[aria-label="Espace QMAPS"] [aria-pressed="true"]')).toHaveTextContent("Mon commerce");
    expect(host).not.toHaveTextContent(ownedPlace.name);
    expect(requests()).toEqual([identity, ownedPlacesUrl, ownedPlacesUrl, identity, otherCatalogue]);
    expect(fetchOwned.mock.calls.every(([, options]) => options?.method === "GET")).toBe(true);
  });

  it.each([[409, "Catalogue à vérifier"], [503, "Catalogue indisponible"]] as const)(
    "retries an ordinary catalogue read without rechecking the browser account (%s)", async (status, error) => {
      const normal = apiMock([], [ownedPlace]);
      signedIn = true;
      let unavailable = true;
      const fetchOwned = vi.fn(async (path: string, options?: RequestInit) => {
        if (path === ownedPlacesUrl && unavailable) {
          unavailable = false;
          return Response.json({ error }, { status });
        }
        return normal(path, options);
      });
      vi.stubGlobal("fetch", fetchOwned);
      await open(ownedMerchantUrl);
      await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent(error));
      const controls = [...host.querySelectorAll("button")];
      const retry = controls.find(item => item.textContent === "Réessayer de charger mes commerces");
      expect(retry).toBeEnabled();
      expect(controls.find(item => item.textContent === "Vérifier ma connexion")).toBeUndefined();
      await act(async () => retry!.click());
      await vi.waitFor(() => expect(host).toHaveTextContent(ownedPlace.name));
      expect(fetchOwned.mock.calls.map(([path]) => path).filter(path => path === ownedPlacesUrl || path === "/api/v1/browser/me"))
        .toEqual(["/api/v1/browser/me", ownedPlacesUrl, ownedPlacesUrl]);
    },
  );

  it.each([
    ["qa-new-viewer", "La session QMAPS a changé"],
    [null, "Votre session QMAPS a expiré"],
  ])("holds creation when the listing form outlives its session (%s)", async (next, message) => {
    const { fetchOwned, posts, changeSession, restoreSession } = listedCreation(next);
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedMerchantUrl);
    await vi.waitFor(() => expect(host.querySelector("details form")).not.toBeNull());
    fillCreation();
    changeSession();

    await act(async () => submitCreation());
    await vi.waitFor(() => expect(host).toHaveTextContent(message));
    expect(posts).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLInputElement>("#place-name")?.value).toBe(listingDraft.name);
    expect(host.querySelector<HTMLInputElement>("#place-address")?.value).toBe(listingDraft.address);

    restoreSession();
    await act(async () => submitCreation());
    await vi.waitFor(() => expect(host).toHaveTextContent("Fiche créée"));
    expect(posts).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(posts.mock.calls[0][0].body))).toEqual(listingDraft);
    expect(host.querySelector<HTMLInputElement>("#place-name")?.value).toBe("");
    expect(fetchOwned.mock.calls.filter(([url]) => url === "/api/v1/browser/me")).toHaveLength(3);
  });

  it("lie la création historique au compte vérifié même si la session change après la lecture", async () => {
    const { fetchOwned, posts } = listedCreation();
    let refuse!: (response: Response) => void;
    posts.mockImplementationOnce(() => new Promise<Response>(resolve => { refuse = resolve; }));
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedMerchantUrl);
    await vi.waitFor(() => expect(host.querySelector("details form")).not.toBeNull());
    const panel = host.querySelector("details")!;
    panel.open = true;
    fillCreation();
    await act(async () => submitCreation());
    expect(posts).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(posts.mock.calls[0][0].body))).toEqual(listingDraft);
    // The form renders the pending attempt before the server replies.
    await act(async () => refuse(Response.json({ error: "Session modifiée" }, { status: 409 })));
    expect(host).toHaveTextContent("Retrouvez le compte initial");
    expect(panel.open).toBe(true);
    expect(host).not.toHaveTextContent("Fiche créée");
    expect(sessionStorage.getItem("qmaps:place-creation:qa-owner")).toBeNull();
    for (const [key, value] of Object.entries(listingDraft)) {
      expect(host.querySelector(`#place-${key}`)).toHaveValue(value);
    }
    await act(async () => submitCreation());
    expect(posts).toHaveBeenCalledTimes(2);
    expect(host).toHaveTextContent("Fiche créée");
  });

  it("keeps an old API’s ambiguous creation read-only even after the same form is submitted again", async () => {
    const reads = vi.fn(() => Response.json([ownedPlace])).mockImplementationOnce(() => Response.json([]));
    const { fetchOwned, posts } = listedCreation("qa-owner", reads);
    posts.mockResolvedValueOnce(Response.json({ error: "Réponse perdue" }, { status: 503 }));
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedMerchantUrl);
    await vi.waitFor(() => expect(host.querySelector("details form")).not.toBeNull());
    fillCreation();
    await act(async () => submitCreation());
    await vi.waitFor(() => expect(host).toHaveTextContent("La création n’a pas été confirmée."));
    expect(host.querySelector<HTMLInputElement>("#place-name")?.value).toBe(listingDraft.name);
    await act(async () => submitCreation());
    expect(posts).toHaveBeenCalledTimes(1);
    const verify = [...host.querySelectorAll("button")].find(button => button.textContent === "Vérifier la création")!;
    await act(async () => verify.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Relisez vos commerces"));
    expect(reads).toHaveBeenCalledTimes(2);
    expect(posts).toHaveBeenCalledTimes(1);
    expect(host).not.toHaveTextContent("Gérer la fiche créée");
  });

  it("reads the exact keyed receipt after ambiguity without replaying the POST", async () => {
    const normal = apiMock();
    signedIn = true;
    const writes: Array<Record<string, unknown>> = [];
    const reads: string[] = [];
    const fetchOwned = vi.fn(async (url: string, opts?: RequestInit) => {
      if (url.endsWith("/me")) return Response.json({ id: "qa-owner", handle: "qa-owner", roles: ["user"],
        place_creation_request_available: true });
      if (url.includes("/me/place-creations") && opts?.method === "POST") {
        writes.push(JSON.parse(String(opts.body)));
        return Response.json({ error: "Réponse perdue" }, { status: 503 });
      }
      if (url.includes("/me/place-creations/")) {
        reads.push(url);
        return Response.json({ ...ownedPlace, requestId: writes[0].requestId });
      }
      return normal(url, opts);
    });
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedMerchantUrl);
    await vi.waitFor(() => expect(host.querySelector("details form")).not.toBeNull());
    fillCreation();
    await act(async () => submitCreation());
    await vi.waitFor(() => expect(host).toHaveTextContent("La création n’a pas été confirmée."));
    const verify = [...host.querySelectorAll("button")].find(button => button.textContent === "Vérifier la création")!;
    await act(async () => verify.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Gérer la fiche créée"));
    expect(writes).toEqual([{ ...listingDraft, requestId: expect.stringMatching(/^[a-f0-9-]{36}$/) }]);
    expect(reads).toEqual([`/api/v1/browser/me/place-creations/${writes[0].requestId}?account=qa-owner`]);
  });

  it("recovers the exact receipt after a stalled creation response without replaying the POST", async () => {
    signedIn = true;
    const normal = apiMock();
    const storageKey = "qmaps:place-creation:qa-owner";
    const creationPath = "/api/v1/browser/me/place-creations";
    const accountQuery = "?account=qa-owner";
    let lateCreation: ((response: Response) => void) | undefined;
    let receipt: (typeof ownedPlace & { requestId: string }) | undefined;
    const create = vi.fn((options: RequestInit) => {
      receipt = { ...ownedPlace, requestId: JSON.parse(String(options.body)).requestId };
      return new Promise<Response>(resolve => { lateCreation = resolve; });
    });
    const readReceipt = vi.fn(() => Response.json(receipt));
    const fetchOwned = vi.fn(async (url: string, options?: RequestInit) => {
      if (url === "/api/v1/browser/me") return Response.json({ id: "qa-owner", handle: "qa-owner", roles: ["user"],
        place_creation_request_available: true });
      if (url === creationPath + accountQuery && options?.method === "POST") return create(options);
      if (receipt && url === `${creationPath}/${receipt.requestId}${accountQuery}` && options?.method === "GET") {
        return readReceipt();
      }
      return normal(url, options);
    });
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedMerchantUrl);
    await vi.waitFor(() => expect(host.querySelector("details form")).not.toBeNull());
    fillCreation();
    const verify = () => [...host.querySelectorAll("button")].find(button => button.textContent === "Vérifier la création");
    const manage = () => host.querySelector(`a[href="${ownedListingManageUrl(placeId)}"]`);
    vi.useFakeTimers();
    try {
      await act(async () => submitCreation());
      expect(verify()).toBeDisabled();
      const [request] = create.mock.calls[0];
      const requestId = receipt?.requestId;
      expect(JSON.parse(String(request.body))).toEqual({ ...listingDraft, requestId: expect.stringMatching(/^[a-f0-9-]{36}$/) });
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(verify()).toBeEnabled();
      expect(request.signal?.aborted).toBe(true);
      expect(host).toHaveTextContent("La création n’a pas été confirmée.");
      expect(host.querySelector("#place-name")).toHaveValue(listingDraft.name);
      expect(sessionStorage.getItem(storageKey)).toBe(JSON.stringify({ key: requestId, draft: listingDraft, keyed: true }));
      await act(async () => lateCreation?.(Response.json(receipt, { status: 201 })));
      expect(manage()).toBeNull();
      expect(readReceipt).not.toHaveBeenCalled();
      await act(async () => verify()!.click());
      expect(manage()).toHaveTextContent("Gérer la fiche créée");
      expect(sessionStorage.getItem(storageKey)).toBeNull();
      expect(readReceipt).toHaveBeenCalledTimes(1);
      expect(fetchOwned.mock.calls.filter(([, options]) => options?.method === "POST")).toEqual([[creationPath + accountQuery, request]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns the form and preserves the draft when the creation account check stalls", async () => {
    signedIn = true;
    const normal = apiMock();
    const identity = "/api/v1/browser/me";
    const session = Response.json({ id: "qa-owner", handle: "qa-owner", roles: ["user"] });
    let lateIdentity: ((response: Response) => void) | undefined;
    let heldRequest: RequestInit | undefined;
    let holdIdentity = false;
    const writes = vi.fn(() => Response.json(ownedPlace, { status: 201 }));
    const fetchOwned = vi.fn(async (url: string, options?: RequestInit) => {
      if (url === identity && holdIdentity) {
        holdIdentity = false;
        heldRequest = options;
        return new Promise<Response>(resolve => { lateIdentity = resolve; });
      }
      if (options?.method === "POST" && url === "/api/v1/browser/places?account=qa-owner") return writes();
      return normal(url, options);
    });
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedMerchantUrl);
    const form = () => host.querySelector("details form");
    const submit = () => form()?.querySelector("button");
    await vi.waitFor(() => expect(submit()).toBeEnabled());
    fillCreation();
    holdIdentity = true;
    vi.useFakeTimers();
    try {
      await act(async () => submitCreation());
      expect(submit()).toBeDisabled();
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(submit()).toBeEnabled();
      expect(heldRequest?.signal?.aborted).toBe(true);
      expect(form()?.querySelector('[role="alert"]')).toHaveTextContent("Délai de réponse dépassé.");
      for (const [key, value] of Object.entries(listingDraft)) {
        expect(host.querySelector(`#place-${key}`)).toHaveValue(value);
      }
      await act(async () => lateIdentity?.(session));
      expect(writes).not.toHaveBeenCalled();
      await act(async () => submitCreation());
      expect(writes).toHaveBeenCalledTimes(1);
      expect(host).toHaveTextContent("Fiche créée");
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries the same private receipt after a stalled read without creating another listing", async () => {
    signedIn = true;
    const normal = apiMock();
    const current = { id: "qa-owner", handle: "qa-owner", roles: ["user"], place_creation_request_available: true };
    const requestId = "b5c55324-989a-4664-b933-37f9f192ff36";
    const stored = JSON.stringify({ key: requestId, draft: listingDraft, keyed: true });
    const storageKey = "qmaps:place-creation:qa-owner";
    const receiptPath = `/api/v1/browser/me/place-creations/${requestId}?account=qa-owner`;
    sessionStorage.setItem(storageKey, stored);
    let heldRequest: RequestInit | undefined;
    let lateReceipt: ((response: Response) => void) | undefined;
    const readReceipt = vi.fn<(options?: RequestInit) => Promise<Response>>()
      .mockImplementationOnce(options => new Promise<Response>(resolve => {
        heldRequest = options;
        lateReceipt = resolve;
      }))
      .mockResolvedValueOnce(Response.json({ ...ownedPlace, requestId }));
    const fetchOwned = vi.fn(async (url: string, options?: RequestInit) => {
      if (url === "/api/v1/browser/me") return Response.json(current);
      if (url === receiptPath) return readReceipt(options);
      return normal(url, options);
    });
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedMerchantUrl);
    const verify = () => [...host.querySelectorAll("button")].find(button => button.textContent === "Vérifier la création");
    await vi.waitFor(() => expect(verify()).toBeEnabled());
    vi.useFakeTimers();
    try {
      await act(async () => verify()!.click());
      expect(verify()).toBeDisabled();
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(verify()).toBeEnabled();
      expect(heldRequest?.signal?.aborted).toBe(true);
      expect(sessionStorage.getItem(storageKey)).toBe(stored);
      expect(host.querySelector("#place-name")).toHaveValue(listingDraft.name);
      await act(async () => lateReceipt?.(Response.json({ ...ownedPlace, requestId })));
      expect(host).not.toHaveTextContent("Gérer la fiche créée");
      await act(async () => verify()!.click());
      expect(host).toHaveTextContent("Gérer la fiche créée");
      expect(sessionStorage.getItem(storageKey)).toBeNull();
      expect(fetchOwned.mock.calls.filter(([, options]) => options?.method !== "GET")).toEqual([]);
      expect(fetchOwned.mock.calls.filter(([url]) => url === receiptPath)).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves one key in a mixed rollout and retries only the dedicated route on explicit submit", async () => {
    const normal = apiMock();
    signedIn = true;
    let capable = true;
    const writes: Array<{ path: string; draft: Record<string, unknown> }> = [];
    const fetchOwned = vi.fn(async (url: string, opts?: RequestInit) => {
      if (url.endsWith("/me")) return Response.json({ id: "qa-owner", handle: "qa-owner", roles: ["user"],
        ...(capable ? { place_creation_request_available: true } : {}) });
      if (opts?.method === "POST") {
        const draft = JSON.parse(String(opts.body));
        writes.push({ path: url, draft });
        if (writes.length === 1) return Response.json({ error: "Route indisponible" }, { status: 404 });
        return Response.json({ ...ownedPlace, requestId: draft.requestId }, { status: 201 });
      }
      return normal(url, opts);
    });
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedMerchantUrl);
    await vi.waitFor(() => expect(host.querySelector("details form")).not.toBeNull());
    fillCreation();
    await act(async () => submitCreation());
    await vi.waitFor(() => expect(host).toHaveTextContent("Route indisponible"));
    expect(writes).toHaveLength(1);
    capable = false;
    await act(async () => submitCreation());
    await vi.waitFor(() => expect(host).toHaveTextContent("Relisez vos commerces"));
    expect(writes).toHaveLength(1);
    capable = true;
    await act(async () => submitCreation());
    await vi.waitFor(() => expect(host).toHaveTextContent("Gérer la fiche créée"));
    expect(writes).toHaveLength(2);
    expect(writes[0]).toEqual(writes[1]);
    expect(writes[0].path).toBe("/api/v1/browser/me/place-creations?account=qa-owner");
  });

  it("retains the confirmed management link when reloading the catalogue fails, without recreating the listing", async () => {
    const reads = vi.fn(() => Response.json([ownedPlace]))
      .mockImplementationOnce(() => Response.json([]))
      .mockImplementationOnce(() => Response.json({ error: "Liste temporairement indisponible" }, { status: 503 }));
    const { fetchOwned, posts } = listedCreation("qa-owner", reads);
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedMerchantUrl);
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune fiche dans cette liste."));
    fillCreation();
    await act(async () => submitCreation());

    await vi.waitFor(() => expect(host).toHaveTextContent("Liste temporairement indisponible"));
    expect(host).toHaveTextContent("Fiche créée");
    const url = ownedListingManageUrl(placeId);
    expect(host.querySelector(`a[href="${url}"]`)).toHaveTextContent("Gérer la fiche créée");
    expect(posts).toHaveBeenCalledTimes(1);
    expect(fetchOwned.mock.calls.some(([path]) => path === ownerProfileUrl)).toBe(false);
    const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer de charger mes commerces")!;
    await act(async () => retry.click());
    await vi.waitFor(() => expect(host).toHaveTextContent(ownedPlace.name));
    expect(reads).toHaveBeenCalledTimes(3);
    expect(posts).toHaveBeenCalledTimes(1);

    const offset = fetchOwned.mock.calls.length;
    await act(async () => host.querySelector<HTMLAnchorElement>(`a[href="${url}"]`)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Modifier ma fiche"));
    const follow = fetchOwned.mock.calls.slice(offset).map(([path]) => path);
    expect(follow).toContain(ownerProfileUrl);
    expect(follow.indexOf(ownedPlacesUrl)).toBeGreaterThanOrEqual(0);
    expect(follow.indexOf(ownedPlacesUrl)).toBeLessThan(follow.indexOf(ownerProfileUrl));
    expect(posts).toHaveBeenCalledTimes(1);
  });

  it("treats a confirmation without a native id as a reason to read, not a management link", async () => {
    const { fetchOwned, posts } = listedCreation();
    posts.mockResolvedValueOnce(Response.json({ id: "not-a-listing" }, { status: 201 }));
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedMerchantUrl);
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune fiche dans cette liste."));
    fillCreation();
    await act(async () => submitCreation());

    await vi.waitFor(() => expect(host).toHaveTextContent("Le lien de gestion n’a pas été confirmé."));
    expect(host.textContent).not.toContain("Gérer la fiche créée");
    expect(host.querySelector('a[href*="not-a-listing"]')).toBeNull();
    expect(posts).toHaveBeenCalledTimes(1);
  });

  it("does not replace a linked listing with the merchant tab", async () => {
    signedIn = true;
    const fetchOwned = apiMock();
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedMerchantUrl + "&fiche=" + placeId);
    await settle();

    expect(host.querySelector("h2")?.textContent).toBe("Commerce de recette");
    expect(fetchOwned.mock.calls.map(([url]) => url)).toContain("/api/v1/browser/places/" + placeId);
    expect(fetchOwned.mock.calls.map(([url]) => url)).not.toContain(ownedPlacesUrl);
  });

  it("keeps the exact management intent through login and validates ownership first", async () => {
    const fetchOwned = apiMock([], [{ ...ownedPlace, waitlist_queue_available: true }]);
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedListingManageUrl(placeId.toUpperCase()));
    expect(host).toHaveTextContent("Connectez-vous avec le compte QMAPS qui gère cette fiche.");
    expect(fetchOwned.mock.calls.map(([url]) => url)).toEqual(["/api/v1/browser/me"]);

    signedIn = true;
    await act(async () => Array.from(host.querySelectorAll("button")).find(b => b.textContent === "Session de recette prête")?.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Modifier ma fiche"));
    const paths = fetchOwned.mock.calls.map(([url]) => url);
    expect(paths.indexOf(ownedPlacesUrl)).toBeGreaterThanOrEqual(0);
    expect(paths.indexOf(ownerProfileUrl)).toBeGreaterThan(paths.indexOf(ownedPlacesUrl));
    await vi.waitFor(() => expect(host).toHaveTextContent("Ouvrir la liste d’attente"));
    expect(paths.some(path => path.includes("/waitlist/queue"))).toBe(false);
    const guestPlace = "/api/v1/browser/places/" + placeId;
    expect(paths.indexOf(guestPlace)).toBeGreaterThan(paths.indexOf(ownedPlacesUrl));
    expect(fetchOwned.mock.calls.filter(([url]) => url === guestPlace)).toEqual([
      [guestPlace, expect.objectContaining({ method: "GET", credentials: "omit" })],
    ]);
    await vi.waitFor(() => expect(host.querySelector(`a[href="/business/${placeId}?annuaire=qmaps"]`))
      .toHaveTextContent("Voir la fiche publique"));
  });

  it.each([true, false])("requires actual ownership before showing independent billing after Checkout return (owner=%s)", async owns => {
    signedIn = true;
    const normal = apiMock([], owns ? [ownedPlace] : []);
    const billingRead = "/api/v1/browser/places/" + placeId + "/billing/subscription?account=qa-owner";
    const fetchOwned = vi.fn(async (input: string, options?: RequestInit) => input === billingRead
      ? Response.json({ placeId, subscription: null, billingJourney: "qmaps-account-v1" }) : normal(input, options));
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedListingManageUrl(placeId) + "&facturation=success");
    if (owns) {
      await vi.waitFor(() => expect(host).toHaveTextContent("Continuer vers Stripe"));
      expect(host).toHaveTextContent("Ce retour ne confirme ni paiement ni modification");
      const paths = fetchOwned.mock.calls.map(([path]) => path);
      expect(paths.indexOf(billingRead)).toBeGreaterThan(paths.indexOf(ownedPlacesUrl));
      expect(paths.indexOf(billingRead)).toBeGreaterThan(paths.indexOf(ownerProfileUrl));
    } else {
      await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche ne fait pas partie des commerces que vous pouvez gérer."));
      expect(host).not.toHaveTextContent("Continuer vers Stripe");
      expect(fetchOwned.mock.calls.some(([path]) => path === billingRead || path === ownerProfileUrl)).toBe(false);
    }
    expect(fetchOwned.mock.calls.every(([, options]) => options?.method === "GET")).toBe(true);
  });

  it.each([401, 409])("verifies the current session before retrying an exact management link (%s)", async code => {
    signedIn = true;
    let session: string | null = "qa-owner";
    let initialList = true;
    const manageUrl = ownedListingManageUrl(placeId);
    const otherPlacesUrl = "/api/v1/browser/me/places?account=qa-other";
    const profilePath = "/api/v1/browser/places/" + placeId + "/profile";
    const normal = apiMock([], [ownedPlace]);
    const fetchOwned = vi.fn(async (path: string, options?: RequestInit) => {
      if (path === "/api/v1/browser/me") return session
        ? Response.json({ id: session, handle: session, roles: ["user"] })
        : Response.json({ error: "Connexion requise" }, { status: 401 });
      if (path === ownedPlacesUrl && initialList) {
        initialList = false;
        session = code === 401 ? null : "qa-other";
        return Response.json({ error: code === 401 ? "Session expirée" : "Session modifiée" }, { status: code });
      }
      if (path === otherPlacesUrl) return Response.json([]);
      return normal(path, options);
    });
    cache.setQueryData(["qmaps-owned-places", "qa-owner", "merchant"], [ownedPlace]);
    vi.stubGlobal("fetch", fetchOwned);
    const openVerification = () => [...host.querySelectorAll("button")]
      .find(button => button.textContent === "Vérifier ma connexion");
    const reads = (url: string) => fetchOwned.mock.calls.filter(([path]) => path === url).length;

    await open(manageUrl, true);
    await vi.waitFor(() => expect(openVerification()).toBeEnabled());
    expect(host).not.toHaveTextContent(ownedPlace.name);
    expect(fetchOwned.mock.calls.some(([path]) => path.startsWith(profilePath))).toBe(false);
    await act(async () => openVerification()!.click());
    expect(host.querySelector("[data-workspace-location]")?.textContent).toBe(manageUrl);

    if (code === 401) {
      await vi.waitFor(() => expect(host).toHaveTextContent("Connectez-vous avec le compte QMAPS qui gère cette fiche."));
      expect(reads(ownedPlacesUrl)).toBe(1);
      expect(reads("/api/v1/browser/me")).toBe(2);
      expect(fetchOwned.mock.calls.some(([path]) => path.startsWith(profilePath))).toBe(false);
      session = "qa-owner";
      const login = [...host.querySelectorAll("button")].find(button => button.textContent === "Session de recette prête");
      await act(async () => login!.click());
      await vi.waitFor(() => expect(host).toHaveTextContent("Modifier ma fiche"));
      const paths = fetchOwned.mock.calls.map(([path]) => path);
      const afterLogin = paths.slice(paths.lastIndexOf("/api/v1/browser/me") + 1);
      expect(afterLogin.indexOf(ownedPlacesUrl)).toBeGreaterThanOrEqual(0);
      expect(afterLogin.indexOf(ownerProfileUrl)).toBeGreaterThan(afterLogin.indexOf(ownedPlacesUrl));
      expect(reads(ownerProfileUrl)).toBe(1);
    } else {
      await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche ne fait pas partie des commerces que vous pouvez gérer."));
      expect(reads(ownedPlacesUrl)).toBe(1);
      expect(reads(otherPlacesUrl)).toBe(1);
      expect(reads("/api/v1/browser/me")).toBe(2);
      expect(host).not.toHaveTextContent(ownedPlace.name);
      expect(fetchOwned.mock.calls.some(([path]) => path.startsWith(profilePath))).toBe(false);
    }
    expect(host.querySelector("[data-workspace-location]")?.textContent).toBe(manageUrl);
    expect(fetchOwned.mock.calls.every(([, options]) => options?.method === "GET")).toBe(true);
  });

  it("exits the exact management URL before opening another owned listing and keeps it available when the first grant is lost", async () => {
    signedIn = true;
    const secondary = { id: "a54c1742-3806-4e7c-87f5-e31707c803dc", name: "Deuxième commerce", city: "Laval" };
    const secondaryProfile = `/api/v1/browser/places/${secondary.id}/profile?account=qa-owner`;
    const normal = apiMock();
    let managed = [ownedPlace, secondary];
    const fetchOwned = vi.fn(async (path: string, options?: RequestInit) => path === ownedPlacesUrl
      ? Response.json(managed) : path === secondaryProfile
        ? Response.json({ id: secondary.id, name: secondary.name, description: null }) : normal(path, options));
    vi.stubGlobal("fetch", fetchOwned);
    const address = () => host.querySelector("[data-workspace-location]")?.textContent;
    const control = (label: string) => [...host.querySelectorAll<HTMLElement>("button,a")]
      .find(item => item.textContent?.trim() === label);
    await open(ownedListingManageUrl(placeId), true);
    await vi.waitFor(() => expect(host.querySelector("h2")).toHaveTextContent(ownedPlace.name));
    expect(address()).toBe(ownedListingManageUrl(placeId));

    await act(async () => control("Retour aux fiches")!.click());
    expect(address()).toBe(ownedMerchantUrl);
    await vi.waitFor(() => expect(host.querySelector("summary")).toHaveTextContent("Créer ma fiche"));
    await act(async () => control("Précédent du navigateur")!.click());
    await vi.waitFor(() => expect(host.querySelector("h2")).toHaveTextContent(ownedPlace.name));
    expect(address()).toBe(ownedListingManageUrl(placeId));

    await act(async () => control("Retour aux fiches")!.click());
    const secondCard = () => [...host.querySelectorAll<HTMLElement>("button,a")]
      .find(item => item.textContent?.startsWith(secondary.name));
    await vi.waitFor(() => expect(secondCard()).toBeDefined());
    await act(async () => secondCard()!.click());
    await vi.waitFor(() => expect(host.querySelector("h2")).toHaveTextContent(secondary.name));
    await vi.waitFor(() => expect(host).toHaveTextContent("Modifier ma fiche"));
    expect(address()).toBe(ownedMerchantUrl);
    expect(fetchOwned.mock.calls.some(([path]) => path === secondaryProfile)).toBe(true);

    managed = [secondary];
    await act(async () => { await cache.refetchQueries({ queryKey: ["qmaps-owned-places", "qa-owner", "merchant"], exact: true }); });
    await settle();
    expect(host.querySelector("h2")).toHaveTextContent(secondary.name);
    expect(host).not.toHaveTextContent("Cette fiche ne fait pas partie");
    expect(fetchOwned.mock.calls.every(([, options]) => options?.method === "GET")).toBe(true);
  });

  it("closes an inline merchant editor only when a fresh successful catalogue no longer contains its listing", async () => {
    signedIn = true;
    const remaining = { id: "a54c1742-3806-4e7c-87f5-e31707c803dc", name: "Deuxième commerce", city: "Laval" };
    const remainingProfile = `/api/v1/browser/places/${remaining.id}/profile?account=qa-owner`;
    const queryKey = ["qmaps-owned-places", "qa-owner", "merchant"];
    const reload = () => cache.refetchQueries({ queryKey, exact: true });
    const normal = apiMock();
    let catalogue = () => Promise.resolve(Response.json([ownedPlace, remaining]));
    const fetchOwned = vi.fn(async (path: string, options?: RequestInit) => path === ownedPlacesUrl
      ? catalogue() : path === remainingProfile
        ? Response.json({ id: remaining.id, name: remaining.name, description: null }) : normal(path, options));
    vi.stubGlobal("fetch", fetchOwned);
    const draftKey = `qmaps:post-draft:qa-owner:${placeId}`;
    const draft = JSON.stringify({ title: "Mon brouillon", body: "Texte à conserver", revision: "witness" });
    sessionStorage.setItem(draftKey, draft);
    const address = () => host.querySelector("[data-workspace-location]")?.textContent;
    const button = (label: string) => [...host.querySelectorAll("button")].find(control => control.textContent?.trim() === label);
    const listing = (name: string) => [...host.querySelectorAll("button")].find(control => control.textContent?.startsWith(name));

    await open(ownedMerchantUrl, true);
    await vi.waitFor(() => expect(listing(ownedPlace.name)).toBeEnabled());
    await act(async () => listing(ownedPlace.name)!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Modifier ma fiche"));
    expect(host.querySelector("[data-gallery]")).toBeInTheDocument();
    expect(host.querySelector("#post-title")).toHaveValue("Mon brouillon");

    let fail!: (response: Response) => void;
    catalogue = () => new Promise<Response>(resolve => { fail = resolve; });
    let reading!: Promise<void>;
    await act(async () => { reading = reload(); });
    await vi.waitFor(() => expect(cache.getQueryState(queryKey)?.fetchStatus).toBe("fetching"));
    expect(host).toHaveTextContent(ownedPlace.name);
    expect(host.querySelector("#post-title")).toHaveValue("Mon brouillon");
    await act(async () => { fail(Response.json({ error: "Catalogue momentanément indisponible" }, { status: 503 })); await reading; });
    await vi.waitFor(() => expect(cache.getQueryState(queryKey)?.status).toBe("error"));
    expect(host).toHaveTextContent("Modifier ma fiche");
    expect(host.querySelector("[data-gallery]")).toBeInTheDocument();

    await vi.waitFor(() => expect(button("Revérifier mes droits")).toBeEnabled());
    expect(host).toHaveTextContent("Impossible de vérifier vos droits de gestion.");
    const callsBeforeRemoval = fetchOwned.mock.calls.length;
    catalogue = () => Promise.resolve(Response.json([remaining]));
    await act(async () => button("Revérifier mes droits")!.click());
    await vi.waitFor(() => expect(cache.getQueryData(queryKey)).toEqual([remaining]));
    const removed = () => expect(host.querySelector('[role="alert"]'))
      .toHaveTextContent("Cette fiche ne fait plus partie des commerces que vous pouvez gérer.");
    await vi.waitFor(removed);
    expect(address()).toBe(ownedMerchantUrl);
    expect(host).not.toHaveTextContent("Modifier ma fiche");
    expect(host.querySelector("[data-gallery], [data-review], #post-title")).toBeNull();
    expect(sessionStorage.getItem(draftKey)).toBe(draft);
    expect(fetchOwned.mock.calls.slice(callsBeforeRemoval).map(([path]) => path)).toEqual([ownedPlacesUrl]);

    catalogue = () => new Promise<Response>(resolve => { fail = resolve; });
    await act(async () => { reading = reload(); });
    await vi.waitFor(() => expect(cache.getQueryState(queryKey)?.fetchStatus).toBe("fetching"));
    removed();
    await act(async () => { fail(Response.json({ error: "Catalogue momentanément indisponible" }, { status: 503 })); await reading; });
    await vi.waitFor(() => expect(cache.getQueryState(queryKey)?.status).toBe("error"));
    removed();
    expect(host.querySelector("[data-gallery], [data-review], #post-title")).toBeNull();
    catalogue = () => Promise.resolve(Response.json([remaining]));
    await act(async () => { await reload(); });

    expect(button("Retour aux fiches")).toBeEnabled();
    await act(async () => button("Retour aux fiches")!.click());
    expect(address()).toBe(ownedMerchantUrl);
    expect(listing(ownedPlace.name)).toBeUndefined();
    expect(listing(remaining.name)).toBeEnabled();
    await act(async () => listing(remaining.name)!.click());
    await vi.waitFor(() => expect(host.querySelector("h2")).toHaveTextContent(remaining.name));
    await vi.waitFor(() => expect(host).toHaveTextContent("Modifier ma fiche"));
    expect(host.querySelector("#post-title")).toHaveValue("");
    expect(fetchOwned.mock.calls.some(([path]) => path === remainingProfile)).toBe(true);
    expect(fetchOwned.mock.calls.every(([, options]) => options?.method === "GET")).toBe(true);
  });

  it.each([
    ["Mon commerce", ownedMerchantUrl],
    ["Découvrir", ownedAccountUrl],
    ["Favoris", ownedFavoritesUrl],
  ])("enters %s without carrying over the exact management listing", async (label, target) => {
    signedIn = true;
    vi.stubGlobal("fetch", apiMock([], [ownedPlace]));
    await open(ownedListingManageUrl(placeId), true);
    await vi.waitFor(() => expect(host.querySelector("h2")).toHaveTextContent(ownedPlace.name));
    const navigation = host.querySelector('nav[aria-label="Espace QMAPS"]')!;
    const control = [...navigation.querySelectorAll<HTMLElement>("button,a")].find(item => item.textContent === label)!;
    await act(async () => control.click());
    expect(host.querySelector("[data-workspace-location]")).toHaveTextContent(target);
    expect(host.querySelector("[data-workspace-location]")?.textContent).toBe(target);
    expect(host.querySelector('nav[aria-label="Espace QMAPS"] [aria-pressed="true"]')).toHaveTextContent(label);
    expect(host.querySelector("h2")).toBeNull();
  });

  it.each([undefined, false, "true", 1, null])("hides the native queue if the exact listing capability is not boolean true (%s)", async capability => {
    signedIn = true;
    const fetchOwned = apiMock([], [
      { ...ownedPlace, waitlist_queue_available: capability },
      { id: "00000000-0000-4000-8000-000000000012", name: "Autre fiche compatible", city: "Laval", waitlist_queue_available: true },
    ]);
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedListingManageUrl(placeId));
    await vi.waitFor(() => expect(host).toHaveTextContent("Modifier ma fiche"));
    expect(host).not.toHaveTextContent("Ouvrir la liste d’attente");
    expect(fetchOwned.mock.calls.some(([path]) => path.includes("/waitlist/queue"))).toBe(false);
  });

  it("ouvre la file existante sans les réglages publics indisponibles", async () => {
    signedIn = true;
    const normal = apiMock([], [{ ...ownedPlace, waitlist_queue_available: true, waitlist_settings_available: false }]);
    const fetchOwned = vi.fn((path: string, options?: RequestInit) =>
      path.includes("/waitlist/queue") ? Response.json({ requests: [], nextCursor: null }) : normal(path, options));
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedListingManageUrl(placeId));
    await vi.waitFor(() => expect(host).toHaveTextContent("Ouvrir la liste d’attente"));
    expect(host.querySelector('[aria-label="Liste d’attente publique"]')).toBeNull();
    const toggle = [...host.querySelectorAll("button")].find(button => button.textContent === "Ouvrir la liste d’attente")!;
    await act(async () => toggle.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande en cours"));
    expect(fetchOwned.mock.calls.some(([path]) => path.includes("/guest-settings"))).toBe(false);
  });

  it("does not trust cached support while the private catalogue is revalidated or fails", async () => {
    signedIn = true;
    const key = ["qmaps-owned-places", "qa-owner", "merchant"];
    cache.setQueryData(key, [{ ...ownedPlace, waitlist_queue_available: true }]);
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const normal = apiMock();
    const fetchOwned = vi.fn((path: string, options?: RequestInit) => path === ownedPlacesUrl ? pending : normal(path, options));
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedListingManageUrl(placeId));
    await vi.waitFor(() => expect(fetchOwned.mock.calls.some(([path]) => path === ownedPlacesUrl)).toBe(true));
    expect(host).not.toHaveTextContent("Ouvrir la liste d’attente");
    await act(async () => finish(Response.json({ error: "Catalogue indisponible" }, { status: 503 })));
    await vi.waitFor(() => expect(host).toHaveTextContent("Catalogue indisponible"));
    expect(host).not.toHaveTextContent("Ouvrir la liste d’attente");
    expect(fetchOwned.mock.calls.some(([path]) => path.includes("/waitlist/queue"))).toBe(false);
  });

  it("keeps an already verified desk open during a background read and hides it if support is revoked", async () => {
    signedIn = true;
    const capable = { ...ownedPlace, waitlist_queue_available: true };
    const normal = apiMock([], [capable]);
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const waitlist = `/api/v1/browser/places/${placeId}/waitlist/queue?account=qa-owner`;
    let revalidate = false;
    const fetchOwned = vi.fn(async (path: string, options?: RequestInit) => {
      if (path === ownedPlacesUrl && revalidate) return pending;
      if (path === waitlist) return Response.json({ requests: [], nextCursor: null });
      return normal(path, options);
    });
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedListingManageUrl(placeId));
    await vi.waitFor(() => expect(host).toHaveTextContent("Ouvrir la liste d’attente"));
    const toggle = [...host.querySelectorAll("button")].find(button => button.textContent === "Ouvrir la liste d’attente")!;
    await act(async () => toggle.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucune demande en cours"));

    const initialReads = fetchOwned.mock.calls.filter(([path]) => path === ownedPlacesUrl).length;
    revalidate = true;
    let background!: Promise<void>;
    await act(async () => { background = cache.refetchQueries({ queryKey: ["qmaps-owned-places", "qa-owner", "merchant"], exact: true }); });
    await vi.waitFor(() => expect(fetchOwned.mock.calls.filter(([path]) => path === ownedPlacesUrl)).toHaveLength(initialReads + 1));
    expect(host).toHaveTextContent("Masquer la liste d’attente");
    expect(host).toHaveTextContent("Aucune demande en cours");
    await act(async () => { finish(Response.json([ownedPlace])); await background; });
    expect(cache.getQueryData(["qmaps-owned-places", "qa-owner", "merchant"])).toEqual([ownedPlace]);
    await settle();
    await vi.waitFor(() => expect(host).not.toHaveTextContent("Demandes de liste d’attente"));
    expect(fetchOwned.mock.calls.filter(([path]) => path === waitlist)).toHaveLength(1);
  });

  it("keeps the queue hidden on a malformed merchant catalogue", async () => {
    signedIn = true;
    const normal = apiMock();
    const fetchOwned = vi.fn(async (path: string, options?: RequestInit) => path === ownedPlacesUrl
      ? Response.json({ waitlist_queue_available: true }) : normal(path, options));
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedListingManageUrl(placeId));
    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier vos commerces."));
    expect(host).not.toHaveTextContent("Ouvrir la liste d’attente");
    expect(fetchOwned.mock.calls.some(([path]) => path.includes("/waitlist/queue"))).toBe(false);
  });

  it("keeps the verified storefront on older APIs and finds the editor on reconnect", async () => {
    signedIn = true;
    const legacy = apiMock([], [ownedPlace], false);
    const current = apiMock([], [ownedPlace]);
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    vi.stubGlobal("fetch", async (path: string, options?: RequestInit) => {
      const response = legacy(path, options);
      if (path === ownerProfileUrl) await pending;
      return response;
    });
    await open(ownedListingManageUrl(placeId));
    await vi.waitFor(() => expect(legacy.mock.calls.map(([url]) => url)).toContain(ownerProfileUrl));
    await act(async () => release());
    await vi.waitFor(() => expect(cache.isFetching()).toBe(0));
    expect(host.querySelector(`a[href="/business/${placeId}?annuaire=qmaps"]`)).toHaveTextContent("Voir la fiche publique");
    expect(host.querySelector("#owned-profile-name")).toBeNull();

    vi.stubGlobal("fetch", current);
    await act(async () => cache.getQueryCache().onOnline());
    await vi.waitFor(() => expect(host.querySelector("#owned-profile-name")).toHaveValue(ownedPlace.name));
    expect(current.mock.calls.filter(([path]) => path === ownerProfileUrl)).toHaveLength(1);
  });

  it("refuses a forged management link without leaking the guest or legacy detail", async () => {
    signedIn = true;
    const fetchOwned = apiMock([], [{ id: "00000000-0000-4000-8000-000000000012", name: "Autre fiche", city: "Laval" }]);
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedListingManageUrl(placeId));
    await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche ne fait pas partie des commerces que vous pouvez gérer."));
    expect(host.querySelector(`a[href="${ownedMerchantUrl}"]`)).toHaveTextContent("Voir mes commerces");
    expect(host.querySelector("#owned-profile-name")).toBeNull();
    expect(host.querySelector(`a[href="/business/${placeId}?annuaire=qmaps"]`)).toBeNull();
    expect(host).not.toHaveTextContent("Ouvrir la liste d’attente");
    expect(fetchOwned.mock.calls.map(([url]) => url)).toContain(ownedPlacesUrl);
    expect(fetchOwned.mock.calls.some(([url]) => url.includes("/places/" + placeId))).toBe(false);
  });

  it("rechecks stale cached ownership before making any editor request", async () => {
    signedIn = true;
    cache.setQueryData(["qmaps-owned-places", "qa-owner", "merchant"], [ownedPlace]);
    const fetchOwned = apiMock();
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedListingManageUrl(placeId));
    await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche ne fait pas partie des commerces que vous pouvez gérer."));
    expect(fetchOwned.mock.calls.map(([url]) => url)).toContain(ownedPlacesUrl);
    expect(fetchOwned.mock.calls.map(([url]) => url)).not.toContain(ownerProfileUrl);
  });

  it("leaves the ordinary account entry on discovery", async () => {
    signedIn = true;
    vi.stubGlobal("fetch", apiMock());
    await open("/compte");
    expect(host.querySelector('nav[aria-label="Espace QMAPS"] [aria-pressed="true"]')?.textContent).toBe("Découvrir");
  });
});

describe("entry to independent merchant review management", () => {
  const secondPlace = { id: "a54c1742-3806-4e7c-87f5-e31707c803dc", name: "Autre commerce de recette", city: "Laval" };
  const address = () => host.querySelector("[data-workspace-location]")?.textContent;
  const ownerReview = () => host.querySelector('[data-review][data-owner="true"]');
  const link = (path: string) => host.querySelector<HTMLAnchorElement>(`a[href="${path}"]`);

  it("preserves the exact destination at login and waits for fresh ownership before opening the focused reviews", async () => {
    let finishOwnership!: (response: Response) => void;
    const ownershipRead = new Promise<Response>(resolve => { finishOwnership = resolve; });
    const normal = apiMock();
    const fetchOwned = vi.fn(async (path: string, options?: RequestInit) => path === ownedPlacesUrl
      ? ownershipRead : normal(path, options));
    cache.setQueryData(["qmaps-owned-places", "qa-owner", "merchant"], [ownedPlace]);
    vi.stubGlobal("fetch", fetchOwned);
    const reviewUrl = ownedListingReviewManagementUrl(placeId.toUpperCase());
    expect(new URLSearchParams(reviewUrl.split("?")[1]).get("mode")).toBe("gestion-avis");

    await open(reviewUrl, true);
    expect(host).toHaveTextContent("Connectez-vous avec le compte QMAPS qui gère cette fiche.");
    expect(address()).toBe(reviewUrl);
    expect(ownerReview()).toBeNull();
    expect(fetchOwned.mock.calls.map(([path]) => path)).toEqual(["/api/v1/browser/me"]);

    signedIn = true;
    const login = [...host.querySelectorAll("button")].find(button => button.textContent === "Session de recette prête")!;
    await act(async () => login.click());
    await vi.waitFor(() => expect(fetchOwned.mock.calls.map(([path]) => path)).toContain(ownedPlacesUrl));
    expect(ownerReview()).toBeNull();
    expect(host).not.toHaveTextContent(ownedPlace.name);
    await act(async () => finishOwnership(Response.json([secondPlace, { ...ownedPlace, owner_review_paging_available: true }])));

    await vi.waitFor(() => expect(ownerReview()).toHaveAttribute("data-review", placeId));
    expect(ownerReview()).toHaveAttribute("data-viewer", "qa-owner");
    expect(ownerReview()).toHaveAttribute("data-owner-paging", "true");
    expect(host.querySelectorAll("[data-review]")).toHaveLength(1);
    expect([...host.querySelectorAll("h1,h2,h3")].some(heading => heading.textContent === "Gérer les avis")).toBe(true);
    expect(host).toHaveTextContent(ownedPlace.name);
    expect(host).not.toHaveTextContent(secondPlace.name);
    expect(link(ownedListingManageUrl(placeId))).toHaveTextContent("Gérer la fiche");
    expect(link(ownedMerchantUrl)).toHaveTextContent("Voir mes commerces");
    expect(host.querySelector("[data-gallery]")).toBeNull();
    expect(fetchOwned.mock.calls.some(([path]) => path.startsWith("/api/v1/browser/places/"))).toBe(false);
    expect(address()).toBe(reviewUrl);
  });

  it("refuses a listing absent from the exact account's current ownership without looking it up publicly", async () => {
    signedIn = true;
    const fetchOwned = apiMock([], [secondPlace]);
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedListingReviewManagementUrl(placeId));

    await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche ne fait pas partie des commerces que vous pouvez gérer."));
    expect(link(ownedMerchantUrl)).toHaveTextContent("Voir mes commerces");
    expect(link(ownedListingManageUrl(placeId))).toBeNull();
    expect(host.querySelector("[data-review], [data-gallery]")).toBeNull();
    expect(fetchOwned.mock.calls.map(([path]) => path)).toContain(ownedPlacesUrl);
    expect(fetchOwned.mock.calls.some(([path]) => path.startsWith("/api/v1/browser/places/"))).toBe(false);
  });

  it.each([[503, "Liste temporairement indisponible"], [409, "Session modifiée"]])(
    "does not use cached ownership when the fresh check fails (%s)", async (status, error) => {
      signedIn = true;
      const normal = apiMock();
      const fetchOwned = vi.fn(async (path: string, options?: RequestInit) => path === ownedPlacesUrl
        ? Response.json({ error }, { status }) : normal(path, options));
      cache.setQueryData(["qmaps-owned-places", "qa-owner", "merchant"], [ownedPlace]);
      vi.stubGlobal("fetch", fetchOwned);

      await open(ownedListingReviewManagementUrl(placeId));
      await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent(error));
      expect(host).not.toHaveTextContent(ownedPlace.name);
      expect(host.querySelector("[data-review], [data-gallery]")).toBeNull();
      expect(link(ownedListingManageUrl(placeId))).toBeNull();
      expect(fetchOwned.mock.calls.map(([path]) => path)).toContain(ownedPlacesUrl);
      expect(fetchOwned.mock.calls.some(([path]) => path.startsWith("/api/v1/browser/places/"))).toBe(false);
    },
  );

  it.each(["&mode=gestion-avis", `&fiche=${placeId}`, "&onglet=commerces"])(
    "does not activate merchant review management with an ambiguous intent (%s)", async duplicate => {
      signedIn = true;
      const fetchOwned = apiMock([], [ownedPlace]);
      vi.stubGlobal("fetch", fetchOwned);
      await open(ownedListingReviewManagementUrl(placeId) + duplicate);
      await settle();
      expect(ownerReview()).toBeNull();
      expect(fetchOwned.mock.calls.map(([path]) => path)).not.toContain(ownedPlacesUrl);
    },
  );

  it("offers a separate reviews link for each real merchant listing and opens only the clicked listing", async () => {
    signedIn = true;
    const example = { id: "a9bf0001-0000-4000-8000-000000000001", name: "QMAPS Démo — Bistro de nuit", city: "Montréal" };
    const invalid = { id: "not-a-listing", name: "Identité invalide", city: "Montréal" };
    const fetchOwned = apiMock([], [ownedPlace, example, invalid, secondPlace]);
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedMerchantUrl, true);

    const reviewLinks = () => [...host.querySelectorAll<HTMLAnchorElement>("a")]
      .filter(anchor => anchor.textContent?.trim() === "Gérer les avis");
    await vi.waitFor(() => expect(reviewLinks()).toHaveLength(2));
    expect(reviewLinks().map(anchor => anchor.getAttribute("href"))).toEqual([
      ownedListingReviewManagementUrl(placeId), ownedListingReviewManagementUrl(secondPlace.id),
    ]);
    expect(reviewLinks().every(anchor => !anchor.closest("button"))).toBe(true);
    const previousCalls = fetchOwned.mock.calls.length;
    await act(async () => reviewLinks()[1].click());
    await vi.waitFor(() => expect(ownerReview()).toHaveAttribute("data-review", secondPlace.id));
    expect(ownerReview()).toHaveAttribute("data-owner-paging", "false");
    expect(address()).toBe(ownedListingReviewManagementUrl(secondPlace.id));
    expect(host).not.toHaveTextContent(ownedPlace.name);
    expect(link(ownedListingManageUrl(secondPlace.id))).toHaveTextContent("Gérer la fiche");
    expect(link(ownedListingManageUrl(placeId))).toBeNull();
    const follow = fetchOwned.mock.calls.slice(previousCalls).map(([path]) => path);
    expect(follow).toContain(ownedPlacesUrl);
    expect(follow.some(path => path.startsWith("/api/v1/browser/places/"))).toBe(false);

    await act(async () => link(ownedMerchantUrl)!.click());
    expect(address()).toBe(ownedMerchantUrl);
    expect(ownerReview()).toBeNull();
    await vi.waitFor(() => expect(reviewLinks()).toHaveLength(2));
  });
});

describe("entry to an owned listing review", () => {
  it("retains the review intention after login, and uses the owned catalogue to choose a real place", async () => {
    const fetchOwned = apiMock([
      { id: placeId, name: "Commerce de recette", city: "Montréal" },
      { id: "a9bf0001-0000-4000-8000-000000000001", name: "QMAPS Démo — Bistro de nuit", city: "Montréal" },
    ]);
    vi.stubGlobal("fetch", fetchOwned);
    await open(ownedReviewUrl);
    expect(host.textContent).toContain("écrire un avis sur un commerce");
    expect(fetchOwned.mock.calls.map(([url]) => url)).toEqual(["/api/v1/browser/me"]);

    signedIn = true;
    await act(async () => Array.from(host.querySelectorAll("button")).find(b => b.textContent === "Session de recette prête")?.click());
    await settle();
    expect(host.textContent).toContain("Choisissez une fiche de l’annuaire");
    expect(host.textContent).not.toContain("Bistro de nuit");
    const place = Array.from(host.querySelectorAll("button")).find(b => b.textContent?.includes("Commerce de recette"));
    expect(place).toBeDefined();
    await act(async () => place?.click());
    expect(host.querySelector("[data-review]")?.getAttribute("data-review")).toBe(placeId);
    expect(host.querySelector("[data-review]")?.getAttribute("data-readonly")).toBe("false");
    expect(host.querySelector("[data-review]")?.nextElementSibling?.hasAttribute("data-gallery")).toBe(true);
  });

  it("opens a linked example's reviews in read-only mode", async () => {
    signedIn = true;
    vi.stubGlobal("fetch", apiMock());
    await open(ownedListingReviewUrl("a9bf0001-0000-4000-8000-000000000001"));
    await settle();
    expect(host.querySelector("h2")?.textContent).toBe("Bistro de nuit");
    expect(host.querySelector("[data-review]")?.getAttribute("data-readonly")).toBe("true");
  });
});
