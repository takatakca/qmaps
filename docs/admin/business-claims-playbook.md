> **Note du 2026-11-26 — Taktak** : Domaine hérité de l'ancienne version Lovable — la production est qmaps.ca depuis le rebuild ; adresses officielles en @qmaps.ca.

# Admin playbook — Business claims

_Phase 11. Internal use only._

## Scope
Approving / rejecting `business_claims` from `/admin/businesses`.

## Verification checklist (before approving)
- [ ] The claim note references a verifiable proof of ownership
      (business email, domain, public phone match, official document).
- [ ] The user account email aligns with the business domain when applicable.
- [ ] No pending fraud report exists against the user
      (`reports.target_type = 'user'`, `status = 'open'`).
- [ ] Business is not already actively claimed by another verified owner.

If verification fails, **reject** with a short note explaining the missing
evidence so the user can re-submit.

## Approval flow
The served Classic admin UI sends three separate requests.
1. `businesses.owner_user_id = claim.user_id` and `is_claimed = true`.
2. `business_claims.status = 'approved'`.
3. Insert `user_roles (user_id, role = 'merchant')`.

If the result is uncertain, record the exact claim, business and applicant IDs
for operator review. Confirm the claim status, current ownership and exact
merchant role from the same Classic database before treating the approval as
complete. A historical approved claim can remain partial and needs separate
reconciliation.

## Atomic approval rollout

The Classic migration `20261212100000` adds
`qmaps_approve_legacy_business_claim`. It accepts the claim, business and
applicant IDs and the original pending `updated_at`. A different administrator
must approve an administrator’s own claim. One transaction confirms
the active listing, assigns ownership, approves the exact revision, ensures the
merchant role and records a private receipt. The original administrator can
repeat the same call to recover that receipt while the approved revision,
ownership and role still match. An inactive listing, a different owner, a stale
decision or an older approval without a receipt returns a conflict.

1. With authorized Classic operator access, check `qmaps_ops.applied_migrations`,
   take a nonpruning backup, restore it to a separate database and rehearse the
   migration there. After verifying success and rollback, apply the approved
   revision through the ledger-aware Classic installer at
   `ops/self-host/install.sh`.
   [Previous Classic deployment exercise](../qmaps-production-verification-2026-12-05.md)
2. Confirm that PostgREST resolves the exact four-argument function and that
   the signed-in administrator can execute it while a regular account is
   denied. Use the isolated stack for approval writes and replay verification.
3. Publish the Web consumer after the database capability is verified. Replace
   the three requests with the single RPC and require its exact receipt before
   announcing success. Keep the old approval action out of the fallback path.

## Rejecting
- Set `business_claims.status = 'rejected'`.
- Communicate the reason to the user via `support@qmaps.app`.
- Keep the row — do not delete (audit trail).

## Disputes
If two users claim the same business:
1. Pause both claims (leave `pending`).
2. Request government registration / utility bill from each.
3. Approve the strongest evidence; reject the other with explanation.

## Transferring ownership
For account closure or sale:
1. Identify new owner (must have a QMAPS account).
2. Update `businesses.owner_user_id` via a manual migration (admins only).
3. Add `user_roles` row for the new owner.
4. Optionally remove the previous merchant role if they no longer own
   any business.

## Never
- Do not auto-strip `owner_user_id` when a user requests account deletion
  — see `docs/account-deletion-support-workflow.md` §5.
- Do not delete `business_claims` rows.
