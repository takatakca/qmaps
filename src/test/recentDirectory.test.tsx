import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { focusManager, notifyManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import More from "@/pages/More";
import RecentDirectory from "@/pages/RecentDirectory";
import PublicOwnedListing from "@/components/business/PublicOwnedListing";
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

async function open(path = "/historique") {
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/more" element={<More />} />
          <Route path="/historique" element={<RecentDirectory />} />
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
  it.each(["compte", "préférences", "fiche", "vérification finale"] as const)(
    "relit les consultations sur le compte exact après une réponse suspendue (%s)",
    async stage => {
      vi.useFakeTimers();
      notifyManager.setNotifyFunction(callback => { act(callback); });
      let held: AbortSignal | null | undefined;
      let completeLate: ((response: Response) => void) | undefined;
      let identityReads = 0;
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
          if (!resumed && stage === "préférences") return pending(options);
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
      expect(calls().slice(-4)).toEqual([prefix + "me", preference, placePath + place(1), prefix + "me"]);
      const finishedCalls = calls();
      await act(async () => completeLate?.(stage === "préférences" ? Response.json([row(2)])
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

  it.each([200, 404] as const)("returns from a history listing to newly checked history after HTTP %s", async status => {
    let account = accountA;
    const name = "Fiche d’historique de recette";
    const listingPath = prefix + "places/" + place(1);
    const request = mockFetch((path, options) => {
      if (path === prefix + "me") return userResponse(account);
      if (path === preferencePath + "?account=" + accountA) return Response.json([row(1)]);
      if (path === preferencePath + "?account=" + accountB) return Response.json([]);
      if (path === placePath + place(1)) return detail(place(1), name);
      if (path === listingPath) return status === 200 ? detail(place(1), name)
        : Response.json({ error: "Fiche introuvable" }, { status });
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
    const listingHeading = status === 200 ? name : "Commerce introuvable";
    await waitForText(listingHeading);
    expect(host.querySelector("h1")).toHaveTextContent(listingHeading);
    expect(document.head.querySelector("link[rel=canonical]")).toHaveAttribute("href", "https://qmaps.ca" + permalink);

    const back = [...host.querySelectorAll("a")].find(link => /^Retour à/.test(link.textContent ?? ""));
    expect(back).toHaveAttribute("href", "/historique");
    expect(back).toHaveTextContent("Retour à l’historique");
    account = accountB;
    await act(async () => back!.click());
    await waitForText("Aucune consultation à afficher pour ce compte.");
    expect(host).not.toHaveTextContent(name);
    expect(request.mock.calls.filter(([path]) => path.startsWith(preferencePath + "?")).map(([path]) => path)).toEqual([
      preferencePath + "?account=" + accountA, preferencePath + "?account=" + accountB,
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
      [accountA, accountB].map(id => preferencePath + "?account=" + id),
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
      preferencePath + "?account=" + accountA, preferencePath + "?account=" + accountB,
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
