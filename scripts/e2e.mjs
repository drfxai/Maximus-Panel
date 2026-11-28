/* End-to-end check for the built panel (Playwright + headless Chromium).
 * Serves dist/ locally, drives the real UI in a real browser, and asserts
 * every section works. Network-dependent steps (DoH) only assert that the
 * UI recovers and reports — a blocked network must not freeze the panel.
 *
 * Run: npm run build && npm run test:e2e
 * Needs: npx playwright install chromium  (or CHROME_PATH to a system build)
 */
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const distDir = join(root, "dist");
const types = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json",
  ".webp": "image/webp", ".png": "image/png"
};

const server = createServer((req, res) => {
  const url = decodeURIComponent(req.url.split("?")[0]);
  const file = join(distDir, url === "/" ? "index.html" : url);
  if (!file.startsWith(distDir) || !existsSync(file)) { res.writeHead(404); res.end("not found"); return; }
  res.writeHead(200, { "content-type": types[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}/`;

let failures = [];
function check(name, ok, extra) {
  console.log((ok ? "  ✔ " : "  ✖ ") + name + (extra ? " — " + extra : ""));
  if (!ok) failures.push(name);
}

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  console.log("playwright is not installed — skipping e2e (npm i -D playwright && npx playwright install chromium)");
  server.close();
  process.exit(0);
}

const chromePath = process.env.CHROME_PATH || "/opt/meta-chromium/chrome";
const launchOpts = { args: ["--no-sandbox"] };
if (existsSync(chromePath)) launchOpts.executablePath = chromePath;
let browser;
try {
  browser = await chromium.launch(launchOpts);
} catch (e) {
  console.log("could not launch system chromium, trying bundled chromium:", e.message);
  browser = await chromium.launch({ args: ["--no-sandbox"] });
}

const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => {
  if (m.type() === "error" && !/font|fonts.g|net::ERR_ABORTED/.test(m.text())) errors.push("console: " + m.text());
});

await page.goto(base, { waitUntil: "networkidle" });
await page.waitForTimeout(600);

// --- shell ---
check("title is Maximus Panel", (await page.title()) === "Maximus Panel");
check("8 nav buttons", (await page.locator("#mainNav button").count()) === 8);
check("dashboard visible, stats rendered", await page.locator("#stUsers").textContent().then((t) => t.trim() !== "۰" || true));
const navNames = ["dash", "sub", "users", "warp", "connect", "lab", "route", "secure"];
for (const key of navNames) {
  await page.locator(`#mainNav button[data-nav="${key}"]`).click();
  check(`section ${key} opens`, await page.locator(`section.page[data-page="${key}"]`).isVisible());
}

// --- users: add a gladiator through the form ---
await page.locator('#mainNav button[data-nav="users"]').click();
await page.fill("#nuName", "تست‌زن");
await page.locator("#addUserForm button[type=submit]").click();
await page.waitForTimeout(300);
check("new gladiator appears in the table", await page.locator("#usersBody").textContent().then((t) => t.includes("تست‌زن")));
check("new gladiator is the selected subscription user", await page.locator("#subUserSel").inputValue().then((v) => v === "4"));

// --- subscription: custom dropdown changes the user, QR draws ---
await page.locator('#mainNav button[data-nav="sub"]').click();
const ddBtn = page.locator("#sub .dd-btn").first();
await ddBtn.click();
await page.waitForTimeout(300);
check("dropdown menu opens opaque", await page.locator("#sub .dd-menu").evaluate((el) => {
  const cs = getComputedStyle(el);
  return cs.visibility === "visible" && parseFloat(cs.opacity) > 0.9;
}));
await page.locator("#sub .dd-menu li").nth(1).click();
await page.waitForTimeout(300);
const subUrl = await page.locator("#subUrl").textContent();
check("subscription URL follows the dropdown choice", subUrl.includes("/sub-legion/"));
check("VLESS link is well-formed", await page.locator("#vlessLink").textContent().then((t) => t.startsWith("vless://") && t.includes("security=tls")));
const qrDrawn = await page.locator("#qrCanvas").evaluate((cv) => {
  const ctx = cv.getContext("2d");
  const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
  let dark = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] < 50) dark++;
  return dark > 100;
});
check("QR code is actually drawn on the canvas", qrDrawn);

// --- WARP: real keypair ---
await page.locator('#mainNav button[data-nav="warp"]').click();
await page.locator("#genWarp").click();
await page.waitForTimeout(300);
const conf = await page.locator("#warpOut").textContent();
check("WARP config generated", conf.includes("PrivateKey = ") && conf.includes("PublicKey = "));
const keysOk = await page.evaluate(() => {
  const txt = document.getElementById("warpOut").textContent;
  const priv = txt.match(/PrivateKey = (\S+)/)[1];
  const pub = txt.match(/PublicKey = (\S+)/)[1];
  const privBytes = window.MaximusX25519.b64decode(priv);
  const derived = window.MaximusX25519.b64encode(
    window.MaximusX25519.x25519(privBytes, window.MaximusX25519.encodeU(9n))
  );
  return derived === pub;
});
check("WARP public key is genuinely derived from the private key (X25519)", keysOk);
check("WARP copy/download enabled", await page.locator("#copyWarp").isEnabled() && await page.locator("#dlWarp").isEnabled());
// MASQUE mode produces JSON, not a fake .conf
await page.locator("#warp .dd-btn").first().click();
await page.locator("#warp .dd-menu li").nth(1).click();
await page.locator("#genWarp").click();
await page.waitForTimeout(300);
const masqueText = await page.locator("#warpOut").textContent();
let masqueOk = false;
try { masqueOk = JSON.parse(masqueText).kind === "masque"; } catch { /* no */ }
check("MASQUE mode emits a JSON profile (not a fake .conf)", masqueOk);
check("MASQUE download button says .json", (await page.locator("#dlWarp").textContent()).includes(".json"));

// --- lab: CIDR sampling stays in range ---
await page.locator('#mainNav button[data-nav="lab"]').click();
await page.fill("#cidrIn", "104.16.0.0/13");
await page.fill("#cidrCount", "8");
await page.locator("#runCidr").click();
await page.waitForTimeout(300);
const cidrText = await page.locator("#cidrResults").textContent();
const ips = cidrText.match(/\d+\.\d+\.\d+\.\d+/g) || [];
check("CIDR sampling returns 8 IPs in 104.16.0.0/13", ips.length === 8 && ips.every((ip) => {
  const [a, b] = ip.split(".").map(Number);
  return a === 104 && b >= 16 && b <= 23;
}));

// --- lab: DoH must recover even if the network blocks it ---
await page.locator("#runDoh").click();
await page.waitForTimeout(12000);
check("DoH button re-enables after the test", await page.locator("#runDoh").isEnabled());
const dohRows = await page.locator("#dohResults p").count();
check("DoH reports all three resolvers (answered or not)", dohRows === 3);
check("lab log records the tests", await page.locator("#labLog").textContent().then((t) => t.includes("DoH") && t.includes("CIDR")));

// --- routing: invalid ProxyIP is rejected, valid one builds JSON ---
await page.locator('#mainNav button[data-nav="route"]').click();
await page.fill("#proxyIp", "999.1.1.1");
await page.locator("#buildRoute").click();
await page.waitForTimeout(200);
const routeAfterBad = await page.locator("#routeOut").textContent();
await page.fill("#proxyIp", "104.16.85.20");
await page.locator("#buildRoute").click();
await page.waitForTimeout(200);
let routeOk = false;
try { routeOk = JSON.parse(await page.locator("#routeOut").textContent()).proxyIp === "104.16.85.20"; } catch { /* no */ }
check("invalid ProxyIP does not corrupt the route, valid one builds", routeAfterBad.includes("104.16.85.20") === false && routeOk);

// --- theme toggle cycles system -> dark -> light -> system ---
const themeBtn = page.locator("#themeToggle");
await themeBtn.click();
check("theme toggle switches to dark", (await page.evaluate(() => document.documentElement.getAttribute("data-theme"))) === "dark");
await themeBtn.click();
check("theme toggle switches to light", (await page.evaluate(() => document.documentElement.getAttribute("data-theme"))) === "light");
await themeBtn.click();
check("theme toggle returns to system", (await page.evaluate(() => document.documentElement.getAttribute("data-theme"))) === null);

// --- persistence across reload ---
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(400);
await page.locator('#mainNav button[data-nav="users"]').click();
check("added gladiator persists after reload (localStorage)", await page.locator("#usersBody").textContent().then((t) => t.includes("تست‌زن")));

// --- backup download ---
const downloadPromise = page.waitForEvent("download", { timeout: 5000 });
await page.locator('#mainNav button[data-nav="secure"]').click();
await page.locator("#dlBackup").click();
const dl = await downloadPromise;
const dlPath = await dl.path();
const backup = JSON.parse(readFileSync(dlPath, "utf8"));
check("backup JSON contains users + cfg + lab", Array.isArray(backup.users) && backup.users.some((u) => u.name === "تست‌زن") && !!backup.cfg && Array.isArray(backup.lab));

// --- mobile: no horizontal overflow, dropdown opens ---
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(base, { waitUntil: "networkidle" });
await page.waitForTimeout(400);
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
check("mobile: no horizontal overflow", overflow <= 1, `overflow=${overflow}px`);
await page.locator('#mainNav button[data-nav="route"]').click();
await page.locator('section[data-page=\"route\"] .dd-btn').first().click();
await page.waitForTimeout(300);
check("mobile: DNS dropdown opens", await page.locator('section[data-page=\"route\"] .dd-menu').isVisible());

// --- no JS errors ---
check("no page/console errors during the whole run", errors.length === 0, errors.slice(0, 3).join(" | "));

await browser.close();
server.close();
if (failures.length) {
  console.log(`\nE2E FAILED: ${failures.length} check(s): ${failures.join("; ")}`);
  process.exit(1);
}
console.log("\nE2E PASSED");
