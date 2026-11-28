#!/usr/bin/env node
/* Maximus Panel — personal-server connector (local bridge).
 *
 * WHY THIS FILE EXISTS (read this before assuming the panel can SSH):
 * a browser page has no SSH client, and a Cloudflare Worker has no
 * TCP sockets to arbitrary hosts, so neither the panel nor the Worker
 * can ever SSH into your Ubuntu server. The ONLY honest way to do the
 * "smart connect" — you type host + username + password once and the
 * install happens by itself — is a tiny program that runs ONCE on a
 * machine you own (your PC), where an SSH client exists. That is this
 * file: a zero-dependency Node script (Node >= 20, uses only the
 * system `ssh` / `sshpass` binaries).
 *
 * What it does, in order:
 *   1. reads a job file the panel exported (server draft + users —
 *      NEVER a password; the password is prompted once, or read from
 *      the MAXIMUS_SSH_PASSWORD env var, and lives only in memory)
 *   2. SSHes to the Ubuntu box and runs the install script the panel
 *      generated (Xray-core, firewall, service, self-signed TLS cert
 *      if no real domain cert exists, optional Hysteria2)
 *   3. generates the REALITY keypair ON the server (`xray x25519`)
 *   4. health-checks the service and writes a result file
 *      (<name>-node.json): the SANITIZED server record to import
 *      back into the panel, plus — only in that file, on your PC —
 *      the REALITY private key, printed once with a warning to save it.
 *
 * Two modes:
 *   node server/connector.mjs --job maximus-server-job.json [--dry-run]
 *   node server/connector.mjs --serve [--port 8765]
 *     --serve starts a localhost-only bridge (127.0.0.1) the panel can
 *     talk to: POST /install (with a one-time token printed at startup
 *     in header X-Maximus-Token), GET /health, POST /check. The token
 *     exists because any local page could otherwise reach the bridge.
 *     The bridge binds 127.0.0.1 only and never listens on the network.
 *
 * The password is NEVER written to disk, never logged, and never put
 * in a backup. After the first install, prefer an SSH key: re-run with
 * --key ~/.ssh/id_ed25519 and the panel records auth:"key".
 *
 * This file is the only place SSH happens. It is deliberately boring:
 * every step is a plain `ssh` invocation, listed by --dry-run, so you
 * can read exactly what will run on your server before you run it.
 */
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const SSH_OPTS = ["-o", "ConnectTimeout=15", "-o", "StrictHostKeyChecking=accept-new", "-o", "LogLevel=ERROR"];

/* ---------------- pure helpers (exported for tests) ---------------- */
export function parseXrayX25519(text) {
  const priv = /Private key:\s*(\S+)/.exec(String(text || ""));
  const pub = /Public key:\s*(\S+)/.exec(String(text || ""));
  if (!priv || !pub) return null;
  return { privateKey: priv[1], publicKey: pub[1] };
}

// argv for one ssh invocation. Password auth goes through sshpass -e
// (SSHPASS env var), never on the command line where `ps` could see it.
// NOTE: the SSH port is `sshPort` — the server record's `port` is the
// VLESS port (443), and using it here would SSH to the wrong port.
export function buildSshArgv({ host, port = 22, sshPort, username, auth = "password", keyPath = "" }) {
  const ssh = String(sshPort ?? port);
  const target = `${username}@${host}`;
  const base = ["ssh", ...SSH_OPTS, "-p", ssh, target];
  if (auth === "key") {
    if (!keyPath) throw new Error("key auth needs --key <path to private key>");
    return { argv: ["ssh", ...SSH_OPTS, "-i", keyPath, "-p", ssh, target], needsSshpass: false };
  }
  return { argv: base, needsSshpass: true };
}

export function validateJob(job) {
  if (!job || typeof job !== "object") return "job must be a JSON object";
  const s = job.server;
  if (!s || typeof s !== "object") return "job.server is required";
  if (!s.name || !s.host || !s.username) return "job.server needs name, host and username";
  if (/password|privateKey|secret/i.test(JSON.stringify(Object.keys(job)))) return "job file must not contain credentials";
  if (typeof job.server.password === "string" || typeof job.server.privateKey === "string") {
    return "job file must not contain a password or private key — it is prompted once, in memory only";
  }
  if (!Array.isArray(job.users)) return "job.users must be an array";
  return null;
}

// The ordered steps the connector runs on the server. Each step is a
// { label, argv, stdin? } triple; --dry-run prints them and runs none.
export function buildInstallSteps(job, { scriptText }) {
  const s = job.server;
  const { argv, needsSshpass } = buildSshArgv(s);
  const remote = (cmd) => ({ argv: [...argv, cmd], needsSshpass });
  const steps = [
    { label: "ssh reachable", argv: [...argv, "echo MAXIMUS_SSH_OK; id -u"], needsSshpass },
    { label: "cache sudo (password mode only)", argv: [...argv, "sudo -S true"], needsSshpass: needsSshpass, stdinPassword: true, skip: !needsSshpass },
    { label: "install xray + config + firewall + service", argv: [...argv, "sudo bash -s"], needsSshpass, stdin: scriptText },
    { label: "xray version", argv: [...argv, "xray version | head -1"], needsSshpass },
    { label: "service health", argv: [...argv, "systemctl is-active xray; ss -tlnp | grep -E ':(443|8443|8444)' || true"], needsSshpass },
  ];
  if (s.protocols?.reality) {
    steps.push({ label: "generate REALITY keypair on server", argv: [...argv, "xray x25519"], needsSshpass, parse: "x25519" });
  }
  return steps.filter((st) => !st.skip);
}

function runStep(step, { password = "", timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    let argv = step.argv;
    if (step.needsSshpass) {
      if (!password) return reject(new Error("password required for this SSH step (set MAXIMUS_SSH_PASSWORD or use --ask-pass)"));
      env.SSHPASS = password;
      argv = ["sshpass", "-e", ...argv];
    }
    const child = execFile(argv[0], argv.slice(1), { env, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const e = new Error(`${step.label} failed: ${(stderr || err.message || "").trim().slice(0, 300)}`);
        e.step = step.label;
        return reject(e);
      }
      resolve(String(stdout || ""));
    });
    if (step.stdin !== undefined) { child.stdin.end(step.stdin); }
    else if (step.stdinPassword) { child.stdin.end(password + "\n"); }
  });
}

export async function runInstall(job, { password = "", dryRun = false, scriptText, execFn = runStep } = {}) {
  const err = validateJob(job);
  if (err) throw new Error(err);
  const steps = buildInstallSteps(job, { scriptText });
  if (dryRun) return { dryRun: true, steps: steps.map((s) => ({ label: s.label, argv: s.argv })) };
  const out = {};
  for (const step of steps) {
    const text = await execFn(step, { password });
    if (step.parse === "x25519") {
      const keys = parseXrayX25519(text);
      if (!keys) throw new Error("could not parse REALITY keypair from 'xray x25519' output");
      out.realityKeys = keys;
    }
    if (step.label === "xray version") out.xrayVersion = text.trim().split("\n")[0].slice(0, 32);
    if (step.label === "service health") out.health = text.trim();
  }
  return { ...out, ok: true };
}

/* ---------------- CLI ---------------- */
function usage() {
  return [
    "Maximus Panel — personal-server connector",
    "",
    "  node server/connector.mjs --job maximus-server-job.json [--dry-run]",
    "  node server/connector.mjs --serve [--port 8765]",
    "",
    "Password: set MAXIMUS_SSH_PASSWORD, or use --ask-pass to be prompted",
    "once (never written to disk). Key auth: --key ~/.ssh/id_ed25519",
    "Result: <server-name>-node.json in the current directory.",
  ].join("\n");
}

async function askPassword(prompt = "SSH password (once, not stored): ") {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  process.stdout.write(prompt);
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  return new Promise((resolve) => {
    let buf = "";
    process.stdin.on("data", (d) => {
      const ch = String(d);
      if (ch === "\n" || ch === "\r") {
        if (process.stdin.isTTY) process.stdin.setRawMode(false);
        process.stdout.write("\n");
        rl.close();
        resolve(buf);
      } else if (ch === "\u0003") { process.exit(130); } else buf += ch;
    });
  });
}

function sha256Short(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

async function main(argv) {
  const args = argv.slice(2);
  if (args.includes("--help") || args.includes("-h") || args.length === 0) { console.log(usage()); return; }
  const get = (flag) => { const i = args.indexOf(flag); return i !== -1 ? args[i + 1] : null; };
  const dryRun = args.includes("--dry-run");

  if (args.includes("--serve")) {
    const port = Number(get("--port") || 8765);
    const token = randomBytes(16).toString("hex");
    const server = createServer(async (req, res) => {
      const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
      try {
        if (req.url === "/health" && req.method === "GET") return send(200, { ok: true, service: "maximus-connector" });
        if (req.headers["x-maximus-token"] !== token) return send(401, { error: "bad token" });
        let body = "";
        for await (const chunk of req) body += chunk;
        const data = body ? JSON.parse(body) : {};
        if (req.url === "/check" && req.method === "POST") {
          const steps = buildInstallSteps({ server: data.server, users: [] }, { scriptText: "" });
          await runStep(steps[0], { password: data.password || "" });
          return send(200, { ok: true });
        }
        if (req.url === "/install" && req.method === "POST") {
          const result = await runInstall(data.job, { password: data.password || "", scriptText: data.scriptText || "" });
          return send(200, result);
        }
        return send(404, { error: "not found" });
      } catch (e) { return send(500, { error: String(e.message || e).slice(0, 300) }); }
    });
    server.listen(port, "127.0.0.1", () => {
      console.log(`Maximus connector bridge listening on http://127.0.0.1:${port}`);
      console.log(`Panel token (paste it into the panel once): ${token}`);
      console.log("Token fingerprint:", sha256Short(token));
    });
    return;
  }

  const jobPath = get("--job");
  if (!jobPath) { console.error(usage()); process.exitCode = 2; return; }
  const job = JSON.parse(readFileSync(jobPath, "utf8"));
  const scriptPath = get("--script");
  const scriptText = scriptPath ? readFileSync(scriptPath, "utf8") : (job.scriptText || "");
  if (!scriptText && !dryRun) throw new Error("no install script: pass --script <file> or include scriptText in the job");
  let password = process.env.MAXIMUS_SSH_PASSWORD || "";
  const keyPath = get("--key") || "";
  if (job.server.auth === "key" && !keyPath) throw new Error("key auth needs --key <path to private key>");
  if (job.server.auth !== "key" && !password && !dryRun) {
    if (args.includes("--ask-pass")) password = await askPassword();
    else throw new Error("password required: set MAXIMUS_SSH_PASSWORD or use --ask-pass");
  }
  if (keyPath) job.server.keyPath = keyPath; // buildInstallSteps reads it from the server record
  const result = await runInstall(job, { password, dryRun, scriptText });
  if (dryRun) {
    for (const s of result.steps) console.log(`[${s.label}]`, s.argv.join(" "));
    console.log("dry-run only: nothing was executed, nothing was installed.");
    return;
  }
  const outName = `${String(job.server.name || "server").replace(/[^a-zA-Z0-9._-]+/g, "-")}-node.json`;
  const nodeRecord = { ...job.server, status: "ready", installedAt: new Date().toISOString(), xrayVersion: result.xrayVersion || "" };
  if (result.realityKeys) {
    nodeRecord.realityPublicKey = result.realityKeys.publicKey;
    writeFileSync(outName, JSON.stringify({ server: nodeRecord, realityPrivateKey: result.realityKeys.privateKey, warning: "REALITY private key — save it somewhere safe, then delete this file. It is never sent to the panel or the Worker." }, null, 2));
    console.log(`\nREALITY private key is in ${outName} — save it somewhere safe, then delete that file.`);
  } else {
    writeFileSync(outName, JSON.stringify({ server: nodeRecord }, null, 2));
  }
  console.log(`\nDone. Import ${outName} back into the panel (section IX, "سرورهای من").`);
  console.log("Health:", (result.health || "").split("\n")[0]);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv).catch((e) => { console.error("connector failed:", e.message); process.exitCode = 1; });
}
