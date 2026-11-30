#!/bin/sh
set -eu
umask 077
usage() {
  echo 'Usage: sh run-verified-restaurant-categories.sh preview|apply batch reviewed.csv expected_sha256' >&2
  echo '       sh run-verified-restaurant-categories.sh withdraw batch' >&2
  exit 2
}
case "${1-}:$#" in preview:4|apply:4|withdraw:2) ;; *) usage ;; esac
case "$2" in ''|*[!a-z0-9-]*|-*) usage ;; esac
[ "${#2}" -le 80 ] || usage
root=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if [ "$1" = withdraw ]; then
  exec psql -X -Atq --single-transaction --set=ON_ERROR_STOP=1 \
    --set=restaurant_action="$1" --set=restaurant_batch="$2" --set=restaurant_sha="" \
    --file="$root/verified-restaurant-categories-input.sql" --file="$root/verified-restaurant-categories-operator.sql"
fi
[ -f "$3" ] && [ -r "$3" ] || usage
case "$4" in ''|*[!a-f0-9]*) usage ;; esac
[ "${#4}" -eq 64 ] || usage
work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT
trap 'exit 1' HUP INT TERM
LC_ALL=C head -c 4194305 <"$3" >"$work_dir/reviewed"
bytes=$(LC_ALL=C wc -c <"$work_dir/reviewed")
if [ "$bytes" -lt 1 ] || [ "$bytes" -gt 4194304 ]; then
  echo 'Invalid verified restaurant category CSV size.' >&2; exit 2
fi
raw_sha=$(sha256sum <"$work_dir/reviewed")
if [ "${raw_sha%% *}" != "$4" ]; then
  echo 'The verified restaurant category CSV does not match the reviewed SHA-256.' >&2; exit 2
fi
PGCLIENTENCODING=UTF8 psql -X -Atq --single-transaction --set=ON_ERROR_STOP=1 \
  --set=restaurant_action="$1" --set=restaurant_batch="$2" --set=restaurant_sha="$4" \
  --file="$root/verified-restaurant-categories-input.sql" \
  --command='\copy verified_restaurant_input (id,source_ref,reviewed_name_sha256) FROM STDIN WITH (FORMAT csv, HEADER MATCH)' \
  --file="$root/verified-restaurant-categories-operator.sql" <"$work_dir/reviewed"
