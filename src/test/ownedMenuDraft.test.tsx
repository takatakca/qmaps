import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";
import { ownedListingManageUrl } from "@/lib/ownedRoutes";

vi.mock("@/components/account/OwnedGallery", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedReviews", () => ({ default: () => null }));

const api = "/api/v1/browser/";
const place = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const viewer = { id: "e962bb74-d5d0-4d10-bfe3-cc48d86c7782", handle: "menu-recette", roles: ["owner"] };
const other = { ...viewer, id: "d962bb74-d5d0-4d10-bfe3-cc48d86c7782" };
const shop = { id: place, name: "Commerce de recette", city: "Montréal" };
const path = api + `places/${place}/owner-menu/drafts`;
const account = "?account=" + viewer.id;
const error = (status: number, message: string) => Response.json({ error: message }, { status });
const success = "Article enregistré en brouillon. Il n’est pas affiché dans le menu public.";
const name = "Soupe de recette";
const fields = (priceCents: number | null) => ({ name, description: null, category: null, priceCents, currency: "CAD" });
const receipt = (requestId: string, priceCents: number | null) => ({
  account: viewer.id, placeId: place, requestId, itemId: requestId, ...fields(priceCents), isAvailable: false,
});
const v4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const panel = () => [...host.querySelectorAll("h1,h2,h3,h4,h5,h6")]
  .find(heading => heading.textContent?.trim() === "Ajouter un article au menu")?.closest("section");
const button = (label: string) => [...(panel()?.querySelectorAll("button") ?? [])].find(el => el.textContent?.trim() === label);

let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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

async function mount(handler: (url: string, req: RequestInit) => Response | Promise<Response>, options: {
  capability?: unknown; current?: () => typeof viewer;
} = {}) {
  const fetcher = vi.fn(async (url: string, req: RequestInit) => {
    if (url === api + "me") return Response.json(options.current?.() ?? viewer);
    if (url === api + "me/places" + account) {
      return Response.json([{ ...shop, owner_menu_draft_available: "capability" in options ? options.capability : true }]);
    }
    if (url === path + account || url.startsWith(path + "/")) return handler(url, req);
    if (url.startsWith(api + "me/publication-terms?")) return Response.json({ version: "test", accepted: true });
    if (url.startsWith(api + `places/${place}/posts`)) return Response.json([]);
    return error(404, "Introuvable");
  });
  vi.stubGlobal("fetch", fetcher);
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[ownedListingManageUrl(place)]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OwnedWorkspace />
    </MemoryRouter>
  </QueryClientProvider>));
  return () => fetcher.mock.calls.filter(([url]) => url.startsWith(path)).map(([url, req]) => [req.method, url]);
}

async function click(label: string) {
  await vi.waitFor(() => expect(button(label)).toBeEnabled());
  await act(async () => button(label)!.click());
}

async function edit(label: string, value: string) {
  const element = [...(panel()?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea") ?? [])]
    .find(field => [...(field.labels ?? [])].some(l => l.textContent?.trim() === label));
  expect(element).toBeDefined();
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value);
    element!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function preview(price = "") {
  await vi.waitFor(() => expect(panel()).toBeInTheDocument());
  await edit("Nom de l’article", name);
  await edit("Prix (CAD)", price);
  await click("Vérifier le brouillon");
}

function confirmPayload(req: RequestInit, priceCents: number | null) {
  const body = JSON.parse(String(req.body));
  expect(body.requestId).toMatch(v4);
  expect(body).toEqual({ requestId: body.requestId, fields: fields(priceCents), confirmed: true });
  return body.requestId as string;
}

describe("draft-only article creation for an exact independent merchant menu", () => {
  it("offers draft creation only on the capable listing and requires a local review before creating a CAD zero-price draft", async () => {
    let id: string;
    const reads = await mount((url, req) => {
      expect([req.method, url]).toEqual(["POST", path + account]);
      id = confirmPayload(req, 0);
      return Response.json(receipt(id, 0), { status: 201 });
    });
    await preview("0,00");
    expect(panel()).toHaveTextContent(name);
    expect(panel()).toHaveTextContent(/0,00/);
    expect(reads()).toEqual([]);
    await click("Enregistrer le brouillon");
    await vi.waitFor(() => expect(panel()).toHaveTextContent(success));
    expect(reads()).toEqual([["POST", path + account]]);
  });

  it.each([false, undefined, "true"])("does not offer a form when the listing capability is %s", async capability => {
    const reads = await mount(() => error(500, "Un appel a été fait"), { capability });
    await vi.waitFor(() => expect(host).toHaveTextContent(shop.name));
    expect(panel()).toBeUndefined();
    expect(reads()).toEqual([]);
  });

  it("does not silently round an invalid CAD price in the preview or call the API", async () => {
    const reads = await mount(() => error(500, "Un appel a été fait"));
    await vi.waitFor(() => expect(panel()).toBeInTheDocument());
    await edit("Nom de l’article", name);
    await edit("Prix (CAD)", "0,001");
    const control = button("Vérifier le brouillon");
    expect(control).toBeDefined();
    if (!control!.disabled) await act(async () => control!.click());
    expect(button("Enregistrer le brouillon")).toBeUndefined();
    expect(reads()).toEqual([]);
  });

  it("reviews locally, then saves the latest confirmed fields only once", async () => {
    let finishPost: () => void;
    const reads = await mount((url, req) => {
      expect([req.method, url]).toEqual(["POST", path + account]);
      const body = JSON.parse(String(req.body));
      expect(body.requestId).toMatch(v4);
      const expected = { ...fields(1234), description: "Nouvelle description", category: "Entrée" };
      expect(body).toEqual({ requestId: body.requestId, fields: expected, confirmed: true });
      return new Promise<Response>(resolve => {
        finishPost = () => resolve(Response.json({ ...receipt(body.requestId, 1234), ...expected }, { status: 201 }));
      });
    });
    await preview();
    await click("Modifier");
    await edit("Description", " Nouvelle description ");
    await edit("Catégorie", " Entrée ");
    await edit("Prix (CAD)", "12,34");
    await click("Vérifier le brouillon");
    expect(panel()).toHaveTextContent("Nouvelle description");
    expect(reads()).toEqual([]);
    const confirm = button("Enregistrer le brouillon")!;
    await act(async () => { confirm.click(); confirm.click(); });
    expect(reads()).toEqual([["POST", path + account]]);
    expect(panel()).not.toHaveTextContent(success);
    await act(async () => finishPost!());
    await vi.waitFor(() => expect(panel()).toHaveTextContent(success));
    expect(reads()).toEqual([["POST", path + account]]);
  });

  it("retains the original entry and requires a new review and confirmation after a POST explicitly not attempted", async () => {
    const ids: string[] = [];
    const reads = await mount((_url, req) => {
      if (req.method !== "POST") return error(404, "Introuvable");
      const body = JSON.parse(String(req.body));
      ids.push(body.requestId);
      if (ids.length === 1) return Response.json({ error: "Indisponible", code: "menu_draft_not_attempted" }, { status: 503 });
      return Response.json({ ...receipt(body.requestId, 1234), description: "Du jour", category: "Entrée" }, { status: 201 });
    });
    await preview("12,34");
    await click("Modifier");
    await edit("Description", " Du jour ");
    await edit("Catégorie", "Entrée");
    await click("Vérifier le brouillon");
    await click("Enregistrer le brouillon");
    expect(panel()).toHaveTextContent("Enregistrement indisponible. Votre saisie est conservée.");
    expect([...panel()!.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea")].map(el => el.value))
      .toEqual([name, " Du jour ", "Entrée", "12,34"]);
    expect(button("Vérifier le reçu")).toBeUndefined();
    expect(button("Enregistrer le brouillon")).toBeUndefined();
    await click("Vérifier le brouillon");
    expect(reads()).toEqual([["POST", path + account]]);
    await click("Enregistrer le brouillon");
    expect(panel()).toHaveTextContent(success);
    expect(reads()).toEqual([["POST", path + account], ["POST", path + account]]);
    expect(new Set(ids).size).toBe(2);
  });

  it.each(["compte changé", "lecture interrompue"])("keeps the unsaved fields hidden until the same account is verified (%s)", async state => {
    let verify = false;
    const reads = await mount(() => {
      verify = true;
      return Response.json({ error: "Indisponible", code: "menu_draft_not_attempted" }, { status: 503 });
    }, { current: () => {
      if (!verify) return viewer;
      if (state === "lecture interrompue") throw new Error("Connexion interrompue");
      return other;
    } });
    await preview();
    await click("Enregistrer le brouillon");
    expect(button("Vérifier ma connexion")).toBeEnabled();
    expect(panel()?.querySelector("input,textarea")).toBeNull();
    expect(panel()).not.toHaveTextContent(name);
    verify = false;
    await click("Vérifier ma connexion");
    expect(panel()?.querySelector("input")).toHaveValue(name);
    expect(button("Vérifier le brouillon")).toBeEnabled();
    expect(reads()).toEqual([["POST", path + account]]);
  });

  it.each([
    [503, { code: "menu_draft_not_attempted", extra: true }],
    [503, { code: "menu_draft_update_not_attempted" }],
    [500, { code: "menu_draft_not_attempted" }],
    [422, { code: "menu_draft_not_attempted" }],
    [503, {}],
  ] as const)("keeps receipt-only recovery for ambiguous POST %i %j and ignores a non-attempt code from GET", async (status, detail) => {
    let id: string;
    const reads = await mount((_url, req) => {
      if (req.method === "POST") {
        id = confirmPayload(req, null);
        return Response.json({ error: "Indisponible", ...detail }, { status });
      }
      return Response.json({ error: "Indisponible", code: "menu_draft_not_attempted" }, { status: 503 });
    });
    await preview();
    await click("Enregistrer le brouillon");
    expect(button("Vérifier le reçu")).toBeEnabled();
    await click("Vérifier le reçu");
    expect(panel()?.querySelector("input,textarea")).toBeNull();
    expect(button("Vérifier le reçu")).toBeEnabled();
    expect(reads()).toEqual([["POST", path + account], ["GET", path + "/" + id! + account], ["GET", path + "/" + id! + account]]);
  });

  it("keeps a blank price absent and recovers a lost POST with the exact request receipt only", async () => {
    let id: string;
    const reads = await mount((url, req) => {
      if (req.method === "POST") {
        id = confirmPayload(req, null);
        return error(503, "Réponse perdue");
      }
      expect([req.method, url]).toEqual(["GET", path + "/" + id + account]);
      return Response.json(receipt(id, null));
    });
    await preview();
    await click("Enregistrer le brouillon");
    await vi.waitFor(() => expect(panel()).toHaveTextContent(success));
    expect(reads()).toEqual([["POST", path + account], ["GET", path + "/" + id! + account]]);
  });

  it.each([
    ["wrong item", { itemId: other.id }],
    ["wrong account", { account: other.id }],
    ["wrong place", { placeId: other.id }],
    ["wrong fields", { priceCents: 0 }],
    ["public article", { isAvailable: true }],
  ])("does not accept %s or a missing receipt, and never replays the POST", async (_case, overrides) => {
    let id: string;
    let published = true;
    const reads = await mount((url, req) => {
      if (req.method === "POST") {
        id = confirmPayload(req, null);
        return Response.json({ ...receipt(id, null), ...overrides });
      }
      expect([req.method, url]).toEqual(["GET", path + "/" + id + account]);
      return published ? error(404, "Introuvable") : Response.json(receipt(id, null));
    });
    await preview();
    await click("Enregistrer le brouillon");
    await vi.waitFor(() => expect(button("Vérifier le reçu")).toBeEnabled());
    expect(panel()).not.toHaveTextContent(success);
    expect(button("Enregistrer le brouillon")).toBeUndefined();
    published = false;
    await click("Vérifier le reçu");
    await vi.waitFor(() => expect(panel()).toHaveTextContent(success));
    expect(reads()).toEqual([["POST", path + account], ["GET", path + "/" + id! + account], ["GET", path + "/" + id! + account]]);
  });

  it("masks a draft after session refusal and waits for the same account before reading", async () => {
    let id: string;
    let current = viewer;
    const reads = await mount((url, req) => {
      if (req.method === "POST") {
        id = confirmPayload(req, null);
        return error(409, "Session modifiée");
      }
      expect([req.method, url]).toEqual(["GET", path + "/" + id + account]);
      return Response.json(receipt(id, null));
    }, { current: () => current });
    await preview();
    await click("Enregistrer le brouillon");
    await vi.waitFor(() => expect(button("Vérifier ma connexion")).toBeEnabled());
    expect(panel()).not.toHaveTextContent(name);
    expect(panel()).not.toHaveTextContent(id!);
    expect(panel()?.querySelector("input,textarea")).toBeNull();
    current = other;
    await click("Vérifier ma connexion");
    expect(reads()).toEqual([["POST", path + account]]);
    expect(panel()).not.toHaveTextContent(name);
    current = viewer;
    await click("Vérifier ma connexion");
    await vi.waitFor(() => expect(panel()).toHaveTextContent(success));
    expect(reads()).toEqual([["POST", path + account], ["GET", path + "/" + id! + account]]);
  });
});
