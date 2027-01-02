import { notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedWaitlistAvailability from "@/components/account/OwnedWaitlistAvailability";
import { ownedListingWaitlistUrl } from "@/lib/ownedRoutes";
import OwnedWorkspace from "@/pages/OwnedWorkspace";

vi.mock("@/components/BottomNav", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedGallery", () => ({ default: () => null }));
vi.mock("@/components/account/OwnedReviews", () => ({ default: () => null }));

const api = "/api/v1/browser/";
const place = "1944a6d1-a00d-49b9-84b0-c480074e3f26";
const endpoint = api + "places/" + place;
const guest = { id: "d9c48b2f-e28d-4d89-aa06-725a2e3f966c", handle: "qa-guest", roles: ["user"] };
const receiptId = "1756a3d2-f75c-4dad-9d9f-61baab34da84";
const receipt = () => Response.json({ id: receiptId, status: "pending" }, { status: 201 });
const exactStatusPath = endpoint + "/waitlist/" + receiptId + "?account=" + guest.id;
const currentStatusPath = endpoint + "/waitlist/current?account=" + guest.id;
let root: Root;
let host: HTMLDivElement;
let cache: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  sessionStorage.clear();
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

async function mount(
  respond: () => Response | Promise<Response>,
  enabled: unknown = true,
  readStatus: (options: RequestInit) => Response | Promise<Response> =
    () => Response.json({ error: "Service de recette indisponible" }, { status: 404 }),
  url = "/compte?fiche=" + place,
  cancellation?: { available?: boolean; change?: () => Response | Promise<Response> },
  readCurrent?: () => Response | Promise<Response>,
) {
  const post = vi.fn(async (_options: RequestInit) => respond());
  const patch = vi.fn(async (_options: RequestInit) => cancellation?.change?.() ?? Response.json({ id: receiptId, status: "cancelled" }));
  const fetch = vi.fn(async (url: string, options: RequestInit) => {
    if (url === api + "me") return Response.json({
      ...guest,
      ...(cancellation?.available && { own_waitlist_cancellation_available: true }),
      ...(readCurrent && { own_waitlist_current_available: true }),
    });
    if (url.split("?")[0] === api + "me/publication-terms") return Response.json({ version: "qa", accepted: true });
    if (url === endpoint) return Response.json({ id: place, name: "Café de recette", city: "Montréal" });
    if (url === endpoint + "/guest-settings") return Response.json({ waitlist: typeof enabled === "function" ? enabled() : enabled });
    if (url === endpoint + "/posts") return Response.json([]);
    if (url.split("?")[0] === endpoint + "/waitlist" && options.method === "POST") return post(options);
    if (url === exactStatusPath && options.method === "GET") return readStatus(options);
    if (url === currentStatusPath && options.method === "GET" && readCurrent) return readCurrent();
    if (url === exactStatusPath && options.method === "PATCH") return patch(options);
    if (url.startsWith(api + "places?")) return Response.json([]);
    throw new Error("Requête de recette inattendue");
  });
  vi.stubGlobal("fetch", fetch);
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[url]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OwnedWorkspace />
    </MemoryRouter>
  </QueryClientProvider>));
  return { post, fetch, patch };
}

const button = () => [...host.querySelectorAll("button")].find(b => b.textContent === "Joindre la liste d’attente");
const verifyStatus = () => [...host.querySelectorAll("button")].find(b => b.textContent === "Vérifier l’état de ma demande");
const prepareAnother = () => [...host.querySelectorAll("button")].find(b => b.textContent === "J’ai vérifié, préparer un nouvel envoi");

const prepareCompleted = () => [...host.querySelectorAll("button")].find(b => b.textContent === "Préparer une nouvelle demande");
const startCancel = () => [...host.querySelectorAll("button")].find(b => b.textContent === "Annuler ma demande");
const confirmCancel = () => [...host.querySelectorAll("button")].find(b => b.textContent === "Confirmer l’annulation");

function fill(name: string, people: number) {
  const form = button()!.closest("form")!;
  const nameField = form.querySelector<HTMLInputElement>('[name="name"]')!;
  nameField.value = name;
  const NativeFormData = globalThis.FormData;
  vi.stubGlobal("FormData", class WaitlistFormData extends NativeFormData {
    constructor(element?: HTMLFormElement) {
      super(element);
      if (element === form) {
        this.set("name", name);
        this.set("people", String(people));
      }
    }
  });
  return () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

async function closeWorkspace() {
  await act(async () => root.render(null));
  cache.clear();
}

async function joinWaitlist() {
  await vi.waitFor(() => expect(button()).toBeEnabled());
  await act(async () => { fill("Nom privé de recette", 4)(); });
  await vi.waitFor(() => expect(verifyStatus()).toBeEnabled());
}

function storedWaitlistValues() {
  return Object.keys(sessionStorage).filter(key => key.startsWith("qmaps:waitlist-receipt:"))
    .map(key => sessionStorage.getItem(key));
}

describe("QMAPS browser waitlist request confirmation", () => {
  it("applies the 80-point name limit without cutting a name in UTF-16", async () => {
    const { post } = await mount(receipt);
    await vi.waitFor(() => expect(button()).toBeEnabled());
    const name = "𠮷".repeat(80);
    const input = host.querySelector<HTMLInputElement>('input[name="name"]')!;
    await act(async () => { fill(name + "𠮷", 2)(); });
    expect(post).not.toHaveBeenCalled();
    await act(async () => { fill(name, 2)(); });
    expect(post).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(post.mock.calls[0][0].body))).toEqual({ name, party_size: 2 });
    expect(input.maxLength).toBeGreaterThanOrEqual(name.length);
    expect(host).toHaveTextContent("Demande reçue pour 2 personnes.");
  });
  it("sends one request even on a repeated submit and stops offering another after confirmation", async () => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const { post } = await mount(() => pending);
    await vi.waitFor(() => expect(button()).toBeEnabled());
    const submit = fill(" Accueil recette ", 4);
    await act(async () => { submit(); submit(); });
    expect(post).toHaveBeenCalledTimes(1);

    await act(async () => finish(receipt()));
    await vi.waitFor(() => expect(host).toHaveTextContent("Demande reçue pour 4 personnes."));
    expect(button()).toBeUndefined();
    expect(post.mock.calls[0][0].body).toBe(JSON.stringify({ name: "Accueil recette", party_size: 4 }));
  });

  it.each([
    ["incomplete receipt", () => Response.json({ status: "pending" }, { status: 201 })],
    ["cancellation code", () => Response.json({ error: "Indisponible", code: "waitlist_cancellation_not_attempted" }, { status: 503 })],
    ["invalid signup status", () => Response.json({ error: "Indisponible", code: "waitlist_signup_not_attempted" }, { status: 500 })],
    ["unavailable receipt", () => Response.json({ error: "Service indisponible" }, { status: 503 })],
    ["lost response", () => Promise.reject(new TypeError("Recette réseau"))],
  ])("retains the draft and prevents accidental resend after %s", async (_condition, unknownOutcome) => {
    let deliveries = 0;
    const { post } = await mount(() => ++deliveries === 1 ? unknownOutcome() : receipt());
    await vi.waitFor(() => expect(button()).toBeEnabled());
    const submit = fill("Accueil recette", 2);
    await act(async () => { submit(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("La demande n’a pas été confirmée."));
    await act(async () => { submit(); });
    expect(post).toHaveBeenCalledTimes(1);
    expect(host).toHaveTextContent("Vérifiez auprès du commerce avant de la renvoyer.");
    expect(host).not.toHaveTextContent("Demande reçue");
    expect(host.querySelector('input[name="name"]')).toHaveValue("Accueil recette");
    expect(button()).toBeDisabled();
    await act(async () => { prepareAnother()!.click(); });
    expect(button()).toBeEnabled();
    expect(host.querySelector('input[name="name"]')).toHaveValue("Accueil recette");
    expect(post).toHaveBeenCalledTimes(1);
    await act(async () => { submit(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Demande reçue pour 2 personnes."));
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("keeps the draft for a manual retry only on a confirmed signup interruption", async () => {
    let ready = false;
    const current = vi.fn(() => Response.json({ request: null }));
    const { post } = await mount(() => ready ? receipt() : Response.json({
      error: "Indisponible", code: "waitlist_signup_not_attempted",
    }, { status: 503 }), true, undefined, undefined, undefined, current);
    await vi.waitFor(() => expect(button()).toBeEnabled());
    const reads = current.mock.calls.length;
    const submit = fill("Accueil recette", 2);
    await act(async () => { submit(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("La demande n’a pas été envoyée. Vous pouvez réessayer."));
    expect(button()).toBeEnabled();
    expect(host.querySelector('input[name="name"]')).toHaveValue("Accueil recette");
    expect(current).toHaveBeenCalledTimes(reads);
    expect(post).toHaveBeenCalledTimes(1);
    ready = true;
    await act(async () => { submit(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Demande reçue pour 2 personnes."));
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("requires fresh confirmation after a confirmed cancellation interruption", async () => {
    let ready = false;
    const { post, patch, fetch } = await mount(receipt, true, undefined, undefined, {
      available: true, change: () => ready ? Response.json({ id: receiptId, status: "cancelled" }) :
        Response.json({ error: "Indisponible", code: "waitlist_cancellation_not_attempted" }, { status: 503 }),
    });
    await joinWaitlist();
    await act(async () => startCancel()!.click());
    await act(async () => confirmCancel()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("L’annulation n’a pas été envoyée. Vous pouvez réessayer."));
    expect(confirmCancel()).toBeUndefined();
    expect(startCancel()).toBeEnabled();
    ready = true;
    await act(async () => startCancel()!.click());
    expect(patch).toHaveBeenCalledTimes(1);
    await act(async () => confirmCancel()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : annulée."));
    expect(post).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls.filter(([url]) => url === exactStatusPath).map(([, init]) => init.method)).toEqual(["PATCH", "PATCH"]);
  });

  it("recovers the active request after a lost signup receipt without resending the form", async () => {
    let committed = false;
    const { fetch, post } = await mount(() => {
      committed = true;
      return Promise.reject(new TypeError("Recette réseau"));
    }, true, undefined, undefined, undefined, () => Response.json({
      request: committed ? { id: receiptId, status: "pending" } : null,
    }));
    await vi.waitFor(() => expect(button()).toBeEnabled());
    await act(async () => { fill("Nom privé de recette", 4)(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : en attente."));
    expect(post).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls.filter(([url]) => url === currentStatusPath)).toHaveLength(2);
    expect(button()).toBeUndefined();
    expect(host).not.toHaveTextContent("Nom privé de recette");
    expect(storedWaitlistValues()).toEqual([receiptId]);
  });

  it("does not open a new write when the active read fails and requires an explicit submission after a null read", async () => {
    let reads = 0;
    const { post } = await mount(() => Promise.reject(new TypeError("Recette réseau")), true, undefined,
      undefined, undefined, () => ++reads === 2 ? Response.json({ request: { id: receiptId, status: "completed" } })
        : Response.json({ request: null }));
    await vi.waitFor(() => expect(button()).toBeEnabled());
    const resend = fill("Accueil recette", 3);
    await act(async () => resend());
    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier si une demande est déjà active."));
    expect(button()).toBeDisabled();
    expect(prepareAnother()).toBeUndefined();
    await act(async () => resend());
    expect(post).toHaveBeenCalledTimes(1);

    const recheck = [...host.querySelectorAll("button")].find(b => b.textContent === "Vérifier ma liste d’attente");
    expect(recheck).toBeEnabled();
    await act(async () => recheck!.click());
    await vi.waitFor(() => expect(prepareAnother()).toBeEnabled());
    expect(button()).toBeDisabled();
    expect(post).toHaveBeenCalledTimes(1);
    await act(async () => prepareAnother()!.click());
    expect(button()).toBeEnabled();
    expect(post).toHaveBeenCalledTimes(1);
    await act(async () => resend());
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("keeps an in-flight signup when the active-read capability refreshes", async () => {
    let finish!: (response: Response) => void;
    let writeSignal: AbortSignal | undefined;
    const fetch = vi.fn(async (url: string, options: RequestInit) => {
      if (url.endsWith("/guest-settings")) return Response.json({ waitlist: true });
      if (url === currentStatusPath && options.method === "GET") return Response.json({ request: null });
      if (url === endpoint + "/waitlist?account=" + guest.id && options.method === "POST") {
        writeSignal = options.signal;
        return new Promise<Response>(resolve => { finish = resolve; });
      }
      throw new Error("Requête de recette inattendue");
    });
    vi.stubGlobal("fetch", fetch);
    const render = (currentAvailable: boolean) => act(async () => root.render(<QueryClientProvider client={cache}>
      <OwnedWaitlistAvailability place={place} viewer={guest.id} currentAvailable={currentAvailable} />
    </QueryClientProvider>));
    await render(true);
    await vi.waitFor(() => expect(button()).toBeEnabled());
    await act(async () => { fill("Accueil recette", 2)(); });
    expect(writeSignal?.aborted).toBe(false);
    await render(false);
    expect(writeSignal?.aborted).toBe(false);
    await act(async () => finish(receipt()));
    await vi.waitFor(() => expect(host).toHaveTextContent("Demande reçue pour 2 personnes."));
    expect(fetch.mock.calls.filter(([, init]) => init.method === "POST")).toHaveLength(1);
  });

  it("finds an existing active request with no stored receipt when arrivals are closed", async () => {
    const active = { id: receiptId, status: "accepted" };
    const { fetch, post } = await mount(receipt, false, undefined, ownedListingWaitlistUrl(place),
      { available: true }, () => Response.json({ request: active }));
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : acceptée."));
    expect(fetch).toHaveBeenCalledWith(currentStatusPath, expect.objectContaining({
      method: "GET", credentials: "same-origin", cache: "no-store", signal: expect.any(AbortSignal),
    }));
    expect(startCancel()).toBeEnabled();
    expect(post).not.toHaveBeenCalled();
  });

  it("recovers a same-account request created in another tab before the duplicate POST", async () => {
    let lookups = 0;
    const { fetch, post } = await mount(() => Response.json({ error: "Une demande est déjà active" }, { status: 409 }),
      true, undefined, undefined, undefined, () => Response.json({
        request: ++lookups === 1 ? null : { id: receiptId, status: "pending" },
      }));
    await vi.waitFor(() => expect(button()).toBeEnabled());
    await act(async () => { fill("Accueil recette", 2)(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : en attente."));
    expect(fetch.mock.calls.filter(([url]) => url === currentStatusPath)).toHaveLength(2);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("reads the exact request and reports subsequent decisions without sending the form again", async () => {
    let status = "accepted";
    const { fetch, post } = await mount(receipt, true, () => Response.json({ id: receiptId, status }));
    await vi.waitFor(() => expect(button()).toBeEnabled());
    await act(async () => { fill("Accueil recette", 2)(); });
    await vi.waitFor(() => expect(verifyStatus()).toBeEnabled());
    expect(host).toHaveTextContent("Dernier état confirmé : en attente.");
    await act(async () => { verifyStatus()!.click(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : acceptée."));
    status = "completed";
    await act(async () => { verifyStatus()!.click(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : terminée."));
    expect(fetch.mock.calls.filter(([url]) => url === exactStatusPath)).toHaveLength(2);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("cancels the exact pending request only after a separate confirmation", async () => {
    const { post, patch, fetch } = await mount(receipt, true, undefined, undefined, { available: true });
    await joinWaitlist();
    expect(startCancel()).toBeEnabled();
    expect(confirmCancel()).toBeUndefined();
    await act(async () => startCancel()!.click());
    expect(confirmCancel()).toBeEnabled();
    expect(patch).not.toHaveBeenCalled();
    await act(async () => { const button = confirmCancel()!; button.click(); button.click(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : annulée."));
    expect(startCancel()).toBeUndefined();
    expect(prepareCompleted()).toBeEnabled();
    expect(patch).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      method: "PATCH", body: JSON.stringify({ from: "pending", to: "cancelled" }),
    }));
    expect(fetch.mock.calls.filter(([url]) => url === exactStatusPath).map(([, init]) => init.method)).toEqual(["PATCH"]);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("can cancel an accepted request after reload with new arrivals closed", async () => {
    const original = await mount(receipt);
    await joinWaitlist();
    await closeWorkspace();
    let confirmStatus!: (reply: Response) => void;
    const status = new Promise<Response>(resolve => { confirmStatus = resolve; });
    const { post, patch, fetch } = await mount(receipt, false, () => status, ownedListingWaitlistUrl(place), { available: true });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith(exactStatusPath, expect.objectContaining({ method: "GET" })));
    expect(startCancel()).toBeUndefined();
    await act(async () => confirmStatus(Response.json({ id: receiptId, status: "accepted" })));
    await vi.waitFor(() => expect(startCancel()).toBeEnabled());
    await act(async () => startCancel()!.click());
    await act(async () => confirmCancel()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : annulée."));
    expect(patch).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      method: "PATCH", body: JSON.stringify({ from: "accepted", to: "cancelled" }),
    }));
    expect(prepareCompleted()).toBeUndefined();
    expect(original.post).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    ["lost response", () => Promise.reject(new TypeError("Réseau perdu"))],
    ["signup code", () => Response.json({ error: "Indisponible", code: "waitlist_signup_not_attempted" }, { status: 503 })],
    ["invalid cancellation status", () => Response.json({ error: "Indisponible", code: "waitlist_cancellation_not_attempted" }, { status: 500 })],
    ["wrong receipt", () => Response.json({ id: place, status: "cancelled" })],
  ])("keeps cancellation read-only after %s and confirms only the exact current state", async (_kind, change) => {
    let status = "pending";
    const { post, patch, fetch } = await mount(receipt, true,
      () => Response.json({ id: receiptId, status }), undefined, { available: true, change });
    await joinWaitlist();
    expect(startCancel()).toBeEnabled();
    await act(async () => startCancel()!.click());
    await act(async () => confirmCancel()!.click());
    await vi.waitFor(() => expect(verifyStatus()).toBeEnabled());
    expect(host).toHaveTextContent("L’annulation n’a pas été confirmée");
    expect(startCancel()).toBeUndefined();
    expect(confirmCancel()).toBeUndefined();
    expect(prepareCompleted()).toBeUndefined();
    expect(patch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls.filter(([url]) => url === exactStatusPath).map(([, init]) => init.method)).toEqual(["PATCH", "GET"]);
    status = "cancelled";
    await act(async () => verifyStatus()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : annulée."));
    expect(host).not.toHaveTextContent("L’annulation n’a pas été confirmée");
    expect(prepareCompleted()).toBeEnabled();
    expect(fetch.mock.calls.filter(([url]) => url === exactStatusPath).map(([, init]) => init.method)).toEqual(["PATCH", "GET", "GET"]);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("keeps the legacy status read but offers no cancellation without the API capability", async () => {
    const { patch, fetch } = await mount(receipt, true, () => Response.json({ id: receiptId, status: "accepted" }));
    await joinWaitlist();
    expect(startCancel()).toBeUndefined();
    await act(async () => verifyStatus()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : acceptée."));
    expect(startCancel()).toBeUndefined();
    expect(patch).not.toHaveBeenCalled();
    expect(fetch.mock.calls.filter(([url]) => url === exactStatusPath).map(([, init]) => init.method)).toEqual(["GET"]);
  });

  it("stops offering cancellation on an API route refusal and retains the read-only status check", async () => {
    const { patch } = await mount(receipt, true, () => Response.json({ id: receiptId, status: "accepted" }), undefined,
      { available: true, change: () => Response.json({ error: "Introuvable" }, { status: 404 }) });
    await joinWaitlist();
    await act(async () => startCancel()!.click());
    await act(async () => confirmCancel()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("L’annulation n’est pas disponible"));
    expect(startCancel()).toBeUndefined();
    await act(async () => verifyStatus()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : acceptée."));
    expect(startCancel()).toBeUndefined();
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it("requires a new explicit confirmation after a definitive stale-state conflict", async () => {
    let decisions = 0;
    const { patch, fetch } = await mount(receipt, true, () => Response.json({ id: receiptId, status: "accepted" }), undefined,
      { available: true, change: () => ++decisions === 1 ? Response.json({ error: "La demande a déjà changé" }, { status: 409 })
        : Response.json({ id: receiptId, status: "cancelled" }) });
    await joinWaitlist();
    await act(async () => startCancel()!.click());
    await act(async () => confirmCancel()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : acceptée."));
    expect(host).toHaveTextContent("La demande a changé.");
    expect(confirmCancel()).toBeUndefined();
    expect(patch).toHaveBeenCalledTimes(1);
    await act(async () => startCancel()!.click());
    await act(async () => confirmCancel()!.click());
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : annulée."));
    expect(patch.mock.calls.map(([init]) => JSON.parse(String(init.body)).from)).toEqual(["pending", "accepted"]);
    expect(fetch.mock.calls.filter(([url]) => url === exactStatusPath).map(([, init]) => init.method)).toEqual(["PATCH", "GET", "PATCH"]);
  });

  it("bounds the exact recovery read after a lost cancellation reply without rearming the write", async () => {
    let readSignal: AbortSignal | null = null;
    const { patch, fetch } = await mount(receipt, true, options => new Promise((_resolve, reject) => {
      readSignal = options.signal ?? null;
      readSignal?.addEventListener("abort", () => reject(readSignal?.reason), { once: true });
    }), undefined, { available: true, change: () => Promise.reject(new TypeError("Réseau perdu")) });
    await joinWaitlist();
    await act(async () => startCancel()!.click());
    vi.useFakeTimers();
    try {
      await act(async () => confirmCancel()!.click());
      expect(host).toHaveTextContent("Vérification…");
      await act(async () => vi.advanceTimersByTimeAsync(8_001));
      expect(readSignal).toHaveProperty("aborted", true);
      expect(host).toHaveTextContent("Impossible de vérifier l’état actuel de cette demande.");
      expect(verifyStatus()).toBeEnabled();
      expect(startCancel()).toBeUndefined();
      expect(patch).toHaveBeenCalledTimes(1);
      expect(fetch.mock.calls.filter(([url]) => url === exactStatusPath).map(([, init]) => init.method)).toEqual(["PATCH", "GET"]);
    } finally { vi.useRealTimers(); }
  });

  it.each([true, false])("restores the exact receipt after reload with arrivals enabled: %s", async open => {
    const first = await mount(receipt);
    await joinWaitlist();
    expect(first.post).toHaveBeenCalledTimes(1);
    await closeWorkspace();

    let finish!: (response: Response) => void;
    const lookup = new Promise<Response>(resolve => { finish = resolve; });
    const { fetch, post } = await mount(receipt, open, () => lookup, ownedListingWaitlistUrl(place));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith(exactStatusPath, expect.objectContaining({
      method: "GET", credentials: "same-origin", cache: "no-store", signal: expect.any(AbortSignal),
    })));
    expect(host).toHaveTextContent("Vérification de votre demande…");
    expect(host).not.toHaveTextContent("Dernier état confirmé");
    expect(host).not.toHaveTextContent("Demande reçue");
    expect(button()).toBeUndefined();
    expect(storedWaitlistValues()).toEqual([receiptId]);
    await act(async () => finish(Response.json({ id: receiptId, status: "accepted" })));
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : acceptée."));
    expect(host).not.toHaveTextContent("pour 4 personnes");
    expect(host).not.toHaveTextContent("Nom privé de recette");
    expect(button()).toBeUndefined();
    expect(post).not.toHaveBeenCalled();
    expect(fetch.mock.calls.filter(([url]) => url === exactStatusPath)).toHaveLength(1);
  });

  it.each([
    ["legacy API", () => Response.json({ error: "Introuvable" }, { status: 404 })],
    ["stale reference", () => Response.json({ error: "Demande de liste d’attente introuvable" }, { status: 404 })],
    ["another account", () => Response.json({ error: "Session modifiée" }, { status: 409 })],
    ["mismatched receipt", () => Response.json({ id: place, status: "completed" })],
  ])("keeps the restored form closed when the exact lookup cannot confirm it (%s)", async (_kind, failed) => {
    const first = await mount(receipt);
    await joinWaitlist();
    await closeWorkspace();
    let reads = 0;
    let finish!: (response: Response) => void;
    const lookup = new Promise<Response>(resolve => { finish = resolve; });
    const { post, fetch } = await mount(receipt, true, () => ++reads === 1 ? lookup
      : Response.json({ id: receiptId, status: "completed" }));
    await vi.waitFor(() => expect(fetch.mock.calls.filter(([url]) => url === exactStatusPath)).toHaveLength(1));
    await act(async () => finish(failed()));
    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier l’état actuel de cette demande."));
    expect(host).not.toHaveTextContent("Dernier état confirmé");
    expect(host).not.toHaveTextContent("Demande reçue");
    expect(prepareCompleted()).toBeUndefined();
    expect(button()).toBeUndefined();
    expect(storedWaitlistValues()).toEqual([receiptId]);
    await act(async () => verifyStatus()!.click());
    await vi.waitFor(() => expect(prepareCompleted()).toBeEnabled());
    expect(post).not.toHaveBeenCalled();
    expect(fetch.mock.calls.filter(([url]) => url === exactStatusPath)).toHaveLength(2);
    expect(first.post).toHaveBeenCalledTimes(1);

    await act(async () => prepareCompleted()!.click());
    expect(storedWaitlistValues()).toEqual([]);
    expect(button()).toBeEnabled();
    await closeWorkspace();
    const ready = await mount(receipt);
    await vi.waitFor(() => expect(button()).toBeEnabled());
    expect(ready.fetch.mock.calls.filter(([url]) => url === exactStatusPath)).toHaveLength(0);
    expect(ready.post).not.toHaveBeenCalled();
  });

  it.each([
    [place, "3ab4807d-f343-4d59-8a31-8f3403ba468d"],
    ["86fb29f4-e870-4ee8-b4f3-c999202e3af1", guest.id],
  ])("reads no stored receipt for a different listing/account (%s, %s)", async (nextPlace, nextViewer) => {
    const first = await mount(receipt);
    await joinWaitlist();
    await closeWorkspace();
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith("/guest-settings")) return Response.json({ waitlist: true });
      throw new Error("Unexpected receipt lookup outside its account and listing");
    });
    vi.stubGlobal("fetch", fetch);
    await act(async () => root.render(<QueryClientProvider client={cache}>
      <OwnedWaitlistAvailability place={nextPlace} viewer={nextViewer} />
    </QueryClientProvider>));
    await vi.waitFor(() => expect(button()).toBeEnabled());
    expect(host).not.toHaveTextContent("Dernier état confirmé");
    expect(verifyStatus()).toBeUndefined();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([api + "places/" + nextPlace + "/guest-settings"]);
    expect(storedWaitlistValues()).toEqual([receiptId]);
    expect(first.post).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["declined", "refusée"],
    ["cancelled", "annulée"],
    ["completed", "terminée"],
  ])("allows only an explicit fresh submission after confirmed %s", async (terminal, label) => {
    const nextId = "7834792a-9f1a-4666-ae59-4b6704649519";
    let deliveries = 0;
    let status = "accepted";
    const { post } = await mount(() => ++deliveries === 1 ? receipt() :
      Response.json({ id: nextId, status: "pending" }, { status: 201 }),
    true, () => Response.json({ id: receiptId, status }));
    await vi.waitFor(() => expect(button()).toBeEnabled());
    await act(async () => { fill("Premier accueil", 3)(); });
    await vi.waitFor(() => expect(verifyStatus()).toBeEnabled());
    expect(prepareCompleted()).toBeUndefined();
    await act(async () => { verifyStatus()!.click(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : acceptée."));
    expect(prepareCompleted()).toBeUndefined();

    status = terminal;
    await act(async () => { verifyStatus()!.click(); });
    await vi.waitFor(() => expect(host).toHaveTextContent(`Dernier état confirmé : ${label}.`));
    expect(prepareCompleted()).toBeEnabled();
    expect(button()).toBeUndefined();
    await act(async () => { prepareCompleted()!.click(); });
    expect(button()).toBeEnabled();
    expect(host.querySelector('input[name="name"]')).toHaveValue("");
    expect(host.querySelector('input[name="people"]')).toHaveValue(2);
    expect(post).toHaveBeenCalledTimes(1);

    await act(async () => { fill("Nouvel accueil", 4)(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Demande reçue pour 4 personnes."));
    expect(prepareCompleted()).toBeUndefined();
    expect(post.mock.calls.map(([options]) => JSON.parse(String(options.body)))).toEqual([
      { name: "Premier accueil", party_size: 3 }, { name: "Nouvel accueil", party_size: 4 },
    ]);
  });

  it("recovers a newer active request created in another tab after a terminal receipt, even when arrivals are closed", async () => {
    const first = await mount(receipt);
    await joinWaitlist();
    await closeWorkspace();

    const nextId = "7834792a-9f1a-4666-ae59-4b6704649519";
    const { fetch, post } = await mount(receipt, false,
      () => Response.json({ id: receiptId, status: "completed" }),
      ownedListingWaitlistUrl(place), undefined,
      () => Response.json({ request: { id: nextId, status: "accepted" } }));

    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : acceptée."));
    expect(host).not.toHaveTextContent("Dernier état confirmé : terminée.");
    expect(button()).toBeUndefined();
    expect(storedWaitlistValues()).toEqual([nextId]);
    expect(fetch).toHaveBeenCalledWith(currentStatusPath, expect.objectContaining({
      method: "GET", credentials: "same-origin", cache: "no-store", signal: expect.any(AbortSignal),
    }));
    expect(fetch.mock.calls.filter(([url]) => url === currentStatusPath)).toHaveLength(1);
    expect(post).not.toHaveBeenCalled();
    expect(first.post).toHaveBeenCalledTimes(1);
  });

  it("preserves a terminal receipt after a null active lookup and rechecks before clearing it", async () => {
    const first = await mount(receipt);
    await joinWaitlist();
    await closeWorkspace();

    const { fetch, post } = await mount(receipt, true,
      () => Response.json({ id: receiptId, status: "completed" }),
      undefined, undefined,
      () => Response.json({ request: null }));

    await vi.waitFor(() => expect(prepareCompleted()).toBeEnabled());
    expect(host).toHaveTextContent("Dernier état confirmé : terminée.");
    expect(storedWaitlistValues()).toEqual([receiptId]);
    expect(fetch.mock.calls.filter(([url]) => url === currentStatusPath)).toHaveLength(1);

    await act(async () => { prepareCompleted()!.click(); });
    await vi.waitFor(() => expect(button()).toBeEnabled());
    expect(host).not.toHaveTextContent("Dernier état confirmé : terminée.");
    expect(storedWaitlistValues()).toEqual([]);
    expect(fetch.mock.calls.filter(([url]) => url === currentStatusPath)).toHaveLength(2);
    expect(post).not.toHaveBeenCalled();
    expect(first.post).toHaveBeenCalledTimes(1);
  });

  it("keeps the terminal receipt on active-lookup failure and recovers it on explicit retry", async () => {
    const first = await mount(receipt);
    await joinWaitlist();
    await closeWorkspace();

    const nextId = "7834792a-9f1a-4666-ae59-4b6704649519";
    let reads = 0;
    const { fetch, post } = await mount(receipt, false,
      () => Response.json({ id: receiptId, status: "completed" }),
      ownedListingWaitlistUrl(place), undefined,
      () => ++reads === 1
        ? Response.json({ error: "Service temporairement indisponible" }, { status: 503 })
        : Response.json({ request: { id: nextId, status: "pending" } }));

    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier si une demande est déjà active."));
    expect(host).toHaveTextContent("Dernier état confirmé : terminée.");
    expect(storedWaitlistValues()).toEqual([receiptId]);
    const retry = [...host.querySelectorAll("button")].find(b => b.textContent === "Vérifier ma liste d’attente");
    expect(retry).toBeEnabled();

    await act(async () => { retry!.click(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : en attente."));
    expect(storedWaitlistValues()).toEqual([nextId]);
    expect(host).not.toHaveTextContent("terminée.");
    expect(fetch.mock.calls.filter(([url]) => url === currentStatusPath)).toHaveLength(2);
    expect(post).not.toHaveBeenCalled();
    expect(first.post).toHaveBeenCalledTimes(1);
  });

  it.each(["account", "listing", "unmount"] as const)("aborts a delayed active-receipt lookup after %s changes", async change => {
    const first = await mount(receipt);
    await joinWaitlist();
    await closeWorkspace();

    const nextViewer = "dfcfee92-79ba-4daf-b947-bda3e3268169";
    const nextPlace = "86fb29f4-e870-4ee8-b4f3-c999202e3af1";
    const nextId = "7834792a-9f1a-4666-ae59-4b6704649519";
    const oldCurrentPath = currentStatusPath;
    let finish!: (response: Response) => void;
    let readSignal: AbortSignal | undefined;
    const fetch = vi.fn(async (url: string, options: RequestInit) => {
      if (url.endsWith("/guest-settings")) return Response.json({ waitlist: false });
      if (url === exactStatusPath && options.method === "GET")
        return Response.json({ id: receiptId, status: "completed" });
      if (url === oldCurrentPath && options.method === "GET") {
        readSignal = options.signal;
        return new Promise<Response>(resolve => { finish = resolve; });
      }
      if (url.includes("/waitlist/current?") && options.method === "GET")
        return Response.json({ request: null });
      throw new Error("Requête de recette inattendue");
    });
    vi.stubGlobal("fetch", fetch);

    const render = (listing: string, viewer: string) => act(async () => root.render(
      <QueryClientProvider client={cache}>
        <OwnedWaitlistAvailability place={listing} viewer={viewer} currentAvailable />
      </QueryClientProvider>,
    ));
    await render(place, guest.id);
    await vi.waitFor(() => expect(readSignal).toBeDefined());

    if (change === "account") await render(place, nextViewer);
    else if (change === "listing") await render(nextPlace, guest.id);
    else await act(async () => root.render(null));

    expect(readSignal?.aborted).toBe(true);
    await act(async () => finish(Response.json({ request: { id: nextId, status: "accepted" } })));
    expect(storedWaitlistValues()).toEqual([receiptId]);
    expect(host).not.toHaveTextContent("Dernier état confirmé : acceptée.");
    expect(first.post).toHaveBeenCalledTimes(1);
  });

  it("blocks a new request while the earlier terminal status is being checked again", async () => {
    let reads = 0;
    let finish!: (response: Response) => void;
    const nextRead = new Promise<Response>(resolve => { finish = resolve; });
    const { post } = await mount(receipt, true, () => ++reads === 1
      ? Response.json({ id: receiptId, status: "completed" })
      : nextRead);
    await vi.waitFor(() => expect(button()).toBeEnabled());
    await act(async () => { fill("Accueil recette", 2)(); });
    await vi.waitFor(() => expect(verifyStatus()).toBeEnabled());
    await act(async () => { verifyStatus()!.click(); });
    await vi.waitFor(() => expect(prepareCompleted()).toBeEnabled());
    await act(async () => { verifyStatus()!.click(); });
    expect(prepareCompleted()).toBeDisabled();
    await act(async () => finish(Response.json({ id: place, status: "completed" })));
    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier l’état actuel de cette demande."));
    expect(prepareCompleted()).toBeUndefined();
    expect(button()).toBeUndefined();
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["unavailable route", () => Response.json({ error: "Introuvable" }, { status: 404 })],
    ["wrong receipt", () => Response.json({ id: place, status: "accepted" })],
    ["unexpected status", () => Response.json({ id: receiptId, status: "ready" })],
  ])("keeps the receipt but does not confirm a state after %s", async (_label, response) => {
    let reads = 0;
    const { post } = await mount(receipt, true, () => ++reads === 1 ? response() : Response.json({ id: receiptId, status: "declined" }));
    await vi.waitFor(() => expect(button()).toBeEnabled());
    await act(async () => { fill("Accueil recette", 2)(); });
    await vi.waitFor(() => expect(verifyStatus()).toBeEnabled());
    await act(async () => { verifyStatus()!.click(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Impossible de vérifier l’état actuel de cette demande."));
    expect(host).toHaveTextContent("Demande reçue pour 2 personnes.");
    expect(host).not.toHaveTextContent("Dernier état confirmé");
    expect(button()).toBeUndefined();
    await act(async () => { verifyStatus()!.click(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : refusée."));
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("keeps a confirmed request readable after the merchant closes new arrivals", async () => {
    let open = true;
    const { post, fetch } = await mount(receipt, () => open,
      () => Response.json({ id: receiptId, status: "completed" }), ownedListingWaitlistUrl(place));
    await vi.waitFor(() => expect(button()).toBeEnabled());
    await act(async () => { fill("Accueil recette", 2)(); });
    await vi.waitFor(() => expect(verifyStatus()).toBeEnabled());
    open = false;
    await act(async () => {
      await cache.invalidateQueries({ queryKey: ["qmaps-owned-waitlist-availability", "account", guest.id, place], exact: true });
    });
    // The existing receipt hides the join button even before React renders the merchant's closure.
    await vi.waitFor(() => expect(host).toHaveTextContent("Ce commerce ne propose pas de liste d’attente en ce moment."));
    expect(verifyStatus()).toBeEnabled();
    expect(button()).toBeUndefined();
    await act(async () => { verifyStatus()!.click(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Dernier état confirmé : terminée."));
    expect(prepareCompleted()).toBeUndefined();
    expect(fetch.mock.calls.filter(([url]) => url === exactStatusPath).map(([, options]) => options.method)).toEqual(["GET"]);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("aborts a delayed receipt read when the account changes and never shows it to the new viewer", async () => {
    const newViewer = "dfcfee92-79ba-4daf-b947-bda3e3268169";
    let finish!: (response: Response) => void;
    let readSignal: AbortSignal | undefined;
    const fetch = vi.fn(async (url: string, options: RequestInit) => {
      if (url.endsWith("/guest-settings")) return Response.json({ waitlist: true });
      if (url === endpoint + "/waitlist?account=" + guest.id && options.method === "POST") return receipt();
      if (url === exactStatusPath && options.method === "GET") {
        readSignal = options.signal;
        return new Promise<Response>(resolve => { finish = resolve; });
      }
      throw new Error("Requête de recette inattendue");
    });
    vi.stubGlobal("fetch", fetch);
    const render = (viewer: string) => act(async () => root.render(<QueryClientProvider client={cache}>
      <OwnedWaitlistAvailability place={place} viewer={viewer} />
    </QueryClientProvider>));
    await render(guest.id);
    await vi.waitFor(() => expect(button()).toBeEnabled());
    await act(async () => { fill("Accueil recette", 2)(); });
    await vi.waitFor(() => expect(verifyStatus()).toBeEnabled());
    await act(async () => { verifyStatus()!.click(); });
    expect(readSignal?.aborted).toBe(false);
    await render(newViewer);
    expect(readSignal?.aborted).toBe(true);
    await act(async () => { finish(Response.json({ id: receiptId, status: "accepted" })); });
    await vi.waitFor(() => expect(button()).toBeEnabled());
    expect(host).not.toHaveTextContent("Dernier état confirmé");
    expect(fetch.mock.calls.filter(([url]) => url === exactStatusPath)).toHaveLength(1);
  });

  it("lets the client correct and submit after a definitive validation refusal", async () => {
    let deliveries = 0;
    const { post } = await mount(() => ++deliveries === 1
      ? Response.json({ error: "Nombre de personnes invalide" }, { status: 400 }) : receipt());
    await vi.waitFor(() => expect(button()).toBeEnabled());
    await act(async () => { fill("Accueil recette", 2)(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("La demande n’a pas été acceptée."));
    expect(prepareAnother()).toBeUndefined();
    expect(button()).toBeEnabled();
    const retry = fill("Accueil recette corrigé", 3);
    await act(async () => { retry(); });
    await vi.waitFor(() => expect(host).toHaveTextContent("Demande reçue pour 3 personnes."));
    expect(post.mock.calls.map(([options]) => JSON.parse(String(options.body)))).toEqual([
      { name: "Accueil recette", party_size: 2 }, { name: "Accueil recette corrigé", party_size: 3 },
    ]);
  });

  it.each([
    ["another account", place, "3ab4807d-f343-4d59-8a31-8f3403ba468d"],
    ["another listing", "86fb29f4-e870-4ee8-b4f3-c999202e3af1", guest.id],
  ])("does not carry uncertain submissions or their drafts to %s", async (_scope, nextPlace, nextViewer) => {
    const post = vi.fn(() => Response.json({ error: "Service indisponible" }, { status: 503 }));
    vi.stubGlobal("fetch", vi.fn(async (url: string, options: RequestInit) => {
      if (url.endsWith("/guest-settings")) return Response.json({ waitlist: true });
      if (url === endpoint + "/waitlist?account=" + guest.id && options.method === "POST") return post();
      throw new Error("Requête de recette inattendue");
    }));
    const render = (id: string, viewer: string) => act(async () => root.render(<QueryClientProvider client={cache}>
      <OwnedWaitlistAvailability place={id} viewer={viewer} />
    </QueryClientProvider>));
    await render(place, guest.id);
    await vi.waitFor(() => expect(button()).toBeEnabled());
    await act(async () => { fill("Accueil recette", 3)(); });
    await vi.waitFor(() => expect(prepareAnother()).toBeEnabled());
    await render(nextPlace, nextViewer);
    await vi.waitFor(() => expect(button()).toBeEnabled());
    expect(prepareAnother()).toBeUndefined();
    expect(host.querySelector('input[name="name"]')).toHaveValue("");
    expect(host.querySelector('input[name="people"]')).toHaveValue(2);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("does not expose waitlist input when service availability is not explicitly true", async () => {
    const { fetch, post } = await mount(receipt, "false");
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledWith(endpoint + "/guest-settings", expect.anything()));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    expect(button()).toBeUndefined();
    expect(post).not.toHaveBeenCalled();
  });
});
