import assert from "node:assert/strict";
import { randomBytes, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { hostname } from "node:os";

const internal = process.argv[2] === "--inside-disposable";

if (!internal) {
  const [apiContainer, dbContainer, ...extra] = process.argv.slice(2);
  assert.equal(extra.length, 0, "Supply only the two disposable Docker container IDs");
  const [{ verifyDisposableRoutingStack }, { verifyStripeRouting }] = await Promise.all([
    import("./disposable-routing-stack.mjs"), import("./stripe-routing-smoke.mjs"),
  ]);
  const { localApi, docker } = verifyDisposableRoutingStack(apiContainer, dbContainer);
  // The signed fixture below starts an injected router. Separately prove that
  // the running API image dispatches these paths without a provider operation.
  await verifyStripeRouting(localApi);
  console.log("QMAPS Stripe routing: six GET-only refusals verified on the running disposable API.");
  // Run beside the production modules and dependencies without publishing a
  // database port or adding a configurable fake provider to the application.
  const constraint = "qmaps_http_rollback_" + randomBytes(8).toString("hex");
  const faultSql = sql => docker([
    "exec", "-i", dbContainer, "psql", "-X", "-q", "-U", "postgres", "-d", "qmaps",
    "-v", "ON_ERROR_STOP=1", "-v", `constraint_name=${constraint}`, "-f", "-",
  ], "SET lock_timeout='5s';\n" + sql);
  // This temporary constraint injects a failure after receipt insertion. It is
  // not a production migration; NOT VALID preserves pre-existing fixture rows.
  faultSql(`ALTER TABLE public.merchant_subscriptions ADD CONSTRAINT :"constraint_name"
    CHECK (plan <> 'qmaps_http_force_rollback') NOT VALID;`);
  let output;
  try {
    output = docker([
      "exec", "-i", "--workdir", "/app",
      "-e", `QMAPS_TEST_DISPOSABLE_API_ID=${apiContainer}`,
      apiContainer, "node", "--input-type=module", "-", "--inside-disposable",
    ], readFileSync(new URL(import.meta.url), "utf8"));
  } finally {
    faultSql('ALTER TABLE public.merchant_subscriptions DROP CONSTRAINT :"constraint_name";');
  }
  const result = JSON.parse(output.trim().split("\n").at(-1));
  assert.equal(result.kind, "qmaps-stripe-http-disposable");
  assert.equal(result.sessionsRevoked, 4);
  assert.deepEqual(result.fixtures.map(fixture => fixture.plan), ["pro", "starter"]);
  for (const fixture of result.fixtures) {
    for (const key of ["placeId", "userId"]) assert.match(fixture[key], /^[0-9a-f-]{36}$/);
    for (const key of ["eventId", "subscriptionId"]) assert.match(fixture[key], /^[A-Za-z0-9_]+$/);
    const canceled = fixture.plan === "pro";
    const terminalStatus = canceled ? "canceled" : "incomplete_expired";
    const storedStatus = canceled ? "canceled" : "incomplete";
    const terminalEventType = canceled ? "customer.subscription.deleted" : "customer.subscription.updated";
    const terminalEventId = fixture.eventId + (canceled ? "_deleted" : "_expired");
    assert.equal(fixture.terminalEventId, terminalEventId);
    const receipt = JSON.parse(docker([
      "exec", "-i", dbContainer, "psql", "-X", "-qAt", "-U", "postgres", "-d", "qmaps",
      "-v", "ON_ERROR_STOP=1", "-v", `place_id=${fixture.placeId}`, "-v", `user_id=${fixture.userId}`,
      "-v", `event_id=${fixture.eventId}`, "-v", `subscription_id=${fixture.subscriptionId}`,
      "-v", `terminal_event_id=${terminalEventId}`, "-v", `terminal_type=${terminalEventType}`,
      "-v", `terminal_status=${terminalStatus}`, "-v", `stored_status=${storedStatus}`, "-v", `plan=${fixture.plan}`, "-f", "-",
    ], `select json_build_object(
      'receipts', (select count(*) from public.merchant_billing_events
        where business_id=:'place_id'::uuid and user_id=:'user_id'::uuid
          and provider='stripe' and provider_event_id=:'event_id'
          and event_type='checkout.session.completed'),
      'terminalReceipts', (select count(*) from public.merchant_billing_events
        where business_id=:'place_id'::uuid and user_id=:'user_id'::uuid
          and provider='stripe' and event_type=:'terminal_type' and provider_event_id=:'terminal_event_id'),
      'subscription', exists(select 1 from public.merchant_subscriptions
        where business_id=:'place_id'::uuid and user_id=:'user_id'::uuid
          and provider='stripe' and provider_subscription_id=:'subscription_id'
          and plan=:'plan' and status=:'stored_status' and stripe_terminal_status=:'terminal_status'),
      'attempts', (select count(*) from qmaps_billing_private.checkout_attempts
        where business_id=:'place_id'::uuid and user_id=:'user_id'::uuid)
    );`));
    assert.deepEqual(receipt, { receipts: 1, terminalReceipts: 1, subscription: true, attempts: 1 },
      "Each isolated owner must retain their reservation, exact signed receipts and matching subscription state");
  }
  console.log("QMAPS Stripe HTTP: real QMAPS sessions and PostgreSQL, native/browser isolation, raw signatures, transaction rollback, replay and four revoked sessions verified with an offline provider.");
  console.log("QMAPS Stripe lifecycle: signed cancellation, one durable terminal receipt, canceled owner projection and idempotent replay verified with an offline provider.");
  console.log("QMAPS Stripe initial expiry: ordinary incomplete blocked, signed terminal receipt projected to native/browser owners, same subscription reconciled before a new offline Checkout.");
} else {
  // This branch is streamed into the exact container already inspected above.
  const container = process.env.QMAPS_TEST_DISPOSABLE_API_ID;
  assert.ok(/^[a-f0-9]{64}$/.test(container ?? "") && hostname() === container.slice(0, 12),
    "The internal test may run only inside its inspected disposable API container");
  assert.equal(process.env.PGHOST, "qmaps-db");
  assert.equal(process.env.PGDATABASE, "qmaps");
  assert.equal(process.env.PGUSER, "qmaps_gateway");

  const [{ default: pg }, { default: Stripe }, { ApiError }, { createStripeBillingRouter }] = await Promise.all([
    import("pg"), import("stripe"), import("./accounts.mjs"), import("./stripe-billing-http.mjs"),
  ]);
  const pool = new pg.Pool({ max: 3, connectionTimeoutMillis: 4_000, statement_timeout: 8_000 });
  let billingStoreReadsOrWrites = 0;
  const query = pool.query.bind(pool);
  pool.query = (statement, ...parameters) => {
    const sql = typeof statement === "string" ? statement : statement.text;
    if (/qmaps_private\.billing_/.test(sql)) billingStoreReadsOrWrites++;
    return query(statement, ...parameters);
  };
  const base = "http://127.0.0.1:3000";
  const allowedOrigin = "https://checkout-qa.test.invalid";
  const suffix = randomBytes(8).toString("hex");
  const webhookSecret = "qmaps-local-signing-fixture-not-a-provider-secret";
  const stripeKey = "rk_test_qmaps_local_http_fixture";
  const configuration = {
    STRIPE_SECRET_KEY: stripeKey,
    STRIPE_WEBHOOK_SECRET: webhookSecret,
    STRIPE_STARTER_PRICE_ID: "price_qmaps_http_starter",
    STRIPE_PRO_PRICE_ID: "price_qmaps_http_pro",
    STRIPE_PREMIUM_PRICE_ID: "price_qmaps_http_premium",
    QMAPS_STRIPE_SANDBOX_ONLY: "true",
    QMAPS_ALLOWED_RETURN_ORIGINS: allowedOrigin,
    QMAPS_BROWSER_ORIGINS: allowedOrigin,
  };
  const getEnv = name => configuration[name];
  const signing = new Stripe(stripeKey, { apiVersion: "2024-06-20" });
  const calls = [];
  const checkoutSessions = new Map();
  const subscriptions = new Map();
  const sessionByIdempotencyKey = new Map();
  const openedSessions = [];
  const fixtures = [];
  let sessionsRevoked = 0;
  let localBilling;
  let server;

  const createStripe = (key, options) => {
    assert.equal(key, stripeKey, "Only the non-provider fixture key is accepted");
    assert.equal(options.apiVersion, "2024-06-20");
    calls.push("client");
    return {
      webhooks: {
        constructEventAsync: (...args) => signing.webhooks.constructEventAsync(...args),
      },
      prices: { retrieve: async id => {
        calls.push("price");
        assert.ok(Object.entries(configuration).some(([name, value]) => name.endsWith("_PRICE_ID") && value === id));
        return { id, active: true, type: "recurring", recurring: { usage_type: "licensed" }, livemode: false };
      } },
      checkout: { sessions: {
        create: async (parameters, requestOptions) => {
          calls.push("checkout-create");
          assert.equal(parameters.mode, "subscription");
          assert.equal(parameters.line_items.length, 1);
          assert.equal(parameters.line_items[0].quantity, 1);
          const account = allowedOrigin + "/compte?onglet=commerces&fiche=" + parameters.client_reference_id + "&mode=gestion";
          assert.equal(parameters.success_url, account + "&facturation=success");
          assert.equal(parameters.cancel_url, account + "&facturation=cancel");
          assert.deepEqual(parameters.subscription_data.metadata, parameters.metadata);
          const prior = sessionByIdempotencyKey.get(requestOptions.idempotencyKey);
          if (prior) return { id: prior, livemode: false };
          const id = `cs_qmaps_http_${suffix}_${checkoutSessions.size + 1}`;
          const row = {
            ...parameters, id, livemode: false, status: "open", url: `https://checkout.stripe.invalid/${id}`,
            line_items: { has_more: false, data: [{ quantity: 1, price: { id: parameters.line_items[0].price, livemode: false } }] },
          };
          checkoutSessions.set(id, row);
          sessionByIdempotencyKey.set(requestOptions.idempotencyKey, id);
          return { id, livemode: false };
        },
        retrieve: async id => {
          calls.push("checkout-read");
          assert.ok(checkoutSessions.has(id), "Unknown local Checkout session");
          return structuredClone(checkoutSessions.get(id));
        },
      } },
      subscriptions: { retrieve: async id => {
        calls.push("subscription-read");
        assert.ok(subscriptions.has(id), "Unknown local subscription");
        return structuredClone(subscriptions.get(id));
      } },
      billingPortal: { sessions: { create: async parameters => {
        calls.push("portal-create");
        assert.ok([...subscriptions.values()].some(subscription => subscription.customer === parameters.customer));
        const subscription = [...subscriptions.values()].find(row => row.customer === parameters.customer);
        assert.equal(parameters.return_url, allowedOrigin + "/compte?onglet=commerces&fiche=" +
          subscription.metadata.business_id + "&mode=gestion&facturation=portal");
        return { url: `https://billing.stripe.invalid/${parameters.customer}`, livemode: false };
      } } },
    };
  };

  async function call(origin, path, { method = "POST", token, cookie, body, raw, headers = {}, status = 200 } = {}) {
    assert.equal(new URL(origin).hostname, "127.0.0.1", "HTTP tests must remain on loopback");
    const requestHeaders = { ...headers };
    if (token) requestHeaders.Authorization = "Bearer " + token;
    if (cookie) requestHeaders.Cookie = cookie;
    if (body !== undefined) requestHeaders["Content-Type"] = "application/json";
    const response = await fetch(origin + path, {
      method, headers: requestHeaders, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
      redirect: "error", signal: AbortSignal.timeout(10_000),
    });
    assert.equal(response.status, status, `${method} ${path.split("?")[0]}: expected ${status}`);
    if (origin === localBilling) {
      assert.match(response.headers.get("cache-control") ?? "", /\bprivate\b/i);
      assert.match(response.headers.get("cache-control") ?? "", /\bno-store\b/i);
      assert.equal(response.headers.get("access-control-allow-origin"), null, "Node billing must not inherit wildcard Edge CORS");
    }
    const text = await response.text();
    const json = text && /^application\/json\b/i.test(response.headers.get("content-type") ?? "") ? JSON.parse(text) : null;
    return { response, text, json };
  }

  async function fixture(label, plan) {
    const handle = `qa-stripe-${label}-${suffix}`;
    const password = randomBytes(24).toString("base64url");
    const registered = await call(base, "/v1/accounts/register", { body: { handle, password }, status: 201 });
    const { token, user_id: userId } = registered.json;
    assert.ok(typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token), "Missing local native session");
    openedSessions.push({ token });
    const signedIn = await call(base, "/v1/browser/accounts/login", {
      body: { handle, password }, headers: { Origin: "https://qmaps.ca" },
    });
    assert.equal(signedIn.json.user_id, userId);
    const cookie = /^(__Host-qmaps_session=[A-Za-z0-9_-]{43})(?:;|$)/.exec(signedIn.response.headers.get("set-cookie") ?? "")?.[1];
    assert.ok(cookie, "Missing local browser session");
    openedSessions.push({ cookie });
    const { json: terms } = await call(base, "/v1/me/publication-terms", { method: "GET", token });
    assert.equal((await call(base, "/v1/me/publication-terms", { method: "PUT", token, body: { version: terms.version } })).json.accepted, true);
    const { json: place } = await call(base, "/v1/places", {
      token, body: { name: `Stripe HTTP fixture ${label} ${suffix}`, city: "Laval", address: "Adresse de recette isolée" }, status: 201,
    });
    return { token, cookie, userId, placeId: place.id, plan };
  }

  function billingPath(actor, operation, browser, account = actor.userId) {
    return `/v1/${browser ? "browser/" : ""}places/${actor.placeId}/billing/${operation}?account=${account}`;
  }

  async function billing(actor, operation, { browser = false, member = actor, account = actor.userId, body,
    status = 200, origin = allowedOrigin, ...extra } = {}) {
    return call(localBilling, billingPath(actor, operation, browser, account), {
      token: browser ? undefined : member?.token, cookie: browser ? member?.cookie : undefined,
      body: ["GET", "HEAD"].includes(extra.method) ? undefined : body ?? {
        ...(operation === "checkout" ? { plan: actor.plan } : {}), billingJourney: "qmaps-account-v1",
      },
      headers: { Origin: origin }, status, ...extra,
    });
  }

  async function withoutProvider(action) {
    const previous = calls.length;
    const result = await action();
    assert.equal(calls.length, previous, "A refused request reached the provider adapter");
    return result;
  }

  async function ownSubscription(actor, expectedPlan, expectedStatus = "active", browser = false) {
    const { json, response } = await call(base, billingPath(actor, "subscription", browser), {
      method: "GET", ...(browser ? { cookie: actor.cookie } : { token: actor.token }),
    });
    assert.match(response.headers.get("cache-control"), /\bprivate, no-store\b/);
    assert.deepEqual(Object.keys(json).sort(), ["billingJourney", "canOpenStripePortal", "placeId", "subscription"]);
    assert.equal(json.placeId, actor.placeId, "Billing projection must be for the exact owned listing");
    assert.equal(json.billingJourney, "qmaps-account-v1");
    assert.equal(json.canOpenStripePortal, expectedPlan !== null);
    if (expectedPlan === null) assert.equal(json.subscription, null);
    else {
      assert.deepEqual(Object.keys(json.subscription).sort(),
        ["cancelAtPeriodEnd", "currentPeriodEnd", "currentPeriodStart", "plan", "status"]);
      assert.equal(json.subscription.plan, expectedPlan);
      assert.equal(json.subscription.status, expectedStatus, "Owner billing projection must preserve the verified lifecycle state");
    }
    return json.subscription;
  }

  function eventFor(actor, checkoutId) {
    const subscriptionId = `sub_qmaps_http_${suffix}_${fixtures.indexOf(actor) + 1}`;
    const eventId = `evt_qmaps_http_${suffix}_${fixtures.indexOf(actor) + 1}`;
    const customer = `cus_qmaps_http_${suffix}_${fixtures.indexOf(actor) + 1}`;
    const metadata = structuredClone(checkoutSessions.get(checkoutId).metadata);
    subscriptions.set(subscriptionId, {
      id: subscriptionId, customer, status: actor.plan === "starter" ? "incomplete" : "active", metadata, livemode: false,
      current_period_start: 1_800_000_000, current_period_end: 1_802_592_000, cancel_at_period_end: false,
    });
    Object.assign(actor, { eventId, subscriptionId, customer });
    const event = { id: eventId, object: "event", type: "checkout.session.completed", livemode: false,
      data: { object: { id: checkoutId, mode: "subscription", subscription: subscriptionId,
        client_reference_id: actor.placeId, metadata, fixture_note: "Événement local — espaces préservés" } } };
    // Whitespace and UTF-8 make reparsing/reserializing the signed payload observable.
    return JSON.stringify(event, null, 2) + "\n";
  }

  function signature(raw) {
    const timestamp = Math.floor(Date.now() / 1000);
    const digest = createHmac("sha256", webhookSecret).update(`${timestamp}.${raw}`, "utf8").digest("hex");
    return `t=${timestamp},v1=${digest}`;
  }

  async function webhook(raw, { signed = signature(raw), path = "/v1/billing/stripe/webhook", status = 200 } = {}) {
    const headers = { "Content-Type": "application/json", Origin: allowedOrigin };
    if (signed) headers["Stripe-Signature"] = signed;
    return call(localBilling, path, { raw, headers, status });
  }

  try {
    const router = createStripeBillingRouter({ pool, getEnv, createStripe });
    server = createServer(async (req, res) => {
      try {
        if (await router(req, res)) return;
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Introuvable" }));
      } catch (error) {
        res.writeHead(error instanceof ApiError ? error.status : 500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: error instanceof ApiError ? error.message : "Requête impossible" }));
      }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    localBilling = `http://127.0.0.1:${server.address().port}`;
    fixtures.push(await fixture("a", "pro"), await fixture("b", "starter"));
    const [owner, other] = fixtures;

    for (const browser of [false, true]) {
      for (const operation of ["checkout", "portal"]) {
        await withoutProvider(() => billing(owner, operation, { browser, member: null, status: 401 }));
        await withoutProvider(() => billing(owner, operation, { browser, account: other.userId, status: 409 }));
        await withoutProvider(() => billing(owner, operation, { browser, member: other, account: other.userId, status: 403 }));
        await withoutProvider(() => billing(owner, operation, { browser,
          body: { ...(operation === "checkout" ? { plan: owner.plan } : {}), business_id: other.placeId, user_id: other.userId }, status: 400 }));
        for (const billingJourney of ["classic", null]) {
          await withoutProvider(() => billing(owner, operation, { browser,
            body: { ...(operation === "checkout" ? { plan: owner.plan } : {}), billingJourney }, status: 400 }));
        }
      }
    }
    for (const operation of ["checkout", "portal"]) {
      await withoutProvider(() => billing(owner, operation, { browser: true, origin: "https://untrusted.invalid", status: 403 }));
      await withoutProvider(() => billing(owner, operation, { method: "GET", body: undefined, status: 405 }));
    }
    await withoutProvider(() => call(localBilling, billingPath(owner, "checkout", true), {
      token: owner.token, body: { plan: owner.plan }, headers: { Origin: allowedOrigin }, status: 401,
    }));
    await withoutProvider(() => call(localBilling, billingPath(owner, "checkout", false), {
      cookie: owner.cookie, body: { plan: owner.plan }, headers: { Origin: allowedOrigin }, status: 401,
    }));
    await withoutProvider(() => call(localBilling, billingPath(owner, "checkout", false), {
      token: owner.token, raw: "{", headers: { "Content-Type": "application/json", Origin: allowedOrigin }, status: 400,
    }));
    await withoutProvider(() => billing(owner, "checkout", { body: { plan: "x".repeat(32 * 1024) }, status: 413 }));
    configuration.STRIPE_SECRET_KEY = undefined;
    for (const operation of ["checkout", "portal"]) {
      await withoutProvider(() => billing(owner, operation, { member: null, status: 401 }));
      assert.equal((await withoutProvider(() => billing(owner, operation, { status: 503 }))).json.error, "provider_not_configured");
    }
    assert.equal((await withoutProvider(() => webhook("{}", { status: 503 }))).json.error, "provider_not_configured");
    configuration.STRIPE_SECRET_KEY = stripeKey;

    await billing(owner, "portal", { status: 404 });
    for (const [index, actor] of fixtures.entries()) {
      const browser = index === 1;
      const sessionsBefore = checkoutSessions.size;
      const [checkout, concurrent] = await Promise.all([
        billing(actor, "checkout", { browser }),
        billing(actor, "checkout", { browser }),
      ]);
      assert.deepEqual(concurrent.json, checkout.json, "Concurrent first Checkouts must return the same session");
      assert.equal(checkout.json.billingJourney, "qmaps-account-v1");
      // Both requests may POST with the same provider idempotency key. Count
      // unique sessions, not invocations of the injected provider method.
      assert.equal(checkoutSessions.size, sessionsBefore + 1, "Concurrent first Checkouts created different provider sessions");
      assert.match(checkout.json.id, /^cs_qmaps_http_/);
      const row = checkoutSessions.get(checkout.json.id);
      assert.equal(row.metadata.user_id, actor.userId);
      assert.equal(row.metadata.business_id, actor.placeId);
      assert.equal(row.metadata.plan, actor.plan);
      const creations = calls.filter(call => call === "checkout-create").length;
      const repeated = await billing(actor, "checkout", { browser });
      assert.deepEqual(repeated.json, checkout.json);
      assert.equal(calls.filter(call => call === "checkout-create").length, creations, "A repeated click created another Checkout");
      const legacyClient = await billing(actor, "checkout", { browser, body: { plan: actor.plan } });
      assert.deepEqual(legacyClient.json, checkout.json, "An existing API client must keep the same Node session");
      assert.equal(calls.filter(call => call === "checkout-create").length, creations);
      const raw = eventFor(actor, checkout.json.id);
      if (index === 0) {
        assert.equal((await webhook(raw, { signed: null, status: 400 })).text, "Missing signature");
        const altered = raw.replace('"plan": "pro"', '"plan": "prx"');
        assert.notEqual(altered, raw);
        assert.equal(Buffer.byteLength(altered), Buffer.byteLength(raw));
        const reads = calls.filter(call => call === "subscription-read").length;
        assert.equal((await webhook(altered, { signed: signature(raw), status: 400 })).text, "Invalid signature");
        assert.equal(calls.filter(call => call === "subscription-read").length, reads);
        const storeCalls = billingStoreReadsOrWrites;
        const withBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(raw, "utf8")]);
        await webhook(withBom, { signed: signature(raw), status: 400 });
        assert.equal(calls.filter(call => call === "subscription-read").length, reads, "BOM-prefixed bytes reached a subscription read");
        assert.equal(billingStoreReadsOrWrites, storeCalls, "BOM-prefixed bytes reached billing persistence");
        const invalidUtf8 = Buffer.from(raw, "utf8");
        const accented = invalidUtf8.indexOf(Buffer.from("É", "utf8"));
        assert.ok(accented >= 0);
        invalidUtf8[accented] = 0xff;
        // A signature over the replacement-text form must not authorize the
        // invalid wire bytes through a forgiving UTF-8 decoder.
        await webhook(invalidUtf8, { signed: signature(invalidUtf8.toString("utf8")), status: 400 });
        assert.equal(calls.filter(call => call === "subscription-read").length, reads, "Invalid UTF-8 reached a subscription read");
        assert.equal(billingStoreReadsOrWrites, storeCalls, "Invalid UTF-8 reached billing persistence");
        await withoutProvider(() => webhook(raw, { path: "/v1/browser/billing/stripe/webhook", status: 404 }));
        await withoutProvider(() => webhook("x".repeat(256 * 1024 + 1), { status: 413 }));
        await ownSubscription(actor, null);
      } else {
        // The SQL function inserts the receipt before the subscription. A bad
        // plan makes the latter fail, so the receipt must roll back as well.
        subscriptions.get(actor.subscriptionId).metadata.plan = "qmaps_http_force_rollback";
        await webhook(raw, { status: 500 });
        await ownSubscription(actor, null);
        subscriptions.get(actor.subscriptionId).metadata.plan = actor.plan;
      }
      const delivered = await webhook(raw);
      assert.equal(delivered.json.received, true);
      assert.notEqual(delivered.json.duplicate, true, "A failed transaction left a receipt blocking retry");
      const initialStatus = actor.plan === "starter" ? "incomplete" : "active";
      await ownSubscription(actor, actor.plan, initialStatus);
      assert.deepEqual((await webhook(raw)).json, { received: true, duplicate: true });
      await ownSubscription(actor, actor.plan, initialStatus);
      const portal = await billing(actor, "portal", { browser, ...(index === 0 ? { body: {} } : {}) });
      assert.equal(portal.json.billingJourney, "qmaps-account-v1");
      assert.equal(portal.json.url, `https://billing.stripe.invalid/${actor.customer}`);
      const beforeBlocked = calls.filter(call => call === "checkout-create").length;
      assert.equal((await billing(actor, "checkout", { browser, status: 409 })).json.error, "subscription_exists");
      assert.equal(calls.filter(call => call === "checkout-create").length, beforeBlocked,
        "Do not start a Checkout while the initial Stripe subscription is incomplete");
      if (index === 0) {
        // The deletion snapshot travels through the same offline SDK signature
        // verification and real PostgreSQL adapter as the Checkout event.
        actor.terminalEventId = actor.eventId + "_deleted";
        const snapshot = { ...subscriptions.get(actor.subscriptionId), object: "subscription", status: "canceled" };
        const deletion = JSON.stringify({ id: actor.terminalEventId, object: "event", livemode: false,
          type: "customer.subscription.deleted", data: { object: snapshot } });
        const previousCalls = calls.length;
        assert.deepEqual((await webhook(deletion)).json, { received: true });
        const canceled = await ownSubscription(actor, actor.plan, "canceled");
        assert.deepEqual((await webhook(deletion)).json, { received: true, duplicate: true });
        assert.deepEqual(await ownSubscription(actor, actor.plan, "canceled"), canceled);
        assert.ok(calls.slice(previousCalls).every(call => call === "client"),
          "A terminal deletion and its replay must not invoke a Stripe provider operation");
      } else {
        actor.terminalEventId = actor.eventId + "_expired";
        const current = subscriptions.get(actor.subscriptionId);
        current.status = "incomplete_expired";
        // The signed delivery is a trigger to read current Stripe state, not a
        // substitute for that read. Leave the envelope at the earlier status.
        const expiry = JSON.stringify({ id: actor.terminalEventId, object: "event", livemode: false,
          type: "customer.subscription.updated", data: { object: { ...current, object: "subscription", status: "incomplete" } } });
        const previousCalls = calls.length;
        assert.deepEqual((await webhook(expiry)).json, { received: true });
        const expired = await ownSubscription(actor, actor.plan, "incomplete_expired");
        assert.deepEqual(await ownSubscription(actor, actor.plan, "incomplete_expired", true), expired);
        assert.deepEqual((await webhook(expiry)).json, { received: true, duplicate: true });
        assert.deepEqual(calls.slice(previousCalls).filter(call => call !== "client"), ["subscription-read"],
          "Only the first signed delivery reads Stripe state, and the owner reads never do");

        const original = checkoutSessions.get(checkout.json.id);
        Object.assign(original, { status: "complete", subscription: actor.subscriptionId });
        const resumed = await billing(actor, "checkout", { browser });
        assert.notEqual(resumed.json.id, checkout.json.id, "The terminal subscription must not reuse its Checkout session");
        assert.equal(checkoutSessions.get(resumed.json.id).customer, actor.customer);
        assert.equal(calls.filter(call => call === "checkout-create").length, beforeBlocked + 1);
        assert.deepEqual(await ownSubscription(actor, actor.plan, "incomplete_expired", true), expired,
          "Starting a fresh Checkout does not imply a paid subscription");
      }
    }
  } finally {
    const failures = [];
    for (const session of openedSessions) {
      try {
        await call(base, `/v1/${session.cookie ? "browser/" : ""}accounts/logout`, {
          ...session, headers: { Origin: "https://qmaps.ca" }, status: 204,
        });
        const actor = fixtures.find(actor => actor.token === session.token || actor.cookie === session.cookie);
        if (actor && localBilling) await withoutProvider(() => billing(actor, "checkout", { browser: Boolean(session.cookie), status: 401 }));
        sessionsRevoked++;
      } catch (error) { failures.push(error); }
    }
    if (server) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    await pool.end();
    assert.equal(failures.length, 0, "All local native/browser sessions must be revoked");
  }
  console.log(JSON.stringify({ kind: "qmaps-stripe-http-disposable", sessionsRevoked,
    fixtures: fixtures.map(({ placeId, userId, plan, eventId, subscriptionId, terminalEventId }) => ({
      placeId, userId, plan, eventId, subscriptionId, terminalEventId,
    })) }));
}
