# Test Report — Maximus Panel 1.6.1

Date: 2026-11-28 (updated for the KV admin token / secret-1101 fix; the
2026-11-27 audit below is kept). Environment: Node v24.22.1, npm 10.9.4,
Linux VM. All commands run from the repo root (`npm install` first).

## Automated tests — all passing

```bash
npm run build   # ok — dist/index.html + single-file index.html (~435 KB, images embedded) + worker/worker.js with embedded panel (467,617 bytes, 197,920 gzipped)
npm run check   # node --check on src/app.js, src/lib/*.js, scripts/*.mjs, server/connector.mjs — ok
npm test        # 117 tests, 0 fail (see below)
```

| Suite | Tests | Result |
|-------|-------|--------|
| `tests/core.test.mjs` | links, domain/IP validation, CIDR parse+sample, route builder, WARP configs, user sanitising, backup validation, advisor, stats, **relay test: VLESS header byte vector, full generate_204 request, response parsing (204, 200, addon offset, non-HTTP error)** | pass |
| `tests/x25519.test.mjs` | RFC 7748 Alice public key + test vector 1, Bob public key and shared secret cross-checked with Node's native X25519, keypair round-trip, input validation | pass |
| `tests/build.test.mjs` | build succeeds, no broken QR CDN, no base64 images, vendored QR generates a real code, every DOM id used by app.js exists, labels point at real controls, CSS braces balanced, `node --check` everywhere | pass |
| `tests/dom.test.mjs` | jsdom run of the real built panel: boot, navigation (9 sections), add-user, custom dropdown + QR drawing, WARP keypair derivation in-browser, MASQUE JSON, CIDR range, invalid ProxyIP rejection, theme cycle, localStorage persistence across reload, DoH recovery (button re-enables, all 3 resolvers reported), **servers section: add a server, prove the password never reaches localStorage, assign a user to the server, prove the REALITY line appears only after importing a result file with a public key, remove the server and prove the user falls back to the Worker**, **same-origin backend: a stubbed /health answering as this Worker makes the panel adopt its host as the backend URL (and persist it); a failing probe stays local-only with no crash**, **local-only users: amber badge + disabled copy in local mode, a stubbed backend sync clears the label and re-enables copy**, **relay test: mocked WebSocket answers 204, 4 connections (warm-up + 3), valid VLESS header bytes, `3/3` shown; Trojan rows get no test button** | pass |
| `tests/server.test.mjs` (new) | server sanitising (credentials stripped, ports clamped), protocol defaults, node resolution (worker / ready / missing→fallback / pending→degraded), server links (REALITY/Hysteria2 only when enabled), Xray config (inbounds, disabled users omitted, REALITY key placeholder), install script (Ubuntu install, self-signed cert fallback, no credentials), backup server cap (20), advisor tips, connector (X25519 parse, SSH argv, install steps, job validation, dry-run without touching SSH) | pass |
| `tests/i18n.test.mjs` (new) | all 4 dictionaries have exactly the same 352 keys as English, default language is English with fallback, dir rtl only for fa, language choice persists in localStorage across a fresh module load, numbers format per locale, and the language switcher in the real built panel re-renders text (EN → FA → RU) and flips dir | pass |
| `worker/tests/worker.test.mjs` | user lifecycle, subscriptions, ProxyIP, admin path | pass |
| `worker/tests/tunnel.test.mjs` | SHA-224, VLESS/Trojan parsing, mocked WS↔TCP sessions, gating, **cross-check: the panel's VLESS relay request parses cleanly with the Worker's own parser** | pass |
| `worker/tests/servers.test.mjs` (new) | server input validation (credentials → 400), extra links, servers API lifecycle + auth, server subscriptions (ready → server links + REALITY/Hysteria2, pending/missing → 503, never a Worker link) | pass |
| `worker/tests/assets.test.mjs` (new, 1.5.0; updated 1.6.0) | Static Assets routing: GET / and panel files (/app.js, /styles.css, /lib/core.js, /assets/…) served from `env.ASSETS`; /api/*, /sub/:uuid and /health always win over assets; WebSocket upgrades never serve the panel; unknown asset path returns the assets 404; no ASSETS binding → the EMBEDDED panel is served (200) while the API still works; non-GET methods never read assets | pass |
| `worker/tests/embed.test.mjs` (new, 1.6.0) | Embedded panel (paste-only deploy): GET / with NO bindings serves the real panel HTML (with the 2 real photos embedded); /health answers JSON; the default fetch NEVER rejects for any route with no bindings at all (1101 regression — including a WebSocket upgrade without WebSocketPair); non-GET never serves the panel; generated worker.js is 467,617 bytes / 197,920 gzipped, under the 1 MB compressed script limit; the minified embedded panel boots in jsdom (9 sections, stats, language switcher) | pass |
| `worker/tests/worker.test.mjs` | user lifecycle, subscriptions, ProxyIP, admin path; unknown GET routes serve the embedded panel (single-page fallback), hidden `/api/*` still 404s when ADMIN_PATH is set; **admin token from KV key `admin:token` when no ADMIN_TOKEN secret (env secret wins, wrong token 401, no token anywhere 500)** | pass |

Total: **110 tests, 110 pass, 0 fail** (was 109 before the KV admin token).

## Local `wrangler dev` smoke test (1.5.0, 2026-11-28)

`npx wrangler dev --port 8788 --var ADMIN_TOKEN:<test-token>` from
`worker/` (local mode only — no account, no deploy, token only in the
local process; wrangler 4.169.0): `GET /` 200 (real panel HTML),
`/app.js` 200, `/health` 200, `/api/users` 401 without/wrong token and
200 `{"users":[]}` with the token, `/sub/<unknown>` 404, `/nope` 404.
One real bug caught here: the first `[assets]` placement in
`wrangler.toml` sat above `kv_namespaces`, so wrangler parsed the KV
block as an assets field and the MAXIMUS_KV binding never loaded
(`/api/users` → 500) — fixed by moving `[assets]` last in the file.
Without `--var ADMIN_TOKEN` the API answers 500 (pre-existing
`requireAdmin` guard: "ADMIN_TOKEN secret is not configured").

Note (2026-11-28): the i18n work first landed with the build not wiring
`src/lib/i18n.js` in (the panel booted to an empty toast and every DOM test
failed) and with `buildAdvice` changed to language-neutral `{ key, names }`
while two tests still expected Persian titles. Both were caught by `npm
test`, fixed (build.mjs now inlines `i18n.js` like the other libs; the
advisor tests assert keys + dictionary rendering), and the suite is green
again. The first i18n implementation attempt (a delegated agent) stopped
mid-way with a truncated model response; the work was finished and verified
locally afterwards.

## Connector verification beyond unit tests (2026-11-28)

- **Dry-run against a real generated job:** built a job from the
  panel's own generators (`buildXrayServerConfig` +
  `buildServerInstallScript` for a REALITY+Hysteria2 server) and ran
  `node server/connector.mjs --job /tmp/maximus-test-job.json --dry-run`.
  It printed the 6 SSH steps (reachability, sudo cache, install,
  version, health, REALITY keygen) and executed nothing. This run
  caught a real bug: the SSH command used `-p 443` (the VLESS port)
  instead of the SSH port — fixed in `buildSshArgv` (now uses
  `sshPort`), regression-tested, re-run shows `-p 22`.
- **Bridge smoke test:** started `node server/connector.mjs --serve
  --port 18765`; `GET /health` → `{"ok":true}`; `POST /install`
  without a token → 401 `bad token`; `POST /check` with a token but
  no password → clean 500 `password required…` (fails fast, no hang,
  no crash). Killed afterwards; nothing left running.

## Live deploy verification — error 1101 root cause (2026-11-28)

- **Live 1101 root cause, proven by isolation on account
  `drfxwar@gmail.com`:** a trivial probe Worker (no bindings) → 200;
  the real `worker.js` with only the KV binding → 200 on `/` and
  `/health`, 401 on `/api/users` without a token; the **identical
  bytes** (FNV-1a hash verified after download) with an `ADMIN_TOKEN`
  `secret_text` binding added → 1101 on every route within seconds
  (two separate scripts, same result). The fix is the KV admin token:
  `adminToken()` reads the secret first, else KV key `admin:token`
  (new test in `worker/tests/worker.test.mjs`). A fresh deploy with
  the fixed code + KV token is the next step; the wedged scripts
  (`maximus-panel-worker`, `maximus-panel-file`) are broken by their
  secret bindings, and `maximus-pine-162` (Hikaru's own script) has
  the secret bound too — removing it is the way back for that one.

## What was NOT tested (honest)

- **Real SSH install on a live Ubuntu server:** no live server exists
  in this VM. The dry-run, bridge smoke test and unit tests above are
  the coverage that exists. Before using it on a real box, run
  `--dry-run` first and read the commands.
- **Live deploy smoke test / real client through the tunnel:** the
  fixed code + KV token still needs its live curl check (panel,
  `/health`, `/api/users` 401/200, `/sub`) and a real-client
  (v2rayNG/Hiddify) tunnel test.

## Bugs found and fixed (audit of the 2026-11-27 design export)

See `CHANGELOG.md` for the full list. The serious ones:

1. QR library URL was a 404 (`qrcode@1.5.3/build/qrcode.min.js`) — QR never
   rendered. Vendored qrcode-generator 1.4.4; QR now draws offline.
2. WARP "keypair" was two unrelated random strings — configs could never
   authenticate. Real X25519 key derivation added and verified against
   Node's native X25519.
3. MASQUE emitted a fake `.conf`; now a JSON profile downloaded as `.json`.
4. DoH had no timeout and a JSON-parse failure left the button disabled
   forever; Quad9 URL used the wrong port (5053). Fixed with 8 s timeout,
   per-resolver error handling, correct URL.
5. Subscription dropdown ignored the chosen user; stale QR after deleting
   the last user; delete shifted the selection; backup restore lost the
   route; backup files were not validated.
6. No theme toggle and no persistence — both added (WARP private keys
   deliberately never persist).
7. CSS: switch height, stat-bar and toast centring; dropdown label
   association; CIDR octet and domain validation.

During testing, two failures turned out to be wrong test expectations, not
code bugs: my first recalled RFC 7748 "Bob" private key hex was wrong (the
implementation matched Node's native X25519 exactly), and the RFC test
vector 1 output is `422c8e7a…e80311ae3079` (verified against Node).

## Real-browser end-to-end — NOT fully verified

`scripts/e2e.mjs` (Playwright) is provided and `npm run test:e2e` is
documented, but it could **not** be run here:

- The system Chromium (`/opt/meta-chromium/chrome`) refuses to start
  headless in this VM ("Hatch WebGL domain policy is required for browser
  startup", exit 13).
- `npx playwright install chromium` failed to download the browser
  (download failure) and its approval timed out, so it was not retried.

What covers the gap instead: the jsdom DOM suite above runs the panel's
real code and drives the real UI (clicks, forms, dropdowns, QR drawing,
key generation, persistence, DoH recovery). A real-browser run is still
recommended on a normal machine before calling this "zero bugs":
`npm run build && npx playwright install chromium && npm run test:e2e`.

## Known limitations (not bugs, documented in README)

- Sample data: the first four gladiators are demo data.
- WARP configs use the placeholder address `172.16.0.2/32` and
  `Reserved = 0`; real values need official Cloudflare WARP registration.
- AmneziaWG junk settings only work against an AmneziaWG-compatible
  endpoint, not the standard WARP endpoint.
- DoH depends on network/CORS; CIDR sampling only picks random IPs, it
  does not test real connectivity.
- No backend: no user is really created, no traffic is really measured.
  (Superseded in 1.1.0/1.2.0 by the Worker backend and tunnel; the
  personal-server install is still untested against a live Ubuntu box —
  see "What was NOT tested" above.)
