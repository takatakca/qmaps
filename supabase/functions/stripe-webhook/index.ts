// Phase 7B — Stripe webhook handler. Source of truth for subscription state.
// Persist a Stripe receipt and any subscription change in one database transaction.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import Stripe from "https://esm.sh/stripe@16.12.0?target=deno";
import { stripeKeyMode, stripeModeMismatch } from "../_shared/stripe-key-mode.ts";
import { allowsSandboxBusiness, sandboxScopeFailure, stripeSandboxPolicy } from "../_shared/stripe-sandbox-scope.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, stripe-signature",
};

function acknowledge(duplicate = false) {
  return new Response(JSON.stringify(duplicate ? { received: true, duplicate: true } : { received: true }), {
    status: 200,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function mapStatus(stripeStatus: string): string {
  switch (stripeStatus) {
    case "trialing":
    case "active":
    case "past_due":
    case "canceled":
    case "incomplete":
      return stripeStatus;
    case "incomplete_expired":
      return "incomplete";
    case "unpaid":
      return "past_due";
    case "paused":
      return "canceled";
    default:
      return "incomplete";
  }
}

function verifiedSubscriptionPlan(sub: Stripe.Subscription, expectedId: string, businessId: string, userId: string): string {
  const plan = sub.metadata?.plan;
  if (sub.id !== expectedId || sub.metadata?.business_id !== businessId ||
      sub.metadata?.user_id !== userId || !plan) {
    throw new Error("Stripe subscription no longer matches the event target");
  }
  return plan;
}

// Webhook event payloads follow the endpoint's Stripe API version, not the pinned SDK.
type VersionedInvoice = Stripe.Invoice & {
  parent?: {
    type: string;
    subscription_details?: { metadata?: Stripe.Metadata | null } | null;
  } | null;
};

function invoiceSubscriptionMetadata(invoice: VersionedInvoice) {
  if (invoice.parent) {
    return invoice.parent.type === "subscription_details"
      ? invoice.parent.subscription_details?.metadata
      : null;
  }
  return invoice.subscription_details?.metadata;
}

// Scope signed events before touching receipts or reading subscriptions. The
// stored receipt cannot authorize an event after a fixture was removed.
function sandboxEventTarget(event: Stripe.Event) {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object as Stripe.Checkout.Session;
      const userId = session.metadata?.user_id || null;
      const plan = session.metadata?.plan || null;
      return {
        userId,
        businessId: session.metadata?.business_id || (userId && plan ? session.client_reference_id : null),
      };
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.paused":
    case "customer.subscription.resumed":
    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription;
      return { userId: sub.metadata?.user_id, businessId: sub.metadata?.business_id };
    }
    case "invoice.paid":
    case "invoice.payment_succeeded":
    case "invoice.payment_failed": {
      const metadata = invoiceSubscriptionMetadata(event.data.object as VersionedInvoice);
      return { userId: metadata?.user_id, businessId: metadata?.business_id };
    }
    default:
      return null;
  }
}

class SandboxModeMismatch extends Error {}

type SubscriptionItemPeriod = Stripe.SubscriptionItem & {
  current_period_start?: number;
  current_period_end?: number;
};

function periodDate(seconds?: number): string | null {
  if (!Number.isSafeInteger(seconds) || !seconds || seconds < 0) return null;
  const date = new Date(seconds * 1000);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function subscriptionPeriod(sub: Stripe.Subscription) {
  // Older API responses provide subscription-level dates. Preserve them as-is.
  if (sub.current_period_start || sub.current_period_end) {
    return {
      current_period_start: periodDate(sub.current_period_start),
      current_period_end: periodDate(sub.current_period_end),
    };
  }

  // Basil moves the period to each item. QMAPS Checkout creates a single item;
  // a partial or multi-item list is not evidence of a shared period.
  const items = sub.items;
  const item = items?.has_more === false && Array.isArray(items.data) && items.data.length === 1
    ? items.data[0] as SubscriptionItemPeriod
    : undefined;
  const start = periodDate(item?.current_period_start);
  const end = periodDate(item?.current_period_end);
  if (!start || !end || Date.parse(end) <= Date.parse(start)) {
    return { current_period_start: null, current_period_end: null };
  }
  return { current_period_start: start, current_period_end: end };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
  const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  if (!stripeKey || !webhookSecret) {
    return new Response(
      JSON.stringify({ error: "provider_not_configured" }),
      { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }

  const keyMode = stripeKeyMode(stripeKey);
  const sandboxOnly = Deno.env.get("QMAPS_STRIPE_SANDBOX_ONLY") === "true";
  if (sandboxOnly && keyMode !== "test") {
    return stripeModeMismatch(corsHeaders);
  }
  const sandboxPolicy = stripeSandboxPolicy({
    enabled: Deno.env.get("QMAPS_STRIPE_PRODUCTION_SANDBOX"),
    scopes: Deno.env.get("QMAPS_STRIPE_PRODUCTION_SANDBOX_SCOPES"),
    sandboxOnly, stripeKey,
  });
  if (sandboxPolicy.mode === "invalid") return sandboxScopeFailure(sandboxPolicy.error, corsHeaders);
  const productionSandbox = sandboxPolicy.mode === "production";

  const sig = req.headers.get("stripe-signature");
  if (!sig) {
    return new Response("Missing signature", { status: 400, headers: corsHeaders });
  }

  const stripe = new Stripe(stripeKey, { apiVersion: "2024-06-20" });
  const rawBody = await req.text();

  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(rawBody, sig, webhookSecret);
  } catch {
    console.warn("Webhook signature verification failed");
    return new Response("Invalid signature", { status: 400, headers: corsHeaders });
  }

  // Invoice receipts and deletions may not make a Stripe API request, so
  // verify that a signed event agrees with the configured key's known mode.
  if (keyMode && event.livemode !== (keyMode === "live")) {
    console.warn("Stripe webhook event mode does not match the configured API key");
    return stripeModeMismatch(corsHeaders);
  }
  if (productionSandbox) {
    const target = sandboxEventTarget(event);
    if (!target) return acknowledge();
    if (!allowsSandboxBusiness(sandboxPolicy, target.userId, target.businessId)) {
      return sandboxScopeFailure("sandbox_scope_forbidden", corsHeaders);
    }
    if ((event.data.object as { livemode?: boolean }).livemode !== false) return stripeModeMismatch(corsHeaders);
  }

  try {
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Scoped fixture replays must recheck current ownership and privacy in
    // the atomic wrapper. A previous receipt cannot bypass those conditions.
    if (!productionSandbox) {
      const { data: existingEvent, error: lookupError } = await admin
        .from("merchant_billing_events")
        .select("id")
        .eq("provider", "stripe")
        .eq("provider_event_id", event.id)
        .limit(1)
        .maybeSingle();
      if (lookupError) throw new Error("Unable to check the Stripe event receipt");
      if (existingEvent) return acknowledge(true);
    }

    let businessId: string | null = null;
    let userId: string | null = null;
    let plan: string | null = null;

    const retrieveSubscription = async (id: string) => {
      let current: Stripe.Subscription;
      try {
        current = await stripe.subscriptions.retrieve(id);
      } catch {
        throw new Error("Unable to read the current Stripe subscription");
      }
      if (productionSandbox && current.livemode !== false) throw new SandboxModeMismatch();
      return current;
    };

    const subscriptionState = (sub: Stripe.Subscription, planKey: string) => ({
      plan: planKey,
      status: mapStatus(sub.status),
      // Keep the provider's status separate from QMAPS's display state for reconciliation.
      raw_stripe_status: sub.status,
      provider_customer_id:
        typeof sub.customer === "string" ? sub.customer : sub.customer.id,
      provider_subscription_id: sub.id,
      ...subscriptionPeriod(sub),
      cancel_at_period_end: !!sub.cancel_at_period_end,
    });
    let subscription: ReturnType<typeof subscriptionState> | null = null;

    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        businessId = session.metadata?.business_id || null;
        userId = session.metadata?.user_id || null;
        plan = session.metadata?.plan || null;
        // Other Stripe Checkouts can have a client reference too. Only use it
        // as a legacy business ID when QMAPS's user and plan metadata are present.
        if (!businessId && (!userId || !plan)) break;
        businessId ??= session.client_reference_id || null;
        const subId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
        if (!businessId || !userId || !plan || !subId) {
          // Do not turn an incomplete QMAPS Checkout into a permanent receipt.
          throw new Error("Incomplete QMAPS Checkout subscription target");
        }
        const sub = await retrieveSubscription(subId);
        // A delayed Checkout describes the original purchase, not the current entitlement.
        // Keep the original plan in the receipt, but apply the current verified subscription.
        subscription = subscriptionState(sub, verifiedSubscriptionPlan(sub, subId, businessId, userId));
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.paused":
      case "customer.subscription.resumed":
      case "customer.subscription.deleted": {
        const snapshot = event.data.object as Stripe.Subscription;
        businessId = snapshot.metadata?.business_id || null;
        userId = snapshot.metadata?.user_id || null;
        plan = snapshot.metadata?.plan || null;
        if (businessId && userId && plan) {
          // Stripe can deliver an earlier active snapshot after cancellation.
          // Deletion is terminal; other lifecycle events must use current state.
          const sub = event.type === "customer.subscription.deleted"
            ? snapshot
            : await retrieveSubscription(snapshot.id);
          const currentPlan = verifiedSubscriptionPlan(sub, snapshot.id, businessId, userId);
          plan = currentPlan;
          subscription = subscriptionState(sub, currentPlan);
        }
        break;
      }
      case "invoice.paid":
      case "invoice.payment_succeeded":
      case "invoice.payment_failed": {
        const metadata = invoiceSubscriptionMetadata(event.data.object as VersionedInvoice);
        businessId = metadata?.business_id || null;
        userId = metadata?.user_id || null;
        plan = metadata?.plan || null;
        // Status will follow via subscription.updated; we just log this event below.
        break;
      }
      default:
        // Ignore events that are not associated with this billing flow.
        break;
    }

    // Build a compact, safe metadata payload — never the full Stripe object.
    const safeMetadata: Record<string, unknown> = {
      plan,
      raw_type: event.type,
      ...(productionSandbox ? { qmaps_test_scope: "production-sandbox-v1" } : {}),
    };
    if (event.type.startsWith("invoice.")) {
      const inv = event.data.object as Stripe.Invoice;
      safeMetadata.amount_due = inv.amount_due;
      safeMetadata.amount_paid = inv.amount_paid;
      safeMetadata.currency = inv.currency;
    }

    if (businessId) {
      const applyEvent = productionSandbox ? "qmaps_apply_stripe_sandbox_billing_event" : "qmaps_apply_stripe_billing_event";
      const { data: applied, error } = await admin.rpc(applyEvent, {
        p_event_id: event.id,
        p_event_type: event.type,
        p_business_id: businessId,
        p_user_id: userId,
        p_metadata: safeMetadata,
        p_subscription: subscription,
      });
      if (error || typeof applied !== "boolean") throw new Error("Unable to apply the Stripe event transaction");
      return acknowledge(!applied);
    } else {
      console.warn("Webhook event without business_id metadata", event.id, event.type);
    }

    return acknowledge();
  } catch (err) {
    if (err instanceof SandboxModeMismatch) return stripeModeMismatch(corsHeaders);
    console.error("stripe-webhook handler error", err);
    return new Response(JSON.stringify({ error: "handler_error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
