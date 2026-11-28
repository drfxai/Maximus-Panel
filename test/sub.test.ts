import { test } from 'node:test';
import assert from 'node:assert/strict';
import YAML from 'yaml';
import { defaultSettings, newUser } from '../src/store.ts';
import { buildProfiles, parseOwnLink } from '../src/sub/profiles.ts';
import { renderSub, detectFormat } from '../src/sub/handler.ts';
import { linksList } from '../src/sub/links.ts';
import type { OwnServer, Settings } from '../src/types.ts';

function setup(): { s: Settings; servers: OwnServer[] } {
  const s = defaultSettings();
  s.domains = [{ host: 'cdn.example.com', wildcard: true, addedAt: 0 }, { host: 'edge.example.org', wildcard: false, addedAt: 0 }];
  s.cleanIPs = ['104.16.1.1', '172.64.2.2', '188.114.97.3'];
  s.ech.enabled = true;
  s.warp = {
    enabled: true,
    endpoint: '162.159.192.1:2408',
    accounts: [
      { privateKey: 'aGVsbG8taGVsbG8taGVsbG8taGVsbG8taGVsbG8tMTI=', peerPublicKey: 'bmZtLWJtWlZhR1pVZEhSZ1lHUnRZV1JOYmtaVFl6ST0=', v4: '172.16.0.2', v6: '2606:4700:110:8a36::1', reserved: [1, 2, 3], createdAt: 0 },
      { privateKey: 'c2Vjb25kLXNlY29uZC1zZWNvbmQtc2Vjb25kLTEyMzQ=', peerPublicKey: 'bmZtLWJtWlZhR1pVZEhSZ1lHUnRZV1JOYmtaVFl6ST0=', v4: '172.16.0.3', v6: '2606:4700:110:8a36::2', reserved: [4, 5, 6], createdAt: 0 },
    ],
  };
  const servers: OwnServer[] = [
    {
      id: 'srv1', name: 'de1', token: 't', createdAt: 0, status: 'online', ip: '203.0.113.7',
      links: [
        'vless://11111111-2222-3333-4444-555555555555@203.0.113.7:443?encryption=none&security=reality&sni=www.speedtest.net&fp=chrome&pbk=PUBKEYabc&sid=0123abcd&type=tcp&flow=xtls-rprx-vision#x',
        'hysteria2://pass123@203.0.113.7:8443?sni=www.speedtest.net&insecure=1&obfs=salamander&obfs-password=ob#y',
      ],
      options: { reality: true, hysteria2: true, sni: 'www.speedtest.net', port: 443, hy2Port: 8443 },
    },
  ];
  return { s, servers };
}

test('profiles are ordered by resilience and capped', () => {
  const { s, servers } = setup();
  const p = buildProfiles({ user: newUser('ali'), settings: s, servers, requestHost: 'x.workers.dev' });
  assert.equal(p[0].kind, 'own'); // Reality first
  assert.equal(p[1].kind, 'cdn');
  assert.ok((p[1] as any).fragment, 'first CDN profile uses fragment');
  assert.equal((p[1] as any).address, '104.16.1.1');
  assert.ok((p[1] as any).sni.endsWith('.cdn.example.com'), 'wildcard domain gives random SNI');
  assert.ok(p.some((x) => x.kind === 'chain'));
  assert.ok(p.some((x) => x.kind === 'warp' && (x as any).entry));
  assert.ok(p.some((x) => x.kind === 'cdn' && (x as any).ech));
  assert.ok(p.length <= s.maxProfiles + 2);
  // tags unique
  assert.equal(new Set(p.map((x) => x.tag)).size, p.length);
});

test('falls back to request host without custom domains', () => {
  const s = defaultSettings();
  const p = buildProfiles({ user: newUser('a'), settings: s, servers: [], requestHost: 'mx.user.workers.dev' });
  assert.ok(p.length >= 3);
  // Dials a default clean address, while SNI/Host stay on the request host.
  assert.equal((p[0] as any).address, 'www.speedtest.net');
  assert.equal((p[0] as any).sni, 'mx.user.workers.dev');
});

test('share links parse as URLs and carry the right params', () => {
  const { s, servers } = setup();
  const u = newUser('ali');
  const links = linksList(buildProfiles({ user: u, settings: s, servers, requestHost: 'h' }));
  assert.ok(links.length >= 5);
  for (const l of links) assert.doesNotThrow(() => new URL(l), l);
  const v = new URL(links.find((l) => l.startsWith('vless://') && l.includes('type=ws'))!);
  assert.equal(decodeURIComponent(v.username), u.uuid);
  assert.equal(v.searchParams.get('security'), 'tls');
  assert.ok(v.searchParams.get('path')!.endsWith('?ed=2560'));
  const tr = new URL(links.find((l) => l.startsWith('trojan://'))!);
  assert.equal(decodeURIComponent(tr.username), u.trojanPass);
  assert.ok(links.some((l) => l.startsWith('wireguard://')));
  assert.ok(links.some((l) => l.startsWith('hysteria2://')));
});

test('own-server link parser', () => {
  const r = parseOwnLink('vless://u@1.2.3.4:443?security=reality&sni=a.com&pbk=K&sid=ab&type=tcp&flow=xtls-rprx-vision#n');
  assert.equal(r?.type, 'reality');
  assert.equal(parseOwnLink('vless://u@1.2.3.4:443?security=tls#n'), null);
  assert.equal(parseOwnLink('hysteria2://p@[2001:db8::1]:443?sni=a#n')?.type, 'hy2');
});

test('xray JSON: valid, balancer first, fragment wired via dialerProxy', () => {
  const { s, servers } = setup();
  const p = buildProfiles({ user: newUser('ali'), settings: s, servers, requestHost: 'h' });
  const { body } = renderSub(p, 'xray', 'Maximus');
  const arr = JSON.parse(body);
  assert.ok(Array.isArray(arr) && arr.length > 2);
  const bal = arr[0];
  assert.match(bal.remarks, /Auto/);
  assert.equal(bal.routing.balancers[0].strategy.type, 'leastPing');
  assert.ok(bal.observatory.subjectSelector.includes('proxy-'));
  const tags = bal.outbounds.map((o: any) => o.tag);
  assert.equal(new Set(tags).size, tags.length, 'unique outbound tags');
  assert.ok(tags.includes('fragment'));
  // every dialerProxy points at an existing outbound
  for (const o of bal.outbounds) {
    const dp = o.streamSettings?.sockopt?.dialerProxy;
    if (dp) assert.ok(tags.includes(dp), `missing ${dp}`);
  }
  // hop/entry helpers must not be picked by the balancer selector
  assert.ok(!tags.some((t: string) => t.startsWith('proxy-') && /hop|entry/.test(t)));
  for (const c of arr.slice(1)) {
    const ts = c.outbounds.map((o: any) => o.tag);
    assert.ok(ts.includes('proxy'));
    for (const o of c.outbounds) {
      const dp = o.streamSettings?.sockopt?.dialerProxy;
      if (dp) assert.ok(ts.includes(dp), `${c.remarks}: missing ${dp}`);
    }
  }
});

test('sing-box JSON: valid, selector+urltest reference existing tags', () => {
  const { s, servers } = setup();
  const p = buildProfiles({ user: newUser('ali'), settings: s, servers, requestHost: 'h' });
  for (const fmt of ['singbox', 'singbox-legacy'] as const) {
    const cfg = JSON.parse(renderSub(p, fmt, 'Maximus').body);
    const tags = new Set([...cfg.outbounds.map((o: any) => o.tag), ...(cfg.endpoints || []).map((e: any) => e.tag)]);
    const sel = cfg.outbounds.find((o: any) => o.type === 'selector');
    const ut = cfg.outbounds.find((o: any) => o.type === 'urltest');
    for (const t of [...sel.outbounds, ...ut.outbounds]) assert.ok(tags.has(t), `${fmt}: ${t}`);
    for (const o of [...cfg.outbounds, ...(cfg.endpoints || [])]) if (o.detour) assert.ok(tags.has(o.detour));
    assert.equal(cfg.route.final, sel.tag);
    const ws = cfg.outbounds.find((o: any) => o.transport?.type === 'ws');
    assert.equal(ws.transport.early_data_header_name, 'Sec-WebSocket-Protocol');
    assert.ok(!ws.transport.path.includes('?ed='));
    if (fmt === 'singbox-legacy') assert.ok(!JSON.stringify(cfg).includes('"fragment":true'));
  }
});

test('Clash Meta YAML parses and groups reference proxies', () => {
  const { s, servers } = setup();
  const p = buildProfiles({ user: newUser('ali'), settings: s, servers, requestHost: 'h' });
  const doc = YAML.parse(renderSub(p, 'clash', 'Maximus').body);
  const names = new Set(doc.proxies.map((x: any) => x.name));
  for (const g of doc['proxy-groups']) for (const n of g.proxies) assert.ok(names.has(n) || doc['proxy-groups'].some((gg: any) => gg.name === n), n);
  for (const x of doc.proxies) if (x['dialer-proxy']) assert.ok(names.has(x['dialer-proxy']));
  assert.equal(doc.rules.at(-1), 'MATCH,🚀 Maximus');
});

test('base64 subscription decodes to links', () => {
  const { s } = setup();
  const p = buildProfiles({ user: newUser('ali'), settings: s, servers: [], requestHost: 'h' });
  const dec = Buffer.from(renderSub(p, 'base64', 'M').body, 'base64').toString('utf8');
  assert.ok(dec.split('\n').every((l) => /^(vless|trojan|wireguard|hysteria2):\/\//.test(l)));
});

test('format detection by user agent', () => {
  assert.equal(detectFormat('v2rayNG/1.9.5', null), 'base64');
  assert.equal(detectFormat('HiddifyNext/2.5', null), 'base64');
  assert.equal(detectFormat('SFA/1.11.4 (sing-box 1.11.4)', null), 'singbox-legacy');
  assert.equal(detectFormat('sing-box 1.12.3', null), 'singbox');
  assert.equal(detectFormat('SFI/1.14.6', null), 'singbox');
  assert.equal(detectFormat('Karing/1.1', null), 'singbox');
  assert.equal(detectFormat('clash-verge/v2', null), 'clash');
  assert.equal(detectFormat('anything', 'xray'), 'xray');
  assert.equal(detectFormat('sing-box 1.12', 'json'), 'xray');
});

test('no-TLS last-resort profile dials a domain (Xray refuses plaintext VLESS to an IP)', async () => {
  const { buildProfiles } = await import('../src/sub/profiles.ts');
  const { defaultSettings, newUser } = await import('../src/store.ts');
  const s = defaultSettings();
  s.enableNonTLS = true;
  s.cleanIPs = ['104.16.1.1', '172.64.1.1'];
  const ps = buildProfiles({ user: newUser('t'), settings: s, servers: [], requestHost: 'a.example.com' });
  const nt = ps.find((p) => p.kind === 'cdn' && !p.tls) as { address: string } | undefined;
  assert.ok(nt && !/^\d+\.\d+\.\d+\.\d+$/.test(nt.address), nt?.address);
});

test('xray JSON leaves out the plaintext profile', async () => {
  const { buildProfiles } = await import('../src/sub/profiles.ts');
  const { xrayConfigs } = await import('../src/sub/xray.ts');
  const { defaultSettings, newUser } = await import('../src/store.ts');
  const s = defaultSettings();
  s.enableNonTLS = true;
  const cfgs = xrayConfigs(buildProfiles({ user: newUser('t'), settings: s, servers: [], requestHost: 'a.example.com' }), 't');
  assert.ok(!JSON.stringify(cfgs).includes('"security":"none"'));
});
