/* Build the paste-only Worker: embed the panel into worker/worker.js.
 *
 * The end user deploys by pasting ONE file into the Cloudflare dashboard
 * (no wrangler, no Pages, no separate asset upload), so the panel UI must
 * live inside worker.js itself. This script runs AFTER scripts/build.mjs
 * (npm run build runs both): it takes the single-file panel at the repo
 * root, replaces the two ~550 KB base64 photos with a tiny inline SVG,
 * MINIFIES the HTML/CSS/JS (the panel must stay small — Cloudflare's
 * free-plan compressed script limit is 1 MB), and injects the result as
 * the PANEL_HTML const in worker/worker.js.
 *
 * Minification is conservative on purpose (no identifier renaming, no
 * statement joining): strip comments, indentation and blank lines,
 * collapse runs of spaces to one, drop whitespace that cannot change
 * meaning. Strings, template literals and regex literals are preserved
 * verbatim by a small tokenizer, newlines are kept one-per-line so
 * automatic semicolon insertion never changes, and <pre> contents are
 * never touched. The vendored QR script (already minified) is skipped.
 * Safety net: every minified <script> block is syntax-checked with
 * `node --check` (build fails on invalid JS), and
 * worker/tests/embed.test.mjs boots the minified embedded panel in
 * jsdom and drives it like a user.
 *
 * Safety: the build FAILS if the gzipped worker.js would exceed 950 KB
 * (50 KB margin under the 1 MB limit) or if a base64 photo survives.
 *
 * Run: npm run build   (or: node scripts/build-worker.mjs, after build.mjs)
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const workerPath = join(root, "worker", "worker.js");

/* Tiny inline SVG placeholder for the two photos (hero + helmet).
 * Same galactic-blue/gold look, ~600 bytes, no network dependency.
 * The text is the brand name, identical in every language. */
const PLACEHOLDER =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='800' height='450'%3E" +
  "%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E" +
  "%3Cstop offset='0' stop-color='%230b1e4b'/%3E%3Cstop offset='1' stop-color='%231e5eff'/%3E" +
  "%3C/linearGradient%3E%3C/defs%3E%3Crect width='800' height='450' fill='url(%23g)'/%3E" +
  "%3Ccircle cx='400' cy='225' r='95' fill='none' stroke='%23d4af37' stroke-width='6'/%3E" +
  "%3Ctext x='400' y='250' font-size='64' text-anchor='middle' fill='%23d4af37' font-family='Georgia,serif'%3EMAXIMUS%3C/text%3E%3C/svg%3E";

const single = readFileSync(join(root, "index.html"), "utf8");
if (!single.includes("Maximus Panel")) throw new Error("build-worker: single-file panel is missing its title");

// Strip the two base64 photos (each ~550-780 KB) and use the placeholder.
const dataUri = /data:image\/webp;base64,[A-Za-z0-9+/=]+/g;
const found = single.match(dataUri) || [];
if (found.length !== 2) throw new Error(`build-worker: expected 2 base64 photos in index.html, found ${found.length}`);
const slim = single.replace(dataUri, PLACEHOLDER);
if (slim.includes("data:image/webp;base64")) throw new Error("build-worker: a base64 photo survived the slimming");
if (!slim.includes("Maximus Panel")) throw new Error("build-worker: slim panel lost its title");

// ---------- conservative minification (see header) ----------
function minifyCSS(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{}:;,>])\s*/g, "$1")
    .replace(/;}/g, "}")
    .trim();
}

// Tokenizer-aware JS minifier: strips comments, indentation and blank
// lines, collapses runs of spaces to one. Strings, template literals
// (verbatim, including ${} nesting) and regex literals (decided by the
// previous significant token) are preserved untouched, and newlines are
// kept one per line so ASI behaviour never changes.
function minifyJS(src) {
  let out = "";
  let i = 0;
  const n = src.length;
  let prevSig = "";
  const isId = (c) => /[A-Za-z0-9_$]/.test(c);
  const regexAllowed = () => {
    if (!prevSig) return true;
    if (["++", "--", ")", "]", "}"].includes(prevSig)) return false;
    if (/^[A-Za-z0-9_$]+$/.test(prevSig)) {
      return ["return", "typeof", "case", "delete", "void", "in", "of", "new", "instanceof", "throw", "else", "do"].includes(prevSig);
    }
    if (prevSig === '"' || prevSig === "'" || prevSig === "`") return false;
    return true;
  };
  while (i < n) {
    const c = src[i];
    const d = src[i + 1] || "";
    if (c === " " || c === "\t" || c === "\r" || c === "\n") {
      let j = i;
      let hasNl = false;
      while (j < n && " \t\r\n".includes(src[j])) { if (src[j] === "\n") hasNl = true; j++; }
      const next = src[j] || "";
      const lastOut = out[out.length - 1] || "";
      if (out.length === 0 || next === "" || [";", ",", ")", "]", "}"].includes(next)) {
        // Drop: leading whitespace, or whitespace before a closer (never significant).
      } else if (["(", "[", "{", ",", ";", ":", "?", "=", "!", "&", "|", "+", "-", "*", "/", "%", "<", ">", "^", "~"].includes(lastOut)) {
        if (isId(next) || next === '"' || next === "'" || next === "`" || next === "+" || next === "-") out += " ";
      } else if (hasNl) {
        out += "\n";
      } else {
        out += " ";
      }
      i = j;
      continue;
    }
    if (c === "/" && d === "/") { while (i < n && src[i] !== "\n") i++; continue; }
    if (c === "/" && d === "*") { i += 2; while (i < n && !(src[i] === "*" && src[i + 1] === "/")) i++; i += 2; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n) { if (src[j] === "\\") j += 2; else if (src[j] === c) { j++; break; } else j++; }
      out += src.slice(i, j);
      prevSig = c;
      i = j;
      continue;
    }
    if (c === "`") {
      let j = i + 1;
      let depth = 0;
      while (j < n) {
        if (src[j] === "\\") { j += 2; continue; }
        if (src[j] === "`" && depth === 0) { j++; break; }
        if (src[j] === "$" && src[j + 1] === "{") { depth++; j += 2; continue; }
        if (src[j] === "}" && depth > 0) { depth--; j++; continue; }
        j++;
      }
      out += src.slice(i, j);
      prevSig = "`";
      i = j;
      continue;
    }
    if (c === "/" && regexAllowed()) {
      let j = i + 1;
      let inClass = false;
      while (j < n) {
        if (src[j] === "\\") { j += 2; continue; }
        if (src[j] === "[") inClass = true;
        if (src[j] === "]") inClass = false;
        if (src[j] === "/" && !inClass) { j++; break; }
        if (src[j] === "\n") break;
        j++;
      }
      while (j < n && /[gimsuy]/.test(src[j])) j++;
      out += src.slice(i, j);
      prevSig = "/";
      i = j;
      continue;
    }
    if (isId(c)) {
      let j = i;
      while (j < n && isId(src[j])) j++;
      out += src.slice(i, j);
      prevSig = src.slice(i, j);
      i = j;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["++", "--", "+=", "-=", "*=", "/=", "%=", "==", "!=", "<=", ">=", "&&", "||", "=>", "**", "<<", ">>"].includes(two)) {
      out += two; prevSig = two; i += 2; continue;
    }
    out += c;
    prevSig = c;
    i++;
  }
  return out;
}

function minifyPanel(html) {
  // HTML: strip comments, collapse whitespace between tags. <pre> blocks
  // are left byte-for-byte alone (their whitespace is content).
  const minHtml = html.replace(/(<pre[\s\S]*?<\/pre>)|<!--[\s\S]*?-->|>\s+</g, (m, pre) =>
    pre ? pre : (m.startsWith("<!--") ? "" : "><"));
  const parts = minHtml.split(/(<style>[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>)/g);
  const scripts = [];
  let out = "";
  for (const p of parts) {
    if (p.startsWith("<style>")) out += "<style>" + minifyCSS(p.slice(7, -8)) + "</style>";
    else if (p.startsWith("<script>")) {
      const js = p.slice(8, -9);
      // Already-minified vendored code (few newlines) is left alone.
      if ((js.match(/\n/g) || []).length < 10) { out += p; continue; }
      const min = minifyJS(js);
      scripts.push(min);
      out += "<script>" + min + "</script>";
    } else out += p;
  }
  // Build fails loudly if minification broke the JS syntax.
  const dir = mkdtempSync(join(tmpdir(), "maximus-mincheck-"));
  try {
    scripts.forEach((js, idx) => {
      const f = join(dir, `script-${idx}.js`);
      writeFileSync(f, js);
      execFileSync(process.execPath, ["--check", f], { stdio: "pipe" });
    });
  } catch (e) {
    throw new Error(`build-worker: minified JS failed node --check: ${e.message}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return out;
}

const minified = minifyPanel(slim);
if (!minified.includes("Maximus Panel")) throw new Error("build-worker: minified panel lost its title");

const worker = readFileSync(workerPath, "utf8");
const startMarker = "// __PANEL_HTML_START__";
const endMarker = "// __PANEL_HTML_END__";
const start = worker.indexOf(startMarker);
const end = worker.indexOf(endMarker);
if (start === -1 || end === -1 || end <= start) {
  throw new Error("build-worker: PANEL_HTML markers not found in worker/worker.js");
}
const before = worker.slice(0, start + startMarker.length);
const after = worker.slice(end);
const injected =
  before +
  "\nconst PANEL_HTML = " +
  JSON.stringify(minified) +
  ";\n" +
  after;
writeFileSync(workerPath, injected);

const raw = Buffer.byteLength(injected, "utf8");
const gzipped = gzipSync(Buffer.from(injected, "utf8")).length;
if (gzipped > 950000) {
  throw new Error(`build-worker: gzipped worker.js is ${gzipped} bytes, over the 950 KB safety limit (1 MB Cloudflare free-plan limit)`);
}
console.log("build-worker ok");
console.log(`  worker/worker.js  (single-file, ${raw} bytes, ${gzipped} bytes gzipped)`);
console.log(`  panel embedded:   ${Buffer.byteLength(minified, "utf8")} bytes (minified, photos replaced by inline SVG)`);
