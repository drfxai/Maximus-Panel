/* Maximus Panel — pure core logic (no DOM).
 *
 * Everything in here is testable in Node and reused by the browser app.
 * UMD: works as a classic browser script (window.MaximusCore) and as a
 * CommonJS module for tests.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.MaximusCore = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* ---------- numbers / text ---------- */
  function clampInt(v, min, max, fallback) {
    var n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    n = Math.floor(n);
    if (n < min) return min;
    if (n > max) return max;
    return n;
  }
  /* Locale-aware number formatting. `locale` is a BCP 47 locale such
   * as "en-US" (the default) or "fa-IR"; the caller (app.js) passes
   * MaximusI18n.localeFor(currentLang). */
  function faNum(n, locale) {
    return Number(n).toLocaleString(locale || "en-US");
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---------- config / links ---------- */
  function normalizeDomain(raw) {
    return String(raw || "").trim()
      .replace(/^https?:\/\//i, "")
      .replace(/\/.*$/, "")
      .replace(/:\d+$/, "")
      .toLowerCase();
  }
  // Hostname (with optional trailing dot) or IPv4. Rejects userinfo, paths,
  // ports, spaces and URL metacharacters that would corrupt a vless:// link.
  function isValidDomain(d) {
    if (!d || d.length > 253) return false;
    if (/^[0-9.]+$/.test(d)) return isValidIp(d);
    return /^(?=.{1,253}\.?$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\.?$/i.test(d);
  }
  function isValidIp(ip) {
    var parts = String(ip || "").split(".");
    if (parts.length !== 4) return false;
    return parts.every(function (p) {
      return /^(0|[1-9][0-9]{0,2})$/.test(p) && Number(p) <= 255;
    });
  }
  function baseUrl(cfg) {
    return "https://" + cfg.domain + (cfg.port !== 443 ? ":" + cfg.port : "");
  }
  function subUrl(cfg, u) {
    return baseUrl(cfg) + "/" + cfg.path + "/" + u.id;
  }
  function vlessLink(cfg, u) {
    return "vless://" + u.id + "@" + cfg.domain + ":" + cfg.port +
      "?encryption=none&security=tls&sni=" + cfg.domain + "&type=ws&host=" + cfg.domain +
      "&path=%2F" + encodeURIComponent(u.name) + "#" + encodeURIComponent("Maximus-" + u.name);
  }
  function trojanLink(cfg, u) {
    return "trojan://" + u.id + "@" + cfg.domain + ":" + cfg.port +
      "?security=tls&sni=" + cfg.domain + "&type=ws&host=" + cfg.domain +
      "&path=%2F" + encodeURIComponent(u.name) + "#" + encodeURIComponent("Maximus-" + u.name);
  }
  function userLink(cfg, u) {
    return u.proto === "trojan" ? trojanLink(cfg, u) : vlessLink(cfg, u);
  }

  /* ---------- relay test: a minimal VLESS client ----------
     The panel opens a WebSocket to the tunnel as the user and pushes
     a real HTTP request through it — the same thing a client does,
     so "no ping" becomes a measured answer instead of a guess. Wire
     format (must match worker/worker.js parseVlessHeader):
       [version 0][uuid 16][addonLen 0][command 1 = TCP][port 2 BE]
       [addressType 2 = domain][len 1][host bytes][payload...]
     The Worker answers [version 0][addonLen 0] + the relayed stream.
     Probe target: Google's generate_204 over plain HTTP on port 80 —
     it answers 204 with no body, and google.com:80 is one of the
     destinations Cloudflare's egress actually reaches (example.com
     and Cloudflare's own IPs are refused by the egress proxy). */
  var RELAY_HOST = "www.google.com";
  var RELAY_PORT = 80;
  var RELAY_PATH = "/generate_204";
  function uuidToBytes(uuidStr) {
    var hex = String(uuidStr || "").replace(/-/g, "");
    if (!/^[0-9a-f]{32}$/i.test(hex)) return null;
    var out = new Uint8Array(16);
    for (var i = 0; i < 16; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return out;
  }
  function buildVlessHeader(uuidStr, host, port) {
    var id = uuidToBytes(uuidStr);
    if (!id) return null;
    if (!host || host.length > 255 || port < 1 || port > 65535) return null;
    var hostBytes = [];
    for (var i = 0; i < host.length; i++) hostBytes.push(host.charCodeAt(i) & 0xff);
    if (!hostBytes.length) return null;
    var out = new Uint8Array(1 + 16 + 1 + 1 + 2 + 1 + 1 + hostBytes.length);
    var o = 0;
    out[o++] = 0; // version
    out.set(id, o); o += 16;
    out[o++] = 0; // addon length
    out[o++] = 1; // command: TCP
    out[o++] = (port >> 8) & 0xff; out[o++] = port & 0xff;
    out[o++] = 2; // address type: domain
    out[o++] = hostBytes.length;
    out.set(hostBytes, o);
    return out;
  }
  function buildRelayRequest(uuidStr) {
    var header = buildVlessHeader(uuidStr, RELAY_HOST, RELAY_PORT);
    if (!header) return null;
    var http = "GET http://" + RELAY_HOST + RELAY_PATH + " HTTP/1.1\r\nHost: " + RELAY_HOST + "\r\nConnection: close\r\n\r\n";
    var out = new Uint8Array(header.length + http.length);
    out.set(header, 0);
    for (var i = 0; i < http.length; i++) out[header.length + i] = http.charCodeAt(i) & 0xff;
    return out;
  }
  // Parses the first bytes of a relay response. Returns null while the
  // data is too short to judge, { error } on a bad header, or
  // { status } once the HTTP status line is visible.
  function parseRelayResponse(buf) {
    if (buf.length < 2) return null;
    var off = 2 + buf[1]; // version + addon length
    if (buf.length < off + 5) return null; // need at least "HTTP/"
    var head = "";
    for (var i = off; i < Math.min(buf.length, off + 15); i++) head += String.fromCharCode(buf[i]);
    if (head.indexOf("HTTP/") !== 0) return { error: "not an HTTP response" };
    var m = head.match(/^HTTP\/\d+(?:\.\d+)?\s+(\d{3})/);
    if (!m) return null;
    return { status: Number(m[1]) };
  }
  function sanitizeFilename(name) {
    var out = String(name || "maximus")
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^[\.\-]+/, "") // no leading dots/dashes: "../../evil" -> "evil"
      .replace(/\.{2,}/g, ".")
      .slice(0, 80);
    return out && out !== "." ? out : "maximus";
  }

  /* ---------- users ---------- */
  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function sanitizeUser(raw, makeId) {
    if (!raw || typeof raw !== "object") return null;
    var name = String(raw.name || "").trim().slice(0, 40);
    if (!name) return null;
    var id = typeof raw.id === "string" && UUID_RE.test(raw.id) ? raw.id : (makeId ? makeId() : null);
    if (!id) return null;
    // Node: "worker" (Cloudflare tunnel, default) or "server:<server-uuid>".
    // Anything else falls back to the Worker — a user never silently
    // points at a server that does not exist.
    var node = typeof raw.node === "string" && /^server:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw.node)
      ? raw.node.toLowerCase() : "worker";
    return {
      id: id,
      name: name,
      proto: raw.proto === "trojan" ? "trojan" : "vless",
      quota: clampInt(raw.quota, 1, 10000, 50),
      used: Math.max(0, Number(raw.used) || 0),
      days: clampInt(raw.days, 0, 3650, 30),
      active: raw.active !== false,
      node: node
    };
  }

  /* ---------- personal servers (SMART connect) ----------
   * A personal Ubuntu server is an OPTIONAL extra node beside the
   * Cloudflare Worker tunnel. The panel / Worker can never SSH: a
   * browser has no SSH client and a Worker has no TCP sockets to
   * arbitrary hosts. The feasible path (see server/connector.mjs) is
   * a tiny Node connector the user runs ONCE on their own PC: it takes
   * host + username + password (prompted once, never written to disk),
   * SSHes to the box, installs Xray-core (+ Hysteria2 if asked) and
   * registers the server. The panel then only ever stores the
   * SANITIZED record below — host, ports, protocols, the REALITY
   * *public* key. No password, no SSH private key, no REALITY private
   * key ever reaches localStorage, a backup, or the Worker. */
  function sanitizeServerProtocols(raw) {
    raw = raw && typeof raw === "object" ? raw : {};
    return {
      vless: raw.vless !== false,
      trojan: raw.trojan !== false,
      reality: raw.reality === true,
      hysteria2: raw.hysteria2 === true
    };
  }
  function sanitizeServer(raw, makeId) {
    if (!raw || typeof raw !== "object") return null;
    var name = String(raw.name || "").trim().slice(0, 40);
    if (!name) return null;
    var host = normalizeDomain(raw.host || "");
    if (!isValidDomain(host)) return null;
    var id = typeof raw.id === "string" && UUID_RE.test(raw.id) ? raw.id : (makeId ? makeId() : null);
    if (!id) return null;
    var username = String(raw.username || "").trim();
    if (!/^[a-z_][a-z0-9_-]{0,31}$/i.test(username)) return null;
    var status = ["pending", "installing", "ready", "error", "offline"].indexOf(raw.status) !== -1 ? raw.status : "pending";
    var realityPublicKey = typeof raw.realityPublicKey === "string" && /^[A-Za-z0-9+/]{43}=$/.test(raw.realityPublicKey) ? raw.realityPublicKey : "";
    var realityShortId = typeof raw.realityShortId === "string" && /^[0-9a-f]{2,16}$/i.test(raw.realityShortId) ? raw.realityShortId.toLowerCase() : "";
    var realitySni = normalizeDomain(raw.realitySni || "");
    if (realitySni && !isValidDomain(realitySni)) realitySni = "";
    return {
      id: id,
      name: name,
      host: host,
      port: clampInt(raw.port, 1, 65535, 443),
      sshPort: clampInt(raw.sshPort, 1, 65535, 22),
      username: username,
      // "password" = the connector used a password once for the SSH
      // session; "key" = it used an SSH key. The credential itself is
      // NEVER stored — this field only records how it was connected.
      auth: raw.auth === "key" ? "key" : "password",
      status: status,
      protocols: sanitizeServerProtocols(raw.protocols),
      realityPublicKey: realityPublicKey,
      realityShortId: realityShortId,
      realitySni: realitySni,
      hysteriaPort: clampInt(raw.hysteriaPort, 1, 65535, 8443),
      xrayVersion: String(raw.xrayVersion || "").slice(0, 32),
      lastSeen: typeof raw.lastSeen === "string" ? raw.lastSeen.slice(0, 32) : null,
      installedAt: typeof raw.installedAt === "string" ? raw.installedAt.slice(0, 32) : null,
      note: String(raw.note || "").slice(0, 120)
    };
  }
  // A server record that came from anywhere untrusted (backup file,
  // Worker API, connector result) is re-sanitized the same way, so a
  // password / private key smuggled into any of those fields is dropped.
  function stripServerCredentials(raw, makeId) { return sanitizeServer(raw, makeId); }
  function resolveNode(user, servers) {
    var node = (user && user.node) || "worker";
    if (node === "worker") return { kind: "worker" };
    var m = /^server:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(node);
    if (!m) return { kind: "worker", fallback: true, reason: "bad-node" };
    var srv = (servers || []).filter(function (s) { return s.id === m[1].toLowerCase(); })[0];
    if (!srv) return { kind: "worker", fallback: true, reason: "server-missing" };
    if (srv.status !== "ready") return { kind: "server", server: srv, degraded: true, reason: "server-not-ready" };
    return { kind: "server", server: srv };
  }
  function serverLinkBase(server, user) {
    return {
      vless: "vless://" + user.id + "@" + server.host + ":" + server.port +
        "?encryption=none&security=tls&sni=" + server.host + "&type=ws&host=" + server.host +
        "&path=%2F#" + encodeURIComponent("Maximus-" + user.name + "-via-" + server.name),
      trojan: "trojan://" + user.id + "@" + server.host + ":" + server.port +
        "?security=tls&sni=" + server.host + "&type=ws&host=" + server.host +
        "&path=%2F#" + encodeURIComponent("Maximus-" + user.name + "-via-" + server.name)
    };
  }
  function buildServerLinks(server, user) {
    if (!server || !user) return { vless: null, trojan: null, reality: null, hysteria2: null };
    var links = serverLinkBase(server, user);
    links.reality = null;
    links.hysteria2 = null;
    if (server.protocols.reality && server.realityPublicKey) {
      var sni = server.realitySni || server.host;
      var sid = server.realityShortId ? "&sid=" + server.realityShortId : "";
      links.reality = "vless://" + user.id + "@" + server.host + ":8444" +
        "?encryption=none&security=reality&sni=" + sni + "&fp=chrome&pbk=" + server.realityPublicKey +
        sid + "&type=tcp&flow=xtls-rprx-vision#" + encodeURIComponent("Maximus-" + user.name + "-REALITY-via-" + server.name);
    }
    if (server.protocols.hysteria2) {
      // Hysteria2 password is the user's uuid — the same credential the
      // connector writes into the server's hysteria config.
      links.hysteria2 = "hysteria2://" + user.id + "@" + server.host + ":" + server.hysteriaPort +
        "?sni=" + server.host + "&insecure=0#" + encodeURIComponent("Maximus-" + user.name + "-Hysteria2-via-" + server.name);
    }
    return links;
  }
  /* Xray server config for the personal box. Ports are deliberately
   * non-overlapping (Xray cannot bind two inbounds to one port):
   * VLESS+WS+TLS on 443, Trojan+WS+TLS on 8443, REALITY on 8444.
   * TLS certificates live at /usr/local/etc/xray/*.pem — the connector
   * creates them (certbot when the host is a real domain, otherwise a
   * self-signed pair) before starting Xray. Disabled users are left
   * out, so a disabled gladiator cannot connect even with an old link. */
  function buildXrayServerConfig(server, users) {
    var clients = (users || []).filter(function (u) { return u && u.active !== false; }).map(function (u) {
      return { id: u.id, email: u.name };
    });
    var inbounds = [
      { tag: "vless-ws", port: 443, protocol: "vless",
        settings: { clients: clients, decryption: "none" },
        streamSettings: { network: "ws", security: "tls",
          tlsSettings: { certificates: [{ certificateFile: "/usr/local/etc/xray/fullchain.pem", keyFile: "/usr/local/etc/xray/privkey.pem" }] },
          wsSettings: { path: "/" } } },
      { tag: "trojan-ws", port: 8443, protocol: "trojan",
        settings: { clients: clients.map(function (c) { return { password: c.id, email: c.email }; }) },
        streamSettings: { network: "ws", security: "tls",
          tlsSettings: { certificates: [{ certificateFile: "/usr/local/etc/xray/fullchain.pem", keyFile: "/usr/local/etc/xray/privkey.pem" }] },
          wsSettings: { path: "/" } } }
    ];
    if (server.protocols.reality) {
      inbounds.push({ tag: "vless-reality", port: 8444, protocol: "vless",
        settings: { clients: clients, decryption: "none" },
        streamSettings: { network: "tcp", security: "reality",
          realitySettings: { dest: (server.realitySni || "www.microsoft.com") + ":443",
            serverNames: [server.realitySni || server.host],
            privateKey: "GENERATED_ON_SERVER_BY_CONNECTOR",
            shortIds: server.realityShortId ? [server.realityShortId] : [""] } } });
    }
    var xray = { log: { loglevel: "warning" }, inbounds: inbounds,
      outbounds: [{ tag: "direct", protocol: "freedom" }],
      routing: { rules: [{ type: "field", outboundTag: "direct" }] } };
    var hysteria2 = null;
    if (server.protocols.hysteria2) {
      hysteria2 = { listen: "0.0.0.0:" + server.hysteriaPort,
        tls: { cert: "/usr/local/etc/xray/fullchain.pem", key: "/usr/local/etc/xray/privkey.pem" },
        auth: { type: "passwords", value: clients.map(function (c) { return c.id; }) },
        masquerade: "https://" + (server.realitySni || server.host) };
    }
    return { xray: xray, hysteria2: hysteria2,
      notes: ["VLESS+WS+TLS on 443, Trojan+WS+TLS on 8443" + (server.protocols.reality ? ", REALITY on 8444" : "") + (server.protocols.hysteria2 ? ", Hysteria2 (UDP) on " + server.hysteriaPort : "") + ".",
        "TLS certificates must exist at /usr/local/etc/xray/fullchain.pem + privkey.pem before Xray starts — the connector creates them.",
        "REALITY privateKey is generated ON the server by the connector ('xray x25519'); it is never in this file and never in the panel."] };
  }
  /* One-shot install script for Ubuntu. The connector runs this over
   * SSH (sudo) — it is also downloadable from the panel for a user who
   * would rather run it by hand. It installs Xray-core from the
   * official Xray-install script, writes the generated config, opens
   * the firewall and starts the service. It never contains a password. */
  function buildServerInstallScript(server, xrayConfig) {
    var cfgText = JSON.stringify(xrayConfig.xray, null, 2);
    var lines = [
      "#!/usr/bin/env bash",
      "# Maximus Panel — personal-server install (Ubuntu). Generated by the panel;",
      "# run once with sudo on the server, or let server/connector.mjs run it over SSH.",
      "# It contains NO password and NO private key.",
      "set -euo pipefail",
      "export DEBIAN_FRONTEND=noninteractive",
      "apt-get update -qq",
      "apt-get install -y -qq curl socat openssl ufw > /dev/null",
      "curl -fsSL https://github.com/XTLS/Xray-install/raw/main/install-release.sh | bash -s -- install",
      "mkdir -p /usr/local/etc/xray",
      "# TLS cert for the WS inbounds. A real domain should use certbot",
      "# instead; this self-signed pair only lets Xray start, and clients",
      "# must trust it (or use a real domain cert). It is NOT a public CA cert.",
      "if [ ! -f /usr/local/etc/xray/fullchain.pem ]; then openssl req -x509 -newkey rsa:2048 -keyout /usr/local/etc/xray/privkey.pem -out /usr/local/etc/xray/fullchain.pem -days 365 -nodes -subj \"/CN=" + server.host + "\"; fi",
      "cat > /usr/local/etc/xray/config.json <<'MAXIMUS_XRAY_EOF'",
      cfgText,
      "MAXIMUS_XRAY_EOF"
    ];
    if (xrayConfig.hysteria2) {
      lines.push(
        "# Hysteria2 (separate binary, UDP) — only because the panel asked for it.",
        "ARCH=$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')",
        "curl -fsSL -o /usr/local/bin/hysteria2 \"https://github.com/apernet/hysteria/releases/latest/download/hysteria-linux-$ARCH\"",
        "chmod +x /usr/local/bin/hysteria2",
        "cat > /usr/local/etc/xray/hysteria2.yaml <<'MAXIMUS_HY2_EOF'",
        JSON.stringify(xrayConfig.hysteria2, null, 2),
        "MAXIMUS_HY2_EOF",
        "cat > /etc/systemd/system/hysteria2.service <<'MAXIMUS_HY2_SVC'",
        "[Unit]\nDescription=Hysteria2 (Maximus Panel)\nAfter=network.target\n\n[Service]\nExecStart=/usr/local/bin/hysteria2 server -c /usr/local/etc/xray/hysteria2.yaml\nRestart=always\n\n[Install]\nWantedBy=multi-user.target",
        "MAXIMUS_HY2_SVC",
        "systemctl daemon-reload",
        "systemctl enable --now hysteria2"
      );
    }
    lines.push(
      "if command -v ufw >/dev/null 2>&1; then ufw allow 443/tcp; ufw allow 8443/tcp; ufw allow 8444/tcp; ufw allow " + server.hysteriaPort + "/udp || true; fi",
      "systemctl enable --now xray",
      "systemctl is-active --quiet xray || { echo 'xray failed to start'; systemctl status xray --no-pager; exit 1; }",
      "ss -tlnp | grep -E ':(443|8443|8444)\\b' || true",
      "echo 'MAXIMUS_INSTALL_OK'"
    );
    return lines.join("\n") + "\n";
  }
  function computeStats(users) {
    var active = users.filter(function (u) { return u.active; }).length;
    var used = users.reduce(function (s, u) { return s + (Number(u.used) || 0); }, 0);
    var days = users.length
      ? Math.round(users.reduce(function (s, u) { return s + (Number(u.days) || 0); }, 0) / users.length)
      : 0;
    return { total: users.length, active: active, used: Math.round(used * 10) / 10, avgDays: days };
  }

  /* ---------- CIDR ---------- */
  function ipToInt(ip) {
    return ip.split(".").reduce(function (s, o) { return (s * 256) + Number(o); }, 0) >>> 0;
  }
  function intToIp(n) {
    return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");
  }
  function parseCidr(raw) {
    var m = String(raw || "").trim().match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/);
    if (!m) return { error: "format" };
    if (!isValidIp(m[1])) return { error: "ip" };
    var bits = Number(m[2]);
    if (bits < 8 || bits > 30) return { error: "prefix" };
    var size = Math.pow(2, 32 - bits);
    var mask = bits === 0 ? 0 : (0xFFFFFFFF << (32 - bits)) >>> 0;
    var net = (ipToInt(m[1]) & mask) >>> 0;
    return { base: m[1], bits: bits, size: size, network: net, networkIp: intToIp(net) };
  }
  function sampleCidr(parsed, count, rand) {
    var rnd = rand || Math.random;
    var seen = {}, ips = [];
    var guard = 0;
    while (ips.length < count && guard < count * 50 + 100) {
      guard++;
      var cand = intToIp((parsed.network + Math.floor(rnd() * parsed.size)) >>> 0);
      if (!seen[cand]) { seen[cand] = 1; ips.push(cand); }
    }
    return ips;
  }

  /* ---------- routing ---------- */
  function buildRoute(opts) {
    var chain = String(opts.chainText || "").split("\n")
      .map(function (s) { return s.trim(); }).filter(Boolean);
    var proxyIp = String(opts.proxyIp || "").trim();
    if (proxyIp && !isValidIp(proxyIp)) return { error: "proxyIp" };
    return {
      dns: { servers: [opts.dns], private: true },
      proxyIp: proxyIp || null,
      chainProxy: chain,
      telegramWebProxy: opts.baseUrl + "/tg",
      updatedAt: new Date().toISOString()
    };
  }

  /* ---------- WARP configs ----------
   * WireGuard / AmneziaWG: real .conf with a genuine X25519 keypair
   * (keys supplied by the caller, derived in x25519.js).
   * MASQUE has no .conf format: it is emitted as a JSON profile, so the
   * caller must download it as .json and label it as such. */
  function buildWarpConfig(o) {
    var name = sanitizeFilename(o.name || "legion-warp");
    var mtu = clampInt(o.mtu, 576, 1500, 1280);
    if (o.mode === "masque") {
      var profile = {
        app: "Maximus Panel",
        kind: "masque",
        name: name,
        interface: {
          privateKey: o.privateKeyB64,
          address: "172.16.0.2/32",
          dns: ["1.1.1.1"],
          mtu: mtu
        },
        peer: {
          publicKey: o.publicKeyB64,
          endpoint: "engage.cloudflareclient.com:443",
          transport: "MASQUE over QUIC (UDP 443)",
          allowedIps: ["0.0.0.0/0", "::/0"]
        },
        note: "MASQUE profile (JSON). Import it in a MASQUE-capable client (e.g. usque). The Reserved bytes and the real WARP address only come from an official Cloudflare WARP registration; this profile uses the documented placeholder address."
      };
      return { format: "json", filename: name + ".json", text: JSON.stringify(profile, null, 2) };
    }
    var head = "[Interface]\n# Maximus WARP · " + (o.mode === "amnezia" ? "AmneziaWG" : "WireGuard") + " — " + name + "\n" +
      "PrivateKey = " + o.privateKeyB64 + "\nAddress = 172.16.0.2/32\nDNS = 1.1.1.1\nMTU = " + mtu + "\n";
    if (o.mode === "amnezia") {
      head += "Jc = 4\nJmin = 40\nJmax = 70\nS1 = 0\nS2 = 0\nH1 = 1\nH2 = 2\nH3 = 3\nH4 = 4\n" +
        "# AmneziaWG junk-packet settings are client-side only. They only work\n" +
        "# against an AmneziaWG-compatible endpoint; the standard WARP endpoint\n" +
        "# (engage.cloudflareclient.com) is plain WireGuard and may reject them.\n";
    }
    var conf = head +
      "\n# Reserved bytes are 0 here: the real values only come from an official\n" +
      "# Cloudflare WARP registration. Register first, then paste them in.\n" +
      "\n[Peer]\nPublicKey = " + o.publicKeyB64 + "\nEndpoint = engage.cloudflareclient.com:2408\n" +
      "AllowedIPs = 0.0.0.0/0, ::/0\nPersistentKeepalive = 25\n";
    return { format: "conf", filename: name + ".conf", text: conf };
  }

  /* Advisor tips, language-neutral: each tip is { key, names } and
   * the caller renders it with the i18n dictionary
   * ("advice.<key>.title" / "advice.<key>.body", names joined with
   * the language's list separator). Titles/bodies therefore live in
   * one place only (src/lib/i18n.js), never here. */
  function buildAdvice(state) {
    var tips = [];
    var full = state.users.filter(function (u) { return u.quota && u.used / u.quota >= 0.95; });
    var dying = state.users.filter(function (u) { return u.days > 0 && u.days <= 5; });
    if (full.length) tips.push({ key: "quota", names: full.map(function (u) { return u.name; }) });
    if (dying.length) tips.push({ key: "expiry", names: dying.map(function (u) { return u.name; }) });
    if (!state.warp) tips.push({ key: "warp", names: [] });
    if ((state.servers || []).some(function (s) { return s.status === "pending" || s.status === "installing"; })) tips.push({ key: "serverPending", names: [] });
    if ((state.servers || []).some(function (s) { return s.status === "error" || s.status === "offline"; })) tips.push({ key: "serverError", names: [] });
    if (!state.cfg.worker) tips.push({ key: "worker", names: [] });
    if (!state.route) tips.push({ key: "route", names: [] });
    if (!tips.length) tips.push({ key: "allGood", names: [] });
    return tips;
  }

  /* ---------- backup ---------- */
  function validateBackup(d, makeId) {
    if (!d || typeof d !== "object" || !Array.isArray(d.users)) return null;
    var users = d.users.map(function (u) { return sanitizeUser(u, makeId); }).filter(Boolean);
    var cfg = { domain: "maximus.drfx.online", port: 443, path: "sub-legion", worker: "", adminPath: "" };
    if (d.cfg && typeof d.cfg === "object") {
      var dom = normalizeDomain(d.cfg.domain || "");
      if (isValidDomain(dom)) cfg.domain = dom;
      cfg.port = clampInt(d.cfg.port, 1, 65535, 443);
      var p = String(d.cfg.path || "").replace(/^\/+|\/+$/g, "").slice(0, 64);
      if (p) cfg.path = p;
      if (typeof d.cfg.worker === "string") cfg.worker = d.cfg.worker.trim().slice(0, 200);
      if (typeof d.cfg.adminPath === "string") cfg.adminPath = d.cfg.adminPath.trim().replace(/^\/+|\/+$/g, "").slice(0, 64);
    }
    var route = null;
    if (d.route && typeof d.route === "object" && d.route.dns && Array.isArray(d.route.dns.servers)) {
      route = d.route;
    }
    var lab = Array.isArray(d.lab) ? d.lab.filter(function (r) {
      return r && typeof r.test === "string" && typeof r.result === "string";
    }).slice(0, 200) : [];
    // Servers are re-sanitized: any password / private key smuggled
    // into a backup file is dropped here, never stored.
    var servers = Array.isArray(d.servers) ? d.servers.map(function (s) { return sanitizeServer(s, makeId); }).filter(Boolean).slice(0, 20) : [];
    return { users: users, cfg: cfg, route: route, lab: lab, servers: servers };
  }

  return {
    clampInt: clampInt, faNum: faNum, esc: esc,
    normalizeDomain: normalizeDomain, isValidDomain: isValidDomain, isValidIp: isValidIp,
    baseUrl: baseUrl, subUrl: subUrl, vlessLink: vlessLink, trojanLink: trojanLink, userLink: userLink,
    uuidToBytes: uuidToBytes, buildVlessHeader: buildVlessHeader, buildRelayRequest: buildRelayRequest,
    parseRelayResponse: parseRelayResponse,
    relayHost: RELAY_HOST, relayPort: RELAY_PORT, relayPath: RELAY_PATH,
    sanitizeFilename: sanitizeFilename, sanitizeUser: sanitizeUser, computeStats: computeStats,
    ipToInt: ipToInt, intToIp: intToIp, parseCidr: parseCidr, sampleCidr: sampleCidr,
    buildRoute: buildRoute, buildWarpConfig: buildWarpConfig, buildAdvice: buildAdvice,
    validateBackup: validateBackup,
    sanitizeServer: sanitizeServer, sanitizeServerProtocols: sanitizeServerProtocols,
    stripServerCredentials: stripServerCredentials, resolveNode: resolveNode,
    buildServerLinks: buildServerLinks, buildXrayServerConfig: buildXrayServerConfig,
    buildServerInstallScript: buildServerInstallScript
  };
});
