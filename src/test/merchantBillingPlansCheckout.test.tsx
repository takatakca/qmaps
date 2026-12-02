import { FunctionsHttpError } from "@supabase/supabase-js";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSavedMerchantBusinessId } from "@/lib/merchantSelection";
import MerchantBillingPlans from "@/pages/MerchantBillingPlans";

const fixtures = vi.hoisted(() => ({
  invoke: vi.fn(), toast: vi.fn(), status: "active", user: { id: "qa-owner" },
  businesses: [{ id: "qa-business", name: "QA commerce" }], readBusinesses: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fixtures.user, loading: false }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: fixtures.toast }) }));
vi.mock("@/hooks/useMerchantSubscription", () => ({
  useMerchantSubscription: () => ({ plan: "starter", status: fixtures.status, loading: false, error: null }),
}));
vi.mock("@/components/Seo", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: fixtures.readBusinesses }) }),
    functions: { invoke: fixtures.invoke },
  },
}));

function ReconnectLocation() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}

let host: HTMLDivElement;
let root: Root;
async function renderPlans() {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={["/previous", "/merchant/billing/plans"]} initialIndex={1}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/previous" element={<h1>Page précédente</h1>} />
        <Route path="/merchant/billing/plans" element={<MerchantBillingPlans />} />
        <Route path="/merchant/billing" element={<h1>Facturation du commerce</h1>} />
        <Route path="/auth" element={<ReconnectLocation />} />
      </Routes>
    </MemoryRouter>);
  });
}

async function openPlans() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await renderPlans();
}

function switchAccount() {
  fixtures.user = { id: "qa-owner-b" };
  fixtures.businesses = [{ id: "qa-business-b", name: "Commerce Bravo" }, { id: "qa-business-c", name: "Commerce Charlie" }];
  return renderPlans();
}

async function chooseFirstAvailablePlan() {
  const button = Array.from(host.querySelectorAll("button"))
    .find(item => item.textContent === "Choisir ce plan" && !item.disabled);
  expect(button).toBeDefined();
  await act(async () => { button?.click(); });
}

describe("merchant plans Checkout conflicts", () => {
  beforeEach(() => {
    fixtures.user = { id: "qa-owner" };
    fixtures.status = "active";
    fixtures.businesses = [{ id: "qa-business", name: "QA commerce" }];
    fixtures.readBusinesses.mockReset().mockImplementation(async () => ({ data: fixtures.businesses, error: null }));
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

  it("returns to the billing page instead of opening Checkout for a second subscription", async () => {
    fixtures.invoke.mockResolvedValue({ data: null, error: {
      context: Response.json({ error: "subscription_exists" }, { status: 409 }),
    } });
    await openPlans();
    await chooseFirstAvailablePlan();

    expect(host.querySelector("h1")?.textContent).toBe("Facturation du commerce");
    expect(getSavedMerchantBusinessId(fixtures.user.id)).toBe("qa-business");
    expect(fixtures.invoke).toHaveBeenCalledWith("create-merchant-checkout-session", expect.objectContaining({
      body: { business_id: "qa-business", plan: "pro" },
    }));
    expect(fixtures.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Abonnement existant" }));
  });

  it.each(["returned error", "rejected read"])("allows a fresh merchant listing read after a %s without opening Checkout", async failure => {
    if (failure === "returned error") {
      fixtures.readBusinesses.mockResolvedValueOnce({ data: null, error: { message: "Temporary read failure" } });
    } else {
      fixtures.readBusinesses.mockRejectedValueOnce(new Error("Temporary transport failure"));
    }
    fixtures.invoke.mockResolvedValue({ data: { error: "provider_not_configured" }, error: null });
    await openPlans();

    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger vos commerces");
    expect(host.textContent).not.toContain("Aucune fiche admissible");
    expect(fixtures.invoke).not.toHaveBeenCalled();
    const retry = Array.from(host.querySelectorAll("button")).find(item => item.textContent === "Réessayer");
    expect(retry).toBeEnabled();
    await act(async () => { retry?.click(); });

    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(fixtures.readBusinesses.mock.calls).toEqual([["owner_user_id", fixtures.user.id], ["owner_user_id", fixtures.user.id]]);
    expect(fixtures.invoke).not.toHaveBeenCalled();
    await chooseFirstAvailablePlan();
    expect(fixtures.invoke).toHaveBeenCalledExactlyOnceWith("create-merchant-checkout-session", expect.objectContaining({
      body: { business_id: "qa-business", plan: "pro" },
    }));
  });

  it("only shows no eligible listing after a successful empty ownership read", async () => {
    fixtures.businesses = [];
    await openPlans();

    expect(host.textContent).toContain("Aucune fiche admissible");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(fixtures.invoke).not.toHaveBeenCalled();
  });

  it("offers merchant sign-in back to plans after a gateway 401 without replaying Checkout", async () => {
    const response = Response.json({ code: 401, message: "Invalid JWT" }, { status: 401 });
    fixtures.invoke.mockResolvedValue({ data: null, error: new FunctionsHttpError(response) });
    await openPlans();
    await chooseFirstAvailablePlan();
    expect(fixtures.toast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Connexion requise", action: expect.objectContaining({ props: expect.objectContaining({ altText: "Se reconnecter" }) }),
    }));
    const reconnect = fixtures.toast.mock.calls[0][0].action;
    await act(async () => reconnect.props.onClick());

    expect(host.querySelector("output")?.textContent).toBe("/auth?role=merchant&next=merchant-plans");
    expect(fixtures.invoke).toHaveBeenCalledExactlyOnceWith("create-merchant-checkout-session", expect.objectContaining({
      body: { business_id: "qa-business", plan: "pro" },
    }));
  });

  it("does not call a temporary provider failure a missing configuration", async () => {
    fixtures.invoke.mockRejectedValue(new Error("Temporary upstream 503"));
    await openPlans();
    await chooseFirstAvailablePlan();
    expect(fixtures.toast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Erreur", description: "Impossible de démarrer le paiement.",
    }));
  });

  it("keeps both the business and plan choices locked until the pending request settles", async () => {
    fixtures.businesses.push({ id: "second-business", name: "Autre commerce de recette" });
    let finish!: (value: unknown) => void;
    fixtures.invoke.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    fixtures.invoke.mockResolvedValue({ data: { error: "provider_not_configured" }, error: null });
    await openPlans();
    await chooseFirstAvailablePlan();

    const otherBusiness = Array.from(host.querySelectorAll("button"))
      .find(item => item.textContent === "Autre commerce de recette");
    const otherPlan = Array.from(host.querySelectorAll("button"))
      .find(item => item.textContent === "Choisir ce plan");
    expect(otherBusiness).toBeDisabled();
    expect(otherPlan).toBeDisabled();
    await act(async () => { otherBusiness?.click(); otherPlan?.click(); });
    expect(fixtures.invoke).toHaveBeenCalledTimes(1);
    expect(getSavedMerchantBusinessId(fixtures.user.id)).toBeNull();

    await act(async () => { finish({ data: { error: "internal_error" }, error: null }); });
    expect(otherBusiness).toBeEnabled();
    await act(async () => { otherBusiness?.click(); });
    await chooseFirstAvailablePlan();
    expect(fixtures.invoke).toHaveBeenLastCalledWith("create-merchant-checkout-session", expect.objectContaining({
      body: { business_id: "second-business", plan: "pro" },
    }));
  });

  it("rejects a second click fired before React can commit the loading state", async () => {
    let finish!: (value: unknown) => void;
    fixtures.invoke.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    await openPlans();
    const button = Array.from(host.querySelectorAll("button"))
      .find(item => item.textContent === "Choisir ce plan" && !item.disabled);
    expect(button).toBeDefined();
    await act(async () => { button?.click(); button?.click(); });
    const calls = fixtures.invoke.mock.calls.length;
    await act(async () => { finish({ data: { error: "internal_error" }, error: null }); });
    expect(calls).toBe(1);
  });

  it("leaves a merchant on the chosen page when an abandoned Checkout responds late", async () => {
    let finish!: (value: unknown) => void;
    fixtures.invoke.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    await openPlans();
    await chooseFirstAvailablePlan();
    const [, options] = fixtures.invoke.mock.calls[0];
    const back = host.querySelector<HTMLButtonElement>("button[aria-label=Retour]");
    await act(async () => { back?.click(); });
    expect(host.querySelector("h1")).toHaveTextContent("Page précédente");
    await act(async () => { finish({ data: { error: "subscription_exists" }, error: null }); });

    expect(host.querySelector("h1")).toHaveTextContent("Page précédente");
    expect(options.signal?.aborted).toBe(true);
    expect(fixtures.toast).not.toHaveBeenCalled();
    expect(getSavedMerchantBusinessId(fixtures.user.id)).toBeNull();
  });

  it.each([
    { case: "URL de transfert", data: { url: "#old-checkout-fixture" } },
    { case: "abonnement existant", data: { error: "subscription_exists" } },
  ])("ignore $case d’un ancien compte tant que les nouveaux plans restent montés", async ({ data }) => {
    const originalUrl = window.location.pathname + window.location.search + window.location.hash;
    window.history.replaceState(null, "", "#before-old-checkout");
    try {
      let finish!: (value: unknown) => void;
      fixtures.invoke.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
      await openPlans();
      await chooseFirstAvailablePlan();
      const checkoutA = fixtures.invoke.mock.calls[0][1];
      await switchAccount();
      expect(host).toHaveTextContent("Commerce Bravo");
      await act(async () => finish({ data, error: null }));
      expect(window.location.hash).toBe("#before-old-checkout");
      expect(host.querySelector("h1")).toHaveTextContent("Plans QMaps");
      expect(checkoutA.signal?.aborted).toBe(true);
      expect(fixtures.toast).not.toHaveBeenCalled();
      expect(getSavedMerchantBusinessId("qa-owner")).toBeNull();
      expect(getSavedMerchantBusinessId(fixtures.user.id)).toBeNull();
      expect(fixtures.invoke).toHaveBeenCalledTimes(1);
    } finally {
      window.history.replaceState(null, "", originalUrl);
    }
  });

  it("libère le nouveau compte sans attendre l’ancien reçu et garde son propre verrou", async () => {
    let finishA!: (value: unknown) => void;
    let finishB!: (value: unknown) => void;
    fixtures.invoke.mockReturnValueOnce(new Promise(resolve => { finishA = resolve; }));
    fixtures.invoke.mockReturnValueOnce(new Promise(resolve => { finishB = resolve; }));
    await openPlans();
    await chooseFirstAvailablePlan();
    await switchAccount();
    await chooseFirstAvailablePlan();
    const [first, second] = fixtures.invoke.mock.calls;
    expect(first[1].signal.aborted).toBe(true);
    expect(second[1].signal.aborted).toBe(false);
    expect(second[1].body).toEqual({ business_id: "qa-business-b", plan: "pro" });
    await act(async () => finishA({ data: { error: "provider_not_configured" }, error: null }));
    const planButtons = [...host.querySelectorAll("button")].filter(button => button.textContent === "Choisir ce plan");
    expect(planButtons.length).toBeGreaterThan(0);
    expect(planButtons.every(button => button.disabled)).toBe(true);
    expect(fixtures.toast).not.toHaveBeenCalled();
    await act(async () => finishB({ data: { error: "provider_not_configured" }, error: null }));
    expect(planButtons.some(button => !button.disabled)).toBe(true);
    expect(fixtures.toast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "Bientôt disponible" }));
  });

  it("pins the selected owned business before an accepted Checkout handoff", async () => {
    fixtures.businesses.push({ id: "second-business", name: "Autre commerce" });
    const originalUrl = window.location.pathname + window.location.search + window.location.hash;
    fixtures.invoke.mockResolvedValue({ data: { url: "#checkout-receipt-fixture" }, error: null });
    try {
      await openPlans();
      expect(getSavedMerchantBusinessId(fixtures.user.id)).toBeNull();
      await chooseFirstAvailablePlan();

      expect(window.location.hash).toBe("#checkout-receipt-fixture");
      expect(getSavedMerchantBusinessId(fixtures.user.id)).toBe("qa-business");
    } finally {
      window.history.replaceState(null, "", originalUrl);
    }
  });

  it("allows the canceled plan to be selected for server verification", async () => {
    fixtures.status = "canceled";
    fixtures.invoke.mockResolvedValue({ data: { error: "provider_not_configured" }, error: null });
    await openPlans();
    await chooseFirstAvailablePlan();

    expect(fixtures.invoke).toHaveBeenCalledWith("create-merchant-checkout-session", expect.objectContaining({
      body: { business_id: "qa-business", plan: "starter" },
    }));
    expect(fixtures.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Bientôt disponible" }));
  });
});
