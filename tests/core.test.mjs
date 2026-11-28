import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const C = require("../src/lib/core.js");
const I18n = require("../src/lib/i18n.js");

const cfg = { domain: "maximus.drfx.online", port: 443, path: "sub-legion", worker: "" };
const user = { id: "c1083a7e-1754-4e6e-9571-8cb0fd301d84", name: "ماکسیموس", proto: "vless", quota: 100, used: 37.5, days: 24, active: true };

test("subscription and VLESS/Trojan links", () => {
  assert.equal(C.subUrl(cfg, user), "https://maximus.drfx.online/sub-legion/c1083a7e-1754-4e6e-9571-8cb0fd301d84");
  const v = C.vlessLink(cfg, user);
  assert.ok(v.startsWith("vless://c1083a7e-1754-4e6e-9571-8cb0fd301d84@maximus.drfx.online:443?encryption=none&security=tls"));
  assert.ok(v.includes("sni=maximus.drfx.online"));
  const t = C.trojanLink(cfg, user);
  assert.ok(t.startsWith("trojan://c1083a7e-1754-4e6e-9571-8cb0fd301d84@maximus.drfx.online:443?security=tls"));
  assert.equal(C.userLink(cfg, { ...user, proto: "trojan" }), t);
  assert.equal(C.baseUrl({ ...cfg, port: 8443 }), "https://maximus.drfx.online:8443");
});

test("domain validation rejects URL injection", () => {
  assert.equal(C.isValidDomain("maximus.drfx.online"), true);
  assert.equal(C.isValidDomain("104.16.85.20"), true);
  assert.equal(C.isValidDomain("evil.com@attacker.com"), false);
  assert.equal(C.isValidDomain("maximus.drfx.online/path?x=1"), false);
  assert.equal(C.isValidDomain("maximus drfx.online"), false);
  assert.equal(C.isValidDomain(""), false);
  assert.equal(C.normalizeDomain("https://Maximus.DRFX.online:443/sub"), "maximus.drfx.online");
});

test("IP validation", () => {
  assert.equal(C.isValidIp("104.16.85.20"), true);
  assert.equal(C.isValidIp("999.1.1.1"), false);
  assert.equal(C.isValidIp("1.2.3"), false);
  assert.equal(C.isValidIp("1.2.3.4.5"), false);
});

test("CIDR parse: network masking, octet and prefix validation", () => {
  const p = C.parseCidr("104.16.5.9/13");
  assert.equal(p.networkIp, "104.16.0.0");
  assert.equal(p.size, 524288);
  assert.equal(C.parseCidr("999.1.1.1/24").error, "ip");
  assert.equal(C.parseCidr("104.16.0.0/7").error, "prefix");
  assert.equal(C.parseCidr("104.16.0.0/31").error, "prefix");
  assert.equal(C.parseCidr("not-a-cidr").error, "format");
  assert.equal(C.parseCidr("104.16.0.0/13").networkIp, "104.16.0.0");
});

test("CIDR sampling stays inside the range, unique, deterministic with seeded rand", () => {
  const p = C.parseCidr("104.16.0.0/13");
  let seed = 42;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const ips = C.sampleCidr(p, 8, rand);
  assert.equal(ips.length, 8);
  assert.equal(new Set(ips).size, 8);
  for (const ip of ips) {
    assert.ok(C.isValidIp(ip));
    assert.equal((C.ipToInt(ip) & ((0xFFFFFFFF << 19) >>> 0)) >>> 0, p.network);
  }
});

test("route builder validates ProxyIP", () => {
  const r = C.buildRoute({ dns: "https://cloudflare-dns.com/dns-query", proxyIp: "104.16.85.20", chainText: "socks5://127.0.0.1:1080\n", baseUrl: "https://maximus.drfx.online" });
  assert.equal(r.proxyIp, "104.16.85.20");
  assert.deepEqual(r.chainProxy, ["socks5://127.0.0.1:1080"]);
  assert.equal(r.dns.servers[0], "https://cloudflare-dns.com/dns-query");
  assert.equal(C.buildRoute({ dns: "x", proxyIp: "999.1.1.1", chainText: "", baseUrl: "https://h" }).error, "proxyIp");
});

test("WARP configs: WireGuard .conf, AmneziaWG junk warning, MASQUE is JSON", () => {
  const keys = { privateKeyB64: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", publicKeyB64: "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=" };
  const wg = C.buildWarpConfig({ mode: "wireguard", name: "legion-warp-1", mtu: 1280, ...keys });
  assert.equal(wg.format, "conf");
  assert.equal(wg.filename, "legion-warp-1.conf");
  assert.ok(wg.text.includes("PrivateKey = AAAA"));
  assert.ok(wg.text.includes("Endpoint = engage.cloudflareclient.com:2408"));
  assert.ok(wg.text.includes("AllowedIPs = 0.0.0.0/0, ::/0"));
  const am = C.buildWarpConfig({ mode: "amnezia", name: "w", mtu: 1280, ...keys });
  assert.ok(am.text.includes("Jc = 4"));
  assert.ok(am.text.includes("AmneziaWG-compatible endpoint"));
  const mq = C.buildWarpConfig({ mode: "masque", name: "w", mtu: 1280, ...keys });
  assert.equal(mq.format, "json");
  assert.equal(mq.filename, "w.json");
  const parsed = JSON.parse(mq.text);
  assert.equal(parsed.kind, "masque");
  assert.equal(parsed.peer.transport, "MASQUE over QUIC (UDP 443)");
  assert.equal(C.buildWarpConfig({ mode: "wireguard", name: "../../evil", mtu: 99999, ...keys }).filename, "evil.conf");
});

test("sanitizeUser clamps and drops invalid users", () => {
  const u = C.sanitizeUser({ id: "bad", name: "  کاسیوس  ", proto: "trojan", quota: 99999, used: -5, days: 0, active: false }, () => "11111111-2222-3333-4444-555555555555");
  assert.equal(u.id, "11111111-2222-3333-4444-555555555555");
  assert.equal(u.name, "کاسیوس");
  assert.equal(u.quota, 10000);
  assert.equal(u.used, 0);
  assert.equal(C.sanitizeUser({ name: "" }, () => "x"), null);
  assert.equal(C.sanitizeUser(null, () => "x"), null);
});

test("backup validation rejects bad files and sanitizes good ones", () => {
  assert.equal(C.validateBackup(null, () => "x"), null);
  assert.equal(C.validateBackup({ users: "nope" }, () => "x"), null);
  const good = C.validateBackup({
    users: [user, { name: "<script>alert(1)</script>", proto: "vless", quota: 10, days: 5 }],
    cfg: { domain: "https://evil.com@x/", port: 99999, path: "/sub/", worker: "https://w.workers.dev" },
    route: { dns: { servers: ["https://cloudflare-dns.com/dns-query"] } },
    lab: [{ test: "DoH", result: "ok" }, { test: 1 }]
  }, () => "22222222-3333-4444-5555-666666666666");
  assert.equal(good.users.length, 2);
  assert.equal(good.cfg.domain, "maximus.drfx.online"); // invalid domain falls back to default
  assert.equal(good.cfg.port, 65535); // 99999 clamps to the valid port range
  assert.equal(good.cfg.path, "sub");
  assert.equal(good.lab.length, 1);
  assert.ok(good.route);
});

test("advisor tips react to state", () => {
  // buildAdvice is language-neutral since i18n: it returns { key, names }
  // and the caller renders "advice.<key>.title/.body" from the dictionary.
  const tips = C.buildAdvice({ users: [{ ...user, used: 99, quota: 100 }, { ...user, name: "دوم", days: 2, used: 1 }], warp: null, cfg: { worker: "" }, route: null });
  const keys = tips.map((t) => t.key);
  assert.ok(keys.includes("quota"));
  assert.ok(keys.includes("expiry"));
  assert.ok(keys.includes("warp"));
  assert.ok(keys.includes("worker"));
  // The English (default) titles render from the dictionary; the fa
  // dictionary keeps the panel's original Persian wording verbatim.
  assert.equal(I18n.t("advice.quota.title", "en"), "Volume almost exhausted");
  assert.equal(I18n.t("advice.quota.title", "fa"), "حجمِ در آستانه‌ی پایان");
  assert.equal(I18n.t("advice.expiry.title", "fa"), "اعتبار رو به پایان");
  assert.equal(I18n.t("advice.warp.title", "fa"), "آهنگری بیکار است");
  assert.equal(I18n.t("advice.worker.title", "fa"), "Worker متصل نیست");
  const ok = C.buildAdvice({ users: [user], warp: { mode: "wireguard" }, cfg: { worker: "https://w.workers.dev" }, route: { dns: {} } });
  assert.deepEqual(ok.map((t) => t.key), ["allGood"]);
  assert.equal(I18n.t("advice.allGood.title", "fa"), "لژیون در آماده‌باش کامل");
});

test("computeStats with no users does not divide by zero", () => {
  assert.deepEqual(C.computeStats([]), { total: 0, active: 0, used: 0, avgDays: 0 });
  assert.equal(C.computeStats([user]).total, 1);
});

test("relay test: VLESS header bytes match the wire format", () => {
  const bytes = (s) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)));
  const id = C.uuidToBytes("00112233-4455-6677-8899-aabbccddeeff");
  assert.deepEqual([...id], [0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]);
  assert.equal(C.uuidToBytes("not-a-uuid"), null);
  assert.equal(C.uuidToBytes(""), null);
  const h = C.buildVlessHeader("00112233-4455-6677-8899-aabbccddeeff", "www.google.com", 80);
  // [version 0][uuid 16][addon 0][cmd 1][port 80][type 2][len 14][host]
  assert.equal(h.length, 37);
  assert.equal(h[0], 0);
  assert.equal(h[17], 0);
  assert.equal(h[18], 1);
  assert.equal(h[19], 0); assert.equal(h[20], 80);
  assert.equal(h[21], 2); assert.equal(h[22], 14);
  assert.equal(String.fromCharCode(...h.slice(23)), "www.google.com");
  assert.equal(C.buildVlessHeader("bad", "www.google.com", 80), null);
  assert.equal(C.buildVlessHeader("00112233-4455-6677-8899-aabbccddeeff", "www.google.com", 0), null);
  // Full relay request: header + HTTP GET generate_204.
  const req = C.buildRelayRequest("00112233-4455-6677-8899-aabbccddeeff");
  assert.ok(req.length > 37);
  assert.ok(String.fromCharCode(...req.slice(37)).startsWith("GET http://www.google.com/generate_204 HTTP/1.1\r\nHost: www.google.com\r\n"));
  assert.equal(C.buildRelayRequest("bad"), null);
  // Response parsing: too short -> null, bad payload -> error, 204 -> status.
  assert.equal(C.parseRelayResponse(new Uint8Array([0x00])), null);
  assert.equal(C.parseRelayResponse(new Uint8Array([0x00, 0x00, 0x48, 0x54])), null);
  assert.deepEqual(C.parseRelayResponse(new Uint8Array([0x00, 0x00, ...bytes("HTTP/1.1 204 No Content\r\n\r\n")])), { status: 204 });
  assert.deepEqual(C.parseRelayResponse(new Uint8Array([0x00, 0x03, 0x61, 0x62, 0x63, ...bytes("HTTP/1.1 200 OK\r\n")])), { status: 200 });
  assert.ok(C.parseRelayResponse(new Uint8Array([0x00, 0x00, ...bytes("GOT /")] )).error);
});
