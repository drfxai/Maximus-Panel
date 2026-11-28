/* Maximus Panel — browser app (classic script, no build-time bundling).
 *
 * Depends on: vendor/qrcode.min.js (qrcode-generator), lib/x25519.js,
 * lib/i18n.js, lib/core.js. Pure logic lives in MaximusCore; X25519 in
 * MaximusX25519; translations in MaximusI18n (English default).
 * All state that is safe to keep (users, connection settings, routing,
 * lab log) is persisted in localStorage on this device only. A WARP
 * private key is NEVER persisted — it lives only until the page closes.
 */
(function () {
  "use strict";
  var C = window.MaximusCore;
  var X = window.MaximusX25519;
  var I18n = window.MaximusI18n;
  if (!C || !X || !I18n) { document.addEventListener("DOMContentLoaded", function () {
    var t = document.getElementById("toast");
    if (t) { t.textContent = (window.MaximusI18n && window.MaximusI18n.t("toast.libsFailed")) || "Panel libraries failed to load — refresh the page"; t.classList.add("show"); }
  }); return; }

  /* ---------------- state ---------------- */
  var PAGES = [
    ["dash", "nav.dash", "I"], ["sub", "nav.sub", "II"], ["users", "nav.users", "III"], ["warp", "nav.warp", "IV"],
    ["connect", "nav.connect", "V"], ["lab", "nav.lab", "VI"], ["route", "nav.route", "VII"], ["secure", "nav.secure", "VIII"],
    ["servers", "nav.servers", "IX"]
  ];
  var ICONS = {
    dash: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 21h18M5 21V10m4 11V10m6 11V10m4 11V10M3 10l9-6 9 6z"/></svg>',
    sub: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 3h9l4 4v14H6zM9 12h7M9 16h7M9 8h3"/></svg>',
    users: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/><path d="M9.5 12l2 2 3.5-4"/></svg>',
    warp: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M14 4l6 6-9 9H5v-6zM12 6l6 6M5 21h14"/></svg>',
    connect: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8 7.5 16 16M6 9v6a3 3 0 0 0 3 3h3"/></svg>',
    lab: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M10 3h4M10 3v6l-5 9a2.4 2.4 0 0 0 2 3.6h10a2.4 2.4 0 0 0 2-3.6l-5-9V3M8 15h8"/></svg>',
    route: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="5" cy="19" r="2.2"/><circle cx="19" cy="5" r="2.2"/><path d="M7 19h7a4 4 0 0 0 0-8H9a4 4 0 0 1 0-8"/></svg>',
    secure: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14.5v2"/></svg>',
    servers: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><path d="M7 7h.01M7 17h.01M11 7h6M11 17h6"/></svg>'
  };
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0, v = c === "x" ? r : (r & 0x3 | 0x8); return v.toString(16); });
  }
  var esc = C.esc;

  /* ---------------- i18n ----------------
     English is the default; the stored choice (localStorage key
     "maximus-panel-lang", owned by MaximusI18n) wins on load.
     t(key, vars) looks up the current language; fmt(n) formats a
     number in the current language's locale. */
  function lang() { return I18n.getLang(); }
  function t(key, vars) { return I18n.t(key, vars); }
  function fmt(n) { return C.faNum(n, I18n.localeFor(lang())); }

  // Sample legion shown on first run only (before anything is saved).
  var state = {
    cfg: { domain: "maximus.drfx.online", port: 443, path: "sub-legion", worker: "", adminPath: "" },
    users: [
      { id: uuid(), name: "ماکسیموس", proto: "vless", quota: 100, used: 37.5, days: 24, active: true },
      { id: uuid(), name: "اسپارتاکوس", proto: "trojan", quota: 50, used: 49.1, days: 3, active: true },
      { id: uuid(), name: "کریکسوس", proto: "vless", quota: 200, used: 82.4, days: 61, active: true },
      { id: uuid(), name: "گانیکوس", proto: "trojan", quota: 30, used: 30, days: 0, active: false }
    ],
    warp: null,
    lab: [],
    route: null,
    subUser: 0,
    // Personal servers: SANITIZED records only — host, ports, protocols,
    // REALITY public key. A password / SSH key is NEVER stored here.
    servers: []
  };

  /* ---------------- local persistence (device only, no server) ---------------- */
  var STORE_KEY = "maximus-panel-v1";
  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        version: 1, cfg: state.cfg, users: state.users, route: state.route, lab: state.lab,
        // Servers are re-sanitized on save, so a credential can never
        // sneak into localStorage through any code path.
        servers: state.servers.map(function (s) { return C.sanitizeServer(s, uuid); }).filter(Boolean)
      }));
    } catch (e) { /* storage full / private mode: panel still works in memory */ }
  }
  function loadStored() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return null;
      return C.validateBackup(JSON.parse(raw), uuid);
    } catch (e) { return null; }
  }
  var stored = loadStored();
  if (stored) {
    state.users = stored.users;
    state.cfg = stored.cfg;
    state.route = stored.route;
    state.lab = stored.lab || [];
    state.servers = stored.servers || [];
  }

  /* ---------------- backend (Cloudflare Worker) ----------------
     cfg.worker is the Worker URL — the management + subscription
     server AND the tunnel (its *.workers.dev host by default). The
     admin token lives in its own localStorage key; it is never part
     of backups or the saved state.
     The Domain field (state.cfg.domain) is the TUNNEL address and is
     sent to the Worker as ?domain=... so generated links use it: a
     custom domain routed to this Worker, or a ProxyIP (clean
     Cloudflare IP) when workers.dev is filtered. When it still holds
     the placeholder value, no ?domain= is sent and the Worker uses
     its own host (or its PROXYIP env var). When no Worker URL is set,
     the panel works exactly as before in local-only mode. */
  var BACKEND_TOKEN_KEY = "maximus-panel-backend-token";
  var backendToken = "";
  try { backendToken = localStorage.getItem(BACKEND_TOKEN_KEY) || ""; } catch (e) {}
  var backend = { connected: false, error: null, syncing: false };
  // Ids the Worker has confirmed this session. A user NOT in this map
  // exists only on this device (localStorage) — the server does not
  // know its UUID, so its config can never connect. This is the trap
  // that bit user "X": the panel showed a copy button for a user that
  // was never saved on the backend.
  var serverUserIds = {};
  function isLocalOnlyUser(u) { return !serverUserIds[u.id]; }
  function backendBase() { return (state.cfg.worker || "").trim().replace(/\/+$/, ""); }
  function backendApiBase() {
    var prefix = (state.cfg.adminPath || "").trim().replace(/^\/+|\/+$/g, "");
    return backendBase() + (prefix ? "/" + prefix : "");
  }
  function backendHeaders() { return { "Content-Type": "application/json", "Authorization": "Bearer " + backendToken }; }
  function backendSubUrl(u) {
    // The placeholder is "no override": let the Worker derive its own
    // host (or PROXYIP) instead of baking a fake domain into links.
    if (!state.cfg.domain || state.cfg.domain === "maximus.drfx.online") {
      return backendBase() + "/sub/" + encodeURIComponent(u.id);
    }
    return backendBase() + "/sub/" + encodeURIComponent(u.id) + "?domain=" + encodeURIComponent(state.cfg.domain);
  }
  function currentSubUrl(u) { return backend.connected ? backendSubUrl(u) : C.subUrl(state.cfg, u); }
  function renderBackendState() {
    var el = $("backendState"); if (!el) return;
    if (!backendBase()) { el.textContent = t("backend.local"); return; }
    if (backend.syncing) { el.textContent = t("backend.connecting"); return; }
    if (backend.connected) { el.textContent = t("backend.connected"); return; }
    el.textContent = t("backend.unavailable", { error: backend.error ? " — " + backend.error : "" });
  }
  async function backendApi(path, opts) {
    var res = await fetch(backendApiBase() + path, opts || {});
    var data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) throw new Error((data && data.error) || ("HTTP " + res.status));
    return data;
  }
  function backendUserToLocal(u) {
    var days = 3650; // expiry null = never expires
    if (u.expiry) days = Math.max(0, Math.ceil((Date.parse(u.expiry) - Date.now()) / 86400000));
    var quotaGB = Number(u.quotaGB) || 0;
    var overQuota = quotaGB > 0 && (Number(u.usedBytes) || 0) >= quotaGB * 1e9;
    return {
      id: u.id, name: u.name, proto: u.protocol === "trojan" ? "trojan" : "vless",
      quota: quotaGB, used: Math.round(((Number(u.usedBytes) || 0) / 1e9) * 10) / 10,
      days: days, active: u.enabled !== false && !(u.expiry && Date.parse(u.expiry) <= Date.now()) && !overQuota
    };
  }
  async function syncFromBackend(announce) {
    if (!backendBase()) { backend.connected = false; backend.error = null; renderBackendState(); return false; }
    if (!backendToken) { backend.connected = false; backend.error = t("backend.noToken"); renderBackendState(); return false; }
    backend.syncing = true; renderBackendState();
    try {
      var data = await backendApi("/api/users", { headers: backendHeaders() });
      state.users = (data.users || []).map(backendUserToLocal);
      serverUserIds = {};
      (data.users || []).forEach(function (u) { serverUserIds[u.id] = true; });
      if (state.subUser >= state.users.length) state.subUser = Math.max(0, state.users.length - 1);
      backend.connected = true; backend.error = null;
      await syncServersWithBackend();
      renderAll();
      if (announce) toast(t("toast.backendConnected"));
      return true;
    } catch (e) {
      backend.connected = false; backend.error = e.message || t("backend.genericError");
      if (announce) toast(t("toast.backendFailed", { error: backend.error }));
      return false;
    } finally { backend.syncing = false; renderBackendState(); }
  }

  /* Same-origin detection: when this panel is served BY the Worker
     itself (Workers Static Assets), the page's own origin IS the
     backend — no manual Worker URL needed. Probe GET <origin>/health
     and adopt the origin only if it answers as this Worker
     (service "maximus-panel-worker"). Any failure — file://, another
     host (GitHub Pages, localhost), no network — is silent and the
     panel stays local-only. The admin token is still entered once
     by hand and kept in sessionStorage. */
  function detectSameOriginBackend() {
    if (state.cfg.worker) return Promise.resolve(false);
    try {
      if (!window.location || window.location.protocol === "file:" || typeof fetch !== "function") return Promise.resolve(false);
      var origin = window.location.origin;
      if (!origin || origin === "null") return Promise.resolve(false);
      return fetch(origin + "/health", { method: "GET" }).then(function (res) {
        if (!res || !res.ok) return false;
        return res.json().then(function (data) {
          if (data && data.service === "maximus-panel-worker") {
            state.cfg.worker = origin; save(); renderCfg();
            return true;
          }
          return false;
        });
      }).catch(function () { return false; });
    } catch (e) { return Promise.resolve(false); }
  }

  /* ---------------- theme: system / light / dark ---------------- */
  var THEME_KEY = "maximus-panel-theme";
  var themeMode = "system";
  try { themeMode = localStorage.getItem(THEME_KEY) || "system"; } catch (e) {}
  if (themeMode !== "light" && themeMode !== "dark") themeMode = "system";
  function effectiveTheme() {
    if (themeMode !== "system") return themeMode;
    return (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light";
  }
  function applyTheme() {
    var root = document.documentElement;
    if (themeMode === "dark") root.setAttribute("data-theme", "dark");
    else if (themeMode === "light") root.setAttribute("data-theme", "light");
    else root.removeAttribute("data-theme");
    var btn = $("themeToggle");
    if (btn) {
      var eff = effectiveTheme();
      btn.textContent = (eff === "dark" ? "☀️" : "🌙") + " " + t("theme.prefix") + " " + t("theme." + themeMode);
    }
    try { localStorage.setItem(THEME_KEY, themeMode); } catch (e) {}
  }
  if (window.matchMedia) {
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
  }

  /* ---------------- helpers ---------------- */
  var $ = function (id) { return document.getElementById(id); };
  var toastTimer = null;
  function toast(msg) {
    var t = $("toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove("show"); }, 2600);
  }
  function copyText(txt, msg) {
    function done() { toast(msg || t("toast.copied")); }
    if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(txt).then(done, function () { fallback(); }); }
    else fallback();
    function fallback() {
      var ta = document.createElement("textarea"); ta.value = txt; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); done(); } catch (e) { toast(t("toast.copyFailed")); }
      document.body.removeChild(ta);
    }
  }
  function download(name, text, type) {
    var blob = new Blob([text], { type: type || "text/plain;charset=utf-8" });
    var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 400);
  }
  function syncDD(sel) { if (sel && sel._ddSync) sel._ddSync(); }

  /* ---------------- navigation ---------------- */
  var nav = $("mainNav");
  var currentPage = "dash";
  function buildNav() {
    nav.innerHTML = "";
    PAGES.forEach(function (p) {
      var b = document.createElement("button");
      b.innerHTML = ICONS[p[0]] + "<span>" + esc(t(p[1])) + "</span>" + '<span class="rn">' + p[2] + "</span>";
      b.setAttribute("data-nav", p[0]);
      if (p[0] === currentPage) b.classList.add("active");
      b.addEventListener("click", function () { showPage(p[0]); });
      nav.appendChild(b);
    });
  }
  function showPage(key) {
    currentPage = key;
    document.querySelectorAll("section.page").forEach(function (s) { s.classList.toggle("on", s.getAttribute("data-page") === key); });
    nav.querySelectorAll("button").forEach(function (b) { b.classList.toggle("active", b.getAttribute("data-nav") === key); });
    window.scrollTo({ top: 0 });
    if (key === "secure") renderAdvice();
  }
  document.querySelectorAll("[data-goto]").forEach(function (b) {
    b.addEventListener("click", function () { showPage(b.getAttribute("data-goto")); });
  });
  $("themeToggle").addEventListener("click", function () {
    themeMode = themeMode === "system" ? "dark" : themeMode === "dark" ? "light" : "system";
    applyTheme();
    toast(t("toast.theme", { mode: t("theme." + themeMode) }));
  });

  /* ---------------- language ----------------
     Re-renders every visible string in the new language, in place:
     static HTML via data-i18n attributes, dynamic views via their
     render functions. Sets <html lang> and dir (rtl only for fa).
     The choice persists in localStorage (key owned by MaximusI18n)
     and defaults to English on first load. */
  function applyI18n() {
    var root = document.documentElement;
    root.setAttribute("lang", lang());
    root.setAttribute("dir", I18n.dirFor(lang()));
    document.querySelectorAll("[data-i18n]").forEach(function (el) { el.textContent = t(el.getAttribute("data-i18n")); });
    document.querySelectorAll("[data-i18n-html]").forEach(function (el) { el.innerHTML = t(el.getAttribute("data-i18n-html")); });
    document.querySelectorAll("[data-i18n-ph]").forEach(function (el) { el.setAttribute("placeholder", t(el.getAttribute("data-i18n-ph"))); });
    document.querySelectorAll("[data-i18n-aria]").forEach(function (el) { el.setAttribute("aria-label", t(el.getAttribute("data-i18n-aria"))); });
    document.querySelectorAll("[data-i18n-alt]").forEach(function (el) { el.setAttribute("alt", t(el.getAttribute("data-i18n-alt"))); });
    document.querySelectorAll("#langSwitch button").forEach(function (b) {
      var on = b.getAttribute("data-lang") === lang();
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    buildNav();
    applyTheme();
    renderCfg();
    renderAll();
    renderLabLog();
    renderAdvice();
    if (!state.warp) {
      $("warpOut").textContent = t("warp.empty");
      $("dashWarpState").textContent = t("dash.warpNone");
    } else {
      $("warpOut").textContent = state.warp.conf;
      $("dashWarpState").textContent = t("warp.lastTunnel", { name: state.warp.name, mode: state.warp.mode });
      $("dlWarp").textContent = state.warp.format === "json" ? t("warp.dlJson") : t("warp.dlConf");
    }
    if (bridgeToken && !bridgeChecked) $("srvBridgeStatus").textContent = t("servers.bridgeTokenRestored");
    // Custom dropdown buttons carry their label's text as aria-label;
    // refresh it so screen readers hear the new language.
    document.querySelectorAll(".dd").forEach(function (wrap) {
      var sel = wrap.querySelector("select");
      var btn = wrap.querySelector(".dd-btn");
      if (!sel || !btn) return;
      var label = sel.id ? document.querySelector('label[for="' + sel.id + '"]') : null;
      if (label) btn.setAttribute("aria-label", label.textContent.trim());
      if (sel._ddSync) sel._ddSync();
    });
  }
  function setLang(l) {
    I18n.setLang(l);
    applyI18n();
  }
  document.querySelectorAll("#langSwitch button").forEach(function (b) {
    b.addEventListener("click", function () { setLang(b.getAttribute("data-lang")); });
  });

  /* ---------------- users ---------------- */
  // Node options: the Worker tunnel plus every registered personal
  // server. A server that is not ready yet is still listed (marked)
  // so a user can be assigned to it before the install finishes.
  function nodeOptions(u) {
    var cur = (u && u.node) || "worker";
    var html = '<option value="worker"' + (cur === "worker" ? " selected" : "") + ">" + t("users.nodeWorker") + "</option>";
    state.servers.forEach(function (s) {
      var v = "server:" + s.id;
      html += '<option value="' + v + '"' + (cur === v ? " selected" : "") + ">" + esc(s.name) + (s.status === "ready" ? "" : " " + t("servers.notInstalled")) + "</option>";
    });
    return html;
  }
  function renderNodeOptions() {
    var sel = $("nuNode");
    if (!sel) return;
    var cur = sel.value || "worker";
    sel.innerHTML = nodeOptions({ node: cur });
    syncDD(sel);
  }
  function setUserNode(i, node) {
    var u = state.users[i];
    if (!u) return;
    var resolved = C.resolveNode({ node: node }, state.servers);
    if (resolved.fallback && resolved.reason === "server-missing") { toast(t("toast.serverMissing")); node = "worker"; }
    u.node = node;
    if (backend.connected) {
      backendApi("/api/users/" + encodeURIComponent(u.id), { method: "PATCH", headers: backendHeaders(), body: JSON.stringify({ node: node }) })
        .then(function () { renderAll(); toast(t("toast.nodeChanged", { name: u.name })); })
        .catch(function (err) { toast(t("toast.backendError", { error: err.message })); renderAll(); });
    } else { renderAll(); toast(t("toast.nodeChanged", { name: u.name })); }
  }
  /* ---------------- relay test: a real connection check per user ----------------
     Opens a WebSocket to the tunnel as the user and pushes a generate_204
     request through it: 1 warm-up + 3 attempts. Reports how many answered
     and the best round-trip. VLESS only for now: Trojan would need
     SHA-224, which WebCrypto does not offer. */
  function relayEndpoint(u) {
    // The tunnel address: a real custom domain wins; a ProxyIP (an IP)
    // cannot be used by a browser WebSocket (no custom SNI), so the
    // Worker host is used instead; the placeholder means "Worker host".
    var host = "";
    if (state.cfg.domain && state.cfg.domain !== "maximus.drfx.online" && !C.isValidIp(state.cfg.domain)) host = state.cfg.domain;
    else if (backendBase()) host = backendBase().replace(/^https?:\/\//, "").split("/")[0].split(":")[0];
    else if (state.cfg.domain && state.cfg.domain !== "maximus.drfx.online") host = state.cfg.domain;
    if (!host) return null;
    return { wsUrl: "wss://" + host + "/" + encodeURIComponent(u.name) };
  }
  function relayAttempt(u, wsUrl, timeoutMs) {
    return new Promise(function (resolve) {
      var ws;
      try { ws = new WebSocket(wsUrl); } catch (e) { resolve({ ok: false, error: "ws" }); return; }
      ws.binaryType = "arraybuffer";
      var started = performance.now();
      var buf = new Uint8Array(0);
      var done = false;
      var timer = setTimeout(function () { finish({ ok: false, error: "timeout" }); }, timeoutMs);
      function finish(r) { if (done) return; done = true; clearTimeout(timer); try { ws.close(); } catch (e) {} resolve(r); }
      ws.onopen = function () {
        var req = C.buildRelayRequest(u.id);
        if (!req) { finish({ ok: false, error: "bad-uuid" }); return; }
        try { ws.send(req); } catch (e) { finish({ ok: false, error: "ws" }); }
      };
      ws.onmessage = function (ev) {
        var chunk = new Uint8Array(ev.data);
        var next = new Uint8Array(buf.length + chunk.length);
        next.set(buf, 0); next.set(chunk, buf.length); buf = next;
        var parsed = C.parseRelayResponse(buf);
        if (!parsed) return;
        if (parsed.error) { finish({ ok: false, error: "bad-response" }); return; }
        finish({ ok: true, status: parsed.status, ms: Math.round(performance.now() - started) });
      };
      ws.onerror = function () { finish({ ok: false, error: "ws" }); };
      ws.onclose = function () { finish({ ok: false, error: "closed" }); };
    });
  }
  async function runRelayTest(u, btn, resEl) {
    btn.disabled = true;
    resEl.textContent = t("users.relayTesting");
    var ep = relayEndpoint(u);
    if (!ep) { resEl.textContent = t("users.relayNoTarget"); btn.disabled = false; return; }
    await relayAttempt(u, ep.wsUrl, 8000); // warm-up: shakes out the first-connection cost
    var okCount = 0, best = null;
    for (var i = 0; i < 3; i++) {
      var r = await relayAttempt(u, ep.wsUrl, 8000);
      if (r.ok) { okCount++; if (best === null || r.ms < best) best = r.ms; }
    }
    resEl.textContent = okCount > 0 ? t("users.relayOk", { ok: okCount, ms: best }) : t("users.relayFail");
    btn.disabled = false;
  }
  function renderUsers() {
    var q = ($("userSearch").value || "").trim();
    var tb = $("usersBody"); tb.innerHTML = "";
    var shown = 0;
    state.users.forEach(function (u, i) {
      if (q && u.name.indexOf(q) === -1) return;
      shown++;
      var pct = u.quota ? Math.min(100, Math.round(u.used / u.quota * 100)) : 0;
      var localOnly = isLocalOnlyUser(u);
      // Relay test is VLESS only: Trojan would need SHA-224, which
      // WebCrypto does not offer — so no test button for Trojan users.
      var relayDisabled = localOnly || u.proto === "trojan";
      var relayTitle = localOnly ? t("users.localOnlyHint") : (u.proto === "trojan" ? t("users.relayVlessOnly") : t("users.relayTitle"));
      var tr = document.createElement("tr");
      tr.innerHTML =
        '<td class="cell-main"><b>' + esc(u.name) + '</b>' + (localOnly ? '<br><span class="pill warn" title="' + esc(t("users.localOnlyHint")) + '">' + t("users.localOnly") + '</span>' : '') + '<br><span class="hint mono ltr" style="font-size:11.5px">' + u.id.slice(0, 13) + '…</span></td>' +
        '<td data-label="' + t("users.th.proto") + '"><span class="pill ' + (u.proto === "vless" ? "ok" : "warn") + '">' + u.proto.toUpperCase() + "</span></td>" +
        '<td data-label="' + t("users.th.usage") + '"><div style="min-width:130px"><div class="bar"><i style="width:' + pct + '%"></i></div><span class="hint">' + t("users.usage", { used: fmt(u.used), quota: fmt(u.quota) }) + "</span></div></td>" +
        '<td data-label="' + t("users.th.days") + '">' + (u.days > 0 ? t("users.daysLeft", { n: fmt(u.days) }) : '<span class="pill off">' + t("users.expired") + "</span>") + "</td>" +
        '<td data-label="' + t("users.th.status") + '"><button class="switch" role="switch" aria-checked="' + u.active + '" aria-label="' + esc(t("users.toggleAria", { name: u.name })) + '" data-act="toggle" data-i="' + i + '"></button></td>' +
        '<td data-label="' + t("users.th.node") + '"><select class="nodeSel" data-i="' + i + '" aria-label="' + esc(t("users.nodeAria", { name: u.name })) + '">' + nodeOptions(u) + "</select></td>" +
        '<td data-label="' + t("users.th.ops") + '"><div class="acts">' +
        '<button class="iconbtn" title="' + esc(localOnly ? t("users.localOnlyHint") : t("users.copyTitle")) + '" data-act="copy" data-i="' + i + '"' + (localOnly ? ' disabled' : '') + '><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg></button>' +
        '<button class="iconbtn" title="' + esc(localOnly ? t("users.localOnlyHint") : t("users.subTitle")) + '" data-act="sub" data-i="' + i + '"' + (localOnly ? ' disabled' : '') + '><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16"/></svg></button>' +
        '<button class="iconbtn" title="' + esc(relayTitle) + '" data-act="relay" data-i="' + i + '"' + (relayDisabled ? ' disabled' : '') + '><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg></button>' +
        '<button class="iconbtn" title="' + esc(t("users.delTitle")) + '" data-act="del" data-i="' + i + '"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M9 7V5h6v2m-8 0 1 13h8l1-13"/></svg></button>' +
        "</div>" + '<span class="hint mono relayRes" style="font-size:11.5px"></span></td>';
      tb.appendChild(tr);
    });
    $("usersEmpty").hidden = shown > 0;
    tb.querySelectorAll("select.nodeSel").forEach(function (sel) {
      enhanceSelect(sel);
      sel.addEventListener("change", function () { setUserNode(Number(sel.getAttribute("data-i")), sel.value); });
    });
    tb.querySelectorAll("button[data-act]").forEach(function (b) {
      b.addEventListener("click", function () {
        var i = Number(b.getAttribute("data-i")), act = b.getAttribute("data-act"), u = state.users[i];
        if (!u) return;
        if (act === "toggle") {
          if (backend.connected) {
            var next = !u.active;
            backendApi("/api/users/" + encodeURIComponent(u.id), { method: "PATCH", headers: backendHeaders(), body: JSON.stringify({ enabled: next }) })
              .then(function () { return syncFromBackend(); })
              .then(function () { toast(next ? t("toast.backToField") : t("toast.leftField")); })
              .catch(function (err) { toast(t("toast.backendError", { error: err.message })); });
          } else { u.active = !u.active; renderAll(); toast(u.active ? t("toast.backToField") : t("toast.leftField")); }
        }
        if (act === "copy") { copyText(currentUserLinks(u).vless, t("toast.configCopied", { name: u.name })); }
        if (act === "sub") { state.subUser = i; renderSub(); showPage("sub"); }
        if (act === "relay") { runRelayTest(u, b, b.closest("tr").querySelector(".relayRes")); }
        if (act === "del") {
          if (backend.connected) {
            backendApi("/api/users/" + encodeURIComponent(u.id), { method: "DELETE", headers: backendHeaders() })
              .then(function () { return syncFromBackend(); })
              .then(function () { toast(t("toast.userDeleted")); })
              .catch(function (err) { toast(t("toast.backendError", { error: err.message })); });
            return;
          }
          state.users.splice(i, 1);
          if (i < state.subUser) state.subUser--;
          if (state.subUser >= state.users.length) state.subUser = Math.max(0, state.users.length - 1);
          renderAll(); toast(t("toast.userDeleted"));
        }
      });
    });
    renderStats(); renderDashUsers(); renderSubSel();
  }
  function renderStats() {
    var s = C.computeStats(state.users);
    $("stUsers").textContent = fmt(s.total);
    $("stActive").textContent = fmt(s.active);
    $("stTraffic").textContent = fmt(s.used) + " GB";
    $("stDays").textContent = fmt(s.avgDays);
  }
  function renderDashUsers() {
    var box = $("dashUsers");
    if (!state.users.length) { box.innerHTML = '<p class="empty">' + t("dash.noUsers") + "</p>"; return; }
    var html = '<div class="tblwrap"><table><thead><tr><th>" + t("dash.th.user") + "</th><th>" + t("dash.th.proto") + "</th><th>" + t("dash.th.usage") + "</th><th>" + t("dash.th.status") + "</th></tr></thead><tbody>';
    state.users.slice(0, 4).forEach(function (u) {
      html += "<tr><td class='cell-main'><b>" + esc(u.name) + "</b></td><td data-label='" + t("dash.th.proto") + "'>" + u.proto.toUpperCase() +
        "</td><td data-label='" + t("dash.th.usage") + "'>" + fmt(u.used) + " / " + fmt(u.quota) + " GB</td><td data-label='" + t("dash.th.status") + "'>" +
        (u.active ? '<span class="pill ok">' + t("dash.inField") + "</span>" : '<span class="pill off">' + t("dash.away") + "</span>") + "</td></tr>";
    });
    box.innerHTML = html + "</tbody></table></div>";
  }
  $("addUserForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var name = $("nuName").value.trim();
    if (!name) { toast(t("toast.enterName")); return; }
    if (backend.connected) {
      var days = Number($("nuDays").value) || 0;
      var expiry = days > 0 ? new Date(Date.now() + days * 86400000).toISOString() : null;
      backendApi("/api/users", { method: "POST", headers: backendHeaders(), body: JSON.stringify({ name: name, protocol: $("nuProto").value, quotaGB: Number($("nuQuota").value) || 0, expiry: expiry, node: $("nuNode").value || "worker" }) })
        .then(function () { $("nuName").value = ""; return syncFromBackend(); })
        .then(function () { toast(t("toast.userJoined", { name: name })); })
        .catch(function (err) { toast(t("toast.backendError", { error: err.message })); });
      return;
    }
    var nu = C.sanitizeUser({
      id: uuid(), name: name, proto: $("nuProto").value,
      quota: Number($("nuQuota").value), used: 0,
      days: Number($("nuDays").value), active: true,
      node: $("nuNode").value || "worker"
    }, uuid);
    if (!nu) return;
    state.users.push(nu);
    state.subUser = state.users.length - 1; // the new gladiator becomes the selected one
    $("nuName").value = "";
    renderAll(); toast(t("toast.userJoined", { name: name }));
  });
  $("userSearch").addEventListener("input", renderUsers);

  /* ---------------- subscription ---------------- */
  function renderSubSel() {
    var sel = $("subUserSel");
    sel.innerHTML = "";
    state.users.forEach(function (u, i) {
      var o = document.createElement("option"); o.value = i; o.textContent = u.name + " — " + u.proto.toUpperCase();
      sel.appendChild(o);
    });
    // FIX (was: kept the previous dropdown value, ignoring state.subUser,
    // so "view subscription" for another gladiator showed the old one).
    if (state.users.length) {
      state.subUser = Math.min(Math.max(0, state.subUser), state.users.length - 1);
      sel.value = String(state.subUser);
    }
    syncDD(sel);
  }
  function drawQr(canvas, text) {
    try {
      if (typeof qrcode !== "function") return false;
      var qr = qrcode(0, "M");
      qr.addData(text, "Byte");
      qr.make();
      var n = qr.getModuleCount(), size = 176, quiet = 2, total = n + quiet * 2;
      var cell = size / total;
      var ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = "#000";
      for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) {
        if (qr.isDark(r, c)) ctx.fillRect(Math.floor((c + quiet) * cell), Math.floor((r + quiet) * cell), Math.ceil(cell), Math.ceil(cell));
      }
      return true;
    } catch (e) { return false; }
  }
  // The link a user actually connects with depends on their node:
  // Worker tunnel -> the panel/Worker link; personal server -> the
  // server's own links (VLESS/Trojan, plus REALITY/Hysteria2 lines).
  function currentUserLinks(u) {
    var resolved = C.resolveNode(u, state.servers);
    if (resolved.kind === "server") {
      var links = C.buildServerLinks(resolved.server, u);
      var extra = [links.reality, links.hysteria2].filter(Boolean).join("\n");
      return {
        sub: t("sub.serverDirect", { name: resolved.server.name }) + (resolved.degraded ? t("sub.serverNotReady") : ""),
        vless: links.vless, trojan: links.trojan + (extra ? "\n" + extra : ""),
        qrText: links.vless
      };
    }
    return { sub: currentSubUrl(u), vless: C.vlessLink(state.cfg, u), trojan: C.trojanLink(state.cfg, u), qrText: currentSubUrl(u) };
  }
  function renderSub() {
    renderSubSel();
    var u = state.users[state.subUser];
    var box = $("subUrl");
    var cv = $("qrCanvas");
    var localWarn = $("subLocalWarn");
    if (!u) {
      // FIX (was: the previous user's QR stayed on screen with no user).
      box.textContent = "—"; $("vlessLink").textContent = "—"; $("trojanLink").textContent = "—";
      cv.style.display = "none";
      var fb = $("qrFallback"); fb.hidden = false; fb.textContent = t("sub.noUser");
      if (localWarn) localWarn.hidden = true;
      return;
    }
    if (localWarn) {
      localWarn.hidden = !isLocalOnlyUser(u);
      if (isLocalOnlyUser(u)) localWarn.textContent = t("users.localOnlyWarn");
    }
    $("copySub").disabled = isLocalOnlyUser(u);
    $("copyVless").disabled = isLocalOnlyUser(u);
    $("copyTrojan").disabled = isLocalOnlyUser(u);
    $("subUserSel").value = String(state.subUser);
    syncDD($("subUserSel"));
    var links = currentUserLinks(u);
    box.textContent = links.sub;
    $("vlessLink").textContent = links.vless;
    $("trojanLink").textContent = links.trojan;
    if (drawQr(cv, links.qrText)) {
      $("qrFallback").hidden = true; cv.style.display = "";
    } else {
      cv.style.display = "none";
      var fb2 = $("qrFallback"); fb2.hidden = false; fb2.textContent = t("sub.qrFallback");
    }
  }
  $("subUserSel").addEventListener("change", function () { state.subUser = Number(this.value); renderSub(); });
  $("copySub").addEventListener("click", function () { var u = state.users[state.subUser]; if (u) copyText(currentUserLinks(u).sub, t("toast.subCopied")); });
  $("copyVless").addEventListener("click", function () { var u = state.users[state.subUser]; if (u) copyText(currentUserLinks(u).vless, t("toast.vlessCopied")); });
  $("copyTrojan").addEventListener("click", function () { var u = state.users[state.subUser]; if (u) copyText(currentUserLinks(u).trojan, t("toast.trojanCopied")); });

  /* ---------------- WARP workshop ---------------- */
  $("genWarp").addEventListener("click", function () {
    var mode = $("warpMode").value, name = $("warpName").value.trim() || "legion-warp", mtu = Number($("warpMtu").value) || 1280;
    var kp;
    try { kp = X.generateKeypair(); }
    catch (e) { toast(t("toast.keyFailed")); return; }
    var built = C.buildWarpConfig({ mode: mode, name: name, mtu: mtu, privateKeyB64: kp.privateKeyB64, publicKeyB64: kp.publicKeyB64 });
    state.warp = { mode: mode, name: C.sanitizeFilename(name), conf: built.text, format: built.format, filename: built.filename };
    $("warpOut").textContent = built.text;
    $("copyWarp").disabled = false; $("dlWarp").disabled = false;
    $("dlWarp").textContent = built.format === "json" ? t("warp.dlJson") : t("warp.dlConf");
    $("dashWarpState").textContent = t("warp.lastTunnel", { name: name, mode: mode });
    toast(t("toast.warpMade"));
  });
  $("copyWarp").addEventListener("click", function () { if (state.warp) copyText(state.warp.conf, t("toast.warpCopied")); });
  $("dlWarp").addEventListener("click", function () {
    if (state.warp) { download(state.warp.filename, state.warp.conf, state.warp.format === "json" ? "application/json" : "text/plain;charset=utf-8"); toast(t("toast.warpDownloaded")); }
  });

  /* ---------------- panel connection ---------------- */
  function renderCfg() {
    $("cfgDomain").value = state.cfg.domain; $("cfgPort").value = state.cfg.port;
    $("cfgPath").value = state.cfg.path; $("cfgWorker").value = state.cfg.worker;
    $("cfgBackendToken").value = backendToken;
    $("cfgAdminPath").value = state.cfg.adminPath || "";
    $("cfgBase").textContent = C.baseUrl(state.cfg) + "/" + state.cfg.path + "/…";
    renderBackendState();
  }
  $("applyCfg").addEventListener("click", function () {
    var d = C.normalizeDomain($("cfgDomain").value);
    if (!C.isValidDomain(d)) { toast(t("toast.domainInvalid")); return; }
    state.cfg.domain = d;
    state.cfg.port = C.clampInt($("cfgPort").value, 1, 65535, 443);
    state.cfg.path = $("cfgPath").value.trim().replace(/^\/+|\/+$/g, "") || "sub";
    state.cfg.worker = $("cfgWorker").value.trim().slice(0, 200);
    state.cfg.adminPath = $("cfgAdminPath").value.trim().replace(/^\/+|\/+$/g, "").slice(0, 64);
    backendToken = $("cfgBackendToken").value.trim();
    try { localStorage.setItem(BACKEND_TOKEN_KEY, backendToken); } catch (e) {}
    renderCfg(); renderSub(); save(); toast(t("toast.cfgApplied"));
    if (backendBase()) syncFromBackend();
  });
  $("testBackend").addEventListener("click", function () {
    if (!backendBase()) { toast(t("toast.enterWorker")); return; }
    syncFromBackend(true);
  });

  /* ---------------- network lab ---------------- */
  var RESOLVERS = [
    ["Cloudflare", "https://cloudflare-dns.com/dns-query"],
    ["Google", "https://dns.google/resolve"],
    ["Quad9", "https://dns.quad9.net/dns-query"] // FIX: was :5053/dns-query (wrong port, always failed)
  ];
  function renderLabLog() {
    var box = $("labLog");
    if (!state.lab.length) { box.innerHTML = '<p class="empty">' + t("lab.empty") + "</p>"; $("exportLab").disabled = true; return; }
    var html = '<div class="tblwrap"><table><thead><tr><th>" + t("lab.th.test") + "</th><th>" + t("lab.th.target") + "</th><th>" + t("lab.th.result") + "</th><th>" + t("lab.th.when") + "</th></tr></thead><tbody>';
    state.lab.slice().reverse().forEach(function (r) {
      html += "<tr><td class='cell-main'><b>" + esc(r.test) + "</b></td><td data-label='" + t("lab.th.target") + "'><span class='mono ltr' style='font-size:12.5px'>" + esc(r.target) + "</span></td><td data-label='" + t("lab.th.result") + "'>" + esc(r.result) + "</td><td data-label='" + t("lab.th.when") + "'>" + esc(r.when) + "</td></tr>";
    });
    box.innerHTML = html + "</tbody></table></div>";
    $("exportLab").disabled = false;
    save();
  }
  function logLab(test, target, result) {
    state.lab.push({ test: test, target: target, result: result, when: new Date().toLocaleTimeString(I18n.localeFor(lang())) });
    if (state.lab.length > 200) state.lab = state.lab.slice(-200);
    renderLabLog();
  }
  $("runDoh").addEventListener("click", function () {
    var name = $("dohName").value.trim() || "cloudflare.com";
    var btn = this; btn.disabled = true; btn.textContent = t("lab.runDohBusy");
    var box = $("dohResults"); box.innerHTML = "";
    var jobs = RESOLVERS.map(function (r) {
      var url = r[1] + "?name=" + encodeURIComponent(name) + "&type=A";
      var t0 = performance.now();
      var ctrl = new AbortController();
      var timer = setTimeout(function () { ctrl.abort(); }, 8000); // FIX: was no timeout — a hung resolver froze the button forever
      return fetch(url, { headers: { "accept": "application/dns-json" }, signal: ctrl.signal })
        .then(function (res) {
          if (!res.ok) throw new Error("HTTP " + res.status);
          return res.json();
        })
        .then(function (j) { return { name: r[0], ms: Math.round(performance.now() - t0), ok: true, ans: (j.Answer || []).length }; })
        .catch(function () { return { name: r[0], ms: null, ok: false, ans: 0 }; })
        .finally(function () { clearTimeout(timer); });
    });
    Promise.all(jobs).then(function (results) {
      var html = "";
      results.forEach(function (r) {
        html += '<p style="margin:0 0 6px">' + (r.ok ? '<span class="pill ok">' + t("lab.answered") + "</span>" : '<span class="pill off">' + t("lab.noAnswer") + "</span>") +
          " <b>" + r.name + "</b> " + (r.ok ? '<span class="hint">' + t("lab.records", { ms: fmt(r.ms), n: fmt(r.ans) }) + "</span>" : '<span class="hint">' + t("lab.netError") + "</span>") + "</p>";
        logLab("DoH · " + r.name, name, r.ok ? (r.ms + "ms · " + r.ans + " A") : t("lab.noAnswer"));
      });
      box.innerHTML = html;
    }).finally(function () { btn.disabled = false; btn.textContent = t("lab.runDoh"); });
  });
  $("runCidr").addEventListener("click", function () {
    var raw = $("cidrIn").value.trim();
    var parsed = C.parseCidr(raw);
    var box = $("cidrResults");
    if (parsed.error === "format") { box.innerHTML = '<p><span class="pill off">' + t("lab.cidrFormat") + '</span> <span class="hint">' + t("lab.cidrFormatHint") + "</span></p>"; return; }
    if (parsed.error === "ip") { box.innerHTML = '<p><span class="pill off">' + t("lab.cidrIp") + '</span> <span class="hint">' + t("lab.cidrIpHint") + "</span></p>"; return; }
    if (parsed.error === "prefix") { box.innerHTML = '<p><span class="pill off">' + t("lab.cidrPrefix") + '</span> <span class="hint">' + t("lab.cidrPrefixHint") + "</span></p>"; return; }
    var count = C.clampInt($("cidrCount").value, 1, 64, 8);
    var ips = C.sampleCidr(parsed, count);
    box.innerHTML = '<div class="linkbox">' + ips.join("\n") + "</div>" +
      '<div class="row" style="margin-top:10px; align-items:center"><button class="btn small" id="copyIps">' + t("lab.copyIps") + '</button><span class="hint">' + t("lab.cidrFrom", { range: esc(raw), size: fmt(parsed.size) }) + "</span></div>";
    $("copyIps").addEventListener("click", function () { copyText(ips.join("\n"), t("toast.ipsCopied")); });
    logLab(t("lab.cidrLogTest"), raw, t("lab.cidrLogResult", { n: count }));
  });
  $("exportLab").addEventListener("click", function () {
    download("maximus-lab-results.json", JSON.stringify(state.lab, null, 2), "application/json");
    toast(t("toast.labExported"));
  });
  $("clearLab").addEventListener("click", function () {
    state.lab = []; renderLabLog(); toast(t("toast.labCleared"));
  });

  /* ---------------- routing ---------------- */
  function buildRoute() {
    var built = C.buildRoute({
      dns: $("dnsSel").value, proxyIp: $("proxyIp").value,
      chainText: $("chainIn").value, baseUrl: C.baseUrl(state.cfg)
    });
    if (built.error === "proxyIp") { toast(t("toast.proxyInvalid")); return state.route; }
    state.route = built;
    $("routeOut").textContent = JSON.stringify(state.route, null, 2);
    return state.route;
  }
  $("buildRoute").addEventListener("click", function () { buildRoute(); save(); toast(t("toast.routeBuilt")); });
  $("copyRoute").addEventListener("click", function () { copyText(JSON.stringify(buildRoute(), null, 2), t("toast.routeCopied")); });
  $("tgProxy").addEventListener("click", function () { $("tgHint").hidden = false; copyText(C.baseUrl(state.cfg) + "/tg", t("toast.tgCopied")); });

  /* ---------------- advisor & backup ---------------- */
  function renderAdvice() {
    var tips = C.buildAdvice(state);
    $("advice").innerHTML = tips.map(function (tip) {
      var names = tip.names.join(t("list.sep"));
      return '<div class="verdict"><b>' + esc(t("advice." + tip.key + ".title")) + "</b><p>" + esc(t("advice." + tip.key + ".body", { names: names })) + "</p></div>";
    }).join("");
  }
  $("reAdvice").addEventListener("click", renderAdvice);
  $("dlBackup").addEventListener("click", function () {
    var data = {
      app: "Maximus Panel", version: 1, exportedAt: new Date().toISOString(),
      cfg: state.cfg, users: state.users, route: state.route, lab: state.lab,
      // Servers are re-sanitized: host/ports/protocols only — a password
      // or private key can never end up in a backup file.
      servers: state.servers.map(function (s) { return C.sanitizeServer(s, uuid); }).filter(Boolean),
      warp: state.warp ? { mode: state.warp.mode, name: state.warp.name } : null // keys are never backed up
    };
    download("maximus-backup.json", JSON.stringify(data, null, 2), "application/json");
    toast(t("toast.backupDownloaded"));
  });
  $("upBackup").addEventListener("change", function () {
    var f = this.files[0]; if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      try {
        var d = C.validateBackup(JSON.parse(rd.result), uuid);
        if (!d) throw new Error("bad");
        state.users = d.users; state.cfg = d.cfg; state.route = d.route; state.lab = d.lab || [];
        state.servers = d.servers || [];
        state.subUser = 0; state.warp = null; // keys are never restored from a file
        $("warpOut").textContent = t("warp.empty");
        $("copyWarp").disabled = true; $("dlWarp").disabled = true;
        $("dashWarpState").textContent = t("dash.warpNone");
        renderCfg();
        // FIX (was: buildRoute() overwrote the restored route with the
        // form's old values, because the form was never filled from backup).
        if (d.route) {
          if (d.route.dns && d.route.dns.servers && d.route.dns.servers[0]) { $("dnsSel").value = d.route.dns.servers[0]; syncDD($("dnsSel")); }
          $("proxyIp").value = d.route.proxyIp || "";
          $("chainIn").value = (d.route.chainProxy || []).join("\n");
        }
        renderAll(); renderLabLog(); buildRoute(); save();
        toast(t("toast.backupRestored"));
      } catch (e) { toast(t("toast.backupInvalid")); }
    };
    rd.readAsText(f); this.value = "";
  });

  /* ---------------- personal servers (SMART connect) ----------------
   * The panel can NEVER SSH and NEVER stores a server password:
   * - the password lives in `pendingServerPassword` (memory only) for
   *   the one bridge install, then is cleared; it is never saved,
   *   never backed up, never sent to the Worker.
   * - the bridge is a localhost-only program (server/connector.mjs)
   *   the user runs once on their own PC; the panel talks to it at
   *   127.0.0.1 with a one-time token (also memory-only).
   * - without a bridge, the panel exports a job file (no credentials)
   *   and the user runs the connector once by hand, then imports the
   *   result file back. The REALITY private key in that result is
   *   shown once and never stored. */
  var pendingServerPassword = "";
  var BRIDGE_TOKEN_KEY = "maximus-panel-bridge-token";
  var bridgeToken = "";
  var bridgeChecked = false; // true once "Check bridge" has run (any result)
  try { bridgeToken = sessionStorage.getItem(BRIDGE_TOKEN_KEY) || ""; } catch (e) {}
  function bridgeBase() { return ($("srvBridgeUrl").value || "").trim().replace(/\/+$/, ""); }
  function bridgeHeaders() { return { "Content-Type": "application/json", "X-Maximus-Token": bridgeToken }; }
  async function bridgeFetch(path, opts, timeoutMs) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, timeoutMs || 15000);
    try {
      var res = await fetch(bridgeBase() + path, Object.assign({}, opts || {}, { signal: ctrl.signal }));
      var data = null; try { data = await res.json(); } catch (e) {}
      if (!res.ok) throw new Error((data && data.error) || ("HTTP " + res.status));
      return data;
    } finally { clearTimeout(timer); }
  }
  function serverJobFor(srv) {
    var users = state.users.filter(function (u) { return u.node === "server:" + srv.id; });
    var xrayCfg = C.buildXrayServerConfig(srv, users);
    return {
      app: "Maximus Panel", version: 1,
      server: C.sanitizeServer(srv, uuid),
      users: users.map(function (u) { return { id: u.id, name: u.name, proto: u.proto }; }),
      scriptText: C.buildServerInstallScript(srv, xrayCfg)
    };
  }
  function renderServers() {
    var box = $("srvList");
    $("srvEmpty").hidden = state.servers.length > 0;
    if (!state.servers.length) { box.innerHTML = ""; return; }
    var html = '<div class="tblwrap"><table><thead><tr><th>" + t("servers.th.server") + "</th><th>" + t("servers.th.address") + "</th><th>" + t("servers.th.protos") + "</th><th>" + t("servers.th.status") + "</th><th>" + t("servers.th.users") + "</th><th>" + t("servers.th.ops") + "</th></tr></thead><tbody>';
    state.servers.forEach(function (s) {
      var usersHere = state.users.filter(function (u) { return u.node === "server:" + s.id; }).length;
      var protos = ["VLESS", "Trojan"];
      if (s.protocols.reality) protos.push("REALITY");
      if (s.protocols.hysteria2) protos.push("Hysteria2");
      var pill = s.status === "ready" ? '<span class="pill ok">' + t("servers.status.ready") + "</span>" :
        s.status === "installing" ? '<span class="pill warn">' + t("servers.status.installing") + "</span>" :
        s.status === "error" ? '<span class="pill off">' + t("servers.status.error") + "</span>" :
        s.status === "offline" ? '<span class="pill off">' + t("servers.status.offline") + "</span>" : '<span class="pill warn">' + t("servers.status.pending") + "</span>";
      html += "<tr><td class='cell-main'><b>" + esc(s.name) + "</b><br><span class='hint'>" + esc(s.username) + " · SSH :" + s.sshPort + " · " + (s.auth === "key" ? t("servers.authKey") : t("servers.authPass")) + "</span></td>" +
        "<td data-label='" + t("servers.th.address") + "'><span class='mono ltr' style='font-size:12.5px'>" + esc(s.host) + ":" + s.port + "</span></td>" +
        "<td data-label='" + t("servers.th.protos") + "'>" + protos.join(" · ") + "</td>" +
        "<td data-label='" + t("servers.th.status") + "'>" + pill + (s.xrayVersion ? "<br><span class='hint'>" + esc(s.xrayVersion) + "</span>" : "") + "</td>" +
        "<td data-label='" + t("servers.th.users") + "'>" + fmt(usersHere) + "</td>" +
        "<td data-label='" + t("servers.th.ops") + "'><div class='acts'>" +
        '<button class="btn small" data-srv-act="install" data-srv="' + s.id + '">" + t("servers.install") + "</button>' +
        '<button class="btn small ghost" data-srv-act="job" data-srv="' + s.id + '">" + t("servers.jobBtn") + "</button>' +
        '<button class="btn small ghost" data-srv-act="del" data-srv="' + s.id + '">" + t("servers.del") + "</button>' +
        "</div></td></tr>";
    });
    box.innerHTML = html + "</tbody></table></div>";
    box.querySelectorAll("button[data-srv-act]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.getAttribute("data-srv"), act = b.getAttribute("data-srv-act");
        var srv = state.servers.filter(function (s) { return s.id === id; })[0];
        if (!srv) return;
        if (act === "job") { download("maximus-server-job.json", JSON.stringify(serverJobFor(srv), null, 2), "application/json"); toast(t("toast.jobDownloaded")); }
        if (act === "del") { removeServer(srv); }
        if (act === "install") { installServer(srv); }
      });
    });
  }
  function removeServer(srv) {
    state.servers = state.servers.filter(function (s) { return s.id !== srv.id; });
    // Users on the removed server fall back to the Worker tunnel.
    state.users.forEach(function (u) { if (u.node === "server:" + srv.id) u.node = "worker"; });
    if (backend.connected) {
      backendApi("/api/servers/" + encodeURIComponent(srv.id), { method: "DELETE", headers: backendHeaders() }).catch(function () {});
    }
    renderAll(); renderServers(); toast(t("toast.serverDeleted", { name: srv.name }));
  }
  async function installServer(srv) {
    if (!bridgeBase()) {
      $("srvFormHint").textContent = t("servers.bridgeMissing");
      toast(t("toast.noBridge"));
      return;
    }
    srv.status = "installing"; renderServers();
    try {
      var job = serverJobFor(srv);
      if (srv._keyPath) job.server.keyPath = srv._keyPath; // local path, only meaningful to the local connector
      var result = await bridgeFetch("/install", { method: "POST", headers: bridgeHeaders(), body: JSON.stringify({ job: job, password: pendingServerPassword, scriptText: job.scriptText }) }, 300000);
      srv.status = "ready";
      srv.installedAt = new Date().toISOString();
      srv.xrayVersion = result.xrayVersion || srv.xrayVersion || "";
      if (result.realityKeys) {
        srv.realityPublicKey = result.realityKeys.publicKey;
        $("srvFormHint").textContent = t("servers.installDone");
      }
      pendingServerPassword = "";
      renderAll(); renderServers();
      toast(t("toast.serverReady", { name: srv.name }));
      syncServerToBackend(srv);
    } catch (e) {
      srv.status = "error"; renderServers();
      toast(t("toast.installFailed", { error: e.message || t("servers.bridgeErrorDefault") }));
    }
  }
  async function syncServerToBackend(srv) {
    if (!backend.connected) return;
    try {
      await backendApi("/api/servers", { method: "POST", headers: backendHeaders(), body: JSON.stringify(C.sanitizeServer(srv, uuid)) });
    } catch (e) { /* a missing server on the Worker is not fatal: the panel still works locally */ }
  }
  async function syncServersWithBackend() {
    if (!backend.connected) return;
    try {
      var data = await backendApi("/api/servers", { headers: backendHeaders() });
      var remote = data.servers || [];
      remote.forEach(function (rs) {
        var local = state.servers.filter(function (s) { return s.id === rs.id; })[0];
        if (local) { local.status = rs.status || local.status; local.xrayVersion = rs.xrayVersion || local.xrayVersion; }
        else state.servers.push(C.sanitizeServer(rs, uuid));
      });
      for (var i = 0; i < state.servers.length; i++) {
        if (!remote.some(function (rs) { return rs.id === state.servers[i].id; })) {
          try { await backendApi("/api/servers", { method: "POST", headers: backendHeaders(), body: JSON.stringify(C.sanitizeServer(state.servers[i], uuid)) }); } catch (e) {}
        }
      }
      renderServers(); renderNodeOptions();
    } catch (e) { /* servers stay local-only if the Worker has no registry */ }
  }
  $("addServerForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var host = C.normalizeDomain($("srvHost").value);
    if (!C.isValidDomain(host)) { toast(t("toast.serverHostInvalid")); return; }
    var username = $("srvUser").value.trim();
    if (!/^[a-z_][a-z0-9_-]{0,31}$/i.test(username)) { toast(t("toast.sshUserInvalid")); return; }
    var auth = $("srvAuth").value;
    var password = $("srvPassword").value;
    if (auth === "password" && !password) { toast(t("toast.enterSshPass")); return; }
    if (auth === "key" && !password) { toast(t("toast.enterKeyPath")); return; }
    var draft = C.sanitizeServer({
      id: uuid(), name: $("srvName").value.trim(), host: host,
      port: Number($("srvPort").value), sshPort: Number($("srvSshPort").value),
      username: username, auth: auth, status: "pending",
      protocols: { vless: true, trojan: true, reality: $("srvReality").checked, hysteria2: $("srvHysteria").checked },
      hysteriaPort: 8443
    }, uuid);
    if (!draft) { toast(t("toast.serverIncomplete")); return; }
    // The credential lives ONLY in this variable, in memory, until the
    // one bridge install below — it is never saved or backed up.
    pendingServerPassword = auth === "password" ? password : "";
    draft._keyPath = auth === "key" ? password : undefined;
    state.servers.push(draft);
    $("srvPassword").value = "";
    $("srvFormHint").textContent = t("servers.registered", { name: draft.name }) +
      (bridgeBase() ? t("servers.registeredBridge") : t("servers.registeredManual"));
    renderAll(); renderServers(); renderNodeOptions();
    if (bridgeBase()) installServer(draft);
  });
  $("srvCheckBridge").addEventListener("click", async function () {
    bridgeToken = $("srvBridgeToken").value.trim();
    try { sessionStorage.setItem(BRIDGE_TOKEN_KEY, bridgeToken); } catch (e) {}
    if (!bridgeBase()) { $("srvBridgeStatus").textContent = t("servers.bridgeNoUrl"); return; }
    $("srvBridgeStatus").textContent = t("servers.bridgeChecking");
    try {
      await bridgeFetch("/health", {}, 5000);
      $("srvBridgeStatus").textContent = t("servers.bridgeOkStatus");
      toast(t("toast.bridgeOk"));
    } catch (e) {
      $("srvBridgeStatus").textContent = t("servers.bridgeFail", { error: e.message || t("servers.bridgeErrorDefault") });
    }
    bridgeChecked = true;
  });
  $("srvDownloadJob").addEventListener("click", function () {
    var srv = state.servers.filter(function (s) { return s.status === "pending" || s.status === "error"; })[0] || state.servers[0];
    if (!srv) { toast(t("toast.noServerYet")); return; }
    download("maximus-server-job.json", JSON.stringify(serverJobFor(srv), null, 2), "application/json");
    toast(t("toast.jobDownloaded"));
  });
  $("srvDownloadScript").addEventListener("click", function () {
    var srv = state.servers.filter(function (s) { return s.status === "pending" || s.status === "error"; })[0] || state.servers[0];
    if (!srv) { toast(t("toast.noServerYet")); return; }
    var users = state.users.filter(function (u) { return u.node === "server:" + srv.id; });
    download("maximus-install-" + srv.id.slice(0, 8) + ".sh", C.buildServerInstallScript(srv, C.buildXrayServerConfig(srv, users)), "text/x-shellscript");
    toast(t("toast.scriptDownloaded"));
  });
  $("srvImportFile").addEventListener("change", function () {
    var f = this.files[0]; if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      try {
        var d = JSON.parse(rd.result);
        var srv = C.sanitizeServer(d.server || d, uuid);
        if (!srv) throw new Error("bad");
        if (d.realityPrivateKey) {
          $("srvFormHint").textContent = t("servers.realityKeyWarn");
        }
        var existing = state.servers.filter(function (s) { return s.id === srv.id; })[0];
        if (existing) { var keep = existing.status; Object.assign(existing, srv); existing.status = srv.status === "pending" ? keep : srv.status; }
        else state.servers.push(srv);
        renderAll(); renderServers(); renderNodeOptions();
        syncServerToBackend(srv);
        toast(t("toast.serverImported", { name: srv.name }));
      } catch (e) { toast(t("toast.importInvalid")); }
    };
    rd.readAsText(f); this.value = "";
  });

  /* ---------------- custom glass dropdowns ----------------
     A custom dropdown in the panel's own style (liquid glass,
     galactic blue) layered over the native <select>; the select stays
     hidden in the DOM so all existing logic (value, change events,
     dynamically filled options) keeps working untouched. */
  var openDDClose = null;
  function enhanceSelect(sel) {
    if (sel.getAttribute("data-dd")) return;
    sel.setAttribute("data-dd", "1");
    var wrap = document.createElement("div"); wrap.className = "dd";
    sel.parentNode.insertBefore(wrap, sel); wrap.appendChild(sel);
    var btn = document.createElement("button");
    btn.type = "button"; btn.className = "dd-btn";
    btn.setAttribute("aria-haspopup", "listbox"); btn.setAttribute("aria-expanded", "false");
    // FIX: the hidden <select>'s <label> used to point at an invisible
    // control; the button now carries the label and the label opens it.
    var label = sel.id ? document.querySelector('label[for="' + sel.id + '"]') : null;
    if (label) btn.setAttribute("aria-label", label.textContent.trim());
    btn.innerHTML = '<span class="dd-val"></span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
    var menu = document.createElement("ul");
    menu.className = "dd-menu"; menu.setAttribute("role", "listbox");
    wrap.appendChild(btn); wrap.appendChild(menu);
    var valEl = btn.querySelector(".dd-val");
    var focusIdx = -1;
    function syncLabel() {
      var o = sel.options[sel.selectedIndex];
      valEl.textContent = o ? o.textContent : "—";
    }
    function setFocus(i) {
      focusIdx = i;
      var lis = menu.querySelectorAll("li");
      lis.forEach(function (li, j) { li.classList.toggle("focused", j === i); });
      // Guard: very old browsers / jsdom lack scrollIntoView — the menu
      // must still open instead of throwing here.
      if (lis[i] && typeof lis[i].scrollIntoView === "function") lis[i].scrollIntoView({ block: "nearest" });
    }
    function buildMenu() {
      menu.innerHTML = "";
      Array.prototype.forEach.call(sel.options, function (o, i) {
        var li = document.createElement("li");
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", i === sel.selectedIndex ? "true" : "false");
        li.innerHTML = "<span>" + esc(o.textContent) + '</span><svg class="dd-check" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5 9.5 18 20 6.5"/></svg>';
        li.addEventListener("click", function () { choose(i); });
        li.addEventListener("mouseenter", function () { setFocus(i); });
        menu.appendChild(li);
      });
    }
    function open() {
      if (openDDClose && openDDClose !== close) openDDClose();
      buildMenu(); syncLabel();
      wrap.classList.remove("up");
      var r = btn.getBoundingClientRect();
      var need = Math.min(264, sel.options.length * 45 + 14);
      if (r.bottom + need + 12 > window.innerHeight && r.top - need - 12 > 0) wrap.classList.add("up");
      wrap.classList.add("open"); btn.setAttribute("aria-expanded", "true");
      openDDClose = close;
      setFocus(sel.selectedIndex < 0 ? 0 : sel.selectedIndex);
    }
    function close() {
      if (!wrap.classList.contains("open")) return;
      wrap.classList.remove("open"); btn.setAttribute("aria-expanded", "false");
      if (openDDClose === close) openDDClose = null;
      focusIdx = -1;
    }
    function choose(i) {
      if (i < 0 || i >= sel.options.length) { close(); return; }
      if (sel.selectedIndex !== i) {
        sel.selectedIndex = i;
        sel.dispatchEvent(new Event("change", { bubbles: true }));
      }
      syncLabel(); close(); btn.focus();
    }
    btn.addEventListener("click", function () { if (wrap.classList.contains("open")) close(); else open(); });
    if (label) label.addEventListener("click", function (e) { e.preventDefault(); btn.focus(); if (wrap.classList.contains("open")) close(); else open(); });
    wrap.addEventListener("keydown", function (e) {
      if (!wrap.classList.contains("open")) {
        if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); }
        return;
      }
      if (e.key === "ArrowDown") { e.preventDefault(); setFocus(Math.min(sel.options.length - 1, focusIdx + 1)); }
      else if (e.key === "ArrowUp") { e.preventDefault(); setFocus(Math.max(0, focusIdx - 1)); }
      else if (e.key === "Home") { e.preventDefault(); setFocus(0); }
      else if (e.key === "End") { e.preventDefault(); setFocus(sel.options.length - 1); }
      else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(focusIdx); }
      else if (e.key === "Escape") { e.preventDefault(); close(); btn.focus(); }
      else if (e.key === "Tab") { close(); }
    });
    document.addEventListener("click", function (e) { if (!wrap.contains(e.target)) close(); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") close(); });
    sel.addEventListener("change", syncLabel);
    if (window.MutationObserver) new MutationObserver(function () { syncLabel(); if (wrap.classList.contains("open")) buildMenu(); }).observe(sel, { childList: true });
    sel._ddSync = syncLabel;
    syncLabel();
  }

  /* ---------------- init ---------------- */
  document.querySelectorAll("select").forEach(enhanceSelect);
  function renderAll() { renderUsers(); renderSub(); renderServers(); renderNodeOptions(); save(); }
  applyI18n();
  renderCfg();
  // Restore the saved routing form before buildRoute() regenerates it,
  // otherwise the defaults would overwrite the stored route on every load.
  if (stored && stored.route) {
    if (stored.route.dns && stored.route.dns.servers && stored.route.dns.servers[0]) { $("dnsSel").value = stored.route.dns.servers[0]; }
    $("proxyIp").value = stored.route.proxyIp || "";
    $("chainIn").value = (stored.route.chainProxy || []).join("\n");
  }
  renderAll(); renderLabLog(); buildRoute(); renderAdvice();
  if (bridgeToken) { $("srvBridgeToken").value = bridgeToken; $("srvBridgeStatus").textContent = t("servers.bridgeTokenRestored"); }
  // Same-origin first: if this panel is served by the Worker itself,
  // adopt its host as the backend, then reconnect silently.
  detectSameOriginBackend().then(function () { if (backendBase()) syncFromBackend(); });
  document.querySelectorAll("select").forEach(function (s) { if (s._ddSync) s._ddSync(); });
  showPage("dash");
})();
