# Third-party notices

Maximus Panel is written from scratch by DrFXAi. The following third-party
components are **bundled** into `dist/worker.js` and keep their own licenses.

| Component | Version | License | Use |
|---|---|---|---|
| qrcode-generator (Kazuhiko Arase) | 2.0.4 | MIT | QR matrix for the panel and the Telegram bot |
| Vazirmatn font (The Vazirmatn Project Authors) | 33.x | SIL OFL 1.1 | Persian UI typeface |
| Cinzel font (The Cinzel Project Authors), via @fontsource/cinzel | 5.x | SIL OFL 1.1 (package MIT) | "MAXIMUS" wordmark |
| Photo "Colosseo 2020" by FeaturedPics, Wikimedia Commons ([source](https://commons.wikimedia.org/wiki/File:Colosseo_2020.jpg)), resized and recompressed | 2020 | CC BY-SA 4.0 | Light-theme background (`assets/colosseum-day.webp`) |
| Photo "Rome Colosseum at night" by Wknight94, Wikimedia Commons ([source](https://commons.wikimedia.org/wiki/File:Rome_Colosseum_at_night.jpg)), cropped, resized and recompressed | — | CC BY-SA 3.0 | Dark-theme background (`assets/colosseum-night.webp`) |

The two Colosseum photos are adapted works under CC BY-SA; the adapted image files
(`assets/colosseum-*.webp`) are shared under the same license
(https://creativecommons.org/licenses/by-sa/4.0/ and https://creativecommons.org/licenses/by-sa/3.0/).
The gladiator-helmet logo (`assets/logo*.webp`, `assets/favicon.png`, `assets/apple-touch-icon.png`) is
DrFXAi brand artwork.

Development-only tools (not shipped in the Worker): esbuild (MIT), wrangler
(MIT/Apache-2.0), TypeScript (Apache-2.0), @cloudflare/workers-types
(MIT/Apache-2.0), puppeteer-core (Apache-2.0, screenshots only), yaml (ISC, tests only).

Protocol behaviour (VLESS, Trojan, Xray / sing-box / Clash Meta config formats)
was implemented from public documentation. No code from GPL/AGPL projects
(e.g. BPB Panel, edgetunnel, 3x-ui, Marzban, Hiddify) or from NightLine is included.

The one-line server installer downloads and runs, **on the user's own server**,
the official upstream installers of Xray-core (XTLS, via XTLS/Xray-install) and
sing-box (SagerNet, via sing-box.app/install.sh). Those programs are not bundled or
modified by Maximus; they are fetched from their official sources at install time.

---

## qrcode-generator — MIT License

Copyright (c) 2009 Kazuhiko Arase

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

## Fonts — SIL Open Font License 1.1

Vazirmatn: Copyright 2015 The Vazirmatn Project Authors (https://github.com/rastikerdar/vazirmatn)
Cinzel: Copyright 2020 The Cinzel Project Authors (https://github.com/NDISCOVER/Cinzel)

The full OFL 1.1 text is in `licenses/OFL-1.1.txt`.
