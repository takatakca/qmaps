#!/bin/sh
set -eu
export PGHOST=/var/run/postgresql PGUSER=postgres
archive=${1:?Provide the path returned by backup.sh}
target=qmaps_restore_check_$$
createdb --template=template0 "$target"
trap 'dropdb --if-exists "$target"' EXIT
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
# Compare the exact receipts. PostgreSQL returns epoch seconds as a numeric,
# preserving microseconds without depending on the session time zone or DateStyle.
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
# Informational only: the shipped upgrade files of this image, compared with
# what the registry has applied. A pending upgrade is reported, not fatal —
# applying it is apply-upgrades.sh's job, audited by the operator runbook.
shipped=$(find /opt/qmaps/server/db/upgrades -maxdepth 1 -name '[0-9][0-9][0-9]-*.sql' -exec basename {} \; | LC_ALL=C sort)
if [ "$restored_registry" != "$shipped" ]; then
  echo 'registry_pending_or_unknown:'
  printf '%s\n' "$shipped" > /tmp/qmaps-shipped-$$
  printf '%s\n' "$restored_registry" > /tmp/qmaps-applied-$$
  diff -u /tmp/qmaps-shipped-$$ /tmp/qmaps-applied-$$ || true
  rm -f /tmp/qmaps-shipped-$$ /tmp/qmaps-applied-$$
else
  echo 'registry_matches_shipped_upgrades true'
fi
