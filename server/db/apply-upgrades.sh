#!/bin/sh
set -eu
export LC_ALL=C
root=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
script=$(mktemp)
trap 'rm -f "$script"' EXIT
cat > "$script" <<'SQL'
SELECT pg_advisory_lock(hashtextextended('QMAPS database migrations',0));
CREATE TABLE IF NOT EXISTS qmaps_private.schema_migrations (
  filename text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
SQL
for migration in "$root"/upgrades/[0-9][0-9][0-9]-*.sql; do
    name=$(basename "$migration")
    case "$name" in *[!a-z0-9.-]*) echo "Invalid migration filename" >&2; exit 1;; esac
    cat >> "$script" <<SQL
SELECT NOT EXISTS (SELECT 1 FROM qmaps_private.schema_migrations WHERE filename='$name') AS pending \gset
\if :pending
\\echo Applying $name
SQL
    # The numbered SQL is immutable and has one outer transaction. Validate
    # its supported framing before opening psql, and put the receipt inside it.
    if ! awk -v receipt="INSERT INTO qmaps_private.schema_migrations(filename) VALUES ('$name');" '
      function reject() { bad = 1; exit 1 }
      NR == 1 && $0 == "\\set ON_ERROR_STOP on" { next }
      !started {
        if ($0 != "begin;") reject()
        started = 1
        print
        next
      }
      finished { reject() }
      tag != "" {
        if ($0 == tag ";") tag = ""
        else if (index($0, tag)) reject()
        print
        next
      }
      $0 == "commit;" {
        print receipt
        print
        finished = 1
        next
      }
      /^[[:space:]]*--/ { print; next }
      {
        line = tolower($0)
        if (line ~ /\\/ || line ~ /\/\*/ ||
            line ~ /(^|;)[[:space:]]*(begin|commit|rollback|abort|end|start[[:space:]]+transaction|prepare[[:space:]]+transaction|savepoint|release)([^a-z0-9_]|$)/)
          reject()
        # The current function bodies use standalone dollar-quote terminators.
        if (match($0, /\$([A-Za-z_][A-Za-z_0-9]*)?\$/)) {
          if (substr(line, 1, RSTART - 1) !~ /(^|[[:space:]])as[[:space:]]+$/ ||
              substr($0, RSTART + RLENGTH) !~ /^[[:space:]]*$/)
            reject()
          tag = substr($0, RSTART, RLENGTH)
        }
        print
      }
      END { if (bad || !started || !finished || tag != "") exit 1 }
    ' "$migration" >> "$script"; then
      echo "Unsupported transaction framing: $name" >&2
      exit 1
    fi
    printf '\\endif\n' >> "$script"
done
psql -X -v ON_ERROR_STOP=1 -f "$script"
