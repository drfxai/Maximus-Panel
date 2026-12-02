// Maximus Panel — Cloudflare Worker entry point.
// Copyright (c) 2026 DrFXAi. All rights reserved.
import { connect } from 'cloudflare:sockets';
import type { Env } from './types.ts';
import { storeFor } from './store.ts';
import { decodeEarlyData, runTunnel, type SocketLike, type WSLike } from './core/tunnel.ts';
import { account, checkAccess, flush } from './core/accounting.ts';
import { handleSub } from './sub/handler.ts';
import { handleApi } from './panel/api.ts';
import { installScript, validLinks } from './panel/servers.ts';
import { drainBroadcast, handleUpdate, verifyWebhook } from './bot/bot.ts';
import { cleanupTrials } from './bot/trial.ts';
import { Telegram } from './bot/telegram.ts';
import { asset, clientIP, html, json, text, SECURITY_HEADERS } from './util/http.ts';
import { safeEqual } from './util/bytes.ts';
import { panelHtml, APP_JS, APP_CSS, FAVICON, DECOY_HTML, fontBytes, imageAsset } from './ui/pages.ts';
import type { TgUpdate } from './bot/telegram.ts';
import { publicOrigin } from './panel/service.ts';

function panelPathOf(env: Env): string {
  const p = (env.PANEL_PATH || '/panel').trim();
  const norm = '/' + p.replace(/^\/+|\/+$/g, '');
  return norm === '/' ? '/panel' : norm;
}

async function tunnel(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const store = storeFor(env);
  const settings = await store.settings();
  const ip = clientIP(req);
  const url = new URL(req.url);
  // Optional per-connection relay override: path ...?pip=host[:port]
  const pip = url.searchParams.get('pip');
  const proxyIPs = pip && /^[\w.\-\[\]:]{3,100}$/.test(pip) ? [pip] : settings.proxyIPs.length ? settings.proxyIPs : (env.PROXYIP || '').split(',').map((x) => x.trim()).filter(Boolean);
  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  server.accept();
  const early = decodeEarlyData(req.headers.get('sec-websocket-protocol'));
  runTunnel(server as unknown as WSLike, early, {
    dial: (a) => connect(a) as unknown as SocketLike,
    resolveUser: async (cred) => (await store.credentialIndex()).get(cred) ?? null,
    checkAccess: (u) => checkAccess(store, u, ip),
    onTraffic: (u, up, down) => account(u.id, up, down, ip),
    onEnd: (u) => ctx.waitUntil(flush(store, u.id)),
    dohURL: settings.dohURL,
    proxyIPs,
    nat64: settings.nat64,
    // Set the DEBUG var to "1" to see per-connection route decisions in `wrangler tail`.
    allowPrivate: env.ALLOW_PRIVATE_TARGETS === '1',
    log: env.DEBUG === '1' ? (m) => console.log(`mx ${m}`) : undefined,
  }).catch(() => {});
  // Echo the subprotocol carrying early data: strict WebSocket clients fail the handshake
  // otherwise; Xray/sing-box ignore it.
  const proto = req.headers.get('sec-websocket-protocol');
  const headers: HeadersInit = early && proto ? { 'sec-websocket-protocol': proto.split(',')[0].trim() } : {};
  return new Response(null, { status: 101, webSocket: client, headers });
}

/** Cron (wrangler.toml [triggers]): removes expired trial accounts, sends queued broadcasts. */
export async function scheduled(env: Env): Promise<{ removed: number; broadcastLeft: number | null }> {
  if (!env.KV) return { removed: 0, broadcastLeft: null };
  const store = storeFor(env);
  const removed = await cleanupTrials(store);
  const settings = await store.settings();
  const token = env.BOT_TOKEN || settings.bot.token;
  let left: number | null = null;
  if (token) {
    const q = await drainBroadcast(store, new Telegram(token)).catch(() => null);
    left = q ? q.ids.length : null;
  }
  return { removed, broadcastLeft: left };
}

export default {
  async scheduled(_ev: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(scheduled(env).then(() => undefined, (e) => console.error('maximus cron', (e as Error).message)));
  },

  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      const url = new URL(req.url);
      const path = url.pathname;
      const panelPath = panelPathOf(env);
      const isPanel = path === panelPath || path.startsWith(panelPath + '/');

      if (!env.KV) return text('Maximus: KV binding "KV" is missing. See README step 2.', 500);

      if (req.headers.get('upgrade')?.toLowerCase() === 'websocket' && !isPanel) return tunnel(req, env, ctx);

      if (path === '/__mx/ping') return text('maximus ok');

      if (isPanel) {
        const rest = path.slice(panelPath.length);
        if (rest === '' || rest === '/') return html(panelHtml(panelPath));
        if (rest === '/app.js') return asset(APP_JS, 'application/javascript; charset=utf-8');
        if (rest === '/app.css') return asset(APP_CSS, 'text/css; charset=utf-8');
        if (rest === '/favicon.svg') return asset(FAVICON, 'image/svg+xml');
        if (rest === '/favicon.png' || rest === '/apple-touch-icon.png' || rest.startsWith('/img/')) {
          const img = imageAsset(rest.replace(/^\/(img\/)?/, ''));
          if (!img) return text('Not found', 404);
          return new Response(img.bytes, {
            headers: { 'content-type': img.type, 'cache-control': 'public, max-age=604800, immutable', ...SECURITY_HEADERS },
          });
        }
        if (rest === '/fonts/vazirmatn.woff2' || rest === '/fonts/cinzel.woff2') {
          const f = fontBytes();
          return new Response(rest.includes('vazir') ? f.vazir : f.cinzel, {
            headers: { 'content-type': 'font/woff2', 'cache-control': 'public, max-age=604800, immutable', ...SECURITY_HEADERS },
          });
        }
        if (rest.startsWith('/api/')) {
          return handleApi({ req, env, store: storeFor(env), panelPath }, rest.slice(5).replace(/\/+$/, ''));
        }
        return text('Not found', 404);
      }

      if (path.startsWith('/sub/')) {
        const token = path.slice(5).replace(/\/+$/, '');
        if (!/^[A-Za-z0-9]{10,64}$/.test(token)) return text('Not found', 404);
        return handleSub(req, storeFor(env), token);
      }

      if (path.startsWith('/bot/') && req.method === 'POST') {
        const store = storeFor(env);
        const settings = await store.settings(true);
        const secret = path.slice(5);
        if (!verifyWebhook(settings, secret, req.headers.get('x-telegram-bot-api-secret-token'))) return text('Forbidden', 403);
        const token = env.BOT_TOKEN || settings.bot.token;
        if (!token) return json({ ok: true });
        const update = (await req.json().catch(() => null)) as TgUpdate | null;
        if (update) {
          const origin = publicOrigin(settings, url.origin);
          // Reply 200 fast; Telegram retries slow webhooks.
          ctx.waitUntil(handleUpdate(update, { store, settings, token, origin }).catch(() => 'error'));
        }
        return json({ ok: true });
      }

      if (path.startsWith('/install/') && req.method === 'GET') {
        const token = path.slice(9);
        const store = storeFor(env);
        const srv = (await store.servers(true)).find((x) => safeEqual(x.token, token));
        if (!srv) return text('Not found', 404);
        const settings = await store.settings();
        return new Response(installScript(publicOrigin(settings, url.origin), srv), {
          headers: { 'content-type': 'text/x-shellscript; charset=utf-8', 'cache-control': 'no-store', ...SECURITY_HEADERS },
        });
      }

      if (path === '/srv/callback' && req.method === 'POST') {
        const auth = req.headers.get('authorization') || '';
        const token = auth.replace(/^Bearer\s+/i, '');
        const store = storeFor(env);
        const servers = await store.servers(true);
        const srv = servers.find((x) => token && safeEqual(x.token, token));
        if (!srv) return json({ ok: false }, 403);
        const body = (await req.json().catch(() => null)) as { ip?: string; links?: unknown } | null;
        const links = validLinks(body?.links);
        if (!links.length) return json({ ok: false, error: 'no_links' }, 400);
        srv.links = links;
        srv.ip = String(body?.ip || '').slice(0, 45);
        srv.status = 'online';
        srv.lastCallback = Date.now();
        await store.saveServers(servers);
        return json({ ok: true });
      }

      const decoyHeaders = { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", ...SECURITY_HEADERS };
      if (path === '/' || path === '/index.html') return new Response(DECOY_HTML, { headers: decoyHeaders });
      return new Response(DECOY_HTML, { status: 404, headers: decoyHeaders });
    } catch (e) {
      console.error('maximus', (e as Error).stack || e);
      return text('Internal error', 500);
    }
  },
};
