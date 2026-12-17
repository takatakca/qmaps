import { FunctionsHttpError } from "@supabase/supabase-js";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MerchantBilling from "@/pages/MerchantBilling";
import MerchantDashboard from "@/pages/MerchantDashboard";
import { saveMerchantBusinessId } from "@/lib/merchantSelection";

const fixtures = vi.hoisted(() => ({
  status: "canceled", plan: "pro", subscriptionLoading: false, subscriptionError: null as string | null,
  provider: "stripe" as string | null, providerCustomerId: "cus_qa",
  user: { id: "qa-owner" }, toast: vi.fn(), invoke: vi.fn(), refreshSubscription: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fixtures.user, loading: false }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fixtures.toast }) }));
vi.mock("@/components/MerchantBottomNav", () => ({ default: () => null }));
vi.mock("@/components/merchant/MerchantOverview", () => ({ default: () => null }));
vi.mock("@/lib/reviewsWithAuthors", () => ({ fetchReviewsWithAuthors: async () => [] }));
vi.mock("@/hooks/useMerchantSubscription", () => ({
  useMerchantSubscription: () => ({
    plan: fixtures.plan, status: fixtures.status, isFree: fixtures.plan === "free",
    loading: fixtures.subscriptionLoading, error: fixtures.subscriptionError, refresh: fixtures.refreshSubscription,
    subscription: {
      business_id: "qa-business", user_id: "qa-owner", provider: fixtures.provider, provider_subscription_id: "sub_qa",
      provider_customer_id: fixtures.providerCustomerId, current_period_end: "2030-04-30T00:00:00Z", cancel_at_period_end: true,
    },
  }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: { invoke: fixtures.invoke },
    from: (table: string) => ({ select: () => ({ eq: () => ({ order: () => table === "businesses"
      ? Promise.resolve({ data: [{ id: "qa-business", name: "Commerce de recette", city: "Laval" }], error: null })
      : { order: () => ({ limit: async () => ({ data: [
        { id: "qa-event", event_type: "customer.subscription.deleted", created_at: "2030-04-12T00:00:00Z" },
      ], error: null }) }) },
    }) }) }),
  },
}));

let host: HTMLDivElement;
let root: Root;
async function render(path: string) {
  await act(async () => {
    root.render(<MemoryRouter future={{ v7_startTransition: false, v7_relativeSplatPath: false }} initialEntries={[path]}>
      <Routes>
        <Route path="/merchant" element={<MerchantDashboard />} />
        <Route path="/merchant/billing" element={<MerchantBilling />} />
        <Route path="/merchant/billing/plans" element={<h1>Plans QMAPS</h1>} />
        <Route path="/auth" element={<h1>Reconnexion marchand</h1>} />
        <Route path="/support" element={<h1>Centre d’aide QMAPS</h1>} />
      </Routes>
    </MemoryRouter>);
  });
}

async function open(path: string) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await render(path);
}

describe("merchant subscription cancellation display", () => {
  beforeEach(() => {
    fixtures.status = "canceled";
    fixtures.plan = "pro";
    fixtures.subscriptionLoading = false;
    fixtures.subscriptionError = null;
    fixtures.provider = "stripe";
    fixtures.providerCustomerId = "cus_qa";
    fixtures.refreshSubscription.mockReset();
    fixtures.user = { id: "qa-owner" };
    fixtures.invoke.mockReset();
    fixtures.toast.mockReset();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  });
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  it("keeps the previous tier, history and portal without implying an active period", async () => {
    await open("/merchant/billing");

    expect(host.textContent).toContain("Dernier abonnement");
    expect(host.textContent).toContain("ProAnnulé");
    expect(host.textContent).not.toContain("Période en cours");
    expect(host.textContent).toContain("Gérer l'abonnement");
    expect(host.textContent).toContain("customer.subscription.deleted");
    const plans = Array.from(host.querySelectorAll("button"))
      .find(item => item.textContent === "Voir les plans");
    expect(plans).toBeDefined();
    await act(async () => { plans?.click(); });
    expect(host.querySelector("h1")?.textContent).toBe("Plans QMAPS");
  });

  it("keeps the current period visible when cancellation is only scheduled", async () => {
    fixtures.status = "active";
    await open("/merchant/billing");

    expect(host.textContent).toContain("Plan actuel");
    expect(host.textContent).toContain("Période en cours");
    expect(host.textContent).toContain("annulation prévue");
    expect(host).not.toHaveTextContent("Voir les plans");
  });

  it("allows plan comparison for a confirmed incomplete subscription without calling Checkout", async () => {
    fixtures.status = "incomplete";
    await open("/merchant/billing");

    expect(host).toHaveTextContent("ProIncomplet");
    expect(host).not.toHaveTextContent("Expiré");
    const plans = [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === "Voir les plans");
    expect(plans).toBeEnabled();
    await act(async () => plans?.click());

    expect(host.querySelector("h1")).toHaveTextContent(/^Plans QMAPS$/);
    expect(fixtures.invoke).not.toHaveBeenCalled();
  });

  it("keeps plan comparison hidden while a Checkout return remains unconfirmed", async () => {
    fixtures.status = "incomplete";
    saveMerchantBusinessId(fixtures.user.id, "qa-business");
    await open("/merchant/billing?checkout=success");

    expect(host).toHaveTextContent("Confirmation de l’abonnement en attente");
    expect(host).not.toHaveTextContent("Voir les plans");
    expect(fixtures.invoke).not.toHaveBeenCalled();
  });

  it("offers sign-in when the portal receives its documented unauthorized reply", async () => {
    const response = Response.json({ error: "unauthorized" }, { status: 401 });
    fixtures.invoke.mockResolvedValue({ data: null, error: new FunctionsHttpError(response) });
    await open("/merchant/billing");
    const portal = Array.from(host.querySelectorAll("button")).find(item => item.textContent === "Gérer l'abonnement");
    expect(portal).toBeDefined();
    await act(async () => { portal?.click(); });
    expect(fixtures.invoke).toHaveBeenCalledWith("create-merchant-billing-portal-session", {
      body: { business_id: "qa-business" }, signal: expect.any(AbortSignal),
    });
    expect(fixtures.toast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Connexion requise", action: expect.objectContaining({ props: expect.objectContaining({ altText: "Se reconnecter" }) }),
    }));
    const action = fixtures.toast.mock.calls[0][0].action;
    await act(async () => { action.props.onClick(); });
    expect(host.querySelector("h1")).toHaveTextContent("Reconnexion marchand");
  });

  it("shows a retryable portal error if the billing invocation rejects", async () => {
    fixtures.invoke.mockRejectedValue(new TypeError("Network unavailable"));
    await open("/merchant/billing");
    const portal = Array.from(host.querySelectorAll("button")).find(item => item.textContent === "Gérer l'abonnement");
    expect(portal).toBeDefined();
    await act(async () => { portal?.click(); });
    expect(fixtures.toast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Impossible d'ouvrir le portail", variant: "destructive",
    }));
    expect(portal).toBeEnabled();
  });

  it("opens the confirmed portal from payment methods rather than the plan comparison", async () => {
    fixtures.status = "active";
    fixtures.invoke.mockResolvedValue({ data: { url: "#payment-methods-portal-fixture" }, error: null });
    const originalUrl = window.location.pathname + window.location.search + window.location.hash;
    try {
      await open("/merchant/billing");
      expect(fixtures.invoke).not.toHaveBeenCalled();
      const methods = [...host.querySelectorAll("button")].find(item => item.textContent?.trim() === "Gérer les méthodes de paiement");
      expect(methods).toBeEnabled();
      await act(async () => methods?.click());

      expect(host.querySelector("h1")).toHaveTextContent(/^Facturation$/);
      expect(window.location.hash).toBe("#payment-methods-portal-fixture");
      expect(fixtures.invoke).toHaveBeenCalledExactlyOnceWith("create-merchant-billing-portal-session", {
        body: { business_id: "qa-business" }, signal: expect.any(AbortSignal),
      });
    } finally {
      window.history.replaceState(null, "", originalUrl);
    }
  });

  it.each(["free", "loading", "failed"])("hides both portal actions for a %s subscription lookup", async state => {
    fixtures.status = state === "free" ? "free" : "active";
    fixtures.plan = state === "free" ? "free" : "pro";
    fixtures.subscriptionLoading = state === "loading";
    fixtures.subscriptionError = state === "failed" ? "Fixture subscription lookup failed" : null;
    await open("/merchant/billing");

    expect(host).not.toHaveTextContent("Gérer l'abonnement");
    expect(host).not.toHaveTextContent("Gérer les méthodes de paiement");
    if (state === "free") expect(host).toHaveTextContent("Voir les plans");
    expect(fixtures.invoke).not.toHaveBeenCalled();
  });

  it("keeps a manually billed plan visible without offering a Stripe portal for its customer reference", async () => {
    fixtures.provider = "manual";
    fixtures.providerCustomerId = "manual-customer";
    fixtures.status = "active";
    await open("/merchant/billing");

    expect(host).toHaveTextContent("Plan actuel");
    expect(host).toHaveTextContent("ProActif");
    expect(host).not.toHaveTextContent("Gérer l'abonnement");
    expect(host).not.toHaveTextContent("Gérer les méthodes de paiement");
    expect(fixtures.invoke).not.toHaveBeenCalled();
  });

  it("keeps the portal for a historical Stripe customer reference without a recorded provider", async () => {
    fixtures.provider = null;
    fixtures.status = "trialing";
    await open("/merchant/billing");

    expect(host).toHaveTextContent("Essai en cours");
    expect(host).toHaveTextContent("Gérer l'abonnement");
    expect(host).toHaveTextContent("Gérer les méthodes de paiement");
    expect(fixtures.invoke).not.toHaveBeenCalled();
  });

  it("shares one in-flight portal request across clicks on both controls", async () => {
    let finish!: (value: unknown) => void;
    fixtures.status = "active";
    fixtures.invoke.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    await open("/merchant/billing");
    const buttons = [...host.querySelectorAll("button")];
    const methods = buttons.find(item => item.textContent?.trim() === "Gérer les méthodes de paiement");
    const subscription = buttons.find(item => item.textContent?.trim() === "Gérer l'abonnement");
    expect(methods).toBeEnabled();
    expect(subscription).toBeEnabled();

    await act(async () => { methods?.click(); subscription?.click(); methods?.click(); });
    const stayedOnBilling = host.querySelector("h1")?.textContent;
    const bothDisabled = methods?.disabled && subscription?.disabled;
    await act(async () => { finish({ data: { error: "provider_not_configured" }, error: null }); });

    expect(stayedOnBilling).toBe("Facturation");
    expect(bothDisabled).toBe(true);
    expect(fixtures.invoke).toHaveBeenCalledTimes(1);
    expect(methods).toBeEnabled();
    expect(subscription).toBeEnabled();
  });

  it("does not start two portal requests before the loading state is rendered", async () => {
    let finish!: (value: unknown) => void;
    fixtures.invoke.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    await open("/merchant/billing");
    const portal = [...host.querySelectorAll("button")].find(item => item.textContent === "Gérer l'abonnement");
    expect(portal).toBeDefined();
    await act(async () => { portal?.click(); portal?.click(); });
    const calls = fixtures.invoke.mock.calls.length;
    await act(async () => { finish({ data: { error: "internal_error" }, error: null }); });

    expect(calls).toBe(1);
    expect(portal).toBeEnabled();
  });

  it("does not apply a late portal URL after navigating to support", async () => {
    let finish!: (value: unknown) => void;
    fixtures.invoke.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const originalUrl = window.location.pathname + window.location.search + window.location.hash;
    try {
      await open("/merchant/billing");
      const portal = [...host.querySelectorAll("button")].find(item => item.textContent === "Gérer l'abonnement");
      expect(portal).toBeDefined();
      await act(async () => { portal?.click(); });
      const [, request] = fixtures.invoke.mock.calls[0];
      const support = host.querySelector<HTMLAnchorElement>('a[href="/support"]');
      expect(support).toBeDefined();
      await act(async () => { support?.click(); });
      expect(host.querySelector("h1")).toHaveTextContent("Centre d’aide QMAPS");

      await act(async () => { finish({ data: { url: "#late-portal-fixture" }, error: null }); });

      expect(window.location.hash).not.toBe("#late-portal-fixture");
      expect(request.signal?.aborted).toBe(true);
      expect(host.querySelector("h1")).toHaveTextContent("Centre d’aide QMAPS");
      expect(fixtures.toast).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, "", originalUrl);
    }
  });

  it("follows the provider URL while the requested portal is still current", async () => {
    fixtures.invoke.mockResolvedValue({ data: { url: "#current-portal-fixture" }, error: null });
    const originalUrl = window.location.pathname + window.location.search + window.location.hash;
    try {
      await open("/merchant/billing");
      const portal = [...host.querySelectorAll("button")].find(item => item.textContent === "Gérer l'abonnement");
      expect(portal).toBeDefined();
      await act(async () => { portal?.click(); });
      expect(window.location.hash).toBe("#current-portal-fixture");
      expect(fixtures.toast).not.toHaveBeenCalled();
    } finally {
      window.history.replaceState(null, "", originalUrl);
    }
  });

  it("ignores the prior viewer's portal reply when the billing route stays open", async () => {
    let finish!: (value: unknown) => void;
    fixtures.invoke.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const path = "/merchant/billing";
    const originalUrl = window.location.pathname + window.location.search + window.location.hash;
    try {
      await open(path);
      const portal = [...host.querySelectorAll("button")].find(item => item.textContent === "Gérer l'abonnement");
      expect(portal).toBeDefined();
      await act(async () => { portal?.click(); });
      const [, request] = fixtures.invoke.mock.calls[0];
      fixtures.user = { id: "qa-second-owner" };
      await render(path);
      await act(async () => { finish({ data: { url: "#prior-viewer-portal-fixture" }, error: null }); });

      expect(window.location.hash).not.toBe("#prior-viewer-portal-fixture");
      expect(request.signal?.aborted).toBe(true);
      expect(host.querySelector("h1")).toHaveTextContent("Facturation");
    } finally {
      window.history.replaceState(null, "", originalUrl);
    }
  });

  it("does not show a free plan or upgrade before the dashboard subscription read is confirmed", async () => {
    fixtures.plan = "free";
    fixtures.status = "free";
    fixtures.subscriptionLoading = true;
    await open("/merchant");

    expect(host).toHaveTextContent("Vérification de l’abonnement");
    expect(host).not.toHaveTextContent("Gratuit");
    expect(host).not.toHaveTextContent("Améliorer");
    expect(fixtures.refreshSubscription).not.toHaveBeenCalled();
    expect(fixtures.invoke).not.toHaveBeenCalled();
  });

  it("retries only the dashboard subscription lookup after failure and renders the confirmed plan", async () => {
    fixtures.plan = "free";
    fixtures.status = "free";
    fixtures.subscriptionError = "Fixture subscription lookup unavailable";
    await open("/merchant");

    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de vérifier l’abonnement");
    expect(host).not.toHaveTextContent("Gratuit");
    expect(host).not.toHaveTextContent("Améliorer");
    const retry = [...host.querySelectorAll("button")].find(item => item.textContent === "Réessayer l’abonnement");
    expect(retry).toBeEnabled();
    fixtures.refreshSubscription.mockImplementationOnce(async () => {
      fixtures.plan = "pro";
      fixtures.status = "active";
      fixtures.subscriptionError = null;
    });
    await act(async () => retry?.click());
    await render("/merchant");

    expect(fixtures.refreshSubscription).toHaveBeenCalledExactlyOnceWith();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host).toHaveTextContent("Pro");
    expect(host).toHaveTextContent("Gérer");
    expect(fixtures.invoke).not.toHaveBeenCalled();
  });

  it("keeps confirmed free plans and their existing link to the plan comparison", async () => {
    fixtures.plan = "free";
    fixtures.status = "free";
    await open("/merchant");

    const upgrade = [...host.querySelectorAll("button")].find(item => item.textContent?.includes("Améliorer"));
    expect(upgrade).toHaveTextContent("Gratuit");
    await act(async () => upgrade?.click());
    expect(host.querySelector("h1")).toHaveTextContent("Plans QMAPS");
    expect(fixtures.invoke).not.toHaveBeenCalled();
  });

  it("opens billing management from the dashboard for a confirmed paid subscription", async () => {
    fixtures.status = "active";
    fixtures.plan = "pro";
    await open("/merchant");

    const manage = [...host.querySelectorAll("button")].find(item => item.textContent?.includes("Gérer"));
    expect(manage).toHaveTextContent("Pro");
    await act(async () => manage?.click());

    expect(host.querySelector("h1")).toHaveTextContent(/^Facturation$/);
    expect(host).toHaveTextContent("Gérer l'abonnement");
    expect(fixtures.invoke).not.toHaveBeenCalled();
  });

  it("routes the dashboard's inactive subscription back to billing history", async () => {
    await open("/merchant");
    const button = Array.from(host.querySelectorAll("button"))
      .find(item => item.textContent?.includes("Abonnement inactif"));

    expect(button).toBeDefined();
    await act(async () => { button?.click(); });
    expect(host.querySelector("h1")?.textContent).toBe("Facturation");
  });

  it("opens the published merchant support channels without making a billing request", async () => {
    await open("/merchant/billing");
    const title = [...host.querySelectorAll("h3")].find(item => item.textContent === "Contactez-nous");
    const contact = title?.parentElement?.parentElement;
    expect(contact).toHaveTextContent("Contactez-nous");
    const email = [...contact!.querySelectorAll("a")].find(link => link.getAttribute("href")?.startsWith("mailto:"));
    expect(email).toHaveAccessibleName("Signaler un problème de facturation");
    expect(email).toHaveAttribute("href", "mailto:business@qmaps.ca?subject=Facturation%20QMAPS");
    expect(contact).toHaveTextContent("Aucun courriel n’est envoyé automatiquement");
    expect(contact).toHaveTextContent("business@qmaps.ca");
    expect(contact).not.toHaveTextContent("767-9357");
    expect(contact).not.toHaveTextContent("8h00 à 21h00");
    const help = contact!.querySelector<HTMLAnchorElement>('a[href="/support"]');
    expect(help).toHaveAccessibleName("Centre d’aide");
    await act(async () => help!.click());
    expect(host.querySelector("h1")).toHaveTextContent("Centre d’aide QMAPS");
    expect(fixtures.invoke).not.toHaveBeenCalled();
    expect(fixtures.toast).not.toHaveBeenCalled();
  });
});
