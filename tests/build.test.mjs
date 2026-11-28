import test from "node:test";
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf8");

test("build succeeds and produces dist + single-file root index.html", () => {
  execSync("node scripts/build.mjs", { cwd: root, stdio: "pipe" });
  for (const p of [
    "dist/index.html", "dist/styles.css", "dist/app.js",
    "dist/lib/x25519.js", "dist/lib/i18n.js", "dist/lib/core.js", "dist/vendor/qrcode.min.js",
    "dist/assets/colosseum.webp", "dist/assets/helmet.webp", "index.html"
  ]) assert.ok(existsSync(join(root, p)), `missing ${p}`);
});

test("no broken QR CDN; base64 images only in the single-file root output", () => {
  // src/ and dist/ must reference images as files; only the single-file
  // root index.html embeds them (it has to be self-contained for Pages).
  for (const p of ["src/index.html", "src/app.js", "src/styles.css", "dist/index.html"]) {
    const t = read(p);
    assert.ok(!t.includes("cdn.jsdelivr.net/npm/qrcode"), `${p}: broken QR CDN is back`);
    assert.ok(!t.includes("data:image/webp;base64"), `${p}: base64 image is back`);
  }
  const rootHtml = read("index.html");
  assert.ok(!rootHtml.includes('src="app.js"'), "root index.html must inline app.js");
  assert.ok(!rootHtml.includes('src="lib/i18n.js"'), "root index.html must inline i18n.js");
  assert.ok(rootHtml.includes("MaximusI18n"), "root index.html must contain the i18n dictionaries");
  assert.ok(rootHtml.includes("<style>"), "root index.html must inline the stylesheet");
  assert.ok(rootHtml.includes("data:image/webp;base64"), "root index.html must embed both images");
  assert.ok(Buffer.byteLength(rootHtml, "utf8") < 2_000_000, "root index.html should stay under 2 MB");
});

test("image sources are valid WebP stored as UTF-8 base64 text", () => {
  // Photos are resized to their display size on purpose (hero 1280px,
  // helmet 420px — the helmet is shown at 210px) so the embedded panel
  // fits Cloudflare's 1 MB compressed script limit with real images.
  const minBytes = { colosseum: 50_000, helmet: 10_000 };
  for (const name of ["colosseum", "helmet"]) {
    const b64 = read(`assets/${name}.webp.b64`).replace(/\s+/g, "");
    const buf = Buffer.from(b64, "base64");
    assert.equal(buf.subarray(0, 4).toString("latin1"), "RIFF");
    assert.equal(buf.subarray(8, 12).toString("latin1"), "WEBP");
    assert.ok(buf.length > minBytes[name], `${name} image too small to be real`);
  }
});

test("vendored QR library is a real standalone QR generator", () => {
  const ctx = { console };
  vm.createContext(ctx);
  vm.runInContext(read("vendor/qrcode.min.js"), ctx);
  assert.equal(typeof ctx.qrcode, "function");
  const qr = ctx.qrcode(0, "M");
  qr.addData("https://maximus.drfx.online/sub-legion/test", "Byte");
  qr.make();
  assert.ok(qr.getModuleCount() >= 21);
});

test("every DOM id used by app.js exists in src/index.html, no duplicate ids", () => {
  const html = read("src/index.html");
  const app = read("src/app.js");
  const ids = [...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, "duplicate id in src/index.html");
  const used = new Set([...app.matchAll(/\$\("([^"]+)"\)/g)].map((m) => m[1]));
  const missing = [...used].filter((id) => !ids.includes(id) && id !== "copyIps");
  // copyIps is created dynamically by the CIDR sampler, not in static HTML.
  assert.deepEqual(missing, [], `app.js references missing ids: ${missing.join(", ")}`);
  // Every <label for="..."> must point at a real control.
  for (const m of html.matchAll(/<label[^>]+for="([^"]+)"/g)) {
    assert.ok(ids.includes(m[1]), `label for="${m[1]}" has no control`);
  }
});

test("CSS braces are balanced", () => {
  const css = read("src/styles.css");
  const open = (css.match(/{/g) || []).length;
  const close = (css.match(/}/g) || []).length;
  assert.equal(open, close, `unbalanced CSS braces: ${open} open vs ${close} close`);
  assert.ok(css.includes('[data-theme="dark"]'), "explicit dark theme tokens missing");
  assert.ok(css.includes(":root:not([data-theme])"), "system theme fallback missing");
});

test("all JS files pass node --check", () => {
  for (const p of ["src/app.js", "src/lib/core.js", "src/lib/x25519.js", "scripts/build.mjs", "scripts/serve.mjs", "scripts/e2e.mjs"]) {
    execSync(`node --check ${p}`, { cwd: root, stdio: "pipe" });
  }
});

test("dist/ and node_modules/ are gitignored build artifacts", () => {
  const lines = read(".gitignore").split("\n").map((l) => l.trim());
  assert.ok(lines.includes("dist/"), ".gitignore must list dist/");
  assert.ok(lines.includes("node_modules/"), ".gitignore must list node_modules/");
  void readdirSync;
});
