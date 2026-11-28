/* Build Maximus Panel.
 *
 * Source of truth is src/. The build produces two deployable outputs:
 *   dist/        — modular site (index.html + styles.css + app.js + lib/ +
 *                  vendor/ + assets/) for Cloudflare Pages / any static host.
 *   index.html   — single-file distribution at the repo root (CSS and JS
 *                  inlined; the two images are embedded as data URIs, so the
 *                  file is ~1.6 MB but fully self-contained). GitHub Pages
 *                  can serve the repo root directly.
 *
 * Images are stored in the repo as base64 TEXT (assets/*.webp.b64) because
 * the GitHub snapshot push used for this repo only accepts UTF-8 files;
 * the build decodes them into dist/assets/*.webp and embeds them in the
 * single-file output.
 *
 * Run: npm run build
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "src");
const dist = join(root, "dist");

function read(p) { return readFileSync(join(root, p), "utf8"); }
function mustNotContain(text, needle, where) {
  if (text.includes(needle)) throw new Error(`build: forbidden content in ${where}: ${needle}`);
}

const html = read("src/index.html");
const css = read("src/styles.css");
const x25519 = read("src/lib/x25519.js");
const i18n = read("src/lib/i18n.js");
const core = read("src/lib/core.js");
const app = read("src/app.js");
const qr = read("vendor/qrcode.min.js");

// The old panel inlined two ~550 KB base64 images and loaded QR from a
// 404 CDN URL. Neither may come back.
for (const [name, text] of [["src/index.html", html], ["src/app.js", app], ["src/styles.css", css]]) {
  mustNotContain(text, "data:image/webp;base64", name);
  mustNotContain(text, "cdn.jsdelivr.net/npm/qrcode", name);
}
for (const [name, text] of [["x25519.js", x25519], ["i18n.js", i18n], ["core.js", core], ["app.js", app], ["qrcode.min.js", qr]]) {
  if (text.includes("</script")) throw new Error(`build: ${name} contains "</script" and cannot be inlined safely`);
}

// ---------- images: base64 text in repo -> real webp in dist ----------
function loadImage(name) {
  const b64 = read(`assets/${name}.webp.b64`).replace(/\s+/g, "");
  const buf = Buffer.from(b64, "base64");
  if (buf.subarray(0, 4).toString("latin1") !== "RIFF" || buf.subarray(8, 12).toString("latin1") !== "WEBP") {
    throw new Error(`build: assets/${name}.webp.b64 is not a valid WebP image`);
  }
  return { b64, buf };
}
const colosseum = loadImage("colosseum");
const helmet = loadImage("helmet");

// ---------- dist (modular) ----------
mkdirSync(join(dist, "lib"), { recursive: true });
mkdirSync(join(dist, "vendor"), { recursive: true });
mkdirSync(join(dist, "assets"), { recursive: true });
const distHtml = html
  .replaceAll("../vendor/qrcode.min.js", "vendor/qrcode.min.js")
  .replaceAll("../assets/", "assets/");
writeFileSync(join(dist, "index.html"), distHtml);
writeFileSync(join(dist, "styles.css"), css);
writeFileSync(join(dist, "app.js"), app);
writeFileSync(join(dist, "lib", "x25519.js"), x25519);
writeFileSync(join(dist, "lib", "i18n.js"), i18n);
writeFileSync(join(dist, "lib", "core.js"), core);
writeFileSync(join(dist, "vendor", "qrcode.min.js"), qr);
writeFileSync(join(dist, "assets", "colosseum.webp"), colosseum.buf);
writeFileSync(join(dist, "assets", "helmet.webp"), helmet.buf);

// ---------- root index.html (single file) ----------
const single = html
  .replace('<link rel="stylesheet" href="styles.css" />', `<style>\n${css}\n</style>`)
  .replace('<script src="../vendor/qrcode.min.js"></script>', `<script>\n${qr}\n</script>`)
  .replace('<script src="lib/x25519.js"></script>', `<script>\n${x25519}\n</script>`)
  .replace('<script src="lib/i18n.js"></script>', `<script>\n${i18n}\n</script>`)
  .replace('<script src="lib/core.js"></script>', `<script>\n${core}\n</script>`)
  .replace('<script src="app.js"></script>', `<script>\n${app}\n</script>`)
  .replace("../assets/colosseum.webp", `data:image/webp;base64,${colosseum.b64}`)
  .replace("../assets/helmet.webp", `data:image/webp;base64,${helmet.b64}`);
if (single.includes('src="app.js"') || single.includes('src="lib/i18n.js"') || single.includes('href="styles.css"') || single.includes("../assets/")) {
  throw new Error("build: single-file output still references external src files");
}
writeFileSync(join(root, "index.html"), single);

// ---------- validate referenced local files ----------
for (const p of ["assets/colosseum.webp.b64", "assets/helmet.webp.b64", "vendor/qrcode.min.js"]) {
  if (!existsSync(join(root, p))) throw new Error(`build: missing ${p}`);
}
for (const p of ["assets/colosseum.webp", "assets/helmet.webp", "vendor/qrcode.min.js"]) {
  if (!existsSync(join(dist, p))) throw new Error(`build: missing dist/${p}`);
}

console.log("build ok");
console.log("  dist/index.html  (modular site)");
console.log("  index.html       (single-file, " + Buffer.byteLength(single, "utf8") + " bytes)");
