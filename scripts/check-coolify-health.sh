#!/usr/bin/env bash
set -euo pipefail

curl_exit=0
metrics=$(curl --silent --show-error --connect-timeout 5 --max-time 15 \
  --output /dev/null --write-out '%{http_code} %{time_namelookup} %{time_connect} %{time_appconnect} %{time_starttransfer}' \
  --header "Accept: text/plain" "${COOLIFY_API_BASE:?}/health") || curl_exit=$?
read -r status dns connect tls first_byte <<< "$metrics"
printf 'coolify_public_health curl_exit=%s http_status=%s dns=%s connect=%s tls=%s first_byte=%s\n' \
  "$curl_exit" "$status" "$dns" "$connect" "$tls" "$first_byte"
if [[ "$curl_exit" != 0 || "$status" != 200 ]]; then
  exit 1
fi
