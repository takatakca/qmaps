import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { notifyManager, onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWorkspace from "@/pages/OwnedWorkspace";

const api = "/api/v1/browser/";
const client = { id: "1c94d892-3bc2-5237-99a2-71502232c0cc", handle: "qa-client-a", roles: ["user"] };
const observer = { id: "780b1e80-27f4-4922-8629-1ea7dd0324f3", handle: "qa-observer-b", roles: ["user"] };
const place = { id: "1944a6d1-a00d-49b9-84b0-c480074e3f26", name: "Restaurant Pilote", city: "Montréal", claimable: false };
const demo = { ...place, id: "a9bf0001-0000-4000-8000-000000000001", name: "Bistro de nuit" };
const claim = (account: typeof client, listing = place) => `${api}places/${listing.id}/claim?account=${account.id}`;
const destination = `/compte?fiche=${place.id}&mode=revendication`;
const followLink = () => host.querySelector<HTMLAnchorElement>(`a[href="${destination}"]`);
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => act(callback));
});

afterEach(() => {
  act(() => root.unmount());
  cache.clear();
  host.remove();
  notifyManager.setNotifyFunction(callback => callback());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function mount(listing = place, path = `/compte?fiche=${listing.id}`) {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OwnedWorkspace />
    </MemoryRouter>
  </QueryClientProvider>));
}

async function open(listing = place) {
  await mount(listing);
  await vi.waitFor(() => expect(host).toHaveTextContent(listing.name));
}

function commonRead(url: string, listing = place) {
  if (url.split("?")[0] === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
  if (url === api + `places/${listing.id}` || url === api + `places/${listing.id}?account=${client.id}`) return Response.json(listing);
  if (url === api + `places/${listing.id}/guest-settings`) return Response.json({ waitlist: false, reservations: false });
  if ([client, observer].some(account =>
    url === api + `places/${listing.id}/photos?offset=0&account=${account.id}`)) return Response.json({ photos: [], next: null });
  if (url.startsWith(api + "places?") || url === api + `places/${listing.id}/posts` || [client, observer].some(account =>
    url === api + `places/${listing.id}/reviews?account=${account.id}`)) return Response.json([]);
  throw new Error("Unexpected read in claimant follow-up fixture");
}

describe("recovering a private claim link from the exact account listing", () => {
  it.each(["none", "rejected"])("conserve la saisie après disparition de la fiche pendant un envoi (%s)", async status => {
    const detail = api + "places/" + place.id + "?account=" + client.id;
    const missing = () => Response.json({ error: "Fiche ou demande introuvable" }, { status: 404 });
    let state = "open";
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === claim(client) && options.method === "POST") {
        state = "hidden";
        return missing();
      }
      if (options.method !== "GET") throw new Error("Écriture inattendue");
      if (url === api + "me") return Response.json(client);
      if (url === detail) {
        if (state === "hidden" && status === "none") return missing();
        return Response.json({ ...place, name: state === "returned" ? "Café du Canal" : place.name,
          claimable: state !== "hidden", operating_status: state === "hidden" ? null : "open" });
      }
      if (url === claim(client)) return state === "hidden" && status === "none" ? missing() : Response.json({ status });
      throw new Error("Lecture inattendue");
    });
    vi.stubGlobal("fetch", request);
    await mount(place, destination);
    const field = (name: string) => host.querySelector<HTMLInputElement | HTMLTextAreaElement>("#claim-" + name);
    const draft = { "contact-name": "Personne de recette", email: "a@example.invalid", message: "Je gère cette boutique." };
    await vi.waitFor(() => expect(field("contact-name")).toBeEnabled());
    await act(async () => {
      for (const [name, value] of Object.entries(draft)) {
        const el = field(name)!;
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    const refresh = () => [...host.querySelectorAll("button")].find(node => node.textContent === "Actualiser le statut");
    await vi.waitFor(() => expect(refresh()).toBeEnabled());
    expect(host.querySelector("form")).toBeNull();
    expect(host).not.toHaveTextContent(place.name);
    expect(host).not.toHaveTextContent("Retour à la fiche");
    expect(host).toHaveTextContent("Votre saisie est conservée.");
    state = "returned";
    await act(async () => refresh()!.click());
    await vi.waitFor(() => expect(field("contact-name")).toBeEnabled());
    expect(host).toHaveTextContent("Café du Canal");
    for (const [name, value] of Object.entries(draft)) expect(field(name)).toHaveValue(value);
    expect(request.mock.calls.filter(([, options]) => options.method !== "GET").map(([url]) => url)).toEqual([claim(client)]);
  });

  it.each(["withdrawn", "rejected", "approved", "superseded"])(
    "retrouve la fiche republiée depuis un suivi privé déjà terminé (%s)", async decision => {
      const detail = api + "places/" + place.id + "?account=" + client.id;
      let visible = false;
      const request = vi.fn(async (url: string, options: RequestInit) => {
        if (options.method !== "GET") throw new Error("Aucune écriture attendue");
        if (url === api + "me") return Response.json(client);
        if (url === detail) {
          if (!visible && decision === "rejected") return Response.json({ error: "Fiche introuvable" }, { status: 404 });
          return Response.json({ ...place, name: visible ? "Café du Canal" : place.name,
            claimable: visible && ["withdrawn", "rejected"].includes(decision), operating_status: visible ? "open" : null });
        }
        if (url === api + "me/places?account=" + client.id) return Response.json([]);
        if (url === claim(client)) return Response.json(decision === "approved"
          ? { status: "approved", managementAvailable: visible }
          : { status: "rejected", reason: decision });
        throw new Error("Requête imprévue pendant le suivi privé");
      });
      vi.stubGlobal("fetch", request);
      const button = (label: string) => [...host.querySelectorAll("button")].find(node => node.textContent === label);
      const management = () => host.querySelector('a[href*="mode=gestion"]');
      await mount(place, destination);
      await vi.waitFor(() => expect(host).toHaveTextContent("Historique de votre demande de gestion"));
      expect(host).not.toHaveTextContent(place.name);
      expect(management()).toBeNull();
      expect(button("Retirer ma demande")).toBeUndefined();
      expect(button("Actualiser le statut")).toBeEnabled();
      visible = true;
      await act(async () => button("Actualiser le statut")!.click());
      await vi.waitFor(() => expect(host).toHaveTextContent("Café du Canal"));
      await vi.waitFor(() => expect(host).toHaveTextContent({
        withdrawn: "Votre demande de gestion a été retirée.",
        rejected: "Votre demande n’a pas été approuvée.",
        approved: "Votre demande a été approuvée.",
        superseded: "La fiche a été attribuée à une autre personne.",
      }[decision]));
      expect(host).toHaveTextContent("Retour à la fiche");
      if (decision === "approved") expect(management()).toHaveTextContent("Gérer cette fiche");
      else expect(management()).toBeNull();
      expect(!!button("Soumettre une nouvelle demande")).toBe(["withdrawn", "rejected"].includes(decision));
      expect(request.mock.calls.filter(([url]) => url === claim(client))).toHaveLength(2);
      expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
    });

  it.each(["masquée", "introuvable", "ancienne API"])(
    "actualise une demande encore en attente lors du retrait et du retour de la fiche (%s)", async variant => {
      const detail = api + "places/" + place.id + "?account=" + client.id;
      const claimId = "7990a930-3912-4714-82ab-b5fb460d65f5";
      const legacy = variant === "ancienne API";
      let state = "open";
      const request = vi.fn(async (url: string, options: RequestInit) => {
        expect(options.method).toBe("GET");
        if (url === api + "me") return Response.json(client);
        if (url === detail) {
          if (state === "removed" && variant === "introuvable") return Response.json({ error: "Fiche introuvable" }, { status: 404 });
          return Response.json({ ...place, name: state === "returned" ? "Maison du Canal" : place.name,
            claimable: state !== "removed", operating_status: state === "removed" ? null : "open" });
        }
        if (url === claim(client)) return Response.json(legacy ? { status: "pending" } : { status: "pending", claimId });
        if (url === api + "me/places?account=" + client.id) return Response.json([]);
        throw new Error("Lecture inattendue");
      });
      vi.stubGlobal("fetch", request);
      const button = (label: string) => [...host.querySelectorAll("button")].find(node => node.textContent === label);
      const refresh = () => button("Actualiser le statut");
      const withdrawal = () => button("Retirer ma demande");
      await mount(place, destination);
      await vi.waitFor(() => expect(refresh()).toBeEnabled());
      state = "removed";
      await act(async () => refresh()!.click());
      await vi.waitFor(() => expect(host).toHaveTextContent("Cette fiche n’est pas accessible dans l’annuaire."));
      expect(host).not.toHaveTextContent(place.name);
      expect(host).not.toHaveTextContent("Retour à la fiche");
      expect(host).toHaveTextContent("Votre demande est en cours de vérification.");
      expect(host.querySelector('a[href*="mode=gestion"]')).toBeNull();
      if (legacy) expect(withdrawal()).toBeUndefined();
      else expect(withdrawal()).toBeEnabled();
      expect(refresh()).toBeEnabled();
      state = "returned";
      await act(async () => refresh()!.click());
      await vi.waitFor(() => expect(host).toHaveTextContent("Maison du Canal"));
      await vi.waitFor(() => expect(refresh()).toBeEnabled());
      expect(host).toHaveTextContent("Retour à la fiche");
      expect(host).not.toHaveTextContent(place.name);
      expect(host.querySelector("form")).toBeNull();
      expect(request.mock.calls.filter(([url]) => url === detail)).toHaveLength(3);
      expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
    });

  it.each([401, 409])("suspend le suivi en attente si la session de la fiche change (%s)", async status => {
    const detail = api + "places/" + place.id + "?account=" + client.id;
    let changed = false;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(options.method).toBe("GET");
      if (url === api + "me") return Response.json(client);
      if (url === detail) return changed ? Response.json({ error: "Session modifiée" }, { status })
        : Response.json({ ...place, claimable: true, operating_status: "open" });
      if (url === claim(client)) return Response.json({ status: "pending", claimId: "7990a930-3912-4714-82ab-b5fb460d65f5" });
      throw new Error("Lecture inattendue");
    });
    vi.stubGlobal("fetch", request);
    await mount(place, destination);
    const button = (label: string) => [...host.querySelectorAll("button")].find(node => node.textContent === label);
    await vi.waitFor(() => expect(button("Retirer ma demande")).toBeEnabled());
    changed = true;
    await act(async () => button("Actualiser le statut")!.click());
    await vi.waitFor(() => expect(button("Vérifier ma connexion")).toBeEnabled());
    expect(host).not.toHaveTextContent(place.name);
    expect(button("Retirer ma demande")).toBeUndefined();
    expect(request.mock.calls.at(-1)?.[0]).toBe(detail);
  });


  it.each([
    ["approved", "masquée"], ["approved", "introuvable"], ["approved", "renommée"], ["approved", "ancienne API"],
    ["superseded", "masquée"], ["superseded", "renommée"], ["rejected", "introuvable"], ["rejected", "renommée"],
  ] as const)(
    "relit la fiche après une décision en cours de suivi (%s, %s)", async (decision, change) => {
      const detail = api + "places/" + place.id + "?account=" + client.id;
      const catalogue = api + "me/places?account=" + client.id;
      const renamed = { ...place, name: "Atelier du Canal" };
      const visible = change === "renommée" || change === "ancienne API";
      let decided = false;
      const request = vi.fn(async (url: string, _options: RequestInit) => {
        if (url === api + "me") return Response.json(client);
        if (url === detail) {
          if (!decided) return Response.json({ ...place, operating_status: "open" });
          if (change === "introuvable") return Response.json({ error: "Fiche introuvable" }, { status: 404 });
          if (change === "ancienne API") return Response.json(renamed);
          return Response.json({ ...renamed, claimable: decision === "rejected", operating_status: visible ? "seasonal" : null });
        }
        if (url === claim(client)) {
          if (!decided) return Response.json({ status: "pending" });
          if (decision === "superseded") return Response.json({ status: "rejected", reason: "superseded" });
          if (decision === "rejected") return Response.json({ status: "rejected" });
          return Response.json(change === "ancienne API" ? { status: "approved" }
            : { status: "approved", managementAvailable: visible });
        }
        if (url === catalogue) return Response.json(change === "ancienne API" ? [renamed] : []);
        throw new Error("Requête imprévue pendant le suivi");
      });
      vi.stubGlobal("fetch", request);
      await mount(place, destination);
      const refresh = () => [...host.querySelectorAll("button")].find(node => node.textContent === "Actualiser le statut");
      await vi.waitFor(() => expect(refresh()).toBeEnabled());
      expect(host).toHaveTextContent(place.name);
      decided = true;
      await act(async () => refresh()!.click());
      const message = {
        approved: "Votre demande a été approuvée.",
        superseded: "La fiche a été attribuée à une autre personne.",
        rejected: "Votre demande n’a pas été approuvée.",
      };
      await vi.waitFor(() => expect(host).toHaveTextContent(message[decision]));
      expect(host).not.toHaveTextContent(place.name);
      expect(host).not.toHaveTextContent("Ce compte ne gère plus cette fiche.");
      const management = host.querySelector('a[href*="mode=gestion"]');
      if (visible && decision === "approved") expect(management).toHaveTextContent("Gérer cette fiche");
      else expect(management).toBeNull();
      if (visible) expect(host).toHaveTextContent(renamed.name);
      else {
        expect(host).toHaveTextContent("Cette fiche n’est pas accessible dans l’annuaire.");
        expect(host).not.toHaveTextContent(renamed.name);
      }
      if (visible && decision === "rejected") expect(host).toHaveTextContent("Soumettre une nouvelle demande");
      else expect(host.querySelector("#claim-contact-name")).toBeNull();
      expect(request.mock.calls.filter(([url]) => url === detail)).toHaveLength(2);
      expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
    });

  it.each([409, 503])("attend une fiche vérifiée avant d’ouvrir la gestion après une approbation (%s)", async status => {
    let finish!: (response: Response) => void;
    let approved = false;
    const detail = api + "places/" + place.id + "?account=" + client.id;
    const listing = vi.fn(() => Promise.resolve(Response.json({ ...place, name: "Atelier du Canal" })))
      .mockResolvedValueOnce(Response.json(place))
      .mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === api + "me") return Response.json(client);
      if (url === detail) return listing();
      if (url === claim(client)) return Response.json(!approved
        ? { status: "pending" } : { status: "approved", managementAvailable: true });
      throw new Error("Requête imprévue pendant le suivi");
    });
    vi.stubGlobal("fetch", request);
    const button = (label: string) => [...host.querySelectorAll("button")].find(node => node.textContent === label);
    const management = () => host.querySelector('a[href*="mode=gestion"]');
    await mount(place, destination);
    await vi.waitFor(() => expect(button("Actualiser le statut")).toBeEnabled());
    approved = true;
    await act(async () => button("Actualiser le statut")!.click());
    await vi.waitFor(() => expect(listing).toHaveBeenCalledTimes(2));
    expect(management()).toBeNull();
    expect(request.mock.calls.at(-1)?.[0]).toBe(detail);
    const error = status === 409 ? "Session modifiée" : "Fiche indisponible";
    await act(async () => finish(Response.json({ error }, { status })));
    if (status === 409) {
      await vi.waitFor(() => expect(button("Vérifier ma connexion")).toBeEnabled());
      expect(button("Réessayer")).toBeUndefined();
      expect(management()).toBeNull();
      expect(host).not.toHaveTextContent(place.name);
      return;
    }
    await vi.waitFor(() => expect(button("Réessayer")).toBeEnabled());
    expect(management()).toBeNull();
    expect(host).not.toHaveTextContent(place.name);
    await act(async () => button("Réessayer")!.click());
    await vi.waitFor(() => expect(management()).toHaveTextContent("Gérer cette fiche"));
    expect(host).toHaveTextContent("Atelier du Canal");
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it("revérifie la fiche au passage du catalogue au suivi après son retrait", async () => {
    const detail = api + "places/" + place.id + "?account=" + client.id;
    let listed = true;
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === api + "me") return Response.json(client);
      if (url === api + "places/" + place.id || url === detail) return Response.json({ ...place, operating_status: listed ? "open" : null });
      if (url === claim(client)) return Response.json({ status: "approved", managementAvailable: listed });
      return commonRead(url);
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(followLink()).toBeInTheDocument());
    listed = false;
    await act(async () => followLink()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Votre demande a été approuvée."));
    expect(host).toHaveTextContent("Cette fiche n’est pas accessible dans l’annuaire.");
    expect(host).not.toHaveTextContent(place.name);
    expect(host).not.toHaveTextContent("Ce compte ne gère plus cette fiche.");
    expect(host.querySelector('a[href*="mode=gestion"]')).toBeNull();
    expect(request.mock.calls.map(([url]) => url).filter(url => url === api + "places/" + place.id || url === detail || url === claim(client)))
      .toEqual([api + "places/" + place.id, claim(client), detail, claim(client)]);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it("attend la relecture de la fiche en cache avant de consulter la demande sur une ancienne API", async () => {
    const detail = api + "places/" + place.id + "?account=" + client.id;
    const catalogue = api + "me/places?account=" + client.id;
    const renamed = { ...place, name: "Atelier du Canal" };
    cache.setQueryData(["qmaps-linked-place", client.id, place.id], { ...place, operating_status: "open" });
    let finish!: (response: Response) => void;
    const held = new Promise<Response>(resolve => { finish = resolve; });
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === api + "me") return Response.json(client);
      if (url === detail) return held;
      if (url === claim(client)) return Response.json({ status: "approved" });
      if (url === catalogue) return Response.json([renamed]);
      throw new Error("Lecture de suivi inattendue");
    });
    vi.stubGlobal("fetch", request);
    await mount(place, destination);
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith(detail, expect.anything()));
    expect(host).not.toHaveTextContent(place.name);
    expect(host.querySelector('a[href*="mode=gestion"]')).toBeNull();
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", detail]);
    await act(async () => finish(Response.json(renamed)));
    await vi.waitFor(() => expect(host.querySelector('a[href*="mode=gestion"]')).toHaveTextContent("Gérer cette fiche"));
    expect(host).toHaveTextContent(renamed.name);
    expect(host).not.toHaveTextContent(place.name);
    expect(request.mock.calls.map(([url]) => url)).toEqual([api + "me", detail, claim(client), catalogue]);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it("garde la saisie en cours lors d’une actualisation de la fiche déjà vérifiée", async () => {
    const detail = api + "places/" + place.id + "?account=" + client.id;
    let finish!: (value: Response) => void;
    let refresh = false;
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === api + "me") return Response.json(client);
      if (url === claim(client)) return Response.json({ status: "none" });
      if (url === detail && refresh) return new Promise<Response>(resolve => { finish = resolve; });
      if (url === detail) return Response.json({ ...place, claimable: true });
      throw new Error("Lecture de suivi inattendue");
    });
    vi.stubGlobal("fetch", request);
    await mount(place, destination);
    const field = () => host.querySelector<HTMLInputElement>("#claim-contact-name");
    await vi.waitFor(() => expect(field()).toBeEnabled());
    const input = field()!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Responsable de recette");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    refresh = true;
    await act(async () => { void cache.refetchQueries({ queryKey: ["qmaps-linked-place", client.id, place.id] }); });
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    expect(field()).toBe(input);
    await act(async () => finish(Response.json({ ...place, name: "Nouvelle enseigne", claimable: true })));
    await vi.waitFor(() => expect(host).toHaveTextContent("Nouvelle enseigne"));
    expect(field()).toBe(input);
    expect(input).toHaveValue("Responsable de recette");
    expect(request.mock.calls.filter(([url]) => url === claim(client))).toHaveLength(1);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it("lets a displaced applicant reach the private result after the public claim link goes away", async () => {
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === api + "me") return Response.json(client);
      if (url === claim(client)) return Response.json({ status: "rejected", reason: "superseded" });
      return commonRead(url);
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(followLink()).toHaveTextContent("Suivre ma demande de gestion"));
    await act(async () => followLink()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("La fiche a été attribuée à une autre personne."));
    expect(host).not.toHaveTextContent("Envoyer la demande");
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
    expect(request.mock.calls.filter(([url]) => url.endsWith("/claim?account=" + client.id))).toHaveLength(2);
  });

  it.each([
    { response: { status: "none" }, http: 200 },
    { response: { error: "Connexion requise" }, http: 401 },
    { response: { error: "Accès refusé" }, http: 403 },
    { response: { error: "Introuvable" }, http: 404 },
    { response: { error: "Session modifiée", status: "approved" }, http: 409 },
  ])("keeps the generic listing usable without an existing claim ($http)", async ({ response, http }) => {
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === api + "me") return Response.json(client);
      if (url === claim(client)) return Response.json(response, { status: http });
      return commonRead(url);
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith(claim(client), expect.objectContaining({ method: "GET" })));
    expect(followLink()).toBeNull();
    expect(host).not.toHaveTextContent("Réessayer le suivi de ma demande");
    if ([200, 403, 404].includes(http)) expect(host).not.toHaveTextContent("Vérifier ma connexion");
    expect(host).toHaveTextContent("Retour aux fiches");
  });

  it.each([
    { http: 401, error: "Session expirée", next: client, status: "pending" },
    { http: 409, error: "Session modifiée", next: observer, status: "none" },
    { http: 409, error: "Session modifiée", next: observer, status: "approved" },
  ])("revérifie le compte avant de reprendre le suivi depuis la fiche ($http, $status)", async ({ http, error, next, status }) => {
    let changed = false;
    let verified = false;
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === api + "me") {
        verified = changed;
        return Response.json(changed ? next : client);
      }
      if (url === claim(client) && !changed) return Response.json({ status: "pending" });
      if (url === claim(client) && !verified) return Response.json({ error }, { status: http });
      if (url === claim(next) && verified) return Response.json({ status });
      return commonRead(url);
    });
    vi.stubGlobal("fetch", request);
    const reads = () => request.mock.calls.map(([url]) => url).filter(url => url === api + "me" || url.includes("/claim?"));
    const verify = () => [...host.querySelectorAll("button")].find(node => node.textContent === "Vérifier ma connexion");
    await open();
    await vi.waitFor(() => expect(followLink()).toHaveTextContent("Suivre ma demande de gestion"));
    changed = true;
    await act(async () => cache.getQueryCache().onFocus());
    await vi.waitFor(() => expect(verify()).toBeEnabled());
    expect(followLink()).toBeNull();
    expect(host).toHaveTextContent(place.name);
    expect(host).toHaveTextContent("Retour aux fiches");
    expect(host).not.toHaveTextContent("Réessayer le suivi de ma demande");
    await act(async () => cache.getQueryCache().onOnline());
    await act(async () => cache.getQueryCache().onFocus());
    expect(reads()).toEqual([api + "me", claim(client), claim(client)]);
    await act(async () => verify()!.click());
    await vi.waitFor(() => expect(cache.getQueryData(["qmaps-own-claim-entry", next.id, place.id])).toBe(status !== "none"));
    await vi.waitFor(() => expect(verify()).toBeUndefined());
    expect(host).toHaveTextContent(place.name);
    if (status === "none") expect(followLink()).toBeNull();
    else await vi.waitFor(() => expect(followLink()).toHaveTextContent("Suivre ma demande de gestion"));
    expect(reads()).toEqual([api + "me", claim(client), claim(client), api + "me", claim(next)]);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it("retries the suspended private follow-up read for the same account and listing", async () => {
    const signals: AbortSignal[] = [];
    let finishFirst!: (response: Response) => void;
    const held = new Promise<Response>(resolve => { finishFirst = resolve; });
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(client);
      if (url === claim(client)) {
        signals.push(options.signal!);
        return signals.length === 1 ? held : Response.json({ status: "pending" });
      }
      return commonRead(url);
    });
    vi.useFakeTimers();
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    expect(followLink()).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(8_100));
    expect(signals[0].aborted).toBe(true);
    const retry = [...host.querySelectorAll("button")].find(button =>
      button.textContent === "Réessayer le suivi de ma demande");
    expect(retry).toBeEnabled();
    expect(host).toHaveTextContent("Retour aux fiches");
    await act(async () => retry!.click());
    await vi.waitFor(() => expect(followLink()).toHaveTextContent("Suivre ma demande de gestion"));
    await act(async () => finishFirst(Response.json({ status: "none" })));
    expect(followLink()).toHaveTextContent("Suivre ma demande de gestion");
    expect(request.mock.calls.filter(([url]) => url.includes("/claim?")).map(([url, options]) =>
      [url, options.method])).toEqual([[claim(client), "GET"], [claim(client), "GET"]]);
  });

  it("propose de relire le suivi quand la connexion tombe avant son montage", async () => {
    const previousOnlineState = onlineManager.isOnline();
    const listingPath = api + "places/" + place.id;
    let releaseListing!: (result: Response) => void;
    const listingRead = new Promise<Response>(resolve => { releaseListing = resolve; });
    const statusRead = vi.fn(() => Response.json({ status: "pending" })).mockImplementationOnce(() => {
      throw new TypeError("Échec réseau simulé");
    });
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === api + "me") return Response.json(client);
      if (url === listingPath) return listingRead;
      if (url === claim(client)) return statusRead();
      return commonRead(url);
    });
    vi.stubGlobal("fetch", request);
    const get = expect.objectContaining({ method: "GET", credentials: "same-origin", cache: "no-store" });
    const button = (label: string) => [...host.querySelectorAll("button")]
      .find(element => element.textContent?.trim() === label);
    const reads = () => request.mock.calls.filter(([url]) => url.includes("/claim?"));
    try {
      await mount();
      await vi.waitFor(() => expect(request).toHaveBeenCalledWith(listingPath, get));
      expect(reads()).toEqual([]);
      await act(async () => {
        onlineManager.setOnline(false);
        releaseListing(Response.json(place));
      });

      await vi.waitFor(() => expect(host).toHaveTextContent(place.name));
      expect(button("Retour aux fiches")).toBeEnabled();
      await vi.waitFor(() => expect(button("Réessayer le suivi de ma demande")).toBeEnabled());
      expect(onlineManager.isOnline()).toBe(false);
      expect(followLink()).toBeNull();
      expect(reads()).toEqual([[claim(client), get]]);

      await act(async () => button("Réessayer le suivi de ma demande")!.click());
      await vi.waitFor(() => expect(followLink()).toHaveTextContent("Suivre ma demande de gestion"));
      expect(reads()).toEqual([[claim(client), get], [claim(client), get]]);
      expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
    } finally {
      await act(async () => onlineManager.setOnline(previousOnlineState));
    }
  });

  it("reprend la lecture de la fiche à revendiquer quand le navigateur se dit hors ligne", async () => {
    const wasOnline = onlineManager.isOnline();
    const listingPath = api + "places/" + place.id + "?account=" + client.id;
    let placeReads = 0;
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === api + "me") return Response.json(client);
      if (url === listingPath && ++placeReads === 1) throw new TypeError("Lecture interrompue");
      if (url === claim(client)) return Response.json({ status: "pending" });
      return commonRead(url);
    });
    vi.stubGlobal("fetch", request);
    try {
      await act(async () => onlineManager.setOnline(false));
      await mount(place, destination);
      const retry = () => [...host.querySelectorAll("button")].find(button => button.textContent === "Réessayer");
      await vi.waitFor(() => expect(retry()).toBeEnabled());
      expect(placeReads).toBe(1);
      expect(request.mock.calls.some(([url]) => url === claim(client))).toBe(false);
      await act(async () => retry()!.click());
      await vi.waitFor(() => expect(request).toHaveBeenCalledWith(claim(client), expect.objectContaining({ method: "GET" })));
      expect(placeReads).toBe(2);
      expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
    } finally {
      await act(async () => onlineManager.setOnline(wasOnline));
    }
  });

  it.each([
    [503, { error: "Service indisponible" }],
    [429, { error: "Trop de demandes" }],
    [200, { status: "inconnu" }],
    [200, {}],
    [202, { status: "approved" }],
    [204, null],
  ] as const)("reprend le suivi depuis la fiche après une lecture non confirmée (%i, %j)", async (http, body) => {
    let checks = 0;
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === api + "me") return Response.json(client);
      if (url === claim(client)) return ++checks === 1
        ? (body ? Response.json(body, { status: http }) : new Response(null, { status: http }))
        : Response.json({ status: http === 503 ? "none" : "pending" });
      return commonRead(url);
    });
    vi.stubGlobal("fetch", request);
    await open();
    const retry = () => [...host.querySelectorAll("button")].find(button =>
      button.textContent === "Réessayer le suivi de ma demande");
    await vi.waitFor(() => expect(retry()).toBeEnabled());
    expect(checks).toBe(1);
    expect(followLink()).toBeNull();
    await act(async () => retry()!.click());
    await vi.waitFor(() => expect(retry()).toBeUndefined());
    if (http === 503) expect(followLink()).toBeNull();
    else expect(followLink()).toHaveTextContent("Suivre ma demande de gestion");
    expect(request.mock.calls.filter(([url]) => url.includes("/claim?")).map(([url, options]) =>
      [url, options.method])).toEqual([[claim(client), "GET"], [claim(client), "GET"]]);
  });

  it("does not look up a claim for a known example", async () => {
    const request = vi.fn(async (url: string) => url === api + "me" ? Response.json(client) : commonRead(url, demo));
    vi.stubGlobal("fetch", request);
    await open(demo);
    expect(host).toHaveTextContent("Fiche d’exemple");
    expect(host).not.toHaveTextContent("Suivre ma demande de gestion");
    expect(request.mock.calls.some(([url]) => url.includes("/claim"))).toBe(false);
  });

  it("ignores a delayed old-account response after another viewer signs in", async () => {
    let current = client;
    let finishOldRead!: (response: Response) => void;
    const stale = new Promise<Response>(resolve => { finishOldRead = resolve; });
    let oldSignal: AbortSignal | undefined;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === api + "me") return Response.json(current);
      if (url === api + "accounts/logout") return new Response(null, { status: 204 });
      if (url === api + "accounts/login") { current = observer; return Response.json({}); }
      if (url === claim(client)) { oldSignal = options.signal ?? undefined; return stale; }
      if (url === claim(observer)) return Response.json({ status: "none" });
      return commonRead(url);
    });
    vi.stubGlobal("fetch", request);
    await open();
    await vi.waitFor(() => expect(oldSignal).toBeDefined());
    await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Se déconnecter")!.click());
    await vi.waitFor(() => expect(oldSignal?.aborted).toBe(true));
    const credentials = host.querySelector<HTMLInputElement>("#q-handle")!;
    await act(async () => credentials.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith(claim(observer), expect.objectContaining({ method: "GET" })));
    await act(async () => finishOldRead(Response.json({ status: "pending" })));
    expect(host).toHaveTextContent("Se déconnecter");
    expect(host).toHaveTextContent(place.name);
    expect(followLink()).toBeNull();
  });
});
