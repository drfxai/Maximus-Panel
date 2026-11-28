/* Maximus Panel — Cloudflare Worker backend (single file, ES module).
 *
 * One Worker does everything the panel's back end needs:
 *   - admin API (/api/*) for users, protected by a Bearer ADMIN_TOKEN
 *     and optionally hidden behind an ADMIN_PATH prefix
 *   - public per-user subscriptions (/sub/:uuid, plain text, base64,
 *     Clash/Mihomo YAML or Sing-box JSON — explicit ?format= or
 *     auto-detected from the client's User-Agent)
 *   - the panel UI itself: Workers Static Assets (wrangler.toml
 *     [assets], directory ../dist) — GET / and every other non-API
 *     path is served from dist/ by env.ASSETS.fetch(), so ONE Worker
 *     URL is panel + API + subscriptions + tunnel. API, subscription
 *     and tunnel routes always win over assets.
 *   - VLESS / Trojan link building, byte-for-byte the same format the
 *     front-end already generates in src/lib/core.js
 *   - auto-disable: a subscription stops working when the user is
 *     disabled, expired, or over quota (quotaGB 0 = unlimited)
 *
 * Storage: one KV namespace bound as MAXIMUS_KV.
 *   user:<uuid>   -> JSON user record
 *   users:index   -> JSON array of user uuids
 *   server:<uuid> -> JSON SANITIZED personal-server record (host, ports,
 *                    protocols, REALITY *public* key only)
 *   servers:index -> JSON array of server uuids
 * A personal server is an optional extra node beside the Worker tunnel
 * (see FEATURE-ROADMAP.md, P2, and server/connector.mjs). The Worker
 * never receives, stores or forwards a password or private key for a
 * server: validateServerInput rejects any credential field outright,
 * and the panel only ever sends the sanitized record.
 *
 * ARCHITECTURE (chosen deliberately — see worker/README.md):
 *   - The Worker is the MANAGEMENT + SUBSCRIPTION server AND the
 *     PROXY TUNNEL. Its own host is its *.workers.dev address, derived
 *     from the incoming request when no PANEL_DOMAIN env var is set —
 *     so it works out of the box after `wrangler deploy`, with zero
 *     extra config and no personal server.
 *   - Tunnel: a client (v2rayNG, Hiddify, Streisand, ...) opens a
 *     WebSocket to the Worker; the Worker parses the VLESS/Trojan
 *     header from the first bytes, checks the uuid/password against
 *     the KV users (active, unexpired, under quota), then opens a TCP
 *     socket to the requested destination with the Workers
 *     `cloudflare:sockets` API and pipes WebSocket <-> TCP both ways.
 *     Traffic egresses from Cloudflare's network. TCP only — Workers
 *     have no UDP, so Telegram calls, gaming and QUIC do not work.
 *   - The address baked into generated links (the host clients
 *     connect to) is, in priority order:
 *       1. ?domain= query param (the panel's manual Domain field:
 *          a custom domain routed to this Worker, or a ProxyIP)
 *       2. first entry of the PROXYIP env var (a clean Cloudflare IP
 *          used as the connection address, SNI stays the Worker host)
 *       3. PANEL_DOMAIN env var (a custom domain for this Worker)
 *       4. the Worker's own host, from the request URL
 *       5. the placeholder "maximus.drfx.online" (no real domain yet)
 *     SNI / WS Host header always stay the Worker host (or
 *     PANEL_DOMAIN / ?domain= when that value is a domain, not an IP),
 *     because the TLS certificate belongs to that host — the
 *     connection address and the TLS identity are separate on purpose.
 *
 * No npm dependencies, no secrets in this file. Configuration comes from
 * environment variables / secrets (see worker/wrangler.toml):
 *   ADMIN_TOKEN   (secret)  Bearer token for /api/*
 *   ADMIN_PATH    (var)     optional hidden prefix for the admin API,
 *                           e.g. "admin-x7k2" -> /admin-x7k2/api/users.
 *                           Empty = plain /api/*. Obscurity on top of
 *                           the token, not a replacement for it.
 *   PANEL_DOMAIN  (var)     custom domain for this Worker, baked into
 *                           generated links as the connection address
 *                           AND the TLS SNI. Empty = derive from the
 *                           request host (*.workers.dev). "maximus.drfx.online"
 *                           is only a PLACEHOLDER / example — there is
 *                           no real domain yet. The panel can also pass
 *                           its own domain per-request: GET /sub/:uuid?domain=...
 *   PROXYIP       (var)     comma-separated clean Cloudflare IPs /
 *                           domains used as the connection address in
 *                           generated links (helps when *.workers.dev
 *                           is filtered). SNI stays the Worker host.
 *                           Empty = no ProxyIP, links use the Worker
 *                           host directly.
 *   PORT          (var)     default 443
 *   SNI           (var)     default = the link domain
 *   SECURITY      (var)     default "tls"
 *   PATH          (var)     WebSocket path override; empty = "/<user name>"
 *                           (the front-end's behaviour)
 *   CORS_ORIGIN   (var)     comma-separated allowed panel origins;
 *                           empty = "*" (panel and token are the real auth)
 *
 * Honest limitation: the Worker IS the tunnel, but it is a TCP-only
 * tunnel on Cloudflare's free tier (100k requests/day, CPU limits, no
 * UDP). It cannot register a WARP account with Cloudflare — that needs
 * official registration. usedBytes is measured here from the bytes
 * piped through tunnel sessions (best-effort: counted when a session
 * closes; a session killed mid-flight may lose its last bytes).
 */

const INDEX_KEY = "users:index";
const SERVERS_INDEX_KEY = "servers:index";

/* ---------------- small helpers ---------------- */
function clampInt(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  const f = Math.floor(n);
  if (f < min) return min;
  if (f > max) return max;
  return f;
}

function isValidDomain(d) {
  if (!d || d.length > 253) return false;
  if (/^[0-9.]+$/.test(d)) {
    const parts = d.split(".");
    return parts.length === 4 && parts.every((p) => /^(0|[1-9][0-9]{0,2})$/.test(p) && Number(p) <= 255);
  }
  return /^(?=.{1,253}\.?$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\.?$/i.test(d);
}

function normalizeDomain(raw) {
  return String(raw || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .toLowerCase();
}

/* Constant-time string compare (no crypto.subtle dependency, so this also
 * runs under plain Node for tests). Lengths differing still returns false;
 * the loop itself never short-circuits on content. */
export function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* Base64 for UTF-8 text without Buffer (Buffer does not exist in Workers). */
export function base64EncodeUtf8(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function isValidIp(ip) {
  const parts = String(ip || "").split(".");
  if (parts.length !== 4) return false;
  return parts.every((p) => /^(0|[1-9][0-9]{0,2})$/.test(p) && Number(p) <= 255);
}

/* PROXYIP env var: comma-separated clean Cloudflare IPs / domains.
 * Only entries that are a valid IPv4 or a valid domain survive; the
 * first one is the connection address baked into generated links.
 * (A ProxyIP is a Cloudflare edge IP the client connects to instead of
 * the filtered *.workers.dev host; TLS SNI stays the Worker host.) */
export function parseProxyIpList(raw) {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s && (isValidIp(s) || isValidDomain(s)));
}

/* ---------------- config from env ----------------
 * requestHost: the Worker's own host from the incoming request URL
 * (its *.workers.dev address). Used only when PANEL_DOMAIN is unset,
 * so the Worker works out of the box after `wrangler deploy`.
 *   domain  = TLS identity: SNI + WS Host header (Worker host, or
 *             PANEL_DOMAIN when set).
 *   address = connection address baked into links: first PROXYIP
 *             entry when set, else the domain. A ProxyIP is only an
 *             address — the TLS certificate still belongs to `domain`.
 * ?domain= on /sub can override `address` per request (and `domain`
 * too when the value is a domain, not an IP) — see the /sub handler. */
export function configFromEnv(env = {}, requestHost = "") {
  const domain =
    normalizeDomain(env.PANEL_DOMAIN || "") ||
    normalizeDomain(requestHost || "") ||
    "maximus.drfx.online"; // last-resort placeholder — no real domain yet
  const port = clampInt(env.PORT ?? env.PANEL_PORT ?? 443, 1, 65535, 443);
  const sni = normalizeDomain(env.SNI || "") || domain;
  const security = String(env.SECURITY || "tls").trim().toLowerCase() || "tls";
  const path = String(env.PATH || "").trim().replace(/^\/+|\/+$/g, "");
  const proxyIps = parseProxyIpList(env.PROXYIP || "");
  const address = proxyIps[0] || domain;
  return { domain, address, proxyIp: proxyIps[0] || "", proxyIps, port, sni, security, path };
}

/* ---------------- VLESS / Trojan links ----------------
 * Must match src/lib/core.js exactly when there is no ProxyIP:
 *   vless://<uuid>@<domain>:<port>?encryption=none&security=tls
 *     &sni=<domain>&type=ws&host=<domain>&path=%2F<name>#Maximus-<name>
 *   trojan://<password>@<domain>:<port>?security=tls&sni=<domain>
 *     &type=ws&host=<domain>&path=%2F<name>#Maximus-<name>
 * The only difference: SNI / security / WS path may come from env vars.
 * A Trojan password defaults to the user's uuid, exactly like the
 * front-end (which uses u.id as the Trojan credential).
 * With a ProxyIP, the CONNECTION address is cfg.address (the clean IP)
 * while SNI and the WS Host header stay cfg.domain — the TLS
 * certificate belongs to the Worker host, not to the ProxyIP. */
export function buildVlessLink(cfg, user) {
  const wsPath = cfg.path ? "/" + cfg.path : "/" + user.name;
  const address = cfg.address || cfg.domain;
  return (
    "vless://" + user.id + "@" + address + ":" + cfg.port +
    "?encryption=none&security=" + cfg.security + "&sni=" + cfg.sni +
    "&type=ws&host=" + cfg.domain +
    "&path=" + encodeURIComponent(wsPath) +
    "#" + encodeURIComponent("Maximus-" + user.name)
  );
}

export function buildTrojanLink(cfg, user) {
  const password = user.password || user.id;
  const wsPath = cfg.path ? "/" + cfg.path : "/" + user.name;
  const address = cfg.address || cfg.domain;
  return (
    "trojan://" + password + "@" + address + ":" + cfg.port +
    "?security=" + cfg.security + "&sni=" + cfg.sni +
    "&type=ws&host=" + cfg.domain +
    "&path=" + encodeURIComponent(wsPath) +
    "#" + encodeURIComponent("Maximus-" + user.name)
  );
}

export function buildUserLink(cfg, user) {
  return user.protocol === "trojan" ? buildTrojanLink(cfg, user) : buildVlessLink(cfg, user);
}

/* One config link per line (a user has a single protocol). When the
 * user is on a personal server, the REALITY / Hysteria2 links the
 * Worker tunnel cannot offer are appended as extra lines. */
export function renderSubscription(cfg, user, server = null) {
  const lines = [buildUserLink(cfg, user)];
  if (server) lines.push(...buildServerExtraLinks(server, user));
  return lines.join("\n") + "\n";
}

/* Clash / Mihomo YAML subscription (one proxy). Names are JSON-quoted so
 * Persian names stay valid YAML. */
export function renderClashSubscription(cfg, user) {
  const wsPath = cfg.path ? "/" + cfg.path : "/" + user.name;
  const address = cfg.address || cfg.domain;
  const lines = [
    "proxies:",
    "  - name: " + JSON.stringify("Maximus-" + user.name),
    "    type: " + user.protocol,
    "    server: " + address,
    "    port: " + cfg.port,
  ];
  if (user.protocol === "trojan") lines.push("    password: " + JSON.stringify(user.password || user.id));
  else lines.push("    uuid: " + user.id);
  lines.push(
    "    tls: true",
    "    servername: " + cfg.sni,
    "    network: ws",
    "    ws-opts:",
    "      path: " + JSON.stringify(wsPath),
    "      headers:",
    "        Host: " + cfg.domain,
    "    udp: false",
  );
  return lines.join("\n") + "\n";
}

/* Sing-box JSON subscription (one outbound). */
export function renderSingboxSubscription(cfg, user) {
  const wsPath = cfg.path ? "/" + cfg.path : "/" + user.name;
  const address = cfg.address || cfg.domain;
  const outbound = {
    tag: "Maximus-" + user.name,
    type: user.protocol,
    server: address,
    server_port: cfg.port,
    tls: { enabled: true, server_name: cfg.sni },
    transport: { type: "ws", path: wsPath, headers: { Host: cfg.domain } },
  };
  if (user.protocol === "trojan") outbound.password = user.password || user.id;
  else outbound.uuid = user.id;
  return JSON.stringify({ version: 3, outbounds: [outbound] }, null, 2) + "\n";
}

/* Subscription format: explicit ?format= wins, otherwise auto-detect from
 * the client's User-Agent (Clash/Mihomo and Sing-box clients send their
 * own subscription URL and expect their own format back). */
export function detectSubscriptionFormat(request, url) {
  const f = (url.searchParams.get("format") || "").toLowerCase();
  if (f) return f;
  const ua = (request.headers.get("User-Agent") || "").toLowerCase();
  if (ua.includes("clash") || ua.includes("mihomo") || ua.includes("meta")) return "clash";
  if (ua.includes("sing-box") || ua.includes("singbox") || ua.includes("sfa")) return "singbox";
  return "plain";
}

/* ---------------- user validation ---------------- */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateUserInput(body, { partial = false } = {}) {
  const errors = [];
  const value = {};
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { errors: ["body must be a JSON object"], value: null };
  }
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);

  if (!partial || has("name")) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) errors.push("name is required");
    else if (name.length > 40) errors.push("name must be at most 40 characters");
    else value.name = name;
  }
  if (!partial || has("protocol")) {
    if (body.protocol !== "vless" && body.protocol !== "trojan") {
      errors.push("protocol must be 'vless' or 'trojan'");
    } else value.protocol = body.protocol;
  }
  if (!partial || has("quotaGB")) {
    const q = Number(body.quotaGB);
    if (!Number.isFinite(q) || q < 0 || q > 10000) errors.push("quotaGB must be a number between 0 and 10000");
    else value.quotaGB = q;
  }
  if (has("usedBytes")) {
    const u = Number(body.usedBytes);
    if (!Number.isFinite(u) || u < 0 || !Number.isInteger(u)) errors.push("usedBytes must be a non-negative integer");
    else value.usedBytes = u;
  }
  if (has("expiry")) {
    if (body.expiry === null || body.expiry === "") value.expiry = null;
    else if (typeof body.expiry !== "string" || Number.isNaN(Date.parse(body.expiry))) {
      errors.push("expiry must be an ISO date string or null");
    } else value.expiry = new Date(body.expiry).toISOString();
  }
  if (has("enabled")) {
    if (typeof body.enabled !== "boolean") errors.push("enabled must be a boolean");
    else value.enabled = body.enabled;
  }
  if (has("note")) {
    if (typeof body.note !== "string") errors.push("note must be a string");
    else if (body.note.length > 200) errors.push("note must be at most 200 characters");
    else value.note = body.note;
  }
  if (has("password")) {
    if (typeof body.password !== "string" || !body.password.trim() || body.password.length > 128) {
      errors.push("password must be a non-empty string of at most 128 characters");
    } else value.password = body.password.trim();
  }
  if (has("node")) {
    // "worker" (Cloudflare tunnel) or "server:<uuid>" (personal server).
    if (body.node !== "worker" && !/^server:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(body.node || ""))) {
      errors.push("node must be 'worker' or 'server:<uuid>'");
    } else value.node = body.node === "worker" ? "worker" : String(body.node).toLowerCase();
  }
  return { errors, value: errors.length ? null : value };
}

/* ---------------- personal-server registry ----------------
 * The Worker only stores the SANITIZED record: host, ports, protocols
 * and the REALITY public key. Any credential field in the request —
 * password, privateKey, sshPassword, token — is a hard 400, not
 * silently stripped: a client sending credentials to the Worker is a
 * bug, and it must fail loudly instead of looking like it worked. */
export function validateServerInput(body) {
  const errors = [];
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { errors: ["body must be a JSON object"], value: null };
  }
  for (const k of ["password", "privateKey", "sshPassword", "ssh_password", "token", "realityPrivateKey"]) {
    if (Object.prototype.hasOwnProperty.call(body, k)) {
      errors.push(`field '${k}' is a credential and is never sent to the Worker`);
    }
  }
  if (errors.length) return { errors, value: null };
  const value = {};
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) errors.push("name is required");
  else if (name.length > 40) errors.push("name must be at most 40 characters");
  else value.name = name;
  const host = normalizeDomain(body.host || "");
  if (!isValidDomain(host)) errors.push("host must be a valid domain or IPv4 address");
  else value.host = host;
  value.port = clampInt(body.port ?? 443, 1, 65535, 443);
  value.sshPort = clampInt(body.sshPort ?? 22, 1, 65535, 22);
  const username = typeof body.username === "string" ? body.username.trim() : "";
  if (!/^[a-z_][a-z0-9_-]{0,31}$/i.test(username)) errors.push("username must be a valid Linux username");
  else value.username = username;
  value.auth = body.auth === "key" ? "key" : "password";
  const p = body.protocols && typeof body.protocols === "object" ? body.protocols : {};
  value.protocols = {
    vless: p.vless !== false,
    trojan: p.trojan !== false,
    reality: p.reality === true,
    hysteria2: p.hysteria2 === true,
  };
  if (value.protocols.reality) {
    if (typeof body.realityPublicKey !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(body.realityPublicKey)) {
      errors.push("reality needs a valid realityPublicKey (44-char base64)");
    } else value.realityPublicKey = body.realityPublicKey;
  } else value.realityPublicKey = "";
  value.realityShortId = typeof body.realityShortId === "string" && /^[0-9a-f]{2,16}$/i.test(body.realityShortId)
    ? body.realityShortId.toLowerCase() : "";
  const sni = normalizeDomain(body.realitySni || "");
  value.realitySni = sni && isValidDomain(sni) ? sni : "";
  value.hysteriaPort = clampInt(body.hysteriaPort ?? 8443, 1, 65535, 8443);
  value.status = ["pending", "installing", "ready", "error", "offline"].includes(body.status) ? body.status : "pending";
  if (typeof body.note === "string") value.note = body.note.slice(0, 120);
  return { errors, value: errors.length ? null : value };
}

export function newServer(input) {
  return {
    id: crypto.randomUUID(),
    ...input,
    xrayVersion: "",
    lastSeen: null,
    installedAt: null,
  };
}

// Extra links a personal server offers that the Worker tunnel cannot:
// REALITY (TCP, Xray) and Hysteria2 (UDP) — only when the server
// record says so. Never generated for the Worker node.
export function buildServerExtraLinks(server, user) {
  const links = [];
  if (server.protocols?.reality && server.realityPublicKey) {
    const sni = server.realitySni || server.host;
    const sid = server.realityShortId ? "&sid=" + server.realityShortId : "";
    links.push(
      "vless://" + user.id + "@" + server.host + ":8444" +
      "?encryption=none&security=reality&sni=" + sni + "&fp=chrome&pbk=" + server.realityPublicKey +
      sid + "&type=tcp&flow=xtls-rprx-vision#" + encodeURIComponent("Maximus-" + user.name + "-REALITY-via-" + server.name)
    );
  }
  if (server.protocols?.hysteria2) {
    links.push(
      "hysteria2://" + user.id + "@" + server.host + ":" + (server.hysteriaPort || 8443) +
      "?sni=" + server.host + "&insecure=0#" + encodeURIComponent("Maximus-" + user.name + "-Hysteria2-via-" + server.name)
    );
  }
  return links;
}

export function newUser(input) {
  const id = crypto.randomUUID();
  return {
    id,
    name: input.name,
    protocol: input.protocol || "vless",
    // Node the user connects through: "worker" (Cloudflare tunnel) or
    // "server:<uuid>" (personal server). Default is the Worker.
    node: input.node || "worker",
    // Trojan credential; defaults to the uuid, exactly like the front-end.
    password: input.password || id,
    quotaGB: input.quotaGB ?? 50,
    usedBytes: 0,
    expiry: input.expiry ?? null,
    enabled: true,
    createdAt: new Date().toISOString(),
    note: input.note || "",
  };
}

export function isExpired(user, now = Date.now()) {
  return Boolean(user.expiry) && Date.parse(user.expiry) <= now;
}

/* quotaGB 0 = unlimited. Otherwise the user is cut off at quotaGB GiB. */
export function quotaExceeded(user) {
  const quota = Number(user.quotaGB) || 0;
  if (quota <= 0) return false;
  return (Number(user.usedBytes) || 0) >= quota * 1e9;
}

/* Effective status: a user is only usable while active, unexpired and
 * under quota. The subscription endpoint enforces this (auto-disable). */
export function userStatus(user, now = Date.now()) {
  if (user.enabled === false) return "disabled";
  if (isExpired(user, now)) return "expired";
  if (quotaExceeded(user)) return "quota-exceeded";
  return "active";
}

export function publicUser(user) {
  // Admin-only API, so the credential is included. Never expose this
  // object on a public route.
  return { ...user, status: userStatus(user) };
}

/* ---------------- KV store ---------------- */
function kv(env) {
  const store = env && env.MAXIMUS_KV;
  if (!store || typeof store.get !== "function") {
    const err = new Error("KV binding MAXIMUS_KV is not configured");
    err.status = 500;
    throw err;
  }
  return store;
}

async function readIndex(store) {
  const raw = await store.get(INDEX_KEY);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

async function writeIndex(store, ids) {
  await store.put(INDEX_KEY, JSON.stringify(ids));
}

async function getUser(store, id) {
  const raw = await store.get("user:" + id);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function listUsers(store) {
  const ids = await readIndex(store);
  const users = [];
  for (const id of ids) {
    const u = await getUser(store, id);
    if (u) users.push(u);
  }
  return users;
}

async function saveUser(store, user) {
  await store.put("user:" + user.id, JSON.stringify(user));
  const ids = await readIndex(store);
  if (!ids.includes(user.id)) {
    ids.push(user.id);
    await writeIndex(store, ids);
  }
  return user;
}

async function deleteUser(store, id) {
  await store.delete("user:" + id);
  const ids = await readIndex(store);
  await writeIndex(store, ids.filter((x) => x !== id));
}

async function readServersIndex(store) {
  const raw = await store.get(SERVERS_INDEX_KEY);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

async function getServer(store, id) {
  const raw = await store.get("server:" + id);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function listServers(store) {
  const ids = await readServersIndex(store);
  const out = [];
  for (const id of ids) {
    const s = await getServer(store, id);
    if (s) out.push(s);
  }
  return out;
}

async function saveServer(store, server) {
  await store.put("server:" + server.id, JSON.stringify(server));
  const ids = await readServersIndex(store);
  if (!ids.includes(server.id)) {
    ids.push(server.id);
    await store.put(SERVERS_INDEX_KEY, JSON.stringify(ids));
  }
  return server;
}

async function deleteServer(store, id) {
  await store.delete("server:" + id);
  const ids = await readServersIndex(store);
  await store.put(SERVERS_INDEX_KEY, JSON.stringify(ids.filter((x) => x !== id)));
}

/* ---------------- HTTP helpers ---------------- */
function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = String(env.CORS_ORIGIN || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowOrigin = !origin
    ? "*"
    : allowed.length === 0
      ? "*"
      : allowed.includes(origin)
        ? origin
        : allowed[0];
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
  };
}

function jsonResponse(request, env, data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeaders(request, env),
      ...extra,
    },
  });
}

function errorResponse(request, env, status, message) {
  // Never leak stack traces or internals.
  return jsonResponse(request, env, { error: message }, status);
}

function requireAdmin(request, env) {
  const token = env.ADMIN_TOKEN;
  if (!token) {
    const err = new Error("ADMIN_TOKEN secret is not configured on the Worker");
    err.status = 500;
    throw err;
  }
  const header = request.headers.get("Authorization") || "";
  const presented = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!timingSafeEqual(presented, String(token))) {
    const err = new Error("unauthorized");
    err.status = 401;
    throw err;
  }
}

async function readJson(request) {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error("body must be valid JSON");
    err.status = 400;
    throw err;
  }
}

/* ---------------- stats ---------------- */
export function computeStats(users, now = Date.now()) {
  let active = 0;
  let expired = 0;
  let quotaExceededCount = 0;
  let totalQuotaGB = 0;
  let totalUsedBytes = 0;
  for (const u of users) {
    totalQuotaGB += Number(u.quotaGB) || 0;
    totalUsedBytes += Number(u.usedBytes) || 0;
    const status = userStatus(u, now);
    if (status === "active") active++;
    if (status === "expired") expired++;
    if (status === "quota-exceeded") quotaExceededCount++;
  }
  return {
    total: users.length,
    active,
    disabled: users.filter((u) => u.enabled === false).length,
    expired,
    quotaExceeded: quotaExceededCount,
    totalQuotaGB,
    totalUsedGB: Math.round((totalUsedBytes / 1e9) * 100) / 100,
    totalUsedBytes,
  };
}

/* ---------------- tunnel: SHA-224, header parsers ----------------
 * Written fresh for Maximus Panel. The protocol behaviour follows the
 * public VLESS / Trojan wire formats (the same formats every client
 * speaks); no code is copied from any other project.
 *
 * Trojan authenticates with the hex SHA-224 of the user's password.
 * Workers' crypto.subtle has no SHA-224, so it is implemented here as
 * SHA-256 with the SHA-224 initial values and a 28-byte output.
 * Test vectors: SHA-224("") = d14a028c2a3a2bc9476102bb288234c415a2b01f828ea62ac5b3e42f
 *               SHA-224("abc") = 23097d223405d8228642a477bda255b32aadbce4bda0b3f7e36c9da7 */
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
const SHA224_IV = [0xc1059ed8, 0x367cd507, 0x3070dd17, 0xf70e5939, 0xffc00b31, 0x68581511, 0x64f98fa7, 0xbefa4fa4];

function sha256Compress(h, bytes, is224) {
  // bytes: Uint8Array, already padded to a multiple of 64.
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < bytes.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = (bytes[off + i * 4] << 24) | (bytes[off + i * 4 + 1] << 16) | (bytes[off + i * 4 + 2] << 8) | bytes[off + i * 4 + 3];
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  return h;
}

export function sha224Hex(input) {
  const data = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  // 64-bit big-endian bit length; messages here are always < 2^32 bits.
  padded[paddedLen - 4] = (bitLen >>> 24) & 0xff;
  padded[paddedLen - 3] = (bitLen >>> 16) & 0xff;
  padded[paddedLen - 2] = (bitLen >>> 8) & 0xff;
  padded[paddedLen - 1] = bitLen & 0xff;
  const h = sha256Compress([...SHA224_IV], padded, true);
  let out = "";
  for (let i = 0; i < 7; i++) out += h[i].toString(16).padStart(8, "0");
  return out;
}

/* Byte helpers for the tunnel headers. */
export function bytesToHex(bytes) {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

export function uuidToBytes(uuid) {
  const hex = String(uuid).replace(/-/g, "");
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export function bytesToUuid(bytes) {
  const hex = bytesToHex(bytes);
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join("-");
}

function isHexString(bytes) {
  for (const b of bytes) {
    const ok = (b >= 48 && b <= 57) || (b >= 97 && b <= 102) || (b >= 65 && b <= 70);
    if (!ok) return false;
  }
  return true;
}

/* Parse a SOCKS5-style address at `off` in `buf`:
 *   ATYP 1: 4-byte IPv4            ATYP 2: 1-byte length + domain
 *   ATYP 3: 16-byte IPv6 (returned as a plain colon-joined address)
 * Returns { address, offset } (offset = first byte after the address),
 * or { error } on malformed input. The port is NOT read here: VLESS
 * carries it before the address, Trojan after it. */
export function parseAddress(buf, off) {
  if (off >= buf.length) return { error: "address is missing" };
  const atyp = buf[off];
  off += 1;
  if (atyp === 1) {
    if (buf.length < off + 4) return { error: "IPv4 address is truncated" };
    const address = buf[off] + "." + buf[off + 1] + "." + buf[off + 2] + "." + buf[off + 3];
    return { address, offset: off + 4 };
  }
  if (atyp === 2) {
    if (off >= buf.length) return { error: "domain length is missing" };
    const len = buf[off];
    off += 1;
    if (len === 0 || buf.length < off + len) return { error: "domain address is truncated" };
    let address = "";
    for (let i = 0; i < len; i++) address += String.fromCharCode(buf[off + i]);
    return { address, offset: off + len };
  }
  if (atyp === 3) {
    if (buf.length < off + 16) return { error: "IPv6 address is truncated" };
    const parts = [];
    for (let i = 0; i < 8; i++) parts.push(((buf[off + i * 2] << 8) | buf[off + i * 2 + 1]).toString(16));
    return { address: parts.join(":"), offset: off + 16 };
  }
  return { error: "unknown address type " + atyp };
}

/* VLESS header (first packet from the client):
 *   [version:1][uuid:16][addonLen:1][addon][command:1][port:2]
 *   [addressType:1][address][payload...]
 * command must be 1 (TCP). UDP (command 2) is rejected: Workers have
 * no UDP, so there is no honest way to carry it. */
export function parseVlessHeader(buf) {
  if (buf.length < 24) return { error: "VLESS header is too short" };
  const version = buf[0];
  const uuid = bytesToUuid(buf.subarray(1, 17));
  const addonLen = buf[17];
  let off = 18 + addonLen;
  if (buf.length < off + 3) return { error: "VLESS header is truncated" };
  const command = buf[off];
  off += 1;
  if (command !== 1) return { error: "only TCP is supported; UDP is not available on Workers" };
  const port = (buf[off] << 8) | buf[off + 1];
  off += 2;
  const addr = parseAddress(buf, off);
  if (addr.error) return addr;
  return { protocol: "vless", version, uuid, address: addr.address, port, payloadOffset: addr.offset };
}

/* Trojan header (first packet from the client):
 *   [password SHA-224 hex:56][CRLF][command:1][addressType:1][address]
 *   [port:2][CRLF][payload...]
 * command must be 1 (CONNECT). */
export function parseTrojanHeader(buf) {
  if (buf.length < 58) return { error: "Trojan header is too short" };
  if (!isHexString(buf.subarray(0, 56))) return { error: "Trojan password hash is not hex" };
  if (buf[56] !== 0x0d || buf[57] !== 0x0a) return { error: "Trojan header is missing CRLF after the password" };
  let off = 58;
  if (buf.length < off + 1) return { error: "Trojan header is truncated" };
  const command = buf[off];
  off += 1;
  if (command !== 1) return { error: "only CONNECT is supported" };
  const addr = parseAddress(buf, off);
  if (addr.error) return addr;
  off = addr.offset;
  if (buf.length < off + 4) return { error: "Trojan header is truncated" };
  const port = (buf[off] << 8) | buf[off + 1];
  off += 2;
  if (buf[off] !== 0x0d || buf[off + 1] !== 0x0a) return { error: "Trojan header is missing CRLF after the address" };
  return { protocol: "trojan", passwordHash: new TextDecoder().decode(buf.subarray(0, 56)).toLowerCase(), address: addr.address, port, payloadOffset: off + 2 };
}

/* Detect which protocol the first chunk is and parse it. A Trojan chunk
 * starts with 56 hex characters + CRLF; a VLESS chunk starts with a
 * version byte (0x00), which is never a hex character — so the two
 * shapes cannot be confused. */
export function parseTunnelFirstChunk(buf) {
  if (buf.length >= 58 && isHexString(buf.subarray(0, 56)) && buf[56] === 0x0d && buf[57] === 0x0a) {
    return parseTrojanHeader(buf);
  }
  return parseVlessHeader(buf);
}

/* Xray-style 0-RTT early data: the client sends the first bytes as the
 * Sec-WebSocket-Protocol header value (base64url). Anything that does
 * not decode to at least a minimal header is ignored — the first real
 * WebSocket message is then used instead. */
export function base64UrlDecode(text) {
  try {
    let b64 = String(text || "").trim().replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

export function decodeEarlyData(request) {
  const header = request.headers.get("Sec-WebSocket-Protocol") || "";
  for (const token of header.split(",")) {
    const bytes = base64UrlDecode(token);
    if (bytes && bytes.length >= 18) return bytes;
  }
  return null;
}

/* Find the KV user a tunnel chunk belongs to. VLESS authenticates by
 * uuid (which IS the user id); Trojan by SHA-224(password). Returns
 * null when no user matches — the socket is then closed, no data flows. */
export async function findTunnelUser(store, header) {
  if (header.protocol === "vless") {
    if (!UUID_RE.test(header.uuid)) return null;
    return getUser(store, header.uuid);
  }
  if (header.protocol === "trojan") {
    const users = await listUsers(store);
    for (const u of users) {
      const hash = sha224Hex(u.password || u.id);
      if (timingSafeEqual(hash, header.passwordHash)) return u;
    }
    return null;
  }
  return null;
}

/* ---------------- tunnel: WebSocket <-> TCP socket ----------------
 * The Worker accepts the client's WebSocket, authenticates the first
 * chunk, opens a TCP socket to the requested destination with the
 * Workers `cloudflare:sockets` API, and pipes both directions.
 * Only TCP. Every socket / stream / timer is guarded so a failure on
 * one side closes the other instead of leaking an unhandled rejection.
 * `deps.connect` is an optional override for tests (plain Node has no
 * cloudflare:sockets); production always uses the lazy dynamic import. */
let cachedSocketConnect = null;
async function getSocketConnect() {
  if (cachedSocketConnect) return cachedSocketConnect;
  const spec = ["cloudflare", "sockets"].join(":");
  const mod = await import(spec);
  if (!mod || typeof mod.connect !== "function") throw new Error("cloudflare:sockets connect is unavailable");
  cachedSocketConnect = mod.connect;
  return cachedSocketConnect;
}

function wsMessageBytes(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (typeof data === "string") return new TextEncoder().encode(data);
  return null; // Blob and anything else: handled by the caller via arrayBuffer()
}

async function readFirstChunk(server, earlyData) {
  if (earlyData && !parseTunnelFirstChunk(earlyData).error) return earlyData;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { cleanup(); resolve(null); }, 10000);
    let done = false;
    function cleanup() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      server.removeEventListener("message", onMessage);
      server.removeEventListener("close", onClose);
      server.removeEventListener("error", onClose);
    }
    async function onMessage(event) {
      let bytes = wsMessageBytes(event.data);
      if (!bytes && event.data && typeof event.data.arrayBuffer === "function") {
        bytes = new Uint8Array(await event.data.arrayBuffer());
      }
      if (!bytes) return;
      if (earlyData && earlyData.length) {
        const joined = new Uint8Array(earlyData.length + bytes.length);
        joined.set(earlyData);
        joined.set(bytes, earlyData.length);
        bytes = joined;
      }
      cleanup();
      resolve(bytes);
    }
    function onClose() {
      cleanup();
      resolve(null);
    }
    server.addEventListener("message", onMessage);
    server.addEventListener("close", onClose);
    server.addEventListener("error", onClose);
  });
}

/* Best-effort traffic accounting: add the session's bytes to the
 * user's stored usedBytes. A KV failure must never break the tunnel,
 * so every error is swallowed here. */
export async function recordUsage(store, userId, bytes) {
  try {
    if (!bytes || bytes <= 0) return;
    const user = await getUser(store, userId);
    if (!user) return;
    user.usedBytes = (Number(user.usedBytes) || 0) + Math.floor(bytes);
    await saveUser(store, user);
  } catch {
    // Accounting is best-effort; the tunnel must not fail over it.
  }
}

/* Build the 101 Switching Protocols response carrying the accepted
 * WebSocket. In Workers this is the standard `new Response(null,
 * { status: 101, webSocket })`. Plain Node (tests) rejects status 101
 * in its Response constructor, so there we return a minimal stand-in
 * with the same shape instead. */
export function websocketUpgradeResponse(client) {
  try {
    return new Response(null, { status: 101, webSocket: client });
  } catch {
    return { status: 101, webSocket: client, headers: new Headers() };
  }
}

export async function handleTunnel(request, env, ctx = {}, deps = {}) {
  const pair = new WebSocketPair();
  const client = pair[0];
  const server = pair[1];
  let store = null;
  try {
    store = kv(env);
  } catch {
    try { server.close(1011, "KV is not configured"); } catch { /* ignore */ }
    return websocketUpgradeResponse(client);
  }
  server.accept();

  const run = (async () => {
    let sock = null;
    let writer = null;
    let user = null;
    let bytesUp = 0;
    let bytesDown = 0;
    let closed = false;
    const quotaBytes = () => {
      if (!user) return 0;
      const q = Number(user.quotaGB) || 0;
      return q > 0 ? q * 1e9 : 0;
    };
    const overQuota = () => {
      const limit = quotaBytes();
      return limit > 0 && (Number(user.usedBytes) || 0) + bytesUp + bytesDown >= limit;
    };
    function closeBoth(code = 1000, reason = "") {
      if (closed) return;
      closed = true;
      try { server.close(code, reason); } catch { /* ignore */ }
      try { if (writer) writer.releaseLock(); } catch { /* ignore */ }
      try { if (sock) sock.close(); } catch { /* ignore */ }
    }

    try {
      const earlyData = decodeEarlyData(request);
      const first = await readFirstChunk(server, earlyData);
      if (!first) { closeBoth(1000, "no data"); return; }
      const header = parseTunnelFirstChunk(first);
      if (header.error) { closeBoth(1008, header.error); return; }
      user = await findTunnelUser(store, header);
      if (!user) { closeBoth(1008, "unknown user"); return; }
      const status = userStatus(user);
      if (status !== "active") { closeBoth(1008, "user " + status); return; }

      const connectFn = deps.connect || (await getSocketConnect());
      sock = connectFn({ hostname: header.address, port: header.port });
      if (sock.opened) await sock.opened;
      writer = sock.writable.getWriter();
      if (writer.closed && typeof writer.closed.catch === "function") writer.closed.catch(() => {});

      // VLESS response header: [version][addon length 0]. Real clients
      // (Xray core, sing-box) parse the first two bytes of the reply
      // as this header before treating the rest as data — without it
      // they would eat the first two bytes of the destination's reply.
      // Trojan has no response header: relaying starts immediately.
      if (header.protocol === "vless") {
        try { server.send(new Uint8Array([header.version, 0])); } catch { closeBoth(1000, "client gone"); return; }
      }

      // Payload that arrived with the header goes out first.
      const payload = first.subarray(header.payloadOffset);
      if (payload.length) {
        bytesUp += payload.length;
        await writer.write(payload);
      }

      // Remote -> client.
      const downstream = (async () => {
        const reader = sock.readable.getReader();
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            bytesDown += value.byteLength;
            try { server.send(value); } catch { break; }
            if (overQuota()) { closeBoth(1008, "quota exceeded"); break; }
          }
        } catch {
          // Remote socket failed: close the client side too.
        } finally {
          try { reader.releaseLock(); } catch { /* ignore */ }
          closeBoth(1000, "remote closed");
        }
      })();

      // Client -> remote.
      server.addEventListener("message", async (event) => {
        if (closed) return;
        let bytes = wsMessageBytes(event.data);
        if (!bytes && event.data && typeof event.data.arrayBuffer === "function") {
          try { bytes = new Uint8Array(await event.data.arrayBuffer()); } catch { return; }
        }
        if (!bytes || !bytes.length) return;
        bytesUp += bytes.length;
        try {
          await writer.write(bytes);
        } catch {
          closeBoth(1000, "remote write failed");
          return;
        }
        if (overQuota()) closeBoth(1008, "quota exceeded");
      });
      server.addEventListener("close", () => closeBoth(1000, "client closed"));
      server.addEventListener("error", () => closeBoth(1000, "client error"));

      await downstream;
    } catch (err) {
      // Outbound connect failed (bad destination, filtered, timeout):
      // close the client socket; never leak the error text.
      closeBoth(1011, "upstream failed");
    } finally {
      closeBoth(1000, "done");
      if (user) await recordUsage(store, user.id, bytesUp + bytesDown);
    }
  })();

  if (ctx && typeof ctx.waitUntil === "function") {
    try { ctx.waitUntil(run); } catch { /* ignore */ }
  }
  run.catch(() => {});
  return websocketUpgradeResponse(client);
}

/* Hidden admin path: when ADMIN_PATH is set, the admin API only answers
 * under /<ADMIN_PATH>/api/... and plain /api/* returns 404. It is
 * obscurity on top of the Bearer token (the token is the real auth),
 * so a scanner cannot even find the API to probe. Empty = /api/* as-is. */
export function stripAdminPath(path, adminPath) {
  const clean = String(adminPath || "").trim().replace(/^\/+|\/+$/g, "");
  if (!clean) return path;
  const prefix = "/" + clean;
  if (path === prefix) return "/";
  if (path.startsWith(prefix + "/")) return path.slice(prefix.length) || "/";
  return null;
}

/* ---------------- router ---------------- */
export async function handleRequest(request, env, ctx = null) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();

  try {
    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    // ---- VLESS / Trojan tunnel: any WebSocket upgrade ----
    // A client (v2rayNG, Hiddify, Streisand, ...) opens a WebSocket
    // to this Worker; the first bytes carry the VLESS/Trojan header
    // and the Worker proxies the TCP stream (see handleTunnel).
    // HTTP routes below never upgrade, so an upgrade aimed at one of
    // them is a plain 400 instead of a tunnel.
    const upgrade = (request.headers.get("Upgrade") || "").toLowerCase();
    if (upgrade === "websocket") {
      if (path === "/health" || path.startsWith("/api/") || path.startsWith("/sub/") || path.startsWith("/dns-query/")) {
        return errorResponse(request, env, 400, "websocket upgrade is only supported for the VLESS/Trojan tunnel");
      }
      return handleTunnel(request, env, ctx);
    }

    if (path === "/health" && method === "GET") {
      return jsonResponse(request, env, {
        ok: true,
        service: "maximus-panel-worker",
        time: new Date().toISOString(),
      });
    }

    // ---- public subscription: GET /sub/:uuid ----
    // Formats: plain (default), base64, clash, singbox — explicit
    // ?format= wins, otherwise auto-detected from the User-Agent.
    const subMatch = path.match(/^\/sub\/([^/]+)$/);
    if (subMatch && method === "GET") {
      const store = kv(env);
      const id = decodeURIComponent(subMatch[1]);
      const user = await getUser(store, id);
      if (!user) return errorResponse(request, env, 404, "user not found");
      const status = userStatus(user);
      if (status === "disabled") return errorResponse(request, env, 403, "user is disabled");
      if (status === "expired") return errorResponse(request, env, 403, "user subscription has expired");
      if (status === "quota-exceeded") return errorResponse(request, env, 403, "user quota exceeded");
      // Personal-server node: the user's links point at their own
      // server instead of the Worker tunnel. The server record must
      // exist in KV and be ready — otherwise the subscription fails
      // loudly (503) instead of silently handing out a Worker link
      // for a user who was meant to be on the server.
      let server = null;
      if (typeof user.node === "string" && user.node.startsWith("server:")) {
        const serverId = user.node.slice("server:".length);
        server = await getServer(store, serverId);
        if (!server) return errorResponse(request, env, 503, "personal server is not registered on this Worker");
        if (server.status !== "ready") return errorResponse(request, env, 503, "personal server is not ready");
      }
      // Link address priority: ?domain= (panel's manual Domain field) >
      // PROXYIP env var > PANEL_DOMAIN env var > this Worker's own host
      // (request URL). A ?domain= that is an IP only changes the
      // connection address — SNI stays the Worker host, because the TLS
      // certificate belongs to it. A ?domain= that is a domain changes
      // the address AND the TLS identity (unless SNI is set in env).
      const cfg = configFromEnv(env, url.hostname);
      if (server) {
        // The server is the connection address AND the TLS identity
        // (its own cert, created by the connector) — unlike a ProxyIP.
        cfg.address = server.host;
        cfg.domain = server.host;
        cfg.sni = server.host;
        cfg.port = server.port;
      }
      const domainParam = normalizeDomain(url.searchParams.get("domain") || "");
      if (domainParam) {
        if (!isValidDomain(domainParam)) return errorResponse(request, env, 400, "domain is not valid");
        cfg.address = domainParam;
        if (!isValidIp(domainParam)) {
          cfg.domain = domainParam;
          if (!env.SNI) cfg.sni = domainParam;
        }
      }
      const format = detectSubscriptionFormat(request, url);
      let body;
      let contentType = "text/plain; charset=utf-8";
      if (format === "plain") body = renderSubscription(cfg, user, server);
      else if (format === "base64") body = base64EncodeUtf8(renderSubscription(cfg, user, server));
      else if (format === "clash") { body = renderClashSubscription(cfg, user); contentType = "text/yaml; charset=utf-8"; }
      else if (format === "singbox") { body = renderSingboxSubscription(cfg, user); contentType = "application/json; charset=utf-8"; }
      else return errorResponse(request, env, 400, "format must be plain, base64, clash or singbox");
      return new Response(body, {
        status: 200,
        headers: { "Content-Type": contentType, ...corsHeaders(request, env) },
      });
    }

    // ---- admin API (optionally behind the hidden ADMIN_PATH prefix) ----
    const routePath = stripAdminPath(path, env.ADMIN_PATH);
    if (routePath !== null && routePath.startsWith("/api/")) {
      requireAdmin(request, env);
      const store = kv(env);

      if (routePath === "/api/stats" && method === "GET") {
        const users = await listUsers(store);
        return jsonResponse(request, env, computeStats(users));
      }

      if (routePath === "/api/users" && method === "GET") {
        const users = await listUsers(store);
        return jsonResponse(request, env, { users: users.map(publicUser) });
      }

      if (routePath === "/api/users" && method === "POST") {
        const body = await readJson(request);
        const { errors, value } = validateUserInput(body);
        if (errors.length) return errorResponse(request, env, 400, errors.join("; "));
        const user = await saveUser(store, newUser(value));
        return jsonResponse(request, env, { user: publicUser(user) }, 201);
      }

      // ---- personal-server registry: GET /api/servers, POST, DELETE ----
      // Only sanitized records live here — validateServerInput rejects
      // any credential field, so a password can never reach KV.
      if (routePath === "/api/servers" && method === "GET") {
        const servers = await listServers(store);
        return jsonResponse(request, env, { servers });
      }
      if (routePath === "/api/servers" && method === "POST") {
        const body = await readJson(request);
        const { errors, value } = validateServerInput(body);
        if (errors.length) return errorResponse(request, env, 400, errors.join("; "));
        const server = await saveServer(store, newServer(value));
        return jsonResponse(request, env, { server }, 201);
      }
      const serverMatch = routePath.match(/^\/api\/servers\/([^/]+)$/);
      if (serverMatch) {
        const sid = decodeURIComponent(serverMatch[1]);
        if (method === "GET") {
          const server = await getServer(store, sid);
          if (!server) return errorResponse(request, env, 404, "server not found");
          return jsonResponse(request, env, { server });
        }
        if (method === "DELETE") {
          const server = await getServer(store, sid);
          if (!server) return errorResponse(request, env, 404, "server not found");
          await deleteServer(store, sid);
          return jsonResponse(request, env, { deleted: true, id: sid });
        }
        if (method === "PATCH") {
          const server = await getServer(store, sid);
          if (!server) return errorResponse(request, env, 404, "server not found");
          const body = await readJson(request);
          const { errors, value } = validateServerInput({ ...server, ...body });
          if (errors.length) return errorResponse(request, env, 400, errors.join("; "));
          const updated = { ...server, ...value, id: server.id };
          await saveServer(store, updated);
          return jsonResponse(request, env, { server: updated });
        }
      }

      const userMatch = routePath.match(/^\/api\/users\/([^/]+)(\/reset)?$/);
      if (userMatch) {
        const id = decodeURIComponent(userMatch[1]);
        const isReset = Boolean(userMatch[2]);

        if (isReset && method === "POST") {
          const old = await getUser(store, id);
          if (!old) return errorResponse(request, env, 404, "user not found");
          // Rotate the credential AND the uuid: the old subscription link
          // stops working, which is the point of a reset.
          const fresh = newUser({ name: old.name, protocol: old.protocol, quotaGB: old.quotaGB, expiry: old.expiry, note: old.note });
          fresh.usedBytes = old.usedBytes;
          fresh.createdAt = old.createdAt;
          await deleteUser(store, old.id);
          await saveUser(store, fresh);
          return jsonResponse(request, env, { user: publicUser(fresh) });
        }

        if (method === "GET") {
          const user = await getUser(store, id);
          if (!user) return errorResponse(request, env, 404, "user not found");
          return jsonResponse(request, env, { user: publicUser(user) });
        }

        if (method === "PATCH") {
          const user = await getUser(store, id);
          if (!user) return errorResponse(request, env, 404, "user not found");
          const body = await readJson(request);
          const { errors, value } = validateUserInput(body, { partial: true });
          if (errors.length) return errorResponse(request, env, 400, errors.join("; "));
          const updated = { ...user, ...value };
          await saveUser(store, updated);
          return jsonResponse(request, env, { user: publicUser(updated) });
        }

        if (method === "DELETE") {
          const user = await getUser(store, id);
          if (!user) return errorResponse(request, env, 404, "user not found");
          await deleteUser(store, id);
          return jsonResponse(request, env, { deleted: true, id });
        }
      }

      return errorResponse(request, env, 404, "unknown api route");
    }

    // ---- panel UI: Workers Static Assets (dist/) ----
    // Every path that is not /health, /api/*, /sub/* or a WebSocket
    // tunnel upgrade is a panel file: GET / serves dist/index.html,
    // /styles.css, /app.js, /lib/*, /vendor/*, /assets/* come from
    // the same directory. env.ASSETS only exists when wrangler.toml
    // [assets] is configured and the deploy uploaded dist/ — without
    // it (e.g. worker.js pasted into the dashboard editor alone) the
    // panel is not served and this answers 404 instead of crashing,
    // while the API and tunnel above keep working. Non-GET/HEAD
    // methods never read assets.
    if (env.ASSETS && typeof env.ASSETS.fetch === "function") {
      if (method === "GET" || method === "HEAD") {
        return env.ASSETS.fetch(request);
      }
      return errorResponse(request, env, 404, "not found");
    }
    return errorResponse(request, env, 404, "panel not hosted on this Worker — deploy with Static Assets (wrangler.toml [assets]) or host the panel separately");
  } catch (err) {
    const status = err && Number.isInteger(err.status) ? err.status : 500;
    const message = status === 500 ? "internal error" : err.message || "error";
    return errorResponse(request, env, status, message);
  }
}

export default {
  async fetch(request, env, ctx) {
    return handleRequest(request, env, ctx);
  },
};
