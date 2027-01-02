#!/bin/sh
set -eu
export PGHOST=/var/run/postgresql PGUSER=postgres
archive=${1:?Provide a custom-format PostgreSQL archive}
test -f "$archive" || { echo 'Backup archive is not a regular file' >&2; exit 1; }
test -s "$archive" || { echo 'Backup archive is empty' >&2; exit 1; }

# Inspect the archive before creating a restore database. Keep the full TOC in
# memory only: this verifier must not rotate, overwrite, truncate or remove files.
archive_digest() {
  if command -v sha256sum >/dev/null 2>&1; then
    result=$(sha256sum < "$archive") || return 1
  elif command -v shasum >/dev/null 2>&1; then
    result=$(shasum -a 256 < "$archive") || return 1
  else
    echo 'SHA-256 utility unavailable (sha256sum or shasum required)' >&2
    return 2
  fi
  digest=${result%% *}
  case "$digest" in
    *[!0-9a-f]*|'') echo 'Could not calculate a valid SHA-256 digest' >&2; return 1 ;;
  esac
  test "${#digest}" -eq 64 || { echo 'Invalid SHA-256 digest length' >&2; return 1; }
  printf '%s\n' "$digest"
}

# The operator supplies the digest recorded when the dump was acquired.
# Keep the single-argument form for existing standalone checks.
test "$#" -le 2 || { echo 'Expected archive and optional SHA-256' >&2; exit 2; }
archive_sha256=$(archive_digest)
if [ "$#" -eq 2 ] && [ "$archive_sha256" != "$2" ]; then
  echo 'Archive does not match the recorded SHA-256' >&2
  exit 1
fi
archive_bytes=$(wc -c < "$archive" | tr -d '[:space:]')
toc=$(pg_restore --list "$archive")
archive_toc_entries=$(printf '%s\n' "$toc" | awk '/^[0-9]+;[[:space:]]/ { n++ } END { print n+0 }')
test "$archive_toc_entries" -gt 0 || { echo 'Archive TOC is empty or invalid' >&2; exit 1; }
printf 'archive_sha256 %s\narchive_bytes %s\narchive_toc_entries %s\n' \
  "$archive_sha256" "$archive_bytes" "$archive_toc_entries"

# Compare business-level row counts before and after restore. Requiring the
# source counts to remain stable across the restore detects a moving source
# snapshot and fails closed; rerun against a fresh archive during a quiet window.
counts_sql="SELECT jsonb_build_object(
  'active_businesses',(SELECT count(*) FROM public.businesses WHERE is_active),
  'reviews',(SELECT count(*) FROM public.reviews),
  'profiles',(SELECT count(*) FROM public.profiles),
  'business_content',(SELECT count(*) FROM public.business_content),
  'guest_requests',(SELECT count(*) FROM public.guest_requests),
  'directory_preferences',(SELECT count(*) FROM public.qmaps_directory_preferences),
  'private_accounts',(SELECT count(*) FROM qmaps_private.accounts),
  'migration_receipts',(SELECT count(*) FROM qmaps_private.schema_migrations)
)"
count_snapshot() {
  psql -X -q -A -t -v ON_ERROR_STOP=1 -d "$1" -c "$counts_sql"
}

# Compare exact decisions and ownership, not just row counts. Hash inside
# PostgreSQL and keep claimant contact, evidence and note fields out of the projection.
claim_workflow_snapshot() {
  psql -XqAt -v ON_ERROR_STOP=1 -d "$1" -c "SET TIME ZONE 'UTC'" -f - <<'SQL'
-- Older backups predate listing creation or transfer receipts. Skip an
-- absent table only if its migration is also absent. With a receipt, a
-- missing table must fail verification even when the ledger was empty.
SELECT to_regclass('qmaps_private.place_creation_requests') IS NOT NULL OR
    EXISTS (SELECT FROM qmaps_private.schema_migrations WHERE filename = '017-place-creation-receipts.sql') AS has_creations,
  to_regclass('qmaps_private.owner_transfer_decisions') IS NOT NULL OR
    EXISTS (SELECT FROM qmaps_private.schema_migrations WHERE filename = '035-owner-transfer-review.sql') AS has_decisions,
  to_regclass('qmaps_private.owner_transfer_initiations') IS NOT NULL OR
    EXISTS (SELECT FROM qmaps_private.schema_migrations WHERE filename = '038-owner-transfer-initiation.sql') AS has_initiations,
  to_regclass('public.business_menu_items') IS NOT NULL OR
    EXISTS (SELECT FROM qmaps_private.schema_migrations WHERE filename = '043-public-place-menu.sql') AS has_menu
\gset
-- Use qualified routine identities, not OIDs (which change on restore).
-- Compare the routines present on the source, including older deployments.
SET search_path TO pg_catalog;
-- A matching archive is not sufficient if the source has already lost a
-- trigger required by its migration ledger. Earlier releases do not have
-- these receipts and must still be verifiable before the upgrade.
DO $check$
BEGIN
  IF EXISTS (
    SELECT FROM (VALUES
      ('074-gallery-cover-ownership.sql', 'public.businesses', 'qmaps_clear_transferred_cover',
        'qmaps_private.clear_transferred_cover()'),
      ('074-gallery-cover-ownership.sql', 'qmaps_private.gallery_covers', 'qmaps_check_cover_owner',
        'qmaps_private.check_cover_owner()'),
      ('075-review-attribution.sql', 'public.reviews', 'qmaps_check_review_attribution',
        'qmaps_private.check_review_attribution()')
    ) AS required(migration, relation_name, trigger_name, routine)
    JOIN qmaps_private.schema_migrations m ON m.filename = required.migration
    WHERE NOT EXISTS (
      SELECT FROM pg_trigger t
      WHERE t.tgrelid = to_regclass(required.relation_name) AND t.tgname = required.trigger_name
        AND t.tgfoid = to_regprocedure(required.routine) AND t.tgenabled IN ('O','A')
        AND NOT t.tgisinternal
    )
  ) THEN
    RAISE EXCEPTION 'Missing or inactive ownership trigger';
  END IF;
END
$check$;
-- An approval writes the listing itself as well as the request and receipts.
-- The same relations can enforce uniqueness via constraints or standalone indexes.
WITH workflow_relations(relid) AS (
  VALUES ('public.businesses'::regclass),
         ('public.business_claim_requests'::regclass),
         ('public.business_owner_transfer_requests'::regclass),
         (to_regclass('qmaps_private.place_creation_requests')),
         (to_regclass('qmaps_private.owner_transfer_decisions')),
         (to_regclass('qmaps_private.owner_transfer_initiations'))
), workflow_state AS (
  SELECT 'schema_usage' AS kind, n.nspname::text AS identity, jsonb_build_array(
      n.nspname,
      has_schema_privilege('anon', n.oid, 'USAGE'),
      has_schema_privilege('authenticated', n.oid, 'USAGE'),
      has_schema_privilege('qmaps_gateway', n.oid, 'USAGE')
    ) AS state
    FROM pg_namespace n WHERE n.nspname IN ('auth', 'public', 'qmaps_private')
  UNION ALL
  -- Keys and CHECK definitions govern the next submission, withdrawal or
  -- transfer. A pre-041 check rejects withdrawals even with intact receipts.
  -- Compare definitions (including NOT VALID), ignoring local names and OIDs.
  SELECT 'workflow_key', c.conrelid::regclass::text || '/' || pg_get_constraintdef(c.oid),
    jsonb_build_array(c.conrelid::regclass::text, pg_get_constraintdef(c.oid))
    FROM pg_constraint c
    WHERE c.contype IN ('p','u','f','c') AND c.conrelid IN (SELECT relid FROM workflow_relations)
  UNION ALL
  -- This includes the partial submission key from 013. A unique owner
  -- index can also block approval of a second listing with intact receipts.
  SELECT 'workflow_unique_index', definition::text, definition
    FROM (
      SELECT jsonb_build_array(i.indrelid::regclass::text, i.indisvalid, i.indisready,
        i.indimmediate, i.indnullsnotdistinct,
        ARRAY(SELECT pg_get_indexdef(i.indexrelid, k, false)
              FROM generate_series(1, i.indnkeyatts) k ORDER BY k),
        pg_get_expr(i.indpred, i.indrelid)) AS definition
      FROM pg_index i
      WHERE i.indrelid IN (SELECT relid FROM workflow_relations) AND i.indisunique
        AND NOT EXISTS (
          SELECT FROM pg_constraint c WHERE c.conrelid = i.indrelid
            AND c.conindid = i.indexrelid AND c.contype IN ('p','u')
        )
    ) AS workflow_indexes
  UNION ALL
  -- Compare trigger events, predicates and actual implementations. A
  -- matching name and an enabled trigger do not prove identical behaviour.
  SELECT 'ownership_trigger', t.tgrelid::regclass::text || '/' || t.tgname,
    jsonb_build_array(pg_get_triggerdef(t.oid), t.tgenabled, pg_get_functiondef(p.oid),
      pg_get_userbyid(p.proowner),
      has_function_privilege('anon', p.oid, 'EXECUTE'),
      has_function_privilege('authenticated', p.oid, 'EXECUTE'),
      has_function_privilege('qmaps_gateway', p.oid, 'EXECUTE'),
      has_function_privilege('service_role', p.oid, 'EXECUTE'))
    FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE NOT t.tgisinternal AND t.tgname IN (
      'qmaps_clear_transferred_cover', 'qmaps_check_cover_owner', 'qmaps_check_review_attribution')
  UNION ALL
  -- Only read image bytes for selected covers. Keep their digest and the
  -- exact business/photo binding inside the workflow fingerprint.
  SELECT 'gallery_cover', c.business_id::text, jsonb_build_array(
      c.business_id, c.photo_id, m.business_id, m.user_id, m.mime, m.created_at, encode(sha256(m.data), 'hex'))
    FROM qmaps_private.gallery_covers c LEFT JOIN qmaps_private.media m ON m.id = c.photo_id
  UNION ALL
  -- Compare effective column grants, including on empty tables. A restored
  -- listing can still be readable when creation or receipt replay is broken.
  -- The private ledger is optional before migration 017.
  SELECT 'listing_access', a.attrelid::regclass::text || '/' || a.attname || '/' || op.name, jsonb_build_array(
      a.attrelid::regclass::text, a.attname, op.name,
      has_column_privilege('anon', a.attrelid, a.attnum, op.name),
      has_column_privilege('authenticated', a.attrelid, a.attnum, op.name),
      has_column_privilege('qmaps_gateway', a.attrelid, a.attnum, op.name)
    )
    FROM pg_attribute a
    CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE')) AS op(name)
    WHERE a.attrelid IN ('public.businesses'::regclass, 'public.reviews'::regclass, 'public.user_roles'::regclass,
                         'public.profiles'::regclass, 'public.business_content'::regclass,
                         'qmaps_private.media'::regclass, 'qmaps_private.gallery_covers'::regclass,
                         to_regclass('qmaps_private.place_creation_requests'))
      AND (op.name = 'SELECT' OR a.attrelid = 'qmaps_private.gallery_covers'::regclass OR
           (op.name = 'INSERT' AND a.attrelid IN ('public.businesses'::regclass, 'public.business_content'::regclass,
                                                 to_regclass('qmaps_private.place_creation_requests'))))
      -- /me reads the account and role columns, never the surrogate key.
      AND (a.attrelid <> 'public.user_roles'::regclass OR a.attname IN ('user_id', 'role'))
      AND a.attnum > 0 AND NOT a.attisdropped
  UNION ALL
  -- The verifier reads as the backup role. A restored policy can still
  -- hide a merchant's listing, reviews or posts from the application.
  SELECT 'listing_security', c.relname::text, jsonb_build_array(
      c.relrowsecurity, c.relforcerowsecurity, pg_get_userbyid(c.relowner),
      (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.policyname COLLATE "C")
       FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname)
    )
    FROM pg_class c
    WHERE c.oid IN ('public.businesses'::regclass, 'public.reviews'::regclass, 'public.user_roles'::regclass,
                    'public.profiles'::regclass, 'public.business_content'::regclass)
  UNION ALL
  -- EXECUTE can survive a change to SECURITY INVOKER even when reading
  -- the receipt now fails. Compare the effective execution context too.
  SELECT 'routine_access', p.oid::regprocedure::text, jsonb_build_array(
      p.oid::regprocedure::text, p.prosecdef,
      CASE WHEN p.prosecdef THEN pg_get_userbyid(p.proowner) END,
      -- Older bodies can undo claim visibility or guarded edits (e.g. the
      -- weekly summary repair) without changing signatures or grants. Include
      -- the attribute comparison helper and both amenities overloads. Compare
      -- only routines present on each side so older deployments still verify.
      CASE WHEN p.proname ~ '_(place|applicant|admin)_claims?(_|$)'
          OR p.proname ~ '^qmaps_(edit|set)_owned_place_.*_guarded$'
          OR p.proname ~ '^qmaps_(list|read|set|create)_owned_menu(_|$)'
          OR p.proname IN ('has_role', 'qmaps_public_place_menu',
                           'qmaps_publish_owner_reply', 'qmaps_can_see_publisher', 'qmaps_is_demo_place',
                           'qmaps_text_set', 'qmaps_edit_owned_post_content_guarded',
                           'qmaps_set_owned_storefront_action',
                           'qmaps_pending_owner_transfers', 'qmaps_pending_owner_transfers_page',
                           'qmaps_owner_transfer_review_version', 'qmaps_decide_reviewed_owner_transfer',
                           'qmaps_decide_standalone_owner_transfer',
                           -- An exact receipt must still be readable after its
                           -- transfer has left the pending queue.
                           'qmaps_create_owner_transfer_initiation', 'qmaps_read_owner_transfer_initiation',
                           'qmaps_read_owner_transfer_decision')
        THEN pg_get_functiondef(p.oid) END,
      has_function_privilege('anon', p.oid, 'EXECUTE'),
      has_function_privilege('authenticated', p.oid, 'EXECUTE'),
      has_function_privilege('qmaps_gateway', p.oid, 'EXECUTE')
    )
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE (n.nspname = 'public' AND (starts_with(p.proname, 'qmaps_') OR p.proname = 'has_role'))
       OR (n.nspname = 'auth' AND p.proname IN ('uid', 'role'))
  UNION ALL
  SELECT 'claim' AS kind, r.id::text AS identity, jsonb_build_array(
      to_jsonb(r) - ARRAY['contact_name', 'business_email', 'business_phone', 'message', 'evidence_url', 'admin_note'],
      b.owner_user_id, b.is_claimed, b.is_active, b.status, b.name,
      -- History (018) can hide a name even without a directory visit.
      -- The backup role has no viewer, so use the applicant explicitly.
      EXISTS (SELECT 1 FROM qmaps_private.publisher_blocks blocked
        WHERE blocked.viewer = r.user_id AND blocked.publisher = b.owner_user_id),
      -- The reviewer's history (039) has its own visibility rule.
      EXISTS (SELECT 1 FROM qmaps_private.publisher_blocks blocked
        WHERE blocked.viewer = r.reviewed_by AND blocked.publisher = b.owner_user_id)
    ) AS state
    FROM public.business_claim_requests r
    JOIN public.businesses b ON b.id = r.business_id
  UNION ALL
  -- A merchant can create a listing without ever submitting a claim.
  SELECT 'managed_listing', b.id::text, jsonb_build_array(
      b.id, b.owner_user_id, b.is_claimed, b.is_active, b.status, b.is_open, b.avg_rating, b.reviews_count,
      b.name, b.description,
      b.address, b.city, b.region, b.postal_code, b.latitude, b.longitude,
      b.phone, b.website, b.founding_year, b.business_history,
      -- The owner can see legacy values alongside structured data (054, 056).
      b.hours, b.hours_json, b.special_hours, b.amenities,
      -- Exclude unrelated import metadata from the amenities editor.
      b.attributes->'boolean', b.attributes->'single', b.attributes->'multi',
      b.payment_methods, b.languages, b.accessibility
    )
    FROM public.businesses b
    WHERE b.owner_user_id IS NOT NULL OR b.is_claimed
\if :has_creations
  UNION ALL
  -- A replay uses the original receipt even after a rename. Keep unlinked
  -- receipts too: their keys must still prevent a duplicate creation.
  SELECT 'place_creation', r.user_id::text || '/' || r.request_id::text,
      jsonb_build_array(r.user_id, r.request_id, r.place_id, r.payload_hash, r.name, r.city)
    FROM qmaps_private.place_creation_requests r
\endif
  UNION ALL
  -- GET /places/:id/categories also offers unassigned active choices.
  -- Their display order is determined by sort_order and name.
  SELECT 'category_catalogue', c.id::text,
      jsonb_build_array(c.id, c.slug, c.name, c.icon, c.sort_order)
    FROM public.categories c WHERE c.is_active
  UNION ALL
  -- Preferences retain the listing ID, but the displayed categories come
  -- from its current assignments. Include inactive links kept by the owner.
  SELECT 'managed_category', bc.business_id::text || '/' || bc.category_id::text,
      jsonb_build_array(bc.business_id, bc.category_id, c.is_active, c.slug, c.name, c.icon)
    FROM public.business_categories bc
    JOIN public.businesses b ON b.id = bc.business_id
    JOIN public.categories c ON c.id = bc.category_id
    WHERE b.owner_user_id IS NOT NULL OR b.is_claimed
  UNION ALL
  -- The owner can change intake even when the queue is empty. Closing
  -- intake leaves existing decisions in place, so compare both independently.
  SELECT 'guest_service', s.business_id::text,
      jsonb_build_array(s.business_id, s.reservations, s.waitlist)
    FROM public.guest_services s
  UNION ALL
  SELECT 'guest_request', r.id::text, jsonb_build_array(
      r.id, r.business_id, r.user_id, r.kind, r.status,
      r.party_size, r.requested_time, r.created_at
    )
    FROM public.guest_requests r
  UNION ALL
  -- The current listing owner cannot reconstruct a pending transfer or
  -- either historical receipt. Compare them separately, without free text.
  SELECT 'transfer', t.id::text, jsonb_build_array(
      t.id, t.business_id, t.claim_request_id, t.current_owner_user_id,
      t.requested_owner_user_id, t.status, t.created_at, t.reviewed_by, t.reviewed_at
    )
    FROM public.business_owner_transfer_requests t
\if :has_decisions
  UNION ALL
  SELECT 'transfer_decision', d.transfer_id::text, jsonb_build_array(
      d.transfer_id, d.business_id, d.previous_owner_user_id, d.requested_owner_user_id,
      d.actor_user_id, d.status, d.decided_at
    )
    FROM qmaps_private.owner_transfer_decisions d
\endif
\if :has_initiations
  UNION ALL
  SELECT 'transfer_initiation', i.request_id::text, jsonb_build_array(
      i.request_id, i.transfer_id, i.business_id, i.current_owner_user_id,
      i.requested_owner_user_id, i.actor_user_id, i.created_at
    )
    FROM qmaps_private.owner_transfer_initiations i
\endif
  UNION ALL
  SELECT 'role', r.user_id::text || '/' || r.role::text, jsonb_build_array(r.user_id, r.role)
    FROM public.user_roles r
  UNION ALL
  -- A decision can survive while a different sign-in name or a disabled
  -- applicant changes access, approval (066) or current attribution (069).
  SELECT 'account', a.user_id::text, jsonb_build_array(
      a.user_id, a.handle, a.publication_terms, u.id IS NOT NULL AND u.deleted_at IS NULL
    )
    FROM qmaps_private.accounts a
    LEFT JOIN auth.users u ON u.id = a.user_id
  UNION ALL
  -- The next holder inherits drafts as well as the published storefront.
  -- Feed order and exact text matter for reads and guarded edits.
  SELECT 'business_content', c.id::text, jsonb_build_array(
      c.id, c.business_id, c.kind, c.title, c.body, c.link_url, c.is_published, c.created_at
    )
    FROM public.business_content c
)
SELECT kind, encode(sha256(convert_to(string_agg(
    encode(sha256(convert_to(state::text, 'UTF8')), 'hex'), '' ORDER BY identity COLLATE "C"
  ), 'UTF8')), 'hex')
  FROM workflow_state GROUP BY kind ORDER BY kind;

\if :has_menu
-- A new holder inherits every menu page, including unavailable drafts.
-- Compare the same fields and microsecond revision as qmaps_list_owned_menu.
-- Keep the actual content and per-item digests inside PostgreSQL.
WITH menu_state AS (
  SELECT m.id, (row_number() OVER (ORDER BY m.id) - 1) / 4096 AS batch,
    encode(sha256(convert_to(jsonb_build_array(
      m.id, m.business_id, m.name, m.description, m.category, m.price_cents, m.currency,
      m.is_available, m.sort_order, m.updated_at
    )::text, 'UTF8')), 'hex') AS digest
  FROM public.business_menu_items m
)
SELECT 'menu', encode(sha256(convert_to(string_agg(digest, '' ORDER BY id), 'UTF8')), 'hex')
  FROM menu_state GROUP BY batch ORDER BY batch;
\endif

-- The exact receipt can be on any page. Compare all reviews in bounded
-- batches, without returning authors, review text or replies to the shell.
-- This role has no session, so evaluate blocks for the current holder.
WITH review_state AS (
  SELECT r.id, (row_number() OVER (ORDER BY r.id) - 1) / 4096 AS batch,
    encode(sha256(convert_to(jsonb_build_array(
      r.id, r.business_id, r.user_id, p.display_name, r.rating, r.body,
      r.moderation_status, r.created_at, r.owner_reply, r.owner_replied_at,
      b.avg_rating, b.reviews_count,
      EXISTS (SELECT 1 FROM qmaps_private.publisher_blocks blocked
        WHERE blocked.viewer = b.owner_user_id AND blocked.publisher = r.user_id)
    )::text, 'UTF8')), 'hex') AS digest
  FROM public.reviews r
  LEFT JOIN public.businesses b ON b.id = r.business_id
  LEFT JOIN public.profiles p ON p.id = r.user_id
)
SELECT 'review', encode(sha256(convert_to(string_agg(digest, '' ORDER BY id), 'UTF8')), 'hex')
  FROM review_state GROUP BY batch ORDER BY batch;
SQL
}

# Bound each aggregate and compare in primary-key order. Keep the results private.
preference_snapshot() {
  psql -XqAt -v ON_ERROR_STOP=1 -d "$1" -f - <<'SQL'
-- The first upgrade baseline has preferences but predates migration 009.
-- A registered or partially present overlay must still be readable.
SELECT to_regclass('public.qmaps_verified_restaurant_categories') IS NOT NULL OR
    to_regprocedure('public.qmaps_show_verified_restaurant_category(uuid,text,text)') IS NOT NULL OR
    EXISTS (SELECT FROM qmaps_private.schema_migrations WHERE filename = '009-verified-restaurant-categories.sql')
    AS has_verified_categories
\gset
-- Rows can match even when the next view or dismissal cannot be saved.
-- Compare effective privileges, including on empty tables. Older schemas
-- may predate the verified category table and the effective category view.
WITH preference_access AS (
  SELECT required.relation_name, a.attname::text AS column_name, op.privilege_name,
    has_column_privilege('anon', a.attrelid, a.attnum, op.privilege_name) AS guest_access,
    has_column_privilege('authenticated', a.attrelid, a.attnum, op.privilege_name) AS member_access,
    has_column_privilege('qmaps_gateway', a.attrelid, a.attnum, op.privilege_name) AS gateway_access
  FROM (VALUES
    ('public.qmaps_directory_preferences', ARRAY['SELECT','INSERT','UPDATE']),
    ('public.categories', ARRAY['SELECT']),
    ('public.business_categories', ARRAY['SELECT']),
    ('public.qmaps_effective_directory_categories', ARRAY['SELECT']),
    ('public.qmaps_verified_restaurant_categories', ARRAY['SELECT'])
  ) AS required(relation_name, operations)
  JOIN pg_attribute a ON a.attrelid = to_regclass(required.relation_name)
    AND a.attnum > 0 AND NOT a.attisdropped
  CROSS JOIN LATERAL unnest(required.operations) AS op(privilege_name)
)
SELECT encode(sha256(convert_to(jsonb_agg(to_jsonb(p)
    ORDER BY relation_name COLLATE "C", column_name COLLATE "C", privilege_name COLLATE "C"
  )::text, 'UTF8')), 'hex')
  FROM preference_access p;

-- The backup role bypasses row security. Identical grants and rows can
-- hide a missing viewer policy or a WITH CHECK that rejects dismissals.
-- pg_policies resolves role names and deparses expressions across restores.
SET search_path TO pg_catalog;
-- ON CONFLICT (user_id, business_id) needs an immediate key. Both
-- references must still cascade even when the restored history is empty.
-- A CHECK can reject the next dismissal without changing a single row.
-- Compare definitions rather than database-local OIDs or names.
SELECT pg_get_constraintdef(oid) AS definition
  FROM pg_constraint
  WHERE conrelid = 'public.qmaps_directory_preferences'::regclass AND contype IN ('p','u','f','c')
  ORDER BY pg_get_constraintdef(oid) COLLATE "C";

-- An independent unique index can also serve ON CONFLICT without a
-- pg_constraint row. Fingerprint key columns, not extra INCLUDE columns.
SELECT encode(sha256(convert_to(definition::text, 'UTF8')), 'hex')
  FROM (
    SELECT jsonb_build_array(i.indisvalid, i.indisready, i.indimmediate,
      ARRAY(SELECT pg_get_indexdef(i.indexrelid, k, false)
            FROM generate_series(1, i.indnkeyatts) k ORDER BY k),
      pg_get_expr(i.indpred, i.indrelid)) AS definition
    FROM pg_index i
    WHERE i.indrelid = 'public.qmaps_directory_preferences'::regclass
      AND i.indisunique AND NOT EXISTS (
        SELECT FROM pg_constraint c WHERE c.conrelid = i.indrelid AND c.conindid = i.indexrelid
      )
  ) AS preference_indexes ORDER BY definition;

-- The effective category view reads with the viewer's privileges. Check
-- its definition and execution mode as well as each underlying policy.
SELECT encode(sha256(convert_to(jsonb_build_array(
    c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity, pg_get_userbyid(c.relowner),
    (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.policyname COLLATE "C")
     FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname),
    CASE WHEN c.relkind = 'v' THEN pg_get_viewdef(c.oid) END,
    EXISTS (SELECT FROM pg_options_to_table(c.reloptions)
      WHERE option_name = 'security_invoker' AND option_value::boolean)
  )::text, 'UTF8')), 'hex')
  FROM pg_class c
  WHERE c.oid IN ('public.qmaps_directory_preferences'::regclass, 'public.categories'::regclass,
                  'public.business_categories'::regclass, to_regclass('public.qmaps_verified_restaurant_categories'),
                  to_regclass('public.qmaps_effective_directory_categories'))
  ORDER BY c.relname COLLATE "C";

WITH ranked AS (
  -- The backup role has no viewer session and bypasses row security. Apply
  -- the viewer's blocks and verified-category eligibility explicitly.
  SELECT p.user_id, p.business_id, p.viewed_at, p.dismissed,
    CASE WHEN NOT p.dismissed AND p.viewed_at IS NOT NULL
        AND b.is_active AND b.status IN ('open', 'temporarily_closed', 'seasonal')
        AND NOT EXISTS (
          SELECT 1 FROM qmaps_private.publisher_blocks blocked
          WHERE blocked.viewer = p.user_id AND blocked.publisher = b.owner_user_id
        )
      THEN jsonb_build_array(b.city, ARRAY(
        SELECT bc.category_id FROM public.business_categories bc
        JOIN public.categories c ON c.id = bc.category_id AND c.is_active
        WHERE bc.business_id = b.id
\if :has_verified_categories
        UNION ALL
        SELECT v.category_id FROM public.qmaps_verified_restaurant_categories v
        JOIN public.categories c ON c.id = v.category_id AND c.is_active AND c.slug = 'restaurants'
        WHERE v.business_id = b.id AND public.qmaps_show_verified_restaurant_category(
          v.business_id, v.source_ref, v.reviewed_name_sha256)
\endif
        ORDER BY 1
      ))
    END AS visit,
    (row_number() OVER (ORDER BY p.user_id, p.business_id) - 1) / 4096 AS batch
  FROM public.qmaps_directory_preferences p
  LEFT JOIN public.businesses b ON b.id = p.business_id
)
SELECT encode(sha256(convert_to(jsonb_agg(
    jsonb_build_array(user_id, business_id, extract(epoch FROM viewed_at), dismissed, visit)
    ORDER BY user_id, business_id
  )::text, 'UTF8')), 'hex')
FROM ranked GROUP BY batch ORDER BY batch;
SQL
}

source_counts_before=$(count_snapshot qmaps)
source_claim_workflow_before=$(claim_workflow_snapshot qmaps)
source_preferences_before=$(preference_snapshot qmaps)

target=qmaps_restore_check_$$
createdb --template=template0 "$target"
# Report cleanup failures explicitly without losing the original restore status.
cleanup_restore() {
  status=$?
  trap - EXIT
  if ! dropdb --if-exists "$target"; then
    printf '%s\n' 'Temporary restore database cleanup failed' >&2
    if [ "$status" -eq 0 ]; then status=1; fi
  fi
  exit "$status"
}
trap cleanup_restore EXIT
pg_restore --exit-on-error --dbname="$target" "$archive"
psql -X -d "$target" -v ON_ERROR_STOP=1 <<'SQL'
SELECT 'public_catalogue', count(*) FROM public.businesses WHERE is_active;
SELECT 'private_accounts', count(*) FROM qmaps_private.accounts;
DO $check$
BEGIN
  IF has_any_column_privilege('anon','qmaps_private.accounts','SELECT')
      OR has_any_column_privilege('authenticated','qmaps_private.accounts','SELECT') THEN
    RAISE EXCEPTION 'Private account read privilege after restore';
  END IF;
END
$check$;
SQL
restored_counts=$(count_snapshot "$target")
source_counts_after=$(count_snapshot qmaps)
if [ "$source_counts_before" != "$source_counts_after" ]; then
  echo 'Source row counts changed during verification; create a fresh archive and retry in a stable window' >&2
  exit 1
fi
if [ "$restored_counts" != "$source_counts_before" ]; then
  echo 'Restored business row counts differ from the source snapshot' >&2
  printf 'source_counts %s\nrestored_counts %s\n' "$source_counts_before" "$restored_counts" >&2
  exit 1
fi
printf 'source_counts_before %s\nrestored_counts %s\nsource_counts_after %s\n' \
  "$source_counts_before" "$restored_counts" "$source_counts_after"

restored_claim_workflow=$(claim_workflow_snapshot "$target")
source_claim_workflow_after=$(claim_workflow_snapshot qmaps)
if [ "$source_claim_workflow_before" != "$source_claim_workflow_after" ]; then
  echo 'Source claim workflow state changed during verification; create a fresh archive and retry in a stable window' >&2
  exit 1
fi
if [ "$restored_claim_workflow" != "$source_claim_workflow_before" ]; then
  echo 'Restored claim workflow state differs from the source snapshot' >&2
  exit 1
fi

restored_preferences=$(preference_snapshot "$target")
source_preferences_after=$(preference_snapshot qmaps)
if [ "$source_preferences_before" != "$source_preferences_after" ]; then
  echo 'Source directory preferences changed during verification; retry in a stable window' >&2
  exit 1
fi
if [ "$restored_preferences" != "$source_preferences_before" ]; then
  echo 'Restored directory preferences differ from the source snapshot' >&2
  exit 1
fi

# Compare exact migration receipts, retaining microseconds and timezone independence.
receipts='SELECT jsonb_build_array(filename, extract(epoch FROM applied_at))
  FROM qmaps_private.schema_migrations ORDER BY filename COLLATE "C"'
restored_receipts=$(psql -X -At -d "$target" -v ON_ERROR_STOP=1 -c "$receipts")
source_receipts=$(psql -X -At -d qmaps -v ON_ERROR_STOP=1 -c "$receipts")
if [ "$restored_receipts" != "$source_receipts" ]; then
  echo 'Registry mismatch between source database and restored archive' >&2
  exit 1
fi
printf 'registry_rows %s\n' "$(printf '%s' "$restored_receipts" | awk 'END { print NR }')"
registry='SELECT filename FROM qmaps_private.schema_migrations ORDER BY filename COLLATE "C"'
restored_registry=$(psql -X -At -d "$target" -v ON_ERROR_STOP=1 -c "$registry")
# Informational only: shipped files may legitimately be ahead of the registry.
shipped=$(find /opt/qmaps/server/db/upgrades -maxdepth 1 -name '[0-9][0-9][0-9]-*.sql' -exec basename {} \; | LC_ALL=C sort)
if [ "$restored_registry" != "$shipped" ]; then
  echo 'registry_pending_or_unknown:'
  printf 'shipped:\n%s\nrestored:\n%s\n' "$shipped" "$restored_registry"
else
  echo 'registry_matches_shipped_upgrades true'
fi

final_sha256=$(archive_digest)
if [ "$final_sha256" != "$archive_sha256" ]; then
  echo 'Archive changed during restore verification' >&2
  exit 1
fi
printf 'claim_workflow_restored true\n'
printf 'directory_preferences_restored true\n'
if [ "$#" -eq 2 ]; then
  printf 'recorded_sha256_verified true\n'
fi
