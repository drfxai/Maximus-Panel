// Response helpers and security headers. Copyright (c) 2026 DrFXAi. All rights reserved.

export const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
  'strict-transport-security': 'max-age=31536000',
  'cross-origin-opener-policy': 'same-origin',
};

export const PANEL_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; " +
  // The clean-IP scanner probes Cloudflare IPs directly from the browser.
  "connect-src 'self' https:; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

export function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SECURITY_HEADERS, ...extra },
  });
}

export function text(body: string, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...SECURITY_HEADERS, ...extra },
  });
}

export function html(body: string, extra: Record<string, string> = {}, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': PANEL_CSP, ...SECURITY_HEADERS, ...extra },
  });
}

export function asset(body: string, type: string): Response {
  return new Response(body, {
    headers: { 'content-type': type, 'cache-control': 'public, max-age=300', ...SECURITY_HEADERS },
  });
}

export function clientIP(req: Request): string {
  return req.headers.get('cf-connecting-ip') || req.headers.get('x-real-ip') || '0.0.0.0';
}

export function getCookie(req: Request, name: string): string | null {
  const c = req.headers.get('cookie');
  if (!c) return null;
  for (const part of c.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export async function readJSON<T>(req: Request, limit = 2 * 1024 * 1024): Promise<T | null> {
  const len = parseInt(req.headers.get('content-length') || '0', 10);
  if (len > limit) return null;
  try {
    const t = await req.text();
    if (t.length > limit) return null;
    return JSON.parse(t) as T;
  } catch {
    return null;
  }
}
