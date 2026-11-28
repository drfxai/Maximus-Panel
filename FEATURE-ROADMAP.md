# Maximus Panel — Feature Roadmap (complete panel)

Goal (Hikaru, 2026-11-28, voice call): Maximus Panel must be a COMPLETE panel.
Every anti-filtering aspect must be covered. Features below are gathered from
similar projects — NightLine, BPB Panel, edgetunnel, Tabora, Apex, CFBox,
Vexa-Panel, Nova Proxy, 3x-ui — as design inspiration only. Do NOT copy their
code; implement everything fresh for Maximus Panel.

Status key: [x] done · [~] in progress · [ ] queued

## P0 — Core (done / in progress)
- [x] Panel UI (9 sections, galactic-blue liquid glass, FA/EN, light/dark)
- [x] Worker backend: KV users, admin API, /sub in 4 formats, auto-disable
- [~] Tunnel engine in Worker: VLESS/Trojan over WebSocket via cloudflare:sockets
- [ ] Deploy + live test of a generated config in v2rayNG / Hiddify / Streisand

## P1 — Anti-filtering: connection & SNI
- [ ] Clean-IP scanner (in-panel): test Cloudflare IP ranges / CIDR for latency,
      jitter and TLS reachability; save best IPs per ISP; one-click apply to configs.
      (BPB/NightLine "Network Lab" pattern; per-ISP lists: MCI, Irancell, Rightel)
- [ ] ProxyIP management: list, test, rotate; per-user/per-config override.
- [ ] Chain proxy: route through an upstream proxy (VLESS/Trojan/SS/SOCKS/HTTP)
      to fix the exit IP (BPB/NightLine pattern).
- [ ] Smart ECH (Encrypted Client Hello): ECH config fetched from the domain's
      DNS HTTPS record, auto-retry on key rotation; per-config toggle; fallback
      to plain SNI when ECH is unsupported by the client.
- [ ] Fragment (TLS ClientHello fragmentation): configurable fragment size /
      length / interval in Sing-box + Xray JSON subscriptions (BPB "Best Fragment").
- [ ] TLS fingerprint / uTLS: Chrome/Firefox/Safari fingerprints, randomised
      default, ALPN selection.
- [ ] Custom domain + SNI separation: connection address (clean IP) ≠ SNI (domain).
- [ ] 0-RTT / early-data (WebSocket ed=) support in tunnel + subscriptions.
- [ ] Ports: 443 / 8443 / 2053 / 2083 / 2087 / 2096 (+ non-TLS 80 fallback option).
- [ ] Transports: WebSocket (done via tunnel), gRPC, XHTTP, HTTPUpgrade.
- [ ] NAT64 support for IPv6-only networks.

## P2 — Protocols (beyond VLESS/Trojan)
- [ ] Shadowsocks (AEAD + 2022 ciphers) over WS — needs tunnel support.
- [ ] VMess (AEAD).
- [ ] WARP / WireGuard: real X25519 keypair (done in panel), official Cloudflare
      registration, Warp Pro / Warp-on-Warp configs, AmneziaWG (Jc/Jmin/Jmax).
- [ ] MASQUE (HTTP/3) configs.
- [x] Personal server option (Hikaru, 2026-11-28) — DONE 2026-11-28, local
      only (not yet pushed): an OPTIONAL "Add your own server" in the panel
      (section IX «سرورهای من») — a personal Ubuntu server is an extra node
      alongside the Cloudflare Worker. SMART connect: the user only enters
      the server address + username + password, and the install/config
      happens automatically — with one honest correction to the original
      idea: a browser and a Worker cannot SSH, so the SSH is done by a
      tiny local connector (`server/connector.mjs`, zero deps) the user
      runs ONCE on their own PC — either as a localhost bridge the panel
      talks to (`--serve`, one-time token), or by hand from a job file
      (`--job`, password asked once). Delivered: one-click Xray-core
      install on Ubuntu (generated script: VLESS+WS+TLS :443, Trojan+WS+TLS
      :8443, self-signed cert fallback, ufw, systemd), health check,
      per-user node choice (Worker tunnel vs personal server, in the
      gladiators table and at user creation), server-aware subscriptions
      on the Worker (`/api/servers` registry, 503 for a not-ready server),
      and per-user configs pointing at that server. Password handling:
      memory-only for the one SSH session, never stored in localStorage /
      backups / Worker; SSH key preferred afterwards; REALITY private key
      only in the connector's result file on the user's PC. What is NOT
      yet proven: a real SSH install against a live Ubuntu server could
      not be tested in this VM — dry-run + bridge smoke test + unit tests
      only. sing-box as an alternative core is NOT done (Xray only).
- [ ] Backend mode (optional, later): forward to a personal Xray/sing-box VPS
      for UDP / voice-video calls — Worker alone has NO UDP. The personal
      server above covers this in its "own node" form (users connect to
      the server directly); a Worker-side forward is not needed for it.
- [x] REALITY / Hysteria2: NOT possible on Workers alone — now available
      ONLY via a personal server (REALITY :8444, Hysteria2 :8443 UDP),
      never claimed for the Worker tunnel. TUIC still not implemented.

## P3 — Subscription & clients
- [ ] Subscription formats: plain, base64, Clash/Mihomo YAML, Sing-box JSON,
      Xray JSON (all with Fragment + routing) — auto-detect by User-Agent.
- [ ] "Best" configs: Best Ping + Best Fragment auto-tested configs in the sub.
- [ ] Per-ISP subscriptions (MCI / Irancell / Rightel variants).
- [ ] QR codes + one-tap import links (Hiddify, v2rayNG, Streisand, FoXray).
- [ ] Subscription info block (expiry, remaining traffic) in Happ-compatible format.

## P4 — Users, traffic, management
- [ ] Per-user quota (GB) + daily cap + expiry + IP limit, auto-disable (done
      for quota/expiry; add daily cap + IP limit).
- [ ] Real traffic accounting from tunnel byte counts (best-effort KV updates).
- [ ] Stats dashboard: online users, traffic per user/day, Worker request usage
      (100k/day free-tier gauge), top users.
- [ ] Telegram bot remote control: create/disable users, traffic, kill switch.
- [ ] Multi-admin / roles (later, low priority).

## P5 — DNS, routing, privacy
- [ ] Private DoH endpoint (/dns-query/:token) with upstream DoH choice.
- [ ] Routing rules: bypass Iran / LAN / domestic domains, block ads, malware,
      phishing, porn (optional), block QUIC (optional).
- [ ] Anti-sanction DNS + Fake-IP DNS options.
- [ ] Decoy / camouflage front page + hidden admin path + password + token auth.

## P6 — Operations
- [ ] Backup / restore JSON (panel + Worker), one-click export/import.
- [ ] In-panel updater (check GitHub releases, apply).
- [ ] Health checks: Worker ping, KV bound, daily request usage, tunnel test
      (Relay: real HTTP 204 through a chosen user's tunnel).
- [ ] Logs: per-user connect log (privacy-respecting, no destination logging
      by default), admin action log.
- [ ] Tests: unit + DOM (done, 84/84 as of 2026-11-28) + Playwright real-browser e2e (still missing)
      + live deploy smoke test + live SSH install on a real Ubuntu server (still missing).

## Hard limits (honest, do not hide)
- Workers have NO UDP: no Telegram voice/video calls, no gaming, no QUIC.
- Free tier: 100k requests/day, CPU limits per request.
- workers.dev is often filtered: needs clean IP / ProxyIP / custom domain.
- ECH/Fragment/REALITY effectiveness changes over time — re-test per ISP.
- The Worker is the exit: traffic egresses from Cloudflare's network.
