/* Maximus Panel — browser app (classic script, no build-time bundling).
 *
 * Depends on: vendor/qrcode.min.js (qrcode-generator), lib/x25519.js,
 * lib/core.js. Pure logic lives in MaximusCore; X25519 in MaximusX25519.
 * All state that is safe to keep (users, connection settings, routing,
 * lab log) is persisted in localStorage on this device only. A WARP
 * private key is NEVER persisted — it lives only until the page closes.
 */
(function () {
  "use strict";
  var C = window.MaximusCore;
  var X = window.MaximusX25519;
  if (!C || !X) { document.addEventListener("DOMContentLoaded", function () {
    var t = document.getElementById("toast");
    if (t) { t.textContent = "کتابخانه‌های پنل بارگذاری نشدند — صفحه را تازه کن"; t.classList.add("show"); }
  }); return; }

  /* ---------------- state ---------------- */
  var PAGES = [
    ["dash", "داشبورد فرماندهی", "I"], ["sub", "اشتراک", "II"], ["users", "گلادیاتورها", "III"], ["warp", "آهنگری WARP", "IV"],
    ["connect", "اتصال پنل", "V"], ["lab", "آزمایشگاه شبکه", "VI"], ["route", "مسیریابی و DNS", "VII"], ["secure", "مشاور و امنیت", "VIII"]
  ];
  var ICONS = {
    dash: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 21h18M5 21V10m4 11V10m6 11V10m4 11V10M3 10l9-6 9 6z"/></svg>',
    sub: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 3h9l4 4v14H6zM9 12h7M9 16h7M9 8h3"/></svg>',
    users: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/><path d="M9.5 12l2 2 3.5-4"/></svg>',
    warp: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M14 4l6 6-9 9H5v-6zM12 6l6 6M5 21h14"/></svg>',
    connect: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8 7.5 16 16M6 9v6a3 3 0 0 0 3 3h3"/></svg>',
    lab: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M10 3h4M10 3v6l-5 9a2.4 2.4 0 0 0 2 3.6h10a2.4 2.4 0 0 0 2-3.6l-5-9V3M8 15h8"/></svg>',
    route: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="5" cy="19" r="2.2"/><circle cx="19" cy="5" r="2.2"/><path d="M7 19h7a4 4 0 0 0 0-8H9a4 4 0 0 1 0-8"/></svg>',
    secure: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14.5v2"/></svg>'
  };
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0, v = c === "x" ? r : (r & 0x3 | 0x8); return v.toString(16); });
  }
  var faNum = C.faNum;
  var esc = C.esc;

  // Sample legion shown on first run only (before anything is saved).
  var state = {
    cfg: { domain: "maximus.drfx.online", port: 443, path: "sub-legion", worker: "" },
    users: [
      { id: uuid(), name: "ماکسیموس", proto: "vless", quota: 100, used: 37.5, days: 24, active: true },
      { id: uuid(), name: "اسپارتاکوس", proto: "trojan", quota: 50, used: 49.1, days: 3, active: true },
      { id: uuid(), name: "کریکسوس", proto: "vless", quota: 200, used: 82.4, days: 61, active: true },
      { id: uuid(), name: "گانیکوس", proto: "trojan", quota: 30, used: 30, days: 0, active: false }
    ],
    warp: null,
    lab: [],
    route: null,
    subUser: 0
  };

  /* ---------------- local persistence (device only, no server) ---------------- */
  var STORE_KEY = "maximus-panel-v1";
  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        version: 1, cfg: state.cfg, users: state.users, route: state.route, lab: state.lab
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
      btn.textContent = (eff === "dark" ? "☀️" : "🌙") + " تم: " + (themeMode === "system" ? "سیستم" : themeMode === "dark" ? "تیره" : "روشن");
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
    function done() { toast(msg || "کپی شد ✓"); }
    if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(txt).then(done, function () { fallback(); }); }
    else fallback();
    function fallback() {
      var ta = document.createElement("textarea"); ta.value = txt; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); done(); } catch (e) { toast("کپی نشد — دستی انتخابش کن"); }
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
  PAGES.forEach(function (p) {
    var b = document.createElement("button");
    b.innerHTML = ICONS[p[0]] + "<span>" + p[1] + "</span>" + '<span class="rn">' + p[2] + "</span>";
    b.setAttribute("data-nav", p[0]);
    b.addEventListener("click", function () { showPage(p[0]); });
    nav.appendChild(b);
  });
  function showPage(key) {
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
    toast("تم: " + (themeMode === "system" ? "سیستم" : themeMode === "dark" ? "تیره" : "روشن"));
  });

  /* ---------------- users ---------------- */
  function renderUsers() {
    var q = ($("userSearch").value || "").trim();
    var tb = $("usersBody"); tb.innerHTML = "";
    var shown = 0;
    state.users.forEach(function (u, i) {
      if (q && u.name.indexOf(q) === -1) return;
      shown++;
      var pct = u.quota ? Math.min(100, Math.round(u.used / u.quota * 100)) : 0;
      var tr = document.createElement("tr");
      tr.innerHTML =
        '<td class="cell-main"><b>' + esc(u.name) + '</b><br><span class="hint mono ltr" style="font-size:11.5px">' + u.id.slice(0, 13) + '…</span></td>' +
        '<td data-label="پروتکل"><span class="pill ' + (u.proto === "vless" ? "ok" : "warn") + '">' + u.proto.toUpperCase() + "</span></td>" +
        '<td data-label="مصرف / حجم"><div style="min-width:130px"><div class="bar"><i style="width:' + pct + '%"></i></div><span class="hint">' + faNum(u.used) + " از " + faNum(u.quota) + " GB</span></div></td>" +
        '<td data-label="اعتبار">' + (u.days > 0 ? faNum(u.days) + " روز" : '<span class="pill off">پایان‌یافته</span>') + "</td>" +
        '<td data-label="وضعیت"><button class="switch" role="switch" aria-checked="' + u.active + '" aria-label="فعال/غیرفعال کردن ' + esc(u.name) + '" data-act="toggle" data-i="' + i + '"></button></td>' +
        '<td data-label="عملیات"><div class="acts">' +
        '<button class="iconbtn" title="کپی لینک کانفیگ" data-act="copy" data-i="' + i + '"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg></button>' +
        '<button class="iconbtn" title="مشاهده اشتراک" data-act="sub" data-i="' + i + '"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16"/></svg></button>' +
        '<button class="iconbtn" title="حذف از لژیون" data-act="del" data-i="' + i + '"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M9 7V5h6v2m-8 0 1 13h8l1-13"/></svg></button>' +
        "</div></td>";
      tb.appendChild(tr);
    });
    $("usersEmpty").hidden = shown > 0;
    tb.querySelectorAll("button[data-act]").forEach(function (b) {
      b.addEventListener("click", function () {
        var i = Number(b.getAttribute("data-i")), act = b.getAttribute("data-act"), u = state.users[i];
        if (!u) return;
        if (act === "toggle") { u.active = !u.active; renderAll(); toast(u.active ? "به میدان برگشت ⚔" : "از میدان کنار رفت"); }
        if (act === "copy") { copyText(C.userLink(state.cfg, u), "کانفیگ " + u.name + " کپی شد ✓"); }
        if (act === "sub") { state.subUser = i; renderSub(); showPage("sub"); }
        if (act === "del") {
          state.users.splice(i, 1);
          if (i < state.subUser) state.subUser--;
          if (state.subUser >= state.users.length) state.subUser = Math.max(0, state.users.length - 1);
          renderAll(); toast("از لژیون حذف شد");
        }
      });
    });
    renderStats(); renderDashUsers(); renderSubSel();
  }
  function renderStats() {
    var s = C.computeStats(state.users);
    $("stUsers").textContent = faNum(s.total);
    $("stActive").textContent = faNum(s.active);
    $("stTraffic").textContent = faNum(s.used) + " GB";
    $("stDays").textContent = faNum(s.avgDays);
  }
  function renderDashUsers() {
    var box = $("dashUsers");
    if (!state.users.length) { box.innerHTML = '<p class="empty">هنوز گلادیاتوری فراخوانده نشده است.</p>'; return; }
    var html = '<div class="tblwrap"><table><thead><tr><th>گلادیاتور</th><th>پروتکل</th><th>مصرف</th><th>وضعیت</th></tr></thead><tbody>';
    state.users.slice(0, 4).forEach(function (u) {
      html += "<tr><td class='cell-main'><b>" + esc(u.name) + "</b></td><td data-label='پروتکل'>" + u.proto.toUpperCase() +
        "</td><td data-label='مصرف'>" + faNum(u.used) + " / " + faNum(u.quota) + " GB</td><td data-label='وضعیت'>" +
        (u.active ? '<span class="pill ok">در میدان</span>' : '<span class="pill off">کنار رفته</span>') + "</td></tr>";
    });
    box.innerHTML = html + "</tbody></table></div>";
  }
  $("addUserForm").addEventListener("submit", function (e) {
    e.preventDefault();
    var name = $("nuName").value.trim();
    if (!name) { toast("نام گلادیاتور را وارد کن"); return; }
    var nu = C.sanitizeUser({
      id: uuid(), name: name, proto: $("nuProto").value,
      quota: Number($("nuQuota").value), used: 0,
      days: Number($("nuDays").value), active: true
    }, uuid);
    if (!nu) return;
    state.users.push(nu);
    state.subUser = state.users.length - 1; // the new gladiator becomes the selected one
    $("nuName").value = "";
    renderAll(); toast("گلادیاتور «" + name + "» به میدان آمد ⚔");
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
  function renderSub() {
    renderSubSel();
    var u = state.users[state.subUser];
    var box = $("subUrl");
    var cv = $("qrCanvas");
    if (!u) {
      // FIX (was: the previous user's QR stayed on screen with no user).
      box.textContent = "—"; $("vlessLink").textContent = "—"; $("trojanLink").textContent = "—";
      cv.style.display = "none";
      var fb = $("qrFallback"); fb.hidden = false; fb.textContent = "گلادیاتوری نیست — اول یکی بساز.";
      return;
    }
    $("subUserSel").value = String(state.subUser);
    syncDD($("subUserSel"));
    box.textContent = C.subUrl(state.cfg, u);
    $("vlessLink").textContent = C.vlessLink(state.cfg, u);
    $("trojanLink").textContent = C.trojanLink(state.cfg, u);
    if (drawQr(cv, C.subUrl(state.cfg, u))) {
      $("qrFallback").hidden = true; cv.style.display = "";
    } else {
      cv.style.display = "none";
      var fb2 = $("qrFallback"); fb2.hidden = false; fb2.textContent = "QR در دسترس نیست — از لینک اشتراک استفاده کن.";
    }
  }
  $("subUserSel").addEventListener("change", function () { state.subUser = Number(this.value); renderSub(); });
  $("copySub").addEventListener("click", function () { var u = state.users[state.subUser]; if (u) copyText(C.subUrl(state.cfg, u), "لینک اشتراک کپی شد ✓"); });
  $("copyVless").addEventListener("click", function () { var u = state.users[state.subUser]; if (u) copyText(C.vlessLink(state.cfg, u), "کانفیگ VLESS کپی شد ✓"); });
  $("copyTrojan").addEventListener("click", function () { var u = state.users[state.subUser]; if (u) copyText(C.trojanLink(state.cfg, u), "کانفیگ Trojan کپی شد ✓"); });

  /* ---------------- WARP workshop ---------------- */
  $("genWarp").addEventListener("click", function () {
    var mode = $("warpMode").value, name = $("warpName").value.trim() || "legion-warp", mtu = Number($("warpMtu").value) || 1280;
    var kp;
    try { kp = X.generateKeypair(); }
    catch (e) { toast("ساخت کلید ممکن نشد — مرورگر به‌روز نیست"); return; }
    var built = C.buildWarpConfig({ mode: mode, name: name, mtu: mtu, privateKeyB64: kp.privateKeyB64, publicKeyB64: kp.publicKeyB64 });
    state.warp = { mode: mode, name: C.sanitizeFilename(name), conf: built.text, format: built.format, filename: built.filename };
    $("warpOut").textContent = built.text;
    $("copyWarp").disabled = false; $("dlWarp").disabled = false;
    $("dlWarp").textContent = built.format === "json" ? "دانلود .json" : "دانلود .conf";
    $("dashWarpState").textContent = "آخرین تونل: " + name + " (" + mode + ")";
    toast("تونل ضرب شد ⚒");
  });
  $("copyWarp").addEventListener("click", function () { if (state.warp) copyText(state.warp.conf, "کانفیگ WARP کپی شد ✓"); });
  $("dlWarp").addEventListener("click", function () {
    if (state.warp) { download(state.warp.filename, state.warp.conf, state.warp.format === "json" ? "application/json" : "text/plain;charset=utf-8"); toast("فایل کانفیگ دانلود شد"); }
  });

  /* ---------------- panel connection ---------------- */
  function renderCfg() {
    $("cfgDomain").value = state.cfg.domain; $("cfgPort").value = state.cfg.port;
    $("cfgPath").value = state.cfg.path; $("cfgWorker").value = state.cfg.worker;
    $("cfgBase").textContent = C.baseUrl(state.cfg) + "/" + state.cfg.path + "/…";
  }
  $("applyCfg").addEventListener("click", function () {
    var d = C.normalizeDomain($("cfgDomain").value);
    if (!C.isValidDomain(d)) { toast("دامنه معتبر نیست — مثلاً maximus.drfx.online"); return; }
    state.cfg.domain = d;
    state.cfg.port = C.clampInt($("cfgPort").value, 1, 65535, 443);
    state.cfg.path = $("cfgPath").value.trim().replace(/^\/+|\/+$/g, "") || "sub";
    state.cfg.worker = $("cfgWorker").value.trim().slice(0, 200);
    renderCfg(); renderSub(); save(); toast("طومارها با نشانی تازه صادر شدند ✓");
  });

  /* ---------------- network lab ---------------- */
  var RESOLVERS = [
    ["Cloudflare", "https://cloudflare-dns.com/dns-query"],
    ["Google", "https://dns.google/resolve"],
    ["Quad9", "https://dns.quad9.net/dns-query"] // FIX: was :5053/dns-query (wrong port, always failed)
  ];
  function renderLabLog() {
    var box = $("labLog");
    if (!state.lab.length) { box.innerHTML = '<p class="empty">هنوز آزمونی ثبت نشده است؛ آزمون‌ها فقط با دستور تو آغاز می‌شوند.</p>'; $("exportLab").disabled = true; return; }
    var html = '<div class="tblwrap"><table><thead><tr><th>آزمون</th><th>هدف</th><th>نتیجه</th><th>زمان</th></tr></thead><tbody>';
    state.lab.slice().reverse().forEach(function (r) {
      html += "<tr><td class='cell-main'><b>" + esc(r.test) + "</b></td><td data-label='هدف'><span class='mono ltr' style='font-size:12.5px'>" + esc(r.target) + "</span></td><td data-label='نتیجه'>" + esc(r.result) + "</td><td data-label='زمان'>" + esc(r.when) + "</td></tr>";
    });
    box.innerHTML = html + "</tbody></table></div>";
    $("exportLab").disabled = false;
    save();
  }
  function logLab(test, target, result) {
    state.lab.push({ test: test, target: target, result: result, when: new Date().toLocaleTimeString("fa-IR") });
    if (state.lab.length > 200) state.lab = state.lab.slice(-200);
    renderLabLog();
  }
  $("runDoh").addEventListener("click", function () {
    var name = $("dohName").value.trim() || "cloudflare.com";
    var btn = this; btn.disabled = true; btn.textContent = "در حال آزمون…";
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
        html += '<p style="margin:0 0 6px">' + (r.ok ? '<span class="pill ok">پاسخ داد</span>' : '<span class="pill off">بی‌پاسخ</span>') +
          " <b>" + r.name + "</b> " + (r.ok ? '<span class="hint">' + faNum(r.ms) + " ms · " + faNum(r.ans) + " رکورد A</span>" : '<span class="hint">خطای شبکه یا CORS</span>') + "</p>";
        logLab("DoH · " + r.name, name, r.ok ? (r.ms + "ms · " + r.ans + " A") : "بی‌پاسخ");
      });
      box.innerHTML = html;
    }).finally(function () { btn.disabled = false; btn.textContent = "آغاز آزمون"; });
  });
  $("runCidr").addEventListener("click", function () {
    var raw = $("cidrIn").value.trim();
    var parsed = C.parseCidr(raw);
    var box = $("cidrResults");
    if (parsed.error === "format") { box.innerHTML = '<p><span class="pill off">فرمت نادرست</span> <span class="hint">مثال: 104.16.0.0/13</span></p>'; return; }
    if (parsed.error === "ip") { box.innerHTML = '<p><span class="pill off">IP نامعتبر</span> <span class="hint">هر بخش باید بین ۰ تا ۲۵۵ باشد</span></p>'; return; }
    if (parsed.error === "prefix") { box.innerHTML = '<p><span class="pill off">پیشوند نامعتبر</span> <span class="hint">بین /۸ تا /۳۰</span></p>'; return; }
    var count = C.clampInt($("cidrCount").value, 1, 64, 8);
    var ips = C.sampleCidr(parsed, count);
    box.innerHTML = '<div class="linkbox">' + ips.join("\n") + "</div>" +
      '<div class="row" style="margin-top:10px; align-items:center"><button class="btn small" id="copyIps">کپی IPها</button><span class="hint">از بازه‌ی ' + esc(raw) + " · " + faNum(parsed.size) + " آدرس</span></div>";
    $("copyIps").addEventListener("click", function () { copyText(ips.join("\n"), "IPها کپی شدند ✓"); });
    logLab("نمونه‌گیری CIDR", raw, count + " IP نمونه");
  });
  $("exportLab").addEventListener("click", function () {
    download("maximus-lab-results.json", JSON.stringify(state.lab, null, 2), "application/json");
    toast("خروجی JSON دانلود شد");
  });
  $("clearLab").addEventListener("click", function () {
    state.lab = []; renderLabLog(); toast("دفتر آزمایشگاه پاک شد");
  });

  /* ---------------- routing ---------------- */
  function buildRoute() {
    var built = C.buildRoute({
      dns: $("dnsSel").value, proxyIp: $("proxyIp").value,
      chainText: $("chainIn").value, baseUrl: C.baseUrl(state.cfg)
    });
    if (built.error === "proxyIp") { toast("ProxyIP معتبر نیست — یک IPv4 مثل 104.16.85.20 وارد کن"); return state.route; }
    state.route = built;
    $("routeOut").textContent = JSON.stringify(state.route, null, 2);
    return state.route;
  }
  $("buildRoute").addEventListener("click", function () { buildRoute(); save(); toast("سند مسیریابی ساخته شد ✓"); });
  $("copyRoute").addEventListener("click", function () { copyText(JSON.stringify(buildRoute(), null, 2), "سند مسیریابی کپی شد ✓"); });
  $("tgProxy").addEventListener("click", function () { $("tgHint").hidden = false; copyText(C.baseUrl(state.cfg) + "/tg", "نشانی پروکسی تلگرام کپی شد ✓"); });

  /* ---------------- advisor & backup ---------------- */
  function renderAdvice() {
    var tips = C.buildAdvice(state);
    $("advice").innerHTML = tips.map(function (t) { return '<div class="verdict"><b>' + esc(t[0]) + "</b><p>" + esc(t[1]) + "</p></div>"; }).join("");
  }
  $("reAdvice").addEventListener("click", renderAdvice);
  $("dlBackup").addEventListener("click", function () {
    var data = {
      app: "Maximus Panel", version: 1, exportedAt: new Date().toISOString(),
      cfg: state.cfg, users: state.users, route: state.route, lab: state.lab,
      warp: state.warp ? { mode: state.warp.mode, name: state.warp.name } : null // keys are never backed up
    };
    download("maximus-backup.json", JSON.stringify(data, null, 2), "application/json");
    toast("پشتیبان خزانه دانلود شد");
  });
  $("upBackup").addEventListener("change", function () {
    var f = this.files[0]; if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      try {
        var d = C.validateBackup(JSON.parse(rd.result), uuid);
        if (!d) throw new Error("bad");
        state.users = d.users; state.cfg = d.cfg; state.route = d.route; state.lab = d.lab || [];
        state.subUser = 0; state.warp = null; // keys are never restored from a file
        $("warpOut").textContent = "; هنوز تونلی ضرب نشده است.\n; شیوه را برگزین و «ضرب کن» را بزن.";
        $("copyWarp").disabled = true; $("dlWarp").disabled = true;
        $("dashWarpState").textContent = "تونلی ساخته نشده — از آهنگری WARP بساز";
        renderCfg();
        // FIX (was: buildRoute() overwrote the restored route with the
        // form's old values, because the form was never filled from backup).
        if (d.route) {
          if (d.route.dns && d.route.dns.servers && d.route.dns.servers[0]) { $("dnsSel").value = d.route.dns.servers[0]; syncDD($("dnsSel")); }
          $("proxyIp").value = d.route.proxyIp || "";
          $("chainIn").value = (d.route.chainProxy || []).join("\n");
        }
        renderAll(); renderLabLog(); buildRoute(); save();
        toast("پشتیبان بازیابی شد ✓");
      } catch (e) { toast("این فایل، پشتیبان معتبر ماکسیموس نیست"); }
    };
    rd.readAsText(f); this.value = "";
  });

  /* ---------------- custom glass dropdowns ----------------
     منوی بازشونده‌ی سفارشیِ هم‌تم با پنل (لیکوید گلس، آبی کهکشانی) روی سلکت بومی سوار می‌شود؛
     خود سلکت پنهان در DOM می‌ماند تا همه‌ی منطق قبلی (مقدار، رویداد change، پر شدن پویای گزینه‌ها) دست‌نخورده کار کند. */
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
  function renderAll() { renderUsers(); renderSub(); save(); }
  applyTheme();
  renderCfg();
  // Restore the saved routing form before buildRoute() regenerates it,
  // otherwise the defaults would overwrite the stored route on every load.
  if (stored && stored.route) {
    if (stored.route.dns && stored.route.dns.servers && stored.route.dns.servers[0]) { $("dnsSel").value = stored.route.dns.servers[0]; }
    $("proxyIp").value = stored.route.proxyIp || "";
    $("chainIn").value = (stored.route.chainProxy || []).join("\n");
  }
  renderAll(); renderLabLog(); buildRoute(); renderAdvice();
  document.querySelectorAll("select").forEach(function (s) { if (s._ddSync) s._ddSync(); });
  showPage("dash");
})();
