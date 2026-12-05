# Stripe Sandbox verification on the production QMAPS application

The owner requested a real Sandbox Checkout and webhook through the deployed
`qmaps.ca` merchant application on 2026-12-05 (issue #17). This procedure uses
Stripe test payments and a dedicated private QA listing. A successful local
test, a synthetic signed event, and a Checkout return URL are separate from
the live provider and database evidence required below.

The ordinary isolated-staging workflow remains documented in
[preproduction-verification-stripe-sandbox.md](preproduction-verification-stripe-sandbox.md).
Its default rejection of production return origins remains in force unless the
explicit scoped mode below is configured.

## Runtime and identities

The production billing endpoints belong to the existing Classic merchant
runtime at `https://qmaps.ca/qmaps-api/functions/v1/`. They use its Auth service,
PostgreSQL billing tables, and Edge functions. The independent API at
`api.qmaps.ca`, `/compte`, and `/console` has a separate account/session system.
Deploying the independent API does not configure Stripe or authenticate the
Classic merchant application.

Before enabling the scoped mode, identify the existing QMAPS Classic runtime,
the authorized Stripe account and Sandbox, its webhook destination, and one
dedicated QA merchant who owns one private listing (`is_active = false`). Record
the exact account/listing IDs privately. Verify that the runtime does not have
an active real-money billing configuration; this scoped mode deliberately
rejects merchants outside the configured test scope.

## Configuration

Keep existing Auth, service-role, Stripe price, and webhook variables in the
runtime's private configuration. Use the same identified Sandbox for all
Stripe objects. Prices must be distinct, active, recurring, and licensed.

| Server variable | Required value |
| --- | --- |
| `QMAPS_STRIPE_SANDBOX_ONLY` | `true` |
| `QMAPS_STRIPE_PRODUCTION_SANDBOX` | `true` |
| `QMAPS_STRIPE_PRODUCTION_SANDBOX_SCOPES` | JSON array of exact merchant/listing/origin tuples, shown below |
| `STRIPE_SECRET_KEY` | The QMAPS Sandbox test key (`sk_test_` or `rk_test_`) |
| `STRIPE_WEBHOOK_SECRET` | Signing secret for this Sandbox's exact QMAPS destination |
| `STRIPE_STARTER_PRICE_ID`, `STRIPE_PRO_PRICE_ID`, `STRIPE_PREMIUM_PRICE_ID` | The corresponding prices in this Sandbox |

Scope shape (replace both placeholders with the verified private fixture UUIDs):

```json
[
  {
    "user_id": "<qa-merchant-uuid>",
    "business_id": "<private-qa-listing-uuid>",
    "origin": "https://qmaps.ca"
  }
]
```

Add a separate tuple for `https://www.qmaps.ca` only if testing that origin.
An absent Origin, a different tuple, incomplete configuration, or a non-test
key fails closed. Scope applies before Checkout reservation/provider calls
and before webhook receipt lookup or persistence. Ordinary merchants cannot
use this runtime while the scoped verification mode is active.

The webhook validates the Stripe signature and test mode, checks event and
retrieved-subscription identities, and calls the scoped transactional RPC.
That RPC locks the exact listing, verifies its current owner and private state,
and applies the existing billing transaction. A listing transfer or publication
cannot create a test entitlement for an unrelated or public listing.

## Deploy the matching database and functions

1. Record the current function revision and database migration ledger, and
   verify a fresh private backup on the actual Classic target.
2. Apply the existing billing receipt, transaction, replacement-subscription,
   terminal-state, and Checkout reservation migrations described in the
   [staging procedure](preproduction-verification-stripe-sandbox.md#configurer-la-préproduction).
   Inspect duplicate Stripe event IDs before the unique receipt migration.
3. Apply `20261205070000_scope_production_stripe_sandbox.sql`. The normal
   `qmaps_apply_stripe_billing_event` path is retained; the new service-only
   `qmaps_apply_stripe_sandbox_billing_event` adds the private-fixture boundary.
4. Deploy `create-merchant-checkout-session`,
   `create-merchant-billing-portal-session`, `stripe-webhook`, and their shared
   modules from the same validated commit. Retain the Edge router `main`.
   The existing self-hosted installer is described in
   [ops/self-host/README.md](../ops/self-host/README.md).
5. Configure the exact scopes and private Sandbox credentials. Register
   `https://qmaps.ca/qmaps-api/functions/v1/stripe-webhook` in that Sandbox,
   with API version `2024-06-20`, and enable its customer portal.

Use the consumed events `checkout.session.completed`,
`customer.subscription.created`, `customer.subscription.updated`,
`customer.subscription.deleted`, `invoice.payment_succeeded`, and
`invoice.payment_failed`. `invoice.paid`, subscription pause, and subscription
resume are also supported. The webhook authenticates the Stripe signature;
Checkout and portal additionally require the authenticated merchant.

## Required live evidence

1. Sign into the canonical production merchant application using the dedicated
   Classic QA account. Open `/merchant/billing/plans` for its private listing.
2. Start Checkout through QMAPS. Confirm the named Sandbox, plan, amount, and
   interval at Stripe. Complete it with a Stripe public test payment method.
3. Observe the return to `https://qmaps.ca/merchant/billing?checkout=success`.
   Then confirm an authentic `checkout.session.completed` delivery returns 2xx.
4. In the actual Classic database, correlate that exact event, subscription,
   merchant, and listing. Require one `merchant_billing_events` receipt and
   the same `merchant_subscriptions` subscription with the expected plan/state.
   Use the scoped receipt query in the staging procedure against only these
   explicitly authorized QA records.
5. Replay the exact delivered event. Require HTTP 200 with `duplicate: true`,
   exactly one receipt, and unchanged subscription state.
6. Reload and reconnect the QA merchant. Confirm the webhook-backed state in
   QMAPS. A second QA merchant must not read the first merchant's billing state
   or open Checkout/portal for its listing.
7. Open the Sandbox portal and cancel the test subscription. Verify the
   resulting provider delivery, database state, and QMAPS UI. An end-of-period
   cancellation is recorded distinctly from an already canceled subscription.

Store correlation IDs privately. Public evidence records the deployed commit,
origin, named Sandbox, HTTP status, uniqueness result, and outcome; it excludes
keys, signing secrets, cookies, recovery codes, Checkout URLs, and card data.

## Finish and remove temporary configuration

Cancel subscriptions and expire any remaining sessions created by this run in
the identified Sandbox. Confirm final webhook persistence before disabling
the destination or removing its scope. Preserve the minimal evidence required
to correlate the run, then clean up only the exact QA records according to the
project's retention policy. Never select cleanup targets by a broad name prefix.

Remove both production-Sandbox variables together and restore the recorded
runtime configuration. Do not replace a Sandbox key with a live key as part of
this verification. Recheck the public site, API release, and ordinary billing
configuration after cleanup.

Implementation and CI results establish readiness to run this procedure.
Mark the live objective complete only after the provider, database, and browser
observations above exist for the same production run.
