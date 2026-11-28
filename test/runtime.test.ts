import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runTunnel, type SocketLike, type WSLike } from '../src/core/tunnel.ts';
import { hashPassword, verifyPassword, issueSession, verifySession, csrfFor, verifyCsrf } from '../src/panel/auth.ts';
import { Store, defaultSettings, newUser } from '../src/store.ts';
import { handleUpdate, verifyWebhook } from '../src/bot/bot.ts';
import { evaluateAccess } from '../src/core/accounting.ts';
import { restoreBackup, buildBackup, createUser } from '../src/panel/service.ts';
import { installScript } from '../src/panel/servers.ts';
import { qrPng, crc32 } from '../src/bot/png.ts';
import { reservedFromClientId, x25519KeyPair } from '../src/panel/warp.ts';
import { newerVersion } from '../src/panel/api.ts';
import { fromHex, te, concat } from '../src/util/bytes.ts';
import { MemoryKV } from './helpers.ts';

class FakeWS implements WSLike {
  readyState = 1;
  sent: Uint8Array[] = [];
  listeners: Record<string, ((e: any) => void)[]> = {};
  addEventListener(type: string, fn: (e: any) => void) {
    (this.listeners[type] ||= []).push(fn);
  }
  emit(type: string, e: any = {}) {
    for (const f of this.listeners[type] || []) f(e);
  }
  send(d: any) {
    this.sent.push(new Uint8Array(d));
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit('close');
  }
}

/** A fake remote that echoes with a prefix, or closes immediately without data. */
function fakeSocket(mode: 'echo' | 'dead' | 'refuse', log: string[]): SocketLike {
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  const readable = new ReadableStream<Uint8Array>({ start: (c) => void (ctrl = c) });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try { ctrl.close(); } catch {}
  };
  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      log.push(`${mode}:write:${new TextDecoder().decode(chunk)}`);
      if (mode === 'echo') ctrl.enqueue(concat(te.encode('echo:'), chunk));
      if (mode === 'dead') close();
    },
  });
  return {
    readable,
    writable,
    opened: mode === 'refuse' ? Promise.reject(new Error('refused')) : Promise.resolve({}),
    closed: Promise.resolve(),
    close,
  };
}

const UUID = 'd342d11e-d424-4583-b36e-524ab1f0afa4';
const user = newUser('t', { uuid: UUID });

function vless(payload: string) {
  const dom = te.encode('origin.example');
  return concat(new Uint8Array([0]), fromHex(UUID), new Uint8Array([0, 1, 1, 187, 2, dom.length]), dom, te.encode(payload));
}

test('tunnel: VLESS through dead direct route retries via relay and replays data', async () => {
  const ws = new FakeWS();
  const log: string[] = [];
  const dials: string[] = [];
  let up = 0, down = 0;
  const done = runTunnel(ws, vless('hello'), {
    dial: (a) => {
      dials.push(`${a.hostname}:${a.port}`);
      return fakeSocket(a.hostname === 'origin.example' ? 'dead' : 'echo', log);
    },
    resolveUser: async (c) => (c === UUID.replace(/-/g, '') ? user : null),
    checkAccess: async () => null,
    onTraffic: (_u, u2, d) => ((up += u2), (down += d)),
    onEnd: () => {},
    dohURL: 'https://doh.invalid/dns-query',
    proxyIPs: ['relay.example:443'],
    nat64: { enabled: false, prefix: '64:ff9b::' },
  });
  await new Promise((r) => setTimeout(r, 30));
  ws.emit('message', { data: te.encode(' world').buffer });
  await new Promise((r) => setTimeout(r, 30));
  ws.close();
  await done;
  assert.deepEqual(dials, ['origin.example:443', 'relay.example:443']);
  assert.ok(ws.sent.length >= 1);
  assert.deepEqual([...ws.sent[0].subarray(0, 2)], [0, 0], 'VLESS response header');
  assert.equal(new TextDecoder().decode(ws.sent[0].subarray(2)), 'echo:hello');
  assert.ok(log.includes('echo:write:hello'), 'payload replayed on relay');
  assert.ok(log.includes('echo:write: world'));
  assert.ok(up >= 11 && down >= 10);
});

test('tunnel: unknown credential closes without dialing', async () => {
  const ws = new FakeWS();
  let dialed = false;
  await runTunnel(ws, vless('x'), {
    dial: () => ((dialed = true), fakeSocket('echo', [])),
    resolveUser: async () => null,
    checkAccess: async () => null,
    onTraffic: () => {},
    onEnd: () => {},
    dohURL: '',
    proxyIPs: [],
    nat64: { enabled: false, prefix: '' },
  });
  assert.equal(dialed, false);
  assert.equal(ws.readyState, 3);
});

test('tunnel: refused connect falls through to next route', async () => {
  const ws = new FakeWS();
  const log: string[] = [];
  const done = runTunnel(ws, vless('ping'), {
    dial: (a) => fakeSocket(a.hostname === 'origin.example' ? 'refuse' : 'echo', log),
    resolveUser: async () => user,
    checkAccess: async () => null,
    onTraffic: () => {},
    onEnd: () => {},
    dohURL: '',
    proxyIPs: ['10.0.0.1'],
    nat64: { enabled: false, prefix: '' },
  });
  await new Promise((r) => setTimeout(r, 30));
  ws.close();
  await done;
  assert.ok(log.includes('echo:write:ping'));
});

test('tunnel: VLESS UDP/53 is answered through DoH', async () => {
  const ws = new FakeWS();
  const dom = te.encode('dns.example');
  const query = new Uint8Array([0xab, 0xcd, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
  const hdr = concat(new Uint8Array([0]), fromHex(UUID), new Uint8Array([0, 2, 0, 53, 2, dom.length]), dom, new Uint8Array([0, query.length]), query);
  const fetcher = (async (_u: string, init: RequestInit) => {
    const q = new Uint8Array(init.body as ArrayBuffer);
    return new Response(concat(q.subarray(0, 2), new Uint8Array([0x81, 0x80])));
  }) as unknown as typeof fetch;
  const done = runTunnel(ws, hdr, { dial: () => { throw new Error('no tcp'); }, resolveUser: async () => user, checkAccess: async () => null, onTraffic: () => {}, onEnd: () => {}, dohURL: 'https://doh.test/dns-query', proxyIPs: [], nat64: { enabled: false, prefix: '' }, fetcher });
  await new Promise((r) => setTimeout(r, 30));
  ws.close();
  await done;
  assert.equal(ws.sent.length, 1);
  assert.deepEqual([...ws.sent[0]], [0, 0, 0, 4, 0xab, 0xcd, 0x81, 0x80]);
});

test('auth: PBKDF2 hash/verify, sessions and CSRF', async () => {
  const h = await hashPassword('correct horse battery');
  assert.match(h, /^pbkdf2-sha256\$100000\$/);
  assert.ok(await verifyPassword('correct horse battery', h));
  assert.ok(!(await verifyPassword('wrong', h)));
  const s = defaultSettings();
  const tok = await issueSession(s);
  assert.ok(await verifySession(s, tok));
  assert.ok(!(await verifySession(s, tok + 'x')));
  assert.ok(!(await verifySession(s, tok, Date.now() + 8 * 86400_000)), 'expired');
  const csrf = await csrfFor(s, tok);
  assert.ok(await verifyCsrf(s, tok, csrf));
  assert.ok(!(await verifyCsrf(s, tok, 'nope')));
  s.sessionVersion++;
  assert.ok(!(await verifySession(s, tok)), 'logout-all invalidates');
});

test('access policy: quota, expiry, devices', () => {
  const u = newUser('q', { quotaBytes: 1000, deviceLimit: 1 });
  const now = Date.now();
  assert.equal(evaluateAccess(u, { up: 10, down: 10, lastSeen: 0, ips: {} }, '1.1.1.1', now), null);
  assert.equal(evaluateAccess(u, { up: 600, down: 600, lastSeen: 0, ips: {} }, '1.1.1.1', now), 'quota');
  assert.equal(evaluateAccess(u, { up: 0, down: 0, lastSeen: 0, ips: { '9.9.9.9': now } }, '1.1.1.1', now), 'devices');
  assert.equal(evaluateAccess(u, { up: 0, down: 0, lastSeen: 0, ips: { '9.9.9.9': now } }, '9.9.9.9', now), null);
  assert.equal(evaluateAccess({ ...u, expireAt: now - 1 }, { up: 0, down: 0, lastSeen: 0, ips: {} }, 'x', now), 'expired');
  assert.equal(evaluateAccess({ ...u, enabled: false }, { up: 0, down: 0, lastSeen: 0, ips: {} }, 'x', now), 'disabled');
});

test('bot: admin /add, /users, /sub with mocked Telegram; non-admin rejected; webhook secret', async () => {
  const kv = new MemoryKV();
  const store = new Store(kv as unknown as KVNamespace);
  const s = await store.settings(true);
  s.bot.token = '123456:TEST_TOKEN_abcdefghijklmnopqrstuvwxyz';
  s.bot.adminChatIds = ['42'];
  await store.saveSettings(s);
  const calls: { method: string; body: any }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const method = String(url).split('/').pop()!;
    calls.push({ method, body: init.body instanceof FormData ? Object.fromEntries([...init.body.keys()].map((k) => [k, true])) : JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ ok: true, result: {} }));
  }) as unknown as typeof fetch;
  const ctx = { store, settings: s, token: s.bot.token, origin: 'https://mx.example', fetcher };
  const msg = (text: string, chat = 42) => ({ update_id: 1, message: { message_id: 1, chat: { id: chat, type: 'private' }, text } });
  assert.equal(await handleUpdate(msg('/add sara 30 50'), ctx), 'add');
  const users = await store.users(true);
  assert.equal(users[0].name, 'sara');
  assert.equal(users[0].quotaBytes, 50 * 1024 ** 3);
  assert.ok(calls.some((c) => c.method === 'sendPhoto' && c.body.photo), 'QR photo sent');
  assert.equal(await handleUpdate(msg('/users'), ctx), 'users');
  assert.match(calls.at(-1)!.body.text, /sara/);
  assert.equal(await handleUpdate(msg('/renew sara 10 5'), ctx), 'renew');
  assert.equal(await handleUpdate(msg('/status'), ctx), 'status');
  assert.equal(await handleUpdate(msg('/backup'), ctx), 'backup');
  assert.ok(calls.some((c) => c.method === 'sendDocument'));
  assert.equal(await handleUpdate(msg('/users', 7), ctx), 'not-admin');
  // user mode
  s.bot.userMode = true;
  await store.saveSettings(s);
  assert.equal(await handleUpdate(msg(`/code ${users[0].code}`, 7), { ...ctx, settings: s }), 'user-linked');
  assert.equal(await handleUpdate(msg('/usage', 7), { ...ctx, settings: s }), 'user-usage');
  assert.equal(await handleUpdate(msg('/del sara'), ctx), 'del');
  assert.equal((await store.users(true)).length, 0);
  assert.ok(verifyWebhook(s, s.bot.secret, s.bot.headerSecret));
  assert.ok(!verifyWebhook(s, s.bot.secret, 'wrong'));
});

test('backup/restore round trip keeps session secret', async () => {
  const store = new Store(new MemoryKV() as unknown as KVNamespace);
  await store.settings(true);
  await createUser(store, { name: 'a', quotaGB: 1 });
  const b = await buildBackup(store);
  const store2 = new Store(new MemoryKV() as unknown as KVNamespace);
  const before = await store2.settings(true);
  const r = await restoreBackup(store2, JSON.parse(JSON.stringify(b)));
  assert.equal(r.users, 1);
  const after = await store2.settings(true);
  assert.equal(after.sessionSecret, before.sessionSecret);
  await assert.rejects(restoreBackup(store2, { kind: 'x' }));
});

test('install script carries token and never asks for SSH secrets', () => {
  const sc = installScript('https://mx.example', { id: 'a', name: "de'1", token: 'TOK123', createdAt: 0, status: 'pending', ip: '', links: [], options: { reality: true, hysteria2: true, sni: 'www.speedtest.net', port: 443, hy2Port: 8443 } });
  assert.match(sc, /TOKEN='TOK123'/);
  assert.match(sc, /XTLS\/Xray-install/);
  assert.match(sc, /sing-box\.app\/install\.sh/);
  assert.match(sc, /NAME='de'\\''1'/);
  assert.ok(!/ssh/i.test(sc.replace(/SSH passwords or keys/g, '')));
});

test('QR PNG is a valid PNG with correct CRCs; WARP helpers; semver', async () => {
  const png = await qrPng('https://example.com/sub/abc', 4);
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const dv = new DataView(png.buffer, png.byteOffset);
  let off = 8;
  while (off < png.length) {
    const len = dv.getUint32(off);
    const crc = dv.getUint32(off + 8 + len);
    assert.equal(crc32(png.subarray(off + 4, off + 8 + len)), crc);
    off += 12 + len;
  }
  assert.deepEqual(reservedFromClientId('AQID'), [1, 2, 3]);
  const kp = await x25519KeyPair();
  assert.equal(Buffer.from(kp.privateKey, 'base64').length, 32);
  assert.equal(Buffer.from(kp.publicKey, 'base64').length, 32);
  assert.ok(newerVersion('v1.2.0', '1.1.9'));
  assert.ok(!newerVersion('1.0.0', '1.0.0'));
});

test('tunnel: debug log sink is called (no recursion)', async () => {
  const { runTunnel } = await import('../src/core/tunnel.ts');
  const msgs: string[] = [];
  const ws = { readyState: 1, send() {}, close() { this.readyState = 3; }, addEventListener() {} };
  const hdr = new Uint8Array([0, ...new Uint8Array(16), 0, 1, 0, 80, 1, 127, 0, 0, 1]);
  await runTunnel(ws as never, hdr, { dial: () => { throw new Error('x'); }, resolveUser: async () => null, checkAccess: async () => null, onTraffic() {}, onEnd() {}, dohURL: '', proxyIPs: [], nat64: { enabled: false, prefix: '' }, log: (m) => msgs.push(m) });
  assert.ok(msgs.some((m) => /^\+\d+ms header vless/.test(m)), msgs.join(';'));
  assert.ok(msgs.some((m) => m.includes('unknown credential')));
});

test('telegram client calls fetch without a foreign `this` (workerd Illegal invocation)', async () => {
  const { Telegram } = await import('../src/bot/telegram.ts');
  const strict = function (this: unknown) {
    if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
    return Promise.resolve(new Response(JSON.stringify({ ok: true, result: { username: 'mxbot' } })));
  } as unknown as typeof fetch;
  const tg = new Telegram('1:x', strict);
  const me = await tg.getMe();
  assert.equal(me.username, 'mxbot');
});

test('tunnel: VLESS XUDP (mux) DNS is answered via DoH; QUIC session is ended at once', async () => {
  const ws = new FakeWS();
  const query = new Uint8Array([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
  // New frame, session 0, UDP to 8.8.8.8:53, globalId(8), with data.
  const tgt = new Uint8Array([0, 53, 1, 8, 8, 8, 8]);
  const meta = concat(new Uint8Array([0, 0, 1, 1, 2]), tgt, new Uint8Array(8).fill(7));
  const frame = concat(new Uint8Array([0, meta.length]), meta, new Uint8Array([0, query.length]), query);
  // Second session: QUIC to 142.250.1.1:443.
  const q2 = concat(new Uint8Array([0, 1, 1, 1, 2]), new Uint8Array([1, 187, 1, 142, 250, 1, 1]));
  const frame2 = concat(new Uint8Array([0, q2.length]), q2, new Uint8Array([0, 1, 0xc0]));
  const hdr = concat(new Uint8Array([0]), fromHex(UUID), new Uint8Array([0, 3]), frame, frame2);
  const fetcher = (async (_u: string, init: RequestInit) => {
    const q = new Uint8Array(init.body as ArrayBuffer);
    return new Response(concat(q.subarray(0, 2), new Uint8Array([0x81, 0x80])));
  }) as unknown as typeof fetch;
  const done = runTunnel(ws, hdr, { dial: () => { throw new Error('no tcp'); }, resolveUser: async () => user, checkAccess: async () => null, onTraffic: () => {}, onEnd: () => {}, dohURL: 'https://doh.test/dns-query', proxyIPs: [], nat64: { enabled: false, prefix: '' }, fetcher });
  await new Promise((r) => setTimeout(r, 30));
  ws.close();
  await done;
  const all = concat(...ws.sent);
  // VLESS response header, then End for session 1 (sync), then the DNS reply for session 0.
  assert.deepEqual([...all.subarray(0, 2)], [0, 0]);
  assert.deepEqual([...all.subarray(2, 8)], [0, 4, 0, 1, 3, 0]);
  assert.deepEqual([...all.subarray(8)], [0, 12, 0, 0, 2, 1, 2, 0, 53, 1, 8, 8, 8, 8, 0, 4, 0x12, 0x34, 0x81, 0x80]);
});

test('YouTube hosts leave through a fixed exit (NAT64) before direct', async () => {
  const { buildCandidates, needsStickyExit } = await import('../src/core/tunnel.ts');
  assert.ok(needsStickyExit('rr4---sn-vgqsrnld.googlevideo.com'));
  assert.ok(needsStickyExit('www.youtube.com'));
  assert.ok(!needsStickyExit('telegram.org'));
  const mk = (address: string) => ({ protocol: 'vless', credential: '', command: 'tcp', addressType: 'domain', address, port: 443, payload: new Uint8Array(0), version: 0 }) as any;
  const opts = { proxyIPs: [], nat64: { enabled: true, prefix: '2a01:4f9:c010:3f02:64::' }, dohURL: 'https://doh.test/dns-query' };
  assert.equal(buildCandidates(mk('www.youtube.com'), opts)[0].label, 'nat64');
  assert.equal(buildCandidates(mk('www.youtube.com'), opts).at(-1)!.label, 'direct');
  assert.equal(buildCandidates(mk('telegram.org'), opts)[0].label, 'direct');
});
