# Changelog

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
