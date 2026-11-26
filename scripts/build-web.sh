#!/usr/bin/env bash
# Static-export the app for wx.empressaero.com (cPanel, no Node runtime needed).
# Briefings run in the browser (client mode, same as the APK); third-party fetches go
# through same-origin PHP proxies under /api (deploy/wx/php/api/*.php).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

API_DIR="src/app/api"
STASH_DIR="src/app/_api_server_only_stash"
cleanup() {
  if [[ -d "$STASH_DIR" ]]; then
    rm -rf "$API_DIR"
    mv "$STASH_DIR" "$API_DIR"
  fi
}
trap cleanup EXIT
if [[ -d "$API_DIR" ]]; then
  rm -rf "$STASH_DIR"
  mv "$API_DIR" "$STASH_DIR"
fi

export CAPACITOR_BUILD=1               # output: 'export'
export NEXT_PUBLIC_CLIENT_BRIEFING=1   # buildBriefing runs in the browser
export NEXT_PUBLIC_PROXY_BASE="${NEXT_PUBLIC_PROXY_BASE:-/api}"

rm -rf out
npx next build
[[ -f out/index.html ]] || { echo "ERROR: no out/index.html" >&2; exit 1; }
echo "Static web build ready in out/ (proxy base $NEXT_PUBLIC_PROXY_BASE)"
