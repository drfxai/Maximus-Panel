import { test } from 'node:test';
import assert from 'node:assert/strict';
import YAML from 'yaml';
import { buildCandidates, raceDial, stagesOf, type Candidate, type SocketLike } from '../src/core/tunnel.ts';
import { clearDnsCache, expandProxyIPs, resolveAll } from '../src/core/dns.ts';
import { Store, defaultSettings, newUser } from '../src/store.ts';
import { handleSub, renderSub, etagMatches } from '../src/sub/handler.ts';
import { FRAGMENT_PRESETS, buildProfiles, seededRand } from '../src/sub/profiles.ts';
import { MemoryKV } from './helpers.ts';

function sock(delayMs: number | 'fail', closed: string[], name: string): SocketLike {
  const opened =
    delayMs === 'fail'
      ? new Promise((_, rej) => setTimeout(() => rej(new Error('refused')), 5))
      : new Promise((res) => setTimeout(() => res({}), delayMs));
  opened.catch(() => {});
  return {
    readable: new ReadableStream(),
    writable: new WritableStream(),
    opened,
    closed: Promise.resolve(),
    close: () => void closed.push(name),
  };
}

const cand = (label: string, group?: string): Candidate => ({ label, group, resolve: async () => ({ hostname: label, port: 443 }) });

test('race dial: first socket to open wins, losers are closed', async () => {
  const closed: string[] = [];
  const delays: Record<string, number | 'fail'> = { a: 80, b: 10, c: 'fail' };
  const w = await raceDial([cand('a', 'g'), cand('b', 'g'), cand('c', 'g')], { dial: (t) => sock(delays[t.hostname], closed, t.hostname) });
  assert.equal(w?.cand.label, 'b');
  await new Promise((r) => setTimeout(r, 120));
  assert.ok(closed.includes('a'), 'slow loser closed once it opened');
  assert.ok(closed.includes('c'), 'failed socket closed');
  assert.ok(!closed.includes('b'));
});

test('race dial: none opens -> null; single candidate behaves like a plain dial', async () => {
  const closed: string[] = [];
  assert.equal(await raceDial([cand('x', 'g'), cand('y', 'g')], { dial: (t) => sock('fail', closed, t.hostname) }), null);
  const w = await raceDial([cand('z')], { dial: (t) => sock(1, closed, t.hostname) });
  assert.equal(w?.cand.label, 'z');
});

test('candidates: relays and NAT64 attempts are raced; sticky-exit hosts keep one relay order', () => {
  const opts = { proxyIPs: ['r1.example', 'r2.example', 'r3.example'], nat64: { enabled: true, prefix: '64:ff9b::' }, dohURL: 'https://dns.example/dns-query' };
  const req = { protocol: 'vless', command: 'tcp', addressType: 'domain', address: 'site.example', port: 443, payload: new Uint8Array(), version: 0, credential: '' } as any;
  const st = stagesOf(buildCandidates(req, opts));
  assert.deepEqual(st.map((s) => s.length), [1, 3, 2], 'direct | 3 relays raced | 2 nat64 raced');
  const yt = stagesOf(buildCandidates({ ...req, address: 'rr1.googlevideo.com' }, opts));
  assert.equal(yt[0][0].label, 'relay r1.example', 'fixed exit first');
  assert.ok(yt.every((s) => s.length === 1 || s[0].group === 'nat64'), 'relays not raced for sticky hosts');
});

test('proxyIP list from DNS TXT (cached) and A-record cache', async () => {
  clearDnsCache();
  let n = 0;
  const fetcher = (async (u: string) => {
    n++;
    const url = new URL(u);
    if (url.searchParams.get('type') === 'TXT') return new Response(JSON.stringify({ Answer: [{ type: 16, data: '"1.2.3.4:443, relay.example " "[2001:db8::1]:8443"' }] }));
    return new Response(JSON.stringify({ Answer: [{ type: 1, data: '5.6.7.8', TTL: 120 }] }));
  }) as unknown as typeof fetch;
  const list = await expandProxyIPs(['txt:relays.example.com', 'static.example'], 'https://dns.example/dns-query', fetcher);
  assert.deepEqual(list, ['1.2.3.4:443', 'relay.example', '[2001:db8::1]:8443', 'static.example']);
  await expandProxyIPs(['txt:relays.example.com'], 'https://dns.example/dns-query', fetcher);
  assert.equal(n, 1, 'TXT answer cached');
  assert.deepEqual(await resolveAll('a.example', 'https://dns.example/dns-query', fetcher), ['5.6.7.8']);
  await resolveAll('a.example', 'https://dns.example/dns-query', fetcher);
  assert.equal(n, 2, 'A answer cached');
  assert.deepEqual(await expandProxyIPs(['plain.example'], 'x', fetcher), ['plain.example']);
});

test('subscription: ETag, 304 on If-None-Match, stable body inside the update window', async () => {
  const store = new Store(new MemoryKV() as unknown as KVNamespace);
  const s = await store.settings(true);
  s.domains = [{ host: 'cdn.example.com', wildcard: true, addedAt: 0 }];
  await store.saveSettings(s);
  const u = newUser('ali');
  await store.saveUsers([u]);
  const url = `https://cdn.example.com/sub/${u.subToken}?format=singbox`;
  const r1 = await handleSub(new Request(url), store, u.subToken);
  assert.equal(r1.status, 200);
  const etag = r1.headers.get('etag')!;
  assert.match(etag, /^W\/"[0-9a-f]{24}"$/);
  assert.match(r1.headers.get('cache-control')!, /no-cache/);
  const body1 = await r1.text();
  assert.ok(!body1.includes('\n  '), 'minified JSON by default');
  const r2 = await handleSub(new Request(url), store, u.subToken);
  assert.equal(await r2.text(), body1, 'same body (seeded paths) within the window');
  const r3 = await handleSub(new Request(url, { headers: { 'if-none-match': etag } }), store, u.subToken);
  assert.equal(r3.status, 304);
  assert.equal(await r3.text(), '');
  assert.ok(r3.headers.get('subscription-userinfo'));
  const r4 = await handleSub(new Request(url + '&frag=mci', { headers: { 'if-none-match': etag } }), store, u.subToken);
  assert.equal(r4.status, 200, 'different preset -> different ETag');
  assert.ok(etagMatches('"abc", W/"def"', 'W/"def"'));
  assert.ok(!etagMatches(null, 'W/"def"'));
});

test('fragment: operator presets and ?frag override', () => {
  const s = defaultSettings();
  s.cleanIPs = ['104.16.1.1'];
  const p = buildProfiles({ user: newUser('a'), settings: s, servers: [], requestHost: 'h.example', fragment: 'irancell' }) as any[];
  assert.deepEqual(p[0].fragment, FRAGMENT_PRESETS.irancell);
  const off = buildProfiles({ user: newUser('a'), settings: s, servers: [], requestHost: 'h.example', fragment: 'off' }) as any[];
  assert.ok(off.every((x) => !x.fragment));
  for (const k of ['mci', 'irancell', 'tci', 'rightel', 'gaming'] as const) assert.equal(FRAGMENT_PRESETS[k].packets, 'tlshello');
});

test('port matrix: each clean IP on each TLS port, capped and unique', () => {
  const s = defaultSettings();
  s.cleanIPs = ['104.16.1.1', '172.64.2.2', '188.114.97.3'];
  s.portMatrix = true;
  s.maxProfiles = 40;
  const p = buildProfiles({ user: newUser('a'), settings: s, servers: [], requestHost: 'h.example' }).filter((x) => x.kind === 'cdn') as any[];
  const combos = new Set(p.map((x) => `${x.address}|${x.port}`));
  for (const ip of s.cleanIPs) for (const port of s.tlsPorts) assert.ok(combos.has(`${ip}|${port}`), `${ip}:${port}`);
  s.maxProfiles = 10;
  assert.ok(buildProfiles({ user: newUser('a'), settings: s, servers: [], requestHost: 'h.example' }).length <= 12);
});

test('Iran routing pack in xray, sing-box and Clash outputs', () => {
  const s = defaultSettings();
  const profiles = buildProfiles({ user: newUser('a'), settings: s, servers: [], requestHost: 'h.example', rand: seededRand('x') });
  const routing = { iranDirect: true, blockAds: true };
  const x = JSON.parse(renderSub(profiles, 'xray', 't', { routing }).body);
  const rules = JSON.stringify(x[0].routing.rules);
  assert.ok(rules.includes('geoip:ir') && rules.includes('domain:ir') && rules.includes('geosite:category-ads-all'));
  assert.equal(x[0].routing.rules.at(-1).balancerTag, 'auto', 'balancer rule stays last');
  for (const fmt of ['singbox', 'singbox-legacy'] as const) {
    const sb = JSON.parse(renderSub(profiles, fmt, 't', { routing }).body);
    const tags = sb.route.rule_set.map((r: any) => r.tag);
    assert.deepEqual(tags.sort(), ['geoip-ir', 'geosite-category-ads-all']);
    for (const r of sb.route.rules) for (const t of r.rule_set || []) assert.ok(tags.includes(t));
    assert.ok(sb.route.rule_set.every((r: any) => sb.outbounds.some((o: any) => o.tag === r.download_detour)));
    assert.ok(JSON.stringify(sb.dns).includes('"domain_suffix":["ir"]'));
  }
  const c = YAML.parse(renderSub(profiles, 'clash', 't', { routing }).body);
  assert.ok(c.rules.includes('DOMAIN-SUFFIX,ir,DIRECT') && c.rules.includes('GEOSITE,category-ads-all,REJECT'));
  assert.equal(c.rules.at(-1), 'MATCH,🚀 Maximus');
  assert.ok(c['geox-url'].geosite.startsWith('https://'));
  // Off -> nothing added.
  const none = JSON.parse(renderSub(profiles, 'singbox', 't', { routing: { iranDirect: false, blockAds: false } }).body);
  assert.equal(none.route.rule_set, undefined);
});
