#!/bin/sh
set -eu

usage() {
  echo 'Usage: sh run-flexs-basic-directory.sh publish open|odbl batch staged_at' >&2
  echo '       sh run-flexs-basic-directory.sh withdraw open|odbl batch' >&2
  exit 2
}
[ "$#" -ge 3 ] || usage
case "$1:$#" in publish:4|withdraw:3) ;; *) usage ;; esac
case "$2" in open|odbl) ;; *) usage ;; esac

snapshot=
[ "$#" -ne 4 ] || snapshot=$4
import_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
psql -X -Atq --single-transaction --set=ON_ERROR_STOP=1 \
  --set=flexs_action="$1" --set=flexs_family="$2" --set=flexs_batch="$3" \
  --set=flexs_snapshot="$snapshot" --file="$import_dir/flexs-basic-directory-operator.sql"
