#!/bin/bash
# Runs on the cPanel server (account `empress`, via a temporary cron line added by deploy.py).
# Unpacks ~/wx-deploy/bundle.b64 (base64 tar.gz of the static site + PHP) into the wx docroot.
set -u
HOME_DIR=/home/empress
D=$HOME_DIR/wx-deploy
DOCROOT=$HOME_DIR/wx.empressaero.com
LOG=$D/last.log
[ -f "$D/pending" ] || exit 0
ID=$(cat "$D/pending")
rm -f "$D/pending"
exec >"$LOG" 2>&1
echo "deploy $ID start $(date -u +%FT%TZ)"
set -e
rm -rf "$D/stage" && mkdir -p "$D/stage"
base64 -d "$D/bundle.b64" | tar xzf - -C "$D/stage"
[ -f "$D/stage/index.html" ] || { echo "FAIL: no index.html in bundle"; exit 1; }

mkdir -p "$HOME_DIR/wx-backups"
tar czf "$HOME_DIR/wx-backups/wx-$(date -u +%Y%m%dT%H%M%SZ).tgz" -C "$DOCROOT" . && echo "backup ok"
# keep the 5 newest backups
ls -1t "$HOME_DIR"/wx-backups/wx-*.tgz 2>/dev/null | tail -n +6 | xargs -r rm -f

if command -v rsync >/dev/null 2>&1; then
  rsync -a --delete --exclude cgi-bin --exclude .well-known "$D/stage/" "$DOCROOT/"
else
  find "$DOCROOT" -mindepth 1 -maxdepth 1 ! -name cgi-bin ! -name .well-known -exec rm -rf {} +
  cp -a "$D/stage/." "$DOCROOT/"
fi
find "$DOCROOT" -type d -exec chmod 755 {} + ; find "$DOCROOT" -type f -exec chmod 644 {} +

# Server-side secrets (outside docroot), created once.
if [ ! -f "$HOME_DIR/wx-config.php" ]; then
  printf "<?php\n// SkyLink (RapidAPI) key for /api/proxy.php. Keep 0600.\nreturn array('RAPIDAPI_KEY' => '');\n" > "$HOME_DIR/wx-config.php"
fi
chmod 600 "$HOME_DIR/wx-config.php"
mkdir -p "$HOME_DIR/wx-cache" && chmod 700 "$HOME_DIR/wx-cache"
rm -rf "$D/stage" "$D/bundle.b64"
echo "deploy $ID OK $(date -u +%FT%TZ)"
