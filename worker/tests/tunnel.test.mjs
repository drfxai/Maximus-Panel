/* Maximus Panel Worker — tunnel tests (offline, no wrangler, no network).
 *
 * The VLESS/Trojan header parsers, the SHA-224 implementation and the
 * user gating are exercised directly. The live socket is mocked:
 * plain Node has no `cloudflare:sockets`, so handleTunnel is driven
 * with a fake WebSocketPair and a fake TCP socket passed via deps.
 * Run: npm run test:worker   (or npm test, which includes this file)
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const C = require("../../src/lib/core.js");

import {
  sha224Hex,
  uuidToBytes,
  bytesToUuid,
  parseAddress,
  parseVlessHeader,
  parseTrojanHeader,
  parseTunnelFirstChunk,
  base64UrlDecode,
  decodeEarlyData,
  findTunnelUser,
  handleTunnel,
  handleRequest,
  configFromEnv,
  buildVlessLink,
  buildTrojanLink,
  renderClashSubscription,
  renderSingboxSubscription,
} from "../worker.js";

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
  return { MAXIMUS_KV: kv, ADMIN_TOKEN: "test-admin-token", PANEL_DOMAIN: "", ...overrides };
}
const BASE = "https://maximus-panel-worker.example.workers.dev";
const UUID = "c1083a7e-1754-4e6e-9571-8cb0fd301d84";
const OTHER_UUID = "11111111-2222-3333-4444-555555555555";

async function seedUser(kv, overrides = {}) {
  const user = {
    id: UUID,
    name: "ماکسیموس",
    protocol: "vless",
    password: UUID,
    quotaGB: 100,
    usedBytes: 0,
    expiry: null,
    enabled: true,
    createdAt: new Date().toISOString(),
    note: "",
    ...overrides,
  };
  await kv.put("user:" + user.id, JSON.stringify(user));
  await kv.put("users:index", JSON.stringify([user.id]));
  return user;
}

/* Fake WebSocketPair for Node: pair[0] is the client side (returned in
 * the 101 Response), pair[1] is the server side the Worker drives. */
class FakeWS {
  constructor() {
    this.listeners = new Map();
    this.sent = [];
    this.closed = null;
    this.accepted = false;
  }
  accept() { this.accepted = true; }
  send(data) {
    // A send on one side of the pair is received on the other side.
    if (this.peer) this.peer.sent.push(data);
    else this.sent.push(data);
  }
  close(code = 1000, reason = "") {
    if (this.closed) return;
    this.closed = { code, reason };
    this._emit("close", {});
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }
  _emit(type, event) {
    for (const fn of [...(this.listeners.get(type) || [])]) fn(event);
  }
  _receive(data) { this._emit("message", { data }); }
}
class FakeWebSocketPair {
  constructor() {
    this[0] = new FakeWS();
    this[1] = new FakeWS();
    this[0].peer = this[1];
    this[1].peer = this[0];
  }
}

function installFakePair() {
  const pairs = [];
  const RealPair = globalThis.WebSocketPair;
  globalThis.WebSocketPair = class extends FakeWebSocketPair {
    constructor() { super(); pairs.push(this); }
  };
  return {
    pairs,
    restore() {
      if (RealPair === undefined) delete globalThis.WebSocketPair;
      else globalThis.WebSocketPair = RealPair;
    },
  };
}

function makeFakeSocket() {
  const written = [];
  const calls = [];
  let controller = null;
  const readable = new ReadableStream({
    start(c) { controller = c; },
    cancel() {},
  });
  const writable = new WritableStream({
    write(chunk) { written.push(new Uint8Array(chunk)); },
  });
  const socket = {
    readable,
    writable,
    opened: Promise.resolve(),
    closed: Promise.resolve(),
    close() { try { controller?.close(); } catch { /* already closed */ } },
  };
  return {
    socket,
    written,
    calls,
    connect({ hostname, port }) {
      calls.push({ hostname, port });
      return socket;
    },
    push(text) { controller.enqueue(new TextEncoder().encode(text)); },
    closeDown() { try { controller.close(); } catch { /* ignore */ } },
  };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/* Build a VLESS first chunk: version 0, uuid, no addon, TCP, port, address. */
function vlessChunk({ uuid = UUID, address = "example.com", port = 443, payload = "hello", command = 1, version = 0 } = {}) {
  const isIpv4 = typeof address === "string" && /^[0-9.]+$/.test(address) && address.split(".").length === 4;
  const addr = isIpv4
    ? [1, ...address.split(".").map(Number)]
    : address === "::1"
      ? [3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1] // type 3 + 16 address bytes (::1)
      : [2, address.length, ...new TextEncoder().encode(address)];
  const body = [
    version, ...uuidToBytes(uuid), 0, command,
    (port >> 8) & 0xff, port & 0xff, ...addr,
    ...new TextEncoder().encode(payload),
  ];
  return new Uint8Array(body);
}

function trojanChunk({ password = UUID, address = "example.com", port = 443, payload = "hello", command = 1 } = {}) {
  const hash = sha224Hex(password);
  const addr = [2, address.length, ...new TextEncoder().encode(address)];
  const body = [
    ...new TextEncoder().encode(hash), 0x0d, 0x0a, command, ...addr,
    (port >> 8) & 0xff, port & 0xff, 0x0d, 0x0a,
    ...new TextEncoder().encode(payload),
  ];
  return new Uint8Array(body);
}

/* ---------- SHA-224 ---------- */
test("sha224Hex matches Node's crypto and the known test vectors", () => {
  assert.equal(sha224Hex(""), "d14a028c2a3a2bc9476102bb288234c415a2b01f828ea62ac5b3e42f");
  assert.equal(sha224Hex("abc"), "23097d223405d8228642a477bda255b32aadbce4bda0b3f7e36c9da7");
  for (const s of ["test-password", UUID, "ماکسیموس", "a".repeat(200)]) {
    assert.equal(sha224Hex(s), createHash("sha224").update(s).digest("hex"));
  }
  assert.equal(bytesToUuid(uuidToBytes(UUID)), UUID);
});

/* ---------- VLESS header parsing ---------- */
test("parseVlessHeader: domain, IPv4 and IPv6 addresses", () => {
  const domain = parseVlessHeader(vlessChunk({ address: "example.com", port: 8443, payload: "hello" }));
  assert.equal(domain.error, undefined);
  assert.equal(domain.protocol, "vless");
  assert.equal(domain.uuid, UUID);
  assert.equal(domain.address, "example.com");
  assert.equal(domain.port, 8443);
  assert.equal(new TextDecoder().decode(vlessChunk({ payload: "hello" }).subarray(domain.payloadOffset)), "hello");

  const ip = parseVlessHeader(vlessChunk({ address: "93.184.216.34", payload: "" }));
  assert.equal(ip.address, "93.184.216.34");
  assert.equal(ip.port, 443);

  const v6 = parseVlessHeader(vlessChunk({ address: "::1", payload: "" }));
  assert.equal(v6.address, "0:0:0:0:0:0:0:1");
});

test("parseVlessHeader rejects UDP, truncated and unknown-address input", () => {
  assert.ok(parseVlessHeader(vlessChunk({ command: 2 })).error.includes("UDP"));
  assert.ok(parseVlessHeader(new Uint8Array([0, 1, 2])).error);
  assert.ok(parseVlessHeader(vlessChunk({ address: "example.com" }).subarray(0, 20)).error);
  // Bad address type.
  const bad = vlessChunk({ address: "example.com" });
  bad[21] = 9; // address-type byte (version 0 + uuid 16 + addon 1 + cmd 1 + port 2 = 21)
  assert.ok(parseVlessHeader(bad).error);
});

test("parseAddress handles all three address types", () => {
  assert.deepEqual(parseAddress(new Uint8Array([1, 1, 2, 3, 4]), 0), { address: "1.2.3.4", offset: 5 });
  assert.deepEqual(parseAddress(new Uint8Array([2, 3, 97, 98, 99]), 0), { address: "abc", offset: 5 });
  assert.ok(parseAddress(new Uint8Array([9]), 0).error);
  assert.ok(parseAddress(new Uint8Array([2, 5, 97]), 0).error);
});

/* ---------- Trojan header parsing ---------- */
test("parseTrojanHeader: valid header, wrong hash shape, missing CRLF", () => {
  const ok = parseTrojanHeader(trojanChunk({ password: UUID, payload: "hi" }));
  assert.equal(ok.error, undefined);
  assert.equal(ok.protocol, "trojan");
  assert.equal(ok.passwordHash, createHash("sha224").update(UUID).digest("hex"));
  assert.equal(ok.address, "example.com");
  assert.equal(ok.port, 443);
  assert.equal(new TextDecoder().decode(trojanChunk({ payload: "hi" }).subarray(ok.payloadOffset)), "hi");

  const badHex = trojanChunk();
  badHex[0] = 0x67; // 'g' is not a hex digit
  assert.ok(parseTrojanHeader(badHex).error);

  const noCrlf = trojanChunk();
  noCrlf[56] = 0x00;
  assert.ok(parseTrojanHeader(noCrlf).error);
  assert.ok(parseTrojanHeader(new Uint8Array(10)).error);
});

test("parseTunnelFirstChunk detects Trojan vs VLESS by shape", () => {
  assert.equal(parseTunnelFirstChunk(trojanChunk()).protocol, "trojan");
  assert.equal(parseTunnelFirstChunk(vlessChunk()).protocol, "vless");
  assert.ok(parseTunnelFirstChunk(new Uint8Array([0, 1])).error);
});

test("decodeEarlyData reads Xray-style Sec-WebSocket-Protocol early data", () => {
  const chunk = vlessChunk({ payload: "early" });
  let b64 = Buffer.from(chunk).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const req = new Request(BASE + "/", { headers: { "Sec-WebSocket-Protocol": b64 } });
  const early = decodeEarlyData(req);
  assert.ok(early);
  assert.equal(parseVlessHeader(early).uuid, UUID);
  assert.equal(decodeEarlyData(new Request(BASE + "/")), null);
  assert.equal(base64UrlDecode("!!!not-base64!!!"), null);
});

/* ---------- user lookup for the tunnel ---------- */
test("findTunnelUser: VLESS by uuid, Trojan by password hash, unknown rejected", async () => {
  const kv = makeKv();
  await seedUser(kv);
  const vless = await findTunnelUser(kv, { protocol: "vless", uuid: UUID });
  assert.equal(vless?.id, UUID);
  assert.equal(await findTunnelUser(kv, { protocol: "vless", uuid: OTHER_UUID }), null);
  assert.equal(await findTunnelUser(kv, { protocol: "vless", uuid: "not-a-uuid" }), null);

  const trojan = await findTunnelUser(kv, { protocol: "trojan", passwordHash: sha224Hex(UUID) });
  assert.equal(trojan?.id, UUID);
  assert.equal(await findTunnelUser(kv, { protocol: "trojan", passwordHash: sha224Hex("wrong") }), null);
});

/* ---------- tunnel end-to-end with mocked socket ---------- */
test("handleTunnel: valid VLESS user proxies both directions and records usage", async () => {
  const kv = makeKv();
  await seedUser(kv);
  const env = makeEnv(kv);
  const fake = makeFakeSocket();
  const { pairs, restore } = installFakePair();
  try {
    const req = new Request(BASE + "/", { headers: { Upgrade: "websocket" } });
    const res = await handleTunnel(req, env, {}, { connect: fake.connect });
    assert.equal(res.status, 101);
    const server = pairs[0][1];
    assert.equal(server.accepted, true);

    server._receive(vlessChunk({ address: "example.com", port: 443, payload: "hello" }));
    await sleep(80);
    assert.deepEqual(fake.calls, [{ hostname: "example.com", port: 443 }]);
    assert.equal(new TextDecoder().decode(Buffer.concat(fake.written)), "hello");
    // VLESS response header [version 0, addon length 0] arrives first.
    const client = pairs[0][0];
    assert.equal(client.sent.length, 1);
    assert.deepEqual([...new Uint8Array(client.sent[0])], [0, 0]);

    // Remote replies; the client side must receive them after the header.
    fake.push("world");
    await sleep(80);
    assert.equal(client.sent.length, 2);
    assert.equal(new TextDecoder().decode(client.sent[1]), "world");

    // Remote closes -> usage is recorded (5 up + 5 down = 10 bytes).
    fake.closeDown();
    await sleep(120);
    const stored = JSON.parse(await kv.get("user:" + UUID));
    assert.equal(stored.usedBytes, 10);
  } finally {
    restore();
  }
});

test("handleTunnel: Trojan user connects; unknown uuid is closed without dialing", async () => {
  const kv = makeKv();
  await seedUser(kv);
  const env = makeEnv(kv);
  const fake = makeFakeSocket();
  const { pairs, restore } = installFakePair();
  try {
    const req = new Request(BASE + "/", { headers: { Upgrade: "websocket" } });
    await handleTunnel(req, env, {}, { connect: fake.connect });
    pairs[0][1]._receive(trojanChunk({ password: UUID, payload: "ping" }));
    await sleep(80);
    assert.deepEqual(fake.calls, [{ hostname: "example.com", port: 443 }]);
    assert.equal(new TextDecoder().decode(Buffer.concat(fake.written)), "ping");
    // Trojan has no response header: nothing is sent before real data.
    assert.equal(pairs[0][0].sent.length, 0);

    // Unknown uuid: socket closed with 1008, connect never called.
    const fake2 = makeFakeSocket();
    await handleTunnel(req, env, {}, { connect: fake2.connect });
    pairs[1][1]._receive(vlessChunk({ uuid: OTHER_UUID }));
    await sleep(80);
    assert.deepEqual(fake2.calls, []);
    assert.equal(pairs[1][1].closed.code, 1008);
  } finally {
    restore();
  }
});

test("handleTunnel: disabled, expired and over-quota users are rejected at connect", async () => {
  const kv = makeKv();
  const env = makeEnv(kv);
  const { pairs, restore } = installFakePair();
  try {
    const cases = [
      { name: "disabled", overrides: { id: "aaaaaaaa-1111-4111-8111-111111111111", enabled: false } },
      { name: "expired", overrides: { id: "bbbbbbbb-2222-4222-8222-222222222222", expiry: "2020-01-01T00:00:00.000Z" } },
      { name: "quota", overrides: { id: "cccccccc-3333-4333-8333-333333333333", quotaGB: 10, usedBytes: 10 * 1e9 } },
    ];
    for (let i = 0; i < cases.length; i++) {
      const c = cases[i];
      await seedUser(kv, { ...c.overrides, name: c.name });
      const fake = makeFakeSocket();
      const req = new Request(BASE + "/", { headers: { Upgrade: "websocket" } });
      await handleTunnel(req, env, {}, { connect: fake.connect });
      pairs[i][1]._receive(vlessChunk({ uuid: c.overrides.id }));
      await sleep(80);
      assert.deepEqual(fake.calls, [], c.name + " must not dial");
      assert.equal(pairs[i][1].closed.code, 1008, c.name + " must be closed with 1008");
    }
  } finally {
    restore();
  }
});

test("handleTunnel: early data alone (no first message) authenticates", async () => {
  const kv = makeKv();
  await seedUser(kv);
  const env = makeEnv(kv);
  const fake = makeFakeSocket();
  const { pairs, restore } = installFakePair();
  try {
    const chunk = vlessChunk({ payload: "early" });
    const b64 = Buffer.from(chunk).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const req = new Request(BASE + "/", { headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": b64 } });
    await handleTunnel(req, env, {}, { connect: fake.connect });
    await sleep(80);
    assert.deepEqual(fake.calls, [{ hostname: "example.com", port: 443 }]);
    assert.equal(new TextDecoder().decode(Buffer.concat(fake.written)), "early");
    assert.deepEqual([...new Uint8Array(pairs[0][0].sent[0])], [0, 0]); // VLESS response header
  } finally {
    restore();
  }
});

test("handleRequest routes WebSocket upgrades to the tunnel, not to the API", async () => {
  const kv = makeKv();
  await seedUser(kv);
  const env = makeEnv(kv);
  // An upgrade aimed at an HTTP route is a clean 400.
  const apiUpgrade = await handleRequest(
    new Request(BASE + "/api/users", { headers: { Upgrade: "websocket" } }),
    env,
  );
  assert.equal(apiUpgrade.status, 400);

  // An upgrade to "/" reaches the tunnel: garbage first chunk -> 1008 close.
  const { pairs, restore } = installFakePair();
  try {
    const res = await handleRequest(
      new Request(BASE + "/", { headers: { Upgrade: "websocket" } }),
      env,
    );
    assert.equal(res.status, 101);
    pairs[0][1]._receive(new Uint8Array([0, 1, 2, 3]));
    await sleep(80);
    assert.equal(pairs[0][1].closed.code, 1008);
  } finally {
    restore();
  }
});

/* ---------- ProxyIP + link addresses ---------- */
test("configFromEnv: ProxyIP is the connection address, SNI stays the Worker host", () => {
  const cfg = configFromEnv({ PROXYIP: "104.18.12.34, 172.67.200.100" }, "maximus-panel-worker.me.workers.dev");
  assert.equal(cfg.address, "104.18.12.34");
  assert.equal(cfg.domain, "maximus-panel-worker.me.workers.dev");
  assert.equal(cfg.sni, "maximus-panel-worker.me.workers.dev");
  assert.deepEqual(cfg.proxyIps, ["104.18.12.34", "172.67.200.100"]);

  // Invalid entries are dropped; empty list falls back to the domain.
  assert.equal(configFromEnv({ PROXYIP: "not an ip!!, 1.2.3.4" }).address, "1.2.3.4");
  assert.equal(configFromEnv({ PROXYIP: "" }, "x.workers.dev").address, "x.workers.dev");
  assert.equal(configFromEnv({}, "x.workers.dev").proxyIp, "");
});

test("links with a ProxyIP use it as the address and keep SNI on the Worker host", () => {
  const cfg = configFromEnv({ PROXYIP: "104.18.12.34" }, "maximus-panel-worker.me.workers.dev");
  const user = { id: UUID, name: "ماکسیموس", protocol: "vless", password: UUID };
  const vless = buildVlessLink(cfg, user);
  assert.ok(vless.startsWith("vless://" + UUID + "@104.18.12.34:443"), vless);
  assert.ok(vless.includes("sni=maximus-panel-worker.me.workers.dev"), vless);
  assert.ok(vless.includes("host=maximus-panel-worker.me.workers.dev"), vless);
  const trojan = buildTrojanLink(cfg, { ...user, protocol: "trojan" });
  assert.ok(trojan.startsWith("trojan://" + UUID + "@104.18.12.34:443"), trojan);

  const clash = renderClashSubscription(cfg, user);
  assert.ok(clash.includes("server: 104.18.12.34"));
  assert.ok(clash.includes("servername: maximus-panel-worker.me.workers.dev"));
  const sb = JSON.parse(renderSingboxSubscription(cfg, user));
  assert.equal(sb.outbounds[0].server, "104.18.12.34");
  assert.equal(sb.outbounds[0].tls.server_name, "maximus-panel-worker.me.workers.dev");
});

test("subscription ?domain=: an IP only changes the address, a domain changes SNI too", async () => {
  const kv = makeKv();
  const env = makeEnv(kv, { PROXYIP: "104.18.12.34" });
  await seedUser(kv);
  const userId = UUID;

  const viaIp = await handleRequest(new Request(BASE + "/sub/" + userId + "?domain=203.0.113.7"), env);
  const ipText = await viaIp.text();
  assert.ok(ipText.includes("@203.0.113.7:443"), ipText);
  assert.ok(ipText.includes("sni=maximus-panel-worker.example.workers.dev"), ipText);

  const viaDomain = await handleRequest(new Request(BASE + "/sub/" + userId + "?domain=custom.example.com"), env);
  const domText = await viaDomain.text();
  assert.ok(domText.includes("@custom.example.com:443"), domText);
  assert.ok(domText.includes("sni=custom.example.com"), domText);

  // No override: the PROXYIP from env is the address.
  const def = await handleRequest(new Request(BASE + "/sub/" + userId), env);
  assert.ok((await def.text()).includes("@104.18.12.34:443"));
});

test("cross-check: the panel's VLESS relay request parses cleanly on the Worker side", () => {
  const uuid = "c1083a7e-1754-4e6e-9571-8cb0fd301d84";
  const req = C.buildRelayRequest(uuid);
  const parsed = parseVlessHeader(req);
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.protocol, "vless");
  assert.equal(parsed.uuid, uuid);
  assert.equal(parsed.address, "www.google.com");
  assert.equal(parsed.port, 80);
  const http = new TextDecoder().decode(req.slice(parsed.payloadOffset));
  assert.ok(http.startsWith("GET http://www.google.com/generate_204 HTTP/1.1"));
});
