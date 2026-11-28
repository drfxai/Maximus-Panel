# Maximus Panel — Worker backend

A single Cloudflare Worker (`worker.js`, no npm dependencies) that turns the
static panel into a real back end: user management in KV, an admin API,
public per-user subscriptions that render VLESS / Trojan links in exactly
the format the front-end already generates (`src/lib/core.js`) — **and a
real proxy tunnel**, so the generated configs actually connect with only
a Worker deploy and no personal server.

## Architecture — what runs where

| Piece | Where it runs | Default |
|---|---|---|
| Panel (front-end) | **Served by the Worker itself** (Static Assets, `dist/`) — one URL is panel + API + subscriptions + tunnel. Pages / GitHub Pages / any static host still work as a separate host | — |
| Worker: admin API + subscriptions + tunnel | Cloudflare Workers, `*.workers.dev` | derived from the request — **zero config after `wrangler deploy`** |
| VLESS / Trojan tunnel endpoint (the server clients connect to) | **This Worker itself** — WebSocket in, TCP out via `cloudflare:sockets` | the Worker host, or a ProxyIP / custom domain (see below) |

## Panel hosting — one URL for everything

The Worker serves the panel UI itself, like NightLine / BPB: `GET /`
returns the built panel from `dist/`, and `/api/*`, `/sub/*`,
`/health` and the WebSocket tunnel are handled by the Worker code.
Routing precedence inside `handleRequest`: WebSocket tunnel upgrade →
`/health` → `/sub/:uuid` → `/api/*` → Static Assets (`env.ASSETS.fetch`)
for everything else. The admin token is still entered once in the
panel (section V) and kept in sessionStorage; the panel detects its
own Worker host automatically (it probes `GET <origin>/health` and
adopts the origin only if it answers as this Worker), so when the
panel is served by the Worker the Worker-address field is already
filled in. Opened from anywhere else (GitHub Pages, a local file),
the probe fails silently and the panel stays local-only until a
Worker address is entered by hand.

Why Static Assets and not embedding the panel in `worker.js`: the
single-file `index.html` is ~1.77 MB (~1.16 MB gzipped), over the
**1 MB compressed script limit of the free plan** — an embedded
Worker would fail to deploy on the free tier. Static Assets have no
such limit, and `dist/` is only ~35 KB of HTML plus separate JS/CSS.

Deploying is one command (from the repo root, then `worker/`):

```bash
npm run build          # builds dist/ — the Worker serves this directory
cd worker
wrangler kv namespace create MAXIMUS_KV   # paste the id into wrangler.toml
wrangler secret put ADMIN_TOKEN           # long random token
wrangler deploy                           # uploads worker.js + dist/ together
# -> https://maximus-panel-worker.<you>.workers.dev — open it: the panel loads
```

**Dashboard-only deploy (honest limit):** the Cloudflare dashboard
cannot upload Worker Static Assets — pasting `worker.js` into the
dashboard editor deploys the API + tunnel only, and `/` answers a
clear 404 ("panel not hosted on this Worker"). To host the panel
without wrangler, upload `dist/` to **Cloudflare Pages → Direct
Uploads** instead, then enter the Worker URL in the panel's section V
as before. The one-URL shape needs `wrangler deploy`.

**Local smoke test (no account, no deploy):**
`npx wrangler dev --port 8787 --var ADMIN_TOKEN:<test-token>` from
`worker/` — verified 2026-11-28 with wrangler 4.169.0: `GET /` 200
(panel HTML), `/health` 200, `/api/users` 401 without/a wrong token
and 200 with the token, `/sub/<unknown>` 404, `/nope` 404. Note:
without `--var ADMIN_TOKEN` the API answers 500 ("ADMIN_TOKEN
secret is not configured") — that is the pre-existing guard in
`requireAdmin`, not an assets problem.

The Worker is the exit: a client opens a WebSocket to the Worker, the
Worker checks the uuid/password against the KV users, then dials the
requested destination with a Cloudflare TCP socket and pipes the traffic
both ways. No VPS, no personal server — just `wrangler deploy`.

**Address priority for the connection address baked into generated
VLESS/Trojan links:**

1. The panel's manual **Domain** field (sent as `/sub/:uuid?domain=...`):
   a custom domain routed to this Worker, or a ProxyIP (clean
   Cloudflare IP) when `*.workers.dev` is filtered
2. The first entry of the `PROXYIP` env var in `wrangler.toml`
3. The `PANEL_DOMAIN` env var (a custom domain for this Worker)
4. The Worker's own host, derived from the incoming request (`*.workers.dev`)
5. The placeholder `maximus.drfx.online` (only if none of the above exists)

**TLS identity is separate from the connection address on purpose:**
SNI and the WebSocket `Host` header always stay the Worker host (or
`PANEL_DOMAIN` / `?domain=` when that value is a domain, not an IP) —
because the TLS certificate belongs to that host. A ProxyIP is only an
address to connect to; it never becomes the SNI.

## The tunnel — how a config connects

1. The client (v2rayNG, Hiddify, Streisand, …) opens a **WebSocket**
   (`wss://<worker-host>/<user name>`) to the Worker.
2. Its first bytes are the **VLESS header** (version, uuid, TCP
   command, destination address + port) or the **Trojan header**
   (SHA-224 of the password, then a SOCKS5-style destination).
   Xray-style 0-RTT early data (`Sec-WebSocket-Protocol`) is accepted.
3. The Worker looks the uuid / password up in KV and checks the user
   is **active, unexpired and under quota**. Unknown, disabled,
   expired or over-quota users are closed immediately (code 1008) —
   no data flows.
4. The Worker opens a **TCP socket** to the destination with the
   Workers `cloudflare:sockets` API (needs `compatibility_date`
   2024-09-23 or newer — `wrangler.toml` already sets 2026-11-28)
   and pipes WebSocket ↔ TCP both ways until either side closes.
   For VLESS it first sends the 2-byte response header
   (`[version, addon-length 0]`) real clients expect before the
   data; Trojan has no response header.
5. Bytes are counted per session and added to the user's `usedBytes`
   in KV when the session closes (best-effort: a session killed
   mid-flight may lose its last bytes). A session that hits the quota
   mid-flight is cut; the next connect is then rejected until the
   quota is raised.

**TCP only — no UDP.** Workers cannot carry UDP, so anything that
needs UDP does not work through the tunnel: Telegram voice/video
calls, most games, QUIC. (A personal server is the only way to get
UDP — see `FEATURE-ROADMAP.md`, P2.)

## What it does

| Route | Auth | What it returns |
|---|---|---|
| `GET /health` | none | `{ ok: true, service, time }` |
| `GET /api/users` | Bearer `ADMIN_TOKEN` | all users (admin-only, credentials included), each with a computed `status` (`active` / `disabled` / `expired` / `quota-exceeded`) |
| `POST /api/users` | Bearer | creates a user; server generates the uuid (and the Trojan password, which defaults to the uuid — same as the front-end). `quotaGB: 0` = unlimited |
| `GET /api/users/:id` | Bearer | one user |
| `PATCH /api/users/:id` | Bearer | change name / protocol / quotaGB / usedBytes / expiry / enabled / note |
| `DELETE /api/users/:id` | Bearer | deletes the user |
| `POST /api/users/:id/reset` | Bearer | rotates uuid + password (old subscription link stops working) |
| `GET /api/stats` | Bearer | totals: users, active, disabled, expired, quotaExceeded, quota, used |
| `GET /sub/:uuid` | none (uuid is the secret) | plain-text config link, one line |
| `GET /sub/:uuid?format=base64` | none | base64 subscription, the standard client format |
| `GET /sub/:uuid?format=clash` | none | Clash / Mihomo YAML (one proxy) |
| `GET /sub/:uuid?format=singbox` | none | Sing-box JSON (one outbound) |
| `GET /sub/:uuid?domain=example.com` | none | same, but links use this domain instead of `PANEL_DOMAIN` (an IP only changes the connection address; a domain also becomes the SNI) |
| any `Upgrade: websocket` request | uuid / password in the first bytes | **the tunnel**: VLESS/Trojan over WebSocket, proxied to the destination via `cloudflare:sockets` (see "The tunnel" above) |

Format auto-detection: with no `?format=`, the Worker reads the
`User-Agent` — Clash/Mihomo clients get YAML, Sing-box clients get
JSON, everyone else gets the plain URI list.

If `ADMIN_PATH` is set (e.g. `admin-x7k2`), every `/api/*` route above
moves under `/<ADMIN_PATH>/api/*` and plain `/api/*` returns 404. The
panel's «مسیر مخفی مدیر» field must match it.

## Auto-disable — quota and expiry

A subscription stops working automatically when the user is disabled,
past `expiry`, or over quota (`usedBytes >= quotaGB × 1 GiB`). The
endpoint answers 403 in all three cases, and `/api/stats` counts them.
The tunnel enforces the same check at connect time (unknown, disabled,
expired or over-quota users get their socket closed immediately).
Re-enable by PATCHing `enabled`, extending `expiry`, or raising
`quotaGB` (0 = unlimited). `usedBytes` is measured by the tunnel from
the bytes piped through each session and added when the session closes
(best-effort); it can still be corrected by hand via PATCH.

Users are stored in KV as `user:<uuid>` plus an index key `users:index`.
Each user: `id`, `name`, `protocol` (`vless` | `trojan`), `password`,
`quotaGB`, `usedBytes`, `expiry` (ISO date or `null` = never), `enabled`,
`createdAt`, `note`.

## Deploy

```bash
cd worker
npm install -g wrangler        # once, if wrangler is not installed

# 1. Create the KV namespace and paste the returned id into wrangler.toml
wrangler kv namespace create MAXIMUS_KV
wrangler kv namespace create MAXIMUS_KV --preview

# 2. Set the admin token (secret — never put it in a file)
wrangler secret put ADMIN_TOKEN
#    <- type a long random token, e.g. from: openssl rand -hex 32

# 3. Deploy
wrangler deploy
#    -> https://maximus-panel-worker.<your-subdomain>.workers.dev
```

### Domain — no real domain needed to start

Hikaru has **no real domain yet**, and none is needed to deploy: with
`PANEL_DOMAIN` empty (the default in `wrangler.toml`), the Worker uses
its own `*.workers.dev` host for the API, the subscription URLs **and
the tunnel endpoint**, and the panel's Domain field stays on its
clearly-marked placeholder example until a real domain or ProxyIP exists.

When `*.workers.dev` is filtered for your users, in order of preference:

1. **ProxyIP** — set `PROXYIP` in `wrangler.toml` to one or more clean
   Cloudflare IPs (comma-separated) and redeploy. Generated links then
   connect to the ProxyIP while SNI stays the Worker host. The panel's
   Domain field can also hold a ProxyIP per request (`?domain=`).
2. **Custom domain** — route your own domain to the Worker (Cloudflare
   dashboard → Workers → Custom Domains, or a DNS record to the Worker)
   and set it in the panel's **Domain** field, or as `PANEL_DOMAIN` in
   `wrangler.toml` and redeploy. Links then use your domain as both
   the connection address and the SNI.

The panel's own VLESS/Trojan links always use the Domain field, so
changing it there updates every link the panel shows. Leaving the
field on its placeholder means "no override — use the Worker host".

## Point the panel at it

1. Open the panel → section V «اتصال پنل» (Panel Connection).
2. **نشانی Worker**: paste the Worker URL, e.g.
   `https://maximus-panel-worker.<your-subdomain>.workers.dev`
3. **توکن مدیر بک‌اند**: paste the same `ADMIN_TOKEN` value.
   The token stays in this browser's localStorage only — it is never
   included in backups.
4. **مسیر مخفی مدیر** (optional): only if you set `ADMIN_PATH` in
   `wrangler.toml` — type the same value here so the panel calls
   `/<ADMIN_PATH>/api/...`.
5. Click «اعمال روی همه‌ی طومارها», then «آزمایش اتصال بک‌اند».
   The status line shows «متصل به بک‌اند» or the error.
5. While connected, the Gladiators section loads/saves users through
   the Worker API, and the Subscription section shows the Worker's
   `/sub/:uuid` link. With no Worker URL set, the panel works exactly
   as before, in local-only mode (demo users, localStorage).

## Test with curl

```bash
W=https://maximus-panel-worker.<your-subdomain>.workers.dev
TOKEN="PASTE_YOUR_ADMIN_TOKEN_HERE"

# health (no auth)
curl -s $W/health

# create a user
curl -s -X POST $W/api/users \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"ماکسیموس","protocol":"vless","quotaGB":100,"expiry":null}'
# -> {"user":{"id":"<uuid>", ...}} — copy the id

# list users / stats
curl -s $W/api/users -H "Authorization: Bearer $TOKEN"
curl -s $W/api/stats -H "Authorization: Bearer $TOKEN"

# subscription (public — the uuid is the secret)
curl -s $W/sub/<uuid>
curl -s "$W/sub/<uuid>?format=base64"
curl -s "$W/sub/<uuid>?format=clash"
curl -s "$W/sub/<uuid>?format=singbox"
curl -s "$W/sub/<uuid>?domain=example.com"
# Clash clients get YAML and Sing-box clients get JSON automatically,
# from the User-Agent — no ?format needed:
curl -s $W/sub/<uuid> -H "User-Agent: ClashMeta/1.0"

# disable a user, then rotate its credential
curl -s -X PATCH $W/api/users/<uuid> \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"enabled":false}'
curl -s -X POST $W/api/users/<uuid>/reset -H "Authorization: Bearer $TOKEN"
```

## Personal servers — the Worker registry (`/api/servers`)

A personal Ubuntu server is an **optional extra node** beside the
Worker tunnel. The Worker alone has no UDP, so REALITY and Hysteria2
only exist on a personal server — never on the tunnel. The registry
stores only the **sanitized** record (host, ports, protocols, REALITY
*public* key). Any credential field in a request (`password`,
`privateKey`, `token`, …) is a hard 400, not silently stripped — a
client sending credentials to the Worker is a bug, and it must fail
loudly.

```bash
# register a server (the panel does this for you when connected)
curl -s -X POST $W/api/servers \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"دژ فرانکفورت","host":"203.0.113.10","port":443,"sshPort":22,
       "username":"root","auth":"key","status":"ready",
       "protocols":{"vless":true,"trojan":true,"reality":true,"hysteria2":true},
       "realityPublicKey":"<44-char base64>","realityShortId":"a1b2c3",
       "realitySni":"www.example.com","hysteriaPort":8443}'

curl -s $W/api/servers -H "Authorization: Bearer $TOKEN"
curl -s -X PATCH $W/api/servers/<id> -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"status":"offline"}'
curl -s -X DELETE $W/api/servers/<id> -H "Authorization: Bearer $TOKEN"
```

Users carry a `node`: `"worker"` (default) or `"server:<uuid>"`
(`POST /api/users` and `PATCH /api/users/<uuid>` accept it). A
subscription for a server user (`GET /sub/<uuid>`) points at the
server host/port — with the server as the TLS identity — and appends
the REALITY and Hysteria2 lines. If the server is missing from the
registry or not `ready`, the subscription answers **503** instead of
silently handing out a Worker link.

The install itself is not done by the Worker (it cannot SSH): the
local connector in `server/connector.mjs` does it — see
`server/README.md` for the once-vs-automatic split and the credential
rules. The panel (section IX «سرورهای من») is the UI for all of this.

## Test the tunnel with a real client

1. Deploy, create a user (curl above), and copy the subscription link:
   `curl -s $W/sub/<uuid>` — it is a `vless://…` (or `trojan://…`) link
   pointing at the Worker host (or your ProxyIP / custom domain).
2. **v2rayNG (Android):** paste the link into "Import config from
   clipboard", or add the subscription URL `$W/sub/<uuid>` under
   "Subscription group settings" and update. Tap the config, tap the
   ▶/V button to connect, then open a browser — traffic goes through
   the Worker tunnel.
3. **Hiddify (Android/iOS/desktop):** "Add profile" → paste the link
   or the subscription URL, start it, and check the connection test.
4. **Check the accounting:** after a session, `curl -s $W/api/stats -H
   "Authorization: Bearer $TOKEN"` — `totalUsedBytes` grows by the
   bytes the session carried. Disable the user (`PATCH enabled:false`)
   and the next connect must fail immediately.
5. **If it does not connect:** first try a ProxyIP (`PROXYIP` in
   `wrangler.toml`, redeploy) or a custom domain — `*.workers.dev` is
   filtered on many networks, and that is the most common cause. The
   tunnel itself needs no other setup.

## Tests (offline, no wrangler needed)

```bash
npm run test:worker   # from the repo root
npm test              # all suites, including the worker tests
```

The tunnel tests (`worker/tests/tunnel.test.mjs`) cover the VLESS /
Trojan header parsers, SHA-224, user gating and a full mocked
WebSocket ↔ TCP session (both directions + usage accounting). The
servers tests (`worker/tests/servers.test.mjs`) cover the registry,
the credential rejection, and server subscriptions (ready → server
links, pending/missing → 503). The live `cloudflare:sockets` hop
cannot run in plain Node — it is exercised only by deploying and
connecting a real client as above.

## Honest limitations

- **TCP only — no UDP.** The Worker cannot carry UDP traffic, so
  Telegram voice/video calls, most games and QUIC do not work through
  the tunnel. This is a Workers platform limit, not a bug. A personal
  server (section IX in the panel + `server/README.md`) is the way to
  get UDP, REALITY or Hysteria2. Note: a real SSH install on a live
  Ubuntu server has not been tested yet — see `server/README.md`.
- **Cloudflare Worker limits (free tier): 100,000 requests/day, CPU
  limits per request.** Every tunnel connect is a request, and long
  sessions hold a Worker isolate; heavy use can hit the daily budget
  or CPU limits. Subscriptions are cheap (one request per client
  refresh).
- **`*.workers.dev` is often filtered for VPN traffic.** It works as
  the management + subscription host, but as a tunnel address it may
  be blocked — use a ProxyIP or a custom domain (see "Domain" above).
- **Traffic accounting is best-effort.** `usedBytes` is counted when
  a tunnel session closes; a session killed mid-flight may lose its
  last bytes, and the count is only as accurate as the bytes the
  Worker itself piped.
- **WARP registration still needs official Cloudflare.** The Worker
  does not register WARP accounts; the panel's WARP forge still uses
  the placeholder address until a real registration is done.
- **A subscription uuid is a bearer secret.** Anyone who has
  `/sub/<uuid>` can fetch that user's config. Treat the subscription
  path like a password, rotate with `POST /api/users/:id/reset` if it
  leaks, and never publish a user's subscription URL.
- **The admin token is the only gate on `/api/*`.** Use a long random
  token, keep it out of files and screenshots, and rotate it with
  `wrangler secret put ADMIN_TOKEN` if it ever leaks. `ADMIN_PATH`
  only hides the API from scanners; it is not authentication.
- **Storage is KV (v1 choice).** KV is simple and fast for key lookups,
  but it cannot query ("all users over quota") — the Worker lists via
  the `users:index` key instead. A later upgrade could move users to
  D1 (SQLite) for real queries and traffic accounting; that is a
  deliberate v2, not a v1 change.
