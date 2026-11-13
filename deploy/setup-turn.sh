#!/usr/bin/env bash
# Install/refresh the TURN relay (coturn) that voice calls need on mobile networks.
#   Usage: deploy/setup-turn.sh        (SSH host alias defaults to "aming")
#          DEPLOY_HOST=myhost TURN_DOMAIN=chat.example.com deploy/setup-turn.sh
# Safe to run again: keeps the existing secret, refreshes config and certs.
#
# What it does on the server:
#   - installs coturn, writes /etc/turnserver.conf (UDP+TCP 3478, TLS 5349, relay ports 49160-49400)
#   - shared secret in /etc/coturn/dechat-secret (never printed); deChat makes short-lived logins from it
#   - reuses the Let's Encrypt cert for TURN over TLS, re-copied on every renewal
#   - opens the ports in ufw (if ufw is active)
#   - writes TURN_URLS / TURN_SECRET to /srv/dechat/env and restarts deChat
set -euo pipefail

HOST="${DEPLOY_HOST:-aming}"
DOMAIN="${TURN_DOMAIN:-chat.dementa.space}"

echo "→ Setting up TURN on $HOST for $DOMAIN"
ssh "$HOST" DOMAIN="$DOMAIN" bash -s <<'REMOTE'
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

if ! command -v turnserver >/dev/null; then
  echo "  installing coturn"
  apt-get update -qq
  apt-get install -y -qq coturn >/dev/null
fi

PUBLIC_IP="$(curl -fs4 --max-time 5 https://api.ipify.org || hostname -I | awk '{print $1}')"
PRIVATE_IP="$(hostname -I | awk '{print $1}')"
echo "  public IP: $PUBLIC_IP"

mkdir -p /etc/coturn
if [ ! -s /etc/coturn/dechat-secret ]; then
  (umask 077; openssl rand -hex 32 > /etc/coturn/dechat-secret)
fi
SECRET="$(cat /etc/coturn/dechat-secret)"

# TLS: coturn runs as "turnserver" and can't read Let's Encrypt's private dir, so keep a copy.
LE="/etc/letsencrypt/live/$DOMAIN"
TLS_LINES="no-tls
no-dtls"
if [ -f "$LE/fullchain.pem" ]; then
  mkdir -p /etc/coturn/certs /etc/letsencrypt/renewal-hooks/deploy
  cat > /etc/letsencrypt/renewal-hooks/deploy/coturn-dechat.sh <<HOOK
#!/bin/sh
install -m 640 -o root -g turnserver "$LE/fullchain.pem" /etc/coturn/certs/fullchain.pem
install -m 640 -o root -g turnserver "$LE/privkey.pem" /etc/coturn/certs/privkey.pem
systemctl restart coturn 2>/dev/null || true
HOOK
  chmod 755 /etc/letsencrypt/renewal-hooks/deploy/coturn-dechat.sh
  install -m 640 -o root -g turnserver "$LE/fullchain.pem" /etc/coturn/certs/fullchain.pem
  install -m 640 -o root -g turnserver "$LE/privkey.pem" /etc/coturn/certs/privkey.pem
  TLS_LINES="cert=/etc/coturn/certs/fullchain.pem
pkey=/etc/coturn/certs/privkey.pem
no-dtls"
  echo "  TLS: using the $DOMAIN certificate"
else
  echo "  TLS: no certificate at $LE, plain TURN only"
fi

EXTERNAL="external-ip=$PUBLIC_IP"
[ "$PUBLIC_IP" != "$PRIVATE_IP" ] && EXTERNAL="external-ip=$PUBLIC_IP/$PRIVATE_IP"

[ -f /etc/turnserver.conf ] && ! grep -q "deChat TURN" /etc/turnserver.conf && cp /etc/turnserver.conf /etc/turnserver.conf.orig
cat > /etc/turnserver.conf <<CONF
# deChat TURN (written by deploy/setup-turn.sh)
listening-port=3478
tls-listening-port=5349
$EXTERNAL
min-port=49160
max-port=49400
realm=$DOMAIN
server-name=$DOMAIN
use-auth-secret
static-auth-secret=$SECRET
fingerprint
$TLS_LINES
no-cli
no-multicast-peers
no-tcp-relay
stale-nonce=600
user-quota=12
total-quota=1200
log-file=syslog
simple-log
# Never relay into private / local networks.
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.0.0.0-192.0.0.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=198.18.0.0-198.19.255.255
denied-peer-ip=::1
denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff
CONF
chmod 640 /etc/turnserver.conf
chgrp turnserver /etc/turnserver.conf 2>/dev/null || true

[ -f /etc/default/coturn ] && sed -i 's/^#\?TURNSERVER_ENABLED=.*/TURNSERVER_ENABLED=1/' /etc/default/coturn
systemctl enable coturn >/dev/null 2>&1
systemctl restart coturn

if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  ufw allow 3478/udp >/dev/null
  ufw allow 3478/tcp >/dev/null
  ufw allow 5349/tcp >/dev/null
  ufw allow 49160:49400/udp >/dev/null
  echo "  firewall: opened 3478 udp/tcp, 5349 tcp, 49160-49400 udp"
fi

# Hand the settings to deChat (keep any other lines in the env file).
ENV=/srv/dechat/env
touch "$ENV"
sed -i '/^TURN_URLS=/d;/^TURN_SECRET=/d;/^TURN_USERNAME=/d;/^TURN_CREDENTIAL=/d' "$ENV"
URLS="turn:$DOMAIN:3478?transport=udp,turn:$DOMAIN:3478?transport=tcp"
grep -q '^cert=' /etc/turnserver.conf && URLS="$URLS,turns:$DOMAIN:5349?transport=tcp"
{ echo "TURN_URLS=$URLS"; echo "TURN_SECRET=$SECRET"; } >> "$ENV"
chown root:dechat "$ENV" 2>/dev/null || true
chmod 640 "$ENV"
systemctl restart dechat 2>/dev/null || true

sleep 1
if systemctl is-active --quiet coturn && ss -lnup | grep -q ":3478 "; then
  echo "✓ coturn running (UDP/TCP 3478$(grep -q '^cert=' /etc/turnserver.conf && echo ', TLS 5349'))"
else
  echo "✗ coturn did not start. Recent logs:"; journalctl -u coturn -n 30 --no-pager; exit 1
fi
REMOTE
echo "✓ TURN ready. If your VPS provider has its own firewall panel, also allow:"
echo "  UDP 3478, TCP 3478, TCP 5349, UDP 49160-49400"
