# ماکسیموس پنل — راهنمای تصویری نصب

> **زبان‌های دیگر:** [English](INSTALL.md) · [Русский](INSTALL-ru.md) · [中文](INSTALL-zh.md)

پنل ماکسیموس را در ۴ قدم راه بیندازید. سرور شخصی لازم نیست.

> **ساده‌تر — بدون ترمینال:** فایل `worker/worker.js` را در داشبورد Cloudflare کپی کنید، نیم‌اسپیس `MAXIMUS_KV` را وصل کنید، سکرت `ADMIN_TOKEN` را بگذارید و آدرس ورکر را باز کنید — پنل داخل خود فایل است و فوراً بالا می‌آید. راهنمای کامل: `worker/README.md`.

---

## قدم ۱ — ورکر را روی کلودفلر مستقر کنید

![قدم ۱ — استقرار ورکر](assets/install-step-1.webp)

این دستورها را در ترمینال اجرا کنید:

```bash
npm run build     # from the repo root — builds dist/, which the Worker serves
cd worker
npm install -g wrangler        # once, if wrangler is not installed

# 1. Create the KV namespace and paste the returned id into wrangler.toml
wrangler kv namespace create MAXIMUS_KV
wrangler kv namespace create MAXIMUS_KV --preview

# 2. Set the admin token as a KV entry (NOT a secret binding — a secret
#    breaks Worker startup with Cloudflare error 1101)
wrangler kv:key put --binding=MAXIMUS_KV admin:token "$(openssl rand -hex 32)"

# 3. Deploy
wrangler deploy
#    -> https://maximus-panel-worker.<your-subdomain>.workers.dev
```

آدرس ورکر را از قدم آخر ذخیره کنید. در قدم ۲ به آن نیاز دارید.

---

## قدم ۲ — پنل را باز کنید و وصلش کنید

![قدم ۲ — باز کردن پنل](assets/install-step-2.webp)

آدرس ورکر از قدم ۱ را در مرورگر باز کنید — پنل را خود ورکر سرو
می‌کند، پس نشانی ورکر از قبل پر شده است.

بعد به بخش V یعنی **اتصال پنل** بروید و فقط **توکن مدیر** را وارد
کنید — همان `ADMIN_TOKEN` که تنظیم کردید.

روی **آزمایش اتصال بک‌اند** بزنید. خط وضعیت باید بگوید متصل هستید.

(باز کردن پنل از هر جای دیگر — GitHub Pages، پوشه‌ی `dist/`، فایل
تک‌فایلی `index.html` — هنوز کار می‌کند، ولی آن‌وقت نشانی ورکر را
دستی در بخش V وارد کنید.)

---

## قدم ۳ — کاربر بسازید و QR را بگیرید

![قدم ۳ — ساخت کاربر و گرفتن QR](assets/install-step-3.webp)

به بخش III یعنی **گلادیاتورها** بروید و یک کاربر بسازید.

بعد بخش II یعنی **اشتراک** را باز کنید. لینک اشتراک را کپی کنید،
یا کد QR را با گوشی اسکن کنید.

---

## قدم ۴ — در برنامه‌ی VPN وصل شوید

![قدم ۴ — اتصال در برنامه‌ی VPN](assets/install-step-4.webp)

برنامه‌ی **v2rayNG** یا **Hiddify** یا **Streisand** را روی گوشی یا
کامپیوتر نصب کنید.

لینک اشتراک را وارد کنید یا کد QR قدم ۳ را اسکن کنید.
بعد دکمه‌ی بزرگ را بزنید تا وصل شوید. تمام شد.

---

## سرور ندارید؟ مشکلی نیست

ورکر به‌تنهایی کافی است. سرور شخصی لازم نیست.

سرور شخصی اختیاری است — فقط UDP (تماس صوتی و تصویری، بازی) و
REALITY / Hysteria2 را اضافه می‌کند. بخش IX یعنی **سرورهای من** را
در پنل ببینید.

---

## رفع مشکل

- **توکن اشتباه است؟** توکنی که در پنل می‌زنید باید دقیقاً همان
  `ADMIN_TOKEN` باشد که به‌عنوان کلید `admin:token` در KV ذخیره کردید.
- **اتصال مسدود است؟** آدرس `*.workers.dev` معمولاً فیلتر می‌شود. یک
  آی‌پی تمیز را در `wrangler.toml` به‌عنوان `PROXYIP` بگذارید (و دوباره
  مستقر کنید)، یا از دامین خودتان استفاده کنید.
- **تماس صوتی و تصویری کار نمی‌کند؟** ورکر UDP ندارد. تماس صوتی و
  تصویری به سرور شخصی نیاز دارد (بخش IX).

جزئیات کامل: [worker/README.md](worker/README.md).
