# Test Report — Maximus Panel 1.0.0

Date: 2026-11-27. Environment: Node v24.22.1, npm 10.9.4, Linux VM.
All commands run from the repo root (`npm install` first).

## Automated tests — all passing

```bash
npm run build   # ok — dist/index.html + single-file index.html (~1.6 MB, images embedded)
npm run check   # node --check on src/app.js, src/lib/*.js, scripts/*.mjs — ok
npm test        # 31 tests, 0 fail (see below)
```

| Suite | Tests | Result |
|-------|-------|--------|
| `tests/core.test.mjs` | links, domain/IP validation, CIDR parse+sample, route builder, WARP configs, user sanitising, backup validation, advisor, stats | pass |
| `tests/x25519.test.mjs` | RFC 7748 Alice public key + test vector 1, Bob public key and shared secret cross-checked with Node's native X25519, keypair round-trip, input validation | pass |
| `tests/build.test.mjs` | build succeeds, no broken QR CDN, no base64 images, vendored QR generates a real code, every DOM id used by app.js exists, labels point at real controls, CSS braces balanced, `node --check` everywhere | pass |
| `tests/dom.test.mjs` | jsdom run of the real built panel: boot, navigation, add-user, custom dropdown + QR drawing, WARP keypair derivation in-browser, MASQUE JSON, CIDR range, invalid ProxyIP rejection, theme cycle, localStorage persistence across reload, DoH recovery (button re-enables, all 3 resolvers reported) | pass |

Total: **31 tests, 31 pass, 0 fail.**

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
