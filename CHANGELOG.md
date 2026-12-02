# Changelog

Versions are numbered V1.0.0, V1.0.1, V1.0.2 … (tags use the same form).

## V1.0.1 — 2026-12-02

### Repository
- SECURITY.md with private vulnerability reporting, issue/PR templates, Dependabot (npm + Actions), `ws` pinned to a patched version via `overrides` (npm audit clean), CI on every push/PR, deploy workflow skips cleanly when Cloudflare secrets are not set, README links to the latest `worker.js`.

### Added
- **Telegram bot v2:** inline-keyboard menus that edit one message in place (`editMessageText`,
  `answerCallbackQuery` on every button), Persian/English with a per-user language choice, branded
  welcome, 🎁 Free trial, 👤 My service card (usage bar, expiry, devices, copy button, `<code>` links for
  v2rayNG/Hiddify/Streisand, sing-box and Clash, QR), 📚 per-app connection guides, 🆘 admin-set support
  link, ℹ️ About. Command menus registered for the default scope (en + fa) and each admin chat.
- **Free trial from the bot:** one trial per Telegram user id per UTC day (`mx:trial:<id>:<yyyymmdd>` markers
  with `expirationTtl`), 24 h lifetime, 1 GB / 1 device by default, optional global daily cap and forced
  channel join (`getChatMember`). Trial accounts carry `trial` and `tgUserId`; expired ones are removed by a
  new hourly cron (`scheduled()`), or when the same user gets a new trial. Panel → Telegram bot has the
  trial, channel and support settings.
- **Admin menu in the bot:** status, paginated users with renew (+7/30/90 d), QR and confirmed delete,
  quick-add plans, trial stats and on/off toggle, broadcast with preview + confirmation, sent in batches of
  40 (continue button / cron). Existing slash commands kept; new `/admin` and `/broadcast`.
- **Race dialing:** PROXYIP relays (up to 3) and both NAT64 attempts are dialled concurrently; first open
  socket wins, the others are closed. YouTube's fixed exit is not raced.
- **PROXYIP from DNS TXT:** `txt:<name>` relay entries expand to the relays in that TXT record (cached).
  DoH A answers are cached per isolate (negative answers too).
- **Subscriptions:** `ETag` + `304 Not Modified`, `cache-control: private, no-cache`; random paths/SNIs are
  seeded per update window so the body is stable between refreshes; minified JSON (`?pretty=1`).
- **Fragment presets per Iranian operator:** MCI, Irancell, TCI, Rightel, Gaming (labelled starting points),
  selectable in Settings or per link with `?frag=`.
- **Iran routing pack** (default on, toggles in Settings): `.ir` + geoip `ir` direct with local DNS for `.ir`,
  ads blocked — in Xray, sing-box (remote rule sets via the proxy) and Clash (GEOIP/GEOSITE).
- **Port matrix** option: every clean IP × TLS port, capped by max configs.
- CI workflow (`.github/workflows/ci.yml`): `npm ci`, typecheck, tests on push and pull request.

### Changed
- Deploy workflow also triggers on `V*` tags (the project's tag style), not only `v*`.
- README: `SETUP_KEY` warning for the dashboard install; bot, trial, engine and limits documented.

## V1.0.0 — 2026-11-29

Initial Maximus Core release: TypeScript Cloudflare Worker — admin panel, VLESS/Trojan
proxy core, subscriptions (Xray / sing-box / Clash), Telegram bot, personal Ubuntu
servers, WARP generator, clean-IP scanner.

### Fixed
- YouTube playback: YouTube hosts (`youtube.com`, `googlevideo.com`, …) now leave
  through one fixed exit (PROXYIP relay, else NAT64) before direct, so signed video
  URLs no longer return 403 when the Worker's egress IP changes between connections.
