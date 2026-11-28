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

export async function resolveAll(name: string, dohURL: string, fetcher: typeof fetch = fetch): Promise<string[]> {
  const u = new URL(dohURL);
  u.searchParams.set('name', name);
  u.searchParams.set('type', 'A');
  const res = await fetcher(u.toString(), { headers: { accept: 'application/dns-json' } });
  if (!res.ok) return [];
  const j = (await res.json()) as { Answer?: { type: number; data: string }[] };
  return (j.Answer ?? []).filter((x) => x.type === 1 && isIPv4(x.data)).map((x) => x.data);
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
