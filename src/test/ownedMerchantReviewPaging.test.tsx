import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
