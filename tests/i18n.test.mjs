/* i18n tests: the panel is English by default, with fa / ru / zh options.
 * Every language dictionary must carry exactly the same keys as English
 * (no missing keys, no extras); fa is rtl, the rest are ltr; the choice
 * persists in localStorage; and switching language in the real built panel
 * re-renders visible text and flips dir. Run: npm test (included).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { JSDOM } from "jsdom";

const require = createRequire(import.meta.url);
const I18n = require("../src/lib/i18n.js");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("dictionaries: en, fa, ru, zh have exactly the same keys", () => {
  const enKeys = I18n.keysOf("en");
  assert.ok(enKeys.length > 300, `English dictionary should be complete, got ${enKeys.length} keys`);
  for (const lang of ["fa", "ru", "zh"]) {
    assert.deepEqual(I18n.keysOf(lang), enKeys, `${lang} keys must match English exactly`);
  }
  // Every key has a non-empty translation in every language.
  for (const lang of ["en", "fa", "ru", "zh"]) {
    for (const key of enKeys) {
      const s = I18n.t(key, lang);
      assert.ok(typeof s === "string" && s.length > 0, `${lang}:${key} must not be empty`);
      assert.notEqual(s, key, `${lang}:${key} must be translated, not the key itself`);
    }
  }
});

test("default language is English; unknown values fall back to English", () => {
  assert.equal(I18n.DEFAULT_LANG, "en");
  assert.equal(I18n.getLang(), "en");
  assert.equal(I18n.resolveLang(""), "en");
  assert.equal(I18n.resolveLang("de"), "en");
  assert.equal(I18n.resolveLang("FA"), "fa");
  assert.equal(I18n.t("nav.dash"), "Command Dashboard");
  assert.equal(I18n.t("nav.dash", "fa"), "داشبورد فرماندهی");
});

test("dir: fa is rtl, en/ru/zh are ltr", () => {
  assert.equal(I18n.dirFor("fa"), "rtl");
  assert.equal(I18n.dirFor("en"), "ltr");
  assert.equal(I18n.dirFor("ru"), "ltr");
  assert.equal(I18n.dirFor("zh"), "ltr");
  assert.equal(I18n.dirFor("xx"), "ltr");
});

test("language choice persists in localStorage", () => {
  // Fresh module instance with a fake localStorage, so the stored value
  // is read at load time exactly like in the browser.
  const src = readFileSync(join(root, "src/lib/i18n.js"), "utf8");
  function loadI18n(store) {
    const sandbox = { localStorage: store, console };
    sandbox.self = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(src, sandbox);
    return sandbox.MaximusI18n;
  }
  const store = {
    data: {},
    getItem(k) { return Object.prototype.hasOwnProperty.call(this.data, k) ? this.data[k] : null; },
    setItem(k, v) { this.data[k] = String(v); },
  };
  const fresh = loadI18n(store);
  assert.equal(fresh.getLang(), "en", "no stored choice -> English default");
  assert.equal(fresh.setLang("ru"), "ru");
  assert.equal(store.data["maximus-panel-lang"], "ru", "choice is written to localStorage");
  const reloaded = loadI18n(store);
  assert.equal(reloaded.getLang(), "ru", "stored choice wins on load");
  assert.equal(reloaded.getStoredLang(), "ru");
});

test("missing key falls back to English, never to an empty string", () => {
  assert.equal(I18n.t("no.such.key", "fa"), "no.such.key");
});

test("numbers format per language locale", () => {
  assert.equal(I18n.formatNum(4, "en"), "4");
  assert.equal(I18n.formatNum(1234, "en"), "1,234");
  // Persian locale uses Eastern Arabic numerals.
  assert.notEqual(I18n.formatNum(4, "fa"), "4");
});

test("language switcher in the built panel re-renders text and flips dir", async () => {
  execSync("node scripts/build.mjs", { cwd: root, stdio: "pipe" });
  const html = readFileSync(join(root, "index.html"), "utf8");
  const dom = new JSDOM(html, {
    url: "http://localhost/",
    runScripts: "dangerously",
    pretendToBeVisual: true,
    beforeParse(window) {
      window.HTMLCanvasElement.prototype.getContext = function () {
        return { fillStyle: "", fillRect() {}, getImageData() { return { data: new Uint8ClampedArray(4) }; } };
      };
      window.matchMedia = () => ({ matches: false, media: "", addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
      window.scrollTo = () => {};
      window.URL.createObjectURL = () => "blob:fake";
      window.URL.revokeObjectURL = () => {};
      window.document.execCommand = () => true;
      window.fetch = globalThis.fetch;
    },
  });
  const { document } = dom.window;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await sleep(50);
  // Default: English, ltr.
  assert.equal(document.documentElement.getAttribute("lang"), "en");
  assert.equal(document.documentElement.getAttribute("dir"), "ltr");
  assert.ok(document.querySelector('h2[data-i18n="sub.title"]').textContent.includes("Subscription"));
  // Switch to Persian: dir flips to rtl, visible text changes, choice persists.
  document.querySelector('#langSwitch button[data-lang="fa"]').click();
  await sleep(50);
  assert.equal(document.documentElement.getAttribute("lang"), "fa");
  assert.equal(document.documentElement.getAttribute("dir"), "rtl");
  assert.ok(document.querySelector('h2[data-i18n="sub.title"]').textContent.includes("اشتراک"));
  assert.equal(dom.window.localStorage.getItem("maximus-panel-lang"), "fa");
  // Switch to Russian: back to ltr.
  document.querySelector('#langSwitch button[data-lang="ru"]').click();
  await sleep(50);
  assert.equal(document.documentElement.getAttribute("dir"), "ltr");
  assert.ok(document.querySelector('h2[data-i18n="sub.title"]').textContent.includes("Подписка"));
  dom.window.close();
});
