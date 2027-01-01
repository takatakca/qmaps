import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedReviews from "@/components/account/OwnedReviews";
import ErrorBoundary from "@/components/ErrorBoundary";

const listing = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const reviewPath = "/api/v1/browser/places/" + listing + "/reviews";
const viewer = "qa-review";
const observer = "qa-other-reviewer";
const reviewFor = (account: string) => reviewPath + "?" + new URLSearchParams({ account });
const ownReviewFor = (account: string) => reviewPath + "/mine?" + new URLSearchParams({ account });
const replyFor = (id: string, account = viewer) => `${reviewPath}/${id}/reply?${new URLSearchParams({ account })}`;
const unavailable = () => Response.json({ error: "Service indisponible" }, { status: 503 });
const saved = { id: "2155ce85-5e7d-4df4-a0ea-61ff93cc77bd", rating: 5, body: "Très belle expérience", author: "Client de recette", owner_reply: null, mine: true };
let root: Root;
let host: HTMLDivElement;
let client: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  act(() => root.unmount());
  client.clear();
  host.remove();
  vi.unstubAllGlobals();
});

async function mount(readOnly = false, owner = false, includeListing = false, currentViewer = viewer, capability = false) {
  // Pass the deployment capability through the same public component entry.
  const ownReviewRead = { ownReviewRead: capability };
  const reviews = <OwnedReviews place={listing} viewer={currentViewer} owner={owner} readOnly={readOnly}
    publicCredentials={readOnly ? "omit" : undefined} {...ownReviewRead} />;
  await act(async () => root.render(<QueryClientProvider client={client}>
    {includeListing ? <ErrorBoundary><h1>Fiche de recette</h1>{reviews}</ErrorBoundary> : reviews}
  </QueryClientProvider>));
}

const button = (text: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === text);
async function shown(text: string) {
  for (let i = 0; i < 45 && !host.textContent?.includes(text); i++)
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 4)); });
  expect(host).toHaveTextContent(text);
}

function draft(form: HTMLFormElement, reply?: string) {
  const NativeFormData = globalThis.FormData;
  vi.stubGlobal("FormData", class ReviewFormData extends NativeFormData {
    constructor(el?: HTMLFormElement) {
      super(el);
      if (form === el) {
        this.set("rating", String(saved.rating));
        this.set("review", saved.body);
        if (reply) this.set("reply", reply);
      }
    }
  });
}
const submit = (form: HTMLFormElement) => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
const privateReview = { id: saved.id, user_id: viewer, rating: 5, body: "Avis de recette non public.", status: "hidden" };

describe("customer review after gaining management", () => {
  const refusal = "Un propriétaire ne peut pas évaluer son commerce";
  const verify = "Vérifier si je peux publier un avis";
  const catalogue = "/api/v1/browser/me/places?account=" + viewer;

  function fixture(owned: (request: RequestInit) => Response | Promise<Response>, existing = false, error = refusal) {
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === catalogue && options.method === "GET") return owned(options);
      if (url === ownReviewFor(viewer) && options.method === "GET")
        return Response.json({ placeId: listing, review: existing ? { ...privateReview, status: "visible" } : null });
      if (url !== reviewFor(viewer)) throw new Error("Unexpected account or place");
      if (options.method === "GET") return Response.json(existing ? [saved] : []);
      if (options.method === "DELETE") {
        existing = false;
        return new Response(null, { status: 204 });
      }
      return Response.json({ error }, { status: 403 });
    });
    vi.stubGlobal("fetch", request);
    return request;
  }

  async function refuse(capability = true, existing = false, error = refusal) {
    await mount(false, false, false, viewer, capability);
    await shown(existing ? "Modifier mon avis" : "Écrire un avis");
    const form = host.querySelector("form")!;
    form.querySelector("select")!.value = "4";
    form.querySelector("textarea")!.value = saved.body;
    await act(async () => submit(form));
    await shown(error);
    return form;
  }

  it.each([true, false])("holds the draft through failed and stale checks until the transfer is confirmed (private read %s)", async capability => {
    const results = [
      unavailable(), Response.json([{}]), Response.json([], { status: 206 }),
      Response.json([{ id: saved.id }, { id: saved.id }]),
      Response.json([{ id: listing.toUpperCase() }]), Response.json([{ id: saved.id }]),
    ];
    const request = fixture(() => results.shift()!);
    const form = await refuse(capability);
    const save = button("Enregistrer mon avis")!;
    expect(save).toBeDisabled();
    expect(request.mock.calls.filter(([url]) => url === catalogue)).toHaveLength(0);
    const checks = results.length - 1;
    for (let i = 0; i < checks; i++) {
      await act(async () => submit(form));
      await act(async () => button(verify)!.click());
      await shown(results.length === 1 ? refusal : "Impossible de vérifier vos commerces.");
      expect(save).toBeDisabled();
    }
    await act(async () => button(verify)!.click());
    await shown("Vous pouvez de nouveau enregistrer votre avis.");
    expect(save).toBeEnabled();
    expect(form.querySelector("textarea")).toHaveValue(saved.body);
    expect(form.querySelector("select")).toHaveValue("4");
    expect(button(verify)).toBeUndefined();
    expect(request.mock.calls.filter(([, options]) => options.method === "PUT")).toHaveLength(1);
    await act(async () => submit(form));
    expect(request.mock.calls.filter(([, options]) => options.method === "PUT")).toHaveLength(2);
  });

  it.each([false, true])("requires fresh catalogue and private reads after reopening as owner (previous review %s)", async existing => {
    const review = existing ? { ...privateReview, status: "visible" } : null;
    const first = { placeId: listing, review, isOwner: true };
    const results = [Response.json(first), Response.json(first), unavailable(), Response.json({ placeId: listing, review })];
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (options.method !== "GET") throw new Error("A verification cannot write an opinion");
      if (url === ownReviewFor(viewer)) return results.shift()!;
      if (url === reviewFor(viewer)) return Response.json(existing ? [saved] : []);
      if (url === catalogue) return Response.json([]);
      throw new Error("Unexpected read");
    });
    vi.stubGlobal("fetch", request);
    await mount(false, false, false, viewer, true);
    await shown(refusal);
    expect(button("Enregistrer mon avis")).toBeDisabled();
    if (existing) expect(button("Retirer mon avis")).toBeEnabled();
    await act(async () => button(verify)!.click());
    await shown("Vous gérez toujours ce commerce.");
    expect(button("Enregistrer mon avis")).toBeDisabled();
    await act(async () => button(verify)!.click());
    await shown("Impossible de vérifier votre avis.");
    expect(button("Enregistrer mon avis")).toBeDisabled();
    await act(async () => button("Réessayer la lecture de mon avis")!.click());
    await shown(refusal);
    expect(button("Enregistrer mon avis")).toBeDisabled();
    results.push(Response.json({ placeId: listing, review }));
    await act(async () => button(verify)!.click());
    await shown("Vous pouvez de nouveau enregistrer votre avis.");
    expect(button("Enregistrer mon avis")).toBeEnabled();
    expect(request.mock.calls.filter(([url]) => url === catalogue)).toHaveLength(3);
    expect(request.mock.calls.every(([, options]) => options.method === "GET")).toBe(true);
  });

  it("does not enable the form from an invalid ownership flag", async () => {
    vi.stubGlobal("fetch", async (url: string) => url === ownReviewFor(viewer)
      ? Response.json({ placeId: listing, review: null, isOwner: "true" }) : Response.json([]));
    await mount(false, false, false, viewer, true);
    await shown("Impossible de vérifier votre avis.");
    expect(button("Enregistrer mon avis")).toBeUndefined();
  });

  it("keeps removal available without enabling another submission after removal", async () => {
    const request = fixture(() => Response.json([]), true);
    await refuse(true, true);
    expect(button("Enregistrer mon avis")).toBeDisabled();
    expect(button("Retirer mon avis")).toBeEnabled();
    await act(async () => button("Retirer mon avis")!.click());
    await shown("Avis retiré");
    await shown("Écrire un avis");
    expect(button("Enregistrer mon avis")).toBeDisabled();
    expect(button(verify)).toBeEnabled();
    expect(request.mock.calls.filter(([, options]) => options.method !== "GET").map(([, o]) => o.method))
      .toEqual(["PUT", "DELETE"]);
  });

  it.each([[401, "Connexion requise"], [409, "Session modifiée"]] as const)(
    "blocks all actions when the catalogue refuses the session (%s)", async (status, error) => {
      fixture(() => Response.json({ error }, { status }), true);
      await refuse(true, true);
      await act(async () => button(verify)!.click());
      await shown(error);
      expect(host.querySelector("form")).toBeNull();
      expect(button(verify)).toBeUndefined();
    },
  );

  it("cancels the pending account check on unmount and does not repeat it", async () => {
    let signal: AbortSignal | undefined;
    const request = fixture(options => {
      signal = options.signal!;
      return new Promise<Response>(() => {});
    });
    await refuse();
    await act(async () => { button(verify)!.click(); button(verify)!.click(); });
    expect(request.mock.calls.filter(([url]) => url === catalogue)).toHaveLength(1);
    expect(signal?.aborted).toBe(false);
    await act(async () => root.render(null));
    expect(signal?.aborted).toBe(true);
  });

  it("does not interpret a publication terms refusal as ownership", async () => {
    fixture(() => Response.json([]), false, "Publication suspendue");
    await refuse(true, false, "Publication suspendue");
    expect(button("Enregistrer mon avis")).toBeEnabled();
    expect(button(verify)).toBeUndefined();
  });
});

describe("private exact authored review", () => {
  it("preserves an overlength draft and submits all 4,000 Unicode code points at the limit", async () => {
    const limit = "🌳".repeat(4_000);
    let stored: string | null = null;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === ownReviewFor(viewer) && options.method === "GET") return Response.json({
        placeId: listing,
        review: stored === null ? null : { ...privateReview, body: stored, status: "visible" },
      });
      if (url === reviewFor(viewer) && options.method === "GET") return Response.json([]);
      if (url === reviewFor(viewer) && options.method === "PUT") {
        stored = JSON.parse(String(options.body)).body;
        return Response.json({ id: saved.id });
      }
      throw new Error("Unexpected authored review route");
    });
    vi.stubGlobal("fetch", request);
    await mount(false, false, false, viewer, true);
    await shown("Écrire un avis");
    const form = host.querySelector("form")!;
    const input = form.querySelector("textarea")!;
    const save = button("Enregistrer mon avis");
    expect(save).toBeEnabled();
    form.querySelector("select")!.value = "5";
    input.value = `${limit}a`;
    await act(async () => submit(form));
    expect(host.querySelector('[role="status"]')?.textContent).toBe("L’avis doit contenir de 1 à 4 000 caractères.");
    expect(input.value).toBe(`${limit}a`);
    expect(input).not.toHaveAttribute("maxlength");
    expect(request.mock.calls.filter(([, options]) => options.method === "PUT")).toHaveLength(0);

    input.value = limit;
    await act(async () => submit(form));
    await shown("Avis enregistré");
    expect(request.mock.calls.filter(([, options]) => options.method === "PUT")).toHaveLength(1);
    expect(stored).toBe(limit);
  });

  it.each([
    ["hidden", "Cet avis est masqué et n’est pas affiché publiquement."],
    ["needs_review", "Cet avis est en cours d’examen et n’est pas affiché publiquement."],
  ])("lets only the author read a nonpublic review without changing moderation (%s)", async (status, copy) => {
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === ownReviewFor(viewer) && options.method === "GET")
        return Response.json({ placeId: listing, review: { ...privateReview, status } });
      if (url === reviewFor(viewer) && options.method === "GET") return Response.json([]);
      throw new Error("Unexpected private review route");
    });
    vi.stubGlobal("fetch", request);
    await mount(false, false, false, viewer, true);
    await shown(copy);
    expect(host.querySelector('section[aria-label="Mon avis"]')).toHaveTextContent(privateReview.body);
    expect(host.querySelector("article")).toBeNull();
    expect(host).toHaveTextContent("Aucun avis publié.");
    expect(host.querySelector("form")).toBeNull();
    expect(button("Retirer mon avis")).toBeUndefined();
    expect(request.mock.calls.every(([,o]) => o.method === "GET")).toBe(true);
  });

  it("restores a private review after a stalled read without offering a blank edit", async () => {
    let stalledSignal: AbortSignal | null | undefined;
    const own = vi.fn(async (_options: RequestInit) => Response.json({ placeId: listing, review: privateReview }))
      .mockImplementationOnce(options => {
        stalledSignal = options.signal;
        return new Promise<Response>(() => {});
      });
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === ownReviewFor(viewer) && options.method === "GET") return own(options);
      if (url === reviewFor(viewer) && options.method === "GET") return Response.json([]);
      throw new Error("Unexpected private review route");
    });
    vi.stubGlobal("fetch", request);
    vi.useFakeTimers();
    try {
      await mount(false, false, false, viewer, true);
      expect(host).toHaveTextContent("Vérification de votre avis…");
      expect(own).toHaveBeenCalledTimes(1);
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(host).toHaveTextContent("Impossible de vérifier votre avis.");
      expect(stalledSignal?.aborted).toBe(true);
      expect(host.querySelector("form")).toBeNull();
      const retry = button("Réessayer la lecture de mon avis");
      expect(retry).toBeEnabled();
      await act(async () => retry!.click());
      await act(async () => vi.advanceTimersByTimeAsync(50));
      expect(host.querySelector('section[aria-label="Mon avis"]')).toHaveTextContent(privateReview.body);
      expect(host.querySelector("form")).toBeNull();
      expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
        [reviewFor(viewer), "GET"], [ownReviewFor(viewer), "GET"], [ownReviewFor(viewer), "GET"],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows a private review read and explicit retry while the browser still reports offline", async () => {
    let attempts = 0;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === reviewFor(viewer) && options.method === "GET") return Response.json([]);
      if (url === ownReviewFor(viewer) && options.method === "GET") {
        if (++attempts === 1) throw new TypeError("Connexion interrompue");
        return Response.json({ placeId: listing, review: privateReview });
      }
      throw new Error("Unexpected private review route");
    });
    vi.stubGlobal("fetch", request);
    act(() => onlineManager.setOnline(false));
    try {
      await mount(false, false, false, viewer, true);
      await shown("Impossible de vérifier votre avis.");
      expect(host.querySelector("form")).toBeNull();
      await act(async () => button("Réessayer la lecture de mon avis")!.click());
      await shown(privateReview.body);
      expect(onlineManager.isOnline()).toBe(false);
      expect(request.mock.calls.filter(([url]) => url === ownReviewFor(viewer)).map(([url, options]) => [url, options.method])).toEqual([
        [ownReviewFor(viewer), "GET"], [ownReviewFor(viewer), "GET"],
      ]);
      expect(request.mock.calls.every(([,options]) => options.method === "GET")).toBe(true);
    } finally {
      act(() => onlineManager.setOnline(true));
    }
  });

  it.each(["wrong listing", "wrong account", "unavailable", "session"])(
    "does not show an editable blank or another review from an invalid private read (%s)", async mode => {
      const request = vi.fn(async (url: string, _options: RequestInit) => {
        if (url === reviewFor(viewer)) return Response.json([saved]);
        if (url !== ownReviewFor(viewer)) throw new Error("Unexpected private review route");
        if (mode === "unavailable") return unavailable();
        if (mode === "session") return Response.json({ error: "Session modifiée" }, { status: 409 });
        return Response.json({
          placeId: mode === "wrong listing" ? saved.id : listing,
          review: { ...privateReview, user_id: mode === "wrong account" ? observer : viewer },
        });
      });
      vi.stubGlobal("fetch", request);
      await mount(false, false, false, viewer, true);
      await shown(mode === "session" ? "Session modifiée" : "Impossible de vérifier votre avis.");
      expect(host.querySelector("form")).toBeNull();
      expect(host).not.toHaveTextContent(privateReview.body);
      if (mode !== "session") {
        request.mockImplementation(async url => url === ownReviewFor(viewer)
          ? Response.json({ placeId: listing, review: null }) : Response.json([saved]));
        await act(async () => button("Réessayer la lecture de mon avis")!.click());
        await shown("Écrire un avis");
      }
    }
  );

  it.each(["guest", "owner", "legacy"])("does not request the private review in %s mode", async mode => {
    const request = vi.fn(async (_url: string, _options: RequestInit) => Response.json([]));
    vi.stubGlobal("fetch", request);
    await mount(mode === "guest", mode === "owner", false, viewer, mode !== "legacy");
    await shown("Aucun avis publié.");
    expect(request.mock.calls.map(([url]) => url)).toEqual([mode === "guest" ? reviewPath : reviewFor(viewer)]);
  });

  it("does not carry private text into another account", async () => {
    const request = vi.fn(async (url: string, _options: RequestInit) => {
      if (url === ownReviewFor(viewer)) return Response.json({ placeId: listing, review: privateReview });
      if (url === ownReviewFor(observer)) return Response.json({ placeId: listing, review: null });
      return Response.json([]);
    });
    vi.stubGlobal("fetch", request);
    await mount(false, false, false, viewer, true);
    await shown(privateReview.body);
    await mount(false, false, false, observer, true);
    await shown("Écrire un avis");
    expect(host).not.toHaveTextContent(privateReview.body);
    expect(host.querySelector("textarea")).toHaveValue("");
    expect(request.mock.calls.some(([url]) => url === ownReviewFor(observer))).toBe(true);
  });

  it("rereads a lost withdrawal for a published review without replay", async () => {
    let withdrawn = false;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === ownReviewFor(viewer)) return Response.json({
        placeId: listing, review: withdrawn ? null : { ...privateReview, status: "visible", body: saved.body },
      });
      if (url === ownReviewFor(observer)) return Response.json({ placeId: listing, review: null });
      if (url === reviewFor(viewer) && options.method === "DELETE") {
        withdrawn = true;
        return Response.json({ error: "Réponse hors délai" }, { status: 408 });
      }
      return Response.json([]);
    });
    vi.stubGlobal("fetch", request);
    await mount(false, false, false, viewer, true);
    await shown("Modifier mon avis");
    expect(host.querySelector("textarea")).toHaveValue(saved.body);
    await act(async () => button("Retirer mon avis")!.click());
    await shown("La modification de l’avis n’a pas été confirmée.");
    expect(button("Retirer mon avis")).toBeDisabled();
    await act(async () => button("Réessayer la lecture de mon avis")!.click());
    await shown("Écrire un avis");
    expect(host.querySelector("textarea")).toHaveValue("");
    expect(host).not.toHaveTextContent("Avis retiré");
    await mount(false, false, false, observer, true);
    await shown("Écrire un avis");
    expect(host.querySelector("textarea")).toHaveValue("");
    expect(request.mock.calls.filter(([,o]) => o.method !== "GET").map(([p,o]) => [p,o.method])).toEqual([[reviewFor(viewer), "DELETE"]]);
    expect(request.mock.calls.some(([url]) => url === ownReviewFor(observer))).toBe(true);
  });

  it.each(["PUT", "DELETE"] as const)("offers only a fresh read after the response to %s stalls", async method => {
    const edited = "Une expérience revue après une seconde visite.";
    let current: typeof privateReview | null = { ...privateReview, status: "visible", body: saved.body };
    const request = vi.fn(async (url: string, options: RequestInit) => {
      if (url === ownReviewFor(viewer) && options.method === "GET") return Response.json({ placeId: listing, review: current });
      if (url === reviewFor(viewer) && options.method === "GET") return Response.json(current ? [{ ...saved, body: current.body }] : []);
      if (url !== reviewFor(viewer) || options.method !== method) throw new Error("Unexpected authored review request");
      if (method === "PUT") expect(JSON.parse(String(options.body))).toEqual({ rating: 5, body: edited });
      current = method === "DELETE" ? null : { ...privateReview, status: "visible", body: edited };
      return new Promise<Response>(() => {});
    });
    vi.stubGlobal("fetch", request);
    await mount(false, false, false, viewer, true);
    await shown("Modifier mon avis");
    const form = host.querySelector("form")!;
    const text = form.querySelector("textarea")!;
    if (method === "PUT") text.value = edited;
    vi.useFakeTimers();
    try {
      await act(async () => { if (method === "PUT") submit(form); else button("Retirer mon avis")!.click(); });
      expect(button("Enregistrer mon avis")).toBeDisabled();
      expect(button("Retirer mon avis")).toBeDisabled();
      await act(async () => vi.advanceTimersByTimeAsync(8_100));
      expect(host).toHaveTextContent("La modification de l’avis n’a pas été confirmée.");
      expect(text).toHaveValue(method === "PUT" ? edited : saved.body);
      expect(button("Enregistrer mon avis")).toBeDisabled();
      expect(button("Retirer mon avis")).toBeDisabled();
      const retry = button("Réessayer la lecture de mon avis");
      expect(retry).toBeEnabled();
      const before = request.mock.calls.length;
      await act(async () => retry!.click());
      await act(async () => vi.advanceTimersByTimeAsync(50));
      expect(request.mock.calls.slice(before).map(([url, options]) => [url, options.method])).toEqual([
        [ownReviewFor(viewer), "GET"], [reviewFor(viewer), "GET"],
      ]);
      expect(host).toHaveTextContent(method === "PUT" ? "Modifier mon avis" : "Écrire un avis");
      if (method === "PUT") expect(host.querySelector("article")).toHaveTextContent(edited);
      else expect(host.querySelector("article")).toBeNull();
      expect(host).not.toHaveTextContent(method === "PUT" ? "Avis enregistré" : "Avis retiré");
      expect(request.mock.calls.filter(([, options]) => options.method !== "GET")).toEqual([
        [reviewFor(viewer), expect.objectContaining({ method, signal: expect.objectContaining({ aborted: true }) })],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("native listing review recovery", () => {
  it.each(["PUT", "DELETE"] as const)("keeps the old account's edit from changing another viewer's review (%s)", async method => {
    let principal = viewer;
    const otherReview = { ...saved, id: "0338ccbf-ebaa-42de-8630-bbc39b4f9eba", body: "Avis propre à l’autre compte" };
    const reviews = new Map([[viewer, saved], [observer, otherReview]]);
    const writes: string[] = [];
    const request = vi.fn(async (r: string, options: RequestInit) => {
      const url = new URL(r, "https://qmaps.test");
      if (url.pathname !== reviewPath) throw new Error("Unexpected scoped review fixture route");
      if (url.searchParams.has("account") && url.searchParams.get("account") !== principal)
        return Response.json({ error: "Session modifiée" }, { status: 409 });
      if (options.method === "GET") return Response.json(reviews.has(principal) ? [reviews.get(principal)] : []);
      writes.push(principal);
      if (options.method === "PUT") {
        const existing = reviews.get(principal)!;
        reviews.set(principal, { ...existing, ...JSON.parse(String(options.body)) });
        return Response.json({ id: existing.id });
      }
      if (options.method === "DELETE") { reviews.delete(principal); return new Response(null, { status: 204 }); }
      throw new Error("Unexpected scoped review fixture method");
    });
    vi.stubGlobal("fetch", request);
    await mount();
    await shown("Modifier mon avis");
    const form = host.querySelector("form")!;
    draft(form);
    principal = observer;
    await act(async () => { if (method === "PUT") submit(form); else button("Retirer mon avis")!.click(); });
    expect(writes).toEqual([]);
    expect(reviews.get(observer)).toEqual(otherReview);
    await shown("Session modifiée");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Session modifiée");
    expect(button("Enregistrer mon avis")).toBeDisabled();
    expect(button("Retirer mon avis")).toBeDisabled();
    expect(form.querySelector("textarea")).toHaveValue(saved.body);
    expect(host).not.toHaveTextContent(otherReview.body);
    expect(host).not.toHaveTextContent("Avis retiré");
    await act(async () => { submit(form); button("Retirer mon avis")!.click(); });
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      [reviewFor(viewer), "GET"], [reviewFor(viewer), method],
    ]);

    await mount(false, false, false, observer);
    await shown(otherReview.body);
    expect(button("Retirer mon avis")).toBeEnabled();
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("does not present a different viewer’s editable review when the read bound to the old account fails", async () => {
    const request = vi.fn(async (url: string, _options: RequestInit) => url === reviewFor(viewer)
      ? Response.json({ error: "Session modifiée" }, { status: 409 }) : Response.json([saved]));
    vi.stubGlobal("fetch", request);
    await mount();
    await shown("Session modifiée");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Session modifiée");
    expect(host.querySelector("form, button")).toBeNull();
    expect(request).toHaveBeenCalledExactlyOnceWith(reviewFor(viewer), expect.objectContaining({ method: "GET" }));
  });

  it.each([
    { label: "object", receipt: { items: [] } },
    { label: "null row", receipt: [null] },
    { label: "null list", receipt: null },
  ])("keeps the listing visible with an unreadable public review list ($label)", async ({ receipt }) => {
    const request = vi.fn(async (_url: string, _options: RequestInit) => Response.json(receipt));
    vi.stubGlobal("fetch", request);
    await mount(true, false, true);
    await shown("Impossible de charger les avis.");
    expect(host.querySelector("h1")).toHaveTextContent("Fiche de recette");
    expect(host).not.toHaveTextContent("Aucun avis publié.");
    expect(host).not.toHaveTextContent("Une erreur est survenue");
    request.mockImplementation(async () => Response.json([]));
    await act(async () => button("Réessayer la lecture des avis")!.click());
    await shown("Aucun avis publié.");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(request.mock.calls.map(([url, options]) => [url, options.method, options.credentials])).toEqual([
      [reviewPath, "GET", "omit"], [reviewPath, "GET", "omit"],
    ]);
  });

  it("rejects malformed rows and keeps a valid signed-in review with no text readable", async () => {
    const request = vi.fn(async (_url: string, _options: RequestInit) => Response.json([{ ...saved, rating: "5" }]));
    vi.stubGlobal("fetch", request);
    await mount(false, false, true);
    await shown("Impossible de charger les avis.");
    expect(host.querySelector("form")).toBeNull();
    request.mockImplementation(async () => Response.json([{ ...saved, body: null, owner_reply: "Merci de votre visite" }]));
    await act(async () => button("Réessayer la lecture des avis")!.click());
    await shown("Modifier mon avis");
    expect(host).toHaveTextContent("Client de recette · 5/5");
    expect(host).toHaveTextContent("Réponse du commerce · Merci de votre visite");
    expect(host.querySelector("textarea")).toHaveValue("");
    expect(request.mock.calls.map(([url, options]) => [url, options.method, options.credentials])).toEqual([
      [reviewFor(viewer), "GET", "same-origin"], [reviewFor(viewer), "GET", "same-origin"],
    ]);
  });

  it("can retry an unavailable public review list without switching catalogue or session scope", async () => {
    const request = vi.fn(async (_url: string, _options: RequestInit) => unavailable());
    vi.stubGlobal("fetch", request);
    await mount(true);
    await shown("Impossible de charger les avis");
    expect(button("Réessayer la lecture des avis")).toBeEnabled();
    request.mockImplementation(async () => Response.json([{ ...saved, mine: false }]));
    await act(async () => button("Réessayer la lecture des avis")!.click());
    await shown(saved.body);
    expect(host.querySelector("form")).toBeNull();
    expect(request.mock.calls.map(([url, options]) => [url, options.method, options.credentials])).toEqual([
      [reviewPath, "GET", "omit"],
      [reviewPath, "GET", "omit"],
    ]);
  });

  it.each([null, {}, {id: "incorrect"}, {id: "0338ccbf-ebaa-42de-8630-bbc39b4f9eba"}])(
    "requires a receipt for the exact existing review before confirming its update (%j)",
    async receipt => {
      const request = vi.fn(async (_url: string, options: RequestInit) => options.method === "PUT"
        ? Response.json(receipt)
        : Response.json([saved]));
      vi.stubGlobal("fetch", request);
      await mount();
      await shown("Modifier mon avis");
      const form = host.querySelector("form")!;
      draft(form);
      await act(async () => { submit(form); });
      await shown("La modification de l’avis n’a pas été confirmée.");
      expect(host).not.toHaveTextContent("Avis enregistré");
      expect(button("Enregistrer mon avis")).toBeDisabled();
      expect(button("Retirer mon avis")).toBeDisabled();
      expect(form.querySelector("textarea")).toHaveValue(saved.body);
      await act(async () => button("Réessayer la lecture des avis")!.click());
      await shown("Modifier mon avis");
      expect(button("Enregistrer mon avis")).toBeEnabled();
      expect(request.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "PUT", "GET"]);
    },
  );

  it("does not treat an empty response as a created review", async () => {
    const request = vi.fn(async (_url: string, options: RequestInit) => options.method === "PUT"
      ? new Response(null, { status: 204 })
      : Response.json([]));
    vi.stubGlobal("fetch", request);
    await mount();
    await shown("Écrire un avis");
    const form = host.querySelector("form")!;
    draft(form);
    await act(async () => { submit(form); });
    await shown("La modification de l’avis n’a pas été confirmée.");
    expect(host).not.toHaveTextContent("Avis enregistré");
    expect(request.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "PUT"]);
  });

  it.each((["PUT", "DELETE"] as const).flatMap(method =>
    (["network", 408, 503] as const).map(outcome => [method, outcome] as const),
  ))("locks a customer %s with an uncertain %s response until the same review is read", async (method, outcome) => {
    const body = "Nouvelle expérience de recette";
    let current: typeof saved | null = saved;
    let sent = false;
    let readUnavailable = true;
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(url).toBe(reviewFor(viewer));
      if (options.method === "GET") return sent && readUnavailable ? unavailable() : Response.json(current ? [current] : []);
      expect(options.method).toBe(method);
      if (method === "PUT") expect(JSON.parse(String(options.body))).toEqual({ rating: 4, body });
      // Apply the change before withholding its response. A later read can
      // show current state, but it does not recover the missing response.
      current = method === "PUT" ? { ...saved, rating: 4, body } : null;
      sent = true;
      if (outcome === "network") throw new TypeError("Failed to fetch");
      return Response.json({ error: "Réponse momentanément indisponible" }, { status: outcome });
    });
    vi.stubGlobal("fetch", request);
    await mount();
    await shown("Modifier mon avis");
    const form = host.querySelector("form")!;
    const textarea = form.querySelector("textarea")!;
    textarea.value = body;
    form.querySelector("select")!.value = "4";
    const remove = button("Retirer mon avis")!;
    const wire = () => request.mock.calls.map(([url, options]) => [url, options.method]);

    await act(async () => { if (method === "PUT") submit(form); else remove.click(); });
    expect(button("Enregistrer mon avis")).toBeDisabled();
    expect(remove).toBeDisabled();
    await shown("La modification de l’avis n’a pas été confirmée.");
    expect(textarea).toHaveValue(body);
    expect(host).not.toHaveTextContent(/Avis enregistré|Avis retiré/);

    await act(async () => { submit(form); remove.click(); });
    expect(wire()).toEqual([[reviewFor(viewer), "GET"], [reviewFor(viewer), method]]);
    await act(async () => button("Réessayer la lecture des avis")!.click());
    await shown("Impossible d’actualiser les avis.");
    expect(button("Enregistrer mon avis")).toBeDisabled();
    expect(remove).toBeDisabled();
    expect(textarea).toHaveValue(body);

    readUnavailable = false;
    await act(async () => button("Réessayer la lecture des avis")!.click());
    if (method === "PUT") expect(host.querySelector("article")).toHaveTextContent(body);
    else {
      await shown("Écrire un avis");
      expect(button("Retirer mon avis")).toBeUndefined();
    }
    expect(button("Enregistrer mon avis")).toBeEnabled();
    expect(host).not.toHaveTextContent(/Avis enregistré|Avis retiré/);
    expect(wire()).toEqual(["GET", method, "GET", "GET"].map(verb => [reviewFor(viewer), verb]));
  });

  it.each([["PUT", 400], ["DELETE", 403]] as const)("keeps a definitive customer %s refusal (%s)", async (method, status) => {
    const request = vi.fn(async (url: string, options: RequestInit) => {
      expect(url).toBe(reviewFor(viewer));
      return options.method === "GET" ? Response.json([saved]) : Response.json({ error: "Modification refusée" }, { status });
    });
    vi.stubGlobal("fetch", request);
    await mount();
    await shown("Modifier mon avis");
    await act(async () => {
      if (method === "PUT") submit(host.querySelector("form")!);
      else button("Retirer mon avis")!.click();
    });
    await shown("Modification refusée");
    expect(button("Enregistrer mon avis")).toBeEnabled();
    expect(button("Retirer mon avis")).toBeEnabled();
    expect(button("Réessayer la lecture des avis")).toBeUndefined();
    expect(request.mock.calls.map(([, options]) => options.method)).toEqual(["GET", method]);
  });

  it.each([false, true])("requires a 204 for removal or reply (owner=%s)", async owner => {
    const request = vi.fn(async (_url: string, options: RequestInit) => options.method === "GET"
      ? Response.json([{ ...saved, mine: !owner }])
      : Response.json({ ok: true }));
    vi.stubGlobal("fetch", request);
    await mount(false, owner);
    await shown(owner ? "Publier la réponse" : "Retirer mon avis");
    if (owner) {
      const form = host.querySelector("form")!;
      draft(form, "Merci de votre visite");
      await act(async () => { submit(form); });
    } else {
      await act(async () => button("Retirer mon avis")!.click());
    }
    await shown("La modification de l’avis n’a pas été confirmée.");
    expect(host).not.toHaveTextContent("Avis retiré");
    expect(host).not.toHaveTextContent("Réponse publiée");
    if (owner) {
      expect(button("Publier la réponse")).toBeEnabled();
      expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
        [reviewFor(viewer), "GET"], [replyFor(saved.id), "PUT"], [reviewFor(viewer), "GET"],
      ]);
    } else {
      expect(button("Réessayer la lecture des avis")).toBeEnabled();
      expect(request.mock.calls.map(([, options]) => options.method)).toEqual(["GET", "DELETE"]);
    }
  });

  it("does not repeat a saved review if its follow-up read fails", async () => {
    let hasSaved = false;
    let allowRead = false;
    let finishSave!: (r: Response) => void;
    const pendingSave = new Promise<Response>(resolve => { finishSave = resolve; });
    const request = vi.fn(async (_url: string, options: RequestInit) => {
      if (options.method === "PUT") {
        hasSaved = true;
        return pendingSave;
      }
      return !hasSaved ? Response.json([]) : allowRead ? Response.json([saved]) : unavailable();
    });
    vi.stubGlobal("fetch", request);
    await mount();
    await shown("Écrire un avis");
    const form = host.querySelector("form")!;
    draft(form);
    await act(async () => {
      submit(form);
      submit(form);
    });
    expect(request.mock.calls.filter(([, options]) => options.method === "PUT")).toHaveLength(1);
    await act(async () => finishSave(Response.json({ id: saved.id })));
    await shown("Avis enregistré");
    await shown("Impossible d’actualiser les avis");
    expect(button("Enregistrer mon avis")).toBeDisabled();
    allowRead = true;
    await act(async () => button("Réessayer la lecture des avis")!.click());
    await shown("Modifier mon avis");
    expect(host.querySelector("[role='alert']")).toBeNull();
    expect(button("Enregistrer mon avis")).toBeEnabled();
    expect(request.mock.calls.filter(([, options]) => options.method === "PUT")).toEqual([
      [reviewFor(viewer), expect.objectContaining({
        credentials: "same-origin", body: JSON.stringify({ rating: saved.rating, body: saved.body }),
      })],
    ]);
  });

  it.each([false, true])("confirms the saved merchant reply without replay, even when its first read fails (%s)", async failRead => {
    const reply = "Merci de votre visite";
    let posted = false;
    let blockedRead = failRead;
    const request = vi.fn(async (_url: string, options: RequestInit) => {
      if (options.method === "PUT") { posted = true; return unavailable(); }
      return posted && blockedRead ? unavailable() : Response.json([{ ...saved, mine: false, owner_reply: posted ? reply : null }]);
    });
    vi.stubGlobal("fetch", request);
    await mount(false, true);
    await shown("Publier la réponse");
    const form = host.querySelector("form")!;
    form.querySelector("textarea")!.value = ` ${reply} `;
    draft(form, ` ${reply} `);
    await act(async () => { submit(form); });
    if (failRead) {
      await shown("Impossible de vérifier si votre réponse a été publiée.");
      expect(button("Publier la réponse")).toBeDisabled();
      expect(form.querySelector("textarea")).toHaveValue(` ${reply} `);
      expect(host).not.toHaveTextContent("Réponse publiée");
      await act(async () => { submit(form); });
      expect(request.mock.calls.filter(([, options]) => options.method === "PUT")).toHaveLength(1);
      blockedRead = false;
      await act(async () => button("Réessayer la lecture des avis")!.click());
    }
    await shown("Réponse publiée");
    await shown("Réponse du commerce · " + reply);
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      [reviewFor(viewer), "GET"], [replyFor(saved.id), "PUT"], [reviewFor(viewer), "GET"],
      ...(failRead ? [[reviewFor(viewer), "GET"]] : []),
    ]);
  });

  it("never confirms a merchant reply because the same text was published on a different review", async () => {
    const reply = "Merci de votre visite";
    const otherReview = { ...saved, id: "0338ccbf-ebaa-42de-8630-bbc39b4f9eba", mine: false, owner_reply: reply };
    const request = vi.fn(async (_url: string, options: RequestInit) => options.method === "PUT"
      ? unavailable() : Response.json([{ ...saved, mine: false }, otherReview]));
    vi.stubGlobal("fetch", request);
    await mount(false, true);
    await shown("Publier la réponse");
    const form = host.querySelector("form")!;
    draft(form, reply);
    await act(async () => { submit(form); });
    await shown("La modification de l’avis n’a pas été confirmée.");
    expect(host).not.toHaveTextContent("Réponse publiée");
    expect(button("Publier la réponse")).toBeEnabled();
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      [reviewFor(viewer), "GET"], [replyFor(saved.id), "PUT"], [reviewFor(viewer), "GET"],
    ]);
  });

  it.each([
    { status: 403, message: "Accès refusé" },
    { status: 409, message: "Session modifiée" },
  ])("honors a definitive $status without another call for that owner", async ({ status, message }) => {
    const request = vi.fn(async (_url: string, options: RequestInit) => options.method === "PUT"
      ? Response.json({ error: message }, { status }) : Response.json([{ ...saved, mine: false }]));
    vi.stubGlobal("fetch", request);
    await mount(false, true);
    await shown("Publier la réponse");
    const form = host.querySelector("form")!;
    draft(form, "Merci de votre visite");
    await act(async () => { submit(form); });
    await shown(message);
    expect(host).not.toHaveTextContent("Réponse publiée");
    const action = button("Publier la réponse");
    if (status === 409) expect(action).toBeDisabled();
    else expect(action).toBeEnabled();
    expect(request.mock.calls.map(([url, options]) => [url, options.method])).toEqual([
      [reviewFor(viewer), "GET"], [replyFor(saved.id), "PUT"],
    ]);
  });

  it("does not confirm a failed merchant reply or send it again automatically", async () => {
    const reply = "Merci de votre visite";
    let accepted = false;
    let recorded = false;
    const request = vi.fn(async (_url: string, options: RequestInit) => {
      if (options.method === "PUT") {
        if (!accepted) return unavailable();
        recorded = true;
        return new Response(null, { status: 204 });
      }
      return Response.json([{ ...saved, mine: false, owner_reply: recorded ? reply : null }]);
    });
    vi.stubGlobal("fetch", request);
    await mount(false, true);
    await shown("Publier la réponse");
    const form = host.querySelector("form")!;
    draft(form, reply);
    await act(async () => { submit(form); });
    await shown("La modification de l’avis n’a pas été confirmée.");
    expect(host).not.toHaveTextContent("Réponse publiée");
    expect(button("Publier la réponse")).toBeEnabled();
    expect(request.mock.calls.filter(([, options]) => options.method === "PUT")).toHaveLength(1);

    accepted = true;
    await act(async () => { submit(form); });
    await shown("Réponse publiée");
    await shown("Réponse du commerce · " + reply);
    expect(request.mock.calls.filter(([, options]) => options.method === "PUT")).toEqual(
      Array.from({ length: 2 }, () => [
        replyFor(saved.id),
        expect.objectContaining({ body: JSON.stringify({ body: reply }) }),
      ]),
    );
  });
});
