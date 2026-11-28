// HTML shells and embedded assets. Copyright (c) 2026 DrFXAi. All rights reserved.
import { APP_CSS, APP_JS, FONT_CINZEL_B64, FONT_VAZIR_B64, IMAGES_B64 } from '../../gen/assets.ts';
import { b64decode } from '../util/bytes.ts';

export { APP_CSS, APP_JS };

let fonts: { vazir: Uint8Array; cinzel: Uint8Array } | null = null;
export function fontBytes() {
  if (!fonts) fonts = { vazir: b64decode(FONT_VAZIR_B64) ?? new Uint8Array(), cinzel: b64decode(FONT_CINZEL_B64) ?? new Uint8Array() };
  return fonts;
}

const IMAGE_TYPES: Record<string, string> = { webp: 'image/webp', png: 'image/png' };
const imageCache = new Map<string, Uint8Array>();
/** Embedded brand image by file name (logo, icons, Colosseum backgrounds), or null. */
export function imageAsset(name: string): { bytes: Uint8Array; type: string } | null {
  const b64 = Object.prototype.hasOwnProperty.call(IMAGES_B64, name) ? IMAGES_B64[name] : undefined;
  if (!b64) return null;
  let bytes = imageCache.get(name);
  if (!bytes) {
    bytes = b64decode(b64) ?? new Uint8Array();
    imageCache.set(name, bytes);
  }
  return { bytes, type: IMAGE_TYPES[name.split('.').pop() || ''] || 'application/octet-stream' };
}

/** Legacy vector fallback icon (served at /favicon.svg). */
export const FAVICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#0d1433"/><g fill="none" stroke="#e9c46a" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M32 10c-8 0-13 6-13 14v9c0 4 2 6 4 8l3 2v6h12v-6l3-2c2-2 4-4 4-8v-9c0-8-5-14-13-14z"/><path d="M23 26h18M32 26v16"/></g></svg>`;

export function panelHtml(base: string): string {
  const b = base.replace(/[^\w/-]/g, '');
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#0d1433">
<title>Maximus · قدرت و افتخار</title>
<link rel="icon" href="${b}/favicon.png" type="image/png">
<link rel="apple-touch-icon" href="${b}/apple-touch-icon.png">
<link rel="preload" href="${b}/fonts/vazirmatn.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${b}/img/logo.webp" as="image" type="image/webp">
<link rel="stylesheet" href="${b}/app.css">
</head>
<body data-theme="dark" data-base="${b}">
<div class="sky" aria-hidden="true">
  <div class="colosseum"></div>
  <div class="stars s1"></div><div class="stars s2"></div><div class="stars s3"></div>
  <div class="sun"></div>
  <div class="blob b1"></div><div class="blob b2"></div><div class="blob b3"></div>
  <div class="moon"></div>
  <div class="dust"></div><div class="wheat"></div>
</div>
<div id="app"><noscript>Maximus Panel requires JavaScript.</noscript></div>
<script src="${b}/app.js" defer></script>
</body>
</html>`;
}

/** Neutral page served at "/" so the worker does not advertise itself. */
export const DECOY_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Welcome</title></head><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;color:#333;background:#fafafa"><div style="text-align:center"><h1 style="font-weight:600">Welcome</h1><p>This site is under construction.</p></div></body></html>`;
