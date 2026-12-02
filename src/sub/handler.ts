// /sub/<token> endpoint: picks the format by ?format= or by the client's User-Agent.
// Copyright (c) 2026 DrFXAi. All rights reserved.
import type { Store } from '../store.ts';
import { buildProfiles, isNamedFragment, seededRand, type Profile } from './profiles.ts';
import { base64Sub, linksList } from './links.ts';
import { xrayConfigs } from './xray.ts';
import { singboxConfig } from './singbox.ts';
import { clashConfig } from './clash.ts';
import { evaluateAccess } from '../core/accounting.ts';
import { SECURITY_HEADERS, text } from '../util/http.ts';
import { utf8b64 } from '../util/bytes.ts';
import type { User, Settings, OwnServer, UserStats, RoutingSettings } from '../types.ts';
import { LINKS } from '../brand.ts';

export type SubFormat = 'base64' | 'raw' | 'xray' | 'singbox' | 'singbox-legacy' | 'clash';

export function detectFormat(ua: string, explicit: string | null): SubFormat {
  const f = (explicit || '').toLowerCase();
  if (['base64', 'raw', 'xray', 'singbox', 'singbox-legacy', 'clash'].includes(f)) return f as SubFormat;
  if (f === 'sing-box' || f === 'sb') return 'singbox';
  if (f === 'v2ray' || f === 'json') return 'xray';
  const u = ua.toLowerCase();
  if (/clash|mihomo|stash|flclash|verge/.test(u)) return 'clash';
  // Hiddify and NekoBox build their own core config from share links, and their bundled
  // sing-box version is not in the UA, so a full sing-box JSON could hit the wrong schema.
  if (/hiddify|nekobox|nekoray/.test(u)) return 'base64';
  if (/sing-box|singbox|karing|\bsf[aim]\//.test(u)) {
    // sing-box < 1.12 rejects the new DNS server format; serve the legacy variant.
    const m = u.match(/sing-box[ /]v?(\d+)\.(\d+)/) || u.match(/\bsf[aim]\/v?(\d+)\.(\d+)/);
    if (m && (parseInt(m[1], 10) === 1 && parseInt(m[2], 10) < 12)) return 'singbox-legacy';
    return 'singbox';
  }
  return 'base64';
}

export interface RenderOptions {
  routing?: RoutingSettings;
  /** Pretty-print JSON (?pretty=1); default is minified, which is several times smaller. */
  pretty?: boolean;
}

export function renderSub(profiles: Profile[], format: SubFormat, title: string, o: RenderOptions = {}): { body: string; type: string } {
  const j = (v: unknown) => (o.pretty ? JSON.stringify(v, null, 2) : JSON.stringify(v));
  switch (format) {
    case 'xray':
      return { body: j(xrayConfigs(profiles, title, o.routing)), type: 'application/json; charset=utf-8' };
    case 'singbox':
      return { body: j(singboxConfig(profiles, { routing: o.routing })), type: 'application/json; charset=utf-8' };
    case 'singbox-legacy':
      return { body: j(singboxConfig(profiles, { legacy: true, routing: o.routing })), type: 'application/json; charset=utf-8' };
    case 'clash':
      return { body: clashConfig(profiles, o.routing), type: 'text/yaml; charset=utf-8' };
    case 'raw':
      return { body: linksList(profiles).join('\n'), type: 'text/plain; charset=utf-8' };
    default:
      return { body: base64Sub(profiles), type: 'text/plain; charset=utf-8' };
  }
}

export function userInfoHeader(user: User, stats: UserStats): string {
  const total = user.quotaBytes || 0;
  const exp = user.expireAt ? Math.floor(user.expireAt / 1000) : 0;
  return `upload=${Math.round(stats.up)}; download=${Math.round(stats.down)}; total=${total}; expire=${exp}`;
}

export function subscriptionFor(user: User, settings: Settings, servers: OwnServer[], host: string, extra: { rand?: () => string; fragment?: string | null } = {}): Profile[] {
  return buildProfiles({ user, settings, servers, requestHost: host, ...extra });
}

/** Strong-enough content tag: SHA-256 of everything the client sees (body + userinfo). */
export async function etagOf(...parts: string[]): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('\u0000')));
  return `W/"${[...new Uint8Array(d).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('')}"`;
}

export function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const strip = (x: string) => x.trim().replace(/^W\//, '');
  return ifNoneMatch.split(',').some((x) => x.trim() === '*' || strip(x) === strip(etag));
}

/**
 * Seed for the random WS paths / wildcard SNIs: fixed within one update window, so the body
 * (and its ETag) stays the same between refreshes and only rotates once per window.
 */
export function subSeed(user: User, settings: Settings, format: string, frag: string, now = Date.now()): string {
  const win = Math.max(1, settings.subUpdateHours || 6) * 3_600_000;
  return `${user.subToken}|${format}|${frag}|${Math.floor(now / win)}`;
}

export async function handleSub(req: Request, store: Store, token: string): Promise<Response> {
  const users = await store.users();
  const user = users.find((u) => u.subToken === token);
  if (!user) return text('Not found', 404);
  const [settings, servers, stats] = await Promise.all([store.settings(), store.servers(), store.stats(user.id)]);
  const url = new URL(req.url);
  const format = detectFormat(req.headers.get('user-agent') || '', url.searchParams.get('format'));
  const fq = (url.searchParams.get('frag') || '').toLowerCase();
  const frag = fq === 'off' || isNamedFragment(fq) ? fq : '';
  const title = `Maximus · ${user.name}`;
  const denial = evaluateAccess(user, stats, '__sub__');
  let profiles = subscriptionFor(user, settings, servers, url.hostname, { rand: seededRand(subSeed(user, settings, format, frag)), fragment: frag || null });
  if (denial && denial !== 'devices') {
    // Keep the client's profile list informative instead of silently empty.
    profiles = profiles.slice(0, 1).map((p) => ({ ...p, tag: `⛔ ${denial === 'expired' ? 'Expired · منقضی شده' : denial === 'quota' ? 'Quota used · حجم تمام شده' : 'Disabled · غیرفعال'}` })) as Profile[];
  }
  const { body, type } = renderSub(profiles, format, title, { routing: settings.routing, pretty: url.searchParams.get('pretty') === '1' });
  const info = userInfoHeader(user, stats);
  const etag = await etagOf(body, info, type);
  const common: Record<string, string> = {
    etag,
    // Clients may keep a copy but must revalidate; a 304 costs no body bytes.
    'cache-control': 'private, no-cache',
    vary: 'User-Agent, Accept-Encoding',
    'subscription-userinfo': info,
    'profile-update-interval': String(settings.subUpdateHours || 6),
  };
  if (etagMatches(req.headers.get('if-none-match'), etag)) return new Response(null, { status: 304, headers: { ...common, ...SECURITY_HEADERS } });
  return new Response(req.method === 'HEAD' ? null : body, {
    headers: {
      'content-type': type,
      ...common,
      'profile-title': `base64:${utf8b64(title)}`,
      'support-url': LINKS.telegram,
      'profile-web-page-url': LINKS.github,
      'content-disposition': `inline; filename="maximus-${user.name.replace(/[^\w.-]/g, '_')}.${format === 'clash' ? 'yaml' : format.startsWith('singbox') || format === 'xray' ? 'json' : 'txt'}"`,
      ...SECURITY_HEADERS,
    },
  });
}
