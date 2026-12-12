import { receiptFixture } from "./receipt-fixture.ts";

function check(condition: unknown, description: string) {
  if (!condition) throw new Error(description);
}

Deno.test("the pinned Stripe SDK verifies the exact Checkout payload before any receipt access", async () => {
  const origin = "https://qmaps-fixture.invalid";
  const signingFixture = "qmaps-local-hmac-fixture-not-a-provider-secret";
  const timestamp = 1_800_000_000;
  const eventId = "evt_qmaps_signed_fixture";
  const subscriptionId = "sub_qmaps_signed_fixture";
  const currentPrice = "price_qmaps_signed_starter";
  const metadata = { business_id: "local-listing", user_id: "local-merchant", plan: "pro" };
  const payload = JSON.stringify({
    id: eventId, object: "event", type: "checkout.session.completed", livemode: false,
    encoding_fixture: "\uFFFD",
    data: { object: { id: "cs_qmaps_signed_fixture", mode: "subscription",
      client_reference_id: metadata.business_id, subscription: subscriptionId, metadata } },
  });
  const bytes = new TextEncoder();
  const hmac = await crypto.subtle.importKey("raw", bytes.encode(signingFixture),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", hmac, bytes.encode(`${timestamp}.${payload}`));
  const signature = `t=${timestamp},v1=${Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("")}`;
  const deliver = (body: BodyInit) => new Request(origin + "/functions/v1/stripe-webhook", {
    method: "POST", headers: { "Stripe-Signature": signature }, body,
  });
  const syntheticEnv: Record<string, string> = {
    STRIPE_SECRET_KEY: "rk_test_qmaps_local_fixture",
    STRIPE_WEBHOOK_SECRET: signingFixture,
    STRIPE_STARTER_PRICE_ID: currentPrice,
    QMAPS_STRIPE_SANDBOX_ONLY: "true",
    SUPABASE_URL: origin,
    SUPABASE_SERVICE_ROLE_KEY: "qmaps-local-role-fixture",
  };

  // There is no listener or permission to reach a provider. Only the
  // subscription lookup requested by this one fixture has a mock response.
  let lookupsAtStripe = 0;
  const entry: { handler?: (request: Request) => Promise<Response> } = {};
  const real = { serve: Deno.serve, get: Deno.env.get, fetch: globalThis.fetch, now: Date.now };
  try {
    Deno.serve = ((handler: typeof entry.handler) => { entry.handler = handler; }) as typeof Deno.serve;
    Deno.env.get = name => Object.hasOwn(syntheticEnv, name) ? syntheticEnv[name] : undefined;
    Date.now = () => timestamp * 1000;
    globalThis.fetch = (input, init) => {
      const request = new Request(input, init);
      check(request.method === "GET" && request.url === `https://api.stripe.com/v1/subscriptions/${subscriptionId}`,
        "Unexpected fixture transport");
      lookupsAtStripe++;
      return Promise.resolve(Response.json({
        id: subscriptionId, customer: "cus_qmaps_signed_fixture", status: "active", metadata,
        items: { has_more: false, data: [{ price: { id: currentPrice } }] },
      }));
    };

    await import("../index.ts");
    const handler = entry.handler;
    if (!handler) throw new Error("The deployed webhook entry did not register");
    const changed = payload.replace('"plan":"pro"', '"plan":"prx"');
    check(changed !== payload && changed.length === payload.length, "Expected same-length byte change");
    const rejected = await handler(deliver(changed));
    check(rejected.status === 400 && await rejected.text() === "Invalid signature", "Changed payload was not rejected");
    check(receiptFixture.clientCreations === 0 && receiptFixture.lookups === 0 &&
      receiptFixture.receipts.length === 0 && lookupsAtStripe === 0, "Changed payload reached a read or write");

    const encoded = bytes.encode(payload);
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...encoded]);
    const withBom = await handler(deliver(bom));
    check(withBom.status === 400 && await withBom.text() === "Invalid signature",
      "A BOM added to a payload signed without a BOM was accepted");

    // Replacing the encoded replacement character by an invalid byte would
    // produce the same text under Request.text(), but different signed bytes.
    const replacementAt = encoded.findIndex((byte, i) => byte === 0xef && encoded[i + 1] === 0xbf && encoded[i + 2] === 0xbd);
    check(replacementAt >= 0, "The UTF-8 fixture has no replacement character");
    const invalidUtf8 = new Uint8Array([...encoded.slice(0, replacementAt), 0xff, ...encoded.slice(replacementAt + 3)]);
    const malformed = await handler(deliver(invalidUtf8));
    check(malformed.status === 400 && await malformed.text() === "Invalid signature",
      "Invalid UTF-8 was authenticated after lossy decoding");
    check(receiptFixture.clientCreations === 0 && receiptFixture.lookups === 0 &&
      receiptFixture.receipts.length === 0 && lookupsAtStripe === 0,
    "BOM or invalid UTF-8 reached persistent storage or provider transport");

    const valid = await handler(deliver(payload));
    check(valid.status === 200 && (await valid.json()).received === true, "Signed Checkout was not acknowledged");
    const replay = await handler(deliver(payload));
    check(replay.status === 200 && (await replay.json()).duplicate === true, "Signed replay was not deduplicated");
    check(lookupsAtStripe === 1 && receiptFixture.lookups === 2 &&
      receiptFixture.receipts.length === 1, "Incorrect verified receipt count");
    const [record] = receiptFixture.receipts;
    const state = record.p_subscription as Record<string, unknown> | null;
    const receipt = record.p_metadata as Record<string, unknown>;
    check(record.p_event_id === eventId && record.p_event_type === "checkout.session.completed" &&
      record.p_business_id === metadata.business_id && record.p_user_id === metadata.user_id &&
      state?.provider_subscription_id === subscriptionId && receipt.plan === metadata.plan,
    "Signed Checkout receipt did not retain the exact scope");
    check(state?.plan === "starter", "The current Stripe price did not determine the subscription plan");
  } finally {
    Deno.serve = real.serve;
    Deno.env.get = real.get;
    globalThis.fetch = real.fetch;
    Date.now = real.now;
  }
});
