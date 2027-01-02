import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { focusManager, notifyManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";
import More from "@/pages/More";
import RecentDirectory from "@/pages/RecentDirectory";
import PublicOwnedListing from "@/components/business/PublicOwnedListing";
import { ownedClaimReturnState } from "@/lib/ownedRoutes";
import { recentDirectory, recentPlaceLimit } from "@/lib/recentDirectory";

vi.mock("@/components/BottomNav", () => ({ default: () => null }));

const prefix = "/api/v1/browser/";
const placePath = prefix + "directory/";
const preferencePath = prefix + "me/directory-preferences";
const accountA = "ffbb0000-0000-4000-8000-000000000001";
const accountB = "ffbb0000-0000-4000-8000-000000000002";
const place = (i: number) => `ffaa0000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const row = (i: number) => ({ id: place(i), dismissed: false });
const guestResponse = () => Response.json({ error: "Connexion requise" }, { status: 401 });
const userResponse = (id: string) => Response.json({ id, handle: "fixture", roles: [] });
const detail = (id: string, name: string) => Response.json({ id, name, city: "Montréal" });
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  notifyManager.setNotifyFunction(callback => callback());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function mockFetch(handler: (path: string, options?: RequestInit) => Response | Promise<Response>) {
  const request = vi.fn(async (path: string, options?: RequestInit) => handler(path, options));
  vi.stubGlobal("fetch", request);
  return request;
}

async function open(path = "/historique", standalone = false) {
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/compte" element={<OwnedWorkspace />} />
          <Route path="/more" element={<More />} />
          <Route path="/historique" element={<RecentDirectory standalone={standalone} />} />
          <Route path="/business/:id" element={<PublicOwnedListing id={place(1)} />} />
          <Route path="/search" element={<p>Résultats de recherche de recette</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  ));
}

async function waitForText(text: string) {
  for (let i = 0; i < 20 && !host.textContent?.includes(text); i += 1) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 4)); });
  }
  expect(host).toHaveTextContent(text);
}

describe("historique réel des consultations", () => {
  it.each(["retrait dans une autre fenêtre", "attribution à un éditeur bloqué", "retrait contradictoire"] as const)(
    "écarte une fiche devenue invisible pendant le chargement des détails (%s)", async change => {
      const preference = preferencePath + "?account=" + accountA;
      let release!: (response: Response) => void;
      const delayed = new Promise<Response>(resolve => { release = resolve; });
      const hidden = { id: place(1), dismissed: true, city: null, category_ids: [] };
      let rows: unknown[] = [row(1), row(2), row(3)];
      const request = mockFetch(path => {
        if (path === prefix + "me") return userResponse(accountA);
        if (path === preference) return Response.json(rows);
        if (path === placePath + place(1)) return delayed;
        if (path === placePath + place(2)) return detail(place(2), "Fiche voisine");
        if (path === placePath + place(3)) return detail(place(3), "Fiche revue");
        throw new Error("Unexpected request");
      });
      await open();
      expect(request).toHaveBeenCalledWith(placePath + place(1), expect.objectContaining({ credentials: "omit" }));
      rows = [row(3), row(2)];
      if (change === "retrait dans une autre fenêtre") rows.push(hidden);
      if (change === "retrait contradictoire") rows.push(row(1), { ...hidden, id: place(1).toUpperCase() });
      await act(async () => release(detail(place(1), "Ancienne fiche")));
      await waitForText("Fiche voisine");
      expect(host).not.toHaveTextContent("Ancienne fiche");
      expect([...host.querySelectorAll("li a")].map(link => link.textContent))
        .toEqual(["Fiche revueMontréal", "Fiche voisineMontréal"]);
      expect(request.mock.calls.map(([path]) => path)).toEqual([
        prefix + "me", preference, placePath + place(1), placePath + place(2), placePath + place(3), preference, prefix + "me",
      ]);
      expect(request.mock.calls.every(([, options]) => !options?.method || options.method === "GET")).toBe(true);
    },
  );

  it.each(["nouvelle visite", "ancienne fiche introuvable", "retrait", "session modifiée", "visites continues"] as const)(
    "charge une nouvelle consultation apparue pendant la lecture, en une seule reprise (%s)", async change => {
      const preference = preferencePath + "?account=" + accountA;
      const hidden = (i: number) => ({ ...row(i), dismissed: true, city: null, category_ids: [] });
      let reads = 0;
      const request = mockFetch((path, options) => {
        if (path === prefix + "me") return userResponse(reads === 3 && change === "session modifiée" ? accountB : accountA);
        if (path === preference) {
          if (++reads === 1) return Response.json([row(1)]);
          if (reads === 2) return Response.json([row(2), hidden(1)]);
          if (change === "retrait") return Response.json([hidden(1), hidden(2)]);
          if (change === "visites continues") return Response.json([row(reads), hidden(1), hidden(2)]);
          return Response.json([row(2), hidden(1)]);
        }
        expect(options).toMatchObject({ credentials: "omit", cache: "no-store" });
        if (path === placePath + place(1)) return change === "ancienne fiche introuvable"
          ? Response.json({}, { status: 404 }) : detail(place(1), "Ancienne fiche");
        if (path === placePath + place(2)) return detail(place(2), "Nouvelle consultation");
        throw new Error("Requête inattendue");
      });
      await open();
      const error = change === "session modifiée" || change === "visites continues";
      await waitForText(error ? "Impossible de charger vos consultations"
        : change === "retrait" ? "Aucune consultation à afficher" : "Nouvelle consultation");
      expect(host).not.toHaveTextContent("Ancienne fiche");
      if (error || change === "retrait") expect(host).not.toHaveTextContent("Nouvelle consultation");
      expect(request.mock.calls.map(([path]) => path)).toEqual([
        prefix + "me", preference, placePath + place(1), preference, placePath + place(2), preference, prefix + "me",
      ]);
      expect(request.mock.calls.every(([, options]) => !options?.method || options.method === "GET")).toBe(true);
    },
  );

  it.each(["déménagement", "retrait", "éditeur bloqué", "nouveau déménagement", "fiche retirée", "session modifiée"] as const)(
    "revérifie uniquement la fiche dont la ville a changé avant de montrer son adresse (%s)", async change => {
      const preference = preferencePath + "?account=" + accountA;
      const moved = { ...row(1), city: "Longueuil", category_ids: [] };
      const neighbour = { ...row(2), city: "Laval", category_ids: [] };
      let reads = 0;
      const request = mockFetch((path, options) => {
        if (path === prefix + "me") return userResponse(reads === 3 && change === "session modifiée" ? accountB : accountA);
        if (path === preference) {
          if (++reads === 1) return Response.json([{ ...moved, city: "Montréal" }, neighbour]);
          if (reads === 2) return Response.json([moved, neighbour]);
          if (change === "retrait") return Response.json([neighbour, { ...moved, city: null, dismissed: true }]);
          if (change === "éditeur bloqué") return Response.json([neighbour]);
          return Response.json([neighbour, change === "nouveau déménagement" ? { ...moved, city: "Québec" } : moved]);
        }
        expect(options).toMatchObject({ credentials: "omit", cache: "no-store" });
        if (path === placePath + place(2)) return Response.json({ id: place(2), name: "Fiche voisine", city: "Laval" });
        if (path === placePath + place(1)) {
          if (reads > 1 && change === "fiche retirée") return Response.json({}, { status: 404 });
          return Response.json({ id: place(1), name: "Librairie", city: reads === 1 ? "Montréal" : "Longueuil",
            address: reads === 1 ? "15 rue du Port" : "25 rue de la Rive" });
        }
        throw new Error("Requête inattendue");
      });
      await open();
      await waitForText(change === "session modifiée" ? "Impossible de charger vos consultations" : "Fiche voisine");
      expect(host).not.toHaveTextContent("15 rue du Port");
      const cards = [...host.querySelectorAll("li a")].map(link => link.textContent);
      expect(cards).toEqual(change === "session modifiée" ? [] : change === "déménagement"
        ? ["Fiche voisineLaval", "LibrairieLongueuil · 25 rue de la Rive"] : ["Fiche voisineLaval"]);
      expect(request.mock.calls.map(([path]) => path)).toEqual([
        prefix + "me", preference, placePath + place(1), placePath + place(2), preference, placePath + place(1), preference, prefix + "me",
      ]);
      expect(request.mock.calls.every(([, options]) => !options?.method || options.method === "GET")).toBe(true);
    },
  );

  it.each(["seule", "avec une fiche introuvable"] as const)(
    "propose de réessayer si la seule fiche visible déménage deux fois (%s)", async scenario => {
      const preference = preferencePath + "?account=" + accountA;
      const missing = scenario === "avec une fiche introuvable";
      const cities = ["Montréal", "Longueuil"];
      let city = "";
      const request = mockFetch((path, options) => {
        if (path === prefix + "me") return userResponse(accountA);
        if (path === preference) {
          city = cities.shift() ?? "Québec";
          return Response.json([{ ...row(1), city }, ...(missing ? [row(2)] : [])]);
        }
        expect(options).toMatchObject({ credentials: "omit", cache: "no-store" });
        if (path === placePath + place(2)) return Response.json({}, { status: 404 });
        if (path === placePath + place(1)) return Response.json({ id: place(1), name: "Librairie", city });
        throw new Error("Requête inattendue");
      });
      await open();
      await waitForText("Impossible de charger vos consultations");
      expect(host).not.toHaveTextContent("Aucune consultation à afficher");
      expect(host).not.toHaveTextContent("Librairie");
      const initial = [prefix + "me", preference, placePath + place(1), ...(missing ? [placePath + place(2)] : [])];
      const firstRead = [...initial, preference, placePath + place(1), preference, prefix + "me"];
      expect(request.mock.calls.map(([path]) => path)).toEqual(firstRead);
      const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer");
      expect(retry).toBeEnabled();
      await act(async () => retry!.click());
      await waitForText("Librairie");
      expect(host.querySelector("li a")).toHaveTextContent("LibrairieQuébec");
      expect(request.mock.calls.map(([path]) => path)).toEqual([...firstRead, ...initial, preference, prefix + "me"]);
      expect(request.mock.calls.every(([, options]) => !options?.method || options.method === "GET")).toBe(true);
    },
  );

  it("garde un historique vide si la seule fiche déplacée est introuvable à la relecture", async () => {
    let reads = 0;
    const request = mockFetch(path => {
      if (path === prefix + "me") return userResponse(accountA);
      if (path === preferencePath + "?account=" + accountA)
        return Response.json([{ ...row(1), city: ++reads === 1 ? "Montréal" : "Longueuil" }]);
      if (path === placePath + place(1)) return reads === 1
        ? detail(place(1), "Librairie") : Response.json({}, { status: 404 });
      throw new Error("Requête inattendue");
    });
    await open();
    await waitForText("Aucune consultation à afficher");
    expect(host).not.toHaveTextContent("Librairie");
    expect(request.mock.calls.filter(([path]) => path.startsWith(placePath))).toHaveLength(2);
    expect(reads).toBe(3);
  });

  it.each(["503", "session modifiée", "réponse invalide"] as const)(
    "ne montre aucun détail si la relecture des préférences échoue (%s)", async failure => {
      let reads = 0;
      const request = mockFetch(path => {
        if (path === prefix + "me") return userResponse(accountA);
        if (path === preferencePath + "?account=" + accountA) {
          if (++reads === 1) return Response.json([row(1)]);
          if (failure === "réponse invalide") return Response.json({});
          return Response.json({ error: failure }, { status: failure === "503" ? 503 : 409 });
        }
        if (path === placePath + place(1)) return detail(place(1), "Fiche à revérifier");
        throw new Error("Unexpected request");
      });
      await open();
      await waitForText("Impossible de charger vos consultations");
      expect(host).not.toHaveTextContent("Fiche à revérifier");
      expect(reads).toBe(2);
      expect(request.mock.calls.filter(([path]) => path.startsWith(placePath))).toHaveLength(1);
    },
  );

  it.each(["compte", "préférences", "fiche", "relecture", "vérification finale"] as const)(
    "relit les consultations sur le compte exact après une réponse suspendue (%s)",
    async stage => {
      vi.useFakeTimers();
      notifyManager.setNotifyFunction(callback => { act(callback); });
      let held: AbortSignal | null | undefined;
      let completeLate: ((response: Response) => void) | undefined;
      let identityReads = 0;
      let preferenceReads = 0;
      let resumed = false;
      const pending = (options?: RequestInit) => {
        held = options?.signal;
        return new Promise<Response>(resolve => { completeLate = resolve; });
      };
      const preference = preferencePath + "?account=" + accountA;
      const request = mockFetch((path, options) => {
        if (path === prefix + "me") {
          identityReads++;
          if (!resumed && ((stage === "compte" && identityReads === 1) ||
              (stage === "vérification finale" && identityReads === 2))) return pending(options);
          return userResponse(accountA);
        }
        if (path === preference) {
          preferenceReads++;
          if (!resumed && (stage === "préférences" || (stage === "relecture" && preferenceReads === 2))) return pending(options);
          return Response.json([row(1), { ...row(2), dismissed: true }]);
        }
        if (path === placePath + place(1)) {
          expect(options).toMatchObject({ credentials: "omit", cache: "no-store" });
          if (!resumed && stage === "fiche") return pending(options);
          return detail(place(1), "Fiche exacte après relance");
        }
        throw new Error("Unexpected history read");
      });
      await open();
      await vi.waitFor(() => expect(held).toBeDefined());
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(held?.aborted).toBe(true);
      expect(host).toHaveTextContent("Impossible de charger vos consultations.");
      expect(host).not.toHaveTextContent("Aucune consultation à afficher");
      resumed = true;
      const retry = [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer");
      expect(retry).toBeEnabled();
      await act(async () => retry!.click());
      await vi.waitFor(() => expect(host).toHaveTextContent("Fiche exacte après relance"));
      const calls = () => request.mock.calls.map(([path]) => path);
      expect(calls().slice(-5)).toEqual([prefix + "me", preference, placePath + place(1), preference, prefix + "me"]);
      const finishedCalls = calls();
      await act(async () => completeLate?.(stage === "préférences" || stage === "relecture" ? Response.json([row(2)])
        : stage === "fiche" ? detail(place(1), "Ancienne réponse") : userResponse(accountB)));
      expect(host).toHaveTextContent("Fiche exacte après relance");
      expect(host).not.toHaveTextContent("Ancienne réponse");
      expect(calls()).toEqual(finishedCalls);
      expect(request.mock.calls.every(([, options]) => !options?.method || options.method === "GET")).toBe(true);
    },
  );

  it("connects the More menu and never fetches private history for a guest", async () => {
    const request = mockFetch(() => guestResponse());
    await open("/more");
    const link = host.querySelector<HTMLAnchorElement>('a[href="/historique"]');
    expect(link).toHaveTextContent("Récemment consultés");
    await act(async () => link!.click());
    await waitForText("Connexion par identifiant");
    expect(host).toHaveTextContent("Connectez-vous pour retrouver les fiches");
    expect(request.mock.calls.map(([path]) => path)).toEqual([prefix + "me"]);
  });

  it.each(["register", "recover"] as const)("keeps the one-time %s receipt when focus returns to history", async mode => {
    const issued = "N".repeat(43);
    let signedIn = false;
    const write = prefix + "accounts/" + mode;
    const request = mockFetch(path => {
      if (path === prefix + "me") return signedIn ? userResponse(accountA) : guestResponse();
      if (path === write) {
        signedIn = true;
        return Response.json({ recovery_code: issued }, { status: mode === "register" ? 201 : 200 });
      }
      if (path === preferencePath + "?account=" + accountA) return Response.json([]);
      throw new Error("Unexpected request");
    });
    const click = (label: string) => [...host.querySelectorAll("button")]
      .find(button => button.textContent === label)!.click();
    function fill(id: string, value: string) {
      const input = host.querySelector<HTMLInputElement>("#" + id)!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    await open();
    await waitForText("Connexion par identifiant");
    await act(async () => click(mode === "register" ? "Créer un compte" : "Mot de passe oublié"));
    await act(async () => {
      fill("q-handle", "fixture");
      fill("q-pass", "synthetic-recipe-password");
      if (mode === "recover") fill("q-recovery", "R".repeat(43));
    });
    await act(async () => {
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await waitForText("Conservez votre code de récupération");
    expect(host.querySelector("output")).toHaveTextContent(issued);
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    expect(host.querySelector("output")).toHaveTextContent(issued);
    expect(request.mock.calls.map(([path]) => path)).toEqual([prefix + "me", write]);
    await act(async () => click("J’ai enregistré mon code"));
    await waitForText("Aucune consultation à afficher");
    expect(host.querySelector("output")).toBeNull();
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      prefix + "me", write, prefix + "me", preferencePath + "?account=" + accountA, prefix + "me",
    ]);
  });

  it("keeps an unconfirmed signup receipt visible instead of opening history on focus", async () => {
    let authenticated = false;
    const signup = prefix + "accounts/register";
    const request = mockFetch(path => {
      if (path === prefix + "me") return authenticated ? userResponse(accountA) : guestResponse();
      if (path === signup) {
        authenticated = true;
        return Response.json({}, { status: 201 });
      }
      if (path === preferencePath + "?account=" + accountA) return Response.json([]);
      throw new Error("Unexpected request");
    });
    await open();
    await waitForText("Connexion par identifiant");
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Créer un compte")!.click());
    await act(async () => {
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await waitForText("Code de récupération non confirmé");
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Le code de récupération n’a pas été reçu");
    expect(request.mock.calls.map(([path]) => path)).toEqual([prefix + "me", signup]);
  });

  it("uses actual destinations for actions in the discovery menu", async () => {
    const request = mockFetch(() => guestResponse());
    await open("/more");
    const destinations: Record<string, string> = {
      "Ajouter un avis": "/compte?onglet=avis",
      "Ajouter une photo": "/add-photo",
      "Ajouter une entreprise": "/compte?onglet=commerces",
      "Paramètres": "/settings",
      "Centre d'aide": "/support",
      "Ménage": "/c/cleaning",
    };
    const links = [...host.querySelectorAll("a")];
    for (const [label, target] of Object.entries(destinations)) {
      expect(links.find(link => link.textContent?.trim() === label)).toHaveAttribute("href", target);
    }
    expect(host).not.toHaveTextContent("Check-in");
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps API order, filters dismissed and missing listings, and only loads anonymous detail", async () => {
    const missing = 3;
    const dismissed = 4;
    const request = mockFetch(path => {
      if (path === prefix + "me") return userResponse(accountA);
      if (path === preferencePath + "?account=" + accountA)
        return Response.json([row(2), row(1), row(2), row(missing), { id: "no/foreign-route", dismissed: false }, { ...row(dismissed), dismissed: true }]);
      if (path === placePath + place(missing)) return Response.json({ error: "Introuvable" }, { status: 404 });
      if (path === placePath + place(2)) return detail(place(2), "Dernière fiche");
      if (path === placePath + place(1)) return detail(place(1), "Première fiche");
      throw new Error("Unexpected request");
    });
    await open();
    await waitForText("Dernière fiche");
    expect([...host.querySelectorAll("li a")].map(link => link.textContent)).toEqual([
      "Dernière ficheMontréal", "Première ficheMontréal",
    ]);
    expect(host.querySelector("li a")).toHaveAttribute("href", `/business/${place(2)}?annuaire=qmaps`);
    expect(request.mock.calls.filter(([path]) => path.startsWith(placePath)).map(([path, options]) => [
      path, options?.credentials, options?.cache,
    ])).toEqual([2, 1, missing].map(i => [placePath + place(i), "omit", "no-store"]));
    expect(request.mock.calls[1][1]?.credentials).toBe("same-origin");
  });

  it("carries only the exact history origin through a claim", () => {
    expect(ownedClaimReturnState({ directoryPath: "/historique", account: accountA, places: [row(1)] }))
      .toEqual({ directoryPath: "/historique" });
    for (const directoryPath of ["/historique?account=" + accountA, "/compte", "/city/montreal", undefined]) {
      expect(ownedClaimReturnState({ directoryPath })).toBeUndefined();
    }
  });

  it.each(["direct", "missing", "none", "pending", "mismatch"] as const)("rechecks history after returning from a listing or claim (%s)", async step => {
    let account = accountA;
    const name = "Fiche d’historique de recette";
    const listingPath = prefix + "places/" + place(1);
    const request = mockFetch((path, options) => {
      if (path === prefix + "me") return userResponse(account);
      if (path === preferencePath + "?account=" + accountA) return Response.json([row(1)]);
      if (path === preferencePath + "?account=" + accountB) return Response.json([]);
      if (path === placePath + place(1)) return detail(place(1), name);
      const listing = { id: place(1), name, city: "Montréal", claimable: true };
      if (path === listingPath) return step === "missing"
        ? Response.json({ error: "Fiche introuvable" }, { status: 404 }) : Response.json(listing);
      if (path === listingPath + "?account=" + accountA)
        return Response.json(step === "mismatch" ? { ...listing, id: place(2) } : listing);
      if (path === listingPath + "/claim?account=" + accountA) return Response.json({ status: step });
      if (path === listingPath + "/posts" || path === listingPath + "/reviews") return Response.json([]);
      if (path === listingPath + "/photos?offset=0") return Response.json({ photos: [], next: null });
      if (path === listingPath + "/guest-settings") return Response.json({ waitlist: false });
      if (path === preferencePath + "/" + place(1) && options?.method === "PUT") {
        expect(JSON.parse(String(options.body))).toEqual({ action: "view", accountId: accountA });
        return new Response(null, { status: 204 });
      }
      throw new Error("Unexpected history navigation request");
    });
    await open();
    await waitForText(name);
    const card = host.querySelector<HTMLAnchorElement>("li a")!;
    const permalink = `/business/${place(1)}?annuaire=qmaps`;
    expect(card).toHaveAttribute("href", permalink);
    await act(async () => card.click());
    const listingHeading = step === "missing" ? "Commerce introuvable" : name;
    await waitForText(listingHeading);
    expect(host.querySelector("h1")).toHaveTextContent(listingHeading);
    expect(document.head.querySelector("link[rel=canonical]")).toHaveAttribute("href", "https://qmaps.ca" + permalink);

    if (step !== "direct" && step !== "missing") {
      const claim = [...host.querySelectorAll("a")].find(link => link.textContent === "Demander la gestion de cette fiche");
      expect(claim).toHaveAttribute("href", `/compte?fiche=${place(1)}&mode=revendication`);
      await act(async () => claim!.click());
      await waitForText(step === "mismatch" ? "Impossible de vérifier la fiche à revendiquer."
        : step === "pending" ? "Votre demande est en cours de vérification." : "Envoyer la demande");
      const listing = [...host.querySelectorAll("a")].find(link => link.textContent === "Retour à la fiche");
      expect(listing).toHaveAttribute("href", permalink);
      await act(async () => listing!.click());
      await waitForText("Demander la gestion de cette fiche");
    }
    const back = [...host.querySelectorAll("a")].find(link => /^Retour à/.test(link.textContent ?? ""));
    expect(back).toHaveAttribute("href", "/historique");
    expect(back).toHaveTextContent("Retour à l’historique");
    account = accountB;
    await act(async () => back!.click());
    await waitForText("Aucune consultation à afficher pour ce compte.");
    expect(host).not.toHaveTextContent(name);
    expect(request.mock.calls.filter(([path]) => path.startsWith(preferencePath + "?")).map(([path]) => path)).toEqual([
      preferencePath + "?account=" + accountA, preferencePath + "?account=" + accountA, preferencePath + "?account=" + accountB,
    ]);
  });

  it("masque les consultations au retour hors ligne puis vérifie le nouveau compte", async () => {
    let account = accountA;
    const request = mockFetch(path => {
      if (path === prefix + "me") return userResponse(account);
      if (path === preferencePath + "?account=" + accountA) return Response.json([row(1)]);
      if (path === preferencePath + "?account=" + accountB)
        return Response.json([{ ...row(1), dismissed: true }, row(2)]);
      if (path === placePath + place(1)) return detail(place(1), "Fiche du premier compte");
      if (path === placePath + place(2)) return detail(place(2), "Fiche du second compte");
      throw new Error("Unexpected request");
    });
    await open();
    await waitForText("Fiche du premier compte");
    const calls = request.mock.calls.length;
    await act(async () => {
      focusManager.setFocused(false);
      account = accountB;
      onlineManager.setOnline(false);
      focusManager.setFocused(true);
    });
    await waitForText("Hors ligne");
    expect(host).not.toHaveTextContent("Fiche du premier compte");
    expect(host.querySelector("section a")).toBeNull();
    expect(request.mock.calls.length).toBe(calls);
    await act(async () => { onlineManager.setOnline(true); });
    await waitForText("Fiche du second compte");
    expect(host).not.toHaveTextContent("Fiche du premier compte");
    expect(request.mock.calls.filter(([path]) => path === placePath + place(1))).toHaveLength(1);
  });

  it("signale le chargement suspendu hors ligne puis retrouve la connexion invitée", async () => {
    onlineManager.setOnline(false);
    const request = mockFetch(() => guestResponse());
    await open();
    await waitForText("Hors ligne");
    expect(request).not.toHaveBeenCalled();
    await act(async () => { onlineManager.setOnline(true); });
    await waitForText("Connectez-vous");
  });

  it("does not render another account’s history during a focus refresh or after switching", async () => {
    let account = accountA;
    let finish: (response: Response) => void = () => undefined;
    let refreshStarted = false;
    const request = mockFetch(path => {
      if (path === prefix + "me") {
        if (account === accountA) return userResponse(accountA);
        if (refreshStarted) return userResponse(accountB);
        refreshStarted = true;
        return new Promise(resolve => { finish = resolve; });
      }
      if (path === preferencePath + "?account=" + accountA) return Response.json([row(1)]);
      if (path === preferencePath + "?account=" + accountB) return Response.json([]);
      if (path === placePath + place(1)) return detail(place(1), "Première fiche");
      throw new Error("Unexpected request");
    });
    await open();
    await waitForText("Première fiche");
    account = accountB;
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    expect(refreshStarted).toBe(true);
    await waitForText("Chargement de vos consultations");
    expect(host).not.toHaveTextContent("Première fiche");
    await act(async () => finish(userResponse(accountB)));
    await waitForText("Aucune consultation à afficher");
    expect(host).not.toHaveTextContent("Première fiche");
    expect(request.mock.calls.filter(([path]) => path.startsWith(preferencePath)).map(([path]) => path)).toEqual(
      [accountA, accountA, accountB].map(id => preferencePath + "?account=" + id),
    );
  });

  it("shows an error and allows retry when the API rejects the old account or a detail read fails", async () => {
    let stage = 0;
    const request = mockFetch(path => {
      if (path === prefix + "me") return userResponse(accountA);
      if (path === preferencePath + "?account=" + accountA) {
        if (stage === 0) return Response.json({ error: "Session modifiée" }, { status: 409 });
        return Response.json([row(1)]);
      }
      if (path === placePath + place(1)) {
        if (stage === 1) return Response.json({ error: "Indisponible" }, { status: 503 });
        return detail(place(1), "Première fiche");
      }
      throw new Error("Unexpected request");
    });
    await open();
    await waitForText("Impossible de charger vos consultations");
    expect(request.mock.calls.length).toBe(2);
    const retry = () => [...host.querySelectorAll("button")].find(node => node.textContent === "Réessayer")!.click();
    stage = 1;
    await act(async () => retry());
    await waitForText("Impossible de charger vos consultations");
    expect(request.mock.calls.filter(([path]) => path.startsWith(placePath))).toHaveLength(1);
    stage = 2;
    await act(async () => retry());
    await waitForText("Première fiche");
  });

  it("drops old account results when a detail arrives after a session change", async () => {
    let owner = accountA;
    mockFetch(path => {
      if (path === prefix + "me") return userResponse(owner);
      if (path === preferencePath + "?account=" + accountA) return Response.json([row(1)]);
      if (path === placePath + place(1)) {
        owner = accountB;
        return detail(place(1), "Ne doit pas apparaître");
      }
      throw new Error("Unexpected request");
    });
    await open();
    await waitForText("Impossible de charger vos consultations");
    expect(host).not.toHaveTextContent("Ne doit pas apparaître");
  });

  it.each(["dismissed", "expired"] as const)("does not present a late %s response as the replacement account’s history", async response => {
    let viewer = accountA;
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const request = mockFetch(path => {
      if (path === prefix + "me") return userResponse(viewer);
      if (path === preferencePath + "?account=" + accountA) return pending;
      if (path === preferencePath + "?account=" + accountB) return Response.json([row(2)]);
      if (path === placePath + place(2)) return detail(place(2), "Consultation du second compte");
      throw new Error("Unexpected request");
    });
    await open();
    expect(request).toHaveBeenCalledWith(preferencePath + "?account=" + accountA, expect.objectContaining({ method: "GET" }));

    viewer = accountB;
    await act(async () => finish(response === "expired" ? guestResponse() : Response.json([{ ...row(1), dismissed: true }])));
    await waitForText("Impossible de charger vos consultations");
    expect(host).not.toHaveTextContent("Aucune consultation à afficher pour ce compte.");
    expect(host.querySelector("form")).toBeNull();
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer")!.click());
    await waitForText("Consultation du second compte");
    expect(request.mock.calls.filter(([path]) => path.startsWith(preferencePath + "?")).map(([path]) => path)).toEqual([
      preferencePath + "?account=" + accountA, preferencePath + "?account=" + accountB, preferencePath + "?account=" + accountB,
    ]);
  });

  it("offers sign-in when a history refusal is followed by a confirmed signed-out session", async () => {
    let active = true;
    mockFetch(path => {
      if (path === prefix + "me") return active ? userResponse(accountA) : guestResponse();
      if (path === preferencePath + "?account=" + accountA) {
        active = false;
        return guestResponse();
      }
      throw new Error("Unexpected request");
    });
    await open();
    await waitForText("Connexion par identifiant");
    expect(host).toHaveTextContent("Connectez-vous pour retrouver les fiches");
  });

  it("bounds the number of public lookups and does not load summaries of demo listings", async () => {
    const example = "a9bf0001-0000-4000-8000-000000000001";
    const request = mockFetch(path => {
      if (path === prefix + "me") return userResponse(accountA);
      if (path.startsWith(preferencePath))
        return Response.json([{ id: example, dismissed: false }, ...Array.from({ length: 25 }, (_, i) => row(i + 1))]);
      if (path === placePath + example) return detail(example, "Bistro de nuit");
      if (path.startsWith(placePath)) return detail(path.slice(placePath.length), "Réel");
      throw new Error("Unexpected request");
    });
    const result = await recentDirectory(new AbortController().signal);
    expect(request.mock.calls.filter(([path]) => path.startsWith(placePath))).toHaveLength(recentPlaceLimit);
    expect(result?.places).toHaveLength(recentPlaceLimit - 1);
    expect(result?.places.some(item => item.id === example)).toBe(false);
  });
});

describe("retrait depuis l’historique autonome", () => {
  const write = preferencePath + "/" + place(1);
  const dismissed = { id: place(1), city: null, dismissed: true, category_ids: [] };
  const success = "Fiche masquée de votre historique et de vos recommandations.";
  const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const click = async (label: string) => {
    const control = button(label);
    expect(control, label).toBeEnabled();
    await act(async () => control!.click());
  };
  async function show() {
    await open("/historique", true);
    await waitForText("Café du parc");
    expect(host.querySelector("li a")).not.toContainElement(button("Masquer") ?? null);
    expect(button("Masquer")).toHaveAccessibleName("Masquer Café du parc");
    await click("Masquer");
  }

  const unavailable = "Enregistrement indisponible. Réessayez dans quelques instants.";
  const notAttempted = { code: "directory_preference_not_attempted", error: unavailable };
  const rolledBack = { code: "directory_preference_rolled_back", error: unavailable };
  it.each(["nom", "ville", "adresse", "disparition", "identique"])(
    "lie la confirmation aux informations relues au retour sur l’onglet (%s)", async change => {
      notifyManager.setNotifyFunction(callback => { act(callback); });
      let updated = false;
      let missing = false;
      const request = mockFetch(path => {
        if (path === prefix + "me") return userResponse(accountA);
        if (path === preferencePath + "?account=" + accountA) return Response.json(missing ? [] : [row(1)]);
        if (path === placePath + place(1)) return Response.json({
          id: place(1), name: updated && change === "nom" ? "Café du lac" : "Café du parc",
          city: updated && change === "ville" ? "Laval" : "Montréal",
          address: updated && change === "adresse" ? "Rue du port" : "Rue des Pins",
        });
        throw new Error("Requête inattendue");
      });
      await show();
      const resume = async () => {
        await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true); });
        await vi.waitFor(() => expect(cache.isFetching()).toBe(0));
      };
      if (change === "disparition") {
        missing = true;
        await resume();
        await waitForText("Aucune consultation à afficher");
        missing = false;
      }
      updated = true;
      await resume();
      const name = change === "nom" ? "Café du lac" : "Café du parc";
      if (change === "adresse") await waitForText("Rue du port");
      if (change === "ville") await waitForText("Laval");
      await waitForText(name);
      if (change === "identique") expect(button("Confirmer le retrait")).toBeEnabled();
      else {
        expect(button("Confirmer le retrait")).toBeUndefined();
        expect(button("Masquer")).toHaveAccessibleName("Masquer " + name);
        await click("Masquer");
        expect(button("Confirmer le retrait")).toBeEnabled();
      }
      expect(request.mock.calls.some(([, options]) => options?.method === "PUT")).toBe(false);
    },
  );

  it.each(["retrait ailleurs", "nouveau nom", "PUT en cours"])(
    "ne rejoue pas un retrait lors de la reprise du même compte (%s)", async scenario => {
      notifyManager.setNotifyFunction(callback => { act(callback); });
      let resuming = false;
      let release: ((response: Response) => void) | undefined;
      let held: AbortSignal | null | undefined;
      let sent = 0;
      const hold = (options?: RequestInit) => {
        held = options?.signal;
        return new Promise<Response>(resolve => { release = resolve; });
      };
      mockFetch((path, options) => {
        if (path === prefix + "me") {
          if (resuming && scenario !== "PUT en cours" && !release) return hold(options);
          return userResponse(accountA);
        }
        if (path === preferencePath + "?account=" + accountA)
          return Response.json(sent || (resuming && scenario === "retrait ailleurs") ? [dismissed] : [row(1)]);
        if (path === placePath + place(1)) return detail(place(1), resuming ? "Café du lac" : "Café du parc");
        if (path === write && options?.method === "PUT") {
          sent++;
          if (scenario === "PUT en cours") return hold(options);
          return new Response(null, { status: 204 });
        }
        throw new Error("Requête inattendue");
      });
      await show();
      resuming = true;
      await click("Confirmer le retrait");
      expect(release).toBeDefined();
      await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true); });
      await vi.waitFor(() => expect(cache.isFetching()).toBe(0));
      const writing = scenario === "PUT en cours";
      await act(async () => release?.(writing ? new Response(null, { status: 204 }) : userResponse(accountA)));
      expect(sent).toBe(writing ? 1 : 0);
      expect(held?.aborted).toBe(!writing);
      if (scenario === "nouveau nom") {
        await waitForText("Café du lac");
        expect(host).not.toHaveTextContent(success);
        expect(button("Confirmer le retrait")).toBeUndefined();
        await click("Masquer");
        await click("Confirmer le retrait");
        expect(sent).toBe(1);
      }
      await waitForText(success);
      expect(host).not.toHaveTextContent("Le retrait n’a pas été envoyé");
    },
  );

  it.each([notAttempted, rolledBack].flatMap(refusal =>
    ["lecture réussie", "lecture interrompue", "autre fenêtre", "compte changé"].map(scenario => ({ refusal, scenario })),
  ))(
    "relit après $refusal.code et attend une nouvelle confirmation ($scenario)", async ({ refusal, scenario }) => {
      let account = accountA;
      let writes = 0;
      let reads = 0;
      mockFetch((path, options) => {
        if (path === prefix + "me") return userResponse(account);
        if (path === preferencePath + "?account=" + account) {
          if (!writes) return Response.json([row(1)]);
          if (++reads === 1 && scenario === "lecture interrompue") throw new TypeError("Connexion interrompue");
          return Response.json(writes === 2 || scenario === "autre fenêtre" ? [dismissed] : [row(1)]);
        }
        if (path === placePath + place(1)) return detail(place(1), account === accountA ? "Café du parc" : "Café du marché");
        if (path === write && options?.method === "PUT") {
          if (++writes === 2) return new Response(null, { status: 204 });
          if (scenario === "compte changé") account = accountB;
          return Response.json(refusal, { status: 503 });
        }
        throw new Error("Requête inattendue");
      });
      await show();
      await click("Confirmer le retrait");
      if (scenario === "lecture interrompue") {
        await waitForText("Impossible de charger vos consultations");
        expect(host).not.toHaveTextContent(success);
        expect(host.querySelector("li")).toBeNull();
        await click("Réessayer");
      }
      await waitForText(scenario === "compte changé" ? "Café du marché" : scenario === "autre fenêtre" ? success : unavailable);
      expect(writes).toBe(1);
      expect(reads).toBeGreaterThan(0);
      expect(host).not.toHaveTextContent("Retrait non confirmé");
      if (scenario === "autre fenêtre") {
        expect(host).not.toHaveTextContent(unavailable);
        expect(button("Masquer")).toBeUndefined();
        return;
      }
      expect(host).not.toHaveTextContent(success);
      expect(button("Masquer")).toBeEnabled();
      if (scenario === "compte changé") {
        expect(host).not.toHaveTextContent(unavailable);
        return;
      }
      await click("Masquer");
      expect(writes).toBe(1);
      await click("Confirmer le retrait");
      await waitForText(success);
      expect(writes).toBe(2);
      expect(host).not.toHaveTextContent(unavailable);
    },
  );

  it.each([
    [503, { error: unavailable }], [503, { ...notAttempted, code: "hours_update_not_attempted" }],
    [503, { ...notAttempted, extra: true }], [500, notAttempted],
    [503, { ...rolledBack, code: "hours_update_rolled_back" }], [503, { ...rolledBack, error: " " }],
    [503, { ...rolledBack, extra: true }], [500, rolledBack],
  ] as const)("garde le retrait incertain sans refus exact du PUT (%s, %j)", async (status, body) => {
    const request = mockFetch((path, options) => {
      if (path === prefix + "me") return userResponse(accountA);
      if (path === preferencePath + "?account=" + accountA) return Response.json([row(1)]);
      if (path === placePath + place(1)) return detail(place(1), "Café du parc");
      if (path === write && options?.method === "PUT") return Response.json(body, { status });
      throw new Error("Requête inattendue");
    });
    await show();
    await click("Confirmer le retrait");
    await waitForText("Retrait non confirmé");
    expect(host).not.toHaveTextContent(unavailable);
    expect(host).not.toHaveTextContent(success);
    expect(button("Masquer")).toBeDisabled();
    expect(button("Vérifier le retrait")).toBeEnabled();
    expect(request.mock.calls.filter(([, options]) => options?.method === "PUT")).toHaveLength(1);
  });

  it.each(["503", "503 après déménagement", "deux déménagements", "réponse du PUT perdue"] as const)(
    "confirme le retrait malgré une autre fiche indisponible et relit la liste sans réécrire (%s)", async scenario => {
      let sent = false;
      let reads = 0;
      let recovered = false;
      const request = mockFetch((path, options) => {
        if (path === prefix + "me") return userResponse(accountA);
        if (path === preferencePath + "?account=" + accountA) {
          if (!sent) return Response.json([row(1), row(2)]);
          reads++;
          const city = recovered ? "Québec" : ["Montréal", "Longueuil", "Québec"][reads - 1];
          return Response.json([{ ...row(2), city }, dismissed]);
        }
        if (path === write && options?.method === "PUT") {
          sent = true;
          if (scenario === "réponse du PUT perdue") throw new TypeError("Réponse perdue");
          return new Response(null, { status: 204 });
        }
        if (path === placePath + place(1)) return detail(place(1), "Café du parc");
        if (path === placePath + place(2)) {
          if (sent && !recovered && scenario !== "deux déménagements" &&
              (scenario !== "503 après déménagement" || reads === 2)) return Response.json({}, { status: 503 });
          const city = recovered ? "Québec" : reads === 2 ? "Longueuil" : "Montréal";
          return Response.json({ id: place(2), name: "Librairie", city });
        }
        throw new Error("Requête inattendue");
      });
      await show();
      await click("Confirmer le retrait");
      await waitForText(success);
      expect(host).toHaveTextContent("Impossible de charger vos consultations");
      expect(host).not.toHaveTextContent("Retrait non confirmé");
      expect(host).not.toHaveTextContent("Aucune consultation");
      expect(host.querySelector("li")).toBeNull();
      expect(reads).toBe(scenario === "deux déménagements" || scenario === "503 après déménagement" ? 3 : 2);
      recovered = true;
      await click("Réessayer");
      await waitForText("LibrairieQuébec");
      expect(host).not.toHaveTextContent("Café du parc");
      expect(host).not.toHaveTextContent("Impossible de charger vos consultations");
      expect(request.mock.calls.filter(([, options]) => options?.method === "PUT")).toHaveLength(1);
    },
  );

  it.each(["reçu absent", "reçu contradictoire", "préférences indisponibles", "compte changé"] as const)(
    "ne confirme jamais le retrait sur le seul reçu initial après un détail à 503 (%s)", async scenario => {
      let sent = false;
      let reads = 0;
      const request = mockFetch((path, options) => {
        if (path === prefix + "me") return userResponse(reads === 2 && scenario === "compte changé" ? accountB : accountA);
        if (path === preferencePath + "?account=" + accountA) {
          if (!sent) return Response.json([row(1), row(2)]);
          if (++reads === 1 || scenario === "compte changé") return Response.json([row(2), dismissed]);
          if (scenario === "préférences indisponibles") return Response.json({}, { status: 503 });
          return Response.json(scenario === "reçu absent" ? [row(2)] : [row(2), dismissed, row(1)]);
        }
        if (path === write && options?.method === "PUT") {
          sent = true;
          return new Response(null, { status: 204 });
        }
        if (path === placePath + place(1)) return detail(place(1), "Café du parc");
        if (path === placePath + place(2)) return sent ? Response.json({}, { status: 503 }) : detail(place(2), "Librairie");
        throw new Error("Requête inattendue");
      });
      await show();
      await click("Confirmer le retrait");
      await waitForText(scenario === "compte changé" ? "Impossible de charger vos consultations" : "Retrait non confirmé");
      expect(reads).toBe(2);
      expect(host).not.toHaveTextContent(success);
      expect(host.querySelector("li")).toBeNull();
      expect(request.mock.calls.filter(([, options]) => options?.method === "PUT")).toHaveLength(1);
    },
  );

  it("demande confirmation, puis vérifie le reçu exact après une réponse perdue sans rejouer le PUT", async () => {
    let sent = false;
    const request = mockFetch((path, options) => {
      if (path === prefix + "me") return userResponse(accountA);
      if (path === preferencePath + "?account=" + accountA) return Response.json(sent ? [dismissed] : [row(1)]);
      if (path === placePath + place(1)) return detail(place(1), "Café du parc");
      if (path === write && options?.method === "PUT") {
        sent = true;
        throw new TypeError("Réponse perdue");
      }
      throw new Error("Unexpected request");
    });
    await show();
    expect(host).toHaveTextContent("recommandations");
    await click("Annuler");
    expect(sent).toBe(false);
    await click("Masquer");
    const confirm = button("Confirmer le retrait")!;
    await act(async () => { confirm.click(); confirm.click(); });
    await waitForText(success);
    expect(host).not.toHaveTextContent("Café du parc");
    const writes = request.mock.calls.filter(([, options]) => options?.method === "PUT");
    expect(writes).toHaveLength(1);
    expect(JSON.parse(String(writes[0][1]?.body))).toEqual({ action: "dismiss", accountId: accountA });
    expect(request.mock.calls.slice(-5).map(([path]) => path)).toEqual([
      prefix + "me", write, prefix + "me", preferencePath + "?account=" + accountA, prefix + "me",
    ]);
  });

  it.each(["avant", "après"] as const)("isole la même fiche lorsque la session change %s le PUT", async stage => {
    let account = accountA;
    const request = mockFetch((path, options) => {
      if (path === prefix + "me") return userResponse(account);
      if (path === preferencePath + "?account=" + account) return Response.json([row(1)]);
      if (path === placePath + place(1)) return detail(place(1), account === accountA ? "Café du parc" : "Café du marché");
      if (path === write && options?.method === "PUT") {
        account = accountB;
        return Response.json({ error: "Session modifiée" }, { status: 409 });
      }
      throw new Error("Unexpected request");
    });
    await show();
    if (stage === "avant") account = accountB;
    await click("Confirmer le retrait");
    await waitForText("Café du marché");
    expect(host).not.toHaveTextContent(success);
    expect(host).not.toHaveTextContent("Retrait non confirmé");
    expect(button("Confirmer le retrait")).toBeUndefined();
    const writes = request.mock.calls.filter(([, options]) => options?.method === "PUT");
    expect(writes).toHaveLength(stage === "avant" ? 0 : 1);
    if (writes.length) expect(JSON.parse(String(writes[0][1]?.body)).accountId).toBe(accountA);
  });

  it.each([
    ["absent", []], ["autre fiche", [{ ...dismissed, id: place(2) }]],
    ["contradictoire", [dismissed, row(1)]], ["incomplet", [{ id: place(1), dismissed: true }]],
    ["dupliqué", [dismissed, dismissed]], ["avec horodatage", [{ ...dismissed, viewed_at: "2026-12-10T12:00:00Z" }]],
    ["contradictoire malgré la casse", [dismissed, { ...row(1), id: place(1).toUpperCase() }]],
    ["ville présente", [{ ...dismissed, city: "Montréal" }]], ["catégories présentes", [{ ...dismissed, category_ids: [place(2)] }]],
  ] as const)("ne déduit rien d’un reçu %s et relit sans réécrire", async (_, response) => {
    let reads = 0;
    const request = mockFetch((path, options) => {
      if (path === prefix + "me") return userResponse(accountA);
      if (path === preferencePath + "?account=" + accountA)
        return Response.json([[row(1)], [row(1)], response, [dismissed]][reads++]);
      if (path.toLowerCase() === placePath + place(1)) return detail(path.slice(placePath.length), "Café du parc");
      if (path === write && options?.method === "PUT") return new Response(null, { status: 204 });
      throw new Error("Unexpected request");
    });
    await show();
    await click("Confirmer le retrait");
    await waitForText("Retrait non confirmé");
    expect(host).not.toHaveTextContent(success);
    expect(host).not.toHaveTextContent("Café du parc");
    expect(request.mock.calls.filter(([path]) => path.toLowerCase() === placePath + place(1))).toHaveLength(1);
    await click("Vérifier le retrait");
    await waitForText(success);
    expect(request.mock.calls.filter(([, options]) => options?.method === "PUT")).toHaveLength(1);
  });

  it.each(["GET 503", "GET suspendu", "PUT suspendu", "compte suspendu"] as const)(
    "borne les réponses et ne réécrit pas après %s", async stage => {
      vi.useFakeTimers();
      notifyManager.setNotifyFunction(callback => { act(callback); });
      let release: ((response: Response) => void) | undefined;
      let held: AbortSignal | null | undefined;
      const hold = (options?: RequestInit) => {
        held = options?.signal;
        return new Promise<Response>(resolve => { release = resolve; });
      };
      let sent = false;
      let check = false;
      const request = mockFetch((path, options) => {
        if (path === prefix + "me") {
          if (check && stage === "compte suspendu" && !held) return hold(options);
          return userResponse(accountA);
        }
        if (path === write && options?.method === "PUT") {
          sent = true;
          if (stage === "PUT suspendu") return hold(options);
          throw new TypeError("Réponse perdue");
        }
        if (path === preferencePath + "?account=" + accountA) {
          if (!sent) return Response.json([row(1)]);
          if (check && stage === "GET 503") return Response.json({ error: "Indisponible" }, { status: 503 });
          if (check && stage === "GET suspendu") return hold(options);
          return Response.json([dismissed]);
        }
        if (path === placePath + place(1)) return detail(place(1), "Café du parc");
        throw new Error("Unexpected request");
      });
      await open("/historique", true);
      await vi.waitFor(() => expect(button("Masquer")).toBeEnabled());
      await click("Masquer");
      check = true;
      await click("Confirmer le retrait");
      expect(host).not.toHaveTextContent(success);
      if (stage !== "GET 503") {
        await vi.waitFor(() => expect(held).toBeDefined());
        await act(async () => vi.advanceTimersByTimeAsync(8_100));
        expect(held?.aborted).toBe(true);
      }
      if (stage.startsWith("GET")) {
        await vi.waitFor(() => expect(host).toHaveTextContent("Retrait non confirmé"));
        expect(host).not.toHaveTextContent("Café du parc");
        check = false;
        await click("Vérifier le retrait");
      }
      const expected = stage === "compte suspendu" ? "Le retrait n’a pas été envoyé" : success;
      await vi.waitFor(() => expect(host).toHaveTextContent(expected));
      await act(async () => release?.(userResponse(accountB)));
      expect(host).toHaveTextContent(expected);
      expect(request.mock.calls.filter(([, options]) => options?.method === "PUT")).toHaveLength(stage === "compte suspendu" ? 0 : 1);
    },
  );

  it.each([
    ["à l’ouverture", "focus"],
    ["à l’ouverture", "reconnexion"],
    ["après le retrait", "focus"],
    ["après le retrait", "focus hors ligne"],
  ] as const)("écarte la dernière lecture de session de A %s au retour de B (%s)", async (step, event) => {
    const withdrawing = step === "après le retrait";
    let account = accountA;
    let sent = false;
    let holdFinal = false;
    let release: ((response: Response) => void) | undefined;
    let held: AbortSignal | null | undefined;
    const request = mockFetch((path, options) => {
      if (path === prefix + "me") {
        if (holdFinal && !release) {
          held = options?.signal;
          return new Promise<Response>(resolve => { release = resolve; });
        }
        return userResponse(account);
      }
      if (path === preferencePath + "?account=" + accountA)
        return Response.json(sent ? [dismissed, row(2)] : [row(withdrawing ? 1 : 2)]);
      if (path === preferencePath + "?account=" + accountB) return Response.json([row(1)]);
      if (path === placePath + place(1)) return detail(place(1), account === accountA ? "Café du parc" : "Café du marché");
      if (path === placePath + place(2)) {
        holdFinal = true;
        return detail(place(2), "Consultation privée de A");
      }
      if (path === write && options?.method === "PUT") {
        sent = true;
        return new Response(null, { status: 204 });
      }
      throw new Error("Unexpected request");
    });
    if (withdrawing) {
      await show();
      await click("Confirmer le retrait");
    } else await open("/historique", true);
    await vi.waitFor(() => expect(held).toBeDefined());
    const before = request.mock.calls.length;
    await act(async () => {
      if (event !== "reconnexion") focusManager.setFocused(false);
      if (event !== "focus") onlineManager.setOnline(false);
      account = accountB;
      if (event === "reconnexion") onlineManager.setOnline(true);
      else focusManager.setFocused(true);
    });
    await act(async () => release?.(userResponse(accountA)));
    if (event === "focus hors ligne") {
      await waitForText("Hors ligne");
      expect(host.querySelector("section a, section button")).toBeNull();
      expect(host).not.toHaveTextContent(success);
      expect(request.mock.calls).toHaveLength(before);
      await act(async () => { onlineManager.setOnline(true); });
    }
    await waitForText("Café du marché");
    expect(held?.aborted).toBe(true);
    expect(host).not.toHaveTextContent("Consultation privée de A");
    expect(host).not.toHaveTextContent(success);
    expect(host).not.toHaveTextContent("Retrait non confirmé");
    expect(request.mock.calls.slice(before).map(([path]) => path)).toEqual([
      prefix + "me", preferencePath + "?account=" + accountB, placePath + place(1), preferencePath + "?account=" + accountB, prefix + "me",
    ]);
    const writes = request.mock.calls.filter(([, options]) => options?.method === "PUT");
    expect(writes).toHaveLength(withdrawing ? 1 : 0);
    if (withdrawing) expect(JSON.parse(String(writes[0][1]?.body))).toEqual({ action: "dismiss", accountId: accountA });
  });

  it("annule la vérification tardive de A sans interrompre la confirmation de B au retour sur l’onglet", async () => {
    let account = accountA;
    let pending = false;
    let sent = false;
    let release: ((response: Response) => void) | undefined;
    let held: AbortSignal | null | undefined;
    const request = mockFetch((path, options) => {
      if (path === prefix + "me") {
        if (pending && !release) {
          held = options?.signal;
          return new Promise<Response>(resolve => { release = resolve; });
        }
        return userResponse(account);
      }
      if (path === preferencePath + "?account=" + account) return Response.json(sent ? [dismissed] : [row(1)]);
      if (path === placePath + place(1)) return detail(place(1), account === accountA ? "Café du parc" : "Café du marché");
      if (path === write && options?.method === "PUT") {
        sent = true;
        return new Response(null, { status: 204 });
      }
      throw new Error("Unexpected request");
    });
    await show();
    pending = true;
    await click("Confirmer le retrait");
    expect(held).toBeDefined();
    await act(async () => {
      focusManager.setFocused(false);
      account = accountB;
      focusManager.setFocused(true);
    });
    await waitForText("Café du marché");
    await click("Masquer");
    await act(async () => release?.(userResponse(accountA)));
    expect(sent).toBe(false);
    expect(held?.aborted).toBe(true);
    await click("Confirmer le retrait");
    await waitForText(success);
    const writes = request.mock.calls.filter(([, options]) => options?.method === "PUT");
    expect(writes).toHaveLength(1);
    expect(JSON.parse(String(writes[0][1]?.body))).toEqual({ action: "dismiss", accountId: accountB });
  });
});
