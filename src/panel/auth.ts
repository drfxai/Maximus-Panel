// Admin authentication: PBKDF2-SHA256 password hashing, stateless HMAC session tokens,
// CSRF tokens bound to the session, and login rate limiting.
// Copyright (c) 2026 DrFXAi. All rights reserved.
import { b64url, b64decode, randomBytes, safeEqual, te } from '../util/bytes.ts';
import type { Settings } from '../types.ts';

// Workers caps PBKDF2 at 100k iterations.
export const PBKDF2_ITER = 100_000;
export const SESSION_COOKIE = 'mx_s';
export const SESSION_TTL = 7 * 24 * 3600;

async function pbkdf2(password: string, salt: Uint8Array, iter: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const h = await pbkdf2(password, salt, PBKDF2_ITER);
  return `pbkdf2-sha256$${PBKDF2_ITER}$${b64url(salt)}$${b64url(h)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256') return false;
  const iter = parseInt(parts[1], 10);
  const salt = b64decode(parts[2]);
  if (!salt || !(iter > 0 && iter <= PBKDF2_ITER)) return false;
  const h = await pbkdf2(password, salt, iter);
  return safeEqual(b64url(h), parts[3]);
}

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', te.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, te.encode(data))));
}

export async function issueSession(s: Settings, now = Date.now()): Promise<string> {
  const payload = b64url(te.encode(JSON.stringify({ v: s.sessionVersion, exp: Math.floor(now / 1000) + SESSION_TTL, n: b64url(randomBytes(8)) })));
  return `${payload}.${await hmac(s.sessionSecret, `s:${payload}`)}`;
}

export async function verifySession(s: Settings, token: string | null, now = Date.now()): Promise<boolean> {
  if (!token || token.length > 512) return false;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return false;
  const expect = await hmac(s.sessionSecret, `s:${payload}`);
  if (!safeEqual(expect, sig)) return false;
  try {
    const raw = b64decode(payload);
    if (!raw) return false;
    const p = JSON.parse(new TextDecoder().decode(raw)) as { v: number; exp: number };
    return p.v === s.sessionVersion && p.exp * 1000 > now;
  } catch {
    return false;
  }
}

/** CSRF token derived from the session token: valid only together with that cookie. */
export async function csrfFor(s: Settings, session: string): Promise<string> {
  return hmac(s.sessionSecret, `csrf:${session}`);
}

export async function verifyCsrf(s: Settings, session: string, token: string | null): Promise<boolean> {
  if (!token) return false;
  return safeEqual(await csrfFor(s, session), token);
}

export function sessionCookie(token: string, path: string, secure: boolean): string {
  return `${SESSION_COOKIE}=${token}; Path=${path}; Max-Age=${SESSION_TTL}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

export function clearCookie(path: string, secure: boolean): string {
  return `${SESSION_COOKIE}=; Path=${path}; Max-Age=0; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

/** Same-origin check for state-changing requests (defence in depth on top of CSRF). */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true; // non-browser clients; CSRF token still required
  try {
    return new URL(origin).host === new URL(req.url).host;
  } catch {
    return false;
  }
}

export const LOGIN_MAX_FAILS = 5;
export const LOGIN_WINDOW = 15 * 60;

// In-isolate limiter complements the KV counter (which is eventually consistent).
const memFails = new Map<string, { n: number; until: number }>();
export function memLimited(ip: string): boolean {
  const e = memFails.get(ip);
  return !!e && e.until > Date.now() && e.n >= LOGIN_MAX_FAILS;
}
export function memFail(ip: string) {
  const e = memFails.get(ip);
  const now = Date.now();
  if (!e || e.until < now) memFails.set(ip, { n: 1, until: now + LOGIN_WINDOW * 1000 });
  else e.n++;
}
export function memClear(ip: string) {
  memFails.delete(ip);
}
