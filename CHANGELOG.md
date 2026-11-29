# Changelog

Versions are numbered V1.0.0, V1.0.1, V1.0.2 … (tags use the same form).

## V1.0.0 — 2026-11-29

Initial Maximus Core release: TypeScript Cloudflare Worker — admin panel, VLESS/Trojan
proxy core, subscriptions (Xray / sing-box / Clash), Telegram bot, personal Ubuntu
servers, WARP generator, clean-IP scanner.

### Fixed
- YouTube playback: YouTube hosts (`youtube.com`, `googlevideo.com`, …) now leave
  through one fixed exit (PROXYIP relay, else NAT64) before direct, so signed video
  URLs no longer return 403 when the Worker's egress IP changes between connections.
