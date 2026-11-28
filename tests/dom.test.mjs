/* DOM test: runs the real built panel (root single-file index.html) in
 * jsdom and drives it like a user. Canvas, matchMedia, scrollTo and
 * clipboard are stubbed; everything else is the panel's own code.
 * Run: npm test (included) — needs the `jsdom` devDependency.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(root, "index.html"), "utf8");

function makeDom(seedStorage, fetchStub) {
  const darkRects = { count: 0 };
  const dom = new JSDOM(html, {
    url: "http://localhost/",
    runScripts: "dangerously",
    pretendToBeVisual: true,
    beforeParse(window) {
      // Canvas 2d stub: records dark fillRect calls (QR drawing proof).
      window.HTMLCanvasElement.prototype.getContext = function () {
        return {
          fillStyle: "",
          fillRect(x, y, w, h) { if (this.fillStyle === "#000") darkRects.count++; },
          getImageData() { return { data: new Uint8ClampedArray(4) }; },
        };
      };
      window.matchMedia = (q) => ({
        matches: false, media: q,
        addEventListener() {}, removeEventListener() {},
        addListener() {}, removeListener() {},
      });
      window.scrollTo = () => {};
      window.URL.createObjectURL = () => "blob:fake";
      window.URL.revokeObjectURL = () => {};
      window.document.execCommand = () => true;
      window.fetch = fetchStub || globalThis.fetch;
      if (seedStorage) {
        for (const [k, v] of Object.entries(seedStorage)) window.localStorage.setItem(k, v);
      }
    },
  });
  return { dom, darkRects };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("panel boots: 9 sections, stats, no boot errors", async () => {
  const { dom } = makeDom();
  const { document } = dom.window;
  await sleep(50);
  assert.equal(document.querySelectorAll("#mainNav button").length, 9);
  assert.equal(document.title, "Maximus Panel");
  assert.ok(document.querySelector('section.page[data-page="dash"]').classList.contains("on"));
  assert.equal(document.getElementById("stUsers").textContent.trim(), "4");
  dom.window.close();
});

test("same-origin backend: panel served by the Worker adopts its host, no manual URL", async () => {
  // The page origin (http://localhost in jsdom) answers /health as
  // this Worker — the panel must adopt it as the backend URL.
  const fetchStub = async (url) => {
    assert.equal(url, "http://localhost/health");
    return { ok: true, json: async () => ({ ok: true, service: "maximus-panel-worker" }) };
  };
  const { dom } = makeDom(null, fetchStub);
  const { document } = dom.window;
  await sleep(100);
  assert.equal(document.getElementById("cfgWorker").value, "http://localhost");
  const saved = JSON.parse(dom.window.localStorage.getItem("maximus-panel-v1"));
  assert.equal(saved.cfg.worker, "http://localhost");
  dom.window.close();
});

test("same-origin backend: probe failure stays local-only, no crash", async () => {
  const fetchStub = async () => { throw new Error("network down"); };
  const { dom } = makeDom(null, fetchStub);
  const { document } = dom.window;
  await sleep(100);
  assert.equal(document.getElementById("cfgWorker").value, "");
  assert.equal(document.querySelectorAll("#mainNav button").length, 9);
  dom.window.close();
});

test("navigation switches sections; add-user form works and selects the new user", async () => {
  const { dom } = makeDom();
  const { document, Event } = dom.window;
  await sleep(50);
  document.querySelector('#mainNav button[data-nav="users"]').click();
  assert.ok(document.querySelector('section.page[data-page="users"]').classList.contains("on"));
  document.getElementById("nuName").value = "تست‌زن";
  document.getElementById("addUserForm").dispatchEvent(new Event("submit", { cancelable: true }));
  await sleep(50);
  assert.ok(document.getElementById("usersBody").textContent.includes("تست‌زن"));
  assert.equal(document.getElementById("subUserSel").value, "4");
  dom.window.close();
});

test("local-only users are labelled and copy is disabled; a backend sync clears the label", async () => {
  const serverUser = { id: "11111111-2222-3333-4444-555555555555", name: "ServerUser", protocol: "vless", quotaGB: 50, usedBytes: 0, expiry: new Date(Date.now() + 30 * 86400000).toISOString(), enabled: true };
  const fakeFetch = async (url) => {
    const u = String(url);
    const json = (obj) => ({ ok: true, status: 200, json: async () => obj });
    if (u.includes("/api/users")) return json({ users: [serverUser] });
    if (u.includes("/api/servers")) return json({ servers: [] });
    return json({}); // /health probe: no service field, so no same-origin adoption
  };
  const { dom } = makeDom(null, fakeFetch);
  const { document } = dom.window;
  await sleep(50);
  // Local mode: the demo gladiators exist only on this device.
  const body = document.getElementById("usersBody");
  assert.ok(body.textContent.includes("Local only"), "local-only badge must show in local mode");
  assert.ok(body.querySelector('button[data-act="copy"]').disabled, "copy must be disabled for a local-only user");
  assert.equal(document.getElementById("subLocalWarn").hidden, false, "sub page must warn about a local-only user");
  assert.ok(document.getElementById("copyVless").disabled, "sub page copy must be disabled for a local-only user");
  // Connect to the fake backend and sync.
  document.getElementById("cfgWorker").value = "https://panel.example.workers.dev";
  document.getElementById("cfgBackendToken").value = "test-token";
  document.getElementById("applyCfg").click();
  await sleep(150);
  assert.ok(body.textContent.includes("ServerUser"), "server user must appear after sync");
  assert.ok(!body.textContent.includes("Local only"), "no local-only badge after a backend sync");
  assert.ok(!body.querySelector('button[data-act="copy"]').disabled, "copy must be enabled for a server user");
  assert.equal(document.getElementById("subLocalWarn").hidden, true, "sub page warning must clear after sync");
  assert.ok(!document.getElementById("copyVless").disabled, "sub page copy must be enabled for a server user");
  dom.window.close();
});

test("relay test: VLESS user gets a real tunnel check, Trojan user gets none", async () => {
  const vlessUser = { id: "11111111-2222-3333-4444-555555555555", name: "VlessUser", protocol: "vless", quotaGB: 50, usedBytes: 0, expiry: new Date(Date.now() + 30 * 86400000).toISOString(), enabled: true };
  const trojanUser = { id: "22222222-3333-4444-5555-666666666666", name: "TrojanUser", protocol: "trojan", quotaGB: 50, usedBytes: 0, expiry: new Date(Date.now() + 30 * 86400000).toISOString(), enabled: true };
  const fakeFetch = async (url) => {
    const u = String(url);
    const json = (obj) => ({ ok: true, status: 200, json: async () => obj });
    if (u.includes("/api/users")) return json({ users: [vlessUser, trojanUser] });
    if (u.includes("/api/servers")) return json({ servers: [] });
    return json({});
  };
  const { dom } = makeDom(null, fakeFetch);
  const { document, window } = dom.window;
  // Fake WebSocket: answers every relay request with a 204, and records
  // the exact bytes the panel sent so the VLESS header can be checked.
  const sent = [];
  const urls = [];
  window.WebSocket = class FakeWebSocket {
    constructor(url) {
      this.url = url; urls.push(url); this.binaryType = "arraybuffer";
      setTimeout(() => { if (this.onopen) this.onopen(); }, 0);
    }
    send(data) {
      sent.push(new Uint8Array(data));
      const resp = new Uint8Array([0x00, 0x00, ...[... "HTTP/1.1 204 No Content\r\n\r\n"].map((c) => c.charCodeAt(0))]);
      setTimeout(() => { if (this.onmessage) this.onmessage({ data: resp.buffer }); }, 5);
    }
    close() {}
  };
  await sleep(50);
  document.getElementById("cfgWorker").value = "https://panel.example.workers.dev";
  document.getElementById("cfgBackendToken").value = "test-token";
  document.getElementById("applyCfg").click();
  await sleep(150);
  const rows = document.querySelectorAll("#usersBody tr");
  assert.equal(rows.length, 2);
  const relayBtns = document.querySelectorAll('#usersBody button[data-act="relay"]');
  assert.equal(relayBtns.length, 2);
  assert.equal(relayBtns[0].disabled, false, "VLESS user must have a working relay button");
  assert.equal(relayBtns[1].disabled, true, "Trojan user must have no relay test (VLESS-only)");
  relayBtns[0].click();
  await sleep(400);
  // 1 warm-up + 3 attempts = 4 WebSocket connections, all answered.
  assert.equal(sent.length, 4, `expected 4 relay attempts, got ${sent.length}`);
  assert.equal(urls[0], "wss://panel.example.workers.dev/VlessUser");
  // The first attempt's bytes: a valid VLESS header for the VLESS user.
  const first = sent[0];
  assert.equal(first[0], 0); // version
  assert.equal(first[18], 1); // command: TCP
  assert.equal(first[19], 0); assert.equal(first[20], 80); // port 80
  assert.equal(first[21], 2); assert.equal(first[22], 14); // domain, 14 chars
  assert.equal(String.fromCharCode(...first.slice(23, 37)), "www.google.com");
  assert.ok(String.fromCharCode(...first.slice(37)).startsWith("GET http://www.google.com/generate_204"));
  const res = rows[0].querySelector(".relayRes").textContent;
  assert.ok(res.includes("3/3"), `expected 3/3 successes, got "${res}"`);
  assert.equal(relayBtns[0].disabled, false, "button must re-enable after the test");
  dom.window.close();
});

test("custom dropdown changes the subscription user and QR is drawn", async () => {
  const { dom, darkRects } = makeDom();
  const { document } = dom.window;
  await sleep(50);
  document.querySelector('#mainNav button[data-nav="sub"]').click();
  const btn = document.querySelector('section[data-page=\"sub\"] .dd-btn');
  btn.click();
  await sleep(50);
  const menu = document.querySelector('section[data-page=\"sub\"] .dd-menu');
  assert.equal(getComputedStyleShim(dom, menu), true);
  menu.querySelectorAll("li")[1].click();
  await sleep(50);
  const subUrl = document.getElementById("subUrl").textContent;
  assert.ok(subUrl.includes("/sub-legion/"), subUrl);
  assert.ok(document.getElementById("vlessLink").textContent.startsWith("vless://"));
  assert.ok(darkRects.count > 100, `QR drew ${darkRects.count} dark modules`);
  dom.window.close();
  function getComputedStyleShim(d, el) {
    const cs = d.window.getComputedStyle(el);
    return cs.visibility === "visible" && parseFloat(cs.opacity) > 0.9;
  }
});

test("WARP generates a genuine X25519 keypair; MASQUE emits JSON", async () => {
  const { dom } = makeDom();
  const { document, window } = dom.window;
  await sleep(50);
  document.querySelector('#mainNav button[data-nav="warp"]').click();
  document.getElementById("genWarp").click();
  await sleep(50);
  const conf = document.getElementById("warpOut").textContent;
  const priv = conf.match(/PrivateKey = (\S+)/)[1];
  const pub = conf.match(/PublicKey = (\S+)/)[1];
  const derived = window.MaximusX25519.b64encode(
    window.MaximusX25519.x25519(window.MaximusX25519.b64decode(priv), window.MaximusX25519.encodeU(9n))
  );
  assert.equal(derived, pub, "public key must derive from the private key");
  assert.ok(document.getElementById("dlWarp").textContent.includes(".conf"));
  // MASQUE via the custom dropdown (2nd option)
  document.querySelector('section[data-page=\"warp\"] .dd-btn').click();
  await sleep(50);
  document.querySelectorAll('section[data-page=\"warp\"] .dd-menu li')[1].click();
  document.getElementById("genWarp").click();
  await sleep(50);
  const parsed = JSON.parse(document.getElementById("warpOut").textContent);
  assert.equal(parsed.kind, "masque");
  assert.ok(document.getElementById("dlWarp").textContent.includes(".json"));
  dom.window.close();
});

test("CIDR sampling stays in range; invalid ProxyIP is rejected", async () => {
  const { dom } = makeDom();
  const { document } = dom.window;
  await sleep(50);
  document.querySelector('#mainNav button[data-nav="lab"]').click();
  document.getElementById("cidrIn").value = "104.16.0.0/13";
  document.getElementById("cidrCount").value = "8";
  document.getElementById("runCidr").click();
  await sleep(50);
  const ips = (document.querySelector("#cidrResults .linkbox").textContent.match(/\d+\.\d+\.\d+\.\d+/g) || []);
  assert.equal(ips.length, 8);
  assert.ok(ips.every((ip) => { const [a, b] = ip.split(".").map(Number); return a === 104 && b >= 16 && b <= 23; }));
  document.querySelector('#mainNav button[data-nav="route"]').click();
  document.getElementById("proxyIp").value = "999.1.1.1";
  document.getElementById("buildRoute").click();
  await sleep(50);
  assert.ok(!document.getElementById("routeOut").textContent.includes("999.1.1.1"));
  document.getElementById("proxyIp").value = "104.16.85.20";
  document.getElementById("buildRoute").click();
  await sleep(50);
  assert.equal(JSON.parse(document.getElementById("routeOut").textContent).proxyIp, "104.16.85.20");
  dom.window.close();
});

test("backend settings UI exists; local mode by default, Worker URL without token stays local", async () => {
  const { dom } = makeDom();
  const { document } = dom.window;
  await sleep(50);
  assert.ok(document.getElementById("cfgBackendToken"), "admin token field must exist");
  assert.ok(document.getElementById("cfgAdminPath"), "hidden admin path field must exist");
  assert.ok(document.getElementById("testBackend"), "test-connection button must exist");
  assert.ok(document.getElementById("backendState").textContent.includes("Local mode"), "default is local-only mode");
  document.querySelector('#mainNav button[data-nav="connect"]').click();
  document.getElementById("cfgWorker").value = "https://maximus-panel-worker.me.workers.dev";
  document.getElementById("applyCfg").click();
  await sleep(100);
  // No token -> no network attempt, visible error state, panel stays local.
  assert.ok(document.getElementById("backendState").textContent.includes("token"));
  assert.ok(document.getElementById("usersBody").textContent.includes("ماکسیموس"), "demo users still work in local mode");
  dom.window.close();
});

test("theme toggle cycles system -> dark -> light -> system", async () => {
  const { dom } = makeDom();
  const { document } = dom.window;
  await sleep(50);
  const btn = document.getElementById("themeToggle");
  btn.click();
  assert.equal(document.documentElement.getAttribute("data-theme"), "dark");
  btn.click();
  assert.equal(document.documentElement.getAttribute("data-theme"), "light");
  btn.click();
  assert.equal(document.documentElement.getAttribute("data-theme"), null);
  dom.window.close();
});

test("state persists across reload (localStorage) and DoH recovers", async () => {
  const first = makeDom();
  const { document } = first.dom.window;
  await sleep(50);
  document.querySelector('#mainNav button[data-nav="users"]').click();
  document.getElementById("nuName").value = "پایدار";
  document.getElementById("addUserForm").dispatchEvent(new first.dom.window.Event("submit", { cancelable: true }));
  await sleep(50);
  const snapshot = {};
  for (let i = 0; i < first.dom.window.localStorage.length; i++) {
    const k = first.dom.window.localStorage.key(i);
    snapshot[k] = first.dom.window.localStorage.getItem(k);
  }
  assert.ok(snapshot["maximus-panel-v1"], "state should be saved to localStorage");
  first.dom.window.close();

  const second = makeDom(snapshot);
  const doc2 = second.dom.window.document;
  await sleep(50);
  doc2.querySelector('#mainNav button[data-nav="users"]').click();
  assert.ok(doc2.getElementById("usersBody").textContent.includes("پایدار"), "user must survive reload");
  // DoH: click and wait for the button to re-enable (success or clean failure).
  doc2.querySelector('#mainNav button[data-nav="lab"]').click();
  doc2.getElementById("runDoh").click();
  let enabled = false;
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    if (!doc2.getElementById("runDoh").disabled) { enabled = true; break; }
  }
  assert.ok(enabled, "DoH button must re-enable (no hang)");
  assert.equal(doc2.querySelectorAll("#dohResults p").length, 3, "all three resolvers must be reported");
  second.dom.window.close();
}, { timeout: 60000 });

test("servers section: add a server (no password persisted), assign a user to it, remove it", async () => {
  const { dom } = makeDom();
  const { document, localStorage } = dom.window;
  await sleep(50);
  document.querySelector('#mainNav button[data-nav="servers"]').click();
  assert.ok(document.querySelector('section.page[data-page="servers"]').classList.contains("on"));
  assert.ok(document.getElementById("srvEmpty").hidden === false, "empty state shows before any server");
  document.getElementById("srvName").value = "دژ تست";
  document.getElementById("srvHost").value = "203.0.113.10";
  document.getElementById("srvUser").value = "root";
  document.getElementById("srvPassword").value = "hunter2";
  document.getElementById("srvReality").checked = true;
  document.getElementById("addServerForm").dispatchEvent(new dom.window.Event("submit", { cancelable: true }));
  await sleep(50);
  const saved = JSON.parse(localStorage.getItem("maximus-panel-v1"));
  assert.equal(saved.servers.length, 1);
  assert.equal(saved.servers[0].name, "دژ تست");
  assert.equal(saved.servers[0].host, "203.0.113.10");
  assert.equal(saved.servers[0].status, "pending");
  assert.equal(saved.servers[0].protocols.reality, true);
  assert.equal(JSON.stringify(saved).includes("hunter2"), false, "the SSH password must never reach localStorage");
  assert.ok(document.getElementById("srvList").textContent.includes("دژ تست"), "server list shows the new server");
  assert.equal(document.getElementById("srvPassword").value, "", "password field is cleared after submit");
  // Per-user node choice: the new server appears in the add-user node select.
  document.querySelector('#mainNav button[data-nav="users"]').click();
  const nodeSel = document.getElementById("nuNode");
  assert.ok([...nodeSel.options].some((o) => o.value.startsWith("server:")), "node select offers the personal server");
  // Assign the first user to the server: the subscription view must show
  // the server address instead of the Worker domain.
  const userNodeSel = document.querySelector("select.nodeSel");
  assert.ok(userNodeSel, "each user row has a node select");
  userNodeSel.value = [...nodeSel.options].find((o) => o.value.startsWith("server:")).value;
  userNodeSel.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  await sleep(50);
  document.querySelector('#mainNav button[data-nav="sub"]').click();
  assert.ok(document.getElementById("vlessLink").textContent.includes("203.0.113.10"), "server node uses the server address");
  // No REALITY line yet: the public key only exists after the connector
  // generates the keypair ON the server — the panel never invents one.
  assert.ok(!document.getElementById("trojanLink").textContent.includes("security=reality"), "no REALITY line before the server has a key");
  // Import a connector result file (server ready, REALITY public key):
  // the REALITY line must now appear.
  const savedNow = JSON.parse(localStorage.getItem("maximus-panel-v1"));
  const resultJson = JSON.stringify({ server: { ...savedNow.servers[0], status: "ready", realityPublicKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" } });
  const input = document.getElementById("srvImportFile");
  Object.defineProperty(input, "files", { value: [new dom.window.File([resultJson], "test-node.json", { type: "application/json" })] });
  input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  await sleep(50);
  document.querySelector('#mainNav button[data-nav="sub"]').click();
  assert.ok(document.getElementById("trojanLink").textContent.includes("security=reality"), "server node shows the REALITY line once the key exists");
  // Remove the server: its users fall back to the Worker tunnel.
  document.querySelector('#mainNav button[data-nav="servers"]').click();
  document.querySelector('button[data-srv-act="del"]').click();
  await sleep(50);
  const saved2 = JSON.parse(localStorage.getItem("maximus-panel-v1"));
  assert.equal(saved2.servers.length, 0);
  assert.equal(saved2.users[0].node, "worker", "user falls back to the Worker tunnel after removal");
  dom.window.close();
});
