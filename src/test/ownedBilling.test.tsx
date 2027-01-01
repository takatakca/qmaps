import { focusManager, notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnedBilling from "@/components/account/OwnedBilling";
import { openStripeBilling, ownedBillingReturn, verifiedStripeSessionUrl } from "@/lib/ownedBilling";
import { ownedListingManageUrl } from "@/lib/ownedRoutes";

// Any accidental dependency on Classic authentication or its SDK fails this journey.
vi.mock("@/integrations/supabase/client", () => { throw new Error("Classic client imported by independent billing"); });
vi.mock("@supabase/supabase-js", () => { throw new Error("Supabase SDK imported by independent billing"); });
vi.mock("@/lib/ownedBilling", async original => ({
  ...await original<typeof import("@/lib/ownedBilling")>(), openStripeBilling: vi.fn(),
}));

const placeA = "a1000000-0000-4000-8000-000000000001";
const placeB = "a1000000-0000-4000-8000-000000000002";
const ownerA = "b1000000-0000-4000-8000-000000000001";
const ownerB = "b1000000-0000-4000-8000-000000000002";
const checkoutId = "cs_test_local";
const checkout = `https://checkout.stripe.com/c/pay/${checkoutId}#local_fragment`;
const portal = "https://billing.stripe.com/p/session/local_fixture";
const apiPrefix = "/api/v1/browser/";
const billingJourney = "qmaps-account-v1";
const checkoutReceipt = { url: checkout, id: checkoutId, billingJourney };
const subscription = { plan: "pro", status: "active", currentPeriodStart: null, currentPeriodEnd: null, cancelAtPeriodEnd: false };
const redirect = vi.mocked(openStripeBilling);
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };
let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;
let identity: string | null;
let read: ReturnType<typeof vi.fn>;
let post: ReturnType<typeof vi.fn>;
let account: ReturnType<typeof vi.fn>;
let fetchOwned: ReturnType<typeof vi.fn>;

async function mount(viewer = ownerA, place = placeA, path = ownedListingManageUrl(place)) {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <OwnedBilling place={place} viewer={viewer} />
    </MemoryRouter>
  </QueryClientProvider>));
}
function button(label: string) { return [...host.querySelectorAll("button")].find(item => item.textContent === label); }
async function click(label: string) {
  const target = button(label);
  expect(target, label).toBeEnabled();
  await act(async () => target!.click());
}
async function ready() { await vi.waitFor(() => expect(button("Continuer vers Stripe")).toBeEnabled()); }

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  identity = ownerA;
  read = vi.fn(async (id: string) => Response.json({ placeId: id, subscription: null, billingJourney }));
  post = vi.fn(async () => Response.json(checkoutReceipt));
  account = vi.fn(async () => identity ? Response.json({ id: identity, handle: "fixture", roles: ["user"] })
    : Response.json({ error: "Session expirée" }, { status: 401 }));
  fetchOwned = vi.fn(async (input: string, options?: RequestInit) => {
    const url = new URL(input, "https://qmaps.test.invalid");
    if (url.pathname === apiPrefix + "me") return account(options);
    const match = /^\/api\/v1\/browser\/places\/([^/]+)\/billing\/(subscription|checkout|portal)$/.exec(url.pathname);
    if (!match) throw new Error("Unexpected request in independent billing fixture");
    return match[2] === "subscription" ? read(match[1], options) : post(input, options);
  });
  vi.stubGlobal("fetch", fetchOwned);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  notifyManager.setNotifyFunction(callback => { act(callback); });
});
afterEach(() => {
  act(() => root.unmount());
  cache.clear(); host.remove(); redirect.mockReset();
  sessionStorage.clear();
  notifyManager.setNotifyFunction(callback => { callback(); });
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("independent owner billing journey", () => {
  it("keeps the exact Checkout handoff during a passive tab refocus", async () => {
    const providerResponse = deferred<Response>();
    const backgroundRead = deferred<Response>();
    post.mockReturnValueOnce(providerResponse.promise);
    await mount(); await ready();
    await act(async () => {
      const select = host.querySelector("select")!;
      select.value = "pro";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click("Continuer vers Stripe");
    expect(post).toHaveBeenCalledTimes(1);
    expect(JSON.parse(post.mock.calls[0][1].body)).toEqual({ plan: "pro", billingJourney });
    expect(account).toHaveBeenCalledTimes(1);
    read.mockReturnValueOnce(backgroundRead.promise);

    try {
      await act(async () => { focusManager.setFocused(false); });
      await act(async () => { focusManager.setFocused(true); });
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(post.mock.calls[0][1].signal.aborted, "a passive read aborted the explicit Checkout").toBe(false);
      expect(read).toHaveBeenCalledTimes(1);
      expect(host.querySelector("select")?.value).toBe("pro");
      await act(async () => providerResponse.resolve(Response.json(checkoutReceipt)));
      expect(account).toHaveBeenCalledTimes(2);
      expect(redirect).toHaveBeenCalledExactlyOnceWith(checkout);
      expect(post).toHaveBeenCalledTimes(1);
    } finally {
      focusManager.setFocused(undefined);
    }
  });

  it("still checks the current owner projection on focus when no handoff is in progress", async () => {
    await mount(); await ready();
    read.mockResolvedValueOnce(Response.json({ error: "Introuvable" }, { status: 404 }));

    try {
      await act(async () => { focusManager.setFocused(false); });
      await act(async () => { focusManager.setFocused(true); });
      await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).toHaveTextContent("indisponible"));
      expect(button("Continuer vers Stripe")).toBeUndefined();
      expect(read).toHaveBeenCalledTimes(2);
      expect(post).not.toHaveBeenCalled();
      expect(redirect).not.toHaveBeenCalled();
    } finally {
      focusManager.setFocused(undefined);
    }
  });

  it("treats success in the URL as navigation only, then uses the QMAPS cookie and exact account/listing on a manual Checkout", async () => {
    await mount(ownerA, placeA, ownedListingManageUrl(placeA) + "&facturation=success");
    await ready();
    expect(host).toHaveTextContent("Ce retour ne confirme ni paiement ni modification");
    expect(host).toHaveTextContent("Aucun abonnement enregistré");
    expect(post).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
    await act(async () => {
      const select = host.querySelector("select")!;
      select.value = "pro"; select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click("Continuer vers Stripe");
    expect(post).toHaveBeenCalledExactlyOnceWith(
      `${apiPrefix}places/${placeA}/billing/checkout?account=${ownerA}`,
      expect.objectContaining({ method: "POST", credentials: "same-origin", cache: "no-store",
        body: JSON.stringify({ plan: "pro", billingJourney }), signal: expect.any(AbortSignal) }),
    );
    expect(account).toHaveBeenCalledTimes(2);
    expect(redirect).toHaveBeenCalledExactlyOnceWith(checkout);
    expect(host.textContent).not.toContain("cs_test_local");
  });

  it.each([undefined, null, "classic", "qmaps-account-v2", true])("keeps the recorded subscription readable without an exact server billing capability (%s)", async capability => {
    read.mockResolvedValueOnce(Response.json({ placeId: placeA, subscription, billingJourney: capability }));
    await mount(ownerA, placeA, ownedListingManageUrl(placeA) + "&facturation=success");
    await vi.waitFor(() => expect(host).toHaveTextContent("active"));
    expect(host).toHaveTextContent("pro");
    expect(button("Continuer vers Stripe")).toBeUndefined();
    expect(button("Gérer l’abonnement dans Stripe")).toBeUndefined();
    expect(button("Actualiser le statut")).toBeEnabled();
    expect(post).not.toHaveBeenCalled();
  });

  it("enables billing only after a fresh read confirms the new API contract", async () => {
    read.mockResolvedValueOnce(Response.json({ placeId: placeA, subscription: null }));
    await mount();
    await vi.waitFor(() => expect(host).toHaveTextContent("Aucun abonnement enregistré"));
    expect(button("Continuer vers Stripe")).toBeUndefined();
    await click("Actualiser le statut");
    await ready();
    expect(post).not.toHaveBeenCalled();
  });

  it("makes an older strict API refuse before provider work and never retries without the marker", async () => {
    let providerSessions = 0;
    post.mockImplementationOnce(async (_input: string, options: RequestInit) => {
      const body = JSON.parse(options.body as string);
      // The deployed 8e6 router accepts only plan for Checkout.
      if (Object.keys(body).some(key => key !== "plan"))
        return Response.json({ error: "Facturation invalide" }, { status: 400 });
      providerSessions++;
      return Response.json({ url: checkout, id: checkoutId });
    });
    await mount(); await ready(); await click("Continuer vers Stripe");
    expect(providerSessions).toBe(0);
    expect(post).toHaveBeenCalledTimes(1);
    expect(JSON.parse(post.mock.calls[0][1].body)).toEqual({ plan: "starter", billingJourney });
    expect(redirect).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("n’a pas pu être confirmée");
  });

  it.each([undefined, "classic", "qmaps-account-v2"])("refuses a Checkout reply from an unconfirmed return contract (%s)", async capability => {
    post.mockResolvedValueOnce(Response.json({ ...checkoutReceipt, billingJourney: capability }));
    await mount(); await ready(); await click("Continuer vers Stripe");
    expect(redirect).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("n’a pas pu être confirmée");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("offers portal management for an existing subscription without starting another Checkout", async () => {
    read.mockResolvedValue(Response.json({ placeId: placeA, subscription, billingJourney, canOpenStripePortal: true }));
    post.mockResolvedValueOnce(Response.json({ url: portal, billingJourney }));
    await mount();
    await vi.waitFor(() => expect(button("Gérer l’abonnement dans Stripe")).toBeEnabled());
    expect(button("Continuer vers Stripe")).toBeUndefined();
    expect(post).not.toHaveBeenCalled();
    await click("Gérer l’abonnement dans Stripe");
    expect(post).toHaveBeenCalledExactlyOnceWith(
      `${apiPrefix}places/${placeA}/billing/portal?account=${ownerA}`,
      expect.objectContaining({ body: JSON.stringify({ billingJourney }), credentials: "same-origin" }),
    );
    expect(redirect).toHaveBeenCalledExactlyOnceWith(portal);
  });

  it.each([false, undefined, "true"])("keeps the confirmed plan visible without a confirmed Stripe portal (%s)", async canOpenStripePortal => {
    read.mockResolvedValueOnce(Response.json({ placeId: placeA, subscription, billingJourney, canOpenStripePortal }));
    await mount();
    await vi.waitFor(() => expect(host).toHaveTextContent("active"));
    expect(host).toHaveTextContent("pro");
    expect(button("Gérer l’abonnement dans Stripe")).toBeUndefined();
    expect(button("Continuer vers Stripe")).toBeUndefined();
    expect(button("Actualiser le statut")).toBeEnabled();
    expect(post).not.toHaveBeenCalled();
  });

  it.each(["pro", "free"])("keeps only the confirmed portal available during a verified Stripe pause (%s)", async plan => {
    read.mockResolvedValueOnce(Response.json({
      placeId: placeA, billingJourney, canOpenStripePortal: true,
      subscription: { ...subscription, plan, status: "paused" },
    }));
    await mount();
    await vi.waitFor(() => expect(button("Gérer l’abonnement dans Stripe")).toBeEnabled());
    expect(button("Continuer vers Stripe")).toBeUndefined();
    expect(host).toHaveTextContent("En pause dans Stripe");
    expect(button("Actualiser le statut")).toBeEnabled();
    expect(fetchOwned.mock.calls.map(([, options]) => options?.method)).toEqual(["GET"]);
    expect(post).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("can reread a resumed subscription and keeps Checkout available for the historical canceled status", async () => {
    read.mockResolvedValueOnce(Response.json({
      placeId: placeA, billingJourney, canOpenStripePortal: false,
      subscription: { ...subscription, status: "paused" },
    }));
    await mount();
    await vi.waitFor(() => expect(host).toHaveTextContent("En pause dans Stripe"));
    expect(button("Gérer l’abonnement dans Stripe")).toBeUndefined();
    expect(button("Continuer vers Stripe")).toBeUndefined();
    read.mockResolvedValueOnce(Response.json({ placeId: placeA, billingJourney, subscription }));
    await click("Actualiser le statut");
    await vi.waitFor(() => expect(host).toHaveTextContent("active"));
    expect(button("Continuer vers Stripe")).toBeUndefined();

    read.mockResolvedValueOnce(Response.json({
      placeId: placeA, billingJourney, subscription: { ...subscription, status: "canceled" },
    }));
    await click("Actualiser le statut");
    await ready();
    expect(button("Gérer l’abonnement dans Stripe")).toBeUndefined();
    expect(fetchOwned.mock.calls.map(([, options]) => options?.method)).toEqual(["GET", "GET", "GET"]);
    expect(post).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("offers a new Checkout only after the exact owner read confirms that the initial subscription expired", async () => {
    read.mockResolvedValueOnce(Response.json({ placeId: placeA, subscription: { ...subscription, status: "incomplete" }, billingJourney, canOpenStripePortal: true }));
    await mount();
    await vi.waitFor(() => expect(button("Gérer l’abonnement dans Stripe")).toBeEnabled());
    expect(button("Continuer vers Stripe")).toBeUndefined();
    expect(post).not.toHaveBeenCalled();

    read.mockResolvedValueOnce(Response.json({ placeId: placeA, subscription: { ...subscription, status: "incomplete_expired" }, billingJourney, canOpenStripePortal: true }));
    await click("Actualiser le statut");
    await ready();
    expect(post).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
    await click("Continuer vers Stripe");
    expect(post).toHaveBeenCalledExactlyOnceWith(`${apiPrefix}places/${placeA}/billing/checkout?account=${ownerA}`,
      expect.objectContaining({ method: "POST", body: JSON.stringify({ plan: "starter", billingJourney }) }));
    expect(redirect).toHaveBeenCalledExactlyOnceWith(checkout);
  });

  it.each([401, 403, 404, 409, 503])("does not offer billing actions when the private subscription read is refused (%i)", async status => {
    read.mockResolvedValueOnce(Response.json({ error: "unavailable" }, { status }));
    await mount();
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).not.toBeNull());
    expect(button("Continuer vers Stripe")).toBeUndefined();
    expect(button("Gérer l’abonnement dans Stripe")).toBeUndefined();
    expect(post).not.toHaveBeenCalled();
    expect(host).not.toHaveTextContent("Aucun abonnement enregistré");
  });

  it("refuses a subscription receipt belonging to another listing", async () => {
    read.mockResolvedValueOnce(Response.json({ placeId: placeB, subscription }));
    await mount();
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')).not.toBeNull());
    expect(button("Continuer vers Stripe")).toBeUndefined();
    expect(post).not.toHaveBeenCalled();
  });

  it.each([ownerB, null])("stops before POST when the independent account changes or expires (%s)", async next => {
    await mount(); await ready(); identity = next;
    await click("Continuer vers Stripe");
    expect(post).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("connexion a changé");
    expect(host.querySelector("a")).toHaveTextContent("Rouvrir ce commerce");
    expect(button("Continuer vers Stripe")).toBeUndefined();
  });

  it.each([ownerB, null])("refuses a private session URL after the cookie changes during POST (%s)", async next => {
    const response = deferred<Response>(); post.mockReturnValueOnce(response.promise);
    await mount(); await ready(); await click("Continuer vers Stripe");
    identity = next;
    await act(async () => response.resolve(Response.json(checkoutReceipt)));
    expect(redirect).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("connexion a changé");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each(["account", "listing", "logout"])("ignores a late response after a %s change even when transport ignores abort", async change => {
    const response = deferred<Response>(); post.mockReturnValueOnce(response.promise);
    await mount(); await ready(); await click("Continuer vers Stripe");
    const signal = post.mock.calls[0][1].signal as AbortSignal;
    if (change === "logout") await act(async () => root.render(<p>Session terminée</p>));
    else {
      if (change === "account") identity = ownerB;
      await mount(change === "account" ? ownerB : ownerA, change === "listing" ? placeB : placeA);
      await ready();
    }
    expect(signal.aborted).toBe(true);
    await act(async () => response.resolve(Response.json(checkoutReceipt)));
    expect(redirect).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("makes a stalled account preflight recoverable without sending a billing POST", async () => {
    const before = deferred<Response>();
    account.mockReturnValueOnce(before.promise);
    await mount();
    await ready();
    vi.useFakeTimers();
    await act(async () => {
      const select = host.querySelector("select")!;
      select.value = "pro";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    await click("Continuer vers Stripe");
    expect(account).toHaveBeenCalledTimes(1);
    const signal = account.mock.calls[0][0].signal as AbortSignal;
    expect(button("Actualiser le statut")).toBeDisabled();
    await act(async () => vi.advanceTimersByTimeAsync(8_100));

    expect(signal.aborted).toBe(true);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("n’a pas pu être confirmée");
    expect(button("Continuer vers Stripe")).toBeEnabled();
    expect(button("Actualiser le statut")).toBeEnabled();
    expect(host.querySelector("select")).toHaveValue("pro");

    await act(async () => before.resolve(Response.json({ id: ownerA })));
    expect(post).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
    await click("Actualiser le statut");
    await ready();
    expect(read.mock.calls.map(([id]) => id)).toEqual([placeA, placeA]);
    expect(host.querySelector("select")).toHaveValue("pro");
    expect(post).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it.each(["checkout", "portal"])("unlocks %s when the session response stalls without replaying it", async operation => {
    const response = deferred<Response>();
    post.mockReturnValueOnce(response.promise);
    const checkoutOperation = operation === "checkout";
    if (!checkoutOperation) read.mockImplementation(async (id: string) =>
      Response.json({ placeId: id, subscription, canOpenStripePortal: true, billingJourney }));
    const label = checkoutOperation ? "Continuer vers Stripe" : "Gérer l’abonnement dans Stripe";
    await mount();
    await vi.waitFor(() => expect(button(label)).toBeEnabled());
    if (checkoutOperation) {
      await act(async () => {
        const select = host.querySelector("select")!;
        select.value = "pro";
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
    }
    vi.useFakeTimers();

    await click(label);
    expect(post).toHaveBeenCalledTimes(1);
    const signal = post.mock.calls[0][1].signal as AbortSignal;
    expect(button(label)).toBeDisabled();
    await act(async () => vi.advanceTimersByTimeAsync(8_100));

    expect(signal.aborted).toBe(true);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("n’a pas pu être confirmée");
    expect(button(label)).toBeEnabled();
    expect(button("Actualiser le statut")).toBeEnabled();
    if (checkoutOperation) expect(host.querySelector("select")).toHaveValue("pro");
    await act(async () => response.resolve(Response.json(checkoutOperation ? checkoutReceipt : { url: portal, billingJourney })));
    expect(account).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledTimes(1);
    expect(redirect).not.toHaveBeenCalled();
  });

  it("discards the billing URL if the account reread after the receipt stalls", async () => {
    const after = deferred<Response>();
    account.mockResolvedValueOnce(Response.json({ id: ownerA })).mockReturnValueOnce(after.promise);
    await mount();
    await ready();
    vi.useFakeTimers();

    await click("Continuer vers Stripe");
    expect(post).toHaveBeenCalledTimes(1);
    expect(account).toHaveBeenCalledTimes(2);
    const signal = account.mock.calls[1][0].signal as AbortSignal;
    await act(async () => vi.advanceTimersByTimeAsync(8_100));

    expect(signal.aborted).toBe(true);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("n’a pas pu être confirmée");
    expect(button("Continuer vers Stripe")).toBeEnabled();
    expect(button("Actualiser le statut")).toBeEnabled();
    await act(async () => after.resolve(Response.json({ id: ownerA })));
    expect(redirect).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledTimes(1);
    await click("Actualiser le statut");
    await ready();
    expect(read.mock.calls.map(([id]) => id)).toEqual([placeA, placeA]);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("does not POST after an old account preflight resolves late", async () => {
    const before = deferred<Response>(); account.mockReturnValueOnce(before.promise);
    await mount(); await ready(); await click("Continuer vers Stripe");
    identity = ownerB; await mount(ownerB); await ready();
    await act(async () => before.resolve(Response.json({ id: ownerA })));
    expect(post).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("makes one explicit request on rapid duplicate clicks and never retries it automatically", async () => {
    const response = deferred<Response>(); post.mockReturnValueOnce(response.promise);
    await mount(); await ready();
    const target = button("Continuer vers Stripe")!;
    await act(async () => { target.click(); target.click(); });
    expect(post).toHaveBeenCalledTimes(1);
    expect(target).toBeDisabled();
    await act(async () => response.resolve(Response.json({ error: "checkout_pending" }, { status: 409 })));
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("tentative de paiement doit être vérifiée");
    expect(post).toHaveBeenCalledTimes(1);
    expect(redirect).not.toHaveBeenCalled();
  });

  it("lets the merchant explicitly resume the same Checkout after browser history restores the billing page", async () => {
    await mount(); await ready();
    await act(async () => {
      const select = host.querySelector("select")!;
      select.value = "pro"; select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click("Continuer vers Stripe");
    expect(redirect).toHaveBeenCalledExactlyOnceWith(checkout);
    expect(button("Actualiser le statut")).toBeDisabled();

    await act(async () => { window.dispatchEvent(new PageTransitionEvent("pageshow")); });
    expect(button("Continuer vers Stripe")).toBeDisabled();
    await act(async () => { window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); });
    expect(button("Actualiser le statut")).toBeEnabled();
    expect(button("Continuer vers Stripe")).toBeEnabled();
    expect(host.querySelector("select")).toHaveValue("pro");
    expect(post).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledTimes(1);

    await click("Continuer vers Stripe");
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1].body).toBe(post.mock.calls[0][1].body);
    expect(redirect.mock.calls).toEqual([[checkout], [checkout]]);
  });

  it("still checks the current account before resuming a restored Checkout", async () => {
    await mount(); await ready(); await click("Continuer vers Stripe");
    identity = ownerB;
    await act(async () => { window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); });

    await click("Continuer vers Stripe");
    expect(post).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("connexion a changé");
  });

  it("discards a pending Checkout response if browser history restores the page before handoff", async () => {
    const response = deferred<Response>(); post.mockReturnValueOnce(response.promise);
    await mount(); await ready(); await click("Continuer vers Stripe");
    const signal = post.mock.calls[0][1].signal as AbortSignal;

    await act(async () => { window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); });
    expect(signal.aborted).toBe(true);
    expect(button("Continuer vers Stripe")).toBeEnabled();
    await act(async () => response.resolve(Response.json(checkoutReceipt)));
    expect(redirect).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("keeps the selected plan through a billing status recheck and resets it for another listing", async () => {
    await mount(); await ready();
    await act(async () => {
      const select = host.querySelector("select")!;
      select.value = "pro"; select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const response = deferred<Response>(); read.mockReturnValueOnce(response.promise);
    await click("Actualiser le statut");
    await vi.waitFor(() => expect(button("Continuer vers Stripe")).toBeUndefined());
    await act(async () => response.resolve(Response.json({ placeId: placeA, subscription: null, billingJourney })));
    await ready();
    expect(host.querySelector("select")).toHaveValue("pro");

    await mount(ownerA, placeB); await ready();
    expect(host.querySelector("select")).toHaveValue("starter");
    expect(post).not.toHaveBeenCalled();
  });

  it.each([401, 409])("blocks a session rejected at the POST boundary (%i) without treating it as a payment result", async status => {
    post.mockResolvedValueOnce(Response.json({ error: status === 401 ? "Session expirée" : "Session modifiée" }, { status }));
    await mount(); await ready(); await click("Continuer vers Stripe");
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("connexion a changé");
    expect(button("Continuer vers Stripe")).toBeUndefined();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("rereads the actual subscription after return without replaying a payment operation", async () => {
    await mount(ownerA, placeA, ownedListingManageUrl(placeA) + "&facturation=cancel"); await ready();
    read.mockResolvedValueOnce(Response.json({ placeId: placeA, subscription, billingJourney }));
    await click("Actualiser le statut");
    await vi.waitFor(() => expect(host).toHaveTextContent("active"));
    expect(post).not.toHaveBeenCalled();
    expect(button("Continuer vers Stripe")).toBeUndefined();
  });

  it("restores the last handed-off plan when the hosted cancel link opens a fresh billing document", async () => {
    await mount(); await ready();
    await act(async () => {
      const select = host.querySelector("select")!;
      select.value = "pro"; select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click("Continuer vers Stripe");
    expect(redirect).toHaveBeenCalledExactlyOnceWith(checkout);

    act(() => root.unmount());
    root = createRoot(host);
    await mount(ownerA, placeA, ownedListingManageUrl(placeA) + "&facturation=cancel");
    await ready();
    expect(host.querySelector("select")).toHaveValue("pro");
    expect(post).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledTimes(1);
    expect(host).toHaveTextContent("Ce retour ne confirme ni paiement ni modification");

    await click("Continuer vers Stripe");
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][1].body).toBe(post.mock.calls[0][1].body);
    expect(redirect.mock.calls).toEqual([[checkout], [checkout]]);
  });

  it.each([
    [ownerB, placeA, "cancel"], [ownerA, placeB, "cancel"], [ownerA, placeA, "success"],
  ])("keeps the default plan outside the matching cancel return (%s, %s, %s)", async (viewer, place, result) => {
    await mount(); await ready();
    await act(async () => {
      const select = host.querySelector("select")!;
      select.value = "premium"; select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click("Continuer vers Stripe");

    act(() => root.unmount());
    root = createRoot(host);
    await mount(viewer, place, `${ownedListingManageUrl(place)}&facturation=${result}`);
    await ready();
    expect(host.querySelector("select")).toHaveValue("starter");
    expect(post).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledTimes(1);
  });

  it.each([["missing", undefined], ["different", "cs_test_other"]])("refuses a Checkout destination with a %s receipt ID", async (_reason, id) => {
    post.mockResolvedValueOnce(Response.json({ url: checkout, id, billingJourney }));
    await mount(); await ready(); await click("Continuer vers Stripe");
    expect(post).toHaveBeenCalledTimes(1);
    expect(redirect).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("n’a pas pu être confirmée");
    expect(button("Actualiser le statut")).toBeEnabled();
  });

  it("refuses an untrusted response URL without displaying it or navigating", async () => {
    post.mockResolvedValueOnce(Response.json({ ...checkoutReceipt, url: `https://checkout.stripe.com.attacker.invalid/c/pay/${checkoutId}` }));
    await mount(); await ready(); await click("Continuer vers Stripe");
    expect(redirect).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')).toHaveTextContent("n’a pas pu être confirmée");
    expect(host.textContent).not.toContain("attacker");
  });
});

describe("return and provider navigation boundaries", () => {
  it.each(["success", "cancel", "portal"])("recognizes the server's independent %s return only for its listing", result => {
    const search = new URL(ownedListingManageUrl(placeA) + "&facturation=" + result, "https://qmaps.ca").search;
    expect(ownedBillingReturn("/compte", search, placeA)).toBe(result);
    expect(ownedBillingReturn("/compte", search, placeB)).toBeNull();
    expect(ownedBillingReturn("/merchant/billing", search, placeA)).toBeNull();
    expect(ownedBillingReturn("/compte", search + "&facturation=success", placeA)).toBeNull();
    expect(ownedBillingReturn("/compte", search + "&fiche=" + placeA, placeA)).toBeNull();
  });
  it.each([
    `http://checkout.stripe.com/c/pay/${checkoutId}`, `https://checkout.stripe.com.attacker.invalid/c/pay/${checkoutId}`,
    `https://user@checkout.stripe.com/c/pay/${checkoutId}`, `https://checkout.stripe.com:8443/c/pay/${checkoutId}`,
    "https://checkout.stripe.com/redirect", "javascript:alert(1)", `//checkout.stripe.com/c/pay/${checkoutId}`,
    `https://checkout.stripe.com/c/pay/${checkoutId}/other`,
  ])("refuses an unsafe Checkout destination %#", url => {
    expect(() => verifiedStripeSessionUrl({ ...checkoutReceipt, url }, "checkout")).toThrow();
  });
  it.each(["/c/pay/", "/pay/"])("preserves a hosted Checkout URL with its exact session ID at %s", prefix => {
    const url = `https://checkout.stripe.com${prefix}${checkoutId}?locale=fr#local_fragment`;
    expect(verifiedStripeSessionUrl({ ...checkoutReceipt, url }, "checkout")).toBe(url);
  });
  it("requires a Stripe Checkout ID even if the receipt and URL use the same identifier", () => {
    const url = "https://checkout.stripe.com/c/pay/local";
    expect(() => verifiedStripeSessionUrl({ ...checkoutReceipt, url, id: "local" }, "checkout")).toThrow();
  });
  it("cannot substitute a Checkout response for a portal destination", () => {
    expect(() => verifiedStripeSessionUrl(checkoutReceipt, "portal")).toThrow();
    expect(verifiedStripeSessionUrl({ url: portal, billingJourney }, "portal")).toBe(portal);
  });
});
