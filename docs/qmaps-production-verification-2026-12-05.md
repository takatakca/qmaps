# QMAPS issue #17 — production verification, 5 December 2026

Signed: ChatGPT. This record separates actual production observations from
implementation and isolated CI. The owner requested the current claim/manage
API, logged-in production journeys, and an authentic Stripe Sandbox Checkout
plus webhook through the production application.

## Follow-up tracking — 5 December 2026
[QMAPS production P0 issue #266](https://github.com/takatakca/qmaps/issues/266) now specifies the exact acceptance evidence for the independent API, authenticated QA roles and actual Stripe Sandbox provider/database/UI receipts.

The manual `QMAPS production read-only verification` GitHub workflow is active and accepts the API SHA served in the real environment plus a verified public listing UUID. No such independent live workflow run was performed in this session. Do not call the site deployed or the Checkout accepted based on source CI alone.

## Additional source-only verification — 5 December 2026

The read-only `--claim-routes UUID` gate now probes the direct API
`https://api.qmaps.ca/v1/` and the browser APIs behind all three QMAPS
website domains. A protected 401 from a proxy cannot hide a 404 on the direct
API. The regression test recreates that old direct API condition.

```sh
node scripts/verify-live-routing.mjs --api-sha "$QMAPS_APPROVED_API_SHA" --claim-routes "$QMAPS_PUBLIC_LISTING_ID" --directory-pages
```

No authenticated request or mutation occurs. The expected full SHA must match
on all four origins before and after. **Source validation is not deployment.**
Last documented production claim routes returned 404 and billing returned 503.
The current session lacks access to the Coolify runtime and Stripe account.

## Live observations

At 06:41 UTC (01:41 Montréal/New York), the repository's read-only routing check
made 36 assertions: 20 passed and 16 failed. Eight failures were old-SHA checks
(before and after the probes); eight were missing claim/manage routes.

| Component | Observed result |
| --- | --- |
| GitHub main at start | `ef0b9085a523e330e3abcb9a2859e1b8c5429311` |
| Web on qmaps.ca, www.qmaps.ca, qmaps.takatak.ca | `7f3bd613d2cecd1b52c08330d3cd2de21d6c5e24` |
| API direct and through all three web origins | `6d828b39d57c808a667efefcf80ab8945956c888` |
| PostgreSQL health, public directory, pagination | Passed live |
| Anonymous preferences and account reads | Expected 401 JSON |
| Claim, owner profile, admin claims, own-claim history | 404 JSON on both public domains; expected protected 401 JSON |
| Checkout, customer portal, Stripe webhook | 503 JSON, `provider_not_configured` |

The real public listing used only for read probes and private QA bookmarks was
`0000126e-ecb9-4abd-8667-c7261fd03fa7`. Its public content was not changed.

## Customer HTTP journeys actually exercised

Between 06:43 and 06:49 UTC, two uniquely named nonadmin QA accounts were created
through the canonical production browser API. The following passed without
mocking the API or database:

- Registration returned 201 and the corresponding identity returned 200.
- The browser session response omitted bearer tokens; its host-only cookie had
  Secure, HttpOnly, Path=/, and SameSite=Strict attributes.
- Both accounts could sign in and read their own bookmarks and preferences.
- Both received the application's 403 response for the administrative console.
- Supplying the other account's expected context returned 409 in both directions.
- One account saved a bookmark, logged out, logged back in, and read the same
  saved bookmark. The other account did not see it.
- The bookmark was removed and its absence verified in both accounts.
- Every session opened by these HTTP checks was logged out; reusing its previous
  cookie returned 401.

No preference write, review, photo, listing, claim, or payment was created.
The two QA accounts remain for continued verification; their credentials and
exact identity-guarded cleanup preview are private. The cleanup preview ends
in ROLLBACK and has not run. Their test bookmark was removed.

These results prove the listed live HTTP behaviors. The connected browser timed
out, but a separate browser rendered the production account sign-in form with
its identifier/password fields, sign-in action, registration, and recovery links.
Authenticated browser journeys, merchant claim/approval/manage, administrator
success, and Classic billing journeys remain unverified in production.

## Deployment readiness and access

The initial API candidate's main CI, independent PostgreSQL suite, merchant
database suite, and old-image rollback rehearsal passed. The API resource is
the existing Coolify `qmaps-api-postgresql` Compose resource; the separate website
deployment does not update it. Before deploying, inspect the real migration
ledger, preserve the previous API image, and verify a fresh backup by restoring
it into the temporary verification database.

The standalone migration delta is 007–020. Migration 011 can supersede pending
claims already invalidated by another approved current owner; preview its exact
predicate against the target before migration. The repository rollback rehearsal
preserves the database and its migration receipts when restoring the old API
image. It does not replace checking the real target.

Coolify displayed an empty sign-in form at `https://coolify.takatak.ca/login`.
The connected Stripe service required reauthentication. The owner was asked
to sign in and reconnect while independent preparation continued. No deployment
or database migration was performed without that access.

## Stripe work prepared

The default isolated Sandbox policy rejects production return origins. The
scoped production mode is documented in
[production-sandbox-verification.md](production-sandbox-verification.md).
It requires a test key and exact QA merchant/listing/origin tuples. Checkout
and portal verify private ownership, while the webhook uses a transactional
service-only wrapper that rechecks ownership and private state for first
delivery and replay. Default billing behavior remains unchanged when the mode
is absent.

The Classic billing runtime and its migration ledger must be updated separately
from the independent API. Passing tests for these changes does not demonstrate
an authentic Checkout, a delivered Stripe event, or persisted live billing state.

Local validation used `bun install --frozen-lockfile`, matching the repository's
CI dependency versions. TypeScript and lint passed (lint retained 28 warnings,
zero errors). The focused Stripe and documentation suites passed 232 tests,
including 192 handler cases, 28 scope-policy cases, and the unchanged return-origin
tests. A separate review found no concrete defect. The pinned Deno runtime check
could not finish locally because remote imports stalled, but it passed in
GitHub Actions, including the offline signed Stripe receipt fixture. The first
PR run also passed the merchant/guest database journeys and old-image rollback
rehearsal. Its independent PostgreSQL job exposed a test-only permission error:
the fixture read private receipt fields as the deliberately restricted service
role. The receipt inspection now runs as the fixture operator, preserving the
production grants and testing the real RPC as the service role. The corrected
suite must pass on the final PR revision before merging. Current check results
are attached to [PR #265](https://github.com/takatakca/qmaps/pull/265).

## Remaining acceptance steps

1. Authenticate to the existing Coolify resource, inspect/backup the target,
   deploy the validated current API, and verify the exact image SHA plus all
   protected routes on the direct API and public origins.
2. Complete rendered customer, merchant, and admin journeys against that API;
   use only dedicated QA fixtures and verify persistence, ownership, and cleanup.
3. Identify the QMAPS Stripe Sandbox and exact Classic runtime, deploy the scoped
   functions and SQL wrapper, then complete canonical production Checkout.
   Correlate its authentic event, 2xx delivery, unique database receipt, subscription,
   replay result, portal cancellation, and QMAPS UI state.
4. Remove only the exact temporary QA data and temporary Sandbox configuration
   after final provider/database receipts are verified.

The live objective remains open until these observations are recorded.
