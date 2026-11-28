# Maximus Panel — Personal-server connector (`server/`)

The panel's section IX «سرورهای من» lets a user add their own Ubuntu
server as an **extra node beside the Cloudflare Worker tunnel**. This
folder is the other half of that feature: the tiny program that does
the one thing the panel and the Worker honestly cannot do — **SSH**.

## Why this exists (read first)

A browser page has no SSH client, and a Cloudflare Worker has no TCP
sockets to arbitrary hosts. So neither the panel nor the Worker can
ever SSH into your Ubuntu box. The only honest way to do Hikaru's
«smart connect» — type host + username + password once and the install
happens by itself — is a small program that runs **once on a machine
you own** (your PC), where an SSH client exists. That program is
`connector.mjs`: zero npm dependencies, Node ≥ 20, uses only the
system `ssh` / `sshpass` binaries.

## What the user does once vs what is automatic

| Step | Who | What |
|------|-----|------|
| 1 | User, in the panel | Section IX: enter server name, host/IP, SSH port, username, password **or** SSH key, and tick REALITY / Hysteria2 if wanted. The password lives only in memory for this session — it is never saved, never backed up, never sent to the Worker. |
| 2a | User, once, on their PC (**automatic path**) | Run the bridge: `node server/connector.mjs --serve` — it prints a one-time token. Paste the token into the panel once. From then on, «نصب / بررسی» in the panel installs and health-checks the server itself. |
| 2b | User, once, on their PC (**manual path**, no bridge) | In the panel, «دانلود فایل شغل (job)» — the job file has **no credentials**. Run `node server/connector.mjs --job maximus-server-job.json` (it asks for the SSH password once, or use `--ask-pass` / `MAXIMUS_SSH_PASSWORD`). Then «وارد کردن نتیجه‌ی نصب» with the `<name>-node.json` it writes. |
| 3 | Automatic (connector) | SSH → install Xray-core from the official Xray-install script → write the generated config (VLESS+WS+TLS :443, Trojan+WS+TLS :8443, REALITY :8444 if asked, Hysteria2 :8443 UDP if asked) → self-signed TLS cert if no real cert exists → `ufw` rules → `systemctl enable --now xray` → health check → generate the REALITY keypair **on the server** (`xray x25519`). |
| 4 | Automatic (panel) | The server shows «آماده». Per-user, pick the node in the «مسیر» column (gladiators table) or at user creation: «تونل Worker» or the personal server. Links, QR and subscriptions follow the choice. |

After step 2, nothing else is manual: users assigned to the server
get its links, and the Worker serves them from its registry
(`/api/servers`) when it is connected.

## What the server unlocks (the Worker alone cannot)

- **UDP** — Telegram voice/video calls, gaming, QUIC.
- **REALITY** (TCP, port 8444) and **Hysteria2** (UDP, port 8443).
- These are **never** claimed for the Worker tunnel: the panel only
  shows them for a personal server that is `ready` and has a REALITY
  public key.

## Security — where credentials live

- **Password:** prompted once (or `MAXIMUS_SSH_PASSWORD` env var), sent
  to the connector over SSH via `sshpass -e` (`SSHPASS` env var — never
  on the command line, where `ps` could see it). It is **never written
  to disk, never logged, never put in a backup, never sent to the
  Worker**. The panel clears its copy after one bridge install.
- **SSH key (recommended afterwards):** `--key ~/.ssh/id_ed25519`.
  The panel records only `auth: "key"` and the local key *path* for the
  one bridge call — the key itself never leaves your PC.
- **REALITY private key:** generated on the server, written only into
  the `<name>-node.json` result file on your PC, with a warning to save
  it somewhere safe and delete the file. It is **never** in the panel,
  in localStorage, in a backup, or on the Worker. The panel and the
  Worker only ever hold the REALITY **public** key.
- **Job files** are validated by `validateJob()`: any job containing
  a `password` / `privateKey` field is rejected before anything runs.
  The Worker API (`/api/servers`) rejects credential fields with a
  hard 400 for the same reason.
- **Bridge (`--serve`):** binds `127.0.0.1` only, never the network.
  Every request except `GET /health` needs the one-time token printed
  at startup (`X-Maximus-Token` header). The panel keeps that token in
  `sessionStorage` only (cleared when the tab closes).

## Commands

```bash
# Manual install (once) — password asked once, never stored:
node server/connector.mjs --job maximus-server-job.json
node server/connector.mjs --job maximus-server-job.json --key ~/.ssh/id_ed25519

# See exactly what would run, without touching the server:
node server/connector.mjs --job maximus-server-job.json --dry-run

# Bridge (panel talks to it automatically):
node server/connector.mjs --serve [--port 8765]
# -> prints the one-time token; paste it into the panel (section IX)
```

## Result file

`<server-name>-node.json` (written in the current directory):

```json
{
  "server": { "id": "…", "name": "…", "host": "…", "status": "ready",
              "realityPublicKey": "…", "xrayVersion": "…", "installedAt": "…" },
  "realityPrivateKey": "… (only if REALITY was enabled)",
  "warning": "REALITY private key — save it somewhere safe, then delete this file."
}
```

Import it in the panel (section IX → «وارد کردن نتیجه‌ی نصب»).

## What the connector does NOT do

- It does **not** run in the browser or on the Worker (it cannot).
- It does **not** provision a server, buy a VPS, or register a domain.
- It does **not** measure traffic: `usedBytes` for server users is
  stored, not measured (the Worker counts tunnel bytes only).
- Hysteria2 is a separate binary downloaded from its official release;
  REALITY needs the client to support it (v2rayNG / Hiddify / Streisand).

## Tests

```bash
npm test   # tests/server.test.mjs covers the connector + core server logic
```

## Honest limitation

A real SSH install against a live Ubuntu server could **not** be
tested in this environment (no live server here). What *was* tested:
the full dry-run (`--dry-run` prints every SSH command), the bridge
(`/health` + token enforcement + clean failure without a password),
and the unit tests above. Before trusting it on a real box, run
`--dry-run` first and read the commands — they are deliberately plain
`ssh` invocations so you can audit them.
