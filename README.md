<p align="center">
  <img src="docs/media/hero.jpg" alt="Maximus Panel — Strength and honor" width="100%">
</p>

<p align="center">
  <a href="https://github.com/drfxai/Maximus-Panel/releases"><img src="https://img.shields.io/github/v/release/drfxai/Maximus-Panel?style=for-the-badge&color=e2b553&labelColor=14101e&label=release" alt="Release"></a>
  <img src="https://img.shields.io/badge/Cloudflare-Workers-e2b553?style=for-the-badge&logo=cloudflare&logoColor=f6821f&labelColor=14101e" alt="Cloudflare Workers">
  <img src="https://img.shields.io/badge/VLESS%20%C2%B7%20Trojan-WS%20%2B%20TLS-e2b553?style=for-the-badge&labelColor=14101e" alt="VLESS Trojan">
  <img src="https://img.shields.io/badge/UI-FA%20%C2%B7%20EN-e2b553?style=for-the-badge&labelColor=14101e" alt="Persian and English">
  <a href="https://t.me/DrFXAi"><img src="https://img.shields.io/badge/Telegram-DrFXAi-e2b553?style=for-the-badge&logo=telegram&logoColor=26a5e4&labelColor=14101e" alt="Telegram"></a>
</p>

<h3 align="center">One Cloudflare Worker. Panel, proxy core and Telegram bot.<br>Built to keep people connected under heavy filtering.</h3>

<p align="center">
  <a href="#install-in-3-steps"><b>🚀 Install in 3 steps</b></a> ·
  <a href="#features"><b>⚔ Features</b></a> ·
  <a href="#screenshots"><b>🖼 Screenshots</b></a> ·
  <a href="README_FA.md"><b>🇮🇷 فارسی</b></a> ·
  <a href="https://www.youtube.com/@DrFXAi"><b>▶ YouTube</b></a>
</p>

| ⚡ Always connected | 🛡 Beats DPI | 🎬 YouTube that plays | 🔎 Clean-IP scanner | 🤖 Telegram bot |
|:--:|:--:|:--:|:--:|:--:|
| One subscription, many fallback routes, auto-switch to the fastest | TLS fragment with per-operator presets (MCI, Irancell, TCI, Rightel), ECH, uTLS, random paths and SNI | Fixed exit for YouTube, XUDP DNS, QUIC fallback to TCP | Scan in your browser, best IPs applied to every config automatically | Inline menus in Persian/English, one free trial per user per day, service card with QR |

<p align="center"><img src="docs/media/showcase.jpg" alt="Maximus Panel on desktop and mobile" width="100%"></p>

Clean-room code by **DrFXAi** · [YouTube](https://www.youtube.com/@DrFXAi) · [Telegram](https://t.me/DrFXAi)

> **Honesty first:** no tool can guarantee 100% connectivity. Maximus builds
> several fallback routes, ordered by resilience, so your client can switch to
> whichever one works on your network today.

> **Read before deploying:** Cloudflare's Self-Serve Subscription Agreement,
> §2.2.1(j), prohibits using its services "to provide a virtual private network
> or other similar proxy services", and §2.2.1(b) prohibits sending a proxied
> domain's traffic to Cloudflare IPs not assigned to it (the "clean IP" technique).
> Cloudflare can suspend accounts that do this. You are responsible for how you use it.
> https://www.cloudflare.com/terms/

---

## Install in 3 steps

### Option A — Cloudflare Dashboard (no tools needed)

1. **Create a KV namespace:** Dashboard → *Storage & Databases* → *KV* → *Create* → name it `maximus`.
2. **Create the Worker:** *Workers & Pages* → *Create* → *Start with Hello World* → *Deploy* →
   *Edit code* → delete everything → paste the contents of **`dist/worker.js`** ([download the latest `worker.js`](https://github.com/drfxai/Maximus-Panel/releases/latest/download/worker.js)) → *Deploy*.
   Then *Settings* → *Bindings* → *Add* → *KV namespace* → variable name **`KV`** → select `maximus` → *Deploy*.

   > ⚠️ **Set a `SETUP_KEY` before you open the panel.** Until the first-run form is completed, *anyone*
   > who finds your Worker URL can open `/panel` and choose the admin password. In *Settings* →
   > *Variables and Secrets* → *Add* → type **Secret**, name **`SETUP_KEY`**, a long random value → *Deploy*.
   > The setup form then asks for that key. (Optional: add `BOT_TOKEN` the same way.)
3. **Open the panel:** `https://<your-worker>.<you>.workers.dev/panel` → choose an admin password →
   your ready config and QR appear immediately. Add a custom domain (strongly recommended — `workers.dev`
   is filtered in Iran) under *Settings → Domains & Routes*, then add it in the panel's **Domains** page.

### Option B — wrangler CLI

```bash
npm install
npx wrangler kv namespace create KV        # paste the printed id into wrangler.toml
npm run deploy                             # builds and deploys
```

Optional secrets: `npx wrangler secret put SETUP_KEY` (required on the first-run form — protects a
fresh deploy from being claimed by someone else), `npx wrangler secret put BOT_TOKEN`.

### Option C — GitHub Actions

`.github/workflows/deploy.yml` is a ready template: add `CLOUDFLARE_API_TOKEN`,
`CLOUDFLARE_ACCOUNT_ID` and `KV_NAMESPACE_ID` as repository secrets and run it (manually, or by pushing a
`V*` / `v*` tag). `.github/workflows/ci.yml` runs typecheck and tests on every push and pull request.

> The dashboard install (Option A) has no cron trigger. To get automatic clean-up of expired trial accounts
> and queued broadcasts, add one under *Settings* → *Trigger events* → *Cron* (e.g. `17 * * * *`).
> Option B/C pick it up from `wrangler.toml`.

---

## Features

**Proxy core** — VLESS and Trojan over WebSocket with early data (`?ed=2560`, `Sec-WebSocket-Protocol`),
`cloudflare:sockets` outbound, UDP/53 DNS tunnelled over DoH (VLESS and Trojan), automatic retry through
PROXYIP relays (for Cloudflare-hosted targets) and an optional NAT64 route, with a bounded replay buffer so
the retry is transparent. **Race dialing:** the relays (up to 3) are dialled at the same time and the first TCP
connection that opens wins; the others are closed at once. Both NAT64 attempts race the same way (on different
A records when the host has several). YouTube hosts keep a single fixed exit, so they are not raced.
**PROXYIP from DNS:** a relay entry `txt:relays.example.com` is replaced by the relays listed in that name's TXT
record (comma/space separated, cached 5 min), so you can change relays without touching the panel. DoH answers
(also negative ones) are cached per isolate. Serialized writes for backpressure; every exit path closes socket
and WebSocket.

**"Always connected" subscriptions** — one subscription, many fallbacks, most resilient first:
own-server REALITY → CDN VLESS + TLS fragment on clean IPs → Trojan + fragment → plain domain → ECH (optional)
→ chain *Cloudflare → own server* → Hysteria2 → WARP / WARP-on-WARP → more clean-IP variants → no-TLS (optional).
Random paths per profile, random subdomain SNI on wildcard domains, uTLS fingerprints, port spreading.
Every format has an auto-switch group: Xray `observatory + leastPing` balancer, sing-box `urltest`, Clash `url-test`.
Formats: base64 links, raw, Xray JSON (v2rayNG/v2rayN/Streisand), sing-box JSON (Hiddify/NekoBox; `?format=singbox-legacy`
for sing-box 1.11), Clash Meta YAML. Auto-detected by User-Agent or `?format=`.

* **Fragment presets:** Light / Balanced / Strong plus operator starting points — **MCI (Hamrah-e Aval), Irancell,
  TCI (fixed line), Rightel, Gaming (low latency)** — or Custom. Presets are starting points, not measurements:
  switch when a network stops connecting. Any link can choose its own with `?frag=mci` (`irancell`, `tci`,
  `rightel`, `gaming`, `light`, `balanced`, `strong`, `off`), e.g. one link for MCI users and one for Irancell users.
* **Iran routing pack** (Settings → Routing, on by default): `.ir` domains and Iranian IPs go **direct** (and
  `.ir` names resolve with the local DNS), ads are **blocked** (`category-ads-all`). Xray uses the stock geo
  files; sing-box downloads the `geoip-ir` / `geosite-category-ads-all` rule sets through the proxy; Clash uses
  GEOIP/GEOSITE with a jsDelivr mirror for the geo databases.
* **Port matrix** (optional): one profile per clean IP × TLS port (443/8443/2053/2083/2087/2096), capped by
  "max configs" (≤ 40).
* **Faster refreshes:** subscriptions carry an `ETag`; clients sending `If-None-Match` get `304 Not Modified`
  with fresh usage headers and no body. Random paths/SNIs stay stable inside one update window (so the ETag
  holds) and rotate on the next one. JSON is minified (`?pretty=1` for readable output).

**Panel** — first-run setup (PBKDF2-SHA256, 100k iterations), HMAC session cookies (HttpOnly, SameSite=Strict),
CSRF tokens bound to the session, same-origin checks, login rate limiting, strict CSP. A default user is created on
setup and its QR / one-tap import buttons are on the dashboard. Users with quota, expiry, device limit, traffic,
renew/reset/rotate. Clean-IP scanner (browser-side). Custom domains with routing check. Personal Ubuntu servers
(one-line installer for official Xray REALITY + optional Hysteria2; links register themselves — no SSH credentials
ever). WARP account generator. Backup/restore, update check (GitHub releases), Persian (RTL) + English,
liquid-glass Gladiator (light) / night-sky (dark) themes, reduced-motion aware.

**Telegram bot v2** — webhook at `/bot/<secret>` with Telegram's secret-token header; navigation edits one
message in place (inline keyboards, `editMessageText`, every button answered).

* **Users:** branded welcome and main menu — 🎁 Free trial · 👤 My service (card with usage bar, expiry,
  device limit, copy-button and `<code>` links for v2rayNG / Hiddify / Streisand, sing-box and Clash, QR code)
  · 📚 Connection guide per app (v2rayNG, Hiddify, Streisand, sing-box, Clash Verge / FlClash) · 🆘 Support (link
  set by the admin) · 🌐 Language (فارسی / English, remembered per user) · ℹ️ About.
* **Free trial:** each Telegram user (by user id, not chat) gets **at most one trial per UTC day**; the account
  expires **24 hours** after creation (configurable 1–168 h) with a **1 GB** quota and **1 device** by default.
  Optional global daily cap and **forced channel join** (checked with `getChatMember`; make the bot an admin of
  the channel). Expired trials are removed by the hourly cron (6 h after expiry) or when the same user gets a
  new trial. Configure it in the panel → **Telegram bot**, or toggle it from the bot's admin menu.
* **Admins:** 👑 admin menu — status, paginated users (view, +7/30/90 days, QR, delete with confirmation),
  quick-add plans, trial stats, trial on/off, broadcast (`/broadcast text` → preview → confirm; sent in
  batches of 40, the rest continues with a button or the cron). All slash commands still work:
  `/admin /status /users /add /del /renew /sub /broadcast /servers /scan /backup /about`.
* Optional user mode: users send `/code XXXX` to link an account the admin created.
* **Set webhook** in the panel also registers the command menus (default scope in English and Persian, plus
  the admin list for each admin chat).

## Screenshots

| Login | Dashboard (light) |
|:--:|:--:|
| <img src="docs/media/login-fa-dark-desktop.jpg" width="100%"> | <img src="docs/media/dashboard-fa-light-desktop.jpg" width="100%"> |
| **Users** | **Settings** |
| <img src="docs/media/users-fa-dark-desktop.jpg" width="100%"> | <img src="docs/media/settings-fa-light-desktop.jpg" width="100%"> |

<p align="center">
  <img src="docs/media/dashboard-fa-dark-mobile.jpg" width="23%">
  <img src="docs/media/users-fa-light-mobile.jpg" width="23%">
  <img src="docs/media/settings-fa-dark-mobile.jpg" width="23%">
  <img src="docs/media/login-fa-light-mobile.jpg" width="23%">
</p>

## Paths

| Path | What |
|---|---|
| `/panel` (or `PANEL_PATH`) | Admin panel |
| `/sub/<token>` | Subscription (`?format=base64|raw|xray|singbox|singbox-legacy|clash`) |
| any other path + WebSocket upgrade | Proxy core (optional `?pip=host:port` relay override) |
| `/bot/<secret>` | Telegram webhook |
| `/install/<token>` · `/srv/callback` | Own-server installer and its callback |
| `/` | Neutral placeholder page |

## Development

```bash
npm install
npm run typecheck && npm test        # unit tests (node --test)
npm run dev                          # wrangler dev on :8787
node test/e2e.mjs                    # end-to-end against wrangler dev (fresh KV)
node scripts/screens.mjs             # screenshots → out/screens
```

Architecture: `src/core` (protocol parsers, tunnel, DNS/NAT64, accounting), `src/sub` (strategy + emitters),
`src/panel` (auth, API, service layer, servers, WARP), `src/bot` (Telegram client, commands, PNG QR),
`src/ui` (HTML shell, CSS, client app). `scripts/build.mjs` bundles everything into one `dist/worker.js`.

## Notes & limits

* Usage counters are aggregated per Worker isolate and flushed to KV at most every ~90 s per user
  (KV free tier: ~1,000 writes/day). Traffic and device counts are approximate.
* **KV writes of the bot:** a trial costs 3 writes (day marker and day counter, both with a TTL so they expire
  on their own, plus the users list); a language change 1; a broadcast 1–2 per batch; the cron writes only
  when a trial actually expired. On the free tier keep the daily trial cap well under ~250/day.
* **Telegram limits:** a free Worker may make 50 outgoing requests per invocation, so broadcasts go out 40 at a
  time (Telegram itself allows ~30 messages/s). `getChatMember` only works when the bot is a channel admin;
  if it is not, the trial stays closed for everyone (fail-closed).
* The clean-IP scanner runs in your browser and measures *your* network; it cannot test SNI filtering.
* XUDP (Xray's UDP-over-mux) is accepted for DNS: port-53 queries are answered over DoH. Other UDP is not
  proxied (Workers have no UDP sockets), so configs block QUIC (UDP 443) and apps fall back to TCP.
* YouTube locks each video URL to the IP that opened the page, while a Worker's egress IP changes per
  connection. YouTube hosts therefore leave through one fixed exit: your first PROXYIP, else the NAT64 gateway.
  A PROXYIP of your own is much faster than the public NAT64 gateway.
* TLS fragment is emitted in Xray JSON and sing-box (≥1.12) configs; share links and Clash cannot carry it.
* ECH depends on the client and on Cloudflare's ECH availability; it has been blocked in Iran at times.

© 2026 DrFXAi. All rights reserved. Free edition: personal, non-commercial use. See [LICENSE](LICENSE).

*What we do in life echoes in eternity.*

## Security & support

Report vulnerabilities privately (see [SECURITY.md](SECURITY.md)); bugs and ideas go to [Issues](https://github.com/drfxai/Maximus-Panel/issues). See [CHANGELOG.md](CHANGELOG.md) for release notes and [LICENSE](LICENSE) for the terms of use.
