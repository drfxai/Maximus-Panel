// End-to-end test against `wrangler dev` (default http://127.0.0.1:8787).
// Run: npx wrangler dev --port 8787 --var ALLOW_PRIVATE_TARGETS:1 (another terminal; the echo
// target is on 127.0.0.1, which production refuses), then: node test/e2e.mjs
import net from 'node:net';
import { createHash } from 'node:crypto';
import YAML from 'yaml';

const BASE = process.env.MX_BASE || 'http://127.0.0.1:8787';
const P = `${BASE}/panel/api`;
let cookie = '';
let csrf = '';
const results = [];
const check = (name, cond, extra = '') => {
  results.push({ name, ok: !!cond });
  console.log(`${cond ? '✔' : '✘'} ${name}${extra ? ' — ' + extra : ''}`);
};

async function call(method, path, body, { auth = true, origin = BASE, headers = {} } = {}) {
  const res = await fetch(`${P}/${path}`, {
    method,
    headers: { 'content-type': 'application/json', origin, ...(auth && cookie ? { cookie } : {}), ...(auth && csrf ? { 'x-csrf-token': csrf } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = res.headers.get('set-cookie');
  if (sc && sc.startsWith('mx_s=')) cookie = sc.split(';')[0];
  return { status: res.status, json: await res.json().catch(() => null), headers: res.headers };
}

function echoServer() {
  return new Promise((resolve) => {
    const srv = net.createServer((s) => s.on('data', (d) => s.write(Buffer.concat([Buffer.from('ECHO:'), d]))));
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

function wsRoundTrip(firstFrame, label, early = false) {
  return new Promise((resolve) => {
    const opts = early ? [Buffer.from(firstFrame).toString('base64url')] : undefined;
    const ws = new WebSocket(`${BASE.replace('http', 'ws')}/${label}`, opts);
    ws.binaryType = 'arraybuffer';
    const chunks = [];
    const timer = setTimeout(() => (ws.close(), resolve(Buffer.concat(chunks))), 4000);
    ws.onopen = () => {
      if (!early) ws.send(firstFrame);
    };
    ws.onmessage = (e) => {
      chunks.push(Buffer.from(e.data));
      clearTimeout(timer);
      setTimeout(() => (ws.close(), resolve(Buffer.concat(chunks))), 200);
    };
    ws.onerror = () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks));
    };
  });
}

function vlessFrame(uuid, port, payload) {
  const id = Buffer.from(uuid.replace(/-/g, ''), 'hex');
  return Buffer.concat([Buffer.from([0]), id, Buffer.from([0, 1, port >> 8, port & 255, 1, 127, 0, 0, 1]), Buffer.from(payload)]);
}
function trojanFrame(pass, port, payload) {
  const hash = createHash('sha224').update(pass).digest('hex');
  return Buffer.concat([Buffer.from(hash + '\r\n'), Buffer.from([1, 1, 127, 0, 0, 1, port >> 8, port & 255]), Buffer.from('\r\n'), Buffer.from(payload)]);
}

// ---- 1. first-run setup ----
let st = await call('GET', 'state', undefined, { auth: false });
check('state: setup pending', st.json?.ok && st.json.setupDone === false, JSON.stringify(st.json).slice(0, 80));
const xo = await call('POST', 'setup', { password: 'Gladiator#2026' }, { auth: false, origin: 'https://evil.example' });
check('setup rejects cross-origin', xo.status === 403);
const weak = await call('POST', 'setup', { password: 'short' }, { auth: false });
check('setup rejects weak password', weak.status === 400);
const setup = await call('POST', 'setup', { password: 'Gladiator#2026', lang: 'fa' }, { auth: false });
csrf = setup.json?.csrf;
check('setup ok + session cookie', setup.status === 200 && cookie.startsWith('mx_s=') && csrf);
check('session cookie flags', /HttpOnly/.test(setup.headers.get('set-cookie')) && /SameSite=Strict/.test(setup.headers.get('set-cookie')));
const again = await call('POST', 'setup', { password: 'another#pass' }, { auth: false });
check('setup cannot run twice', again.status === 409);

// ---- 2. default ready config ----
const dash = await call('GET', 'dashboard');
const du = dash.json?.defaultUser;
check('dashboard has default user + sub + best link', du && du.subs?.auto && du.bestLink?.startsWith('vless://'), du?.name);
check('dashboard warns about missing domain', dash.json.warnings.length > 0, dash.json.warnings.join(','));

// ---- 3. CSRF ----
const noCsrf = await fetch(`${P}/users`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', origin: BASE }, body: '{"name":"x"}' });
check('state change without CSRF is rejected', noCsrf.status === 403);
const noAuth = await fetch(`${P}/users`);
check('API without session is 401', noAuth.status === 401);

// ---- 4. user add + settings ----
const add = await call('POST', 'users', { name: 'maximus', quotaGB: 50, days: 30, deviceLimit: 2 });
check('user add', add.json?.ok && add.json.user.name === 'maximus');
const u = add.json.user;
const set = await call('PUT', 'settings', { cleanIPs: ['104.16.1.1', '172.64.2.2'], fragment: { preset: 'balanced' }, ech: { enabled: true } });
check('settings update', set.json?.ok && set.json.settings.cleanIPs.length === 2 && !('adminHash' in set.json.settings) && !('sessionSecret' in set.json.settings));
const dom = await call('POST', 'domains', { host: 'cdn.example.com', wildcard: true });
check('domain add', dom.json?.ok);
const badDom = await call('POST', 'domains', { host: 'not a domain' });
check('domain validation', badDom.status === 400);

// ---- 5. subscription endpoint, all formats ----
const subBase = `${BASE}/sub/${u.subToken}`;
const b64 = await fetch(subBase, { headers: { 'user-agent': 'v2rayNG/1.9' } });
const b64t = await b64.text();
const decoded = Buffer.from(b64t, 'base64').toString();
check('sub base64 decodes to links', decoded.split('\n').every((l) => /^(vless|trojan):\/\//.test(l)) && decoded.length > 50, `${decoded.split('\n').length} links`);
check('sub userinfo header', /total=53687091200/.test(b64.headers.get('subscription-userinfo') || ''), b64.headers.get('subscription-userinfo'));
const xr = await (await fetch(`${subBase}?format=xray`)).text();
let xj; try { xj = JSON.parse(xr); } catch {}
check('sub xray JSON parses (balancer first)', Array.isArray(xj) && /Auto/.test(xj[0].remarks), xj && `${xj.length} configs`);
const sb = await (await fetch(subBase, { headers: { 'user-agent': 'SFA/1.12.4 (sing-box 1.12.4)' } })).text();
let sj; try { sj = JSON.parse(sb); } catch {}
check('sub sing-box JSON parses (UA detect)', sj?.outbounds?.some((o) => o.type === 'urltest'));
const cl = await (await fetch(`${subBase}?format=clash`)).text();
let cy; try { cy = YAML.parse(cl); } catch {}
check('sub clash YAML parses', cy?.proxies?.length > 0 && cy['proxy-groups']?.length === 2);
check('sub uses custom domain SNI', decoded.includes('cdn.example.com'));
const notFound = await fetch(`${BASE}/sub/doesnotexist123`);
check('unknown sub token 404', notFound.status === 404);

// ---- 6. proxy core through wrangler dev (local TCP echo) ----
const echo = await echoServer();
const port = echo.address().port;
const vr = await wsRoundTrip(vlessFrame(u.uuid, port, 'hello-vless'), 'abc123');
check('VLESS over WS reaches TCP target', vr.length > 2 && vr[0] === 0 && vr[1] === 0 && vr.subarray(2).toString() === 'ECHO:hello-vless', JSON.stringify(vr.toString()));
const ve = await wsRoundTrip(vlessFrame(u.uuid, port, 'hello-early'), 'xyz?ed=2560', true);
check('VLESS early-data (Sec-WebSocket-Protocol)', ve.subarray(2).toString() === 'ECHO:hello-early', JSON.stringify(ve.toString()));
const tr = await wsRoundTrip(trojanFrame(u.trojanPass, port, 'hello-trojan'), 'tr');
check('Trojan over WS reaches TCP target', tr.toString() === 'ECHO:hello-trojan', JSON.stringify(tr.toString()));
const bad = await wsRoundTrip(vlessFrame('00000000-0000-0000-0000-000000000000', port, 'x'), 'bad');
check('unknown UUID gets nothing', bad.length === 0);
echo.close();

// ---- 7. own server registration ----
const srv = await call('POST', 'servers', { name: 'de1', hysteria2: true });
check('server add returns one-line command', srv.json?.server?.command?.startsWith('bash <(curl -fsSL'), srv.json?.server?.command);
const tok = srv.json.server.token;
const script = await (await fetch(`${BASE}/install/${tok}`)).text();
check('install script served', script.includes('XTLS/Xray-install') && script.includes(tok));
const cb = await fetch(`${BASE}/srv/callback`, {
  method: 'POST',
  headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
  body: JSON.stringify({ ip: '203.0.113.9', links: ['vless://11111111-2222-3333-4444-555555555555@203.0.113.9:443?encryption=none&security=reality&sni=www.speedtest.net&fp=chrome&pbk=PUB&sid=ab12&type=tcp&flow=xtls-rprx-vision#r'] }),
});
check('server callback accepted', cb.status === 200);
const cbBad = await fetch(`${BASE}/srv/callback`, { method: 'POST', headers: { authorization: 'Bearer nope' }, body: '{}' });
check('server callback rejects bad token', cbBad.status === 403);
const sub2 = Buffer.from(await (await fetch(subBase)).text(), 'base64').toString();
check('Reality server appears first in subscription', sub2.split('\n')[0].includes('security=reality'));

// ---- 8. Telegram webhook (mocked update; Telegram API itself unreachable here) ----
await call('PUT', 'bot', { token: '123456789:AAEhBOweik6ad9r_QXMENQjcrGbqCr4K-ra', adminChatIds: '4242' });
const full = await call('GET', 'backup');
const botSecret = full.json.settings.bot.secret;
const headerSecret = full.json.settings.bot.headerSecret;
const upd = { update_id: 1, message: { message_id: 1, chat: { id: 4242, type: 'private' }, from: { id: 4242 }, text: '/add tgbot 7 3' } };
const wh = await fetch(`${BASE}/bot/${botSecret}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': headerSecret }, body: JSON.stringify(upd) });
check('bot webhook accepts valid secret', wh.status === 200);
const whBad = await fetch(`${BASE}/bot/${botSecret}`, { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'wrong' }, body: JSON.stringify(upd) });
check('bot webhook rejects bad header secret', whBad.status === 403);
await new Promise((r) => setTimeout(r, 1500));
const ul = await call('GET', 'users');
check('bot /add created user via webhook', ul.json.users.some((x) => x.name === 'tgbot'));

// ---- 9. panel HTML + headers ----
const ph = await fetch(`${BASE}/panel`);
const csp = ph.headers.get('content-security-policy') || '';
check('panel served with CSP', ph.status === 200 && csp.includes("script-src 'self'") && !csp.includes('unsafe-inline'));
const ping = await (await fetch(`${BASE}/__mx/ping`)).text();
check('ping endpoint', ping.includes('maximus'));
const font = await fetch(`${BASE}/panel/fonts/vazirmatn.woff2`);
check('font served', font.status === 200 && (await font.arrayBuffer()).byteLength > 50000);

// ---- 10. login rate limit ----
await call('POST', 'logout');
cookie = '';
csrf = '';
let last = 0;
for (let i = 0; i < 6; i++) last = (await call('POST', 'login', { password: 'wrong-' + i }, { auth: false, headers: { 'cf-connecting-ip': '198.51.100.7' } })).status;
check('login rate-limited after 5 failures', last === 429, String(last));
const good = await call('POST', 'login', { password: 'Gladiator#2026' }, { auth: false, headers: { 'cf-connecting-ip': '198.51.100.8' } });
check('login works from another IP', good.status === 200);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
