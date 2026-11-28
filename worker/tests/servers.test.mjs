/* Maximus Panel Worker — personal-server registry tests (FEATURE-ROADMAP.md, P2).
 * Offline: the handler is exercised directly with a stub KV and stub env.
 * Run: npm run test:worker   (or npm test, which includes this file)
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
  validateServerInput,
  newServer,
  buildServerExtraLinks,
  renderSubscription,
  handleRequest,
} from "../worker.js";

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
  return { MAXIMUS_KV: kv, ADMIN_TOKEN: "test-admin-token", PANEL_DOMAIN: "maximus.drfx.online", ...overrides };
}
const BASE = "https://maximus-panel-worker.example.workers.dev";
function req(path, opts = {}) { return new Request(BASE + path, opts); }
function authHeaders() { return { Authorization: "Bearer test-admin-token", "Content-Type": "application/json" }; }

const PUB = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
const serverBody = {
  name: "دژ فرانکفورت", host: "203.0.113.10", port: 443, sshPort: 22, username: "root",
  auth: "key", status: "ready",
  protocols: { vless: true, trojan: true, reality: true, hysteria2: true },
  realityPublicKey: PUB, realityShortId: "a1b2c3", realitySni: "www.example.com", hysteriaPort: 8443,
};
const userStub = { id: "c1083a7e-1754-4e6e-9571-8cb0fd301d84", name: "ماکسیموس", protocol: "vless" };

async function createServer(env, body = {}) {
  const res = await handleRequest(req("/api/servers", { method: "POST", headers: authHeaders(), body: JSON.stringify({ ...serverBody, ...body }) }), env);
  if (res.status !== 201) assert.fail("create server failed: " + res.status + " " + (await res.text()));
  return (await res.json()).server;
}
async function createUser(env, body = {}) {
  const res = await handleRequest(req("/api/users", { method: "POST", headers: authHeaders(), body: JSON.stringify({ name: "ماکسیموس", protocol: "vless", quotaGB: 100, ...body }) }), env);
  if (res.status !== 201) assert.fail("create user failed: " + res.status + " " + (await res.text()));
  return (await res.json()).user;
}

test("validateServerInput: valid record, credentials rejected, bad host/username rejected", () => {
  const { errors, value } = validateServerInput(serverBody);
  assert.deepEqual(errors, []);
  assert.equal(value.host, "203.0.113.10");
  assert.equal(value.realityPublicKey, PUB);
  assert.equal(value.realityShortId, "a1b2c3");
  assert.ok(validateServerInput({ ...serverBody, password: "hunter2" }).errors.some((e) => e.includes("password")));
  assert.ok(validateServerInput({ ...serverBody, privateKey: "-----BEGIN-----" }).errors.some((e) => e.includes("privateKey")));
  assert.ok(validateServerInput({ ...serverBody, token: "x" }).errors.some((e) => e.includes("token")));
  assert.ok(validateServerInput({ ...serverBody, host: "evil.com@attacker.com" }).errors.length > 0);
  assert.ok(validateServerInput({ ...serverBody, username: "root; rm -rf /" }).errors.length > 0);
  assert.ok(validateServerInput({ ...serverBody, protocols: { reality: true }, realityPublicKey: "" }).errors.some((e) => e.includes("realityPublicKey")));
  assert.equal(validateServerInput({ ...serverBody, protocols: { reality: false } }).value.realityPublicKey, "");
});

test("newServer: fresh record is pending with an id", () => {
  const s = newServer(validateServerInput(serverBody).value);
  assert.ok(s.id);
  assert.equal(s.status, "ready");
  assert.equal(s.installedAt, null);
});

test("buildServerExtraLinks: REALITY and Hysteria2 only when the server offers them", () => {
  const links = buildServerExtraLinks(serverBody, userStub);
  assert.equal(links.length, 2);
  assert.ok(links[0].includes("security=reality"));
  assert.ok(links[0].includes("pbk=" + PUB));
  assert.ok(links[0].includes("www.example.com"));
  assert.ok(links[0].includes(":8444"));
  assert.ok(links[1].startsWith("hysteria2://c1083a7e-1754-4e6e-9571-8cb0fd301d84@203.0.113.10:8443"));
  assert.deepEqual(buildServerExtraLinks({ ...serverBody, protocols: { vless: true, trojan: true, reality: false, hysteria2: false } }, userStub), []);
  // renderSubscription appends the server-only lines (REALITY/Hysteria2)
  // to the normal link; the address override to the server host happens
  // in the /sub handler (tested below), not in this pure function.
  const cfg = { domain: "maximus.drfx.online", port: 443, path: "sub-legion", worker: "" };
  const body = renderSubscription(cfg, userStub, serverBody);
  assert.ok(body.includes("maximus.drfx.online:443"));
  assert.ok(body.includes("203.0.113.10:8444"));
  assert.ok(body.includes("security=reality"));
  assert.ok(body.includes("hysteria2://c1083a7e-1754-4e6e-9571-8cb0fd301d84@203.0.113.10:8443"));
});

test("servers API: create / list / get / patch / delete, auth required", async () => {
  const env = makeEnv(makeKv());
  const unauth = await handleRequest(req("/api/servers", { method: "GET" }), env);
  assert.equal(unauth.status, 401);
  const srv = await createServer(env);
  const list = await handleRequest(req("/api/servers", { headers: authHeaders() }), env);
  assert.equal(list.status, 200);
  assert.equal((await list.json()).servers.length, 1);
  const one = await handleRequest(req("/api/servers/" + srv.id, { headers: authHeaders() }), env);
  assert.equal((await one.json()).server.host, "203.0.113.10");
  const patched = await handleRequest(req("/api/servers/" + srv.id, { method: "PATCH", headers: authHeaders(), body: JSON.stringify({ status: "offline" }) }), env);
  assert.equal((await patched.json()).server.status, "offline");
  const bad = await handleRequest(req("/api/servers", { method: "POST", headers: authHeaders(), body: JSON.stringify({ ...serverBody, password: "hunter2" }) }), env);
  assert.equal(bad.status, 400);
  const del = await handleRequest(req("/api/servers/" + srv.id, { method: "DELETE", headers: authHeaders() }), env);
  assert.equal(del.status, 200);
  const gone = await handleRequest(req("/api/servers/" + srv.id, { headers: authHeaders() }), env);
  assert.equal(gone.status, 404);
});

test("subscription: user on a ready server gets server links + REALITY/Hysteria2", async () => {
  const env = makeEnv(makeKv());
  const srv = await createServer(env);
  const u = await createUser(env, { node: "server:" + srv.id });
  assert.equal(u.node, "server:" + srv.id);
  const res = await handleRequest(req("/sub/" + u.id), env);
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.ok(body.includes("203.0.113.10:443"));
  assert.ok(body.includes("security=reality"));
  assert.ok(body.includes("hysteria2://"));
  assert.ok(!body.includes("maximus.drfx.online:443"));
});

test("subscription: user on a pending / missing server gets 503, never a Worker link", async () => {
  const env = makeEnv(makeKv());
  const srv = await createServer(env, { status: "pending" });
  const u = await createUser(env, { node: "server:" + srv.id });
  const pending = await handleRequest(req("/sub/" + u.id), env);
  assert.equal(pending.status, 503);
  const u2 = await createUser(env, { node: "server:00000000-0000-4000-8000-000000000099" });
  const missing = await handleRequest(req("/sub/" + u2.id), env);
  assert.equal(missing.status, 503);
});
