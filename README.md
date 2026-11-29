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
| One subscription, many fallback routes, auto-switch to the fastest | TLS fragment, ECH, uTLS fingerprints, random paths and SNI | Fixed exit for YouTube, XUDP DNS, QUIC fallback to TCP | Scan in your browser, best IPs applied to every config automatically | Users get their own sub, QR and usage with `/code` |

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
   *Edit code* → delete everything → paste the contents of **`dist/worker.js`** → *Deploy*.
   Then *Settings* → *Bindings* → *Add* → *KV namespace* → variable name **`KV`** → select `maximus` → *Deploy*.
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
`CLOUDFLARE_ACCOUNT_ID` and `KV_NAMESPACE_ID` as repository secrets and run it.

---

## Features

**Proxy core** — VLESS and Trojan over WebSocket with early data (`?ed=2560`, `Sec-WebSocket-Protocol`),
`cloudflare:sockets` outbound, UDP/53 DNS tunnelled over DoH (VLESS and Trojan), automatic retry through
PROXYIP relays (for Cloudflare-hosted targets) and an optional NAT64 route, with a bounded replay buffer so
the retry is transparent. Serialized writes for backpressure; every exit path closes socket and WebSocket.

**"Always connected" subscriptions** — one subscription, many fallbacks, most resilient first:
own-server REALITY → CDN VLESS + TLS fragment on clean IPs → Trojan + fragment → plain domain → ECH (optional)
→ chain *Cloudflare → own server* → Hysteria2 → WARP / WARP-on-WARP → more clean-IP variants → no-TLS (optional).
Random paths per profile, random subdomain SNI on wildcard domains, uTLS fingerprints, port spreading.
Every format has an auto-switch group: Xray `observatory + leastPing` balancer, sing-box `urltest`, Clash `url-test`.
Formats: base64 links, raw, Xray JSON (v2rayNG/v2rayN/Streisand), sing-box JSON (Hiddify/NekoBox; `?format=singbox-legacy`
for sing-box 1.11), Clash Meta YAML. Auto-detected by User-Agent or `?format=`.

**Panel** — first-run setup (PBKDF2-SHA256, 100k iterations), HMAC session cookies (HttpOnly, SameSite=Strict),
CSRF tokens bound to the session, same-origin checks, login rate limiting, strict CSP. A default user is created on
setup and its QR / one-tap import buttons are on the dashboard. Users with quota, expiry, device limit, traffic,
renew/reset/rotate. Clean-IP scanner (browser-side). Custom domains with routing check. Personal Ubuntu servers
(one-line installer for official Xray REALITY + optional Hysteria2; links register themselves — no SSH credentials
ever). WARP account generator. Backup/restore, update check (GitHub releases), Persian (RTL) + English,
liquid-glass Gladiator (light) / night-sky (dark) themes, reduced-motion aware.

**Telegram bot** — webhook at `/bot/<secret>` with Telegram's secret-token header. Admin: `/status /users
/add /del /renew /sub /servers /scan /backup /about`. Optional user mode: users send `/code XXXX` and get their
own subscription, QR and usage.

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
