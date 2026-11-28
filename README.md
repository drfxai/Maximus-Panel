# ⚔ Maximus Panel — Exclusive Edition

> *Strength and honor.* · قدرت و افتخار

A Cloudflare Worker panel, proxy core and Telegram bot built to keep people
connected under heavy filtering (DPI, SNI filtering, IP blocking, throttling).
Clean-room code by **DrFXAi**.

[YouTube](https://www.youtube.com/@DrFXAi) · [Telegram](https://t.me/DrFXAi) · [GitHub](https://github.com/drfxai/Maximus-Panel) · فارسی: [README_FA.md](README_FA.md)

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
* Mux / XUDP is not supported by the Worker — keep Mux off in clients. UDP other than DNS is not proxied
  (Workers have no UDP sockets).
* TLS fragment is emitted in Xray JSON and sing-box (≥1.12) configs; share links and Clash cannot carry it.
* ECH depends on the client and on Cloudflare's ECH availability; it has been blocked in Iran at times.

© 2026 DrFXAi. All rights reserved. Free edition: personal, non-commercial use. See [LICENSE](LICENSE).

*What we do in life echoes in eternity.*
