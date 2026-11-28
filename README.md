# Maximus Panel

پنل مدیریت اتصال MAXIMUS-VPN — با تم گلادیاتور رومی و فیلم Gladiator (2000)،
رنگ‌بندی آبی کهکشانی در حالت روشن و تیره، و طراحی لیکوید گلس (شیشه‌ی مایع).

A VPN connection panel for MAXIMUS-VPN — Roman gladiator theme inspired by
the film Gladiator (2000), galactic-blue light and dark themes, liquid-glass
design. Persian RTL interface. **Static front-end only — no backend, no
server, no account.** All data stays in your browser (localStorage).

ساختار هشت‌بخشی پنل از NightLine الگو گرفته شده؛ هیچ کدی از آن کپی نشده است
(مجوز آن NOASSERTION است — جزئیات در `THIRD_PARTY_NOTICES.txt`).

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
- بدون بک‌اند: پنل فقط فرانت‌اند است و به Worker وصل نمی‌شود، مگر نشانی
  Worker را در بخش «اتصال پنل» وارد کنی (آن هم فقط برای ساخت لینک‌هاست؛
  ثبت رسمی حساب WARP هنوز نیازمند Worker سمت سرور است).

## تست — Tests

```bash
npm test          # unit + build + DOM tests (31 tests, no browser needed)
npm run test:e2e  # Playwright end-to-end (needs: npx playwright install chromium)
npm run check     # node --check on every JS file
```

جزئیات و باگ‌های رفع‌شده در `TEST_REPORT.md` و `CHANGELOG.md`.

## ساختار ریپو — Layout

```text
src/
  index.html      HTML shell (8 sections, Persian RTL)
  styles.css      design tokens, galactic-blue light/dark, liquid glass
  app.js          DOM wiring, dropdowns, persistence, theme toggle
  lib/
    core.js       pure logic (links, CIDR, routing, WARP configs, backup)
    x25519.js     real X25519 (RFC 7748) for WARP keypairs
assets/           colosseum.webp.b64, helmet.webp.b64 — images as base64 *text*
                (the GitHub snapshot push only accepts UTF-8 files;
                `npm run build` decodes them to dist/assets/*.webp and
                embeds them in the single-file index.html)
vendor/           qrcode.min.js — qrcode-generator 1.4.4, vendored, MIT
scripts/          build.mjs, serve.mjs, e2e.mjs
tests/            core, x25519, build, dom tests (node:test)
dist/             build output (gitignored)
index.html        single-file distribution (built, ~126 KB)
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
- **بدون بک‌اند:** هیچ کاربری واقعاً ساخته نمی‌شود و هیچ ترافیکی اندازه‌گیری
  نمی‌شود؛ مصرف و اعتبار، مقادیری‌اند که خودت وارد می‌کنی.
