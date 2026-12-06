#!/usr/bin/env bash
# Build locally and deploy deChat to the VPS.
#   Usage: deploy/deploy.sh            (SSH host alias defaults to "aming")
#          DEPLOY_HOST=myhost deploy/deploy.sh
# Server layout:
#   /srv/dechat/releases/<timestamp>   app bundles (last 5 kept)
#   /srv/dechat/current -> release     what systemd runs
#   /srv/dechat/data                   SQLite database (never replaced)
set -euo pipefail

HOST="${DEPLOY_HOST:-aming}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STAMP="$(date +%Y%m%d%H%M%S)"
PKG="$(mktemp -d)/dechat-$STAMP.tgz"

cd "$ROOT"
echo "→ Building"
npx next build

echo "→ Packaging"
STAGE="$(mktemp -d)"
cp -R .next/standalone/. "$STAGE/"
rm -rf "$STAGE/data"                     # never ship a local database
rm -f "$STAGE"/.env*                      # never ship local settings/keys (the server uses /srv/dechat/env)
rm -f "$STAGE"/client_secret*.json        # nor downloaded OAuth client secrets
mkdir -p "$STAGE/.next"
cp -R .next/static "$STAGE/.next/static"
# Merge our public/ INTO the bundle's public dir (the standalone output may
# already contain one; `cp -R public "$STAGE/public"` would nest it as
# public/public/). Copy contents, and skip macOS AppleDouble (._*) files.
if [ -d public ]; then
  mkdir -p "$STAGE/public"
  COPYFILE_DISABLE=1 cp -R public/. "$STAGE/public/"
fi
COPYFILE_DISABLE=1 tar -czf "$PKG" -C "$STAGE" .
rm -rf "$STAGE"
echo "  $(du -h "$PKG" | cut -f1)"

echo "→ Uploading to $HOST"
scp -q "$PKG" "$HOST:/tmp/dechat-$STAMP.tgz"
scp -q deploy/dechat.service "$HOST:/tmp/dechat.service"

echo "→ Installing release $STAMP"
ssh "$HOST" STAMP="$STAMP" bash -s <<'REMOTE'
set -euo pipefail
id dechat >/dev/null 2>&1 || useradd --system --home /srv/dechat --shell /usr/sbin/nologin dechat
mkdir -p /srv/dechat/releases /srv/dechat/data
REL=/srv/dechat/releases/$STAMP
mkdir -p "$REL"
tar -xzf /tmp/dechat-$STAMP.tgz -C "$REL"
rm -f /tmp/dechat-$STAMP.tgz
chown -R root:root "$REL"
# App files: root-owned, readable (not writable) by the dechat service user
chmod -R u=rwX,go=rX "$REL"
chmod 755 /srv/dechat /srv/dechat/releases
chown dechat:dechat /srv/dechat/data && chmod 700 /srv/dechat/data

install -m 644 /tmp/dechat.service /etc/systemd/system/dechat.service && rm -f /tmp/dechat.service
ln -sfn "$REL" /srv/dechat/current
systemctl daemon-reload
systemctl enable dechat >/dev/null 2>&1
systemctl restart dechat

for i in $(seq 30); do
  curl -fs -o /dev/null http://127.0.0.1:3003/login && break
  sleep 1
done
if ! curl -fs -o /dev/null http://127.0.0.1:3003/login; then
  echo "✗ App did not come up. Recent logs:"; journalctl -u dechat -n 40 --no-pager; exit 1
fi
echo "✓ Running release $STAMP"

# Keep the 5 newest releases
ls -1dt /srv/dechat/releases/* | tail -n +6 | xargs -r rm -rf
REMOTE
rm -f "$PKG"
echo "✓ Deployed"
