<p align="center">
  <img src="docs/media/hero.jpg" alt="ماکسیموس پنل — قدرت و افتخار" width="100%">
</p>

<p align="center">
  <a href="https://github.com/drfxai/Maximus-Panel/releases"><img src="https://img.shields.io/github/v/release/drfxai/Maximus-Panel?style=for-the-badge&color=e2b553&labelColor=14101e&label=release" alt="Release"></a>
  <img src="https://img.shields.io/badge/Cloudflare-Workers-e2b553?style=for-the-badge&logo=cloudflare&logoColor=f6821f&labelColor=14101e" alt="Cloudflare Workers">
  <a href="https://t.me/DrFXAi"><img src="https://img.shields.io/badge/Telegram-DrFXAi-e2b553?style=for-the-badge&logo=telegram&logoColor=26a5e4&labelColor=14101e" alt="Telegram"></a>
</p>

<div dir="rtl">

<h3 align="center">یک ورکر کلادفلر؛ پنل، هستهٔ پروکسی و ربات تلگرام.<br>ساخته‌شده برای وصل ماندن در سخت‌ترین فیلترینگ.</h3>

<p align="center">
  <a href="#نصب-در-۳-قدم"><b>🚀 نصب در ۳ قدم</b></a> ·
  <a href="#تصاویر"><b>🖼 تصاویر</b></a> ·
  <a href="README.md"><b>English</b></a> ·
  <a href="https://www.youtube.com/@DrFXAi"><b>▶ آموزش در یوتیوب</b></a>
</p>

| ⚡ همیشه وصل | 🛡 عبور از DPI | 🎬 یوتیوبِ واقعاً پخش‌شونده | 🔎 اسکنر IP تمیز | 🤖 ربات تلگرام |
|:--:|:--:|:--:|:--:|:--:|
| یک اشتراک، چندین مسیر پشتیبان، سوییچ خودکار به سریع‌ترین | فرگمنت TLS، ECH، فینگرپرینت uTLS، مسیر و SNI تصادفی | خروجی ثابت برای یوتیوب، DNS روی XUDP، برگشت QUIC به TCP | اسکن در مرورگر خودتان، بهترین IPها خودکار روی همهٔ کانفیگ‌ها | هر کاربر با `/code` اشتراک، QR و مصرف خودش را می‌گیرد |

</div>

<p align="center"><img src="docs/media/showcase.jpg" alt="ماکسیموس روی دسکتاپ و موبایل" width="100%"></p>

<div dir="rtl">

## تصاویر

<p align="center">
  <img src="docs/media/login-fa-dark-desktop.jpg" width="49%">
  <img src="docs/media/users-fa-dark-desktop.jpg" width="49%">
</p>
<p align="center">
  <img src="docs/media/dashboard-fa-dark-mobile.jpg" width="23%">
  <img src="docs/media/users-fa-light-mobile.jpg" width="23%">
  <img src="docs/media/settings-fa-dark-mobile.jpg" width="23%">
  <img src="docs/media/login-fa-light-mobile.jpg" width="23%">
</p>

کدنویسی کاملاً مستقل توسط **DrFXAi** · [یوتیوب](https://www.youtube.com/@DrFXAi) · [تلگرام](https://t.me/DrFXAi)

> **صادقانه:** هیچ ابزاری اتصال ۱۰۰٪ را تضمین نمی‌کند. ماکسیموس چند مسیر پشتیبان می‌سازد که به ترتیب
> مقاومت مرتب شده‌اند تا کلاینت شما خودکار به مسیری برود که امروز روی اینترنت شما کار می‌کند.

> **قبل از نصب بخوانید:** بند ۲.۲.۱(j) قرارداد کلودفلر استفاده از سرویس‌هایش برای «ارائهٔ VPN یا سرویس‌های
> پروکسی مشابه» را ممنوع می‌کند و بند ۲.۲.۱(b) فرستادن ترافیک دامنه به IPهایی که کلودفلر برای آن دامنه تعیین
> نکرده (روش «IP تمیز») را ممنوع می‌داند. کلودفلر ممکن است حساب را تعلیق کند. مسئولیت استفاده با خود شماست.
> https://www.cloudflare.com/terms/

---

## نصب در ۳ قدم

### روش الف — داشبورد کلودفلر (بدون هیچ ابزاری)

۱. **ساخت KV:** داشبورد ← *Storage & Databases* ← *KV* ← *Create* ← نام `maximus`.

۲. **ساخت ورکر:** *Workers & Pages* ← *Create* ← *Start with Hello World* ← *Deploy* ← *Edit code* ← همه را پاک کنید و
محتوای فایل **`dist/worker.js`** را جای‌گذاری کنید ← *Deploy*. سپس *Settings* ← *Bindings* ← *Add* ← *KV namespace* ←
نام متغیر دقیقاً **`KV`** ← انتخاب `maximus` ← *Deploy*.

۳. **باز کردن پنل:** آدرس `https://<نام-ورکر>.<شما>.workers.dev/panel` ← رمز مدیر را انتخاب کنید ← کانفیگ آماده و
QR بلافاصله نمایش داده می‌شود. حتماً یک دامنهٔ شخصی اضافه کنید (دامنهٔ workers.dev در ایران فیلتر است):
*Settings ← Domains & Routes* و بعد همان دامنه را در صفحهٔ **دامنه‌ها**ی پنل ثبت کنید.

### روش ب — wrangler

```bash
npm install
npx wrangler kv namespace create KV        # شناسهٔ چاپ‌شده را در wrangler.toml بگذارید
npm run deploy
```

اختیاری: `npx wrangler secret put SETUP_KEY` (در فرم راه‌اندازی اول لازم می‌شود تا کسی قبل از شما پنل را تصاحب نکند) و
`npx wrangler secret put BOT_TOKEN`.

### روش ج — GitHub Actions

فایل `.github/workflows/deploy.yml` آماده است؛ سه Secret یعنی `CLOUDFLARE_API_TOKEN`، `CLOUDFLARE_ACCOUNT_ID` و
`KV_NAMESPACE_ID` را در مخزن اضافه و اجرا کنید.

---

## اتصال کاربر (راهنمای مبتدی)

۱. اپ مناسب را نصب کنید: اندروید **v2rayNG** یا **Hiddify** یا **NekoBox** · آیفون **Streisand** یا **Hiddify** · ویندوز **Hiddify** یا **v2rayN**.

۲. در داشبورد پنل دکمهٔ «افزودن مستقیم» را بزنید، یا لینک اشتراک را کپی و در اپ Import کنید، یا QR را اسکن کنید.

۳. گزینهٔ **⚡ Auto** را انتخاب و وصل شوید. اگر وصل نشد اشتراک را Update کنید و کانفیگ بعدی را امتحان کنید.

نکته‌ها: Mux را خاموش کنید. برای فرگمنت و انتخاب خودکار در v2rayNG از فرمت Xray JSON (`?format=xray`) استفاده کنید.

## امکانات

* **هسته:** VLESS و Trojan روی WebSocket با Early-Data، اتصال `cloudflare:sockets`، DNS روی DoH، تلاش مجدد خودکار
  از مسیر PROXYIP و NAT64 برای سایت‌های پشت کلودفلر، بدون نشتی سوکت.
* **اشتراک «همیشه وصل»:** ریالیتی سرور شخصی ← VLESS با فرگمنت روی IP تمیز ← Trojan ← دامنه ← ECH ← زنجیرهٔ کلودفلر
  به سرور شخصی ← Hysteria2 ← WARP و WARP روی WARP ← … همراه با گروه انتخاب خودکار در همهٔ فرمت‌ها.
  فرمت‌ها: Base64، Xray JSON، sing-box، Clash Meta.
* **پنل:** راه‌اندازی اول امن، کاربران با حجم/زمان/دستگاه، اسکنر IP تمیز، مدیریت دامنه، نصب یک‌خطی سرور اوبونتو
  (Xray رسمی + Reality و Hysteria2؛ هرگز رمز SSH نمی‌خواهیم)، ساخت اکانت WARP، پشتیبان و بازیابی، فارسی و انگلیسی،
  پوستهٔ روشن گلادیاتور و تیرهٔ آسمان شب.
* **ربات تلگرام:** دستورات مدیر و حالت کاربر با کد اختصاصی.

## محدودیت‌ها

* آمار ترافیک تقریبی است (محدودیت نوشتن KV رایگان: حدود ۱۰۰۰ بار در روز).
* اسکنر IP فقط شبکهٔ فعلی شما را می‌سنجد و فیلتر SNI را تست نمی‌کند.
* XUDP فقط برای DNS پذیرفته می‌شود (پاسخ از DoH). UDP دیگر پراکسی نمی‌شود، پس QUIC در کانفیگ‌ها بسته است و برنامه‌ها به TCP برمی‌گردند. یوتیوب از یک خروجی ثابت (PROXYIP شما، وگرنه NAT64) می‌رود؛ PROXYIP شخصی خیلی سریع‌تر است.

© ۲۰۲۶ DrFXAi — همهٔ حقوق محفوظ است. نسخهٔ رایگان فقط برای استفادهٔ شخصی و غیرتجاری. فایل [LICENSE](LICENSE) را ببینید.

*آنچه در زندگی انجام می‌دهیم، در ابدیت طنین می‌اندازد.*

</div>
