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
  function faNum(n) {
    return Number(n).toLocaleString("fa-IR");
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
    return {
      id: id,
      name: name,
      proto: raw.proto === "trojan" ? "trojan" : "vless",
      quota: clampInt(raw.quota, 1, 10000, 50),
      used: Math.max(0, Number(raw.used) || 0),
      days: clampInt(raw.days, 0, 3650, 30),
      active: raw.active !== false
    };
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

  /* ---------- advisor ---------- */
  function buildAdvice(state) {
    var tips = [];
    var full = state.users.filter(function (u) { return u.quota && u.used / u.quota >= 0.95; });
    var dying = state.users.filter(function (u) { return u.days > 0 && u.days <= 5; });
    if (full.length) tips.push(["حجمِ در آستانه‌ی پایان", full.map(function (u) { return u.name; }).join("، ") + " به سقف حجم رسیده‌اند؛ پیش از قطع شدن، سهمیه را تمدید کن."]);
    if (dying.length) tips.push(["اعتبار رو به پایان", dying.map(function (u) { return u.name; }).join("، ") + " کمتر از ۵ روز اعتبار دارند؛ طومار تازه صادر کن."]);
    if (!state.warp) tips.push(["آهنگری بیکار است", "هنوز هیچ تونل WARP ضرب نشده؛ برای مسیر پشتیبان، یک کانفیگ WireGuard بساز و نگه دار."]);
    if (!state.cfg.worker) tips.push(["Worker متصل نیست", "نشانی Worker در بخش اتصال پنل خالی است؛ تا وقتی واردش نکنی، ثبت رسمی حساب WARP و به‌روزرسانی داخل پنل در دسترس نیست."]);
    if (!state.route) tips.push(["سند مسیریابی ساخته نشده", "در بخش مسیریابی، DNS و ProxyIP را تعیین و سند را بساز تا کانفیگ‌ها یکدست بمانند."]);
    if (!tips.length) tips.push(["لژیون در آماده‌باش کامل", "همه‌چیز مرتب است: حجم‌ها سالم، تونل WARP آماده و مسیریابی تنظیم شده. قدرت و افتخار!"]);
    return tips;
  }

  /* ---------- backup ---------- */
  function validateBackup(d, makeId) {
    if (!d || typeof d !== "object" || !Array.isArray(d.users)) return null;
    var users = d.users.map(function (u) { return sanitizeUser(u, makeId); }).filter(Boolean);
    var cfg = { domain: "maximus.drfx.online", port: 443, path: "sub-legion", worker: "" };
    if (d.cfg && typeof d.cfg === "object") {
      var dom = normalizeDomain(d.cfg.domain || "");
      if (isValidDomain(dom)) cfg.domain = dom;
      cfg.port = clampInt(d.cfg.port, 1, 65535, 443);
      var p = String(d.cfg.path || "").replace(/^\/+|\/+$/g, "").slice(0, 64);
      if (p) cfg.path = p;
      if (typeof d.cfg.worker === "string") cfg.worker = d.cfg.worker.trim().slice(0, 200);
    }
    var route = null;
    if (d.route && typeof d.route === "object" && d.route.dns && Array.isArray(d.route.dns.servers)) {
      route = d.route;
    }
    var lab = Array.isArray(d.lab) ? d.lab.filter(function (r) {
      return r && typeof r.test === "string" && typeof r.result === "string";
    }).slice(0, 200) : [];
    return { users: users, cfg: cfg, route: route, lab: lab };
  }

  return {
    clampInt: clampInt, faNum: faNum, esc: esc,
    normalizeDomain: normalizeDomain, isValidDomain: isValidDomain, isValidIp: isValidIp,
    baseUrl: baseUrl, subUrl: subUrl, vlessLink: vlessLink, trojanLink: trojanLink, userLink: userLink,
    sanitizeFilename: sanitizeFilename, sanitizeUser: sanitizeUser, computeStats: computeStats,
    ipToInt: ipToInt, intToIp: intToIp, parseCidr: parseCidr, sampleCidr: sampleCidr,
    buildRoute: buildRoute, buildWarpConfig: buildWarpConfig, buildAdvice: buildAdvice,
    validateBackup: validateBackup
  };
});
