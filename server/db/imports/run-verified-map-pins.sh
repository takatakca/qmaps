#!/bin/sh
set -eu
umask 077

usage() {
  echo 'Usage: sh run-verified-map-pins.sh preview|apply batch reviewed.csv expected_sha256' >&2
  echo '       sh run-verified-map-pins.sh withdraw batch' >&2
  exit 2
}

case "${1-}:$#" in preview:4|apply:4|withdraw:2) ;; *) usage ;; esac
case "$2" in ''|*[!a-z0-9-]*|-*) usage ;; esac
[ "${#2}" -le 80 ] || usage
import_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if [ "$1" = withdraw ]; then
  exec psql -X -Atq --single-transaction --set=ON_ERROR_STOP=1 \
    --set=pin_action="$1" --set=pin_batch="$2" --set=pin_sha="" --set=pin_preview=false \
    --file="$import_dir/verified-map-pins-input.sql" \
    --file="$import_dir/verified-map-pins-operator.sql"
fi

[ -f "$3" ] && [ -r "$3" ] || usage
case "$4" in ''|*[!a-f0-9]*) usage ;; esac
[ "${#4}" -eq 64 ] || usage
work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT
trap 'exit 1' HUP INT TERM
LC_ALL=C head -c 16777217 <"$3" >"$work_dir/original"
bytes=$(LC_ALL=C wc -c <"$work_dir/original")
if [ "$bytes" -lt 1 ] || [ "$bytes" -gt 16777216 ]; then
  echo 'Invalid verified pin CSV size.' >&2
  exit 2
fi
raw_sha=$(sha256sum <"$work_dir/original")
if [ "${raw_sha%% *}" != "$4" ]; then
  echo 'The verified pin CSV does not match the reviewed SHA-256.' >&2
  exit 2
fi

# Accept just two exact headers. Keep the original bytes' hash as the receipt.
# A UTF-8 BOM and a CRLF CSV header are handled without relaxing any data cell.
bom=$(printf '\357\273\277')
cr=$(printf '\r')
LC_ALL=C sed "1s/^$bom//" "$work_dir/original" >"$work_dir/input"
header=$(LC_ALL=C head -n 1 "$work_dir/input")
case "${header%"$cr"}" in
  id,source,source_ref,latitude,longitude) ;;
  flexs_id,source,source_ref,lat,lng)
    LC_ALL=C sed '1s/^flexs_id,source,source_ref,lat,lng/id,source,source_ref,latitude,longitude/' \
      "$work_dir/input" >"$work_dir/normalized"
    mv "$work_dir/normalized" "$work_dir/input"
    ;;
  *) echo 'Invalid verified pin CSV header.' >&2; exit 2 ;;
esac

preview=false
[ "$1" != preview ] || preview=true
PGCLIENTENCODING=UTF8 psql -X -Atq --single-transaction --set=ON_ERROR_STOP=1 \
  --set=pin_action="$1" --set=pin_batch="$2" --set=pin_sha="$4" --set=pin_preview="$preview" \
  --file="$import_dir/verified-map-pins-input.sql" \
  --command='\copy verified_map_pin_input (id,source,source_ref,latitude,longitude) FROM STDIN WITH (FORMAT csv, HEADER MATCH)' \
  --file="$import_dir/verified-map-pins-operator.sql" <"$work_dir/input"
