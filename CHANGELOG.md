# Changelog

## 1.6.7 — 2026-11-28 — Relay Test: a real connection check per user (NightLine gap #1)

- **"No ping" becomes a measured answer (user report):** every user row
  now has a test button (activity icon). It opens a real WebSocket to
  the tunnel as that user and pushes a genuine `generate_204` request
  through it — 1 warm-up + 3 attempts — then reports how many answered
  and the best round-trip (e.g. `3/3 · 180 ms`). The panel carries a
  minimal VLESS client for this (`src/lib/core.js`: `uuidToBytes`,
  `buildVlessHeader`, `buildRelayRequest`, `parseRelayResponse`); the
  probe target is `www.google.com/generate_204` over plain HTTP on
  port 80, one of the destinations Cloudflare's egress actually
  reaches. The test uses the Worker host (a custom domain wins; a
  ProxyIP cannot be used by a browser WebSocket, which has no custom
  SNI, so the Worker host is used instead). VLESS only for now: Trojan
  would need SHA-224, which WebCrypto does not offer — Trojan rows
  show the reason as the button's tooltip. Local-only users have no
  test button (nothing to test against — see 1.6.6).
- i18n: 6 new keys (`users.relayTitle`, `users.relayTesting`,
  `users.relayOk`, `users.relayFail`, `users.relayNoTarget`,
  `users.relayVlessOnly`) in all 4 languages (352 keys each).
- Tests: 3 new tests — core byte-vector tests for the VLESS header and
  response parsing; a Worker cross-check (the panel-built header parses
  cleanly with the Worker's own `parseVlessHeader`); a jsdom test with
  a mocked WebSocket proving the full flow (4 connections, valid header
  bytes, `3/3` shown) and that Trojan rows get no test button. Full
  suite: 117/117 pass. Live-verified 2026-11-28: the panel's own client
  code ran against the live Worker (maximus-panel) and got HTTP 204 in
  413 ms; the test user was created and deleted afterwards, KV left
  clean.

## 1.6.6 — 2026-11-28 — Local-only users can no longer fool anyone (NightLine gap #2)

- **The "X" trap, closed (user report):** user X was created while the
  panel was not connected to the backend, so it existed only in the
  browser's localStorage and the Worker rejected its UUID — no ping,
  no connection — yet the panel showed it exactly like a real user
  with a working copy button. Now the panel tracks which user ids the
  Worker has confirmed this session (`serverUserIds`, rebuilt on every
  backend sync): a user the server has never confirmed gets an amber
  "Local only — won't connect" badge in the roster, its copy and
  subscription buttons are disabled (with the reason as the tooltip),
  and the subscription page shows the same warning and disables its
  copy buttons. A user confirmed by a backend sync shows no badge and
  works as before. Toggle, delete and route selection stay available
  for local users — only the dead config links are taken away.
- i18n: 3 new keys (`users.localOnly`, `users.localOnlyHint`,
  `users.localOnlyWarn`) in all 4 languages (346 keys each).
- Tests: 1 new jsdom test (local badge + disabled copy, then a stubbed
  backend sync clears the label and re-enables copy). Full suite:
  114/114 pass.

## 1.6.5 — 2026-11-28 — Ready-made default config (beginner flow)

- **Default user (user request):** a beginner deploys the Worker,
  opens the panel and copies a working config — no user to create
  first. `ensureDefaultUser()` seeds ONE user the first time the
  Worker runs with an empty users list: VLESS, 50 GB, 30 days, name
  "Maximus". It runs on panel load and on GET /api/users (both paths
  a fresh deploy hits) and never on the tunnel path. Idempotent and
  once-only per KV namespace: a flag key (`meta:default-user`)
  records that seeding happened, so deleting the default user does
  NOT bring it back, and an existing setup (users already present)
  never gains a surprise user. Seeding can never break its request
  (every failure is swallowed; with no KV binding the panel still
  loads 200).
- Tests: 3 new tests (seed once, no seed for existing setups, panel
  load seeds + no-KV still loads); the auth test now expects the
  seeded default user on a fresh list.

## 1.6.4 — 2026-11-28 — Embedded panel now ships the real photos

- **Panel quality fix (user report):** the embedded panel served a
  gradient SVG placeholder instead of the Colosseum hero and the
  gladiator-helmet photos, so it looked nothing like the original UI.
  The two photos are now embedded for real: resized to their display
  size first (hero 1920px -> 1280px, helmet 1920px -> 420px, shown at
  210px), so the gzipped worker.js is 197,920 bytes — far under the
  1 MB compressed script limit. `scripts/build-worker.mjs` no longer
  strips the photos; it fails the build if a photo is missing or the
  gzipped script exceeds 950 KB. `worker/tests/embed.test.mjs` now
  asserts exactly 2 `data:image/webp;base64` photos in the served
  panel; `tests/build.test.mjs` thresholds updated to the new sizes.
- `npm test`: 110 tests, 110 pass (unchanged).

## 1.6.2 — 2026-11-28 — Install docs: KV token everywhere, no secret anywhere

- **Review fix before push:** every install doc (`INSTALL.md` and
  -fa/-ru/-zh, `README-fa.md` / -ru / -zh) still told users to run
  `wrangler secret put ADMIN_TOKEN` — the exact step proven to break
  Worker startup with error 1101. All of them now say to store the
  token as KV key `admin:token`
  (`wrangler kv:key put --binding=MAXIMUS_KV admin:token "$(openssl rand -hex 32)"`,
  or dashboard KV → MAXIMUS_KV → Add entry). The only remaining
  mention of `secret put ADMIN_TOKEN` is the explicit do-NOT warning
  in `worker/README.md`. `requireAdmin`'s error message now
  recommends the KV key first and warns against the secret binding.
- `npm test`: 110 tests, 110 pass (unchanged).

## 1.6.3 — 2026-11-28 — Live deploy works; 1101 record corrected

- **LIVE:** `maximus-panel-worker` on account `drfxwar@gmail.com`
  is up at `https://maximus-panel-worker.drfxwar.workers.dev`:
  `/` 200 (embedded panel), `/health` 200, `/api/users` 401
  without a token and 200 with the KV token, `/api/stats` 200.
  Admin token lives in KV as `admin:token`.
- **1101 record CORRECTED (1.6.1 was wrong):** deleting the
  `ADMIN_TOKEN` secret did NOT fix the broken Worker, and
  re-uploading the identical script over it did NOT fix it either.
  A fresh deploy of the same bytes + same KV binding under a new
  name answered 200 immediately, while the original Worker stayed
  at 1101 with byte-identical settings. The fix was DELETE the
  Worker entirely and recreate it. Lesson recorded in
  `worker/README.md`: if a Worker 1101s on every route after a
  secret was bound to it, delete and recreate — do not keep
  re-uploading. Install docs (1.6.2) already steer everyone to the
  KV token, so nobody should hit this path again.
- `npm test`: 110 tests, 110 pass (unchanged).

## 1.6.1 — 2026-11-28 — Error 1101 root cause: secret binding; KV admin token

- **Error 1101 ROOT CAUSE FOUND AND FIXED (live, proven):** adding an
  `ADMIN_TOKEN` `secret_text` binding breaks worker startup — every
  route answers Cloudflare 1101. Proven on account `drfxwar@gmail.com`:
  a trivial probe Worker → 200; the real `worker.js` with only the KV
  binding → 200 on `/`, `/health`, 401 on `/api/users` without a token;
  the identical bytes with the secret added → 1101 on every route
  within seconds (two separate scripts, same result). Deployed bytes
  were verified byte-identical to the repo file (FNV-1a hash match),
  so it is the secret binding — or the version the secret creates —
  not the script. This also explains the original dashboard-paste
  1101: that Worker had the secret bound too.
- **Admin token now lives in KV:** `adminToken()` in `worker.js`
  reads the `ADMIN_TOKEN` secret first (when one works), and falls
  back to KV key `admin:token`, read lazily per admin request.
  Deploy docs (`worker/README.md`) now tell the paste-first and
  wrangler paths to set the token as a KV entry instead of a secret.
  `requireAdmin` is async now (single call site updated).
- `npm test`: 110 tests, 110 pass (new: KV-token auth — env secret
  wins, KV token works, wrong token 401, no token anywhere 500).

## 1.6.0 — 2026-11-28 — Embedded panel: paste-only deploy, 1101 fix

- **The panel is now EMBEDDED in `worker.js` itself** (`PANEL_HTML`,
  generated by new `scripts/build-worker.mjs`, run by `npm run build`):
  the full UI minus the two ~550 KB base64 photos (replaced by a tiny
  inline SVG), minified, so the script is 324,813 bytes raw / **88,536 bytes
  gzipped** — far under Cloudflare's 1 MB compressed script limit.
  The end user now deploys by pasting ONE file into the Cloudflare
  dashboard, binding the KV namespace, and opening the Worker URL —
  no wrangler, no Pages, no separate asset upload. `wrangler deploy`
  with `[assets]` still works and serves full-photo `dist/` instead.
- **Error 1101 fix:** the current code could not reproduce 1101 on
  any HTTP route with zero bindings (verified locally — every route
  resolves to a clean JSON error), so the 1101 on the dashboard-pasted
  deploy was most likely a failed/incomplete deploy, not a code path.
  Two defences make the failure class impossible now: `GET /` no
  longer depends on any binding (embedded panel), and the default
  `fetch` can never reject — `handleTunnel` and `env.ASSETS.fetch`
  are now `await`ed inside the try/catch (a bare `return <promise>`
  does not catch async rejections), plus a catch-all in the default
  export that answers 500 JSON for anything else, including a
  non-Response value. New `worker/tests/embed.test.mjs` proves with
  NO bindings at all that every route resolves to a Response.
- **Bug found by the new tests:** with `ADMIN_PATH` set, a plain
  `/api/*` path fell through to the panel instead of 404 — fixed in
  `worker.js` (hidden API paths 404 before panel serving); unknown
  GET routes now serve the embedded panel (single-page-app fallback).
- `npm test`: 109 tests, 109 pass.

## 1.5.0 — 2026-11-28 — Worker serves the panel itself (one URL)

- **One Worker URL is now panel + API + subscriptions + tunnel**
  (NightLine / BPB shape): `wrangler.toml` `[assets]` points at
  `dist/`, and `worker.js` falls through to `env.ASSETS.fetch()` for
  every path that is not a WebSocket tunnel upgrade, `/health`,
  `/sub/:uuid` or `/api/*` — API, subscription and tunnel routes
  always win over assets. Without the binding (e.g. `worker.js`
  pasted into the dashboard editor alone) `/` answers a clear 404
  ("panel not hosted on this Worker") instead of crashing, and the
  API/tunnel keep working.
- **Approach chosen: Workers Static Assets, not embedding.** The
  single-file `index.html` is ~1.77 MB (~1.16 MB gzipped) — over the
  1 MB compressed script limit of the free plan, so an embedded
  Worker would fail to deploy on the free tier. Static Assets have no
  such limit.
- **Same-origin backend in the panel:** when the panel is served by
  the Worker it probes `GET <origin>/health` at boot and adopts its
  own host as the backend URL (only if it answers as this Worker) —
  the Worker-address field is already filled in. Opened from anywhere
  else the probe fails silently and the panel stays local-only until
  a Worker address is entered by hand. The admin token is still
  entered once and kept in sessionStorage. New `connect.sameOriginHint`
  string in all 4 languages (343 keys each now).
- **Bug caught by the smoke test:** the first `[assets]` placement
  sat above `kv_namespaces` in `wrangler.toml` — in TOML everything
  after a `[table]` header belongs to that table, so wrangler read
  `kv_namespaces` as an assets field and the MAXIMUS_KV binding never
  loaded (`/api/users` → 500). The `[assets]` table now sits last in
  the file, with a comment explaining why.
- **Verified locally (no Cloudflare account, no deploy):** `npm test`
  **103/103 pass** (was 91; +10 new `worker/tests/assets.test.mjs`
  tests, +2 DOM same-origin tests) and a real `wrangler dev` smoke
  test (wrangler 4.169.0, local mode): `GET /` 200 (panel HTML),
  `/app.js` 200, `/health` 200, `/api/users` 401 without/wrong token
  and 200 with the token, `/sub/<unknown>` 404, `/nope` 404. Note:
  without an ADMIN_TOKEN the API answers 500 ("ADMIN_TOKEN secret is
  not configured") — pre-existing `requireAdmin` guard, not an assets
  problem.
- **Docs:** `worker/README.md` has a "Panel hosting — one URL"
  section (wrangler deploy path + the honest dashboard-only limit:
  the dashboard cannot upload Worker Static Assets, so dashboard
  paste gives API+tunnel only and the panel must go on Pages Direct
  Uploads instead); `README.md` + all three translated READMEs and
  all four `INSTALL-*.md` guides updated to the one-URL flow.

## 1.4.1 — 2026-11-28 — Visual setup guide (INSTALL.md)

- Very simple, picture-first installation guide in 4 steps
  (`INSTALL.md` in English, plus `INSTALL-fa.md`, `INSTALL-ru.md`,
  `INSTALL-zh.md`): deploy the Worker, open the panel, create a user,
  connect in v2rayNG / Hiddify / Streisand. Commands copied verbatim
  from `worker/README.md`. Linked from the top of every README.
  The 4 step pictures (`assets/install-step-1.webp` … `-4.webp`) are
  binary files — uploaded via the GitHub web UI, not the snapshot push
  (same as the promo images).

## 1.4.0 — 2026-11-28 — Multi-language support (English default; fa / ru / zh options)

- Panel UI is now **English by default**, with Persian, Russian and Chinese
  as options. New `src/lib/i18n.js`: 4 dictionaries, 342 keys each, exactly
  the same key set in every language (proven by `tests/i18n.test.mjs`).
  The `fa` dictionary keeps the panel's original Persian wording verbatim.
  Technical terms (VLESS, Trojan, WARP, X25519, REALITY, Hysteria2, DoH,
  CIDR, QR, WebSocket, MASQUE, AmneziaWG, WireGuard) stay in English in
  every language.
- Language switcher (EN / FA / RU / ZH) in the panel header, liquid-glass
  style matching the theme toggle; the choice persists in localStorage
  (`maximus-panel-lang`); `dir` is `rtl` only for Persian, `ltr` for
  en/ru/zh; `lang` attribute follows. Switching re-renders every visible
  string immediately, no reload. Numbers format per language locale.
- `buildAdvice` in `src/lib/core.js` is now language-neutral: it returns
  `{ key, names }` and the caller renders `advice.<key>.title/.body` from
  the dictionary — titles/bodies live in one place only (`i18n.js`).
- `scripts/build.mjs` now inlines `src/lib/i18n.js` into the single-file
  `index.html` and copies it to `dist/lib/` like the other libs.
- Docs: `README.md` is now English (default front page); full translations
  added as `README-fa.md`, `README-ru.md`, `README-zh.md`, all four linked
  from each other. CHANGELOG and other docs stay in English.
- Tests: `npm test` now runs **91 tests, all passing** (was 84) — 7 new
  i18n tests, and the advisor/DOM tests updated to the English default.
- Untranslated by design: the four demo gladiator names (ماکسیموس و…)
  are sample user data (proper names), not UI strings; they show as-is in
  every language until deleted.

## 1.3.1 — 2026-11-28 — Promotional images on the README

- Three promotional images on the repo front page (`assets/promo-hero.webp`,
  `assets/promo-features.webp`, `assets/promo-server.webp`): gladiator in
  the Colosseum, liquid-glass panel, Cloudflare tunnel + personal server.
  Binary files — uploaded via the GitHub web UI, not the snapshot push
  (which only accepts UTF-8 files).

## 1.3.0 — 2026-11-28 — SMART personal-server option (P2)

An OPTIONAL personal Ubuntu server as a second node beside the Worker
tunnel — the thing the Worker alone cannot do (UDP, REALITY,
Hysteria2). Honest architecture: a browser and a Worker cannot SSH,
so the SSH is done by a tiny local connector the user runs once on
their own PC (`server/connector.mjs`, zero deps, Node ≥ 20). No code
copied from NightLine / 3x-ui / any similar project.

### Panel — section IX «سرورهای من» (`src/index.html`, `src/app.js`)

- Add-server form: name, host/IP, SSH port, username, password **or**
  SSH key, REALITY / Hysteria2 toggles. The password lives only in a
  memory variable for the one install, is cleared afterwards, and is
  never saved, backed up, or sent to the Worker (a DOM test proves it
  never reaches localStorage).
- Server list with health status (pending / installing / ready / error
  / offline), protocols, users on the server, per-server install /
  job-download / remove.
- Per-user node choice: a «مسیر» select in every gladiator row and in
  the add-user form — «تونل Worker» or a personal server. Removing a
  server moves its users back to the Worker tunnel.
- Subscription view is node-aware: a server user sees the server's
  VLESS/Trojan links (+ REALITY / Hysteria2 lines once the server has
  a REALITY public key) and a server QR; a Worker user is unchanged.
- Bridge panel: localhost bridge URL + one-time token (sessionStorage
  only), «بررسی پل», job download, install-script download, result-file
  import (the REALITY private key in it is shown once, never stored).
- Backups re-sanitize servers (`validateBackup`, max 20); advisor tips
  for pending / error / offline servers.

### Connector (`server/connector.mjs`, new)

- `--job <file> [--dry-run] [--key <path>] [--ask-pass]` — reads a
  panel job file (server + users, **never** a password), SSHes with
  `ssh`/`sshpass` (password via `SSHPASS` env only), runs the generated
  install script, generates the REALITY keypair **on the server**
  (`xray x25519`), health-checks, writes `<name>-node.json`.
- `--serve [--port 8765]` — localhost-only bridge (`127.0.0.1`):
  `GET /health` (no auth), `POST /check`, `POST /install` (one-time
  token in `X-Maximus-Token`).
- `validateJob` rejects any job carrying a password / private key
  before anything runs; `runInstall` fails fast without a password or
  key instead of hanging on a prompt.
- **Bug fixed during testing:** `buildSshArgv` used the server record's
  `port` (the VLESS port, 443) as the SSH port — it now uses `sshPort`
  (22 by default), with a regression test.

### Server config generation (`src/lib/core.js`)

- `sanitizeServer` / `sanitizeServerProtocols` /
  `stripServerCredentials` — sanitized records only (host, ports,
  protocols, REALITY public key); any credential field is dropped.
- `resolveNode` — Worker default, ready server, missing server falls
  back to Worker, not-ready server is degraded but still addressable.
- `buildServerLinks` — VLESS/Trojan at the server host/port,
  REALITY (:8444, `xtls-rprx-vision`) and Hysteria2 (:8443 UDP) only
  when the server offers them (disabled extras are `null`, not `""`).
- `buildXrayServerConfig` — `{ xray, hysteria2, notes }`: VLESS+WS+TLS
  :443, Trojan+WS+TLS :8443, REALITY :8444; disabled users omitted;
  REALITY private key is the placeholder
  `GENERATED_ON_SERVER_BY_CONNECTOR`, never a real key.
- `buildServerInstallScript` — Ubuntu one-shot script: official
  Xray-install, self-signed cert if `fullchain.pem` is missing, ufw,
  `systemctl enable --now xray`, health check; contains no password
  and no private key.

### Worker (`worker/worker.js`)

- `/api/servers` registry (GET / POST / DELETE / PATCH, admin only):
  only sanitized records are stored — any credential field in the
  request is a hard 400.
- Users carry `node` (`"worker"` or `"server:<uuid>"`); `PATCH /api/users`
  accepts it.
- `/sub/:uuid` for a server user points at the server host/port (its
  own TLS identity) and appends the REALITY / Hysteria2 lines; a
  server that is missing or not `ready` gives a clean 503 — never a
  silent Worker link.
- Front-end syncs its servers to the Worker registry when connected.

### Tests

- `tests/server.test.mjs` (12): server sanitising / clamping / node
  resolution / links / Xray config / install script / backup cap /
  advisor tips / connector (argv, steps, job validation, dry-run).
- `worker/tests/servers.test.mjs` (6): server input validation,
  extra links, servers API lifecycle + auth, server subscriptions
  (ready → server links, pending/missing → 503).
- `tests/dom.test.mjs` (+1): add a server in the real panel, prove
  the password never reaches localStorage, assign a user to the
  server, prove the REALITY line appears only after importing a
  result file with a public key, remove the server and prove the user
  falls back to the Worker.
- `npm test` now runs **84 tests, all passing** (was 65).
  `npm run check` and `npm run build` pass.

### Not yet proven (honest)

- A real SSH install against a **live Ubuntu server** could not be
  tested in this VM. Verified instead: full `--dry-run` (every SSH
  command printed and audited), bridge smoke test (`/health` OK, token
  enforced with 401, clean failure without a password), and the unit
  tests above. Run `--dry-run` first on a real box.
- sing-box as an alternative core is not implemented (Xray only);
  TUIC is not implemented.

## 1.2.0 — 2026-11-28 — Real proxy tunnel in the Worker

Configs now actually connect with ONLY a Cloudflare Worker deploy — no
personal server. The Worker is the tunnel: WebSocket in, TCP out via
`cloudflare:sockets`. All tunnel code is written fresh for Maximus
(NightLine / edgetunnel / BPB were read only to confirm the public
VLESS/Trojan wire formats; no code copied).

### Tunnel (`worker/worker.js`)

- **WebSocket upgrade handling:** any `Upgrade: websocket` request
  that is not an HTTP route is treated as a tunnel connection
  (upgrades aimed at `/api/*`, `/sub/*`, `/health` get a clean 400).
- **VLESS header parsing** (version, uuid, TCP command, IPv4/domain/
  IPv6 address + port) and **Trojan header parsing** (SHA-224 of the
  password, CRLF, SOCKS5-style destination). Pure-JS SHA-224
  implementation (Workers' `crypto.subtle` has no SHA-224), verified
  against Node's `crypto` and the standard test vectors.
- **Authentication at connect:** the uuid/password is checked against
  KV users — unknown, disabled, expired or over-quota users get their
  socket closed (1008) before any data flows. Xray-style 0-RTT early
  data (`Sec-WebSocket-Protocol`) is accepted.
- **Outbound:** lazy dynamic `import("cloudflare:sockets")`, TCP
  socket piped both ways with guarded close/error handling (no
  unhandled rejections). The VLESS 2-byte response header
  (`[version, 0]`) is sent before relaying data, as real clients
  require; Trojan has none. TCP only — UDP is rejected, not faked.
- **ProxyIP:** `PROXYIP` env var (comma-separated clean Cloudflare
  IPs/domains) becomes the connection address in generated links,
  while SNI / WS Host stay the Worker host. `?domain=` on `/sub`
  overrides per request: an IP only changes the address, a domain
  also becomes the SNI. Link builders now carry a separate
  `address` (connect to) vs `domain`/`sni` (TLS identity); without a
  ProxyIP the output is byte-identical to the front-end builder.
- **Traffic accounting:** bytes piped per session are added to the
  user's `usedBytes` in KV when the session closes (best-effort; a
  KV failure never breaks the tunnel). A session hitting the quota
  mid-flight is cut.
- `wrangler.toml`: `PROXYIP` var added (empty default) with comments;
  `compatibility_date` (2026-11-28) already satisfies the sockets API
  requirement (≥ 2024-09-23).

### Front-end

- Panel Connection: the **Domain** field is now the tunnel address
  (custom domain routed to the Worker, or a ProxyIP); its hint text
  says so. When it still holds the placeholder value, the panel sends
  no `?domain=` and the Worker uses its own host (or `PROXYIP`).
  Design untouched.

### Tests

- `worker/tests/tunnel.test.mjs`: 16 new offline tests — SHA-224
  vectors + Node cross-check, VLESS (domain/IPv4/IPv6) and Trojan
  header parsing, protocol detection, early data, user lookup,
  full mocked WebSocket ↔ TCP sessions (both directions + usage
  accounting), gating of disabled/expired/over-quota users, WS
  routing, ProxyIP link addresses.
- `npm test` now runs 65 tests, all passing; `npm run check` and
  `npm run build` pass. The live `cloudflare:sockets` hop cannot run
  in plain Node — it is verified by deploying and connecting a real
  client (steps in `worker/README.md`).

## 1.1.0 — 2026-11-28 — Cloudflare Worker backend

Full back end, built from scratch (no code copied from similar projects;
Tabora / Apex / BPB / edgetunnel / CFBox were reviewed only for design
ideas — quota auto-disable, multi-format subscriptions, hidden admin
path).

### Backend (`worker/`)

- **Single-file Worker** (`worker/worker.js`, ES module, no npm deps)
  with KV storage (`MAXIMUS_KV`): users as `user:<uuid>`, index key
  `users:index`. Each user: id, name, protocol (vless|trojan), password,
  quotaGB, usedBytes, expiry (ISO or null), enabled, createdAt, note.
- **Admin API** (`/api/users`, `/api/users/:id`, `PATCH`/`DELETE`,
  `POST /api/users/:id/reset`, `GET /api/stats`): Bearer `ADMIN_TOKEN`
  compared timing-safe; clean 400/401/404 JSON errors, no stack traces.
  Optional hidden `ADMIN_PATH` prefix (plain `/api/*` then 404s).
- **Subscriptions** (`GET /sub/:uuid`): plain URI list, base64, Clash /
  Mihomo YAML, Sing-box JSON — explicit `?format=` or auto-detected
  from the client's User-Agent. Link format is byte-identical to the
  front-end's `src/lib/core.js` (verified by test).
- **Auto-disable:** a subscription returns 403 when the user is
  disabled, expired, or over quota (`quotaGB: 0` = unlimited);
  `/api/stats` counts `quotaExceeded`. Each API user carries a computed
  `status` field.
- **Architecture (deliberate split):** the Worker is the management +
  subscription server on its own `*.workers.dev` host, derived from the
  request when `PANEL_DOMAIN` is unset — zero config after
  `wrangler deploy`. The VLESS/Trojan **inbound** address is separate:
  the panel's manual Domain field (`?domain=...`) > `PANEL_DOMAIN` env
  > Worker host > placeholder. workers.dev is not forced into VLESS
  links as a real inbound — it is filtered for VPN traffic and this
  Worker does not proxy traffic. `wrangler.toml` + `worker/README.md`
  document deploy, curl examples, and the honest limits (no UDP,
  100k req/day free tier, no traffic measurement, KV now / D1 later).

### Front-end integration

- Panel Connection section gains an editable **Domain** field (the
  VLESS/Trojan inbound address; current value is only a placeholder /
  example, persisted in localStorage, editable at any time), a
  **Backend URL** (Worker address), an **Admin token** field (own
  localStorage key, never in backups), an optional **hidden admin
  path** field, a **Test connection** button, and a visible backend
  status line (local-only / connected / error).
- When connected, Gladiators load/save/toggle/delete through the Worker
  API and the Subscription section shows the Worker's `/sub/:uuid`
  link (with `?domain=` from the Domain field). With no Worker URL
  set, the panel behaves exactly as before (local-only, demo users).
- Galactic-blue / liquid-glass design untouched.

### Tests

- `worker/tests/worker.test.mjs`: 16 offline tests (stub KV/env) —
  link parity with the front-end, auth, validation, full CRUD +
  reset, subscriptions in all 4 formats + UA detection, quota
  auto-disable, ADMIN_PATH gating, workers.dev default.
- `npm test` now runs all suites (49 tests); `npm run test:worker`
  runs the Worker suite alone; `npm run check` also verifies
  `worker.js` imports cleanly.

## 1.0.0 — 2026-11-27

First professional release, rebuilt from the single-file design export.

### Repository

- Split the 1.5 MB single file into `src/` (HTML, CSS, app, pure libs),
  `assets/`, `vendor/`; `npm run build` produces `dist/` and a 126 KB
  single-file `index.html` at the root.
- `package.json` with `build` / `test` / `test:e2e` / `dev` / `check`;
  GitHub Actions CI (`.github/workflows/ci.yml`); MIT `LICENSE`;
  `CONTRIBUTING.md`; `THIRD_PARTY_NOTICES.txt`.

### Fixed

- **QR never worked:** the panel loaded `qrcode@1.5.3/build/qrcode.min.js`
  from jsDelivr, which returns 404. Replaced with vendored
  qrcode-generator 1.4.4 (`vendor/qrcode.min.js`); QR is now drawn on the
  canvas offline, with an error fallback.
- **WARP keys were fake:** the "keypair" was two independent random
  strings, so no generated config could ever authenticate. Added a real
  X25519 implementation (`src/lib/x25519.js`, RFC 7748, verified against
  Node's native X25519); the public key is now derived from the private key.
- **MASQUE was a fake `.conf`:** MASQUE has no `.conf` format. It now
  emits a JSON profile and downloads as `.json`.
- **DoH could freeze the panel:** no timeout and a JSON-parse error left
  the button disabled forever. Added an 8 s timeout per resolver,
  per-resolver error handling, and the button always re-enables.
  Also fixed the Quad9 DoH URL (`:5053/dns-query` → `/dns-query`).
- **Subscription dropdown ignored the selection:** `renderSubSel` kept
  the old value, so "view subscription" for another gladiator showed the
  previous one. It now follows `state.subUser`.
- **Stale QR:** deleting the last user left the previous user's QR on
  screen. The QR is now cleared with an empty-state message.
- **Delete shifted the selection:** deleting a user before the selected
  one moved the subscription to a different user. The index is adjusted.
- **Backup restore lost the route:** `buildRoute()` overwrote the restored
  route with the form's old values. Restore now fills the form first, and
  the backup is validated/sanitised (bad files rejected, bad fields
  clamped, `..` filenames neutralised).
- **No theme toggle:** the panel only followed the OS. Added a
  system / dark / light toggle in the sidebar, persisted in localStorage.
- **No persistence:** everything was lost on reload. Users, settings,
  routing and the lab log now persist in localStorage (WARP private keys
  never persist, by design).
- **CSS:** switch height was overridden by the global button min-height;
  the stat bar and toast centring relied on RTL quirks; fixed with
  explicit `left:50% + translateX(-50%)`.
- **Dropdown labels:** the `<label>` pointed at a hidden `<select>`; the
  custom button now carries the label and the label opens the menu.
- **CIDR:** octets like 999 were silently masked into other IPs; now
  validated (`isValidIp`).
- **Domain validation:** the subscription domain was not validated, so a
  crafted domain could corrupt `vless://` links; now checked.
- **Images:** two ~550 KB base64 images made the file 1.5 MB; extracted
  to `assets/*.webp.b64` (base64 *text*, because the GitHub snapshot push
  only accepts UTF-8 files). The build decodes them to `dist/assets/*.webp`
  and embeds them in the single-file `index.html`.
