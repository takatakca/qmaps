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
const viewer = { id: "e962bb74-d5d0-4d10-bfe3-cc48d86c7782", handle: "gestion-recette", roles: ["owner"] };
const other = { ...viewer, id: "d962bb74-d5d0-4d10-bfe3-cc48d86c7782" };
const shop = { id: place, name: "Commerce de recette", city: "Montréal" };
const itemId = "0c8b1665-bed9-4c2b-8095-d12c563d0503";
const secondId = "2c8b1665-bed9-4c2b-8095-d12c563d0503";
const rev = "2026-12-10T14:01:29.123456Z";
const newer = "2026-12-10T14:01:29.123457Z";
const item = { itemId, name: "Soupe maison", description: "Bol du jour", category: "Entrées",
  priceCents: 0, currency: "CAD", isAvailable: true, revision: rev };
const another = { ...item, itemId: secondId, name: "Tarte de recette", isAvailable: false };
const list = (items = [item, another], nextCursor: string | null = null, account = viewer.id) =>
  ({ account, placeId: place, items, nextCursor });
const base = api + `places/${place}/owner-menu`;
const context = "?account=" + viewer.id;
const firstPage = base + context, editItem = base + "/" + secondId + "/draft-content" + context;
const cursor = "WzAsIjBjOGIxNjY1LWJlZDktNGMyYi04MDk1LWQxMmM1NjNkMDUwMyJd";
const failed = (status: number, error: string) => Response.json({ error }, { status });
const editor = () => host.querySelector('[aria-label="Corrections du brouillon"]');
const button = (label: string) => [...host.querySelectorAll("button")].find(x => x.textContent === label);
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

async function mount(handler: (req: RequestInit, url: string) => Response | Promise<Response>, options?: {
  capable?: boolean; user?: () => typeof viewer; present?: boolean; path?: string;
}) {
  const fetcher = vi.fn(async (url: string, req: RequestInit) => {
    if (url === api + "me") return Response.json(options?.user?.() ?? viewer);
    if (url === api + "me/places?account=" + viewer.id)
      return Response.json(options?.present === false ? [] : [{ ...shop, owner_menu_availability_available: true, owner_menu_draft_edit_available: options?.capable !== false }]);
    if (url.startsWith(base)) return handler(req, url);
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
  return () => fetcher.mock.calls.filter(([url]) => url.startsWith(base)).map(([url, req]) => [req.method, url]);
}
async function click(label: string) {
  await vi.waitFor(() => expect(button(label)).toBeEnabled());
  await act(async () => button(label)!.click());
}
const old = { account: viewer.id, placeId: place, ...another };
const updated = { ...old, name: "Tarte du marché", priceCents: null, revision: newer };

async function openEdit() {
  await click("Gérer la disponibilité du menu");
  await click("Corriger le brouillon");
}
async function editInput(name: string, value: string) {
  const field = [...editor()!.querySelectorAll("input,textarea")].find(x => (x as HTMLInputElement).name === name)!;
  expect(field).toBeInTheDocument();
  const setter = Object.getOwnPropertyDescriptor(name === "description" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function reviewEdit() {
  await editInput("name", updated.name);
  await editInput("price", "");
  await click("Vérifier les corrections");
}
const payload = {
  expectedRevision: rev,
  fields: { name: updated.name, description: old.description, category: old.category, priceCents: null, currency: "CAD" },
  confirmed: true,
};

describe("correcting an existing menu draft", () => {
  it.each([false, true])("resolves the exact receipt with one write (lost: %s)", async lost => {
    let sent = false;
    const reads = await mount((req, url) => {
      if (url === firstPage) return Response.json(list());
      expect(url).toBe(editItem);
      if (req.method === "GET") return Response.json(sent ? updated : old);
      expect(JSON.parse(String(req.body))).toEqual(payload);
      sent = true;
      return lost ? failed(408, "Réponse perdue") : Response.json(updated);
    });
    await openEdit();
    expect(editor()).toHaveTextContent("Les corrections ne publieront pas cet article.");
    await reviewEdit();
    expect(editor()).toHaveTextContent("Tarte du marché");
    expect(editor()).toHaveTextContent("Non renseigné");
    expect(reads()).toEqual([["GET", firstPage], ["GET", editItem]]);
    await click("Enregistrer les corrections");
    expect(editor()).toHaveTextContent(lost ? "Le contenu actuel correspond à vos corrections." : "Corrections enregistrées.");
    expect(reads()).toEqual([["GET", firstPage], ["GET", editItem], ["PUT", editItem], ...(lost ? [["GET", editItem]] : [])]);
  });
  const notAttempted = { error: "Correction indisponible", code: "menu_draft_content_not_attempted" };
  it.each(["direct", "lecture interrompue", "connexion modifiée"])("restores the entry after a correction explicitly not attempted (%s)", async mode => {
    let writes = 0;
    let current = viewer;
    let interrupted = false;
    const reads = await mount((req, url) => {
      if (url === firstPage) return Response.json(list());
      if (req.method === "PUT") {
        return ++writes === 1 ? Response.json(notAttempted, { status: 503 }) : Response.json(updated);
      }
      if (writes && !interrupted) {
        interrupted = true;
        if (mode === "lecture interrompue") return failed(503, "Lecture indisponible");
        if (mode === "connexion modifiée") return failed(409, "Session modifiée");
      }
      return Response.json(old);
    }, { user: () => current });
    await openEdit();
    await editInput("name", " Tarte du marché ");
    await editInput("description", "Bol du jour ");
    await editInput("category", " Entrées");
    await editInput("price", "");
    await click("Vérifier les corrections");
    await click("Enregistrer les corrections");
    expect(reads()).toEqual([["GET", firstPage], ["GET", editItem], ["PUT", editItem], ["GET", editItem]]);
    if (mode !== "direct") {
      expect(editor()?.querySelector("input,textarea")).toBeNull();
      expect(editor()).not.toHaveTextContent(updated.name);
      if (mode === "connexion modifiée") {
        current = other;
        await click("Vérifier ma connexion");
        expect(reads()).toHaveLength(4);
        expect(editor()?.querySelector("input,textarea")).toBeNull();
        current = viewer;
        await click("Vérifier ma connexion");
      } else await click("Relire les corrections");
      expect(reads().slice(4)).toEqual([["GET", editItem]]);
    }
    expect(editor()).toHaveTextContent("Votre saisie est conservée.");
    expect([...editor()!.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea")].map(el => el.value))
      .toEqual([" Tarte du marché ", "Bol du jour ", " Entrées", ""]);
    expect(button("Enregistrer les corrections")).toBeUndefined();
    await click("Vérifier les corrections");
    expect(writes).toBe(1);
    await click("Enregistrer les corrections");
    expect(editor()).toHaveTextContent("Corrections enregistrées.");
    expect(writes).toBe(2);
  });

  it.each([
    [503, { ...notAttempted, extra: true }], [500, notAttempted], [422, notAttempted],
    [503, { ...notAttempted, code: "menu_draft_not_attempted" }], [503, { error: "Indisponible" }],
  ] as const)("keeps ambiguous PUT %i %j pending even if a GET reports non-attempt or the original revision", async (status, detail) => {
    let written = false;
    let interrupted = false;
    const reads = await mount((req, url) => {
      if (url === firstPage) return Response.json(list());
      if (req.method === "PUT") {
        written = true;
        return Response.json(detail, { status });
      }
      if (written && !interrupted) {
        interrupted = true;
        return Response.json(notAttempted, { status: 503 });
      }
      return Response.json(old);
    });
    await openEdit();
    await reviewEdit();
    await click("Enregistrer les corrections");
    expect(button("Relire les corrections")).toBeEnabled();
    await click("Relire les corrections");
    expect(button("Relire les corrections")).toBeEnabled();
    expect(editor()?.querySelector("input,textarea")).toBeNull();
    expect(reads().map(([method]) => method)).toEqual(["GET", "GET", "PUT", "GET", "GET"]);
  });

  it.each([newer, rev])("discards a non-attempted correction if the reread finds another version of the draft (%s)", async revision => {
    let written = false;
    const reads = await mount((req, url) => {
      if (url === firstPage) return Response.json(list());
      if (req.method === "PUT") {
        written = true;
        return Response.json(notAttempted, { status: 503 });
      }
      return Response.json(written ? { ...updated, revision } : old);
    });
    await openEdit();
    await reviewEdit();
    await click("Enregistrer les corrections");
    expect(editor()).toHaveTextContent("Le brouillon a changé.");
    expect(editor()?.querySelector("input,textarea")).toBeNull();
    expect(button("Relire le brouillon")).toBeEnabled();
    expect(reads().map(([method]) => method)).toEqual(["GET", "GET", "PUT", "GET"]);
  });

  it("does not offer the editor if the API capability is absent", async () => {
    const reads = await mount(() => Response.json(list()), { capable: false });
    await click("Gérer la disponibilité du menu");
    expect(button("Corriger le brouillon")).toBeUndefined();
    expect(reads()).toEqual([["GET", firstPage]]);
  });
  it("does not expose correction on available items", async () => {
    const reads = await mount(() => Response.json(list([item])));
    await click("Gérer la disponibilité du menu");
    expect(button("Corriger le brouillon")).toBeUndefined();
    expect(reads()).toEqual([["GET", firstPage]]);
  });
  it("keeps the exact editor closed for a draft already made public", async () => {
    const reads = await mount((_req, url) => url === firstPage ? Response.json(list()) : failed(404, "Introuvable"));
    await openEdit();
    expect(editor()).toHaveTextContent("Ce brouillon n’est pas modifiable.");
    expect(editor()).not.toHaveTextContent(old.name);
    expect(button("Vérifier les corrections")).toBeUndefined();
    expect(reads()).toEqual([["GET", firstPage], ["GET", editItem]]);
  });
  it("reads an unpriced draft but never updates an unchanged zero price", async () => {
    const reads = await mount((_req, url) => url === firstPage
      ? Response.json(list([{ ...another, priceCents: null, currency: null }]))
      : Response.json(old));
    await openEdit();
    expect((editor()!.querySelector('[name="price"]') as HTMLInputElement).value).toBe("0,00");
    await click("Vérifier les corrections");
    expect(editor()).toHaveTextContent("Aucune correction à enregistrer.");
    expect(button("Enregistrer les corrections")).toBeUndefined();
    expect(reads()).toEqual([["GET", firstPage], ["GET", editItem]]);
  });
  it("requires a fresh review after a concurrent edit", async () => {
    let written = false;
    const reads = await mount((req, url) => {
      if (url === firstPage) return Response.json(list());
      if (req.method === "GET") return Response.json(written ? { ...old, name: "Tarte du soir", revision: newer } : old);
      written = true;
      return failed(409, "Le brouillon a changé depuis sa lecture");
    });
    await openEdit();
    await reviewEdit();
    await click("Enregistrer les corrections");
    expect(editor()).toHaveTextContent("Le brouillon a changé. Relisez-le avant de reprendre les corrections.");
    expect(button("Enregistrer les corrections")).toBeUndefined();
    expect(reads()).toEqual([["GET", firstPage], ["GET", editItem], ["PUT", editItem], ["GET", editItem]]);
    await click("Relire le brouillon");
    expect((editor()!.querySelector('[name="name"]') as HTMLInputElement).value).toBe("Tarte du soir");
  });
  it("does not trust mismatched receipt or show a refused scope", async () => {
    let current = viewer;
    let readsOfItem = 0;
    const reads = await mount((req, url) => {
      if (url === firstPage) return Response.json(list());
      if (req.method === "PUT") return Response.json({ ...updated, itemId });
      readsOfItem++;
      if (readsOfItem === 1) return Response.json(old);
      return readsOfItem === 2 ? failed(409, "Session modifiée") : Response.json(updated);
    }, { user: () => current });
    await openEdit();
    await reviewEdit();
    await click("Enregistrer les corrections");
    expect(editor()).not.toHaveTextContent(old.name);
    expect(editor()).not.toHaveTextContent(updated.name);
    current = other;
    await vi.waitFor(() => expect(editor()?.querySelector('button')).toBeEnabled());
    const verify = () => [...editor()!.querySelectorAll("button")].find(x => x.textContent === "Vérifier ma connexion")!;
    await act(async () => verify().click());
    expect(reads()).toHaveLength(4);
    current = viewer;
    await act(async () => verify().click());
    expect(editor()).toHaveTextContent("Le contenu actuel correspond à vos corrections.");
    expect(reads().map(x => x[0])).toEqual(["GET", "GET", "PUT", "GET", "GET"]);
  });
});
