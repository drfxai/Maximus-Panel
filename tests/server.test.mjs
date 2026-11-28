// Tests for the SMART personal-server option (FEATURE-ROADMAP.md, P2):
// server records, node selection, server link/config generation,
// the install script, credential handling (a password must never be
// persisted), and the local connector (server/connector.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const C = require("../src/lib/core.js");
const I18n = require("../src/lib/i18n.js");
const connector = await import("../server/connector.mjs");

let n = 0;
const uuid = () => "00000000-0000-4000-8000-" + String(++n).padStart(12, "0");

const user = { id: "c1083a7e-1754-4e6e-9571-8cb0fd301d84", name: "ماکسیموس", proto: "vless", quota: 100, used: 0, days: 30, active: true, node: "worker" };
const server = {
  id: uuid(), name: "دژ فرانکفورت", host: "203.0.113.10", port: 443, sshPort: 22,
  username: "root", auth: "key", status: "ready",
  protocols: { vless: true, trojan: true, reality: true, hysteria2: true },
  realityPublicKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", realityShortId: "a1b2c3", realitySni: "www.example.com",
  hysteriaPort: 8443, xrayVersion: "v1.0.0", installedAt: "2026-11-28T00:00:00.000Z", lastSeen: null
};

test("sanitizeServer: valid record is kept, credentials are stripped, ports clamped", () => {
  const s = C.sanitizeServer({
    id: server.id, name: server.name, host: server.host, port: server.port, sshPort: server.sshPort,
    username: server.username, auth: "key", status: "ready",
    protocols: { vless: true, trojan: false, reality: true, hysteria2: false },
    realityPublicKey: server.realityPublicKey, realityShortId: "A1B2C3", realitySni: "WWW.Example.com",
    password: "hunter2", privateKey: "-----BEGIN OPENSSH PRIVATE KEY-----", token: "abc",
  }, uuid);
  assert.ok(s);
  assert.equal(s.host, "203.0.113.10");
  assert.equal(s.port, 443);
  assert.equal(s.protocols.trojan, false);
  assert.equal(s.realityShortId, "a1b2c3");
  assert.equal(s.realitySni, "www.example.com");
  assert.equal(s.password, undefined);
  assert.equal(s.privateKey, undefined);
  assert.equal(s.token, undefined);
  // clampInt clamps into range (it does not fall back to the default).
  const clamped = C.sanitizeServer({ id: uuid(), name: "x", host: "1.2.3.4", port: 99999, sshPort: 0, username: "root" }, uuid);
  assert.equal(clamped.port, 65535);
  assert.equal(clamped.sshPort, 1);
});

test("sanitizeServer: invalid host / username / name is rejected", () => {
  assert.equal(C.sanitizeServer({ id: uuid(), name: "x", host: "evil.com@attacker.com", username: "root" }, uuid), null);
  assert.equal(C.sanitizeServer({ id: uuid(), name: "x", host: "1.2.3.4", username: "root; rm -rf /" }, uuid), null);
  assert.equal(C.sanitizeServer({ id: uuid(), name: "", host: "1.2.3.4", username: "root" }, uuid), null);
  assert.equal(C.sanitizeServer({ id: uuid(), name: "x", host: "1.2.3.4", username: "root", protocols: { reality: true } }, uuid).realityPublicKey, "");
});

test("sanitizeServerProtocols and stripServerCredentials", () => {
  assert.deepEqual(C.sanitizeServerProtocols(), { vless: true, trojan: true, reality: false, hysteria2: false });
  assert.deepEqual(C.sanitizeServerProtocols({ reality: true, vless: false }), { vless: false, trojan: true, reality: true, hysteria2: false });
  // stripServerCredentials is sanitizeServer: a full record keeps its
  // fields, a credential smuggled into any of them is dropped.
  const rec = { id: uuid(), name: "s", host: "1.2.3.4", username: "root", password: "x", privateKey: "y", sshPassword: "z" };
  const stripped = C.stripServerCredentials(rec, uuid);
  assert.equal(stripped.password, undefined);
  assert.equal(stripped.privateKey, undefined);
  assert.equal(stripped.sshPassword, undefined);
  assert.equal(stripped.host, "1.2.3.4");
  assert.equal(stripped.username, "root");
});

test("resolveNode: worker default, ready server, missing server falls back, pending server is degraded", () => {
  assert.equal(C.resolveNode({}, []).kind, "worker");
  assert.equal(C.resolveNode({ node: "worker" }, [server]).kind, "worker");
  assert.equal(C.resolveNode({ node: "nonsense" }, [server]).reason, "bad-node");
  const ok = C.resolveNode({ node: "server:" + server.id }, [server]);
  assert.equal(ok.kind, "server");
  assert.equal(ok.server.id, server.id);
  assert.equal(ok.degraded, undefined);
  const missing = C.resolveNode({ node: "server:00000000-0000-4000-8000-000000000099" }, [server]);
  assert.equal(missing.kind, "worker");
  assert.equal(missing.fallback, true);
  assert.equal(missing.reason, "server-missing");
  const pending = C.resolveNode({ node: "server:" + server.id }, [{ ...server, status: "pending" }]);
  assert.equal(pending.kind, "server");
  assert.equal(pending.degraded, true);
  assert.equal(pending.reason, "server-not-ready");
});

test("buildServerLinks: VLESS/Trojan point at the server, REALITY/Hysteria2 only when enabled", () => {
  const links = C.buildServerLinks(server, { ...user, node: "server:" + server.id });
  assert.ok(links.vless.startsWith("vless://c1083a7e-1754-4e6e-9571-8cb0fd301d84@203.0.113.10:443?encryption=none&security=tls"));
  assert.ok(links.vless.includes("sni=203.0.113.10"));
  assert.ok(links.trojan.startsWith("trojan://c1083a7e-1754-4e6e-9571-8cb0fd301d84@203.0.113.10:443?security=tls"));
  assert.ok(links.reality.includes("security=reality"));
  assert.ok(links.reality.includes("pbk=" + server.realityPublicKey));
  assert.ok(links.reality.includes("sni=www.example.com"));
  assert.ok(links.reality.includes(":8444"));
  assert.ok(links.reality.includes("xtls-rprx-vision"));
  assert.ok(links.hysteria2.startsWith("hysteria2://c1083a7e-1754-4e6e-9571-8cb0fd301d84@203.0.113.10:8443"));
  // Disabled extras are null, not empty strings.
  const plain = C.buildServerLinks({ ...server, protocols: { vless: true, trojan: true, reality: false, hysteria2: false } }, user);
  assert.equal(plain.reality, null);
  assert.equal(plain.hysteria2, null);
  assert.equal(C.buildServerLinks(null, user).vless, null);
});

test("buildXrayServerConfig: inbounds, disabled users omitted, REALITY key never in the file", () => {
  // The return value is { xray, hysteria2, notes }: the Xray JSON plus
  // a separate Hysteria2 YAML object (Hysteria2 is not an Xray inbound).
  const cfg = C.buildXrayServerConfig(server, [
    { ...user, node: "server:" + server.id },
    { id: "aaaaaaaa-1111-4111-8111-111111111111", name: "خاموش", proto: "trojan", active: false, node: "server:" + server.id },
  ]);
  assert.equal(cfg.xray.inbounds.length, 3); // VLESS, Trojan, REALITY
  const vless = cfg.xray.inbounds[0];
  assert.equal(vless.port, 443);
  assert.equal(vless.settings.clients.length, 1);
  assert.equal(vless.settings.clients[0].id, user.id);
  assert.equal(vless.streamSettings.security, "tls");
  const trojan = cfg.xray.inbounds[1];
  assert.equal(trojan.port, 8443);
  // Every ACTIVE user gets both the VLESS and the Trojan inbound; the
  // disabled user is in neither.
  assert.equal(trojan.settings.clients.length, 1);
  assert.equal(trojan.settings.clients[0].password, user.id);
  const reality = cfg.xray.inbounds[2];
  assert.equal(reality.port, 8444);
  assert.equal(reality.streamSettings.realitySettings.privateKey, "GENERATED_ON_SERVER_BY_CONNECTOR");
  assert.equal(reality.streamSettings.realitySettings.dest, "www.example.com:443");
  assert.equal(cfg.hysteria2.listen, "0.0.0.0:8443");
  assert.deepEqual(cfg.hysteria2.auth.value, [user.id]);
  assert.equal(JSON.stringify(cfg).includes("GENERATED_ON_SERVER"), true);
  // Never a real private key anywhere in the generated config.
  assert.equal(JSON.stringify(cfg).includes("PRIVATE"), false);
});

test("buildServerInstallScript: Ubuntu install, self-signed cert fallback, health check, no credentials", () => {
  const cfg = C.buildXrayServerConfig(server, [{ ...user, node: "server:" + server.id }]);
  const script = C.buildServerInstallScript(server, cfg);
  assert.ok(script.startsWith("#!/usr/bin/env bash"));
  assert.ok(script.includes("apt-get"));
  assert.ok(script.includes("XTLS/Xray-install") && script.includes("install-release.sh"));
  assert.ok(script.includes("openssl req -x509"));
  assert.ok(script.includes("systemctl enable --now xray"));
  assert.ok(script.includes("ufw allow"));
  assert.ok(script.includes("curl"));
  assert.ok(script.includes("/usr/local/etc/xray/config.json"));
  assert.ok(!script.includes("hunter2"));
  assert.ok(!script.includes(server.realityPublicKey));
});

test("validateBackup: servers are sanitized, credentials dropped, capped at 20", () => {
  const many = Array.from({ length: 25 }, (_, i) => ({ ...server, id: uuid(), name: "s" + i, password: "x" }));
  const d = C.validateBackup({ app: "Maximus Panel", version: 1, users: [], servers: many }, uuid);
  assert.ok(d);
  assert.equal(d.servers.length, 20);
  assert.equal(d.servers[0].password, undefined);
  assert.equal(d.servers[0].host, "203.0.113.10");
  const noServers = C.validateBackup({ app: "Maximus Panel", version: 1, users: [] }, uuid);
  assert.deepEqual(noServers.servers, []);
});

test("buildAdvice: tips for pending / error / offline servers", () => {
  const tips = C.buildAdvice({ users: [], warp: null, route: null, cfg: { worker: "" }, servers: [{ ...server, status: "pending" }, { ...server, id: uuid(), status: "error", name: "خراب" }] });
  const keys = tips.map((t) => t.key);
  assert.ok(keys.includes("serverPending"));
  assert.ok(keys.includes("serverError"));
  // Titles render from the dictionary in the current language.
  assert.ok(I18n.t("advice.serverPending.title", "en").length > 0);
  assert.equal(I18n.t("advice.serverPending.title", "fa"), "سرور شخصی در انتظار نصب است");
  assert.equal(I18n.t("advice.serverError.title", "fa"), "سرور شخصی در دسترس نیست");
});

test("connector: parseXrayX25519, buildSshArgv, buildInstallSteps", () => {
  const out = "Private key: ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqr\nPublic key: 1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij\n";
  const keys = connector.parseXrayX25519(out);
  assert.equal(keys.privateKey, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqr");
  assert.equal(keys.publicKey, "1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij");
  assert.equal(connector.parseXrayX25519("no keys here"), null);
  const opts = ["-o", "ConnectTimeout=15", "-o", "StrictHostKeyChecking=accept-new", "-o", "LogLevel=ERROR"];
  const withKey = connector.buildSshArgv({ host: "1.2.3.4", port: 2222, username: "root", auth: "key", keyPath: "/home/u/.ssh/id_ed25519" });
  assert.deepEqual(withKey, { argv: ["ssh", ...opts, "-i", "/home/u/.ssh/id_ed25519", "-p", "2222", "root@1.2.3.4"], needsSshpass: false });
  const withPass = connector.buildSshArgv({ host: "1.2.3.4", port: 22, username: "root", auth: "password" });
  assert.deepEqual(withPass, { argv: ["ssh", ...opts, "-p", "22", "root@1.2.3.4"], needsSshpass: true });
  assert.throws(() => connector.buildSshArgv({ host: "1.2.3.4", username: "root", auth: "key" }), /key auth needs --key/);
  // Regression: the server record's `port` is the VLESS port (443) —
  // SSH must use `sshPort`, never `port`.
  const sshPorted = connector.buildSshArgv({ host: "1.2.3.4", port: 443, sshPort: 2222, username: "root", auth: "password" });
  assert.ok(sshPorted.argv.includes("2222") && !sshPorted.argv.includes("443"));
  const steps = connector.buildInstallSteps({ server: { ...server, auth: "password" }, users: [user] }, { scriptText: "echo ok" });
  const labels = steps.map((s) => s.label);
  assert.ok(labels.includes("ssh reachable"));
  assert.ok(labels.includes("install xray + config + firewall + service"));
  assert.ok(labels.includes("xray version"));
  assert.ok(labels.includes("service health"));
  assert.ok(labels.includes("generate REALITY keypair on server"), "REALITY server gets a keygen step");
  assert.ok(steps.every((s) => Array.isArray(s.argv) && s.argv.length > 0));
  assert.ok(steps.every((s) => s.argv[0] === "ssh"), "every step is a plain ssh invocation");
  const plain = connector.buildInstallSteps({ server: { ...server, auth: "password", protocols: { vless: true, trojan: true, reality: false, hysteria2: false } }, users: [] }, { scriptText: "echo ok" });
  assert.ok(!plain.map((s) => s.label).includes("generate REALITY keypair on server"));
});

test("connector: validateJob rejects any credential in the job file", () => {
  const job = { server, users: [user], scriptText: "echo ok" };
  assert.equal(connector.validateJob(job), null);
  const bad = connector.validateJob({ server: { ...server, password: "hunter2" }, users: [], scriptText: "x" });
  assert.ok(typeof bad === "string" && bad.includes("password"));
  const bad2 = connector.validateJob({ server, users: [], scriptText: "x", privateKey: "-----BEGIN-----" });
  assert.ok(typeof bad2 === "string" && bad2.length > 0, "a top-level credential key must be rejected");
  assert.ok(connector.validateJob(null));
  assert.ok(connector.validateJob({ server, users: "not-an-array" }));
});

test("connector: runInstall dry-run returns steps without touching SSH", async () => {
  const job = { server: { ...server, auth: "password" }, users: [user] };
  const result = await connector.runInstall(job, { dryRun: true, scriptText: "echo ok" });
  assert.equal(result.dryRun, true);
  assert.ok(Array.isArray(result.steps));
  assert.ok(result.steps.length >= 4);
  assert.ok(result.steps.every((s) => s.label && Array.isArray(s.argv)));
  // A job carrying a credential must fail before anything runs.
  await assert.rejects(
    connector.runInstall({ server: { ...server, password: "hunter2" }, users: [] }, { dryRun: true, scriptText: "x" }),
    /password/
  );
  // A real run without a password or key must fail fast, not hang on a prompt.
  await assert.rejects(connector.runInstall(job, { scriptText: "x" }), /password required/);
  // Key-auth dry-run works when the local key path is on the server record.
  const keyJob = { server: { ...server, auth: "key", keyPath: "/home/u/.ssh/id_ed25519" }, users: [user] };
  const keyResult = await connector.runInstall(keyJob, { dryRun: true, scriptText: "echo ok" });
  assert.equal(keyResult.dryRun, true);
  assert.ok(keyResult.steps[0].argv.includes("-i"));
});
