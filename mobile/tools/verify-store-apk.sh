#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: bash mobile/tools/verify-store-apk.sh path/to/release.apk" >&2
  exit 2
fi

apk="$1"
expected="3db2374aaa43fccc82a4bb9420f693324b7c99c87bc18e8ed88e099a668edbe6"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [[ -z "$sdk" || ! -d "$sdk/build-tools" ]]; then
  echo "Android SDK build-tools are unavailable." >&2
  exit 2
fi

apksigner="$(find "$sdk/build-tools" -mindepth 2 -maxdepth 2 -name apksigner -print | sort -V | tail -n 1)"
if [[ -z "$apksigner" || ! -x "$apksigner" ]]; then
  echo "Android apksigner was not found." >&2
  exit 2
fi
if [[ ! -s "$apk" ]]; then
  echo "APK is missing or empty: $apk" >&2
  exit 2
fi

report="$(mktemp)"
trap 'rm -f "$report"' EXIT
"$apksigner" verify --verbose --print-certs "$apk" > "$report"
if ! grep -Fqi "Signer #1 certificate SHA-256 digest: $expected" "$report"; then
  echo "APK is signed, but not by the pinned QMAPS upload certificate." >&2
  exit 1
fi

echo "Verified signed QMAPS APK: $apk"
