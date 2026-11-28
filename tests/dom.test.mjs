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

function makeDom(seedStorage) {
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
      window.fetch = globalThis.fetch;
      if (seedStorage) {
        for (const [k, v] of Object.entries(seedStorage)) window.localStorage.setItem(k, v);
      }
    },
  });
  return { dom, darkRects };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("panel boots: 8 sections, stats, no boot errors", async () => {
  const { dom } = makeDom();
  const { document } = dom.window;
  await sleep(50);
  assert.equal(document.querySelectorAll("#mainNav button").length, 8);
  assert.equal(document.title, "Maximus Panel");
  assert.ok(document.querySelector('section.page[data-page="dash"]').classList.contains("on"));
  assert.equal(document.getElementById("stUsers").textContent.trim(), "۴");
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
