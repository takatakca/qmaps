import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { ownedListingManageUrl, ownedListingReviewManagementUrl, ownedMerchantUrl } from "@/lib/ownedRoutes";
import OwnedWorkspace from "@/pages/OwnedWorkspace";
import OwnedReviews from "@/components/account/OwnedReviews";

const place = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const viewer = "1a70900b-a467-4759-bd71-3bc26ead8b9c";
const another = "eef39a2a-2325-40ed-b939-cc81e00dc8eb";
const scoped = (endpoint: string, extra: Record<string, string> = {}, account = viewer) =>
  `/api/v1/browser/places/${place}/${endpoint}?${new URLSearchParams({ account, ...extra })}`;
const review = (number: number, body: string) => ({
  id: `2155ce85-5e7d-4df4-a0ea-${String(number).padStart(12, "0")}`,
  rating: 5, body, author: "Client de recette", owner_reply: null, mine: false,
});
const latest = Array.from({ length: 100 }, (_, i) => review(i + 1, `Avis récent ${i + 1}`));
const oldest = review(101, "Avis plus ancien de recette");
const cursor = "Y3Vyc29yLXJlY2V0dGU";
const reply = "Merci d’avoir pris le temps de partager votre expérience.";
const page = (items: unknown[], nextAfter: string | null = null) => Response.json({ items, nextAfter });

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
});

async function mount(owner: boolean, ownerPaging: boolean, account = viewer) {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <OwnedReviews place={place} viewer={account} owner={owner} {...{ ownerPaging }} />
  </QueryClientProvider>));
}

const button = (label: string) => [...host.querySelectorAll("button")]
  .find(item => item.textContent?.trim() === label);
const shown = (copy: string) => vi.waitFor(() => expect(host).toHaveTextContent(copy), { timeout: 3000 });

function draftReply() {
  const form = host.querySelector<HTMLFormElement>("form")!;
  const NativeFormData = globalThis.FormData;
  vi.stubGlobal("FormData", class ReviewFormData extends NativeFormData {
    constructor(el?: HTMLFormElement) {
      super(el);
      if (el === form) this.set("reply", reply);
    }
  });
  return () => act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

describe("owner review pages in the native account", () => {
  it("keeps a long reply editable and publishes exactly 2,000 Unicode code points", async () => {
    const full = "🍁".repeat(2000);
    const tooLong = full + "🍁";
    const initial = scoped("owner-reviews");
    const save = scoped(`reviews/${oldest.id}/reply`);
    let stored: string | null = null;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === initial && options.method === "GET") return page([{ ...oldest, owner_reply: stored }]);
      if (url === save && options.method === "PUT") {
        stored = JSON.parse(String(options.body)).body;
        return new Response(null, { status: 204 });
      }
      throw new Error("Unexpected owner-review request: " + url);
    });
    vi.stubGlobal("fetch", request);

    await mount(true, true);
    await shown(oldest.body);
    const form = host.querySelector<HTMLFormElement>("form")!;
    const textarea = form.querySelector("textarea")!;
    const enter = (text: string) => act(async () => {
      textarea.value = text;
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const submit = () => act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await enter(tooLong);
    await submit();
    await shown("La réponse doit contenir de 1 à 2 000 caractères.");
    expect(textarea.value).toBe(tooLong);
    expect(request.mock.calls.map(([, { method }]) => method)).toEqual(["GET"]);

    await enter(full);
    await submit();
    await shown("Réponse publiée");
    expect(textarea).not.toHaveAttribute("maxlength");
    expect(stored).toBe(full);
    expect(request.mock.calls.filter(([, { method }]) => method === "PUT")).toHaveLength(1);
  });

  it.each([
    { owner: true, capability: false, editor: "Publier la réponse" },
    { owner: false, capability: true, editor: "Écrire un avis" },
  ])("keeps the existing read for owner=$owner and capability=$capability", async ({ owner, capability, editor }) => {
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect([url, options.method]).toEqual([scoped("reviews"), "GET"]);
      return Response.json([latest[0]]);
    });
    vi.stubGlobal("fetch", request);

    await mount(owner, capability);
    await shown(editor);
    expect(button("Avis plus anciens")).toBeUndefined();
    expect(button("Avis plus récents")).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("keeps review 101 open while reconciling an uncertain reply to that exact review", async () => {
    const initial = scoped("owner-reviews");
    const olderPage = scoped("owner-reviews", { after: cursor });
    const save = scoped(`reviews/${oldest.id}/reply`);
    const exact = scoped("owner-reviews", { review: oldest.id });
    let reads = 0;
    let completeReceipt!: (response: Response) => void;
    const pendingReceipt = new Promise<Response>(resolve => { completeReceipt = resolve; });
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === initial && options.method === "GET") return page(latest, cursor);
      if (url === olderPage && options.method === "GET") return page([oldest]);
      if (url === save && options.method === "PUT") {
        expect(JSON.parse(String(options.body))).toEqual({ body: reply });
        return Response.json({ error: "Réponse temporairement indisponible" }, { status: 503 });
      }
      if (url === exact && options.method === "GET") {
        return ++reads === 1 ? pendingReceipt : page([{ ...oldest, owner_reply: reply }]);
      }
      throw new Error("Unexpected owner-review request: " + url);
    });
    vi.stubGlobal("fetch", request);

    await mount(true, true);
    await vi.waitFor(() => expect(request).toHaveBeenCalled());
    expect(request.mock.calls[0]?.[0]).toBe(initial);
    await shown("Avis récent 100");
    expect(host.querySelectorAll("article")).toHaveLength(100);
    expect(button("Avis plus anciens")).toBeEnabled();
    await act(async () => button("Avis plus anciens")!.click());
    await shown(oldest.body);
    expect(host).not.toHaveTextContent(latest[0].body);
    expect(button("Avis plus récents")).toBeEnabled();

    await draftReply()();
    await vi.waitFor(() => expect(request.mock.calls.map(([url]) => url)).toEqual([initial, olderPage, save, exact]));
    expect(host).toHaveTextContent(oldest.body);
    expect(button("Avis plus récents")).toBeDisabled();
    expect(button("Publier la réponse")).toBeDisabled();
    await act(async () => button("Avis plus récents")!.click());
    expect(request).toHaveBeenCalledTimes(4);

    await act(async () => completeReceipt(page([{ ...latest[0], owner_reply: reply }])));
    await shown("Impossible de vérifier si votre réponse a été publiée.");
    expect(host).not.toHaveTextContent("Réponse publiée");
    expect(button("Avis plus récents")).toBeDisabled();
    await act(async () => button("Réessayer la lecture des avis")!.click());
    await shown("Réponse publiée");
    expect(host).toHaveTextContent(`Réponse du commerce · ${reply}`);
    expect(host).toHaveTextContent(oldest.body);
    expect(button("Avis plus récents")).toBeEnabled();
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      [initial, "GET"], [olderPage, "GET"], [save, "PUT"], [exact, "GET"], [exact, "GET"],
    ]);

    await act(async () => button("Avis plus récents")!.click());
    await shown("Avis récent 100");
    expect(host).not.toHaveTextContent(oldest.body);
  });

  it.each(["PUT", "GET"] as const)("recovers from a stalled %s response without publishing the merchant reply twice", async stalled => {
    const initial = scoped("owner-reviews");
    const save = scoped(`reviews/${oldest.id}/reply`);
    const exact = scoped("owner-reviews", { review: oldest.id });
    let committed: string | null = null;
    let holdNextRead = stalled === "GET";
    let heldSignal: AbortSignal | null | undefined;
    const hold = (signal: RequestInit["signal"]) => {
      heldSignal = signal;
      return new Promise<Response>(() => {});
    };
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === initial && options.method === "GET") return page([oldest]);
      if (url === save && options.method === "PUT") {
        committed = JSON.parse(String(options.body)).body;
        return stalled === "PUT" ? hold(options.signal) : new Response(null, { status: 503 });
      }
      if (url === exact && options.method === "GET") {
        if (holdNextRead) {
          holdNextRead = false;
          return hold(options.signal);
        }
        return page([{ ...oldest, owner_reply: committed }]);
      }
      throw new Error("Unexpected owner-review request: " + url);
    });
    vi.stubGlobal("fetch", request);

    await mount(true, true);
    await shown(oldest.body);
    vi.useFakeTimers();
    try {
      await draftReply()();
      await act(async () => vi.advanceTimersByTimeAsync(8_050));
      if (stalled === "GET") {
        expect(button("Réessayer la lecture des avis")).toBeEnabled();
        expect(host).not.toHaveTextContent("Réponse publiée");
        await act(async () => button("Réessayer la lecture des avis")!.click());
      }
      expect(host).toHaveTextContent("Réponse publiée");
      expect(host).toHaveTextContent(`Réponse du commerce · ${reply}`);
      expect(heldSignal?.aborted).toBe(true);
      expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
        [initial, "GET"], [save, "PUT"], [exact, "GET"], ...(stalled === "GET" ? [[exact, "GET"]] : []),
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("blocks an older page after a changed-session receipt and scopes a fresh editor to the new viewer", async () => {
    const initial = scoped("owner-reviews");
    const olderPage = scoped("owner-reviews", { after: cursor });
    const save = scoped(`reviews/${oldest.id}/reply`);
    const exact = scoped("owner-reviews", { review: oldest.id });
    const current = scoped("owner-reviews", {}, another);
    const otherReview = review(102, "Avis de la nouvelle session");
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === initial && options.method === "GET") return page([latest[0]], cursor);
      if (url === olderPage && options.method === "GET") return page([oldest]);
      if (url === save && options.method === "PUT") return Response.json({}, { status: 202 });
      if (url === exact && options.method === "GET") return Response.json({ error: "Session modifiée" }, { status: 409 });
      if (url === current && options.method === "GET") return page([otherReview]);
      throw new Error("Unexpected owner-review request: " + url);
    });
    vi.stubGlobal("fetch", request);

    await mount(true, true);
    await shown(latest[0].body);
    await act(async () => button("Avis plus anciens")!.click());
    await shown(oldest.body);
    await draftReply()();
    await shown("Session modifiée");
    expect(button("Avis plus récents")).not.toBeEnabled();
    expect(button("Publier la réponse")).not.toBeEnabled();
    expect(button("Réessayer la lecture des avis")).toBeUndefined();
    expect(request.mock.calls.map(([url]) => url)).toEqual([initial, olderPage, save, exact]);

    await mount(true, true, another);
    await shown(otherReview.body);
    expect(host).not.toHaveTextContent(oldest.body);
    expect(host).not.toHaveTextContent("Session modifiée");
    expect(button("Avis plus récents")).toBeUndefined();
    expect(request.mock.calls.map(([url]) => url)).toEqual([initial, olderPage, save, exact, current]);
  });
});

describe("réponse à la version consultée", () => {
  const list = scoped("owner-reviews");
  const write = scoped(`reviews/${oldest.id}/reply`);
  const exact = scoped("owner-reviews", { review: oldest.id });
  const initial = { ...oldest, reviewVersion: "a".repeat(64) };
  const updated = { ...oldest, rating: 2, body: "Expérience corrigée", reviewVersion: "b".repeat(64) };
  const conflict = "L’avis ou la réponse a changé depuis la lecture";
  const fields = () => host.querySelectorAll<HTMLTextAreaElement>('textarea[name="reply"]');
  const type = (value: string, index = 0) => act(async () => {
    fields()[index].value = value;
    fields()[index].dispatchEvent(new Event("input", { bubbles: true }));
  });
  const submit = () => act(async () => button("Publier la réponse")!.click());

  async function open(answer: (url: string) => Response) {
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === list) return page([initial, { ...latest[0], reviewVersion: "c".repeat(64) }]);
      return answer(url);
    });
    vi.stubGlobal("fetch", request);
    await mount(true, true);
    await shown(initial.body);
    await type("Brouillon voisin", 1);
    await type(reply);
    return {
      routes: () => request.mock.calls.map(([url, req]) => [url, req.method]),
      writes: () => request.mock.calls.filter(([, req]) => req.method === "PUT")
        .map(([, req]) => JSON.parse(String(req.body))),
    };
  }

  it.each([true, false])("refuse une page partiellement versionnée (version en tête %s)", async first => {
    const mixed = [initial, latest[0]];
    vi.stubGlobal("fetch", vi.fn(async () => page(first ? mixed : mixed.reverse())));
    await mount(true, true);
    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de charger les avis."));
    expect(fields()).toHaveLength(0);
  });

  it.each([null, "a".repeat(63), "A".repeat(64), "a".repeat(64) + "\n"])(
    "refuse une version invalide sans proposer une écriture historique (%j)", async reviewVersion => {
      const request = vi.fn(async () => page([{ ...oldest, reviewVersion }]));
      vi.stubGlobal("fetch", request);
      await mount(true, true);
      await vi.waitFor(() => expect(cache.isFetching()).toBe(0));
      await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de charger les avis."));
      expect(fields()).toHaveLength(0);
      expect(request).toHaveBeenCalledTimes(1);
    });

  it.each([null, "Réponse de l’autre fenêtre", reply])(
    "relit le conflit, même si une autre fenêtre publie le même texte (%j)", async owner_reply => {
      const { routes, writes } = await open(url => url === exact ? page([{ ...updated, owner_reply }])
        : Response.json({ error: conflict }, { status: 409 }));
      await submit();
      expect(routes()).toEqual([[list, "GET"], [write, "PUT"], [exact, "GET"]]);
      expect(writes()).toEqual([{ reply: { body: reply, reviewVersion: initial.reviewVersion } }]);
      await shown(updated.body);
      expect(host).toHaveTextContent("Client de recette · 2/5");
      expect(host).toHaveTextContent(conflict);
      expect(host).not.toHaveTextContent("Réponse publiée");
      expect(fields()[0]).toHaveValue(owner_reply ?? "");
      expect(fields()[1]).toHaveValue("Brouillon voisin");
      expect(button("Vérifier ma connexion")).toBeUndefined();
      await type("Nouvelle réponse");
      await submit();
      expect(writes()[1]).toEqual({ reply: { body: "Nouvelle réponse", reviewVersion: updated.reviewVersion } });
    });

  it("conserve la saisie si seule la fiche a changé et laisse le commerçant confirmer", async () => {
    const message = "Publication interrompue par une modification simultanée";
    const { routes, writes } = await open(url => url === exact ? page([initial])
      : Response.json({ error: message }, { status: 409 }));
    await submit();
    expect(routes()).toEqual([[list, "GET"], [write, "PUT"], [exact, "GET"]]);
    expect(fields()[0]).toHaveValue(reply);
    expect(fields()[1]).toHaveValue("Brouillon voisin");
    expect(host).toHaveTextContent(message);
    expect(host).not.toHaveTextContent(conflict);
    expect(host).not.toHaveTextContent("Réponse publiée");
    expect(button("Publier la réponse")).toBeEnabled();
    expect(writes()).toHaveLength(1);
  });

  it("refuse de basculer sur un reçu sans version en cas de conflit et reprend en lecture seule", async () => {
    let reads = 0;
    const { routes, writes } = await open(url => url === exact
      ? page([++reads === 1 ? oldest : { ...updated, owner_reply: reply }])
      : Response.json({ error: conflict }, { status: 409 }));
    await submit();
    expect(button("Publier la réponse")).toBeDisabled();
    expect(button("Réessayer la lecture des avis")).toBeEnabled();
    await act(async () => button("Réessayer la lecture des avis")!.click());
    await shown(updated.body);
    expect(host).toHaveTextContent(conflict);
    expect(host).not.toHaveTextContent("Réponse publiée");
    expect(writes()).toHaveLength(1);
    expect(routes()).toEqual([[list, "GET"], [write, "PUT"], [exact, "GET"], [exact, "GET"]]);
  });

  it.each([null, reply])("relit une réponse perdue et écarte la saisie de l’ancienne version (%j)", async owner_reply => {
    const { writes } = await open(url => url === exact ? page([{ ...updated, owner_reply }])
      : Response.json({ error: "Indisponible" }, { status: 503 }));
    await submit();
    await shown(updated.body);
    expect(host).toHaveTextContent(owner_reply ? "Réponse publiée" : "La modification de l’avis n’a pas été confirmée.");
    expect(fields()[0]).toHaveValue(owner_reply ?? "");
    expect(fields()[1]).toHaveValue("Brouillon voisin");
    expect(writes()).toEqual([{ reply: { body: reply, reviewVersion: initial.reviewVersion } }]);
  });

  it("écarte le brouillon à la relecture automatique d’un avis modifié", async () => {
    const { writes } = await open(() => new Response(null, { status: 400 }));
    const key = cache.getQueryCache().getAll()[0].queryKey;
    await act(async () => { cache.setQueryData(key, { items: [updated, { ...latest[0], reviewVersion: "c".repeat(64) }], nextAfter: null }); });
    await shown(updated.body);
    expect(fields()[0]).toHaveValue("");
    expect(fields()[1]).toHaveValue("Brouillon voisin");
    expect(writes()).toHaveLength(0);
  });

  it("ne renvoie jamais la réponse sans version si une ancienne API refuse le format", async () => {
    const { routes, writes } = await open(() => Response.json({ error: "Réponse invalide" }, { status: 400 }));
    await submit();
    expect(host).toHaveTextContent("Réponse invalide");
    expect(fields()[0]).toHaveValue(reply);
    expect(routes()).toEqual([[list, "GET"], [write, "PUT"]]);
    expect(writes()).toEqual([{ reply: { body: reply, reviewVersion: initial.reviewVersion } }]);
  });
});

describe("gestion des avis dans Mon espace", () => {
  const session = "/api/v1/browser/me";
  const catalogue = session + "/places?account=" + viewer;
  const save = scoped(`reviews/${oldest.id}/reply`);
  const exact = scoped("owner-reviews", { review: oldest.id });
  const editor = () => host.querySelector<HTMLTextAreaElement>('textarea[name="reply"]');

  async function open(path: string, respond: (url: string, method: string) => Response | Promise<Response> | undefined, paged = true) {
    const listing = { id: place, name: "Café du parc", description: null,
      ...(paged ? { owner_review_paging_available: true } : {}) };
    const request = vi.fn(async (url: string, options: RequestInit) => {
      const answer = respond(url, options.method ?? "GET");
      if (answer) return answer;
      if (url === session) return Response.json({ id: viewer, handle: "titulaire", roles: ["user"] });
      if (url === catalogue) return Response.json([listing]);
      if (url === session + "/publication-terms?account=" + viewer) return Response.json({ version: "qa", accepted: true });
      if (url === scoped("owner-reviews")) return page([oldest, latest[0]]);
      if (url === scoped("reviews")) return Response.json([oldest, latest[0]]);
      if (url === scoped("profile") || url === "/api/v1/browser/places/" + place) return Response.json(listing);
      return Response.json([]);
    });
    vi.stubGlobal("fetch", request);
    await act(async () => root.render(<QueryClientProvider client={cache}>
      <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <OwnedWorkspace />
      </MemoryRouter>
    </QueryClientProvider>));
    if (path === ownedMerchantUrl) {
      await vi.waitFor(() => expect(button(listing.name)).toBeEnabled());
      await act(async () => button(listing.name)!.click());
    }
    await shown(oldest.body);
    await vi.waitFor(() => expect(button("Publier la réponse")).toBeEnabled());
    return request;
  }

  async function publish() {
    const input = editor()!;
    input.value = reply;
    await act(async () => input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  }

  it("distingue les conditions de publication du refus de gestion sur une ancienne API", async () => {
    const terms = "Acceptez les conditions de publication dans votre compte QMAPS.";
    const request = await open(ownedListingReviewManagementUrl(place), (url, method) =>
      url === save && method === "PUT" ? Response.json({ error: terms }, { status: 403 }) : undefined, false);
    await publish();
    await shown(terms);
    expect(editor()).toHaveValue(reply);
    expect(button("Publier la réponse")).toBeEnabled();
    expect(button("Vérifier ma connexion")).toBeUndefined();
    expect(request.mock.calls.some(([url]) => url.includes("/owner-reviews"))).toBe(false);
    expect(request.mock.calls.filter(([, req]) => req.method === "PUT")).toHaveLength(1);
  });

  it("retire seulement l’avis introuvable et conserve les autres réponses possibles", async () => {
    const request = await open(ownedListingReviewManagementUrl(place), (url, method) =>
      url === save && method === "PUT" ? Response.json({ error: "Avis introuvable" }, { status: 404 }) : undefined);
    await publish();
    await vi.waitFor(() => expect(host).not.toHaveTextContent(oldest.body));
    expect(host).toHaveTextContent(latest[0].body);
    expect(button("Publier la réponse")).toBeEnabled();
    expect(button("Vérifier ma connexion")).toBeUndefined();
    expect(request.mock.calls.filter(([, req]) => req.method === "PUT")).toHaveLength(1);
  });

  describe.each([ownedListingManageUrl(place), ownedMerchantUrl])("gestion complète %s", path => {
    const removed = path === ownedMerchantUrl ? "Cette fiche ne fait plus partie des commerces que vous pouvez gérer."
      : "Cette fiche ne fait pas partie des commerces que vous pouvez gérer.";

    function pendingCatalogue() {
      let finish!: (result: Response) => void;
      const pending = new Promise<Response>(resolve => { finish = resolve; });
      return { pending, complete: (result: Response) => act(async () => finish(result)) };
    }

    it.each(["page suivante", "PUT", "GET", "après publication"])("ferme tous les éditeurs après un refus de gestion (%s)", async step => {
      let transferred = false;
      const check = pendingCatalogue();
      const request = await open(path, (url, method) => {
        if (url === catalogue && transferred) return check.pending;
        if (url === save && method === "PUT") {
          transferred = true;
          if (step === "après publication") return new Response(null, { status: 204 });
          return step === "PUT" ? Response.json({ error: "Accès refusé" }, { status: 403 })
            : Response.json({ error: "Indisponible" }, { status: 503 });
        }
        if (url === scoped("owner-reviews") && step === "page suivante") return page([oldest], cursor);
        if (url === exact || (url === scoped("owner-reviews") && transferred) || url === scoped("owner-reviews", { after: cursor })) {
          transferred = true;
          return Response.json({ error: "Avis introuvables" }, { status: 404 });
        }
      });
      await shown("Modifier ma fiche");
      const start = request.mock.calls.length;
      if (step === "page suivante") await act(async () => button("Avis plus anciens")!.click());
      else await publish();
      await vi.waitFor(() => expect(request.mock.calls.slice(start).some(([url]) => url === catalogue)).toBe(true));
      expect(editor()).toBeNull();
      await check.complete(Response.json([]));
      await vi.waitFor(() => expect(host).toHaveTextContent(removed));
      expect(host).not.toHaveTextContent("Modifier ma fiche");
      expect(host).not.toHaveTextContent(oldest.body);
      expect(editor()).toBeNull();
      expect(request.mock.calls.slice(start).filter(([url]) => url === catalogue)).toHaveLength(1);
      expect(request.mock.calls.filter(([, req]) => req.method === "PUT")).toHaveLength(step === "page suivante" ? 0 : 1);
      expect(request.mock.calls.filter(([url]) => url === exact)).toHaveLength(step === "GET" ? 1 : 0);
    });

    it.each(["conservée", "indisponible"])("laisse le profil ouvert si le retrait est incertain, gestion %s", async state => {
      const check = pendingCatalogue();
      let checked = false;
      const request = await open(path, (url, method) => {
        if (url === save && method === "PUT") {
          checked = true;
          return Response.json({ error: "Accès refusé" }, { status: 403 });
        }
        if (url === catalogue && checked) return check.pending;
      });
      const start = request.mock.calls.length;
      await publish();
      await vi.waitFor(() => expect(request.mock.calls.slice(start).filter(([url]) => url === catalogue)).toHaveLength(1));
      await check.complete(state === "indisponible" ? new Response(null, { status: 503 })
        : Response.json([{ id: place, name: "Café du parc", description: null, owner_review_paging_available: true }]));
      await vi.waitFor(() => expect(cache.isFetching()).toBe(0));
      expect(editor()).toBeNull();
      expect(host).toHaveTextContent("Modifier ma fiche");
      expect(button("Vérifier ma connexion")).toBeEnabled();
      expect(request.mock.calls.filter(([, req]) => req.method === "PUT")).toHaveLength(1);
    });

    it.each([[403, "Conditions de publication requises"], [404, "Avis introuvable"], [409, "Session modifiée"], [401, "Connexion requise"]] as const)(
      "ne déduit pas un transfert de %s %s", async (status, error) => {
        const request = await open(path, url => url === save ? Response.json({ error }, { status }) : undefined);
        const start = request.mock.calls.length;
        await publish();
        expect(request.mock.calls.slice(start).some(([url]) => url === catalogue)).toBe(false);
        expect(host).toHaveTextContent("Modifier ma fiche");
      });
  });

  describe("gestion des avis seule", () => {
    const path = ownedListingReviewManagementUrl(place);
    it.each(["PUT", "GET"])("revérifie la gestion après transfert pendant le %s sans répéter la réponse", async failure => {
      let transferred = false;
      const request = await open(path, (url, method) => {
        if (url === save && method === "PUT") {
          transferred = true;
          return failure === "PUT" ? Response.json({ error: "Accès refusé" }, { status: 403 })
            : Response.json({ error: "Indisponible" }, { status: 503 });
        }
        if (url === exact && method === "GET") return Response.json({ error: "Avis introuvables" }, { status: 404 });
        if (url === catalogue && transferred) return Response.json([]);
      });
      await publish();
      expect(editor()).toBeNull();
      expect(host).not.toHaveTextContent(oldest.body);
      expect(host).not.toHaveTextContent("Réponse publiée");
      expect(button("Réessayer la lecture des avis")).toBeUndefined();
      expect(button("Vérifier ma connexion")).toBeEnabled();
      const previousReads = request.mock.calls.length;
      await act(async () => button("Vérifier ma connexion")!.click());
      await shown("Cette fiche ne fait pas partie des commerces que vous pouvez gérer.");
      expect(request.mock.calls.slice(previousReads).filter(([url]) => url === session || url === catalogue)
        .map(([url, req]) => [url, req.method])).toEqual([[session, "GET"], [catalogue, "GET"]]);
      expect(request.mock.calls.filter(([, req]) => req.method === "PUT")).toHaveLength(1);
      expect(request.mock.calls.filter(([url]) => url === exact)).toHaveLength(failure === "GET" ? 1 : 0);
      expect(request.mock.calls.some(([url]) => url === scoped("reviews"))).toBe(false);
      expect(editor()).toBeNull();
    });
  });
});
