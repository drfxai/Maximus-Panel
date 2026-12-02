// Admin JSON API under <PANEL_PATH>/api/*. Every state-changing route requires a valid
// session cookie, a CSRF header bound to that session, and a same-origin request.
// Copyright (c) 2026 DrFXAi. All rights reserved.
import type { Store } from '../store.ts';
import { newUser } from '../store.ts';
import type { Env, OwnServer, Settings, User } from '../types.ts';
import { clientIP, getCookie, json, readJSON } from '../util/http.ts';
import {
  LOGIN_MAX_FAILS,
  LOGIN_WINDOW,
  SESSION_COOKIE,
  clearCookie,
  csrfFor,
  hashPassword,
  issueSession,
  memClear,
  memFail,
  memLimited,
  sameOrigin,
  sessionCookie,
  verifyCsrf,
  verifyPassword,
  verifySession,
} from './auth.ts';
import {
  buildBackup,
  createUser,
  publicOrigin,
  removeUser,
  renewUser,
  restoreBackup,
  rotateUser,
  statusSummary,
  updateUser,
  userView,
} from './service.ts';
import { installCommand } from './servers.ts';
import { registerWarp } from './warp.ts';
import { Telegram } from '../bot/telegram.ts';
import { registerCommands, supportLink } from '../bot/bot.ts';
import { trialStats } from '../bot/trial.ts';
import { randomToken, safeEqual } from '../util/bytes.ts';
import { LINKS, VERSION } from '../brand.ts';
import { FRAGMENT_LABELS, FRAGMENT_PRESETS, isNamedFragment } from '../sub/profiles.ts';

export interface ApiCtx {
  req: Request;
  env: Env;
  store: Store;
  panelPath: string;
  fetcher?: typeof fetch;
}

const HOST_RE = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/i;
const IP_RE = /^(\d{1,3}\.){3}\d{1,3}$|^[0-9a-f:]+$/i;

function publicSettings(s: Settings) {
  const { adminHash, sessionSecret, ...rest } = s;
  void adminHash;
  void sessionSecret;
  return {
    ...rest,
    bot: {
      ...rest.bot,
      token: rest.bot.token ? `${rest.bot.token.slice(0, 6)}…${rest.bot.token.slice(-4)}` : '',
      hasToken: !!rest.bot.token,
      links: Object.keys(rest.bot.links).length,
      headerSecret: undefined,
    },
    warp: { ...rest.warp, accounts: rest.warp.accounts.map((a) => ({ v4: a.v4, v6: a.v6, createdAt: a.createdAt })) },
    fragmentPresets: FRAGMENT_PRESETS,
    fragmentLabels: FRAGMENT_LABELS,
  };
}

function isSecure(req: Request) {
  return new URL(req.url).protocol === 'https:';
}

function err(code: string, status = 400) {
  return json({ ok: false, error: code }, status);
}

async function authed(ctx: ApiCtx, s: Settings): Promise<string | null> {
  const tok = getCookie(ctx.req, SESSION_COOKIE);
  return (await verifySession(s, tok)) ? tok : null;
}

export async function handleApi(ctx: ApiCtx, sub: string): Promise<Response> {
  const { req, store } = ctx;
  const method = req.method.toUpperCase();
  const origin = new URL(req.url).origin;
  let s = await store.settings(true);

  // ---------- public ----------
  if (sub === 'state' && method === 'GET') {
    const tok = await authed(ctx, s);
    return json({
      ok: true,
      setupDone: s.setupDone,
      authed: !!tok,
      csrf: tok ? await csrfFor(s, tok) : null,
      lang: s.lang,
      version: VERSION,
      needsSetupKey: !s.setupDone && !!ctx.env.SETUP_KEY,
      links: LINKS,
    });
  }

  if (method !== 'GET' && !sameOrigin(req)) return err('bad_origin', 403);

  if (sub === 'setup' && method === 'POST') {
    if (s.setupDone) return err('already_setup', 409);
    const body = await readJSON<{ password?: string; setupKey?: string; lang?: string }>(req);
    if (!body?.password || body.password.length < 8 || body.password.length > 256) return err('weak_password');
    if (ctx.env.SETUP_KEY && !safeEqual(body.setupKey || '', ctx.env.SETUP_KEY)) return err('bad_setup_key', 403);
    s.adminHash = await hashPassword(body.password);
    s.setupDone = true;
    s.lang = body.lang === 'en' ? 'en' : 'fa';
    await store.saveSettings(s);
    // A ready-to-use default user so beginners can connect right away.
    const users = await store.users(true);
    if (!users.length) await store.saveUsers([newUser(s.lang === 'fa' ? 'من' : 'me')]);
    const tok = await issueSession(s);
    return json({ ok: true, csrf: await csrfFor(s, tok) }, 200, { 'set-cookie': sessionCookie(tok, ctx.panelPath, isSecure(req)) });
  }

  if (sub === 'login' && method === 'POST') {
    const ip = clientIP(req);
    if (!s.setupDone) return err('not_setup', 409);
    if (memLimited(ip) || (await store.counter(`login:${ip}`)) >= LOGIN_MAX_FAILS) return err('rate_limited', 429);
    const body = await readJSON<{ password?: string }>(req, 4096);
    const okPw = !!body?.password && (await verifyPassword(body.password, s.adminHash));
    if (!okPw) {
      memFail(ip);
      await store.bump(`login:${ip}`, LOGIN_WINDOW);
      return err('bad_password', 401);
    }
    memClear(ip);
    await store.clearCounter(`login:${ip}`);
    const tok = await issueSession(s);
    return json({ ok: true, csrf: await csrfFor(s, tok) }, 200, { 'set-cookie': sessionCookie(tok, ctx.panelPath, isSecure(req)) });
  }

  // ---------- authenticated ----------
  const tok = await authed(ctx, s);
  if (!tok) return err('unauthorized', 401);
  if (method !== 'GET' && !(await verifyCsrf(s, tok, req.headers.get('x-csrf-token')))) return err('bad_csrf', 403);

  const pub = publicOrigin(s, origin);
  const host = new URL(req.url).hostname;
  const parts = sub.split('/');

  if (sub === 'logout' && method === 'POST') return json({ ok: true }, 200, { 'set-cookie': clearCookie(ctx.panelPath, isSecure(req)) });
  if (sub === 'logout-all' && method === 'POST') {
    s.sessionVersion++;
    await store.saveSettings(s);
    return json({ ok: true }, 200, { 'set-cookie': clearCookie(ctx.panelPath, isSecure(req)) });
  }
  if (sub === 'password' && method === 'POST') {
    const b = await readJSON<{ current?: string; next?: string }>(req, 4096);
    if (!b?.current || !(await verifyPassword(b.current, s.adminHash))) return err('bad_password', 401);
    if (!b.next || b.next.length < 8) return err('weak_password');
    s.adminHash = await hashPassword(b.next);
    s.sessionVersion++;
    await store.saveSettings(s);
    const t2 = await issueSession(s);
    return json({ ok: true, csrf: await csrfFor(s, t2) }, 200, { 'set-cookie': sessionCookie(t2, ctx.panelPath, isSecure(req)) });
  }

  if (sub === 'dashboard' && method === 'GET') {
    const [summary, users, servers] = await Promise.all([statusSummary(store), store.users(), store.servers()]);
    const first = users[0];
    const warnings: string[] = [];
    if (!s.domains.length) warnings.push(host.endsWith('workers.dev') ? 'workers_dev_filtered' : 'no_custom_domain');
    if (!s.cleanIPs.length) warnings.push('no_clean_ips');
    if (!s.bot.token) warnings.push('bot_not_configured');
    return json({
      ok: true,
      summary,
      warnings,
      defaultUser: first ? userView(pub, first, await store.stats(first.id), s, servers, host) : null,
    });
  }

  // users
  if (parts[0] === 'users') {
    if (parts.length === 1 && method === 'GET') {
      const [users, servers] = await Promise.all([store.users(true), store.servers()]);
      const out = await Promise.all(users.map(async (u) => userView(pub, u, await store.stats(u.id), s, servers, host)));
      return json({ ok: true, users: out });
    }
    if (parts.length === 1 && method === 'POST') {
      const b = (await readJSON<Record<string, unknown>>(req, 8192)) || {};
      try {
        const u = await createUser(store, b);
        return json({ ok: true, user: userView(pub, u, await store.stats(u.id), s, await store.servers(), host) });
      } catch (e) {
        return err((e as Error).message);
      }
    }
    const id = parts[1];
    try {
      if (parts.length === 2 && method === 'PUT') {
        const b = (await readJSON<Record<string, unknown>>(req, 8192)) || {};
        const u = await updateUser(store, id, b);
        return json({ ok: true, user: u });
      }
      if (parts.length === 2 && method === 'DELETE') {
        await removeUser(store, id);
        return json({ ok: true });
      }
      if (parts[2] === 'renew' && method === 'POST') {
        const b = (await readJSON<{ days?: number; quotaGB?: number }>(req, 4096)) || {};
        const u = await renewUser(store, id, Number(b.days) || 30, b.quotaGB !== undefined ? Number(b.quotaGB) : undefined);
        return json({ ok: true, user: u });
      }
      if (parts[2] === 'reset' && method === 'POST') {
        await store.saveStats(id, { up: 0, down: 0, lastSeen: 0, ips: {} });
        return json({ ok: true });
      }
      if (parts[2] === 'rotate' && method === 'POST') {
        const u = await rotateUser(store, id);
        return json({ ok: true, user: u });
      }
    } catch (e) {
      return err((e as Error).message, (e as Error).message === 'not_found' ? 404 : 400);
    }
  }

  if (sub === 'settings' && method === 'GET') return json({ ok: true, settings: publicSettings(s) });
  if (sub === 'settings' && method === 'PUT') {
    const b = (await readJSON<Partial<Settings>>(req, 64 * 1024)) || {};
    s = applySettings(s, b);
    await store.saveSettings(s);
    return json({ ok: true, settings: publicSettings(s) });
  }

  // domains
  if (parts[0] === 'domains') {
    if (method === 'POST' && parts.length === 1) {
      const b = (await readJSON<{ host?: string; wildcard?: boolean }>(req, 4096)) || {};
      const hostIn = String(b.host || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      if (!HOST_RE.test(hostIn)) return err('bad_host');
      if (s.domains.some((d) => d.host === hostIn)) return err('exists', 409);
      s.domains.push({ host: hostIn, wildcard: !!b.wildcard, addedAt: Date.now() });
      await store.saveSettings(s);
      return json({ ok: true, domains: s.domains });
    }
    const d = s.domains.find((x) => x.host === decodeURIComponent(parts[1] || ''));
    if (!d) return err('not_found', 404);
    if (method === 'DELETE') {
      s.domains = s.domains.filter((x) => x !== d);
      await store.saveSettings(s);
      return json({ ok: true, domains: s.domains });
    }
    if (parts[2] === 'check' && method === 'POST') {
      d.lastCheck = await checkDomain(d.host, ctx.fetcher);
      await store.saveSettings(s);
      return json({ ok: true, domain: d });
    }
    if (parts[2] === 'primary' && method === 'POST') {
      s.domains = [d, ...s.domains.filter((x) => x !== d)];
      await store.saveSettings(s);
      return json({ ok: true, domains: s.domains });
    }
  }

  // clean IP scanner
  if (sub === 'scan' && method === 'GET') return json({ ok: true, scan: await store.scan(), cleanIPs: s.cleanIPs });
  if (sub === 'scan' && method === 'POST') {
    const b = (await readJSON<{ results?: { ip: string; ms: number }[]; apply?: number }>(req, 64 * 1024)) || {};
    const results = (b.results || [])
      .filter((r) => r && typeof r.ip === 'string' && IP_RE.test(r.ip) && Number.isFinite(r.ms))
      .map((r) => ({ ip: r.ip, ms: Math.round(r.ms) }))
      .sort((a, c) => a.ms - c.ms)
      .slice(0, 100);
    await store.saveScan({ at: Date.now(), results });
    // Every scan feeds the configs: the fastest IPs replace the clean list right away
    // (default 10), so the default subscription and every new user's configs use them.
    if (results.length && b.apply !== 0) {
      s.cleanIPs = results.slice(0, Math.min(20, Math.max(1, b.apply ?? 10))).map((r) => r.ip);
      await store.saveSettings(s);
    }
    return json({ ok: true, cleanIPs: s.cleanIPs });
  }

  // servers
  if (parts[0] === 'servers') {
    const servers = await store.servers(true);
    if (method === 'GET' && parts.length === 1) {
      return json({ ok: true, servers: servers.map((x) => ({ ...x, command: installCommand(pub, x) })) });
    }
    if (method === 'POST' && parts.length === 1) {
      const b = (await readJSON<{ name?: string; reality?: boolean; hysteria2?: boolean; sni?: string; port?: number; hy2Port?: number }>(req, 4096)) || {};
      const srv: OwnServer = {
        id: randomToken(8),
        name: String(b.name || `server${servers.length + 1}`).replace(/[^\p{L}\p{N}_.\- ]/gu, '').slice(0, 32) || 'server',
        token: randomToken(32, 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'),
        createdAt: Date.now(),
        status: 'pending',
        ip: '',
        links: [],
        options: {
          reality: b.reality !== false,
          hysteria2: !!b.hysteria2,
          sni: /^[a-z0-9.-]{3,100}$/i.test(b.sni || '') ? (b.sni as string) : 'www.speedtest.net',
          port: Number(b.port) || 443,
          hy2Port: Number(b.hy2Port) || 8443,
        },
      };
      servers.push(srv);
      await store.saveServers(servers);
      return json({ ok: true, server: { ...srv, command: installCommand(pub, srv) } });
    }
    if (method === 'DELETE' && parts[1]) {
      await store.saveServers(servers.filter((x) => x.id !== parts[1]));
      return json({ ok: true });
    }
  }

  if (sub === 'warp' && method === 'POST') {
    const b = (await readJSON<{ count?: number }>(req, 1024)) || {};
    const count = b.count === 2 ? 2 : 1;
    try {
      const accounts = [];
      for (let i = 0; i < count; i++) accounts.push(await registerWarp(ctx.fetcher));
      s.warp.accounts = accounts;
      s.warp.enabled = true;
      await store.saveSettings(s);
      return json({ ok: true, settings: publicSettings(s) });
    } catch (e) {
      return err(`warp_failed: ${(e as Error).message}`, 502);
    }
  }

  // bot
  if (sub === 'bot' && method === 'PUT') {
    const b =
      (await readJSON<{ token?: string; adminChatIds?: string; userMode?: boolean; channel?: string; supportUrl?: string; trial?: Partial<Settings['trial']> }>(req, 4096)) || {};
    if (typeof b.token === 'string' && b.token && !b.token.includes('…')) {
      if (!/^\d{5,}:[\w-]{30,}$/.test(b.token.trim())) return err('bad_token');
      s.bot.token = b.token.trim();
    }
    if (typeof b.adminChatIds === 'string') s.bot.adminChatIds = b.adminChatIds.split(/[\s,]+/).filter((x) => /^-?\d{3,20}$/.test(x)).slice(0, 10);
    if (typeof b.userMode === 'boolean') s.bot.userMode = b.userMode;
    if (typeof b.channel === 'string') {
      const ch = b.channel.trim();
      if (ch && !/^(@[A-Za-z0-9_]{4,64}|-100\d{5,20}|https:\/\/t\.me\/[A-Za-z0-9_]{4,64})$/.test(ch)) return err('bad_channel');
      s.bot.channel = ch;
    }
    if (typeof b.supportUrl === 'string') {
      const su = b.supportUrl.trim();
      if (su && !supportLink(su)) return err('bad_support_url');
      s.bot.supportUrl = su.slice(0, 200);
    }
    if (b.trial && typeof b.trial === 'object') s.trial = applyTrial(s.trial, b.trial);
    await store.saveSettings(s);
    return json({ ok: true, settings: publicSettings(s) });
  }
  if (sub === 'bot/trial' && method === 'GET') return json({ ok: true, trial: s.trial, stats: await trialStats(store) });
  if (sub === 'bot/webhook' && method === 'POST') {
    const token = ctx.env.BOT_TOKEN || s.bot.token;
    if (!token) return err('no_token');
    const tg = new Telegram(token, ctx.fetcher);
    try {
      const me = await tg.getMe();
      await tg.setWebhook(`${pub}/bot/${s.bot.secret}`, s.bot.headerSecret);
      await registerCommands(tg, s).catch(() => {});
      s.bot.webhookSetAt = Date.now();
      await store.saveSettings(s);
      return json({ ok: true, username: me.username, webhook: `${pub}/bot/${s.bot.secret.slice(0, 4)}…` });
    } catch (e) {
      return err(`telegram: ${(e as Error).message}`, 502);
    }
  }

  if (sub === 'backup' && method === 'GET') {
    return json(await buildBackup(store), 200, { 'content-disposition': `attachment; filename="maximus-backup-${new Date().toISOString().slice(0, 10)}.json"` });
  }
  if (sub === 'restore' && method === 'POST') {
    const b = await readJSON<unknown>(req, 20 * 1024 * 1024);
    try {
      return json({ ok: true, ...(await restoreBackup(store, b)) });
    } catch (e) {
      return err((e as Error).message);
    }
  }

  if (sub === 'update' && method === 'GET') return json({ ok: true, ...(await checkUpdate(ctx.fetcher)) });

  return err('not_found', 404);
}

export function applyTrial(cur: Settings['trial'], b: Partial<Settings['trial']>): Settings['trial'] {
  const out = { ...cur };
  const num = (v: unknown, min: number, max: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : undefined;
  };
  if (typeof b.enabled === 'boolean') out.enabled = b.enabled;
  const q = num(b.quotaGB, 0.05, 1000);
  if (q !== undefined) out.quotaGB = Math.round(q * 100) / 100;
  const hrs = num(b.hours, 1, 168);
  if (hrs !== undefined) out.hours = Math.round(hrs);
  const dl = num(b.deviceLimit, 0, 10);
  if (dl !== undefined) out.deviceLimit = Math.round(dl);
  const cap = num(b.dailyCap, 0, 100_000);
  if (cap !== undefined) out.dailyCap = Math.round(cap);
  return out;
}

function applySettings(s: Settings, b: Partial<Settings>): Settings {
  const out = structuredClone(s);
  const strList = (v: unknown, re: RegExp, max: number) =>
    Array.isArray(v) ? v.map((x) => String(x).trim()).filter((x) => re.test(x)).slice(0, max) : undefined;
  if (b.lang === 'fa' || b.lang === 'en') out.lang = b.lang;
  // Relays: host, host:port, [v6]:port, or txt:<name> (relay list kept in a DNS TXT record).
  const pips = strList(b.proxyIPs, /^[\w.\-\[\]:]{3,100}$/, 20);
  if (pips) out.proxyIPs = pips;
  const ips = strList(b.cleanIPs, /^[\w.\-:]{3,100}$/, 50);
  if (ips) out.cleanIPs = ips;
  if (b.nat64) out.nat64 = { enabled: !!b.nat64.enabled, prefix: /^[0-9a-f:]{2,40}(\/96)?$/i.test(b.nat64.prefix || '') ? b.nat64.prefix : out.nat64.prefix };
  if (typeof b.dohURL === 'string' && /^https:\/\/[\w.\-:/]+$/.test(b.dohURL)) out.dohURL = b.dohURL;
  if (b.fragment) {
    const p = b.fragment.preset;
    if (p && (p === 'off' || p === 'custom' || isNamedFragment(p))) out.fragment.preset = p;
    const c = b.fragment.custom;
    if (c) {
      const rng = /^\d{1,4}(-\d{1,4})?$/;
      if (/^(tlshello|\d{1,2}-\d{1,2})$/.test(c.packets || '')) out.fragment.custom.packets = c.packets;
      if (rng.test(c.length || '')) out.fragment.custom.length = c.length;
      if (rng.test(c.interval || '')) out.fragment.custom.interval = c.interval;
    }
  }
  const ports = (v: unknown, allowed: number[]) => (Array.isArray(v) ? v.map(Number).filter((p) => allowed.includes(p)) : undefined);
  const tp = ports(b.tlsPorts, [443, 8443, 2053, 2083, 2087, 2096]);
  if (tp && tp.length) out.tlsPorts = tp;
  const hp = ports(b.httpPorts, [80, 8080, 8880, 2052, 2082, 2086, 2095]);
  if (hp && hp.length) out.httpPorts = hp;
  if (typeof b.enableNonTLS === 'boolean') out.enableNonTLS = b.enableNonTLS;
  if (typeof b.fingerprint === 'string' && /^(chrome|firefox|safari|ios|android|edge|random|randomized)$/.test(b.fingerprint)) out.fingerprint = b.fingerprint;
  if (b.ech) {
    out.ech.enabled = !!b.ech.enabled;
    if (b.ech.configDomain && HOST_RE.test(b.ech.configDomain)) out.ech.configDomain = b.ech.configDomain;
    if (b.ech.doh && /^https:\/\/[\w.\-:/]+$/.test(b.ech.doh)) out.ech.doh = b.ech.doh;
  }
  if (b.warp) {
    out.warp.enabled = !!b.warp.enabled && out.warp.accounts.length > 0;
    if (b.warp.endpoint && /^[\w.\-\[\]:]+:\d{1,5}$/.test(b.warp.endpoint)) out.warp.endpoint = b.warp.endpoint;
  }
  if (b.chain) out.chain.enabled = !!b.chain.enabled;
  if (typeof b.portMatrix === 'boolean') out.portMatrix = b.portMatrix;
  if (b.routing && typeof b.routing === 'object') {
    if (typeof b.routing.iranDirect === 'boolean') out.routing.iranDirect = b.routing.iranDirect;
    if (typeof b.routing.blockAds === 'boolean') out.routing.blockAds = b.routing.blockAds;
  }
  if (b.maxProfiles !== undefined) out.maxProfiles = Math.min(40, Math.max(3, Number(b.maxProfiles) || 12));
  if (b.subUpdateHours !== undefined) out.subUpdateHours = Math.min(48, Math.max(1, Number(b.subUpdateHours) || 6));
  return out;
}

async function checkDomain(hostName: string, fetcher: typeof fetch = fetch) {
  try {
    const res = await fetcher(`https://${hostName}/__mx/ping`, { headers: { 'user-agent': 'Maximus-Check' } });
    const t = await res.text();
    const ok = res.ok && t.includes('maximus');
    return { ok, at: Date.now(), detail: ok ? 'routes to this worker' : `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, at: Date.now(), detail: (e as Error).message.slice(0, 120) };
  }
}

let updateCache: { at: number; data: Record<string, unknown> } | null = null;

export function newerVersion(latest: string, current: string): boolean {
  const a = latest.replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
  const b = current.replace(/^v/i, '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) > (b[i] ?? 0)) return true;
    if ((a[i] ?? 0) < (b[i] ?? 0)) return false;
  }
  return false;
}

async function checkUpdate(fetcher: typeof fetch = fetch) {
  if (updateCache && Date.now() - updateCache.at < 3600_000) return updateCache.data;
  try {
    const res = await fetcher(LINKS.releasesApi, { headers: { 'user-agent': `Maximus-Panel/${VERSION}`, accept: 'application/vnd.github+json' } });
    let j: { tag_name?: string; html_url?: string } = {};
    if (res.ok) j = (await res.json()) as typeof j;
    else {
      // The anonymous API limit is shared by every Worker on the same egress IPs (403 live),
      // so fall back to the releases/latest redirect, which is not rate limited the same way.
      const r2 = await fetcher(`${LINKS.github}/releases/latest`, { redirect: 'manual', headers: { 'user-agent': `Maximus-Panel/${VERSION}` } });
      const loc = r2.headers.get('location') || '';
      const m = loc.match(/\/releases\/tag\/([^/?#]+)/);
      if (!m) {
        // Redirect to /releases means the repo has no release yet: not an error.
        if (r2.status >= 300 && r2.status < 400 && /\/releases\/?$/.test(loc)) return { current: VERSION, latest: null, available: false, url: `${LINKS.github}/releases` };
        return { current: VERSION, latest: null, available: false, error: `HTTP ${res.status}` };
      }
      j = { tag_name: decodeURIComponent(m[1]), html_url: loc };
    }
    const latest = j.tag_name || '';
    const data = { current: VERSION, latest, available: !!latest && newerVersion(latest, VERSION), url: j.html_url || `${LINKS.github}/releases` };
    updateCache = { at: Date.now(), data };
    return data;
  } catch (e) {
    return { current: VERSION, latest: null, available: false, error: (e as Error).message };
  }
}

export type { User };
