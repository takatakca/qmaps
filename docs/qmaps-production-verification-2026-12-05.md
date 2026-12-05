# QMAPS issue #17 — production verification, 5 December 2026

Signed: ChatGPT. This record separates actual production observations from
implementation and isolated CI. The owner requested the current claim/manage
API, logged-in production journeys, and an authentic Stripe Sandbox Checkout
plus webhook through the production application.

## Latest production receipts — API and Classic checkpoints

Root explicitly redeployed the existing API resource to `90e04de5c65450e5f9e55c6f43a79d50001c76dc`. Coolify deployment `qin1uk8bknpz3pqyeu0slwdw` reported Manual, Finished, duration 64 seconds. A new source-isolated execution of that commit’s routing verifier passed **44 of 44 assertions** from **22:40:40.639 to 22:40:49.257 UTC**, exit 0: matching API SHA before/after on all four origins, four PostgreSQL health checks, seven pagination paths, and sixteen protected claim/manage `401` JSON responses. This was one gate invocation, with 51 GETs including the second pagination pages. No authenticated or provider journey was exercised by this gate.

The independent API at `3deb635690ccfdcf7c7423fec2621987fa88b431` passed **44 of 44 live routing checks** at 21:53 UTC. The full repository verifier checked release SHA before and after on the direct API and all three public origins, four PostgreSQL health endpoints, seven pagination paths, and sixteen claim/manage requests returning the expected `401` JSON. The earlier 404 condition is superseded by this observed deployment. This was a recorded tool execution, not a claim that a GitHub live-verification workflow ran.

The deployment history reported success for `rr4p7bi141hjnisjceschpdt`, started at 21:50:17 UTC with a 67-second duration. It was marked manual; this agent did not initiate it. The independent database retained its 20 migration receipts through `020-owner-description-preserve-name.sql`, 155 672 businesses, 155 666 active businesses and five accounts. A nonpruning dump and restoration check succeeded **after deployment**, with archive SHA256 `707b4517cefd5e830eb5ed5396e9a5347a002585c6659c02fd2016eec642d342`; restored public catalogue/account counts and anonymous access restrictions passed. The preceding backup attempt was interrupted without a success receipt and remains unverified.

An authenticated preflight between 22:07:58 and 22:08:59 UTC passed **18 of 18 checks** on API `3deb635690ccfdcf7c7423fec2621987fa88b431`. Both dedicated ordinary accounts completed normal password login and identity checks; administrative access returned `403`, wrong-account contexts returned `409`, private owned-listing/claim collections were readable, and logout revoked both sessions (`401` on reuse). The planned fixture was absent. No account or role was provisioned and no business operation was performed. Earlier Chrome customer sign-in, search, private bookmark persistence/isolation, bookmark removal and final logout passed between 07:10 and 07:14 UTC on frontend `617757b8c40fef369918dd8ee2cb71385fafe5cc`. That was a customer journey on the earlier frontend, not a rendered verification of 90e04. These results do not establish a successful administrator decision or owner management journey.

Classic billing was deployed separately. Its predeployment custom dump, SHA256 `e20a528910ba9528e79b3a902658edc5af212d8f0395b9a0acd69e35033fc2a8`, was restored into a distinct temporary database; ledger and row hashes matched the source. The six candidate billing migrations and their postconditions passed there before the production transaction. Production then advanced from 47 to 53 ledger entries while preserving the old entries and the existing nine businesses, three active businesses, zero users and zero billing rows. All seven billing Edge source files match 3deb, the main router hash remains unchanged, and read-only container inspection reports running/healthy with start time 22:25:47.925051432 UTC. These are root-observed terminal/container receipts; secret values and private backup paths are omitted. The zero-user census belongs to that deployment checkpoint. Subsequent Classic QA provisioning and browser receipts are recorded below; the earlier zero-user census must not be presented as the later QA state.

### Classic QA accounts, isolation and browser journey

At **22:49:03.491 UTC**, the coordinating agent observed creation of two synthetic GoTrue accounts, each returning `200` with its exact planned identity. Both completed normal password authentication through the public production Auth route and a subsequent user read; both were nonadmin. Credentials had been prepared before creation and backed up privately. No email test was performed.

One private QA business was created after the SQL dry run. The owner could read exactly one fixture row; the other account and anonymous caller could read none. Both billing tables had zero rows, and the other account’s billing reads returned zero. Account identifiers, fixture identifiers, content markers, credentials and private backup paths are omitted here.

In Chrome on frontend `90e04de5c65450e5f9e55c6f43a79d50001c76dc`, normal owner login opened the plans page showing **Gratuit / Actuel**, then `/merchant` for the exact private QA business. A real description edit received the save confirmation, and the edited value persisted after reload and reopening **Modifier**. The original description was then submitted through the UI and the save confirmation appeared. A fresh live probe at **23:05:23.483 UTC** then required the exact same private fixture, its exact original description and NULL coordinates; it passed, verifying the restoration persisted.

Navigation from `/merchant/more` to **Facturation** showed the free current plan and **aucun événement** in billing history. The fresh post-UI probe at 23:05:23.483 UTC verified both normal sessions and confirmed both accounts remained nonadmin. The owner had the `merchant` role; the outsider did not. It again observed one private row for the owner, none for the outsider or anonymous caller, and zero billing rows.

The same browser journey exposed a live UI defect: a closed toast intercepts pointer clicks on the footer **Menu** control. Keyboard navigation works. The fix is tracked in [PR #275](https://github.com/takatakca/qmaps/pull/275); its production UI verification remains pending. These Classic owner observations do not complete the independent API claim/administrator-approval/owner-management workflow, which still awaits an authorized QA administrator. Stripe provider configuration and authentic Sandbox delivery remain outstanding.

### Additional independent customer browser read/logout receipt

The coordinating agent also observed a normal Chrome login as the ordinary independent client, an empty claim history, the personal workspace, empty Favorites, then logout followed by reload showing the sign-in fields. **No exact web release SHA was pinned during this journey**, so it is not attributed to 90e04 or another specific frontend release. No legal terms were accepted and no additional business CRUD was performed. This read/logout journey does not verify an administrator decision or independent claim/owner-management success.

Exactly one anonymous GET to each canonical billing endpoint completed at 22:32:15 UTC:

| Endpoint under `https://qmaps.ca/qmaps-api/functions/v1/` | Result |
| --- | --- |
| `create-merchant-checkout-session` | `503`, JSON `provider_not_configured` |
| `create-merchant-billing-portal-session` | `503`, JSON `provider_not_configured` |
| `stripe-webhook` | `503`, JSON `provider_not_configured` |

These probes supplied no credentials, body or Stripe signature and requested no provider operation. Actual Sandbox Checkout completion, signed provider delivery, one durable receipt, subscription/UI state, replay and cancellation remain unverified.

At 22:37:02 UTC, one fresh canonical web-manifest request returned `90e04de5c65450e5f9e55c6f43a79d50001c76dc`. Its [CI](https://github.com/takatakca/qmaps/actions/runs/47575471452), [independent API/database](https://github.com/takatakca/qmaps/actions/runs/47575471446), and [merchant/guest database](https://github.com/takatakca/qmaps/actions/runs/47575471441) workflows succeeded. The [exact source comparison](https://github.com/takatakca/qmaps/compare/3deb635690ccfdcf7c7423fec2621987fa88b431...90e04de5c65450e5f9e55c6f43a79d50001c76dc) contains an API helper extraction with no migration/configuration change. Its subsequent API deployment and independent 44-pass receipt are recorded above; the earlier 3deb receipt is retained as a distinct observation. The 90e04 routing gate did not repeat the earlier SQL census or backup operation.

## Follow-up tracking — 5 December 2026

[Issue #17](https://github.com/takatakca/qmaps/issues/17) is the canonical production acceptance record. [Issue #266](https://github.com/takatakca/qmaps/issues/266) is closed as a duplicate; its API, authenticated-role and provider/database/UI evidence requirements remain tracked under #17.

The manual `QMAPS production read-only verification` GitHub workflow is active and accepts the API SHA served in the real environment plus a verified public listing UUID. No such independent live workflow run was performed in this session. Do not call the site deployed or the Checkout accepted based on source CI alone.

## Routing verifier preparation — historical 5 December checkpoint

The read-only `--claim-routes UUID` gate now probes the direct API
`https://api.qmaps.ca/v1/` and the browser APIs behind all three QMAPS
website domains. A protected 401 from a proxy cannot hide a 404 on the direct
API. The regression test recreates that old direct API condition.

```sh
node scripts/verify-live-routing.mjs --api-sha "$QMAPS_APPROVED_API_SHA" --claim-routes "$QMAPS_PUBLIC_LISTING_ID" --directory-pages
```

No authenticated request or mutation occurs. The expected full SHA must match
on all four origins before and after. **Source validation is not deployment.**
At this initial checkpoint, production claim routes returned 404, billing returned 503,
and Coolify/Stripe access was unavailable. The old API/404 and unavailable-Coolify
observations are superseded by the actual deployments above. The provider access
and authentic Stripe acceptance work remain open.

## Initial live observations — 06:41 UTC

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

## Initial customer HTTP journeys — 06:43–06:49 UTC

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

These results prove the listed initial live HTTP behaviors. The connected browser
initially timed out, while a separate browser rendered the account sign-in form.
The later Chrome customer-only journey on frontend 617757 is recorded above; it
does not establish a rendered 90e04 journey. Merchant claim/approval/manage,
administrator success remain unverified. The later Classic free-plan and private-owner browser checks are recorded above; provider-backed billing remains unverified.

## Initial deployment readiness and access — historical

The initial API candidate's main CI, independent PostgreSQL suite, merchant
database suite, and old-image rollback rehearsal passed. The API resource is
the existing Coolify `qmaps-api-postgresql` Compose resource; the separate website
deployment does not update it. Before deploying, inspect the real migration
ledger, preserve the previous API image, and verify a fresh backup by restoring
it into the temporary verification database.

The original 6d828b39-to-candidate standalone migration delta was 007–020.
That planning delta is historical; the later verified production census records
20 applied migrations. Migration 011 can supersede pending
claims already invalidated by another approved current owner; preview its exact
predicate against the target before migration. The repository rollback rehearsal
preserves the database and its migration receipts when restoring the old API
image. It does not replace checking the real target.

Coolify displayed an empty sign-in form at `https://coolify.takatak.ca/login`.
The connected Stripe service required reauthentication. The owner was asked
to sign in and reconnect while independent preparation continued. No deployment
or database migration was performed without that access.

## Stripe implementation and initial validation

The default isolated Sandbox policy rejects production return origins. The
scoped production mode is documented in
[production-sandbox-verification.md](production-sandbox-verification.md).
It requires a test key and exact QA merchant/listing/origin tuples. Checkout
and portal verify private ownership, while the webhook uses a transactional
service-only wrapper that rechecks ownership and private state for first
delivery and replay. Default billing behavior remains unchanged when the mode
is absent.

The Classic billing runtime and its migration ledger were updated separately
from the independent API, as recorded above. The initial source/CI validation
below is retained as history; passing those tests does not demonstrate an authentic
Checkout, a delivered Stripe event or persisted live billing state.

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
production grants and testing the real RPC as the service role. That test-only correction is included in the deployed source. Historical PR
checks are attached to [PR #265](https://github.com/takatakca/qmaps/pull/265);
the exact 90e04 workflow receipts are linked above.

## Remaining acceptance steps

1. Deploy and verify the footer Menu fix from PR #275 in the production UI. The fresh Classic description-restoration and merchant-role checks have passed; preserve the private fixture for the remaining authorized Sandbox sequence.
2. Obtain or explicitly authorize the dedicated QA administrator needed for the prepared claim/approval/owner-management sequence. Verify a real password-authenticated admin session, exact fixture submission and approval, persisted owner editing, isolation, and removal of only the temporary fixture/role. The current census has no administrator; the 18-check preflight deliberately made no privilege change.
3. Authenticate to the actual QMAPS Stripe Sandbox and supply its coherent test configuration to the existing Classic runtime. Use the exact Classic user/business tuple already created and verified; recheck its ownership and private state before enabling scoped Sandbox flags. Complete canonical Checkout and correlate authentic signed delivery, unique receipt, subscription/UI state, replay and cancellation. The independent `/compte` identities are not Classic Auth identities.
4. Remove the exact temporary QA state and scoped configuration after recording the relevant provider/database/UI receipts. Keep the task active until these remaining observations exist.

The live objective remains open until these observations are recorded.
