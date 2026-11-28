/* Maximus Panel Worker — Static Assets tests (panel served by the Worker).
 *
 * One Worker URL is panel + API + subscriptions + tunnel: GET / and
 * every other non-API path fall through to env.ASSETS.fetch() (the
 * built dist/ directory, configured in wrangler.toml [assets]) when
 * the binding exists; without it (dashboard paste of worker.js alone)
 * the panel embedded in worker.js itself (PANEL_HTML) is served.
 * API, subscription, health and tunnel routes always win over the
 * panel. Offline tests — no wrangler, no network.
 * Run: npm run test:worker   (or npm test, which includes this file)
 */
import test from "node:test";
import assert from "node:assert/strict";

import { handleRequest } from "../worker.js";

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
const PANEL_HTML = "<!doctype html><html><head><title>Maximus Panel</title></head><body>panel</body></html>";
function makeAssets(status = 200, body = PANEL_HTML, contentType = "text/html; charset=utf-8") {
  return {
    calls: [],
    async fetch(request) {
      this.calls.push(new URL(request.url).pathname);
      return new Response(body, { status, headers: { "Content-Type": contentType } });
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

test("GET / is served from Static Assets (the panel)", async () => {
  const env = makeEnv(makeKv(), { ASSETS: makeAssets() });
  const res = await handleRequest(req("/"), env);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("Content-Type"), /text\/html/);
  assert.match(await res.text(), /Maximus Panel/);
  assert.deepEqual(env.ASSETS.calls, ["/"]);
});

test("panel files fall through to assets: /app.js, /styles.css, /lib/core.js", async () => {
  const assets = makeAssets(200, "/* app */", "text/javascript; charset=utf-8");
  const env = makeEnv(makeKv(), { ASSETS: assets });
  for (const p of ["/app.js", "/styles.css", "/lib/core.js", "/assets/colosseum.webp"]) {
    const res = await handleRequest(req(p), env);
    assert.equal(res.status, 200, p);
  }
  assert.deepEqual(assets.calls, ["/app.js", "/styles.css", "/lib/core.js", "/assets/colosseum.webp"]);
});

test("API routes win over assets: /api/stats without token is 401, not the panel", async () => {
  const env = makeEnv(makeKv(), { ASSETS: makeAssets() });
  const res = await handleRequest(req("/api/stats"), env);
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, "unauthorized");
  assert.deepEqual(env.ASSETS.calls, []);
});

test("API routes win over assets: /api/users with token answers JSON", async () => {
  const env = makeEnv(makeKv(), { ASSETS: makeAssets() });
  const res = await handleRequest(req("/api/users", { headers: authHeaders() }), env);
  assert.equal(res.status, 200);
  // Fresh KV seeds the default ready-made config (v1.6.5).
  const body = await res.json();
  assert.equal(body.users.length, 1);
  assert.equal(body.users[0].name, "Maximus");
  assert.deepEqual(env.ASSETS.calls, []);
});

test("subscription routes win over assets: /sub/:uuid for an unknown user is 404", async () => {
  const env = makeEnv(makeKv(), { ASSETS: makeAssets() });
  const res = await handleRequest(req("/sub/00000000-0000-4000-8000-000000000000"), env);
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, "user not found");
  assert.deepEqual(env.ASSETS.calls, []);
});

test("health still answers JSON, not the panel", async () => {
  const env = makeEnv(makeKv(), { ASSETS: makeAssets() });
  const res = await handleRequest(req("/health"), env);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).service, "maximus-panel-worker");
  assert.deepEqual(env.ASSETS.calls, []);
});

test("WebSocket upgrades never serve the panel: upgrade to /api/* is 400", async () => {
  const env = makeEnv(makeKv(), { ASSETS: makeAssets() });
  const res = await handleRequest(req("/api/users", { headers: { Upgrade: "websocket", Connection: "Upgrade" } }), env);
  assert.equal(res.status, 400);
  assert.deepEqual(env.ASSETS.calls, []);
});

test("unknown asset path returns the assets 404, not a crash", async () => {
  const assets = makeAssets(404, "not found", "text/plain; charset=utf-8");
  const env = makeEnv(makeKv(), { ASSETS: assets });
  const res = await handleRequest(req("/no-such-page"), env);
  assert.equal(res.status, 404);
  assert.deepEqual(assets.calls, ["/no-such-page"]);
});

test("no ASSETS binding (dashboard paste of worker.js alone): / serves the EMBEDDED panel, API still works", async () => {
  const env = makeEnv(makeKv()); // no ASSETS key at all
  const panel = await handleRequest(req("/"), env);
  assert.equal(panel.status, 200);
  assert.match(panel.headers.get("Content-Type"), /text\/html/);
  assert.match(await panel.text(), /Maximus Panel/);
  const api = await handleRequest(req("/api/users", { headers: authHeaders() }), env);
  assert.equal(api.status, 200);
});

test("non-GET methods never read assets", async () => {
  const env = makeEnv(makeKv(), { ASSETS: makeAssets() });
  const res = await handleRequest(req("/", { method: "POST", body: "{}" }), env);
  assert.equal(res.status, 404);
  assert.deepEqual(env.ASSETS.calls, []);
});
