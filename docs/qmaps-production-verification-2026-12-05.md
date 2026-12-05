# QMAPS issue #17 — production verification, 5 December 2026

Signed: ChatGPT. This record separates actual production observations from
implementation and isolated CI. The owner requested the current claim/manage
API, logged-in production journeys, and an authentic Stripe Sandbox Checkout
plus webhook through the production application at the time of these
observations. Follow the current acceptance scope below for any new checks.

## Latest production receipts — web, API and Classic checkpoints

Root explicitly redeployed the existing API resource to `90e04de5c65450e5f9e55c6f43a79d50001c76dc`. Coolify deployment `qin1uk8bknpz3pqyeu0slwdw` reported Manual, Finished, duration 64 seconds. A new source-isolated execution of that commit’s routing verifier passed **44 of 44 assertions** from **22:40:40.639 to 22:40:49.257 UTC**, exit 0: matching API SHA before/after on all four origins, four PostgreSQL health checks, seven pagination paths, and sixteen protected claim/manage `401` JSON responses. This was one gate invocation, with 51 GETs including the second pagination pages. No authenticated or provider journey was exercised by this gate.

The independent API at `3deb635690ccfdcf7c7423fec2621987fa88b431` passed **44 of 44 live routing checks** at 21:53 UTC. The full repository verifier checked release SHA before and after on the direct API and all three public origins, four PostgreSQL health endpoints, seven pagination paths, and sixteen claim/manage requests returning the expected `401` JSON. The earlier 404 condition is superseded by this observed deployment. This was a recorded tool execution, not a claim that a GitHub live-verification workflow ran.

The deployment history reported success for `rr4p7bi141hjnisjceschpdt`, started at 21:50:17 UTC with a 67-second duration. It was marked manual; this agent did not initiate it. The independent database retained its 20 migration receipts through `020-owner-description-preserve-name.sql`, 155 672 businesses, 155 666 active businesses and five accounts. A nonpruning dump and restoration check succeeded **after deployment**, with archive SHA256 `707b4517cefd5e830eb5ed5396e9a5347a002585c6659c02fd2016eec642d342`; restored public catalogue/account counts and anonymous access restrictions passed. The preceding backup attempt was interrupted without a success receipt and remains unverified.

An authenticated preflight between 22:07:58 and 22:08:59 UTC passed **18 of 18 checks** on API `3deb635690ccfdcf7c7423fec2621987fa88b431`. Both dedicated ordinary accounts completed normal password login and identity checks; administrative access returned `403`, wrong-account contexts returned `409`, private owned-listing/claim collections were readable, and logout revoked both sessions (`401` on reuse). The planned fixture was absent. No account or role was provisioned and no business operation was performed. Earlier Chrome customer sign-in, search, private bookmark persistence/isolation, bookmark removal and final logout passed between 07:10 and 07:14 UTC on frontend `617757b8c40fef369918dd8ee2cb71385fafe5cc`. That customer journey belongs to the earlier frontend and does not pin any later browser passage. These results do not establish a successful administrator decision or owner management journey.

Classic billing was deployed separately. Its predeployment custom dump, SHA256 `e20a528910ba9528e79b3a902658edc5af212d8f0395b9a0acd69e35033fc2a8`, was restored into a distinct temporary database; ledger and row hashes matched the source. The six candidate billing migrations and their postconditions passed there before the production transaction. Production then advanced from 47 to 53 ledger entries while preserving the old entries and the existing nine businesses, three active businesses, zero users and zero billing rows. All seven billing Edge source files match 3deb, the main router hash remains unchanged, and read-only container inspection reports running/healthy with start time 22:25:47.925051432 UTC. These are root-observed terminal/container receipts; secret values and private backup paths are omitted. The zero-user census belongs to that deployment checkpoint. Subsequent Classic QA provisioning and browser receipts are recorded below; the earlier zero-user census must not be presented as the later QA state.

### Classic QA accounts, isolation and browser journey

At **22:49:03.491 UTC**, the coordinating agent observed creation of two synthetic GoTrue accounts, each returning `200` with its exact planned identity. Both completed normal password authentication through the public production Auth route and a subsequent user read; both were nonadmin. Credentials had been prepared before creation and backed up privately. No email test was performed.

One private QA business was created after the SQL dry run. The owner could read exactly one fixture row; the other account and anonymous caller could read none. Both billing tables had zero rows, and the other account’s billing reads returned zero. Account identifiers, fixture identifiers, content markers, credentials and private backup paths are omitted here.

In production Chrome, with **no exact web SHA pinned when the initial Classic tab loaded**, normal owner login opened the plans page showing **Gratuit / Actuel**, then `/merchant` for the exact private QA business. A real description edit received the save confirmation, and the edited value persisted after reload and reopening **Modifier**. The original description was then submitted through the UI and the save confirmation appeared. A fresh live probe at **23:05:23.483 UTC** then required the exact same private fixture, its exact original description and NULL coordinates; it passed, verifying the restoration persisted.

Navigation from `/merchant/more` to **Facturation** showed the free current plan and **aucun événement** in billing history. The fresh post-UI probe at 23:05:23.483 UTC verified both normal sessions and confirmed both accounts remained nonadmin. The owner had the `merchant` role; the outsider did not. It again observed one private row for the owner, none for the outsider or anonymous caller, and zero billing rows.

The initial browser journey exposed a defect: a closed toast intercepted pointer clicks on the footer **Menu** control while keyboard navigation worked. The earlier attribution of this first journey to 90e04 was unsupported and is corrected here. The separate 22:37 manifest read did not identify the loaded tab bundle; Coolify subsequently showed successful automatic web deployments during the session. The verified initial behavior is retained with an unpinned web SHA.

### PR #275 deployment and actual footer retest on 1758

[PR #275](https://github.com/takatakca/qmaps/pull/275) passed all three pull-request workflows on exact head `625914a04c272f146634b183f78c09b1dd11cea4`: [CI](https://github.com/takatakca/qmaps/actions/runs/47581287439), [independent PostgreSQL/API](https://github.com/takatakca/qmaps/actions/runs/47581287326), and [merchant/guest database journeys](https://github.com/takatakca/qmaps/actions/runs/47581287313). The coordinating agent merged it as `1758f5bb2663a9214260e87e1774bad9b6c86a6c` and observed Coolify deployment `mtvi8ffe93qevlmgkyoar1k3`: **Success, Webhook, 71 seconds**.

One canonical convergence poll started at 23:22:09 UTC and already returned 1758. Once-only reads at **23:22:15–19 UTC** returned `200` JSON with that web SHA on **qmaps.ca, www.qmaps.ca and qmaps.takatak.ca**, each with `Cache-Control: no-cache`. The simultaneous direct API release read returned `200` JSON/no-store with **90e04**. These were five anonymous GETs in total; the 44-check gate was not repeated. PRs #273, #274, #275 and #276 introduced no additional API source delta requiring a redeployment.

After those manifest receipts, the coordinating agent reloaded the real merchant tab and observed module `/assets/index-DJN_ya06.js`. A reversible description edit was saved through the actual UI. The open toast had computed `pointer-events: auto` with its parent `none`; after natural closure, the toast and parent both had `pointer-events: none`. At the former blocked Menu center, hit testing reached the Menu button and its SVG/DIV descendants, with no toast or list overlay. The button received a normal pointer click and navigated to `/merchant/more`. **The original production Menu defect is verified fixed on this reloaded release.**

The original description was then restored with a save confirmation. A fresh navigation to `/merchant?tab=edit` read the exact baseline value. Final normal browser logout returned the login form; revisiting the protected merchant destination remained at sign-in. These UI and hosting facts were observed and reported by the coordinating agent; their exact later timestamps and screenshot attachment references were not supplied to this record.

The two Classic probe sessions had already returned `204` for local-scope logout at **23:09:34.743 UTC**, with `session_retained=false`. The independent client browser logout is also verified. **All QA sessions opened by this verification are now closed.** At that checkpoint, two Classic accounts and one private fixture were retained for the Sandbox sequence then planned. The two independent QA accounts from the earlier run also remained. This is session cleanup, not deletion of the retained QA state. Those production fixtures are not part of the staging recipe below.

These Classic owner and footer receipts do not complete the independent API claim/administrator-approval/owner-management workflow, which still requires an authorized QA administrator. Stripe provider configuration and authentic Sandbox Checkout/webhook delivery also remain outstanding.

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
does not establish a browser journey on a later release. Independent claim/approval/manage and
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
[earlier scoped production design](production-sandbox-verification.md) is
retained as implementation history, not a procedure for the current checks.
That mode was designed to require a test key and exact QA merchant/listing/origin
tuples. Checkout and portal verify private ownership, while the webhook uses a transactional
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

The public claim/manage API is deployed and its routes verified. PR #275 is deployed and its actual footer interaction is verified. The full logged-in-role and Stripe Sandbox acceptance items remain open.

1. **Production, read-only business verification.** Use the [read-only role checks](verification-authentifiee-qmaps.md#vérifier-un-rôle-en-production-en-lecture-seule) with existing authorized QA accounts only. If a required role is unavailable, record it as blocked rather than granting a role or creating an account. The recorded independent census had no administrator, and the 18-check preflight made no privilege change.
2. **Disposable QA.** Exercise claim submission, administrator approval, owner editing, persistence and isolation on the [disposable stack](verification-authentifiee-qmaps.md#vérifier-les-parcours-avec-écritures-sur-une-pile-jetable). Create and clean up test accounts, listings and roles there, not in production. The earlier Classic owner checks are separate from the independent `/compte` and `/console` journeys.
3. **Stripe Sandbox on isolated staging only.** Follow the [staging procedure](preproduction-verification-stripe-sandbox.md) for the test Checkout, authentic signed delivery, single receipt, matching subscription and UI state, duplicate delivery and portal cancellation. Use the staging Classic runtime and its own authorized QA listing. Do not reuse the production Classic accounts, listing or runtime, or enable scoped Sandbox flags in production. Do not make a real payment. If the staging environment or named Sandbox is not confirmed, record the check as blocked.
4. Record read-only production, isolated QA and Sandbox evidence separately in [issue #17](https://github.com/takatakca/qmaps/issues/17). Clean up only the isolated fixtures as described in their guides. Existing production QA state and configuration are outside these acceptance steps.

The acceptance items remain open until the administrator and authentic provider observations are recorded in their respective environments.
