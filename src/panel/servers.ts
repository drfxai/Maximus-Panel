// Personal Ubuntu server manager: generates a one-line installer that the owner runs on
// their own VPS. It installs official Xray-core (VLESS + REALITY + Vision) and optionally
// Hysteria2 via official sing-box, then reports its share links back with a per-server
// token. Maximus never asks for SSH passwords or keys.
// Copyright (c) 2026 DrFXAi. All rights reserved.
import type { OwnServer } from '../types.ts';

function shq(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

export function installCommand(origin: string, srv: OwnServer): string {
  return `bash <(curl -fsSL ${origin}/install/${srv.token})`;
}

export function installScript(origin: string, srv: OwnServer): string {
  const o = srv.options;
  const sni = /^[a-z0-9.-]+$/i.test(o.sni) ? o.sni : 'www.speedtest.net';
  const port = o.port > 0 && o.port < 65536 ? o.port : 443;
  const hy2Port = o.hy2Port > 0 && o.hy2Port < 65536 ? o.hy2Port : 8443;
  return `#!/usr/bin/env bash
# Maximus Panel — personal server installer (${srv.name})
# Installs official Xray-core${o.hysteria2 ? ' and sing-box (Hysteria2)' : ''} and reports links to your panel.
# Copyright (c) 2026 DrFXAi. Review before running: curl -fsSL ${origin}/install/${srv.token} | less
set -euo pipefail
PANEL=${shq(origin)}
TOKEN=${shq(srv.token)}
SNI=${shq(sni)}
PORT=${port}
HY2_PORT=${hy2Port}
WANT_REALITY=${o.reality ? 1 : 0}
WANT_HY2=${o.hysteria2 ? 1 : 0}
NAME=${shq(srv.name)}

say() { printf '\\033[1;33m[Maximus]\\033[0m %s\\n' "$*"; }
die() { printf '\\033[1;31m[Maximus]\\033[0m %s\\n' "$*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "Run as root (sudo -i)."
command -v apt-get >/dev/null || die "This installer supports Ubuntu/Debian."

say "Installing prerequisites..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y >/dev/null
apt-get install -y curl openssl ca-certificates unzip >/dev/null

IP=$(curl -fsS4 --max-time 10 https://api.ipify.org || curl -fsS4 --max-time 10 https://ifconfig.co || true)
[ -n "$IP" ] || die "Could not detect public IPv4."
LINKS=()

if [ "$WANT_REALITY" = 1 ]; then
  say "Installing official Xray-core (XTLS/Xray-install)..."
  bash -c "$(curl -fsSL https://github.com/XTLS/Xray-install/raw/main/install-release.sh)" @ install >/dev/null
  XRAY=/usr/local/bin/xray
  UUID=$($XRAY uuid)
  KEYS=$($XRAY x25519)
  PRIV=$(echo "$KEYS" | grep -iE '^(private ?key|privatekey)' | awk -F': *' '{print $2}' | tr -d ' ')
  PUB=$(echo "$KEYS" | grep -iE '^(public ?key|password)' | head -n1 | awk -F': *' '{print $2}' | tr -d ' ')
  [ -n "$PRIV" ] && [ -n "$PUB" ] || die "Could not parse xray x25519 output."
  SID=$(openssl rand -hex 8)
  mkdir -p /usr/local/etc/xray
  cat > /usr/local/etc/xray/config.json <<JSON
{
  "log": { "loglevel": "warning" },
  "inbounds": [{
    "listen": "0.0.0.0", "port": $PORT, "protocol": "vless", "tag": "reality-in",
    "settings": { "clients": [{ "id": "$UUID", "flow": "xtls-rprx-vision" }], "decryption": "none" },
    "streamSettings": {
      "network": "tcp", "security": "reality",
      "realitySettings": { "show": false, "dest": "$SNI:443", "xver": 0, "serverNames": ["$SNI"], "privateKey": "$PRIV", "shortIds": ["$SID"] }
    },
    "sniffing": { "enabled": true, "destOverride": ["http", "tls", "quic"], "routeOnly": true }
  }],
  "outbounds": [{ "protocol": "freedom", "tag": "direct" }, { "protocol": "blackhole", "tag": "block" }],
  "routing": { "rules": [{ "type": "field", "ip": ["geoip:private"], "outboundTag": "block" }] }
}
JSON
  systemctl enable --now xray >/dev/null 2>&1 || true
  systemctl restart xray
  LINKS+=("vless://$UUID@$IP:$PORT?encryption=none&security=reality&sni=$SNI&fp=chrome&pbk=$PUB&sid=$SID&type=tcp&flow=xtls-rprx-vision#Maximus-Reality")
fi

if [ "$WANT_HY2" = 1 ]; then
  say "Installing official sing-box for Hysteria2..."
  curl -fsSL https://sing-box.app/install.sh | sh >/dev/null
  HY2_PASS=$(openssl rand -hex 16)
  OBFS_PASS=$(openssl rand -hex 12)
  mkdir -p /etc/sing-box
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -days 3650 -nodes \\
    -keyout /etc/sing-box/hy2.key -out /etc/sing-box/hy2.crt -subj "/CN=$SNI" >/dev/null 2>&1
  cat > /etc/sing-box/config.json <<JSON
{
  "log": { "level": "warn" },
  "inbounds": [{
    "type": "hysteria2", "tag": "hy2-in", "listen": "::", "listen_port": $HY2_PORT,
    "users": [{ "password": "$HY2_PASS" }],
    "obfs": { "type": "salamander", "password": "$OBFS_PASS" },
    "tls": { "enabled": true, "server_name": "$SNI", "alpn": ["h3"], "certificate_path": "/etc/sing-box/hy2.crt", "key_path": "/etc/sing-box/hy2.key" }
  }],
  "outbounds": [{ "type": "direct", "tag": "direct" }]
}
JSON
  systemctl enable --now sing-box >/dev/null 2>&1 || true
  systemctl restart sing-box
  LINKS+=("hysteria2://$HY2_PASS@$IP:$HY2_PORT?sni=$SNI&insecure=1&obfs=salamander&obfs-password=$OBFS_PASS#Maximus-Hysteria2")
fi

if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  if [ "$WANT_REALITY" = 1 ]; then ufw allow "$PORT"/tcp >/dev/null; fi
  if [ "$WANT_HY2" = 1 ]; then ufw allow "$HY2_PORT"/udp >/dev/null; fi
fi

say "Reporting links to your panel..."
BODY=$(printf '{"ip":"%s","links":[' "$IP")
SEP=""
for L in "\${LINKS[@]}"; do BODY="$BODY$SEP\\"$L\\""; SEP=","; done
BODY="$BODY]}"
if curl -fsS -X POST "$PANEL/srv/callback" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' --data "$BODY" >/dev/null; then
  say "Done. Server '$NAME' is now online in your panel."
else
  say "Installed, but callback failed. Add these links manually:"
fi
for L in "\${LINKS[@]}"; do echo "  $L"; done
`;
}

export function validLinks(links: unknown): string[] {
  if (!Array.isArray(links)) return [];
  return links
    .filter((l): l is string => typeof l === 'string' && l.length < 2048)
    .filter((l) => /^(vless|hysteria2|hy2|trojan):\/\//.test(l))
    .slice(0, 8);
}
