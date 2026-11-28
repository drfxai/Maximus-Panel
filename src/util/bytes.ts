// Byte helpers shared by the proxy core, subscriptions and the bot.
// Copyright (c) 2026 DrFXAi. All rights reserved.

export const te = new TextEncoder();
export const td = new TextDecoder();

export function concat(...parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.byteLength;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.byteLength;
  }
  return out;
}

export function toHex(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0');
  return s;
}

export function fromHex(h: string): Uint8Array {
  const clean = h.replace(/[^0-9a-f]/gi, '');
  if (clean.length % 2) throw new Error('odd hex');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
}

/** Canonical 32-char lowercase hex form of a UUID (no dashes) or null if invalid. */
export function normalizeUuid(u: string): string | null {
  const h = u.trim().toLowerCase().replace(/-/g, '');
  return /^[0-9a-f]{32}$/.test(h) ? h : null;
}

export function formatUuid(hex32: string): string {
  return `${hex32.slice(0, 8)}-${hex32.slice(8, 12)}-${hex32.slice(12, 16)}-${hex32.slice(16, 20)}-${hex32.slice(20)}`;
}

export function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

export function randomUuid(): string {
  return crypto.randomUUID();
}

const B64URL = /[-_]/;

/** Decodes standard or URL-safe base64 (padding optional). Returns null on garbage. */
export function b64decode(s: string): Uint8Array | null {
  try {
    let t = s.trim();
    if (B64URL.test(t)) t = t.replace(/-/g, '+').replace(/_/g, '/');
    while (t.length % 4) t += '=';
    const bin = atob(t);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export function b64encode(b: Uint8Array): string {
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < b.length; i += CH) bin += String.fromCharCode(...b.subarray(i, i + CH));
  return btoa(bin);
}

export function b64url(b: Uint8Array): string {
  return b64encode(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function utf8b64(s: string): string {
  return b64encode(te.encode(s));
}

/** Random token from an unambiguous alphabet. */
export function randomToken(len: number, alphabet = 'abcdefghijkmnopqrstuvwxyz23456789'): string {
  const b = randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i++) s += alphabet[b[i] % alphabet.length];
  return s;
}

/** Length-independent constant-time comparison of two strings. */
export function safeEqual(a: string, b: string): boolean {
  const x = te.encode(a);
  const y = te.encode(b);
  const n = Math.max(x.length, y.length);
  let diff = x.length ^ y.length;
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export function formatBytes(n: number): string {
  if (!n || n < 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : v >= 10 ? 1 : 2)} ${u[i]}`;
}
