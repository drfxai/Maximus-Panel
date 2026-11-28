# Maximus Panel

> **Languages:** [English](README.md) (default) · [فارسی](README-fa.md) · [Русский](README-ru.md) · [中文](README-zh.md)

> 📖 **Visual setup guide:** [INSTALL.md](INSTALL.md) — install in 4 steps, with pictures.

![Maximus Panel — Gladiator in the Colosseum](assets/promo-hero.webp)

A VPN connection panel for MAXIMUS-VPN — Roman gladiator theme inspired by
the film Gladiator (2000), galactic-blue light and dark themes, liquid-glass
design. The panel interface is in **English by default**, with **Persian,
Russian and Chinese** as options (switcher in the panel header; the choice is
remembered). Static front-end, plus an **optional Cloudflare Worker backend**
(`worker/`) for real user management and subscriptions — without it, the
panel works in local-only mode (localStorage, demo users).

The panel's nine-section structure is modelled on NightLine; no code was
copied from it (its licence is NOASSERTION — details in
`THIRD_PARTY_NOTICES.txt`). The backend only took ideas from similar projects
(Tabora, Apex, BPB, edgetunnel) — quota/expiry auto-disable, multi-format
subscriptions, hidden admin path — and all code was written from scratch for
Maximus.

## Showcase

![Liquid-glass panel with stats, QR and world map](assets/promo-features.webp)

![Cloudflare tunnel + personal Ubuntu server, connected by light](assets/promo-server.webp)

Real Worker tunnel + smart personal server (section IX): without a personal
server, Worker only; with a personal server, UDP, REALITY and Hysteria2 open
up too.

## Sections

| # | Section | What it does |
|---|---------|--------------|
| I | Command Dashboard | Legion stats, shortcuts, latest gladiators |
| II | Subscription | Subscription link, VLESS / Trojan configs, QR |
| III | Gladiators (Subscribers) | Create, search, enable/disable, delete |
| IV | WARP Forge | WireGuard / AmneziaWG / MASQUE configs with a real X25519 key |
| V | Panel Connection | Domain, port, subscription path, Worker address |
| VI | Network Lab | DoH test with three resolvers, CIDR sampling, JSON output |
| VII | Routing & DNS | Private DNS, ProxyIP, chain proxy, JSON document |
| VIII | Advisor & Security | Advisor commands, security checklist, JSON backup |
| IX | My Servers | Personal Ubuntu server as an extra node — automatic Xray install (local connector), REALITY and Hysteria2 |

## Backend — Worker

The `worker/` folder is a single-file Cloudflare Worker (no npm
dependencies): user management in KV, admin API with a Bearer token, a public
subscription per user — **and a real VLESS/Trojan tunnel**: the client
connects to the Worker over WebSocket, the Worker reads the header and proxies
TCP traffic with `cloudflare:sockets`. So the generated configs only connect
after `wrangler deploy` — no personal server needed. Full deploy, ProxyIP and
real-client testing details are in `worker/README.md`.

**Architecture — what runs where:**

| Part | Where | Default |
|------|-------|---------|
| Panel (front-end) | **Served by the Worker itself** (Static Assets, `dist/`) — one URL is panel + API + tunnel. Pages / GitHub Pages / a static host still work as a separate host | — |
| Worker: admin API + subscription + **tunnel** | Cloudflare Workers on `*.workers.dev` | Taken from the request itself — **no extra setup after `wrangler deploy`** |
| Tunnel connect address (the host the client connects to) | **The Worker itself** — or a ProxyIP / personal domain | The Worker host; the manual **Domain** field in the panel changes it |

`workers.dev` is usually filtered for VPN traffic; that is why links can
point to a **ProxyIP** (a clean Cloudflare IP, the `PROXYIP` variable) or a
**personal domain** attached to the Worker instead — while SNI always stays
the Worker host. UDP is not possible on the Worker (Telegram calls, gaming,
QUIC do not work); the way around that is a personal server
(`FEATURE-ROADMAP.md`).

Connect-address priority in generated links: manual Domain field in the panel
(`?domain=`) > first `PROXYIP` in the Worker > `PANEL_DOMAIN` variable >
the Worker's own host from the request > the placeholder
`maximus.drfx.online` (no real domain exists yet).

Quick deploy — one URL serves the panel, the API, subscriptions and
the tunnel (Static Assets, `wrangler.toml` `[assets]` → `dist/`):

```bash
npm run build                              # builds dist/ first
cd worker
wrangler kv namespace create MAXIMUS_KV   # put the id in wrangler.toml
wrangler kv:key put --binding=MAXIMUS_KV admin:token "$(openssl rand -hex 32)"  # admin token (NOT a secret — see worker/README.md, Error 1101)
wrangler deploy                           # -> https://maximus-panel-worker.<you>.workers.dev
```

Open that URL: the panel loads from the Worker itself, and the
Worker address in section V "Panel Connection" is already filled in
— only the admin token still needs entering (once, kept in
sessionStorage). Opened from anywhere else, the panel stays
local-only until a Worker address is entered by hand. Without a
Worker address, the panel works exactly as before in local-only mode.

Multi-format subscriptions: plain text, base64, Clash/Mihomo YAML and
Sing-box JSON — via `?format=` or automatically from the client's User-Agent.
A disabled, expired or over-quota user's subscription automatically returns
403 (auto-disable). The admin API can also be hidden behind a secret path with
`ADMIN_PATH`.

**Personal server (optional):** the Worker alone has no UDP, REALITY or
Hysteria2 — those are only possible on a personal server. Section IX "My
Servers" registers an Ubuntu server as an extra node; each gladiator can be
on the "Worker tunnel" or the "personal server". The browser and the Worker
cannot SSH, so the small `server/connector.mjs` connector does the install —
the user runs it once on their own computer (or calls its local bridge from
inside the panel): Xray install, VLESS/Trojan/REALITY/Hysteria2
configuration, health check, and server registration. The SSH password lives
only in memory for that one session and is never saved, backed up, or sent to
the Worker; the REALITY private key is only in the result file on the user's
computer. The Worker only keeps the sanitised server record in
`/api/servers`, and a ready server user's subscription returns that server's
links (+ REALITY and Hysteria2); an uninstalled or unregistered server returns
503, not a Worker link. Full details in `server/README.md` and
`worker/README.md`.

## Run

```bash
npm install
npm run build     # produces dist/ and the single-file index.html
npm run dev       # serves dist/ at http://localhost:8080/
```

Or with no tools at all: open `index.html` in a browser (the images in
`assets/` and the QR library in `vendor/` must sit next to it).

## Deploy

- **One URL, paste-only (recommended):** copy `worker/worker.js`
  into the Cloudflare dashboard (**Workers & Pages** → **Create** →
  **Worker** → **Edit code** → paste → **Save and deploy**), bind
  the `MAXIMUS_KV` namespace and set the admin token as KV key
  `admin:token` (NOT as a secret — a secret binding breaks startup
  with live error 1101, see `worker/README.md`), then
  open the Worker's `*.workers.dev` URL — the panel is embedded in
  the script and loads immediately. No terminal, no wrangler.
  Details in `worker/README.md`.
- **One URL with wrangler:** `npm run build` then `wrangler deploy`
  from `worker/` — the Worker serves the panel from `dist/` itself
  (full photos), plus the API, subscriptions and tunnel.
- **Cloudflare Pages:** deploy the `dist/` output (`npm run build` then
  `npx wrangler pages deploy dist --project-name maximus-panel`) — the
  panel then needs the Worker address entered in section V.
- **GitHub Pages:** serve this repo with Pages from the `main` branch and the
  root; the single-file `index.html` at the root is ready.
- **Backend (optional):** deploy from `worker/` as in the "Backend" section
  above; enter the Worker address in "Panel Connection" so the panel connects
  to the API.

## Tests

```bash
npm test          # unit + build + DOM + worker + i18n tests (103 tests, no browser needed)
npm run test:worker  # only the Worker tests (16 management + 16 tunnel + 6 servers + 10 assets tests)
npm run test:e2e  # Playwright end-to-end (needs: npx playwright install chromium)
npm run check     # node --check on every JS file + worker.js import check
```

Details and fixed bugs are in `TEST_REPORT.md` and `CHANGELOG.md`.

## Repo layout

```text
src/
  index.html      HTML shell (9 sections, English default, fa/ru/zh options)
  styles.css      design tokens, galactic-blue light/dark, liquid glass
  app.js          DOM wiring, dropdowns, persistence, theme + language switcher
  lib/
    core.js       pure logic (links, CIDR, routing, WARP configs, backup,
                  personal-server records / links / Xray config / install script)
    i18n.js       language dictionaries (en default, fa, ru, zh) + dir/lang switching
    x25519.js     real X25519 (RFC 7748) for WARP keypairs
server/           connector.mjs — local SSH bridge for the personal-server
                install (zero deps, Node ≥ 20); README.md explains the
                once-vs-automatic split and the credential rules
assets/           colosseum.webp.b64, helmet.webp.b64 — images as base64 *text*
                (the GitHub snapshot push only accepts UTF-8 files;
                `npm run build` decodes them to dist/assets/*.webp and
                embeds them in the single-file index.html)
                promo-hero.webp, promo-features.webp, promo-server.webp —
                promotional images for this README (binary files, uploaded
                via the GitHub web UI, not the snapshot push)
                install-step-1.webp … install-step-4.webp — the 4 pictures
                of the visual setup guide (INSTALL.md; also binary, web-UI
                upload only)
INSTALL.md        visual setup guide (English, 4 steps with pictures);
                INSTALL-fa.md, INSTALL-ru.md, INSTALL-zh.md — translations
vendor/           qrcode.min.js — qrcode-generator 1.4.4, vendored, MIT
scripts/          build.mjs, serve.mjs, e2e.mjs
tests/            core, x25519, build, dom, server, i18n tests (node:test)
worker/           worker.js (single-file backend), wrangler.toml,
                README.md, tests/worker.test.mjs, tests/tunnel.test.mjs,
                tests/servers.test.mjs
dist/             build output (gitignored)
index.html        single-file distribution (built, ~1.6 MB)
```

## Honest limitations

- **Demo data:** the first four gladiators (`Maximus` and friends) are
  samples; delete them and the panel stays empty, with your real data stored
  in localStorage.
- **Not a real WARP:** the forge creates a real X25519 key, but the address
  `172.16.0.2/32` and `Reserved = 0` are placeholders; the real address and
  Reserved only come from official Cloudflare WARP account registration. The
  private key is never stored — it must be generated again after closing the
  page.
- **MASQUE** is exported as a JSON profile, not `.conf` (there is no `.conf`
  format for MASQUE).
- **AmneziaWG:** the junk settings are client-side only and only work with an
  AmneziaWG-compatible server; a standard WARP server may reject them.
- **DoH / CIDR:** the DoH test depends on internet access and the resolvers'
  CORS; if the network is blocked, the panel shows "no answer" and does not
  freeze. CIDR sampling only generates random IPs from the range and does not
  test a real connection.
- **QR:** works offline with the vendored library.
- **The Worker tunnel is TCP only — no UDP:** Telegram voice/video calls,
  most games and QUIC do not go through the tunnel (a Workers platform
  limitation). The way around it is a personal server (section IX +
  `server/README.md`). Free Worker limits: 100k requests per day and a CPU
  cap; `workers.dev` is usually filtered for VPN traffic — which is why the
  connect address can be a ProxyIP or a personal domain. `usedBytes` is
  measured from the bytes of each tunnel session (best effort: recorded at
  session end). Details in `worker/README.md`.
- **Personal server — a real install on a live server has not been tested:**
  the connector was checked with `--dry-run` (prints all SSH commands), the
  local bridge (`/health` + token enforcement + clean error without a
  password) and unit tests, but there was no live Ubuntu server in this
  environment to run a real install on. Read `--dry-run` first before trusting
  it on a real server.
