#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077

fail() { printf '%s\n' "$*" >&2; exit 1; }
if [[ $# -ne 2 ]]; then fail "Usage: $0 CANDIDATE_CHECKOUT BASELINE_CHECKOUT"; fi
candidate=$(CDPATH= cd -- "$1" && pwd -P)
baseline=$(CDPATH= cd -- "$2" && pwd -P)
baseline_sha=${QMAPS_UPGRADE_BASELINE_SHA:-}
candidate_sha=$(git -C "$candidate" rev-parse --verify HEAD)
[[ $baseline_sha =~ ^[0-9a-f]{40}$ ]] || fail "Expected the full pinned baseline SHA from the workflow"
[[ $(git -C "$baseline" rev-parse --verify HEAD) == "$baseline_sha" ]] || fail "Unexpected baseline checkout"
[[ $candidate_sha =~ ^[0-9a-f]{40}$ && $candidate_sha != "$baseline_sha" ]] || fail "Expected a distinct candidate checkout"
[[ $candidate != "$baseline/"* && $baseline != "$candidate/"* ]] || fail "Checkouts must not be nested"

export QMAPS_UPGRADE_BASELINE_HAS_CLAIMS=0
checkpoint=011-place-claim-supersession.sql
marker_query="select exists (select 1 from information_schema.columns where table_schema='public' and table_name='business_claim_requests' and column_name='resolution_reason')"
if [[ -f $baseline/server/db/upgrades/018-own-place-claim-history.sql ]]; then
  # The API observed online already includes claim history and migration 011.
  # Exercise receipt failure on the first migration absent from that checkout.
  QMAPS_UPGRADE_BASELINE_HAS_CLAIMS=1
  checkpoint=023-owner-place-contact.sql
  marker_query="select to_regprocedure('public.qmaps_edit_owned_place_contact_guarded(uuid,text,text,text,text)') is not null"
fi
[[ ! -e "$baseline/server/db/upgrades/$checkpoint" && -f "$candidate/server/db/upgrades/$checkpoint" ]] ||
  fail "Expected a candidate-only checkpoint migration: $checkpoint"

# This test must use the local Docker socket, not a configured remote context.
unset DOCKER_CONTEXT COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES
export DOCKER_HOST=unix:///var/run/docker.sock
export SERVICE_PASSWORD_POSTGRES SERVICE_PASSWORD_GATEWAY
SERVICE_PASSWORD_POSTGRES=$(openssl rand -hex 32)
SERVICE_PASSWORD_GATEWAY=$(openssl rand -hex 32)
qa_parent=$(CDPATH= cd -- "${TMPDIR:-/tmp}" && pwd -P)
[[ "$qa_parent/" != "$candidate/"* && "$qa_parent/" != "$baseline/"* ]] ||
  fail "Private fixture files must remain outside both Docker build contexts"
qa=$(mktemp -d "$qa_parent/qmaps-release-upgrade.XXXXXXXX")
project="qmaps-release-upgrade-$(openssl rand -hex 8)"
old_image="$project-api:$baseline_sha"
new_image="$project-api:$candidate_sha"
compose_manifest="$baseline/compose.qmaps.yaml"
export QMAPS_UPGRADE_DB_CONTEXT="$baseline" QMAPS_UPGRADE_API_CONTEXT="$baseline" QMAPS_UPGRADE_API_IMAGE="$old_image"
export SOURCE_COMMIT="$baseline_sha"

cat > "$qa/override.yaml" <<'YAML'
services:
  qmaps-db:
    build:
      context: ${QMAPS_UPGRADE_DB_CONTEXT:?required}
    labels:
      ca.qmaps.qa.disposable: authenticated-routing
  qmaps-migrate:
    build:
      context: ${QMAPS_UPGRADE_API_CONTEXT:?required}
  qmaps-api:
    image: ${QMAPS_UPGRADE_API_IMAGE:?required}
    build:
      context: ${QMAPS_UPGRADE_API_CONTEXT:?required}
    labels:
      ca.qmaps.qa.disposable: authenticated-routing
    ports:
      - target: 3000
        published: "0"
        host_ip: 127.0.0.1
YAML

compose() {
  docker compose --env-file /dev/null --project-name "$project" \
    -f "$compose_manifest" -f "$qa/override.yaml" "$@"
}
cleanup() {
  local status=$?
  trap - EXIT
  if ! compose down --volumes --remove-orphans --rmi local --timeout 5 >"$qa/cleanup.log" 2>&1; then
    printf '%s\n' "Could not remove the disposable Compose resources for $project" >&2
    if [[ $status == 0 ]]; then status=1; fi
  fi
  docker image rm "$old_image" "$new_image" >/dev/null 2>&1 || true
  rm -rf -- "$qa"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Docker and psql diagnostics are retained only in the private temp directory:
# subprocess output can contain generated credentials or fixture values.
run() {
  local label=$1
  shift
  printf '\n%s\n' "$label"
  if ! "$@" >"$qa/command.log" 2>&1; then fail "$label failed in the disposable stack"; fi
}
execute_sql() {
  compose exec -T qmaps-db psql -XqAt -U postgres -d qmaps -v ON_ERROR_STOP=1 -c "$1" 2>"$qa/command.log"
}
volume_identity() {
  docker container inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Type}}:{{.Name}}{{end}}{{end}}' "$1"
}
ledger() {
  execute_sql "select filename || chr(9) || applied_at::text from qmaps_private.schema_migrations order by filename collate \"C\""
}
expected_migrations() {
  local file
  for file in "$1"/server/db/upgrades/[0-9][0-9][0-9]-*.sql; do
    [[ -f $file ]] || fail "No migration files in checkout"
    basename -- "$file"
  done | LC_ALL=C sort
}
check_ledger() {
  local checkout=$1 receipts=$2
  [[ $(printf '%s\n' "$receipts" | cut -f 1) == "$(expected_migrations "$checkout")" ]] ||
    fail "Migration ledger did not match the exact numbered checkout files"
}
check_database() {
  local current_db
  current_db=$(compose ps -q --no-trunc qmaps-db)
  [[ $current_db == "$db_id" && $(volume_identity "$current_db") == "$db_volume" ]] ||
    fail "The PostgreSQL container or volume changed during the rehearsal"
}
schema_marker() {
  execute_sql "$marker_query"
}
bind_api() {
  local phase=$1 image_id=$2 api binding
  api=$(compose ps -q --no-trunc qmaps-api)
  [[ $api =~ ^[0-9a-f]{64}$ && $(docker container inspect --format '{{.Image}}' "$api") == "$image_id" ]] ||
    fail "Unexpected API image in $phase"
  binding=$(docker port "$api" 3000/tcp)
  [[ $binding =~ ^127\.0\.0\.1:([1-9][0-9]{0,4})$ ]] || fail "The disposable API must only listen on loopback"
  export QMAPS_TEST_ORIGIN="http://$binding"
}
check_api() {
  local phase=$1 image_id=$2
  bind_api "$phase" "$image_id"
  [[ $phase != baseline ]] || [[ ! -e $qa/fixture.json ]] || fail "The baseline fixture was already created"
  # These two scripts own their public-safe assertions and do not print tokens.
  node "$candidate/server/test/live-release.mjs"
  node "$candidate/server/test/release-upgrade-fixture.mjs" "$phase" "$qa/fixture.json"
}

run "Start the exact baseline checkout ($baseline_sha)" compose up --build --wait --wait-timeout 120 qmaps-api
db_id=$(compose ps -q --no-trunc qmaps-db)
[[ $db_id =~ ^[0-9a-f]{64}$ ]] || fail "Missing disposable PostgreSQL container"
db_volume=$(volume_identity "$db_id")
[[ $db_volume == "volume:${project}_qmaps-postgresql" ]] || fail "Expected a new project-scoped PostgreSQL volume"
old_image_id=$(docker image inspect --format '{{.Id}}' "$old_image")
before=$(ledger)
check_ledger "$baseline" "$before"
printf 'QMAPS baseline migration receipts: %s\n' "$(printf '%s\n' "$before" | wc -l)"
[[ $(schema_marker) == f ]] || fail "Baseline already has the candidate schema marker"
if [[ $QMAPS_UPGRADE_BASELINE_HAS_CLAIMS == 1 ]]; then
  # Keep the withdrawal independent of the listing used for the approval.
  QMAPS_UPGRADE_RETRY_PLACE=$(execute_sql "insert into public.businesses(name,address,city,is_active,is_claimed)
    values ('Fiche de recette du retrait','Adresse de recette','Laval',true,false) returning id")
  [[ $QMAPS_UPGRADE_RETRY_PLACE =~ ^[0-9a-f-]{36}$ ]] || fail "Missing disposable retry listing"
  export QMAPS_UPGRADE_RETRY_PLACE
fi
check_api baseline "$old_image_id"
# Check the candidate verifier against the populated baseline before any
# upgrade. Keep both the temporary archive and the restore in this QA stack.
run "Verify the pre-upgrade archive with the candidate restore checks" \
  compose exec -T qmaps-db sh -ec '
    archive=$(mktemp)
    cleanup_archive() { rm -f -- "$archive"; }
    trap cleanup_archive EXIT
    pg_dump -h /var/run/postgresql -U postgres -d qmaps -Fc -f "$archive" </dev/null
    sh -s -- "$archive"
  ' < "$candidate/server/db/verify-backup.sh"
if [[ $QMAPS_UPGRADE_BASELINE_HAS_CLAIMS == 1 ]]; then
  QMAPS_UPGRADE_ORIGINAL_CLAIM=$(execute_sql "select id from public.business_claim_requests
    where business_id='$QMAPS_UPGRADE_RETRY_PLACE' and status='pending' and submission_id is not null")
  [[ $QMAPS_UPGRADE_ORIGINAL_CLAIM =~ ^[0-9a-f-]{36}$ ]] || fail "Expected one pre-migration submission"
  export QMAPS_UPGRADE_ORIGINAL_CLAIM
fi
# Prove the guard is installed on the original volume, not inherited from a fresh image.
[[ $(execute_sql "select to_regnamespace('qmaps_closure_private') is null") == t ]] || fail "Baseline unexpectedly contains closure attestation schema"
execute_sql "insert into public.account_deletion_requests(id,user_id,status) values ('e2222222-2222-4222-8222-222222222229','e1111111-1111-4111-8111-111111111119','completed')" >/dev/null

# Prepare exact preexisting fixtures while the baseline runs:
# a legacy rejection, an unowned listing with an imported name, and an independent reviewer.
claim_fixtures=$(cat <<'SQL'
WITH fixture AS (
  SELECT observer.user_id, reviewer.user_id AS reviewer_id,
    historical.id AS historical_id, handoff.id AS handoff_id
  FROM qmaps_private.accounts observer
  JOIN qmaps_private.accounts owner ON owner.handle=replace(observer.handle,'qa-upgrade-observer-','qa-upgrade-client-')
  JOIN qmaps_private.accounts reviewer ON reviewer.handle=replace(observer.handle,'qa-upgrade-observer-','qa-upgrade-reviewer-')
  JOIN public.businesses historical ON historical.owner_user_id=owner.user_id
    AND historical.name='Commerce QMAPS de mise à niveau ' || right(observer.handle,16) || ' 2'
  JOIN public.businesses handoff ON handoff.owner_user_id=owner.user_id
    AND handoff.name='Commerce QMAPS de mise à niveau ' || right(observer.handle,16) || ' 3'
  WHERE observer.handle ~ '^qa-upgrade-observer-[0-9a-f]{16}$' AND historical.is_active AND handoff.is_active
), seeded AS (
  INSERT INTO public.business_claim_requests(business_id,user_id,status,contact_name,business_email,message,created_at)
  SELECT historical_id,user_id,'rejected','Demandeur de recette','recette@example.invalid',
    'Ancienne demande refusée sur le volume jetable.',TIMESTAMPTZ '2026-02-28 12:00:00 UTC'
  FROM fixture WHERE (SELECT count(*) FROM fixture)=1
  RETURNING id
), opened AS (
  UPDATE public.businesses b SET owner_user_id=NULL,is_claimed=false,name='  ' || b.name || '  '
  FROM fixture WHERE b.id=fixture.handoff_id AND (SELECT count(*) FROM fixture)=1
  RETURNING b.id
), role_granted AS (
  INSERT INTO public.user_roles(user_id,role)
  SELECT reviewer_id,'admin' FROM fixture WHERE (SELECT count(*) FROM fixture)=1
  RETURNING user_id
)
SELECT concat_ws(':',(SELECT count(*) FROM seeded),(SELECT count(*) FROM opened),(SELECT count(*) FROM role_granted))
SQL
)
[[ $(execute_sql "$claim_fixtures") == 1:1:1 ]] ||
  fail "Expected one legacy claim, one eligible listing and one synthetic reviewer on the disposable baseline"

rating_fixtures=$(cat <<'SQL'
INSERT INTO public.businesses (id,name,address,city,avg_rating,reviews_count,updated_at) VALUES
  ('f7630000-0000-4000-8000-000000000001','Notes mixtes avant migration','Recette','Montréal',0,0,'2025-01-01T00:00:00Z'),
  ('f7630000-0000-4000-8000-000000000002','Avis masqué avant migration','Recette','Montréal',0,0,'2025-01-01T00:00:00Z'),
  ('f7630000-0000-4000-8000-000000000003','Note importée sans avis local','Recette','Montréal',4.20,19,'2025-01-01T00:00:00Z');
INSERT INTO auth.users (id) VALUES
  ('f7630000-0000-4000-8000-000000000010'),('f7630000-0000-4000-8000-000000000011'),
  ('f7630000-0000-4000-8000-000000000012');
INSERT INTO public.reviews (business_id,user_id,rating,moderation_status) VALUES
  ('f7630000-0000-4000-8000-000000000001','f7630000-0000-4000-8000-000000000010',5,'visible'),
  ('f7630000-0000-4000-8000-000000000001','f7630000-0000-4000-8000-000000000011',1,'hidden'),
  ('f7630000-0000-4000-8000-000000000002','f7630000-0000-4000-8000-000000000012',2,'needs_review');
SQL
)
execute_sql "$rating_fixtures" >/dev/null

# Legacy API images use the stored cover flag directly. Seed one stale and
# one valid link on the first two rating fixtures before the upgrade.
execute_sql "
  UPDATE public.businesses SET owner_user_id='f7630000-0000-4000-8000-000000000010'
    WHERE id IN ('f7630000-0000-4000-8000-000000000001','f7630000-0000-4000-8000-000000000002');
  INSERT INTO qmaps_private.media (id,business_id,user_id,mime,data)
    SELECT id,id,owner_user_id,'image/png',
      decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5+sAAAAASUVORK5CYII=', 'base64')
    FROM public.businesses WHERE id IN ('f7630000-0000-4000-8000-000000000001','f7630000-0000-4000-8000-000000000002');
  INSERT INTO qmaps_private.gallery_covers (business_id,photo_id)
    SELECT business_id,id FROM qmaps_private.media WHERE user_id='f7630000-0000-4000-8000-000000000010';
  UPDATE public.businesses SET owner_user_id='f7630000-0000-4000-8000-000000000011'
    WHERE id='f7630000-0000-4000-8000-000000000001';" >/dev/null
cover_receipt() {
  execute_sql "SELECT concat_ws(':',count(*),count(c.photo_id) FILTER (WHERE m.user_id<>b.owner_user_id),
    count(c.photo_id) FILTER (WHERE m.user_id=b.owner_user_id))
    FROM qmaps_private.media m JOIN public.businesses b ON b.id=m.business_id
    LEFT JOIN qmaps_private.gallery_covers c ON c.photo_id=m.id AND c.business_id=m.business_id
    WHERE m.user_id='f7630000-0000-4000-8000-000000000010'"
}
[[ $(cover_receipt) == '2:1:1' ]] || fail "Expected one stale and one valid cover before migration"

rating_receipt() {
  execute_sql "SELECT string_agg(concat_ws(':',avg_rating,reviews_count),';' ORDER BY id)
    || '/' || count(*) FILTER (WHERE id='f7630000-0000-4000-8000-000000000003'
       AND updated_at='2025-01-01T00:00:00Z'::timestamptz)
    || '/' || (SELECT count(*) FROM public.reviews WHERE business_id IN
      ('f7630000-0000-4000-8000-000000000001','f7630000-0000-4000-8000-000000000002'))
    FROM public.businesses WHERE id IN
      ('f7630000-0000-4000-8000-000000000001','f7630000-0000-4000-8000-000000000002','f7630000-0000-4000-8000-000000000003')"
}
[[ $(rating_receipt) == '3.00:2;2.00:1;4.20:19/1/3' ]] ||
  fail "The baseline did not reproduce the historical public review totals"

compose_manifest="$candidate/compose.qmaps.yaml"
export QMAPS_UPGRADE_API_CONTEXT="$candidate" QMAPS_UPGRADE_API_IMAGE="$new_image"
export SOURCE_COMMIT="$candidate_sha"
run "Build the candidate migrator and API ($candidate_sha)" compose build qmaps-migrate qmaps-api
new_image_id=$(docker image inspect --format '{{.Id}}' "$new_image")
[[ $new_image_id != "$old_image_id" ]] || fail "Candidate build overwrote or reused the baseline API image"

# Deliberately skip the migrator once on this disposable volume. A stamped,
# reachable candidate must not advertise readiness before its schema exists.
run "Start only the candidate before migrating the disposable database" compose up -d --no-deps --force-recreate --no-build --pull never qmaps-api
check_database
[[ $(ledger) == "$before" ]] || fail "The negative readiness test unexpectedly migrated the database"
bind_api pending "$new_image_id"
node "$candidate/server/test/schema-readiness-live.mjs" pending

# Force failure at the exact receipt-persistence step. PostgreSQL must roll
# back the checkpoint schema change along with its receipt.
receipt_refusal=$(cat <<'SQL'
CREATE FUNCTION qmaps_private.qmaps_ci_refuse_checkpoint_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.filename = TG_ARGV[0] THEN
    RAISE EXCEPTION 'QMAPS CI refused migration receipt %', NEW.filename;
  END IF;
  RETURN NEW;
END;
$$;
SQL
)
execute_sql "$receipt_refusal
CREATE TRIGGER qmaps_ci_refuse_checkpoint_receipt BEFORE INSERT ON qmaps_private.schema_migrations
  FOR EACH ROW EXECUTE FUNCTION qmaps_private.qmaps_ci_refuse_checkpoint_receipt('$checkpoint');" >/dev/null
if compose run --rm --no-deps qmaps-migrate >"$qa/command.log" 2>&1; then
  fail "The deliberately refused migration receipt did not stop the migrator"
fi
grep -Fq "QMAPS CI refused migration receipt $checkpoint" "$qa/command.log" ||
  fail "The disposable migrator failed before the expected receipt refusal"
execute_sql 'DROP TRIGGER qmaps_ci_refuse_checkpoint_receipt ON qmaps_private.schema_migrations;
DROP FUNCTION qmaps_private.qmaps_ci_refuse_checkpoint_receipt()' >/dev/null
check_database
failed=$(ledger)
before_checkpoint=$(expected_migrations "$candidate" | awk -v checkpoint="$checkpoint" '$0 == checkpoint { exit } { print }')
[[ $(printf '%s\n' "$failed" | cut -f 1) == "$before_checkpoint" ]] ||
  fail "Receipt failure changed the completed migration prefix or recorded $checkpoint"
[[ $(schema_marker) == f ]] || fail "A failed receipt left the checkpoint schema committed"

run "Apply candidate migrations in place" compose run --rm --no-deps qmaps-migrate
check_database
after=$(ledger)
check_ledger "$candidate" "$after"
printf 'QMAPS candidate migration receipts: %s\n' "$(printf '%s\n' "$after" | wc -l)"
before_count=$(printf '%s\n' "$before" | wc -l)
[[ $(printf '%s\n' "$after" | sed -n "1,${before_count}p") == "$before" ]] || fail "An applied migration receipt changed"
[[ $before != "$after" && $(schema_marker) == t ]] || fail "The upgrade did not apply the expected schema changes"
corrected_ratings='5.00:1;0.00:0;4.20:19/1/3'
[[ $(rating_receipt) == "$corrected_ratings" ]] ||
  fail "The upgrade failed to reconcile preexisting public ratings while preserving review rows and unrelated imported totals"
[[ $(cover_receipt) == '2:0:1' ]] || fail "Upgrade must preserve both photos and only the current owner's choice"
run "Confirm migration replay is a no-op" compose run --rm --no-deps qmaps-migrate
check_database
[[ $(ledger) == "$after" ]] || fail "Migration replay changed the applied ledger"
[[ $(rating_receipt) == "$corrected_ratings" ]] || fail "Migration replay changed the reconciled ratings"
# Exercise the full closure transaction on the same retained PostgreSQL volume.
[[ $(execute_sql "select count(*) from qmaps_private.schema_migrations where filename='052-closure-erasure-attestation.sql'") == 1 ]] || fail "Missing 052 migration receipt"
[[ $(execute_sql "select count(*) from public.account_deletion_requests where id='e2222222-2222-4222-8222-222222222229' and status='completed'") == 1 ]] || fail "Historical closure was lost"
[[ $(execute_sql "select count(*) from qmaps_closure_private.erasure_attestations where request_id='e2222222-2222-4222-8222-222222222229'") == 0 ]] || fail "Historical closure was falsely attested"
execute_sql "update public.account_deletion_requests set internal_note='synthetic historical note' where id='e2222222-2222-4222-8222-222222222229'" >/dev/null
if execute_sql "update public.account_deletion_requests set status='processing' where id='e2222222-2222-4222-8222-222222222229'" >/dev/null; then
  fail "Historical completed closure was reopened"
fi
grep -Fq 'Completed closure receipt is immutable' "$qa/command.log" || fail "Historical closure failed for an unexpected reason"
[[ $(execute_sql "select count(*) from public.account_deletion_requests where id='e2222222-2222-4222-8222-222222222229' and status='completed' and internal_note='synthetic historical note'") == 1 ]] || fail "Historical closure note was not preserved"
run "Verify closure attestation on retained PostgreSQL volume" compose exec -T qmaps-db psql -X -U postgres -d qmaps < "$candidate/server/test/closure.sql"
check_database
printf 'QMAPS migration %s and its receipt roll back together, then retry exactly once.\n' "$checkpoint"
printf '%s\n' 'QMAPS retained-volume review totals repaired, with the original reviews and unrelated imported rating preserved.'

run "Start only the candidate API" compose up --no-deps --force-recreate --no-build --pull never --wait --wait-timeout 90 qmaps-api
check_database
check_api candidate "$new_image_id"
node "$candidate/server/test/schema-readiness-live.mjs" ready
execute_sql 'ALTER FUNCTION qmaps_private.qmaps_public_review_totals(uuid) RENAME TO qmaps_public_review_totals_qa_only' >/dev/null
ratings_ready=0
node "$candidate/server/test/schema-readiness-live.mjs" pending || ratings_ready=$?
execute_sql 'ALTER FUNCTION qmaps_private.qmaps_public_review_totals_qa_only(uuid) RENAME TO qmaps_public_review_totals' >/dev/null
[[ $ratings_ready == 0 ]] || fail "The candidate advertised readiness without the public-rating migration"
node "$candidate/server/test/schema-readiness-live.mjs" ready

# Restore each grant even when the readiness assertion fails. These are
# separate checks on the same disposable database, not role changes in use.
check_schema_grant() {
  local label=$1 revoked=$2 restored=$3 grant_check=0
  execute_sql "$revoked" >/dev/null
  node "$candidate/server/test/schema-readiness-live.mjs" pending || grant_check=$?
  execute_sql "$restored" >/dev/null
  [[ $grant_check == 0 ]] || fail "The candidate advertised readiness without $label"
  node "$candidate/server/test/schema-readiness-live.mjs" ready
}
check_schema_grant 'the review attribution check for ordinary writes' \
  'alter table public.reviews enable replica trigger qmaps_check_review_attribution' \
  'alter table public.reviews enable trigger qmaps_check_review_attribution'
check_schema_grant 'the cover cleanup on owner change' \
  'alter table public.businesses disable trigger qmaps_clear_transferred_cover' \
  'alter table public.businesses enable trigger qmaps_clear_transferred_cover'
check_schema_grant 'the cover ownership check for ordinary writes' \
  'alter table qmaps_private.gallery_covers enable replica trigger qmaps_check_cover_owner' \
  'alter table qmaps_private.gallery_covers enable trigger qmaps_check_cover_owner'
# Session lookup and the admin totals use the gateway directly. The role
# lookup in /me and /console runs under the scoped authenticated role.
for relation in sessions attempts; do
  for privilege in select insert delete; do
    check_schema_grant "the gateway $relation $privilege grant" \
      "revoke $privilege on qmaps_private.$relation from qmaps_gateway" \
      "grant $privilege on qmaps_private.$relation to qmaps_gateway"
  done
done
for relation in accounts attempts; do
  check_schema_grant "the gateway $relation UPDATE grant" \
    "revoke update on qmaps_private.$relation from qmaps_gateway" \
    "grant update on qmaps_private.$relation to qmaps_gateway"
done
check_schema_grant 'the gateway active listing count' \
  'revoke select (is_active) on public.businesses from qmaps_gateway' \
  'grant select (is_active) on public.businesses to qmaps_gateway'
check_schema_grant 'the gateway media count' \
  'revoke select on qmaps_private.media from qmaps_gateway' \
  'grant select on qmaps_private.media to qmaps_gateway'
check_schema_grant 'the authenticated role lookup' \
  'revoke select on public.user_roles from authenticated' \
  'grant select on public.user_roles to authenticated'
# A partial SELECT cannot validate a session or identify an administrator.
# Check both directions without changing the default grants in migrations.
execute_sql 'revoke select on qmaps_private.sessions from qmaps_gateway;
  grant select (token_hash,user_id,expires_at) on qmaps_private.sessions to qmaps_gateway;
  revoke select on public.user_roles from authenticated;
  grant select (user_id,role) on public.user_roles to authenticated' >/dev/null
check_schema_grant 'the session expiry column' \
  'revoke select (expires_at) on qmaps_private.sessions from qmaps_gateway' \
  'grant select (expires_at) on qmaps_private.sessions to qmaps_gateway'
check_schema_grant 'the scoped role column' \
  'revoke select (role) on public.user_roles from authenticated' \
  'grant select (role) on public.user_roles to authenticated'
execute_sql 'revoke select (token_hash,user_id,expires_at) on qmaps_private.sessions from qmaps_gateway;
  grant select on qmaps_private.sessions to qmaps_gateway;
  revoke select (user_id,role) on public.user_roles from authenticated;
  grant select on public.user_roles to authenticated' >/dev/null
printf '%s\n' 'Both health aliases require the login, session, role lookup and admin console grants.'

# Public place reads and scoped decisions both resolve auth.uid() and check
# roles. The gateway itself needs schema access to resolve those functions.
for db_role in anon authenticated qmaps_gateway; do
  check_schema_grant "$db_role access to the auth schema" \
    "revoke usage on schema auth from $db_role" \
    "grant usage on schema auth to $db_role"
done
# Listing visibility is evaluated directly under each role. These two
# routines have explicit grants, unlike the default grants checked below.
for signature in 'public.qmaps_is_demo_place(uuid,text)' 'public.qmaps_can_see_publisher(uuid)'; do
  for db_role in anon authenticated; do
    check_schema_grant "$db_role execution of $signature" \
      "revoke execute on function $signature from $db_role" \
      "grant execute on function $signature to $db_role"
  done
done
for signature in 'auth.uid()' 'public.has_role(uuid,public.app_role)'; do
  # The fixture grants EXECUTE via PUBLIC. Split it to test each role alone.
  [[ $(execute_sql "select proacl is null from pg_proc where oid=to_regprocedure('$signature')") == t ]] \
    || fail "Expected default grants on $signature in the disposable database"
  execute_sql "grant execute on function $signature to anon, authenticated;
    revoke execute on function $signature from public" >/dev/null
  for db_role in anon authenticated; do
    check_schema_grant "$db_role execution of $signature" \
      "revoke execute on function $signature from $db_role" \
      "grant execute on function $signature to $db_role"
  done
  execute_sql "grant execute on function $signature to public;
    revoke execute on function $signature from anon, authenticated" >/dev/null
done

# The feed always runs as anon. A signed-in listing needs link_url but does
# not order posts. Creating a post with a request ID writes id, not link_url.
content_columns='id,business_id,kind,title,body,is_published'
IFS=, read -r -a post_columns <<< "$content_columns"
execute_sql "revoke select on public.business_content from anon,authenticated;
  grant select ($content_columns,link_url,created_at) on public.business_content to anon;
  grant select ($content_columns,link_url) on public.business_content to authenticated;
  revoke insert (link_url) on public.business_content from authenticated" >/dev/null
node "$candidate/server/test/schema-readiness-live.mjs" ready
for db_role in anon authenticated; do
  for column in "${post_columns[@]}" link_url; do
    check_schema_grant "$db_role content SELECT on $column" \
      "revoke select ($column) on public.business_content from $db_role" \
      "grant select ($column) on public.business_content to $db_role"
  done
done
check_schema_grant 'the public post feed timestamp' \
  'revoke select (created_at) on public.business_content from anon' \
  'grant select (created_at) on public.business_content to anon'
for column in "${post_columns[@]}"; do
  check_schema_grant "the owner post INSERT on $column" \
    "revoke insert ($column) on public.business_content from authenticated" \
    "grant insert ($column) on public.business_content to authenticated"
done
execute_sql "revoke select ($content_columns,link_url,created_at) on public.business_content from anon,authenticated;
  grant select on public.business_content to anon,authenticated;
  grant insert (link_url) on public.business_content to authenticated" >/dev/null
node "$candidate/server/test/schema-readiness-live.mjs" ready
printf '%s\n' 'Both health aliases require the listing action, public post feed and owner post grants.'

# Settings are read anonymously and also by the policy for joining a queue.
for db_role in anon authenticated; do
  check_schema_grant "$db_role service settings read" \
    "revoke select on public.guest_services from $db_role" \
    "grant select on public.guest_services to $db_role"
done
for privilege in insert update; do
  check_schema_grant "the owner waitlist $privilege grant" \
    "revoke $privilege (waitlist) on public.guest_services from authenticated" \
    "grant $privilege (waitlist) on public.guest_services to authenticated"
done
check_schema_grant 'the guest name write' \
  'revoke insert (guest_name) on public.guest_requests from authenticated' \
  'grant insert (guest_name) on public.guest_requests to authenticated'
check_schema_grant 'the waitlist transition' \
  'revoke update (status) on public.guest_requests from authenticated' \
  'grant update (status) on public.guest_requests to authenticated'
# Only the reservation flow uses requested_time.
execute_sql 'revoke select on public.guest_requests from authenticated;
  grant select (id,business_id,user_id,kind,guest_name,party_size,status,created_at) on public.guest_requests to authenticated' >/dev/null
node "$candidate/server/test/schema-readiness-live.mjs" ready
check_schema_grant 'the queue timestamp read' \
  'revoke select (created_at) on public.guest_requests from authenticated' \
  'grant select (created_at) on public.guest_requests to authenticated'
execute_sql 'revoke select (id,business_id,user_id,kind,guest_name,party_size,status,created_at) on public.guest_requests from authenticated;
  grant select on public.guest_requests to authenticated' >/dev/null
printf '%s\n' 'Both health aliases require the public listing, claim decision and waitlist grants.'

for column in name city address owner_user_id; do
  check_schema_grant "the listing creation $column INSERT grant" \
    "revoke insert ($column) on public.businesses from authenticated" \
    "grant insert ($column) on public.businesses to authenticated"
done
# Complete column grants suffice for both creation and exact receipt replay.
receipt_columns='user_id,request_id,place_id,payload_hash,name,city'
execute_sql "revoke select,insert on qmaps_private.place_creation_requests from qmaps_gateway;
  grant select ($receipt_columns),insert ($receipt_columns) on qmaps_private.place_creation_requests to qmaps_gateway" >/dev/null
node "$candidate/server/test/schema-readiness-live.mjs" ready
for privilege in select insert; do
  for column in user_id request_id place_id payload_hash name city; do
    check_schema_grant "the creation receipt $column $privilege grant" \
      "revoke $privilege ($column) on qmaps_private.place_creation_requests from qmaps_gateway" \
      "grant $privilege ($column) on qmaps_private.place_creation_requests to qmaps_gateway"
  done
done
execute_sql "revoke select ($receipt_columns),insert ($receipt_columns) on qmaps_private.place_creation_requests from qmaps_gateway;
  grant select,insert on qmaps_private.place_creation_requests to qmaps_gateway" >/dev/null
check_schema_grant 'the authenticated claim-history EXECUTE grant' \
  'revoke execute on function public.qmaps_own_place_claim_history(uuid) from authenticated' \
  'grant execute on function public.qmaps_own_place_claim_history(uuid) to authenticated'
# Test each claim operation independently of the receipt and history grants.
for signature in \
  'public.qmaps_place_claim_state(uuid)' \
  'public.qmaps_submit_place_claim(uuid,text,text,text)' \
  'public.qmaps_pending_place_claims_with_availability()' \
  'public.qmaps_reviewable_place_claims(uuid)' \
  'public.qmaps_decide_reviewed_place_claim(uuid,text,text,text)' \
  'public.qmaps_read_place_claim_decision(uuid)' \
  'public.qmaps_decide_place_claim(uuid,text,boolean)'
do
  check_schema_grant "the claim operation $signature EXECUTE grant" \
    "revoke execute on function $signature from authenticated" \
    "grant execute on function $signature to authenticated"
done
check_schema_grant 'the compatible profile EXECUTE grant' \
  'revoke execute on function public.qmaps_edit_owned_place_profile(uuid,text,text) from authenticated' \
  'grant execute on function public.qmaps_edit_owned_place_profile(uuid,text,text) to authenticated'
printf '%s\n' 'Both health aliases require the compatible owner profile operation.'
check_schema_grant 'the guarded profile EXECUTE grant' \
  'revoke execute on function public.qmaps_edit_owned_place_profile_guarded(uuid,text,text,text,text) from authenticated' \
  'grant execute on function public.qmaps_edit_owned_place_profile_guarded(uuid,text,text,text,text) to authenticated'
check_schema_grant 'the exact description edit EXECUTE grant' \
  'revoke execute on function public.qmaps_edit_owned_place_description_guarded(uuid,text,text,text) from authenticated' \
  'grant execute on function public.qmaps_edit_owned_place_description_guarded(uuid,text,text,text) to authenticated'

# A profile alone does not cover the owner editor. Remove each remaining
# section's grant independently and confirm both readiness aliases fail.
for signature in \
  'public.qmaps_edit_owned_place_contact_guarded(uuid,text,text,text,text)' \
  'public.qmaps_edit_owned_place_address_guarded(uuid,text,text,text,text,text,text,text,text)' \
  'public.qmaps_set_owned_place_categories_guarded(uuid,uuid[],uuid[])' \
  'public.qmaps_set_owned_place_hours_guarded(uuid,jsonb,text,jsonb)' \
  'public.qmaps_set_owned_place_special_hours_guarded(uuid,jsonb,jsonb)' \
  'public.qmaps_set_owned_place_history_guarded(uuid,integer,text,integer,text)' \
  'public.qmaps_set_owned_place_amenities_guarded(uuid,jsonb,text[],jsonb,jsonb,text[])' \
  'public.qmaps_set_owned_place_attributes_guarded(uuid,text[],text[],text[],text[],text[],text[])'
do
  check_schema_grant "the guarded listing section $signature EXECUTE grant" \
    "revoke execute on function $signature from authenticated" \
    "grant execute on function $signature to authenticated"
done
printf '%s\n' 'Both health aliases require all eight guarded owner editor section grants.'
check_schema_grant 'the claim submission receipt EXECUTE grant' \
  'revoke execute on function public.qmaps_submit_place_claim_with_receipt(uuid,text,text,text,uuid) from authenticated' \
  'grant execute on function public.qmaps_submit_place_claim_with_receipt(uuid,text,text,text,uuid) to authenticated'
check_schema_grant 'the exact claim submission receipt read EXECUTE grant' \
  'revoke execute on function public.qmaps_read_place_claim_submission(uuid,uuid) from authenticated' \
  'grant execute on function public.qmaps_read_place_claim_submission(uuid,uuid) to authenticated'
check_schema_grant 'the withdrawal receipt linked to its submission' \
  'revoke execute on function public.qmaps_read_place_claim_withdrawal_by_submission(uuid,uuid,uuid) from authenticated' \
  'grant execute on function public.qmaps_read_place_claim_withdrawal_by_submission(uuid,uuid,uuid) to authenticated'
check_schema_grant 'the coded claim rejection EXECUTE grant' \
  'revoke execute on function public.qmaps_reject_place_claim_with_code(uuid,text) from authenticated' \
  'grant execute on function public.qmaps_reject_place_claim_with_code(uuid,text) to authenticated'
check_schema_grant 'the exact applicant rejection code EXECUTE grant' \
  'revoke execute on function public.qmaps_applicant_claim_rejection_code(uuid,uuid) from authenticated' \
  'grant execute on function public.qmaps_applicant_claim_rejection_code(uuid,uuid) to authenticated'
check_schema_grant 'the admin rejection code receipt EXECUTE grant' \
  'revoke execute on function public.qmaps_admin_claim_rejection_code(uuid) from authenticated' \
  'grant execute on function public.qmaps_admin_claim_rejection_code(uuid) to authenticated'
check_schema_grant 'the owner post receipt EXECUTE grant' \
  'revoke execute on function public.qmaps_read_owned_post(uuid,uuid) from authenticated' \
  'grant execute on function public.qmaps_read_owned_post(uuid,uuid) to authenticated'
check_schema_grant 'the owner post withdrawal EXECUTE grant' \
  'revoke execute on function public.qmaps_withdraw_owned_post(uuid,uuid) from authenticated' \
  'grant execute on function public.qmaps_withdraw_owned_post(uuid,uuid) to authenticated'
check_schema_grant 'the owner post content read EXECUTE grant' \
  'revoke execute on function public.qmaps_read_owned_post_content(uuid,uuid) from authenticated' \
  'grant execute on function public.qmaps_read_owned_post_content(uuid,uuid) to authenticated'
check_schema_grant 'the guarded owner post edit EXECUTE grant' \
  'revoke execute on function public.qmaps_edit_owned_post_content_guarded(uuid,uuid,text,text,text,text) from authenticated' \
  'grant execute on function public.qmaps_edit_owned_post_content_guarded(uuid,uuid,text,text,text,text) to authenticated'
check_schema_grant 'the owner storefront action read EXECUTE grant' \
  'revoke execute on function public.qmaps_read_owned_storefront_action(uuid) from authenticated' \
  'grant execute on function public.qmaps_read_owned_storefront_action(uuid) to authenticated'
check_schema_grant 'the guarded owner storefront action write EXECUTE grant' \
  'revoke execute on function public.qmaps_set_owned_storefront_action(uuid,jsonb,text,text,text,boolean) from authenticated' \
  'grant execute on function public.qmaps_set_owned_storefront_action(uuid,jsonb,text,text,text,boolean) to authenticated'
check_schema_grant 'the owner menu draft receipt EXECUTE grant' \
  'revoke execute on function public.qmaps_read_owned_menu_draft(uuid,uuid) from authenticated' \
  'grant execute on function public.qmaps_read_owned_menu_draft(uuid,uuid) to authenticated'
check_schema_grant 'the guarded owner menu draft creation EXECUTE grant' \
  'revoke execute on function public.qmaps_create_owned_menu_draft(uuid,uuid,text,text,text,integer) from authenticated' \
  'grant execute on function public.qmaps_create_owned_menu_draft(uuid,uuid,text,text,text,integer) to authenticated'
check_schema_grant 'the exact owner menu draft content read EXECUTE grant' \
  'revoke execute on function public.qmaps_read_owned_menu_draft_content(uuid,uuid) from authenticated' \
  'grant execute on function public.qmaps_read_owned_menu_draft_content(uuid,uuid) to authenticated'
check_schema_grant 'the same-administrator listing report receipt EXECUTE grant' \
  'revoke execute on function public.qmaps_read_listing_report_receipt(uuid) from authenticated' \
  'grant execute on function public.qmaps_read_listing_report_receipt(uuid) to authenticated'
check_schema_grant 'the exact own review history EXECUTE grant' \
  'revoke execute on function public.qmaps_own_review_history() from authenticated' \
  'grant execute on function public.qmaps_own_review_history() to authenticated'
check_schema_grant 'the guarded listing report moderation EXECUTE grant' \
  'revoke execute on function public.qmaps_moderate_listing(uuid,text) from authenticated' \
  'grant execute on function public.qmaps_moderate_listing(uuid,text) to authenticated'
check_schema_grant 'the guarded owner menu draft content edit EXECUTE grant' \
  'revoke execute on function public.qmaps_set_owned_menu_draft_content(uuid,uuid,text,text,text,text,integer,boolean) from authenticated' \
  'grant execute on function public.qmaps_set_owned_menu_draft_content(uuid,uuid,text,text,text,text,integer,boolean) to authenticated'
check_schema_grant 'the owner operating-status read EXECUTE grant' \
  'revoke execute on function public.qmaps_read_owned_operating_status(uuid) from authenticated' \
  'grant execute on function public.qmaps_read_owned_operating_status(uuid) to authenticated'
check_schema_grant 'the guarded owner operating-status write EXECUTE grant' \
  'revoke execute on function public.qmaps_set_owned_operating_status(uuid,text,boolean,text,boolean) from authenticated' \
  'grant execute on function public.qmaps_set_owned_operating_status(uuid,text,boolean,text,boolean) to authenticated'
check_schema_grant 'the owner menu list EXECUTE grant' \
  'revoke execute on function public.qmaps_list_owned_menu(uuid,integer,uuid) from authenticated' \
  'grant execute on function public.qmaps_list_owned_menu(uuid,integer,uuid) to authenticated'
check_schema_grant 'the exact owner menu availability read EXECUTE grant' \
  'revoke execute on function public.qmaps_read_owned_menu_availability(uuid,uuid) from authenticated' \
  'grant execute on function public.qmaps_read_owned_menu_availability(uuid,uuid) to authenticated'
check_schema_grant 'the guarded owner menu availability write EXECUTE grant' \
  'revoke execute on function public.qmaps_set_owned_menu_availability(uuid,uuid,boolean,text,boolean,boolean,text) from authenticated' \
  'grant execute on function public.qmaps_set_owned_menu_availability(uuid,uuid,boolean,text,boolean,boolean,text) to authenticated'
check_schema_grant 'the owner transfer queue EXECUTE grant' \
  'revoke execute on function public.qmaps_pending_owner_transfers() from authenticated' \
  'grant execute on function public.qmaps_pending_owner_transfers() to authenticated'
check_schema_grant 'the paginated owner transfer queue EXECUTE grant' \
  'revoke execute on function public.qmaps_pending_owner_transfers_page(timestamptz,uuid) from authenticated' \
  'grant execute on function public.qmaps_pending_owner_transfers_page(timestamptz,uuid) to authenticated'
check_schema_grant 'the exact owner transfer receipt EXECUTE grant' \
  'revoke execute on function public.qmaps_read_owner_transfer_decision(uuid) from authenticated' \
  'grant execute on function public.qmaps_read_owner_transfer_decision(uuid) to authenticated'
check_schema_grant 'the guarded owner transfer decision EXECUTE grant' \
  'revoke execute on function public.qmaps_decide_standalone_owner_transfer(uuid,uuid,uuid,uuid,text,text) from authenticated' \
  'grant execute on function public.qmaps_decide_standalone_owner_transfer(uuid,uuid,uuid,uuid,text,text) to authenticated'
check_schema_grant 'the transfer review version EXECUTE grant' \
  'revoke execute on function public.qmaps_owner_transfer_review_version(uuid,uuid,uuid,uuid,text,text,timestamptz,boolean) from authenticated' \
  'grant execute on function public.qmaps_owner_transfer_review_version(uuid,uuid,uuid,uuid,text,text,timestamptz,boolean) to authenticated'
check_schema_grant 'the reviewed transfer decision EXECUTE grant' \
  'revoke execute on function public.qmaps_decide_reviewed_owner_transfer(uuid,uuid,uuid,uuid,text,text,text) from authenticated' \
  'grant execute on function public.qmaps_decide_reviewed_owner_transfer(uuid,uuid,uuid,uuid,text,text,text) to authenticated'
check_schema_grant 'the owner transfer initiation receipt EXECUTE grant' \
  'revoke execute on function public.qmaps_read_owner_transfer_initiation(uuid) from authenticated' \
  'grant execute on function public.qmaps_read_owner_transfer_initiation(uuid) to authenticated'
check_schema_grant 'the guarded owner transfer initiation EXECUTE grant' \
  'revoke execute on function public.qmaps_create_owner_transfer_initiation(uuid,uuid,uuid,uuid,text) from authenticated' \
  'grant execute on function public.qmaps_create_owner_transfer_initiation(uuid,uuid,uuid,uuid,text) to authenticated'
printf '%s\n' 'QMAPS readiness covers guarded profile and claim submission receipt on both aliases.'
check_schema_grant 'the owner subscription read EXECUTE grant' \
  'revoke execute on function public.qmaps_read_owned_place_subscription(uuid) from authenticated' \
  'grant execute on function public.qmaps_read_owned_place_subscription(uuid) to authenticated'
printf '%s\n' 'Both health aliases require the authenticated owner subscription read.'

# Category editor and directory preferences, including the security-invoker view.
for relation in business_categories categories qmaps_effective_directory_categories; do
  check_schema_grant "the authenticated $relation SELECT grant" \
    "revoke select on public.$relation from authenticated" \
    "grant select on public.$relation to authenticated"
done
for column in business_id category_id; do
  check_schema_grant "the verified category $column SELECT grant" \
    "revoke select ($column) on public.qmaps_verified_restaurant_categories from authenticated" \
    "grant select ($column) on public.qmaps_verified_restaurant_categories to authenticated"
done
for privilege in select insert update; do
  check_schema_grant "the directory preferences $privilege grant" \
    "revoke $privilege on public.qmaps_directory_preferences from authenticated" \
    "grant $privilege on public.qmaps_directory_preferences to authenticated"
done
check_schema_grant 'the verified restaurant visibility EXECUTE grant' \
  'revoke execute on function public.qmaps_show_verified_restaurant_category(uuid,text,text) from authenticated' \
  'grant execute on function public.qmaps_show_verified_restaurant_category(uuid,text,text) to authenticated'

# The public listing, directory and owner editor work with column grants.
# Neither a table-wide grant nor access to unrelated columns is required.
owner_columns='id,name,city,owner_user_id,description,is_active,status,phone,website,address,region,postal_code,latitude,longitude,hours_json,hours,special_hours,founding_year,business_history,attributes,amenities,payment_methods,languages,accessibility,is_claimed,price_level,avg_rating,reviews_count,is_open,image_url,photos,created_at,location'
owner_columns_check=0
missing_column_failures=()
execute_sql "revoke select on public.businesses from anon,authenticated;
  grant select ($owner_columns) on public.businesses to anon,authenticated" >/dev/null
{
  node "$candidate/server/test/schema-readiness-live.mjs" ready &&
    node "$candidate/server/test/release-upgrade-fixture.mjs" owner-columns "$qa/fixture.json"
} || owner_columns_check=$?
IFS=, read -r -a listing_columns <<< "$owner_columns"
for role in anon authenticated; do
  for column in "${listing_columns[@]}"; do
    execute_sql "revoke select ($column) on public.businesses from $role" >/dev/null
    if ! node "$candidate/server/test/schema-readiness-live.mjs" pending; then missing_column_failures+=("$role.$column"); fi
    execute_sql "grant select ($column) on public.businesses to $role" >/dev/null
  done
done
execute_sql "revoke select ($owner_columns) on public.businesses from anon,authenticated;
  grant select on public.businesses to anon,authenticated" >/dev/null
[[ $owner_columns_check == 0 ]] || fail 'The candidate did not confirm listing, directory and editor reads with complete column grants'
[[ ${#missing_column_failures[@]} == 0 ]] || fail "The candidate advertised readiness without required listing SELECT columns: ${missing_column_failures[*]}"
node "$candidate/server/test/schema-readiness-live.mjs" ready
printf '%s\n' 'Both health aliases require the exact listing and editor columns verified by guest and authenticated reads.'

compose_manifest="$baseline/compose.qmaps.yaml"
export QMAPS_UPGRADE_API_CONTEXT="$baseline" QMAPS_UPGRADE_API_IMAGE="$old_image"
export SOURCE_COMMIT="$baseline_sha"
run "Roll back only the API to its retained baseline image" compose up --no-deps --force-recreate --no-build --pull never --wait --wait-timeout 90 qmaps-api
check_database
[[ $(ledger) == "$after" && $(schema_marker) == t ]] || fail "API rollback must not downgrade PostgreSQL"
[[ $(rating_receipt) == "$corrected_ratings" ]] || fail "API rollback changed corrected public ratings"
[[ $(cover_receipt) == '2:0:1' ]] || fail "Cover choices changed on replay or API rollback"
check_api rollback "$old_image_id"

# Return to the very same candidate image and recover the exact receipts.
compose_manifest="$candidate/compose.qmaps.yaml"
export QMAPS_UPGRADE_API_CONTEXT="$candidate" QMAPS_UPGRADE_API_IMAGE="$new_image"
export SOURCE_COMMIT="$candidate_sha"
run "Resume the retained candidate API" compose up --no-deps --force-recreate --no-build --pull never --wait --wait-timeout 90 qmaps-api
check_database
check_api resume "$new_image_id"
[[ $(ledger) == "$after" && $(schema_marker) == t ]] || fail "API recovery changed the migration ledger"
[[ $(rating_receipt) == "$corrected_ratings" ]] || fail "API recovery changed corrected public ratings"

printf '\n%s\n' 'QMAPS API upgrade, idempotent migration and image-only rollback passed on the same disposable PostgreSQL volume.'
