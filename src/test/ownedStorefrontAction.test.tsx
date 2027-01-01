import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { defaultScheduler, notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";
import { ownedListingManageUrl } from "@/lib/ownedRoutes";

vi.mock("@/components/account/OwnedGallery", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedReviews", () => ({ default: () => null }));
const api = "/api/v1/browser/";
const place = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const viewer = { id: "e962bb74-d5d0-4d10-bfe3-cc48d86c7782", handle: "gestion-recette", roles: ["owner"] };
const other = { ...viewer, id: "d962bb74-d5d0-4d10-bfe3-cc48d86c7782" };
const shop = { id: place, name: "Commerce de recette", city: "Montréal" };
const id = "4a85bcd4-c2d8-4873-854f-c2c34e09221f";
const start = { id, title: "Ancien brouillon", body: "Description en cours", linkUrl: "https://example.invalid/old", published: false };
const fields = { title: "Réserver une visite", body: start.body, linkUrl: "https://example.invalid/new", published: true };
const saved = { id, ...fields };
const actionRoute = api + `places/${place}/storefront-action?account=${viewer.id}`;
const envelope = (action = start, account = viewer.id, placeId = place) => ({ account, placeId, action });
const failed = (status: number, error: string) => Response.json({ error }, { status });
const panel = () => host.querySelector('[aria-label="Bouton d’action"]');
const button = (label: string) => [...(panel()?.querySelectorAll("button") ?? [])].find(x => x.textContent === label);
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // Let the editor's initial read settle in the same act as the catalogue notification.
  notifyManager.setScheduler(queueMicrotask);
});
afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setScheduler(defaultScheduler);
  vi.unstubAllGlobals();
});

async function mount(handler: (req: RequestInit) => Response | Promise<Response>, options?: {
  capable?: boolean; user?: () => typeof viewer; present?: boolean; path?: string; catalogue?: () => Response;
}) {
  const fetcher = vi.fn(async (url: string, req: RequestInit) => {
    if (url === api + "me") return Response.json(options?.user?.() ?? viewer);
    if (url === api + "me/places?account=" + viewer.id)
      return options?.catalogue?.() ?? Response.json(options?.present === false ? [] : [{ ...shop, owner_storefront_action_available: options?.capable !== false }]);
    if (url === actionRoute) return handler(req);
    if (url === api + `places/${place}/profile?account=${viewer.id}`) return Response.json({ ...shop, description: null });
    if (url.startsWith(api + "me/publication-terms?")) return Response.json({ version: "test", accepted: true });
    if (url.startsWith(api + `places/${place}/posts`)) return Response.json([]);
    return failed(404, "Introuvable");
  });
  vi.stubGlobal("fetch", fetcher);
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[options?.path ?? ownedListingManageUrl(place)]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OwnedWorkspace />
    </MemoryRouter>
  </QueryClientProvider>));
  return () => fetcher.mock.calls.filter(([url]) => url === actionRoute).map(([, req]) => req.method);
}
async function click(label: string) {
  await vi.waitFor(() => expect(button(label)).toBeEnabled());
  await act(async () => button(label)!.click());
}
async function edit(label: string, value: string) {
  const field = [...(panel()?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea") ?? [])]
    .find(element => [...(element.labels ?? [])].some(l => l.firstChild?.textContent?.trim() === label));
  expect(field).toBeDefined();
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
    field!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function prepare(body?: string) {
  await vi.waitFor(() => expect(panel()).toHaveTextContent("Texte du bouton"));
  await edit("Texte du bouton", fields.title);
  if (body !== undefined) await edit("Description facultative", body);
  await edit("Destination HTTPS", fields.linkUrl);
  await act(async () => panel()!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  await click("Vérifier le bouton");
}

describe("storefront button in the verified independent merchant workspace", () => {
  it.each(["direct", "lost"])('confirms a new state only after one confirmed exact PUT (%s)', async mode => {
    let wrote = false;
    const reads = await mount(req => {
      if (req.method === "GET") return Response.json(envelope(wrote ? saved : start));
      expect(JSON.parse(String(req.body))).toEqual({ expected: start, fields, confirmed: true });
      wrote = true;
      return mode === "lost" ? failed(408, "Réponse indisponible") : Response.json(envelope(saved));
    });
    await prepare();
    expect(panel()).toHaveTextContent(fields.linkUrl);
    expect(reads()).toEqual(["GET"]);
    await click("Confirmer l’enregistrement");
    expect(panel()).toHaveTextContent(mode === "direct" ? "Bouton d’action enregistré." : "Le bouton actuel correspond à votre choix.");
    expect(reads()).toEqual(mode === "direct" ? ["GET", "PUT"] : ["GET", "PUT", "GET"]);
  });
  it.each(["https://example.invalid", "https://example.invalid:abc/legacy"])(
    "unpublishes the inherited button without editing its contents (%s)", async linkUrl => {
      const original = { ...start, title: "  Bouton hérité  ", body: "  Description  ", linkUrl, published: true };
      const hidden = { title: original.title, body: original.body, linkUrl, published: false };
      const reads = await mount(req => {
        if (req.method === "GET") return Response.json(envelope(original));
        expect(JSON.parse(String(req.body))).toEqual({ expected: original, fields: hidden, confirmed: true });
        return Response.json(envelope({ id, ...hidden }));
      });
      await vi.waitFor(() => expect(panel()).toHaveTextContent("Publié sur la fiche"));
      await act(async () => panel()!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
      await click("Vérifier le bouton");
      expect(reads()).toEqual(["GET"]);
      await click("Confirmer l’enregistrement");
      expect(panel()).toHaveTextContent("Brouillon, non affiché sur la fiche");
      expect(reads()).toEqual(["GET", "PUT"]);
    },
  );

  it("does not load the editor without the capability for this exact managed listing", async () => {
    const reads = await mount(() => Response.json(envelope()), { capable: false });
    await vi.waitFor(() => expect(host).toHaveTextContent(shop.name));
    expect(panel()).toBeNull();
    expect(reads()).toEqual([]);
  });
  it("requires a safe HTTPS destination before showing the confirmation", async () => {
    const reads = await mount(() => Response.json(envelope()));
    await vi.waitFor(() => expect(panel()).toHaveTextContent("Texte du bouton"));
    await edit("Destination HTTPS", "http://example.invalid/pas-securise");
    expect(button("Vérifier le bouton")).toBeDisabled();
    expect(button("Confirmer l’enregistrement")).toBeUndefined();
    expect(reads()).toEqual(["GET"]);
  });
  it("keeps a wrong-account receipt unconfirmed until an explicit matching reread without replay", async () => {
    let wrote = false;
    let correct = false;
    const reads = await mount(req => {
      if (req.method === "GET") return Response.json(envelope(wrote ? saved : start, wrote && !correct ? other.id : viewer.id));
      wrote = true;
      return Response.json(envelope(saved, other.id));
    });
    await prepare();
    await click("Confirmer l’enregistrement");
    expect(panel()).toHaveTextContent("L’enregistrement n’a pas été confirmé.");
    expect(panel()).not.toHaveTextContent("Bouton d’action enregistré.");
    expect(button("Confirmer l’enregistrement")).toBeUndefined();
    correct = true;
    await click("Relire le bouton");
    expect(panel()).toHaveTextContent("Le bouton actuel correspond à votre choix.");
    expect(reads()).toEqual(["GET", "PUT", "GET", "GET"]);
  });
  const notAttempted = { error: "Indisponible", code: "storefront_action_not_attempted" };
  it.each([null, start])("garde la saisie et exige une nouvelle confirmation si le PUT n’a pas commencé (version %j)", async expected => {
    const writes: unknown[] = [];
    const reads = await mount(req => {
      if (req.method === "GET") return Response.json({ ...envelope(), action: expected });
      writes.push(JSON.parse(String(req.body)));
      return writes.length === 1 ? Response.json(notAttempted, { status: 503 }) : Response.json(envelope(saved));
    });
    const body = "  " + fields.body + "  ";
    await prepare(body);
    await click("Confirmer l’enregistrement");
    expect(reads()).toEqual(["GET", "PUT"]);
    expect(panel()).toHaveTextContent("Votre saisie est conservée.");
    expect(panel()?.querySelector('[name="storefront-title"]')).toHaveValue(fields.title);
    expect(panel()?.querySelector('[name="storefront-body"]')).toHaveValue(body);
    expect(panel()?.querySelector('[name="storefront-url"]')).toHaveValue(fields.linkUrl);
    expect(panel()?.querySelector('[type="checkbox"]')).toBeChecked();
    expect(button("Confirmer l’enregistrement")).toBeUndefined();
    await click("Vérifier le bouton");
    expect(writes).toEqual([{ expected, fields, confirmed: true }]);
    await click("Confirmer l’enregistrement");
    expect(reads()).toEqual(["GET", "PUT", "PUT"]);
    expect(writes[1]).toEqual(writes[0]);
    expect(panel()).toHaveTextContent("Bouton d’action enregistré.");
  });
  it.each([
    [503, { ...notAttempted, extra: true }], [500, notAttempted],
    [503, { ...notAttempted, code: "menu_draft_content_not_attempted" }], [503, { error: "Indisponible" }],
  ] as const)("maintient le doute après un PUT %i %j même si le GET porte le code du refus", async (status, detail) => {
    let sent = false;
    const reads = await mount(req => {
      if (req.method === "GET") return sent ? Response.json(notAttempted, { status: 503 }) : Response.json(envelope());
      sent = true;
      return Response.json(detail, { status });
    });
    await prepare();
    await click("Confirmer l’enregistrement");
    expect(reads()).toEqual(["GET", "PUT", "GET"]);
    expect(panel()).toHaveTextContent("L’enregistrement n’a pas été confirmé.");
    expect(button("Vérifier le bouton")).toBeDisabled();
    expect(button("Relire le bouton")).toBeEnabled();
  });
  it.each(["Acceptez les conditions de publication dans votre compte QMAPS.", "Accès refusé"])(
    "respecte le refus 403 du serveur (%s)", async message => {
      const reads = await mount(req => req.method === "GET" ? Response.json(envelope()) : failed(403, message));
      await prepare();
      await click("Confirmer l’enregistrement");
      expect(reads()).toEqual(["GET", "PUT"]);
      if (message === "Accès refusé") {
        expect(button("Vérifier ma connexion")).toBeEnabled();
        expect(panel()?.querySelector("input")).toBeNull();
      } else {
        expect(panel()).toHaveTextContent(message);
        expect(button("Vérifier le bouton")).toBeEnabled();
      }
    },
  );
  it("lets the owner review the same draft again after rereading an unchanged button", async () => {
    let mayReread = false;
    let attempts = 0;
    const reads = await mount(req => {
      if (req.method === "GET") return mayReread || attempts === 0
        ? Response.json(envelope()) : failed(503, "Lecture indisponible");
      expect(JSON.parse(String(req.body))).toEqual({ expected: start, fields, confirmed: true });
      attempts += 1;
      return attempts === 1 ? failed(503, "Envoi indisponible") : Response.json(envelope(saved));
    });
    await prepare();
    await click("Confirmer l’enregistrement");
    expect(button("Vérifier le bouton")).toBeDisabled();
    expect(reads()).toEqual(["GET", "PUT", "GET"]);
    mayReread = true;
    await click("Relire le bouton");
    expect(button("Vérifier le bouton")).toBeEnabled();
    expect(panel()?.querySelector('[name="storefront-title"]')).toHaveValue(fields.title);
    expect(panel()?.querySelector('[name="storefront-url"]')).toHaveValue(fields.linkUrl);
    expect(reads()).toEqual(["GET", "PUT", "GET", "GET"]);
    await click("Vérifier le bouton");
    expect(attempts).toBe(1);
    await click("Confirmer l’enregistrement");
    expect(panel()).toHaveTextContent("Bouton d’action enregistré.");
    expect(reads()).toEqual(["GET", "PUT", "GET", "GET", "PUT"]);
  });
  it("shows a concurrent revision and keeps the draft out of the write path until explicitly accepted", async () => {
    let conflict = false;
    const reads = await mount(req => {
      if (req.method === "GET") return Response.json(envelope(conflict ? { ...start, title: "Choix plus récent" } : start));
      conflict = true;
      return failed(409, "Le bouton d’action a changé depuis sa lecture");
    });
    await prepare();
    await click("Confirmer l’enregistrement");
    expect(panel()).toHaveTextContent("Choix plus récent");
    expect(button("Vérifier le bouton")).toBeDisabled();
    await click("Revoir mon brouillon");
    expect(panel()?.querySelector('[name="storefront-title"]')).toHaveValue(fields.title);
    expect(reads()).toEqual(["GET", "PUT", "GET"]);
  });
  it("requires the same session for recovery and never relaunches the PUT", async () => {
    let wrote = false;
    let actual = viewer;
    const reads = await mount(req => {
      if (req.method === "GET") return Response.json(envelope(wrote ? saved : start));
      wrote = true;
      return failed(409, "Session modifiée");
    }, { user: () => actual });
    await prepare();
    await click("Confirmer l’enregistrement");
    expect(panel()).not.toHaveTextContent(start.title);
    actual = other;
    await click("Vérifier ma connexion");
    expect(reads()).toEqual(["GET", "PUT"]);
    expect(panel()).not.toHaveTextContent(fields.title);
    actual = viewer;
    await click("Vérifier ma connexion");
    expect(panel()).toHaveTextContent("Le bouton actuel correspond à votre choix.");
    expect(reads()).toEqual(["GET", "PUT", "GET"]);
  });
});

describe("gestion après changement de titulaire", () => {
  it.each(["lecture", "envoi", "relecture"])("vérifie la gestion une seule fois après un 404 en %s", async step => {
    let checks = 0;
    let missing = false;
    let sent = false;
    const requests = await mount(req => {
      if (req.method === "PUT") {
        sent = true;
        if (step === "relecture") return failed(503, "Indisponible");
      }
      missing = sent || step === "lecture";
      return missing ? failed(404, "Introuvable") : Response.json(envelope());
    }, { catalogue: () => {
      if (missing) checks++;
      return Response.json(missing ? [] : [{ ...shop, owner_storefront_action_available: true }]);
    } });
    if (step !== "lecture") {
      await prepare();
      await click("Confirmer l’enregistrement");
    }
    expect(checks).toBe(1);
    expect(requests()).toEqual(step === "lecture" ? ["GET"] : step === "envoi" ? ["GET", "PUT"] : ["GET", "PUT", "GET"]);
    expect(host).toHaveTextContent("Cette fiche ne fait pas partie des commerces que vous pouvez gérer.");
    expect(host).not.toHaveTextContent("Modifier ma fiche");
    expect(panel()).toBeNull();
  });

  it("permet de revérifier les droits depuis le lien direct si le catalogue tombe en panne après le 404", async () => {
    let sent = false;
    let checks = 0;
    const requests = await mount(req => {
      if (req.method === "GET") return Response.json(envelope());
      sent = true;
      return failed(404, "Introuvable");
    }, { catalogue: () => {
      if (!sent) return Response.json([{ ...shop, owner_storefront_action_available: true }]);
      return ++checks === 1 ? failed(503, "Indisponible") : Response.json([]);
    } });
    await prepare();
    await click("Confirmer l’enregistrement");
    expect(panel()).toBeNull();
    const retry = [...host.querySelectorAll("button")].filter(el => el.textContent === "Revérifier mes droits");
    expect(retry).toHaveLength(1);
    await act(async () => retry[0].click());
    expect(checks).toBe(2);
    expect(host).toHaveTextContent("Cette fiche ne fait pas partie des commerces que vous pouvez gérer.");
    expect(host).not.toHaveTextContent("Modifier ma fiche");
    expect(requests()).toEqual(["GET", "PUT"]);
  });

  it.each(["conservée", "inconnue"])("conserve le profil si la gestion reste %s après un 404", async state => {
    let checks = 0;
    let missing = false;
    const requests = await mount(req => {
      missing = req.method === "PUT";
      return missing ? failed(404, "Introuvable") : Response.json(envelope());
    }, {
      catalogue: () => {
        if (missing) checks++;
        if (missing && state === "inconnue") return failed(503, "Indisponible");
        return Response.json([{ ...shop, owner_storefront_action_available: true }]);
      },
    });
    await prepare();
    await click("Confirmer l’enregistrement");
    expect(checks).toBe(1);
    expect(host).toHaveTextContent("Modifier ma fiche");
    if (state === "inconnue") {
      expect(requests()).toEqual(["GET", "PUT"]);
      return;
    }
    await click("Relire le bouton");
    expect(requests()).toEqual(["GET", "PUT", "GET"]);
    expect(button("Confirmer l’enregistrement")).toBeUndefined();
    expect(checks).toBe(1);
  });
});
