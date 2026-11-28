import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sha224Hex } from '../src/core/sha224.ts';
import { parseVless, parseTrojan, parseRequest, NeedMore, ProtocolError, splitLengthPrefixed, lengthPrefix, splitTrojanUdp, trojanUdpFrame } from '../src/core/protocol.ts';
import { nat64Address } from '../src/core/dns.ts';
import { decodeEarlyData, buildCandidates } from '../src/core/tunnel.ts';
import { fromHex, te, concat, b64url, safeEqual, normalizeUuid } from '../src/util/bytes.ts';

const UUID = 'd342d11e-d424-4583-b36e-524ab1f0afa4';

function vlessHeader(atyp: number, addr: Uint8Array, port: number, cmd = 1, payload = te.encode('GET / HTTP/1.1\r\n\r\n')) {
  return concat(new Uint8Array([0]), fromHex(UUID), new Uint8Array([0, cmd, port >> 8, port & 255, atyp]), addr, payload);
}

test('sha224 known vectors', () => {
  assert.equal(sha224Hex('abc'), '23097d223405d8228642a477bda255b32aadbce4bda0b3f7e36c9da7');
  assert.equal(sha224Hex(''), 'd14a028c2a3a2bc9476102bb288234c415a2b01f828ea62ac5b3e42f');
  assert.equal(sha224Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'), '75388b16512776cc5dba5da1fd890150b0c6455cb4f58b1952522525');
});

test('VLESS header: IPv4', () => {
  const r = parseVless(vlessHeader(1, new Uint8Array([1, 2, 3, 4]), 443));
  assert.equal(r.protocol, 'vless');
  assert.equal(r.credential, normalizeUuid(UUID));
  assert.equal(r.address, '1.2.3.4');
  assert.equal(r.port, 443);
  assert.equal(r.command, 'tcp');
  assert.ok(new TextDecoder().decode(r.payload).startsWith('GET /'));
});

test('VLESS header: domain + UDP + addons', () => {
  const dom = te.encode('example.com');
  const buf = concat(new Uint8Array([0]), fromHex(UUID), new Uint8Array([2, 0xaa, 0xbb, 2, 0, 53, 2, dom.length]), dom);
  const r = parseVless(buf);
  assert.equal(r.address, 'example.com');
  assert.equal(r.command, 'udp');
  assert.equal(r.port, 53);
  assert.equal(r.payload.length, 0);
});

test('VLESS header: IPv6 compressed', () => {
  const v6 = fromHex('20010db8000000000000000000000001');
  const r = parseVless(vlessHeader(3, v6, 80));
  assert.equal(r.address, '2001:db8::1');
  assert.equal(r.addressType, 'ipv6');
});

test('VLESS header: truncated -> NeedMore, bad version -> ProtocolError', () => {
  const full = vlessHeader(2, concat(new Uint8Array([11]), te.encode('example.com')), 443);
  assert.throws(() => parseVless(full.subarray(0, 25)), NeedMore);
  const bad = full.slice();
  bad[0] = 9;
  assert.throws(() => parseVless(bad), ProtocolError);
  const badCmd = full.slice();
  badCmd[18] = 7;
  assert.throws(() => parseVless(badCmd), ProtocolError);
});

test('Trojan header parse + sniff', () => {
  const hash = sha224Hex('secret-pass');
  const dom = te.encode('cloudflare.com');
  const buf = concat(te.encode(hash), te.encode('\r\n'), new Uint8Array([1, 3, dom.length]), dom, new Uint8Array([1, 187]), te.encode('\r\n'), te.encode('hello'));
  const r = parseRequest(buf);
  assert.equal(r.protocol, 'trojan');
  assert.equal(r.credential, hash);
  assert.equal(r.address, 'cloudflare.com');
  assert.equal(r.port, 443);
  assert.equal(new TextDecoder().decode(r.payload), 'hello');
  assert.throws(() => parseTrojan(buf.subarray(0, 60)), NeedMore);
  // A VLESS buffer is never mistaken for Trojan even if bytes 56/57 are CRLF.
  const v = vlessHeader(1, new Uint8Array([9, 9, 9, 9]), 80, 1, new Uint8Array(60).fill(13));
  assert.equal(parseRequest(v).protocol, 'vless');
});

test('UDP framing helpers', () => {
  const a = lengthPrefix(new Uint8Array([1, 2, 3]));
  const b = lengthPrefix(new Uint8Array([4]));
  const joined = concat(a, b, new Uint8Array([0, 5, 1]));
  const { packets, rest } = splitLengthPrefixed(joined);
  assert.equal(packets.length, 2);
  assert.deepEqual([...packets[0]], [1, 2, 3]);
  assert.deepEqual([...rest], [0, 5, 1]);
  const hdr = new Uint8Array([1, 8, 8, 8, 8, 0, 53]);
  const f = trojanUdpFrame(hdr, new Uint8Array([7, 7]));
  const t = splitTrojanUdp(concat(f, f.subarray(0, 4)));
  assert.equal(t.packets.length, 1);
  assert.equal(t.packets[0].address, '8.8.8.8');
  assert.equal(t.packets[0].port, 53);
  assert.equal(t.rest.length, 4);
});

test('NAT64 synthesis', () => {
  assert.equal(nat64Address('64:ff9b::', '1.2.3.4'), '64:ff9b::102:304');
  assert.equal(nat64Address('2602:fc59:b0:64::/96', '104.16.1.10'), '2602:fc59:b0:64::6810:10a');
  assert.throws(() => nat64Address('64:ff9b::', '999.1.1.1'));
});

test('early data decode (base64url in Sec-WebSocket-Protocol)', () => {
  const data = vlessHeader(1, new Uint8Array([1, 1, 1, 1]), 443);
  const d = decodeEarlyData(b64url(data));
  assert.deepEqual(d, data);
  assert.equal(decodeEarlyData(null), null);
  assert.equal(decodeEarlyData(''), null);
});

test('route candidates: direct, relays, nat64', async () => {
  const req = parseVless(vlessHeader(2, concat(new Uint8Array([11]), te.encode('example.com')), 443));
  const c = buildCandidates(req, { proxyIPs: ['relay.example.net', '[2001:db8::5]:8443'], nat64: { enabled: true, prefix: '64:ff9b::' }, dohURL: 'https://doh.test/dns-query', fetcher: (async () => new Response(JSON.stringify({ Answer: [{ type: 1, data: '93.184.216.34' }] }))) as typeof fetch });
  assert.equal(c[0].label, 'direct');
  assert.equal(c.length, 5);
  const targets = await Promise.all(c.map((x) => x.resolve()));
  assert.deepEqual(targets[0], { hostname: 'example.com', port: 443 });
  assert.ok(targets.some((t) => t?.hostname === '[2001:db8::5]' && t.port === 8443));
  assert.deepEqual(targets[3], { hostname: '[64:ff9b::5db8:d822]', port: 443 });
  assert.equal(c[4].label, 'nat64 retry');
  assert.deepEqual(targets[4], { hostname: '[64:ff9b::5db8:d822]', port: 443 });
});

test('constant-time compare', () => {
  assert.ok(safeEqual('abc', 'abc'));
  assert.ok(!safeEqual('abc', 'abd'));
  assert.ok(!safeEqual('abc', 'abcd'));
  assert.ok(!safeEqual('', 'a'));
});

test('destination guard blocks internal targets', async () => {
  const { isForbiddenHost } = await import('../src/core/guard.ts');
  for (const h of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::5', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::a9fe:a9fe', 'localhost', 'foo.localhost', 'metadata.google.internal', '2130706433', '0x7f000001', 'printer.local'])
    assert.ok(isForbiddenHost(h), h);
  for (const h of ['8.8.8.8', '104.16.1.1', '172.15.0.1', '172.32.0.1', '2606:4700::1111', '64:ff9b::808:808', 'www.google.com', 'example.com', '2001:db8::1'])
    assert.ok(!isForbiddenHost(h), h);
});

test('xray: proxy hostnames resolve outside the tunnel', async () => {
  const { serverDomains } = await import('../src/sub/xray.ts');
  const d = serverDomains([{ settings: { vnext: [{ address: 'a.example.com' }] } }, { settings: { servers: [{ address: '1.2.3.4' }] } }, { settings: { peers: [{ endpoint: 'engage.cloudflareclient.com:2408' }] } }]);
  assert.deepEqual(d.sort(), ['a.example.com', 'engage.cloudflareclient.com']);
});
