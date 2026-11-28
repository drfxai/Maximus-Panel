// Destination policy: the tunnel never dials loopback, private, link-local, CGNAT,
// multicast or reserved addresses. Workers cannot reach those itself, but a relay or a NAT64
// gateway would happily forward them into its own network (seen live: 169.254.169.254
// answered through the public NAT64 gateway), so they are refused before any route is tried.
// Copyright (c) 2026 DrFXAi. All rights reserved.

function v4(s: string): number[] | null {
  const m = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const p = m.slice(1).map((x) => parseInt(x, 10));
  return p.every((x) => x <= 255) ? p : null;
}

export function isForbiddenIPv4(s: string): boolean {
  const p = v4(s);
  if (!p) return false;
  const [a, b] = p;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && p[2] === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** Expands an IPv6 literal to 8 hextets, or null. Accepts an embedded IPv4 tail. */
function expand6(s: string): number[] | null {
  let x = s.replace(/^\[|\]$/g, '').toLowerCase();
  const pct = x.indexOf('%');
  if (pct >= 0) x = x.slice(0, pct);
  if (!/^[0-9a-f:.]+$/.test(x) || !x.includes(':')) return null;
  const tail = x.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) {
    const p = v4(tail[1]);
    if (!p) return null;
    x = x.slice(0, -tail[1].length) + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16);
  }
  const halves = x.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  if (fill < 0) return null;
  const parts = [...head, ...Array(fill).fill('0'), ...rest];
  if (parts.length !== 8) return null;
  const out = parts.map((h) => parseInt(h || '0', 16));
  return out.every((n) => n >= 0 && n <= 0xffff) ? out : null;
}

export function isForbiddenIPv6(s: string): boolean {
  const h = expand6(s);
  if (!h) return false;
  if (h.every((n) => n === 0)) return true; // ::
  if (h.slice(0, 7).every((n) => n === 0) && h[7] === 1) return true; // ::1
  if ((h[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((h[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link local
  if ((h[0] & 0xff00) === 0xff00) return true; // multicast
  const embedded = `${h[6] >> 8}.${h[6] & 255}.${h[7] >> 8}.${h[7] & 255}`;
  // ::ffff:a.b.c.d (mapped), ::a.b.c.d (compat), 64:ff9b::a.b.c.d (NAT64 well-known)
  if (h.slice(0, 5).every((n) => n === 0) && (h[5] === 0xffff || h[5] === 0)) return isForbiddenIPv4(embedded);
  if (h[0] === 0x64 && h[1] === 0xff9b && h.slice(2, 6).every((n) => n === 0)) return isForbiddenIPv4(embedded);
  return false;
}

export function isForbiddenHost(host: string): boolean {
  const x = host.trim().toLowerCase().replace(/\.$/, '');
  if (!x) return true;
  if (isForbiddenIPv4(x) || isForbiddenIPv6(x)) return true;
  if (x === 'localhost' || x.endsWith('.localhost') || x.endsWith('.local') || x.endsWith('.internal') || x.endsWith('.home.arpa')) return true;
  // Bare decimal/hex IPv4 forms some resolvers accept (e.g. 2130706433, 0x7f000001).
  if (/^(0x[0-9a-f]+|\d+)$/.test(x)) return true;
  return false;
}
