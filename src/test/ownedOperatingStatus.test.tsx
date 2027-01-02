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
const actionRoute = api + `places/${place}/operating-status?account=${viewer.id}`;
const current = { status: "open", isOpen: false };
const next = { status: "temporarily_closed", isOpen: false };
const envelope = (snapshot = current, account = viewer.id, placeId = place) => ({ account, placeId, ...snapshot });
const failed = (status: number, error: string) => Response.json({ error }, { status });
const panel = () => host.querySelector('[aria-label="Statut d’activité"]');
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
      return options?.catalogue?.() ?? Response.json(options?.present === false ? [] : [{ ...shop, owner_operating_status_available: options?.capable !== false }]);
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
async function choose(status: string) {
  await vi.waitFor(() => expect(panel()?.querySelector("select")).toBeEnabled());
  await act(async () => {
    const select = panel()!.querySelector("select")!;
    select.value = status;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await click("Vérifier le statut");
}

describe("operating status in the verified independent merchant workspace", () => {
  it.each(["direct", "lost"])("saves one exact status change after explicit review (%s)", async mode => {
    let wrote = false;
    const reads = await mount(req => {
      if (req.method === "GET") return Response.json(envelope(wrote ? next : current));
      expect(JSON.parse(String(req.body))).toEqual({ expected: current, status: "temporarily_closed", confirmed: true });
      wrote = true;
      return mode === "lost" ? failed(408, "Réponse perdue") : Response.json(envelope(next));
    });
    await choose("temporarily_closed");
    expect(panel()).toHaveTextContent("Temporairement fermé");
    expect(reads()).toEqual(["GET"]);
    await click("Confirmer le statut");
    expect(panel()).toHaveTextContent(mode === "direct" ? "Statut d’activité enregistré." : "Le statut actuel correspond à votre choix.");
    expect(reads()).toEqual(mode === "direct" ? ["GET", "PUT"] : ["GET", "PUT", "GET"]);
  });
  it("allows a new explicit choice after the exact status read remains unchanged", async () => {
    let attempts = 0;
    const reads = await mount(req => {
      if (req.method === "GET") return Response.json(envelope());
      expect(JSON.parse(String(req.body))).toEqual({ expected: current, status: "temporarily_closed", confirmed: true });
      attempts += 1;
      return attempts === 1 ? failed(503, "Service momentanément indisponible") : Response.json(envelope(next));
    });
    await choose("temporarily_closed");
    await click("Confirmer le statut");
    expect(reads()).toEqual(["GET", "PUT", "GET"]);
    expect(panel()).toHaveTextContent("Le statut actuel est inchangé.");
    expect(panel()?.querySelector("select")).toHaveValue("temporarily_closed");
    expect(button("Confirmer le statut")).toBeUndefined();
    await click("Vérifier le statut");
    expect(reads()).toEqual(["GET", "PUT", "GET"]);
    await click("Confirmer le statut");
    expect(panel()).toHaveTextContent("Statut d’activité enregistré.");
    expect(reads()).toEqual(["GET", "PUT", "GET", "PUT"]);
  });
  it("does not load the editor without capability for this exact managed listing", async () => {
    const reads = await mount(() => Response.json(envelope()), { capable: false });
    await vi.waitFor(() => expect(host).toHaveTextContent(shop.name));
    expect(panel()).toBeNull();
    expect(reads()).toEqual([]);
  });
  it("never offers masking, permanent closure, or a mutation when the state did not change", async () => {
    const reads = await mount(() => Response.json(envelope()));
    await vi.waitFor(() => expect(panel()?.querySelector("select")).toBeEnabled());
    expect([...panel()!.querySelectorAll("option")].map(option => option.value)).toEqual(["open", "temporarily_closed", "seasonal"]);
    expect(button("Vérifier le statut")).toBeDisabled();
    expect(reads()).toEqual(["GET"]);
  });
  it("does not use a foreign or inconsistent receipt to confirm the action", async () => {
    let wrote = false;
    let right = false;
    const reads = await mount(req => {
      if (req.method === "GET") return Response.json(envelope(wrote ? (right ? next : { ...next, isOpen: true }) : current));
      wrote = true;
      return Response.json(envelope(next, other.id));
    });
    await choose("temporarily_closed");
    await click("Confirmer le statut");
    expect(panel()).toHaveTextContent("Le statut demandé n’a pas été confirmé.");
    expect(panel()).not.toHaveTextContent("Statut d’activité enregistré.");
    expect(button("Confirmer le statut")).toBeUndefined();
    right = true;
    await click("Relire le statut");
    expect(panel()).toHaveTextContent("Le statut actuel correspond à votre choix.");
    expect(reads()).toEqual(["GET", "PUT", "GET", "GET"]);
  });
  it("holds the previous choice out of the write path when another status was recorded", async () => {
    let conflict = false;
    const reads = await mount(req => {
      if (req.method === "GET") return Response.json(envelope(conflict ? { status: "seasonal", isOpen: false } : current));
      conflict = true;
      return failed(409, "Le statut d’activité a changé depuis sa lecture");
    });
    await choose("temporarily_closed");
    await click("Confirmer le statut");
    expect(panel()).toHaveTextContent("Saisonnier / En pause");
    expect(button("Vérifier le statut")).toBeDisabled();
    await click("Revoir mon choix");
    expect(panel()?.querySelector("select")).toHaveValue("temporarily_closed");
    expect(reads()).toEqual(["GET", "PUT", "GET"]);
  });
  it("requires the same session for recovery and never relaunches the PUT", async () => {
    let wrote = false;
    let actual = viewer;
    const reads = await mount(req => {
      if (req.method === "GET") return Response.json(envelope(wrote ? next : current));
      wrote = true;
      return failed(409, "Session modifiée");
    }, { user: () => actual });
    await choose("temporarily_closed");
    await click("Confirmer le statut");
    expect(panel()?.querySelector("select")).toBeNull();
    actual = other;
    await click("Vérifier ma connexion");
    expect(reads()).toEqual(["GET", "PUT"]);
    actual = viewer;
    await click("Vérifier ma connexion");
    expect(panel()).toHaveTextContent("Le statut actuel correspond à votre choix.");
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
      return Response.json(missing ? [] : [{ ...shop, owner_operating_status_available: true }]);
    } });
    if (step !== "lecture") {
      await choose("temporarily_closed");
      await click("Confirmer le statut");
    }
    expect(checks).toBe(1);
    expect(requests()).toEqual(step === "lecture" ? ["GET"] : step === "envoi" ? ["GET", "PUT"] : ["GET", "PUT", "GET"]);
    expect(host).toHaveTextContent("Cette fiche ne fait pas partie des commerces que vous pouvez gérer.");
    expect(host).not.toHaveTextContent("Modifier ma fiche");
    expect(panel()).toBeNull();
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
        return Response.json([{ ...shop, owner_operating_status_available: true }]);
      },
    });
    await choose("temporarily_closed");
    await click("Confirmer le statut");
    expect(checks).toBe(1);
    expect(host).toHaveTextContent("Modifier ma fiche");
    if (state === "inconnue") {
      expect(requests()).toEqual(["GET", "PUT"]);
      return;
    }
    await click("Relire le statut");
    expect(requests()).toEqual(["GET", "PUT", "GET"]);
    expect(button("Confirmer le statut")).toBeUndefined();
    expect(checks).toBe(1);
  });
});
