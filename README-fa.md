# Maximus Panel

> **زبان‌ها:** [English](README.md) (پیش‌فرض) · [فارسی](README-fa.md) · [Русский](README-ru.md) · [中文](README-zh.md)

> 📖 **راهنمای تصویری نصب:** [INSTALL-fa.md](INSTALL-fa.md) — نصب در ۴ قدم، با تصویر.

![Maximus Panel — Gladiator in the Colosseum](assets/promo-hero.webp)

پنل مدیریت اتصال MAXIMUS-VPN — با تم گلادیاتور رومی و فیلم Gladiator (2000)،
رنگ‌بندی آبی کهکشانی در حالت روشن و تیره، و طراحی لیکوید گلس (شیشه‌ی مایع).
رابط پنل به‌صورت پیش‌فرض **انگلیسی** است و **فارسی، روسی و چینی** به‌عنوان
گزینه در دسترس‌اند (دکمه‌ی تغییر زبان در بالای پنل؛ انتخاب شما ذخیره
می‌شود). فرانت‌اند استاتیک، به‌علاوه‌ی یک **بک‌اند اختیاری Cloudflare
Worker** (`worker/`) برای مدیریت واقعی کاربر و اشتراک — بدون آن، پنل در
حالت فقط-محلی کار می‌کند (localStorage، کاربران نمونه).

ساختار نه‌بخشی پنل از NightLine الگو گرفته شده؛ هیچ کدی از آن کپی نشده است
(مجوز آن NOASSERTION است — جزئیات در `THIRD_PARTY_NOTICES.txt`). بک‌اند هم
از پروژه‌های مشابه (Tabora ،Apex ،BPB ،edgetunnel) فقط ایده گرفته شده —
حجم/اعتبار با قطع خودکار، اشتراک چندفرمتی، مسیر مخفی مدیر — و همه‌ی کد
از صفر برای ماکسیموس نوشته شده است.

## نمای پنل — Showcase

![Liquid-glass panel with stats, QR and world map](assets/promo-features.webp)

![Cloudflare tunnel + personal Ubuntu server, connected by light](assets/promo-server.webp)

تونل واقعی Worker + سرور شخصی هوشمند (بخش IX): بدون سرور شخصی، فقط با
Worker؛ با سرور شخصی، UDP و REALITY و Hysteria2 هم باز می‌شود.

## بخش‌ها — Sections

| # | بخش | چه می‌کند |
|---|------|-----------|
| I | داشبورد فرماندهی | آمار لژیون، میان‌برها، آخرین گلادیاتورها |
| II | اشتراک | لینک اشتراک، کانفیگ VLESS / Trojan، QR |
| III | گلادیاتورها (مشترکین) | ساخت، جست‌وجو، فعال/غیرفعال، حذف |
| IV | آهنگری WARP | کانفیگ WireGuard / AmneziaWG / MASQUE با کلید واقعی X25519 |
| V | اتصال پنل | دامنه، پورت، مسیر اشتراک، نشانی Worker |
| VI | آزمایشگاه شبکه | آزمون DoH سه ریزالور، نمونه‌گیری CIDR، خروجی JSON |
| VII | مسیریابی و DNS | DNS خصوصی، ProxyIP، پروکسی زنجیره‌ای، سند JSON |
| VIII | مشاور و امنیت | فرمان‌های مشاور، چک‌لیست امنیت، پشتیبان JSON |
| IX | سرورهای من | سرور اوبونتوی شخصی به‌عنوان نود اضافه — نصب خودکار Xray (اتصال‌دهنده‌ی محلی)، REALITY و Hysteria2 |

## بک‌اند — Backend (Worker)

پوشه‌ی `worker/` یک Cloudflare Worker تک‌فایلی است (بدون وابستگی npm):
مدیریت کاربر در KV، API مدیر با توکن Bearer، اشتراک عمومی هر کاربر —
**و تونل واقعی VLESS/Trojan**: کلاینت با WebSocket به Worker وصل
می‌شود، Worker هدر را می‌خواند و ترافیک TCP را با `cloudflare:sockets`
پروکسی می‌کند. پس کانفیگ‌های ساخته‌شده فقط با `wrangler deploy` وصل
می‌شوند — بدون سرور شخصی. جزئیات کامل استقرار، ProxyIP و تست با
کلاینت واقعی در `worker/README.md`.

**معماری — چه چیزی کجا اجرا می‌شود:**

| بخش | کجا | پیش‌فرض |
|---|---|---|
| پنل (فرانت‌اند) | **خود Worker آن را سرو می‌کند** (Static Assets، `dist/`) — یک آدرس برای پنل + API + تونل. Pages / GitHub Pages / هاست استاتیک هنوز به‌عنوان هاست جدا کار می‌کنند | — |
| Worker: API مدیر + اشتراک + **تونل** | Cloudflare Workers با `*.workers.dev` | از خود درخواست گرفته می‌شود — **بدون تنظیم اضافه بعد از `wrangler deploy`** |
| نشانی اتصال تونل (هاستی که کلاینت به آن وصل می‌شود) | **خود Worker** — یا ProxyIP / دامین شخصی | هاست Worker؛ فیلد دستی **دامنه** در پنل آن را عوض می‌کند |

`workers.dev` معمولاً برای ترافیک VPN فیلتر می‌شود؛ برای همین لینک‌ها
می‌توانند به‌جای آن به یک **ProxyIP** (آی‌پی تمیز کلودفلر، متغیر
`PROXYIP`) یا **دامین شخصی** وصل‌شده به Worker اشاره کنند — در حالی که
SNI همیشه هاست Worker می‌ماند. UDP روی Worker ممکن نیست (تماس
تلگرام، بازی، QUIC کار نمی‌کنند)؛ راه آن سرور شخصی است
(`FEATURE-ROADMAP.md`).

اولویت نشانی اتصال در لینک‌های ساخته‌شده: فیلد دستی دامنه در پنل
(`?domain=`) > اولین `PROXYIP` در Worker > متغیر `PANEL_DOMAIN` >
هاست خود Worker از درخواست > نمونه‌ی `maximus.drfx.online` (هنوز
دامنه‌ی واقعی‌ای وجود ندارد).

استقرار کوتاه — یک آدرس برای پنل، API، اشتراک و تونل:

```bash
npm run build     # اول dist/ را می‌سازد — ورکر همین پوشه را سرو می‌کند
cd worker
wrangler kv namespace create MAXIMUS_KV   # شناسه را در wrangler.toml بگذار
wrangler kv:key put --binding=MAXIMUS_KV admin:token "$(openssl rand -hex 32)"   # توکن طولانی و تصادفی
wrangler deploy                           # -> https://maximus-panel-worker.<you>.workers.dev
```

همان آدرس را باز کن: پنل از خود ورکر بار می‌شود و نشانی ورکر در بخش V
«اتصال پنل» از قبل پر شده است — فقط توکن مدیر را یک بار وارد کن. بدون
نشانی ورکر، پنل دقیقاً مثل قبل فقط-محلی کار می‌کند.

اشتراک چندفرمتی: متن ساده، base64، Clash/Mihomo YAML و Sing-box JSON —
با `?format=` یا خودکار از روی User-Agent کلاینت. اشتراک کاربر غیرفعال،
منقضی یا پرحجم به‌صورت خودکار 403 می‌دهد (قطع خودکار). API مدیر را
می‌توان با `ADMIN_PATH` پشت یک مسیر مخفی هم پنهان کرد.

**سرور شخصی (اختیاری):** Worker به‌تنهایی UDP، REALITY و Hysteria2
ندارد — این‌ها فقط روی سرور شخصی ممکن‌اند. بخش IX «سرورهای من» یک
سرور اوبونتو را به‌عنوان نود اضافه ثبت می‌کند؛ هر گلادیاتور می‌تواند
روی «تونل Worker» یا «سرور شخصی» باشد. مرورگر و Worker نمی‌توانند SSH
بزنند، پس نصب را اتصال‌دهنده‌ی کوچک `server/connector.mjs` انجام
می‌دهد که کاربر یک بار روی کامپیوتر خودش اجرا می‌کند (یا پل محلی آن
را از داخل پنل صدا می‌زند): نصب Xray، پیکربندی VLESS/Trojan/REALITY/
Hysteria2، بررسی سلامت، و ثبت سرور. رمز SSH فقط برای همان نشست در
حافظه می‌ماند و هرگز ذخیره، پشتیبان‌گیری یا به Worker فرستاده
نمی‌شود؛ کلید خصوصی REALITY فقط در فایل نتیجه روی کامپیوتر کاربر
است. Worker فقط رکورد ضدعفونی‌شده‌ی سرور را در `/api/servers` نگه
می‌دارد و اشتراک کاربر روی سرور آماده، لینک‌های همان سرور (+ REALITY
و Hysteria2) را می‌دهد؛ سرور نصب‌نشده یا ثبت‌نشده 503 می‌دهد، نه لینک
Worker. جزئیات کامل در `server/README.md` و `worker/README.md`.

## اجرا — Run

```bash
npm install
npm run build     # produces dist/ and the single-file index.html
npm run dev       # serves dist/ at http://localhost:8080/
```

یا بدون هیچ ابزاری: فایل `index.html` را در مرورگر باز کن (تصاویر در
`assets/` و کتابخانه‌ی QR در `vendor/` باید کنارش باشند).

## استقرار — Deploy

- **Cloudflare Pages:** خروجی `dist/` را مستقر کن (`npm run build` بعد
  `npx wrangler pages deploy dist --project-name maximus-panel`).
- **GitHub Pages:** همین ریپو را با Pages از شاخه‌ی `main` و ریشه سرو کن؛
  `index.html` تک‌فایلی در ریشه آماده است.
- **بک‌اند (اختیاری):** از `worker/` طبق بخش «بک‌اند» بالا مستقر کن؛
  نشانی Worker را در بخش «اتصال پنل» وارد کن تا پنل به API وصل شود.

## تست — Tests

```bash
npm test          # unit + build + DOM + worker + i18n tests (103 tests, no browser needed)
npm run test:worker  # only the Worker tests (16 management + 16 tunnel + 6 servers + 10 assets tests)
npm run test:e2e  # Playwright end-to-end (needs: npx playwright install chromium)
npm run check     # node --check on every JS file + worker.js import check
```

جزئیات و باگ‌های رفع‌شده در `TEST_REPORT.md` و `CHANGELOG.md`.

## ساختار ریپو — Layout

```text
src/
  index.html      HTML shell (9 sections, English default, fa/ru/zh options)
  styles.css      design tokens, galactic-blue light/dark, liquid glass
  app.js          DOM wiring, dropdowns, persistence, theme + language switcher
  lib/
    core.js       pure logic (links, CIDR, routing, WARP configs, backup,
                  personal-server records / links / Xray config / install script)
    i18n.js       language dictionaries (en default, fa, ru, zh) + dir/lang switching
    x25519.js     real X25519 (RFC 7748) for WARP keypairs
server/           connector.mjs — local SSH bridge for the personal-server
                install (zero deps, Node ≥ 20); README.md explains the
                once-vs-automatic split and the credential rules
assets/           colosseum.webp.b64, helmet.webp.b64 — images as base64 *text*
                (the GitHub snapshot push only accepts UTF-8 files;
                `npm run build` decodes them to dist/assets/*.webp and
                embeds them in the single-file index.html)
                promo-hero.webp, promo-features.webp, promo-server.webp —
                promotional images for this README (binary files, uploaded
                via the GitHub web UI, not the snapshot push)
vendor/           qrcode.min.js — qrcode-generator 1.4.4, vendored, MIT
scripts/          build.mjs, serve.mjs, e2e.mjs
tests/            core, x25519, build, dom, server, i18n tests (node:test)
worker/           worker.js (single-file backend), wrangler.toml,
                README.md, tests/worker.test.mjs, tests/tunnel.test.mjs,
                tests/servers.test.mjs
dist/             build output (gitignored)
index.html        single-file distribution (built, ~1.6 MB)
```

## محدودیت‌های صادقانه — Honest limitations

- **داده‌ی نمایشی:** چهار گلادیاتور اول (`ماکسیموس` و…) نمونه‌اند؛ با
  حذفشان، پنل خالی می‌ماند و داده‌ی واقعی تو در localStorage ذخیره می‌شود.
- **WARP واقعی نیست:** آهنگری کلید X25519 واقعی می‌سازد، اما آدرس
  `172.16.0.2/32` و `Reserved = 0` جای‌نگه‌دار است؛ آدرس و Reserved واقعی
  فقط از ثبت رسمی حساب Cloudflare WARP می‌آیند. کلید خصوصی هرگز ذخیره
  نمی‌شود — بعد از بستن صفحه باید دوباره ساخته شود.
- **MASQUE** به‌صورت پروفایل JSON صادر می‌شود، نه `.conf` (فرمت `.conf`
  برای MASQUE وجود ندارد).
- **AmneziaWG:** تنظیمات junk فقط سمت کلاینت‌اند و فقط با سرور سازگار
  با AmneziaWG کار می‌کنند؛ سرور استاندارد WARP ممکن است آن‌ها را رد کند.
- **DoH / CIDR:** آزمون DoH به اینترنت و CORS ریزالورها وابسته است؛ اگر
  شبکه مسدود باشد، پنل «بی‌پاسخ» نشان می‌دهد و قفل نمی‌کند. نمونه‌گیری
  CIDR فقط IP تصادفی از بازه می‌سازد و اتصال واقعی را تست نمی‌کند.
- **QR:** با کتابخانه‌ی vendored و آفلاین کار می‌کند.
- **تونل Worker فقط TCP است — بدون UDP:** تماس صوتی/تصویری تلگرام،
  بیشتر بازی‌ها و QUIC از تونل رد نمی‌شوند (محدودیت پلتفرم Workers).
  راه آن سرور شخصی است (بخش IX + `server/README.md`). محدودیت‌های
  Worker رایگان: ۱۰۰ هزار درخواست در روز و سقف CPU؛ `workers.dev`
  معمولاً برای ترافیک VPN فیلتر می‌شود — برای همین نشانی اتصال
  می‌تواند ProxyIP یا دامین شخصی باشد. `usedBytes` از بایت‌های عبوری
  هر نشست تونل اندازه‌گیری می‌شود (بهترین تلاش: در پایان نشست ثبت
  می‌شود). جزئیات در `worker/README.md`.
- **سرور شخصی — نصب واقعی روی سرور زنده تست نشده است:** اتصال‌دهنده
  با `--dry-run` (چاپ همه‌ی دستورهای SSH)، پل محلی (`/health` +
  اجرای توکن + خطای تمیز بدون رمز) و تست‌های واحد بررسی شده، اما هیچ
  سرور اوبونتوی زنده‌ای در این محیط نبود که نصب واقعی رویش اجرا شود.
  پیش از اعتماد به آن روی سرور واقعی، اول `--dry-run` را بخوان.
