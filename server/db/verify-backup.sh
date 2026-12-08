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
  IF has_table_privilege('anon','qmaps_private.accounts','SELECT') THEN
    RAISE EXCEPTION 'Anonymous account-table access after restore';
  END IF;
END
$check$;
SQL
# The migrations registry must come back from the archive verbatim. A backup
# that loses or reorders qmaps_private.schema_migrations is not usable for the
# recovery and audit procedure, so a source/restore difference is fatal.
registry="SELECT filename FROM qmaps_private.schema_migrations ORDER BY filename"
restored_registry=$(psql -X -At -d "$target" -v ON_ERROR_STOP=1 -c "$registry")
source_registry=$(psql -X -At -d qmaps -v ON_ERROR_STOP=1 -c "$registry")
if [ "$restored_registry" != "$source_registry" ]; then
  echo 'Registry mismatch between source database and restored archive' >&2
  exit 1
fi
printf 'registry_rows %s\n' "$(printf '%s\n' "$restored_registry" | wc -l)"
# Informational only: the shipped upgrade files of this image, compared with
# what the registry has applied. A pending upgrade is reported, not fatal —
# applying it is apply-upgrades.sh's job, audited by the operator runbook.
shipped=$(find /opt/qmaps/server/db/upgrades -maxdepth 1 -name '[0-9][0-9][0-9]-*.sql' -exec basename {} \; | sort)
if [ "$restored_registry" != "$shipped" ]; then
  echo 'registry_pending_or_unknown:'
  printf '%s\n' "$shipped" > /tmp/qmaps-shipped-$$
  printf '%s\n' "$restored_registry" > /tmp/qmaps-applied-$$
  diff -u /tmp/qmaps-shipped-$$ /tmp/qmaps-applied-$$ || true
  rm -f /tmp/qmaps-shipped-$$ /tmp/qmaps-applied-$$
else
  echo 'registry_matches_shipped_upgrades true'
fi
