import { notifyManager } from "@tanstack/react-query";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/App";
import { merchantReviewsUrl } from "@/lib/ownedRoutes";

const { classicProvider, classicCall } = vi.hoisted(() => ({ classicProvider: vi.fn(), classicCall: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: new Proxy({}, { get: classicCall }) }));
vi.mock("@/hooks/useAuth", () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => {
    classicProvider();
    return children;
  },
  useAuth: () => { throw new Error("Classic auth must not mount for merchant reviews"); },
}));

const owner = "qa-owner";
const another = "qa-other";
const first = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const second = "a54c1742-3806-4e7c-87f5-e31707c803dc";
const review = "2155ce85-5e7d-4df4-a0ea-000000000001";
const api = "/api/v1/browser/";
const route = (id: string) => merchantReviewsUrl + "?fiche=" + id;
const scoped = (path: string) => api + path + "?account=" + owner;
const reply = "Merci de votre visite!";
const row = { id: review, rating: 5, body: null, author: "Client de recette", owner_reply: null, mine: false };
const firstPlace = { id: first, name: "Boulangerie de recette", city: "Montréal", owner_review_paging_available: true };
const secondPlace = { id: second, name: "Café indépendant", city: "Laval", owner_review_paging_available: true };
const page = (rows: unknown[]) => Response.json({ items: rows, nextAfter: null });

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  notifyManager.setNotifyFunction(callback => act(callback));
});

const selectors = { button: "button", link: "a[href]", alert: '[role="alert"]', textbox: "textarea" } as const;
const matches = (value: string, name: string | RegExp) => typeof name === "string" ? value === name : name.test(value);
const byRole = (role: keyof typeof selectors, name?: string | RegExp) =>
  [...host.querySelectorAll<HTMLElement>(selectors[role])].find(node => name === undefined ||
    matches((node instanceof HTMLTextAreaElement ? node.labels?.[0]?.firstChild?.textContent : node.textContent)?.trim() ?? "", name));
const byText = (text: string | RegExp) =>
  [...host.querySelectorAll<HTMLElement>("p, h1, h2, h3")].find(node => matches(node.textContent?.trim() ?? "", text));
async function shown(find: () => HTMLElement | undefined) {
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(find()).toBeInTheDocument();
  });
  return find()!;
}
const findRole = (role: keyof typeof selectors, name?: string | RegExp) => shown(() => byRole(role, name));
const findText = (text: string | RegExp) => shown(() => byText(text));
const click = (node: HTMLElement) => act(async () => node.click());

async function open(path: string, extra: (url: string, req: RequestInit) => Response | Promise<Response> | undefined = () => undefined) {
  window.history.replaceState({}, "", path);
  const fetcher = vi.fn(async (url: string, req: RequestInit) => {
    const override = extra(url, req);
    if (override) return override;
    if (url === api + "me") return Response.json({ id: owner, handle: owner, roles: ["user"] });
    if (url === scoped("me/places")) return Response.json([firstPlace, secondPlace]);
    if (url === scoped("me/publication-terms")) return Response.json({ version: "test", accepted: true });
    if (url === scoped("places/" + first + "/owner-reviews")) return page([row]);
    if (url === scoped("places/" + second + "/owner-reviews")) return page([]);
    throw new Error("Unexpected request " + url);
  });
  vi.stubGlobal("fetch", fetcher);
  await act(async () => root.render(<App />));
  // The bookmark redirect starts the lazy workspace import after the first render.
  await act(async () => { await vi.dynamicImportSettled(); });
  return fetcher;
}

async function submitReply() {
  await act(async () => {
    const textarea = byRole("textbox", "Votre réponse") as HTMLTextAreaElement;
    textarea.value = reply;
    textarea.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

async function typeReply(textarea: HTMLTextAreaElement, draft: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, draft);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  notifyManager.setNotifyFunction(callback => callback());
  expect(classicProvider).not.toHaveBeenCalled();
  expect(classicCall).not.toHaveBeenCalled();
  classicProvider.mockClear();
  classicCall.mockClear();
  vi.unstubAllGlobals();
});

describe("merchant portal independent reviews", () => {
  it("routes the old bookmark before Classic auth and sends no catalogue or review request as a guest", async () => {
    const errors = vi.spyOn(console, "error");
    const warnings = vi.spyOn(console, "warn");
    try {
      const fetcher = await open("/merchant?tab=reviews&fiche=" + second, (url) => url === api + "me"
        ? Response.json({ error: "Connexion requise" }, { status: 401 }) : undefined);
      expect(await findRole("button", "Se connecter")).toBeInTheDocument();
      expect(window.location.pathname + window.location.search).toBe(merchantReviewsUrl);
      expect(fetcher.mock.calls.map(([url]) => url)).toEqual([api + "me"]);
      expect.soft(errors.mock.calls.flat().join(" ")).not.toMatch(/not wrapped in act|overlapping act/);
      expect(warnings.mock.calls.flat().join(" ")).not.toContain("React Router Future Flag Warning");
    } finally {
      errors.mockRestore();
      warnings.mockRestore();
    }
  });

  it("verifies the independent account and explicitly selects the correct business", async () => {
    const fetcher = await open("/merchant?tab=reviews&fiche=" + second);
    const firstLink = await findRole("link", /Boulangerie de recette/);
    expect(byRole("link", /Café indépendant/)).toBeInTheDocument();
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([api + "me", scoped("me/places")]);
    await click(firstLink);
    expect(await findText("Note attribuée sans commentaire.")).toBeInTheDocument();
    const read = scoped("places/" + first + "/owner-reviews");
    expect(fetcher.mock.calls.map(([url]) => url)).not.toContain(scoped("places/" + second + "/owner-reviews"));
    expect(fetcher.mock.calls.some(([url, req]) => url === read && req.credentials === "same-origin" && req.cache === "no-store")).toBe(true);
    expect(byRole("button", "Écrire un avis")).toBeUndefined();
    await click(byRole("link", "Choisir un autre commerce")!);
    await click(await findRole("link", /Café indépendant/));
    expect(await findText("Aucun avis publié.")).toBeInTheDocument();
    expect(byText(/Client de recette/)).toBeUndefined();
  });

  it.each([
    [route(first) + "&fiche=" + second, /lien vers ce commerce est invalide/],
    [route("f344a6d1-a00d-49b9-84b0-c480074e3f26"), /ne fait pas partie des commerces/],
  ])("does not read a fabricated or ambiguous selection (%s)", async (link, message) => {
    const fetcher = await open(link);
    expect(await findRole("alert")).toHaveTextContent(message);
    expect(fetcher.mock.calls.every(([url]) => !url.includes("/places/"))).toBe(true);
  });

  it("does not fall back for an explicitly unpublished place", async () => {
    const fetcher = await open(route(first), (url) => url === scoped("me/places")
      ? Response.json([{ ...firstPlace, owner_review_paging_available: false }]) : undefined);
    expect(await findText(/seulement pour les fiches publiées/)).toBeInTheDocument();
    expect(fetcher.mock.calls.every(([url]) => !url.includes("/places/"))).toBe(true);
  });

  it("publishes with the same-origin QMAPS session, exact account and place, and reads the confirmed reply", async () => {
    let saved = false;
    const fetcher = await open(route(first), (url, req) => {
      if (url === scoped("places/" + first + "/reviews/" + review + "/reply") && req.method === "PUT") {
        expect(req.credentials).toBe("same-origin");
        expect(req.headers).not.toHaveProperty("Authorization");
        expect(JSON.parse(String(req.body))).toEqual({ body: reply });
        saved = true;
        return new Response(null, { status: 204 });
      }
      if (url === scoped("places/" + first + "/owner-reviews") && saved) return page([{ ...row, owner_reply: reply }]);
    });
    await findRole("button", "Publier la réponse");
    await submitReply();
    expect(await findText("Réponse publiée")).toBeInTheDocument();
    expect(await findText("Réponse du commerce · " + reply)).toBeInTheDocument();
    expect(fetcher.mock.calls.filter(([, req]) => req.method === "PUT")).toHaveLength(1);
    expect(fetcher.mock.calls.every(([url]) => url.startsWith(api))).toBe(true);
  });

  it("checks an uncertain write by exact review ID without replaying it", async () => {
    const base = "places/" + first;
    const fetcher = await open(route(first), (url, req) => {
      if (url === scoped(base + "/reviews/" + review + "/reply") && req.method === "PUT")
        return Response.json({ error: "indisponible" }, { status: 503 });
      if (url === scoped(base + "/owner-reviews") + "&review=" + review)
        return page([{ ...row, owner_reply: reply }]);
    });
    await findRole("button", "Publier la réponse");
    await submitReply();
    expect(await findText("Réponse publiée")).toBeInTheDocument();
    expect(fetcher.mock.calls.filter(([, req]) => req.method === "PUT")).toHaveLength(1);
    expect(fetcher.mock.calls.some(([url, req]) =>
      url === scoped(base + "/owner-reviews") + "&review=" + review && req.method === "GET")).toBe(true);
  });

  it.each([
    { published: reply, expectedEditor: reply, confirmed: true },
    { published: "Réponse envoyée ailleurs", expectedEditor: "Réponse envoyée ailleurs", confirmed: false },
    { published: "Réponse initiale", expectedEditor: reply, confirmed: false },
  ])("shows the full updated review and preserves unrelated drafts after an uncertain reply ($published)", async ({
    published, expectedEditor, confirmed,
  }) => {
    const list = scoped("places/" + first + "/owner-reviews");
    const exact = list + "&review=" + review;
    const initial = { ...row, body: "Avis initial", owner_reply: "Réponse initiale" };
    const other = { ...row, id: second, body: "Autre avis" };
    const updated = { ...row, body: "Avis révisé", rating: 3, author: "Auteur renommé", owner_reply: published };
    const fetcher = await open(route(first), (url, req) => {
      if (url === list) return page([initial, other]);
      if (req.method === "PUT") return Response.json({ error: "Indisponible" }, { status: 503 });
      if (url === exact) return page([updated]);
    });
    await findText(initial.body);
    const editors = () => host.querySelectorAll<HTMLTextAreaElement>("textarea[name=reply]");
    await typeReply(editors()[1], "Brouillon voisin");
    await typeReply(editors()[0], reply);
    await click(byRole("button", "Publier la réponse")!);
    await findText(confirmed ? "Réponse publiée" : "La modification de l’avis n’a pas été confirmée.");
    expect.soft(byText(updated.body)).toBeInTheDocument();
    expect.soft(byText(initial.body)).toBeUndefined();
    expect.soft(byText("Auteur renommé · 3/5")).toBeInTheDocument();
    expect(byText("Réponse du commerce · " + published)).toBeInTheDocument();
    expect(editors()[0]).toHaveValue(expectedEditor);
    expect(editors()[1]).toHaveValue("Brouillon voisin");
    expect(fetcher.mock.calls.filter(([, req]) => req.method === "PUT")).toHaveLength(1);
    expect(fetcher.mock.calls.filter(([url]) => url === exact)).toHaveLength(1);
  });

  it.each(["  Réponse inachevée  ", ""])("restores an unsent reply across pages, including an empty edit (%j)", async draft => {
    const list = scoped("places/" + first + "/owner-reviews");
    let published = "Réponse précédente";
    const fetcher = await open(route(first), url => {
      if (url === list) return Response.json({ items: [{ ...row, owner_reply: published }], nextAfter: "older" });
      if (url === list + "&after=older") return page([{ ...row, id: second, body: "Avis ancien" }]);
    });
    await typeReply(await findRole("textbox", "Votre réponse") as HTMLTextAreaElement, draft);
    await click(await findRole("button", "Avis plus anciens"));
    await findText("Avis ancien");
    expect(byRole("textbox", "Votre réponse")).toHaveValue("");
    await click(await findRole("button", "Avis plus récents"));
    await findText("Réponse du commerce · " + published);
    expect(byRole("textbox", "Votre réponse")).toHaveValue(draft);
    await click(await findRole("button", "Avis plus anciens"));
    await findText("Avis ancien");
    published = "Réponse actualisée ailleurs";
    await click(await findRole("button", "Avis plus récents"));
    await findText("Réponse du commerce · " + published);
    expect(byRole("textbox", "Votre réponse")).toHaveValue(published);
    expect(fetcher.mock.calls.every(([, req]) => req.method === "GET")).toBe(true);
  });

  it("discards unsent replies when leaving the selected business", async () => {
    const fetcher = await open(route(first));
    await typeReply(await findRole("textbox") as HTMLTextAreaElement, "Ne pas transférer");
    await click(await findRole("link", "Choisir un autre commerce"));
    await click(await findRole("link", /Boulangerie de recette/));
    expect(await findRole("textbox")).toHaveValue("");
    expect(fetcher.mock.calls.every(([, req]) => req.method === "GET")).toBe(true);
  });

  it("keeps the older page reachable without announcing an empty catalogue after the last visible review disappears", async () => {
    const list = scoped("places/" + first + "/owner-reviews");
    const fetcher = await open(route(first), (url, req) => {
      if (url === list) return Response.json({ items: [row], nextAfter: "older" });
      if (url === list + "&after=older") return page([{ ...row, id: second, body: "Avis ancien" }]);
      if (req.method === "PUT") return Response.json({ error: "Avis introuvable" }, { status: 404 });
    });
    await findRole("button", "Publier la réponse");
    await submitReply();
    await findText("Avis introuvable");
    expect(byText("Aucun avis publié.")).toBeUndefined();
    expect(byText("Aucun avis sur cette page.")).toBeInTheDocument();
    await click(await findRole("button", "Avis plus anciens"));
    await findText("Avis ancien");
    expect(fetcher.mock.calls.filter(([, req]) => req.method === "PUT")).toHaveLength(1);
  });

  it.each([503, 404])("unlocks other reviews if the selected review disappears during a reply (%i)", async status => {
    const list = scoped("places/" + first + "/owner-reviews");
    const older = list + "&after=older";
    const exact = list + "&review=" + review;
    const other = { ...row, id: "2155ce85-5e7d-4df4-a0ea-000000000002", body: "Autre avis" };
    const fetcher = await open(route(first), (url, req) => {
      if (url === list) return Response.json({ items: [{ ...row, id: "2155ce85-5e7d-4df4-a0ea-000000000003", body: "Avis récent" }], nextAfter: "older" });
      if (url === older) return page([{ ...row, body: "Avis retiré" }, other]);
      if (req.method === "PUT") return Response.json({ error: status === 404 ? "Avis introuvable" : "Indisponible" }, { status });
      if (url === exact) return page([]);
    });
    await click(await findRole("button", "Avis plus anciens"));
    await findText("Avis retiré");
    const draft = host.querySelectorAll<HTMLTextAreaElement>("textarea[name=reply]")[1];
    await typeReply(draft, "Réponse en cours");
    await submitReply();
    await findText(status === 404 ? "Avis introuvable" : "La modification de l’avis n’a pas été confirmée.");
    expect(byText("Avis retiré")).toBeUndefined();
    expect(byText("Réponse publiée")).toBeUndefined();
    expect(byRole("button", "Réessayer la lecture des avis")).toBeUndefined();
    expect(byText("Autre avis")).toBeInTheDocument();
    expect(byRole("textbox", "Votre réponse")).toHaveValue("Réponse en cours");
    expect(byRole("button", "Publier la réponse")).toBeEnabled();
    await click(byRole("button", "Avis plus récents")!);
    await findText("Avis récent");
    await click(await findRole("button", "Avis plus anciens"));
    await findText("Autre avis");
    expect(host.querySelectorAll<HTMLTextAreaElement>("textarea[name=reply]")[1]).toHaveValue("Réponse en cours");
    expect(fetcher.mock.calls.filter(([, req]) => req.method === "PUT")).toHaveLength(1);
    expect(fetcher.mock.calls.filter(([url]) => url === exact)).toHaveLength(status === 503 ? 1 : 0);
  });

  it.each([
    { status: 409, message: "Session modifiée", account: another },
    { status: 403, message: "Accès refusé", account: owner },
  ])("hides the old review after access is refused ($status), without retrying the reply", async ({ status, message, account }) => {
    let switched = false;
    const fetcher = await open(route(first), (url, req) => {
      if (req.method === "PUT") {
        switched = true;
        return Response.json({ error: message }, { status });
      }
      if (switched && url === api + "me") return Response.json({ id: account, handle: account, roles: ["user"] });
      if (switched && url === api + "me/places?account=" + account) return Response.json([secondPlace]);
    });
    await findText("Note attribuée sans commentaire.");
    await submitReply();
    await click(await findRole("button", "Vérifier ma connexion"));
    expect(await findRole("alert")).toHaveTextContent(/ne fait pas partie des commerces/);
    expect(byText("Note attribuée sans commentaire.")).toBeUndefined();
    expect(byRole("textbox", "Votre réponse")).toBeUndefined();
    expect(fetcher.mock.calls.filter(([, req]) => req.method === "PUT")).toHaveLength(1);
  });

  it("distinguishes a failed catalogue read from an empty result and can retry", async () => {
    let reads = 0;
    const fetcher = await open(merchantReviewsUrl, (url) => {
      if (url === scoped("me/places")) return ++reads === 1
        ? Response.json({ error: "Service indisponible" }, { status: 503 }) : Response.json([]);
    });
    expect(await findRole("alert")).toHaveTextContent("Impossible de vérifier vos commerces.");
    expect(byText("Aucun commerce à gérer avec ce compte QMAPS.")).toBeUndefined();
    await click(await findRole("button", "Réessayer"));
    expect(await findText("Aucun commerce à gérer avec ce compte QMAPS.")).toBeInTheDocument();
    expect(fetcher.mock.calls.filter(([url]) => url === scoped("me/places"))).toHaveLength(2);
  });

  it("suppresses reply controls when ownership is no longer confirmed by the private review endpoint", async () => {
    const fetcher = await open(route(first), (url) => {
      if (url === scoped("places/" + first + "/owner-reviews"))
        return Response.json({ error: "Avis introuvables" }, { status: 404 });
    });
    expect(await findRole("alert")).toHaveTextContent("Avis introuvables");
    expect(await findRole("button", "Vérifier ma connexion")).toBeInTheDocument();
    expect(byRole("textbox", "Votre réponse")).toBeUndefined();
    expect(fetcher.mock.calls.some(([url]) => url === scoped("places/" + first + "/reviews"))).toBe(false);
  });

  it.each([undefined, null, "true"])("keeps the account-scoped review list read-only for owner paging value %s", async capability => {
    const legacyList = scoped("places/" + first + "/reviews");
    const legacyReply = scoped("places/" + first + "/reviews/" + review + "/reply");
    const fetcher = await open(route(first), (url, req) => {
      if (url === scoped("me/places")) return Response.json([{
        ...firstPlace, owner_review_paging_available: capability,
      }]);
      if (url === legacyList) return Response.json([row]);
      if (url === legacyReply && req.method === "PUT") return new Response(null, { status: 204 });
    });
    expect(await findText("Note attribuée sans commentaire.")).toBeInTheDocument();
    expect(byText("La réponse aux avis est indisponible pour le moment.")).toBeInTheDocument();
    await vi.waitFor(() => expect(fetcher.mock.calls.map(([url]) => url)).toContain(legacyList));
    expect(fetcher.mock.calls.some(([url]) => url.includes("owner-reviews"))).toBe(false);
    if (byRole("textbox", "Votre réponse")) await submitReply();
    expect(fetcher.mock.calls.filter(([, req]) => req.method === "PUT").map(([url]) => url)).toEqual([]);
    expect(byRole("textbox", "Votre réponse")).toBeUndefined();
    expect(fetcher.mock.calls.some(([url]) => url === scoped("me/publication-terms"))).toBe(false);
  });
});
