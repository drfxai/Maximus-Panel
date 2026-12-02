// DNS helpers: DoH for UDP/53 tunnelling and A-record lookups for NAT64.
// Copyright (c) 2026 DrFXAi. All rights reserved.

export async function dohQuery(dohURL: string, packet: Uint8Array, fetcher: typeof fetch = fetch): Promise<Uint8Array> {
  const res = await fetcher(dohURL, {
    method: 'POST',
    headers: { 'content-type': 'application/dns-message', accept: 'application/dns-message' },
    body: packet,
  });
  if (!res.ok) throw new Error(`DoH HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

// Per-isolate answer cache (negative answers too) so repeat connections to the same host
// skip the DoH round trip. Small and short-lived: isolates are recycled often anyway.
const answerCache = new Map<string, { v: string[]; exp: number }>();
const CACHE_MAX = 512;
function cached(key: string): string[] | undefined {
  const c = answerCache.get(key);
  if (!c) return undefined;
  if (Date.now() > c.exp) {
    answerCache.delete(key);
    return undefined;
  }
  return c.v;
}
function remember(key: string, v: string[], ttlMs: number) {
  if (answerCache.size >= CACHE_MAX) answerCache.delete(answerCache.keys().next().value as string);
  answerCache.set(key, { v, exp: Date.now() + ttlMs });
}
export function clearDnsCache() {
  answerCache.clear();
}

async function dohJson(name: string, type: 'A' | 'TXT', dohURL: string, fetcher: typeof fetch): Promise<{ type: number; data: string; TTL?: number }[] | null> {
  const u = new URL(dohURL);
  u.searchParams.set('name', name);
  u.searchParams.set('type', type);
  const res = await fetcher(u.toString(), { headers: { accept: 'application/dns-json' } });
  if (!res.ok) return null;
  const j = (await res.json()) as { Answer?: { type: number; data: string; TTL?: number }[] };
  return j.Answer ?? [];
}

export async function resolveAll(name: string, dohURL: string, fetcher: typeof fetch = fetch): Promise<string[]> {
  const key = `A ${name.toLowerCase()}`;
  const hit = cached(key);
  if (hit) return hit;
  const ans = await dohJson(name, 'A', dohURL, fetcher);
  if (!ans) return [];
  const v = ans.filter((x) => x.type === 1 && isIPv4(x.data)).map((x) => x.data);
  const ttl = Math.min(300, Math.max(30, ans.find((x) => x.type === 1)?.TTL ?? 60)) * 1000;
  remember(key, v, v.length ? ttl : 30_000);
  return v;
}

/** TXT strings of a name (quotes stripped, one entry per record). */
export async function resolveTxt(name: string, dohURL: string, fetcher: typeof fetch = fetch): Promise<string[]> {
  const key = `TXT ${name.toLowerCase()}`;
  const hit = cached(key);
  if (hit) return hit;
  const ans = await dohJson(name, 'TXT', dohURL, fetcher);
  if (!ans) return [];
  const v = ans.filter((x) => x.type === 16).map((x) => x.data.replace(/"\s*"/g, '').replace(/^"|"$/g, ''));
  remember(key, v, 300_000);
  return v;
}

/**
 * Expands `txt:<name>` entries of the relay list: the TXT record holds relays separated by
 * commas, spaces or newlines (host, host:port or [v6]:port). Lets the relay list change
 * without touching the panel. Plain entries pass through unchanged.
 */
export async function expandProxyIPs(list: string[], dohURL: string, fetcher: typeof fetch = fetch): Promise<string[]> {
  if (!list.some((x) => /^txt:/i.test(x))) return list;
  const out: string[] = [];
  for (const item of list) {
    const m = item.match(/^txt:(.+)$/i);
    if (!m) {
      out.push(item);
      continue;
    }
    const recs = await resolveTxt(m[1].trim(), dohURL, fetcher).catch(() => []);
    for (const r of recs) for (const x of r.split(/[\s,;]+/)) if (/^[\w.\-\[\]:]{3,100}$/.test(x)) out.push(x);
  }
  return [...new Set(out)].slice(0, 20);
}

export async function resolveA(name: string, dohURL: string, fetcher: typeof fetch = fetch): Promise<string | null> {
  return (await resolveAll(name, dohURL, fetcher))[0] ?? null;
}

/** Embeds an IPv4 address in a /96 NAT64 prefix, e.g. 64:ff9b:: + 1.2.3.4 -> 64:ff9b::102:304 */
export function nat64Address(prefix: string, ipv4: string): string {
  const parts = ipv4.split('.').map((x) => parseInt(x, 10));
  if (parts.length !== 4 || parts.some((x) => !(x >= 0 && x <= 255))) throw new Error('bad ipv4');
  let p = prefix.trim();
  if (p.includes('/')) p = p.split('/')[0];
  if (!p.endsWith('::')) p = p.replace(/:+$/, '') + '::';
  const hi = ((parts[0] << 8) | parts[1]).toString(16);
  const lo = ((parts[2] << 8) | parts[3]).toString(16);
  return `${p}${hi}:${lo}`;
}

export function isIPv4(s: string): boolean {
  return /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(s);
}
