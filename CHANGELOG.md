# Changelog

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
