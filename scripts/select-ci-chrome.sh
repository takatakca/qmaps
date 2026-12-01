#!/bin/sh
# GitHub's Ubuntu package applies its regular Chrome sandbox profile.
set -eu
find_chrome() {
  command -v google-chrome-stable || command -v google-chrome
}
if ! chrome=$(find_chrome); then
  sudo apt-get update
  sudo apt-get install -y --no-install-recommends google-chrome-stable
  chrome=$(find_chrome)
fi
timeout 20s "$chrome" --version
printf 'CHROME_BIN=%s\n' "$chrome" >> "$GITHUB_ENV"
