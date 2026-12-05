# QMAPS — First 72 Hours Monitoring

_Last reviewed: 2026-12-05_

The launch on-call uses this plan for the first 72 hours after an authorized release. It does not authorize a deploy, a payment, or a production test write. For the current release, the [deployment guide](../DEPLOYMENT.md#procédure-actuelle--coolify) and the [production evidence in #17](https://github.com/takatakca/qmaps/issues/17) take precedence over pre-rebuild worksheets.

For each check, record UTC time, component, expected and served SHA where applicable, result, evidence link and verifier. Label the environment as production or isolated staging. Use `PASS` for observed success, `FAIL` for an observed discrepancy and `BLOCKED` for a required check that could not run. File regressions in the [issue tracker](../post-launch-issue-tracker.md). Carry blockers forward with an owner and the next action rather than recording a pass.

## Hour 0 → 1

- [ ] Identify the launch on-call and backup. Confirm they are reachable and record the handoff.
- [ ] Record the web and independent API revisions separately on `qmaps.ca` and `www.qmaps.ca`. Use the [current release checks](../DEPLOYMENT.md#procédure-actuelle--coolify) for PostgreSQL health, pagination and the expected `401` JSON on protected guest routes. Keep the previous revisions for the [authorized rollback procedure](../DEPLOYMENT.md#retour-arrière).
- [ ] Check HTTPS, the home and search pages, a public listing, `/sitemap.xml`, `/robots.txt` and the five public legal routes. Check desktop and mobile.
- [ ] Open the evidence record in #17. An automated build or a healthy API is not evidence that a connected journey works.

## Hour 1 → 6

- [ ] Archive the Go/No-Go report for the exact candidate. Keep it separate from the production evidence.
- [ ] For client, merchant and administrator, use the [read-only checks for authorized accounts](../verification-authentifiee-qmaps.md#vérifier-un-rôle-en-production-en-lecture-seule). Keep claim submissions, decisions, reviews, account deletion and other test writes in isolated QA.
- [ ] Inspect existing billing and webhook metrics only if access is authorized. Measure actual deliveries and failures without generating or replaying production events. With no deliveries, record that there were no events to assess.
- [ ] For Checkout, the signed webhook and any replay, use only the [isolated Stripe Sandbox procedure](../preproduction-verification-stripe-sandbox.md). If the target or access is missing, record `BLOCKED`. Production monitoring does not substitute for that receipt.
- [ ] Review existing traffic and error signals for the web, API, and any separately configured Classic Edge functions. Observe sponsored and review metrics without creating test events.
- [ ] Check the official `support@qmaps.ca`, `privacy@qmaps.ca`, `abuse@qmaps.ca` and `business@qmaps.ca` mailboxes if authorized. Record on-call monitoring and response times separately from [receipt evidence](https://github.com/takatakca/qmaps/issues/41#issuecomment-7238904700).
- [ ] Triage the issue tracker. Escalate SEV1 and SEV2 immediately according to the table below.

## Day 1 (Hours 6 → 24)

- [ ] Review the queue counts, reports, errors and service health. Route real operational work to its owner. Do not submit a test claim, review, deletion request, campaign event or payment in production.
- [ ] Check mobile browser install and display using the [PWA verification guide](../production-verification-mobile.md). Track [native device QA](../app-store-readiness.md) separately from browser checks.
- [ ] Record any incomplete checks and the next escalation. Leave the next on-call a dated handoff with current SHAs and open incidents.

## Day 2

- [ ] Compare web, API, and available billing error trends with Day 1. Investigate new spikes and clusters. A missing data source is not a zero error rate.
- [ ] Review spam signals across reviews, sponsored placements and claims. Confirm an owner for each open or blocked item and escalate unresolved SEV1/SEV2 events.

## Day 3 (T+72h)

- [ ] Confirm zero unresolved SEV1/SEV2 issues before ending heightened on-call. File incident post-mortems as needed.
- [ ] Date the evidence, archive the reports, and record any remaining blockers with their owners. Do not sign a successful release verification with required checks still blocked.
- [ ] Confirm the [owner sign-off](../final-owner-signoff.md) only after the required evidence is complete. Hand off to the named steady-state on-call.

## Escalation rules

| Trigger | Action | Within |
|---------|--------|-------:|
| SEV1 detected | Page on-call and launch owner, and start the incident channel | 15 min |
| SEV2 detected | Notify on-call and launch owner | 30 min |
| SEV1 not mitigated | Escalate to backup on-call and owner | 1 hour |
| SEV2 not mitigated | Escalate to backup on-call and owner | 4 hours |
| Existing Stripe deliveries failing for over 5 min | Treat as SEV1 payments incident | Immediately |
| Auth unavailable | Treat as SEV1 and notify the authorized incident owner | Immediately |
| Privacy or legal request stuck | Involve the legal owner under the applicable severity | Same day |

When in doubt, escalate one level.
