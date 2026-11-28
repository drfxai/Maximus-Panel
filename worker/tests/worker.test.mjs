/* Maximus Panel Worker — offline tests (no wrangler, no network).
 *
 * The Worker handler is exercised directly with a stub KV and a stub env.
 * Run: npm run test:worker   (or npm test, which includes this file)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import worker, {
  buildVlessLink,
  buildTrojanLink,
  buildUserLink,
  renderSubscription,
  validateUserInput,
  newUser,
  computeStats,
  configFromEnv,
  timingSafeEqual,
  base64EncodeUtf8,
  handleRequest,
} from "../worker.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/* ---------- stubs ---------- */
function makeKv() {
  const m = new Map();
  return {
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
    async list({ prefix }) {
      return { keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) };
    },
  };
}
function makeEnv(kv, overrides = {}) {
  return {
    MAXIMUS_KV: kv,
    ADMIN_TOKEN: "test-admin-token",
    PANEL_DOMAIN: "maximus.drfx.online",
    ...overrides,
  };
}
const BASE = "https://maximus-panel-worker.example.workers.dev";
function req(path, opts = {}) {
  return new Request(BASE + path, opts);
}
function authHeaders() {
  return { Authorization: "Bearer test-admin-token", "Content-Type": "application/json" };
}
async function createTestUser(env, body = {}) {
  const res = await handleRequest(
    req("/api/users", { method: "POST", headers: authHeaders(), body: JSON.stringify({ name: "ماکسیموس", protocol: "vless", quotaGB: 100, ...body }) }),
    env,
  );
  if (res.status !== 201) assert.fail("create user failed: " + res.status + " " + (await res.text()));
  return (await res.json()).user;
}

/* ---------- link builders: byte-identical to the front-end ---------- */
function loadFrontEndCore() {
  // src/lib/core.js is UMD; run it in a vm so `module` exists.
  const src = readFileSync(join(root, "src", "lib", "core.js"), "utf8");
  const sandbox = { module: { exports: {} }, console };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  return sandbox.MaximusCore;
}

test("VLESS/Trojan links match the front-end builder exactly", () => {
  const C = loadFrontEndCore();
  const cfg = { domain: "maximus.drfx.online", port: 443, path: "sub-legion", worker: "" };
  const user = { id: "c1083a7e-1754-4e6e-9571-8cb0fd301d84", name: "ماکسیموس", proto: "vless" };
  const wcfg = configFromEnv({ PANEL_DOMAIN: "maximus.drfx.online" });
  const wuser = { id: user.id, name: user.name, protocol: "vless", password: user.id };
  assert.equal(buildVlessLink(wcfg, wuser), C.vlessLink(cfg, user));
  assert.equal(buildTrojanLink(wcfg, { ...wuser, protocol: "trojan" }), C.trojanLink(cfg, { ...user, proto: "trojan" }));
  assert.equal(buildUserLink(wcfg, wuser), C.userLink(cfg, user));
  assert.equal(C.subUrl(cfg, user), "https://maximus.drfx.online/sub-legion/c1083a7e-1754-4e6e-9571-8cb0fd301d84");
});

test("configFromEnv: env var wins, else request host, else placeholder", () => {
  assert.equal(configFromEnv({ PANEL_DOMAIN: "vpn.example.com" }, "x.workers.dev").domain, "vpn.example.com");
  assert.equal(configFromEnv({}, "maximus-panel-worker.me.workers.dev").domain, "maximus-panel-worker.me.workers.dev");
  assert.equal(configFromEnv({}).domain, "maximus.drfx.online"); // placeholder, no real domain yet
  assert.equal(configFromEnv({ PANEL_DOMAIN: "vpn.example.com" }).sni, "vpn.example.com");
  assert.equal(configFromEnv({ PANEL_DOMAIN: "vpn.example.com", SNI: "sni.example.com" }).sni, "sni.example.com");
  assert.equal(configFromEnv({ PORT: 8443 }).port, 8443);
  assert.equal(configFromEnv({ PORT: 99999 }).port, 65535); // clamped to the valid port range
});

test("timingSafeEqual compares in constant time and base64 is UTF-8 safe", () => {
  assert.equal(timingSafeEqual("abc", "abc"), true);
  assert.equal(timingSafeEqual("abc", "abd"), false);
  assert.equal(timingSafeEqual("abc", "abcd"), false);
  assert.equal(timingSafeEqual("", ""), true);
  const text = "vless://uuid@host:443#Maximus-ماکسیموس\n";
  assert.equal(Buffer.from(base64EncodeUtf8(text), "base64").toString("utf8"), text);
});

/* ---------- validation ---------- */
test("user validation rejects bad input with clear errors", () => {
  assert.ok(validateUserInput({ protocol: "vless", quotaGB: 10 }).errors.includes("name is required"));
  assert.ok(validateUserInput({ name: "x", protocol: "vmess", quotaGB: 10 }).errors.length > 0);
  assert.ok(validateUserInput({ name: "x", protocol: "vless", quotaGB: -1 }).errors.length > 0);
  assert.ok(validateUserInput({ name: "x", protocol: "vless", quotaGB: 10, expiry: "not-a-date" }).errors.length > 0);
  assert.equal(validateUserInput({ name: "  ماکسیموس ", protocol: "trojan", quotaGB: 50, expiry: null }).errors.length, 0);
  const partial = validateUserInput({ quotaGB: 5 }, { partial: true });
  assert.equal(partial.errors.length, 0);
  assert.equal(partial.value.quotaGB, 5);
  assert.equal(validateUserInput(null).errors.length, 1);
});

test("newUser generates a uuid and uses it as the Trojan password", () => {
  const u = newUser({ name: "a", protocol: "trojan", quotaGB: 10 });
  assert.match(u.id, /^[0-9a-f-]{36}$/);
  assert.equal(u.password, u.id);
  assert.equal(u.usedBytes, 0);
  assert.equal(u.enabled, true);
});

/* ---------- handler: health, auth, CORS ---------- */
test("health is public; /api/* requires the Bearer token", async () => {
  const env = makeEnv(makeKv());
  const health = await handleRequest(req("/health"), env);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).ok, true);

  const noAuth = await handleRequest(req("/api/users"), env);
  assert.equal(noAuth.status, 401);
  const wrong = await handleRequest(req("/api/users", { headers: { Authorization: "Bearer nope" } }), env);
  assert.equal(wrong.status, 401);
  const ok = await handleRequest(req("/api/users", { headers: authHeaders() }), env);
  assert.equal(ok.status, 200);
  // A fresh Worker seeds the default ready-made config on first list.
  const seeded = (await ok.json()).users;
  assert.equal(seeded.length, 1);
  assert.equal(seeded[0].name, "Maximus");

  const preflight = await handleRequest(req("/api/users", { method: "OPTIONS" }), env);
  assert.equal(preflight.status, 204);
  assert.ok(preflight.headers.get("Access-Control-Allow-Origin"));
});

test("default ready-made config: first list seeds one Maximus user, never again", async () => {
  const env = makeEnv(makeKv());
  const first = await handleRequest(req("/api/users", { headers: authHeaders() }), env);
  assert.equal(first.status, 200);
  const users = (await first.json()).users;
  assert.equal(users.length, 1);
  const d = users[0];
  assert.equal(d.name, "Maximus");
  assert.equal(d.protocol, "vless");
  assert.equal(d.quotaGB, 50);
  assert.equal(d.status, "active");
  assert.equal(d.node, "worker");
  assert.match(d.id, /^[0-9a-f-]{36}$/);
  const ttl = Date.parse(d.expiry) - Date.now();
  assert.ok(ttl > 29 * 86400000 && ttl <= 30 * 86400000 + 60000, `expiry should be ~30 days, got ${ttl}ms`);
  // Second list: same user, no duplicate.
  const second = await handleRequest(req("/api/users", { headers: authHeaders() }), env);
  const users2 = (await second.json()).users;
  assert.equal(users2.length, 1);
  assert.equal(users2[0].id, d.id);
  // The ready config is retrievable and a valid VLESS link.
  const sub = await handleRequest(req("/sub/" + d.id), env);
  assert.equal(sub.status, 200);
  assert.ok((await sub.text()).startsWith("vless://" + d.id + "@"));
  // Deleting it does NOT re-seed: an empty list stays empty.
  await handleRequest(req("/api/users/" + d.id, { method: "DELETE", headers: authHeaders() }), env);
  assert.deepEqual((await (await handleRequest(req("/api/users", { headers: authHeaders() }), env)).json()).users, []);
});

test("no default user is added to an existing setup", async () => {
  const env = makeEnv(makeKv());
  await createTestUser(env);
  const list = await handleRequest(req("/api/users", { headers: authHeaders() }), env);
  assert.equal((await list.json()).users.length, 1);
});

test("panel load seeds the default user; panel still loads with no KV", async () => {
  const env = makeEnv(makeKv());
  const panel = await handleRequest(req("/"), env);
  assert.equal(panel.status, 200);
  assert.match(await panel.text(), /Maximus Panel/);
  const list = await handleRequest(req("/api/users", { headers: authHeaders() }), env);
  assert.equal((await list.json()).users.length, 1);
  // No KV binding: the panel still loads (no crash, no 500).
  const noKv = { ADMIN_TOKEN: "test-admin-token" };
  const panelNoKv = await handleRequest(req("/"), noKv);
  assert.equal(panelNoKv.status, 200);
});

test("admin token from KV key admin:token when no ADMIN_TOKEN secret", async () => {
  // A secret_text binding breaks worker startup on some accounts (live
  // 1101, 2026-11-28) — the token can live in KV instead. Env secret
  // still wins when both are set; no token anywhere fails closed (500).
  const kv = makeKv();
  await kv.put("admin:token", "kv-admin-token");
  const env = { MAXIMUS_KV: kv, PANEL_DOMAIN: "maximus.drfx.online" }; // no ADMIN_TOKEN
  const ok = await handleRequest(req("/api/users", { headers: { Authorization: "Bearer kv-admin-token" } }), env);
  assert.equal(ok.status, 200);
  const wrong = await handleRequest(req("/api/users", { headers: { Authorization: "Bearer wrong" } }), env);
  assert.equal(wrong.status, 401);
  const none = await handleRequest(req("/api/users"), env);
  assert.equal(none.status, 401);

  const kvEmpty = makeKv();
  const envNoToken = { MAXIMUS_KV: kvEmpty, PANEL_DOMAIN: "maximus.drfx.online" };
  const missing = await handleRequest(req("/api/users", { headers: authHeaders() }), envNoToken);
  assert.equal(missing.status, 500);

  // Env secret takes precedence over the KV token.
  const envBoth = makeEnv(kv); // ADMIN_TOKEN=test-admin-token + KV has kv-admin-token
  const envOk = await handleRequest(req("/api/users", { headers: authHeaders() }), envBoth);
  assert.equal(envOk.status, 200);
  const kvRejected = await handleRequest(req("/api/users", { headers: { Authorization: "Bearer kv-admin-token" } }), envBoth);
  assert.equal(kvRejected.status, 401);
});

test("unknown routes serve the embedded panel, bad JSON gives clean 400 without internals", async () => {
  const env = makeEnv(makeKv());
  // Unknown GET routes fall through to the embedded panel (single-page
  // app behaviour) — never a stack trace or internals.
  const nf = await handleRequest(req("/nope"), env);
  assert.equal(nf.status, 200);
  assert.match(await nf.text(), /Maximus Panel/);
  const bad = await handleRequest(
    req("/api/users", { method: "POST", headers: authHeaders(), body: "{not json" }),
    env,
  );
  assert.equal(bad.status, 400);
});

test("missing KV binding is a clean 500, not a stack trace", async () => {
  const env = { ADMIN_TOKEN: "test-admin-token" }; // no MAXIMUS_KV
  const res = await handleRequest(req("/api/users", { headers: authHeaders() }), env);
  assert.equal(res.status, 500);
  assert.ok(!(await res.text()).includes(" at "));
});

/* ---------- CRUD + reset + stats ---------- */
test("full user lifecycle: create, get, patch, reset, stats, delete", async () => {
  const env = makeEnv(makeKv());
  const user = await createTestUser(env);
  assert.match(user.id, /^[0-9a-f-]{36}$/);
  assert.equal(user.protocol, "vless");

  const get = await handleRequest(req("/api/users/" + user.id, { headers: authHeaders() }), env);
  assert.equal(get.status, 200);
  assert.equal((await get.json()).user.name, "ماکسیموس");

  const patch = await handleRequest(
    req("/api/users/" + user.id, { method: "PATCH", headers: authHeaders(), body: JSON.stringify({ quotaGB: 250, enabled: false }) }),
    env,
  );
  assert.equal(patch.status, 200);
  const patched = (await patch.json()).user;
  assert.equal(patched.quotaGB, 250);
  assert.equal(patched.enabled, false);

  const badPatch = await handleRequest(
    req("/api/users/" + user.id, { method: "PATCH", headers: authHeaders(), body: JSON.stringify({ quotaGB: -5 }) }),
    env,
  );
  assert.equal(badPatch.status, 400);

  await createTestUser(env, { name: "دوم", protocol: "trojan", quotaGB: 10 });
  const stats = await handleRequest(req("/api/stats", { headers: authHeaders() }), env);
  const s = await stats.json();
  assert.equal(s.total, 2);
  assert.equal(s.disabled, 1);
  assert.equal(s.totalQuotaGB, 260);

  // Reset rotates uuid + password; the old id is gone.
  const reset = await handleRequest(req("/api/users/" + user.id + "/reset", { method: "POST", headers: authHeaders() }), env);
  assert.equal(reset.status, 200);
  const fresh = (await reset.json()).user;
  assert.notEqual(fresh.id, user.id);
  assert.notEqual(fresh.password, user.password);
  const oldGet = await handleRequest(req("/api/users/" + user.id, { headers: authHeaders() }), env);
  assert.equal(oldGet.status, 404);

  const del = await handleRequest(req("/api/users/" + fresh.id, { method: "DELETE", headers: authHeaders() }), env);
  assert.equal(del.status, 200);
  assert.equal((await del.json()).deleted, true);
  const after = await handleRequest(req("/api/stats", { headers: authHeaders() }), env);
  assert.equal((await after.json()).total, 1);
});

test("create validation errors are 400s from the API", async () => {
  const env = makeEnv(makeKv());
  const res = await handleRequest(
    req("/api/users", { method: "POST", headers: authHeaders(), body: JSON.stringify({ name: "", protocol: "vless", quotaGB: 10 }) }),
    env,
  );
  assert.equal(res.status, 400);
  assert.ok((await res.json()).error.includes("name"));
});

/* ---------- subscriptions ---------- */
test("subscription: plain text, base64, domain override, workers.dev default", async () => {
  const env = makeEnv(makeKv());
  const user = await createTestUser(env);

  const plain = await handleRequest(req("/sub/" + user.id), env);
  assert.equal(plain.status, 200);
  const text = await plain.text();
  assert.ok(text.startsWith("vless://" + user.id + "@maximus.drfx.online:443"), text);
  assert.ok(text.endsWith("\n"));

  const b64 = await handleRequest(req("/sub/" + user.id + "?format=base64"), env);
  assert.equal(b64.status, 200);
  assert.equal(Buffer.from(await b64.text(), "base64").toString("utf8"), text);

  // The panel's manual Domain field overrides the env var.
  const overridden = await handleRequest(req("/sub/" + user.id + "?domain=my-server.example.com"), env);
  assert.ok((await overridden.text()).includes("@my-server.example.com:443"));

  // Invalid domain override is rejected, not silently used.
  const badDomain = await handleRequest(req("/sub/" + user.id + "?domain=not a domain!!"), env);
  assert.equal(badDomain.status, 400);

  // With no PANEL_DOMAIN env var, the Worker's own host is the fallback.
  const envNoDomain = makeEnv(makeKv(), { PANEL_DOMAIN: "" });
  const user2 = await createTestUser(envNoDomain);
  const fallback = await handleRequest(
    new Request("https://maximus-panel-worker.me.workers.dev/sub/" + user2.id),
    envNoDomain,
  );
  assert.ok((await fallback.text()).includes("@maximus-panel-worker.me.workers.dev:443"));

  // Unknown uuid -> 404.
  const missing = await handleRequest(req("/sub/00000000-0000-0000-0000-000000000000"), env);
  assert.equal(missing.status, 404);
});

test("subscription refuses disabled and expired users", async () => {
  const env = makeEnv(makeKv());
  const disabled = await createTestUser(env, { name: "off" });
  await handleRequest(
    req("/api/users/" + disabled.id, { method: "PATCH", headers: authHeaders(), body: JSON.stringify({ enabled: false }) }),
    env,
  );
  assert.equal((await handleRequest(req("/sub/" + disabled.id), env)).status, 403);

  const expired = await createTestUser(env, { name: "old", expiry: "2020-01-01T00:00:00.000Z" });
  assert.equal((await handleRequest(req("/sub/" + expired.id), env)).status, 403);

  const stats = await handleRequest(req("/api/stats", { headers: authHeaders() }), env);
  assert.equal((await stats.json()).expired, 1);
});

test("computeStats counts active/disabled/expired and sums quota", () => {
  const now = Date.now();
  const users = [
    { quotaGB: 10, usedBytes: 1e9, enabled: true, expiry: null },
    { quotaGB: 20, usedBytes: 2e9, enabled: false, expiry: null },
    { quotaGB: 30, usedBytes: 0, enabled: true, expiry: new Date(now - 1000).toISOString() },
  ];
  const s = computeStats(users, now);
  assert.equal(s.total, 3);
  assert.equal(s.active, 1);
  assert.equal(s.disabled, 1);
  assert.equal(s.expired, 1);
  assert.equal(s.totalQuotaGB, 60);
  assert.equal(s.totalUsedGB, 3);
});

/* ---------- auto-disable on quota ---------- */
test("subscription stops when quota is exceeded; stats count it", async () => {
  const env = makeEnv(makeKv());
  const user = await createTestUser(env, { name: "heavy", quotaGB: 10 });
  // Under quota: works.
  assert.equal((await handleRequest(req("/sub/" + user.id), env)).status, 200);
  // Simulate 10 GiB used (reported by the server, not measured here).
  await handleRequest(
    req("/api/users/" + user.id, { method: "PATCH", headers: authHeaders(), body: JSON.stringify({ usedBytes: 10 * 1e9 }) }),
    env,
  );
  const blocked = await handleRequest(req("/sub/" + user.id), env);
  assert.equal(blocked.status, 403);
  assert.ok((await blocked.json()).error.includes("quota"));
  const stats = await handleRequest(req("/api/stats", { headers: authHeaders() }), env);
  const s = await stats.json();
  assert.equal(s.quotaExceeded, 1);
  assert.equal(s.active, 0);
  // quotaGB 0 = unlimited: never blocked by quota.
  const free = await createTestUser(env, { name: "free", quotaGB: 0 });
  await handleRequest(
    req("/api/users/" + free.id, { method: "PATCH", headers: authHeaders(), body: JSON.stringify({ usedBytes: 999 * 1e9 }) }),
    env,
  );
  assert.equal((await handleRequest(req("/sub/" + free.id), env)).status, 200);
});

/* ---------- multi-format subscriptions ---------- */
test("Clash and Sing-box subscriptions render correctly, explicit and by User-Agent", async () => {
  const env = makeEnv(makeKv());
  const user = await createTestUser(env, { name: "ماکسیموس", protocol: "vless", quotaGB: 50 });

  const clash = await handleRequest(req("/sub/" + user.id + "?format=clash"), env);
  assert.equal(clash.status, 200);
  assert.ok(clash.headers.get("Content-Type").includes("yaml"));
  const yaml = await clash.text();
  assert.ok(yaml.includes("type: vless"));
  assert.ok(yaml.includes("uuid: " + user.id));
  assert.ok(yaml.includes("server: maximus.drfx.online"));
  assert.ok(yaml.includes("network: ws"));

  const trojan = await createTestUser(env, { name: "tro", protocol: "trojan", quotaGB: 5 });
  const clashTrojan = await handleRequest(req("/sub/" + trojan.id + "?format=clash"), env);
  assert.ok((await clashTrojan.text()).includes("password: " + JSON.stringify(trojan.id)));

  const singbox = await handleRequest(req("/sub/" + user.id + "?format=singbox"), env);
  assert.equal(singbox.status, 200);
  const sb = JSON.parse(await singbox.text());
  assert.equal(sb.outbounds[0].type, "vless");
  assert.equal(sb.outbounds[0].uuid, user.id);
  assert.equal(sb.outbounds[0].server, "maximus.drfx.online");
  assert.equal(sb.outbounds[0].transport.type, "ws");

  // Auto-detect: Clash client gets YAML, Sing-box client gets JSON.
  const uaClash = await handleRequest(req("/sub/" + user.id, { headers: { "User-Agent": "ClashMeta/1.0" } }), env);
  assert.ok((await uaClash.text()).startsWith("proxies:"));
  const uaSing = await handleRequest(req("/sub/" + user.id, { headers: { "User-Agent": "sing-box/1.11" } }), env);
  assert.equal(JSON.parse(await uaSing.text()).outbounds[0].type, "vless");
  // Unknown format is a clean 400.
  const bad = await handleRequest(req("/sub/" + user.id + "?format=xml"), env);
  assert.equal(bad.status, 400);
});

/* ---------- hidden admin path ---------- */
test("ADMIN_PATH hides the API: plain /api 404s, prefixed path works", async () => {
  const env = makeEnv(makeKv(), { ADMIN_PATH: "admin-x7k2" });
  const plain = await handleRequest(req("/api/users", { headers: authHeaders() }), env);
  assert.equal(plain.status, 404);
  const hidden = await handleRequest(req("/admin-x7k2/api/users", { headers: authHeaders() }), env);
  assert.equal(hidden.status, 200);
  // Health and subscriptions are unaffected by the prefix.
  assert.equal((await handleRequest(req("/health"), env)).status, 200);
  // Creating through the hidden prefix works.
  const created = await handleRequest(
    req("/admin-x7k2/api/users", { method: "POST", headers: authHeaders(), body: JSON.stringify({ name: "hidden", protocol: "vless", quotaGB: 10 }) }),
    env,
  );
  assert.equal(created.status, 201);
  const user = (await created.json()).user;
  assert.ok(user.id);
  assert.equal((await handleRequest(req("/sub/" + user.id), env)).status, 200);
});
