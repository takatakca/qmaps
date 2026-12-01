import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MerchantBilling from "@/pages/MerchantBilling";
import { saveMerchantBusinessId } from "@/lib/merchantSelection";

const fixture = vi.hoisted(() => ({
  owner: { id: "qa-owner" },
  readBusinesses: vi.fn(),
  readSubscription: vi.fn(),
  readEvents: vi.fn(),
  paymentFunction: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: fixture.owner }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: { invoke: fixture.paymentFunction },
    from(table: string) {
      if (table === "businesses") {
        return { select: () => ({ eq: (column: string, id: string) => ({
          order: () => fixture.readBusinesses(column, id),
        }) }) };
      }
      if (table === "merchant_billing_events") {
        return { select: () => ({ eq: (column: string, id: string) => ({
          order: () => ({ limit: () => fixture.readEvents(column, id) }),
        }) }) };
      }
      if (table === "merchant_subscriptions") {
        return { select: () => ({ eq: (column: string, id: string) => ({
          maybeSingle: () => fixture.readSubscription(column, id),
        }) }) };
      }
      throw new Error("Table non utilisée dans la recette");
    },
  },
}));

const savedCheckoutEvent = {
  id: "receipt-fixture", event_type: "checkout.session.completed",
  business_id: "checkout-business", created_at: "2026-12-01T10:00:00.000Z",
};
const stripeRow = {
  provider: "stripe", plan: "pro", status: "active", business_id: "checkout-business",
  provider_subscription_id: "sub_fixture", provider_customer_id: "cus_fixture",
};
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fixture.readBusinesses.mockReset().mockResolvedValue({ data: [
    { id: "first-owned-business" }, { id: "checkout-business" },
  ], error: null });
  fixture.readSubscription.mockReset();
  fixture.readEvents.mockReset().mockResolvedValue({ data: [], error: null });
  fixture.paymentFunction.mockReset();
  fixture.readSubscription.mockResolvedValue({ data: null, error: null });
  saveMerchantBusinessId(fixture.owner.id, "checkout-business");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function open(path: string) {
  await act(async () => root.render(
    <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes><Route path="/merchant/billing" element={<MerchantBilling />} /></Routes>
    </MemoryRouter>,
  ));
}
const button = (name: string) => [...host.querySelectorAll("button")]
  .find(item => item.textContent?.trim() === name);

it("waits for the saved subscription after Checkout and rechecks the same owned commerce without new payment", async () => {
  fixture.readSubscription.mockImplementation(async (_column, id) => ({
    data: id === "first-owned-business" ? { ...stripeRow, business_id: id } : null,
    error: null,
  }));
  await open("/merchant/billing?checkout=success");

  expect(host).toHaveTextContent("Confirmation de l’abonnement en attente");
  expect(host).not.toHaveTextContent("Vous êtes sur le plan gratuit");
  expect(button("Voir les plans")).toBeUndefined();
  expect(button("Gérer les méthodes de paiement")).toBeUndefined();
  expect(fixture.readSubscription).toHaveBeenLastCalledWith("business_id", "checkout-business");

  expect(host).toHaveTextContent("Aucun événement de facturation enregistré");
  fixture.readSubscription.mockResolvedValue({ data: stripeRow, error: null });
  fixture.readEvents.mockResolvedValue({ data: [savedCheckoutEvent], error: null });
  const recheck = button("Vérifier l’abonnement");
  expect(recheck).toBeDefined();
  await act(async () => recheck?.click());
  expect(fixture.readSubscription).toHaveBeenCalledTimes(2);
  expect(fixture.readSubscription).toHaveBeenLastCalledWith("business_id", "checkout-business");
  expect(host).not.toHaveTextContent("Confirmation de l’abonnement en attente");
  expect(host).toHaveTextContent("Plan actuel");
  expect(host).toHaveTextContent("ProActif");
  expect(host).toHaveTextContent("Il ne confirme pas le paiement de cette session Checkout.");
  expect(host).not.toHaveTextContent("Paiement confirmé");
  expect(fixture.readEvents.mock.calls).toEqual([
    ["business_id", "checkout-business"], ["business_id", "checkout-business"],
  ]);
  expect(host).toHaveTextContent("checkout.session.completed");
  expect(host).not.toHaveTextContent("Aucun événement de facturation enregistré");
  expect(fixture.paymentFunction).not.toHaveBeenCalled();
});

it("only retries billing history when that read failed", async () => {
  fixture.readEvents.mockResolvedValueOnce({ data: null, error: { message: "Temporary local read failure" } });
  await open("/merchant/billing?checkout=success");

  expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de charger l’historique");
  expect(host).not.toHaveTextContent("Aucun événement de facturation enregistré");
  const historyRetry = button("Réessayer l’historique");
  expect(historyRetry).toBeEnabled();
  fixture.readEvents.mockResolvedValue({ data: [savedCheckoutEvent], error: null });
  await act(async () => historyRetry?.click());

  expect(fixture.readSubscription).toHaveBeenCalledOnce();
  expect(fixture.readEvents).toHaveBeenCalledTimes(2);
  expect(host).toHaveTextContent("checkout.session.completed");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(fixture.paymentFunction).not.toHaveBeenCalled();
});

it.each(["returned error", "rejected read"])(
  "recovers the checkout business after a %s without guessing a free plan",
  async failure => {
    if (failure === "returned error") {
      fixture.readBusinesses.mockResolvedValueOnce({ data: null, error: { message: "Fixture ownership lookup unavailable" } });
    } else {
      fixture.readBusinesses.mockRejectedValueOnce(new Error("Fixture transport unavailable"));
    }
    fixture.readSubscription.mockResolvedValue({ data: stripeRow, error: null });
    fixture.readEvents.mockResolvedValue({ data: [savedCheckoutEvent], error: null });
    await open("/merchant/billing?checkout=success");

    expect(host.querySelector('[role="alert"]')).toHaveTextContent("Impossible de vérifier vos commerces");
    expect(host).not.toHaveTextContent("Gratuit");
    expect(fixture.readSubscription).not.toHaveBeenCalled();
    expect(fixture.readEvents).not.toHaveBeenCalled();

    const retry = button("Réessayer les commerces");
    expect(retry).toBeEnabled();
    await act(async () => retry?.click());

    expect(fixture.readBusinesses.mock.calls).toEqual([
      ["owner_user_id", fixture.owner.id], ["owner_user_id", fixture.owner.id],
    ]);
    expect(fixture.readSubscription).toHaveBeenCalledExactlyOnceWith("business_id", "checkout-business");
    expect(fixture.readEvents).toHaveBeenCalledExactlyOnceWith("business_id", "checkout-business");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host).toHaveTextContent("ProActif");
    expect(host).toHaveTextContent("checkout.session.completed");
    expect(host).not.toHaveTextContent("Paiement confirmé");
    expect(fixture.paymentFunction).not.toHaveBeenCalled();
  },
);

it("distinguishes a successful empty list from an unreadable list or a free plan", async () => {
  fixture.readBusinesses.mockResolvedValue({ data: [], error: null });
  await open("/merchant/billing");

  expect(host).toHaveTextContent("Aucune fiche confirmée pour consulter la facturation");
  expect(host).not.toHaveTextContent("Gratuit");
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(fixture.readSubscription).not.toHaveBeenCalled();
  expect(fixture.readEvents).not.toHaveBeenCalled();
  expect(fixture.paymentFunction).not.toHaveBeenCalled();
});

it("does not treat an ordinary billing visit as a Checkout return", async () => {
  await open("/merchant/billing");

  expect(host).toHaveTextContent("Vous êtes sur le plan gratuit");
  expect(button("Voir les plans")).toBeDefined();
  expect(button("Vérifier l’abonnement")).toBeUndefined();
  expect(fixture.paymentFunction).not.toHaveBeenCalled();
});

it("keeps an older inactive Stripe record distinct from the pending Checkout", async () => {
  fixture.readSubscription.mockResolvedValue({ data: { ...stripeRow, status: "canceled" }, error: null });
  await open("/merchant/billing?checkout=success");

  expect(host).toHaveTextContent("Confirmation de l’abonnement en attente");
  expect(host).toHaveTextContent("État enregistré");
  expect(host).toHaveTextContent("ProAnnulé");
  expect(button("Voir les plans")).toBeUndefined();
  expect(fixture.paymentFunction).not.toHaveBeenCalled();
});


it("shows an older active plan without implying the return URL confirmed a new payment", async () => {
  fixture.readSubscription.mockResolvedValue({ data: stripeRow, error: null });
  await open("/merchant/billing?checkout=success");

  expect(host).toHaveTextContent("Retour de Checkout");
  expect(host).toHaveTextContent("Il ne confirme pas le paiement de cette session Checkout.");
  expect(host).not.toHaveTextContent("Confirmation de l’abonnement en attente");
  expect(host).toHaveTextContent("ProActif");
  expect(button("Gérer l'abonnement")).toBeDefined();
  expect(button("Vérifier l’abonnement")).toBeDefined();
  expect(fixture.paymentFunction).not.toHaveBeenCalled();
});
