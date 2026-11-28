// /sub/<token> endpoint: picks the format by ?format= or by the client's User-Agent.
// Copyright (c) 2026 DrFXAi. All rights reserved.
import type { Store } from '../store.ts';
import { buildProfiles, type Profile } from './profiles.ts';
import { base64Sub, linksList } from './links.ts';
import { xrayConfigs } from './xray.ts';
import { singboxConfig } from './singbox.ts';
import { clashConfig } from './clash.ts';
import { evaluateAccess } from '../core/accounting.ts';
import { SECURITY_HEADERS, text } from '../util/http.ts';
import { utf8b64 } from '../util/bytes.ts';
import type { User, Settings, OwnServer, UserStats } from '../types.ts';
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

export function renderSub(profiles: Profile[], format: SubFormat, title: string): { body: string; type: string } {
  switch (format) {
    case 'xray':
      return { body: JSON.stringify(xrayConfigs(profiles, title), null, 2), type: 'application/json; charset=utf-8' };
    case 'singbox':
      return { body: JSON.stringify(singboxConfig(profiles), null, 2), type: 'application/json; charset=utf-8' };
    case 'singbox-legacy':
      return { body: JSON.stringify(singboxConfig(profiles, { legacy: true }), null, 2), type: 'application/json; charset=utf-8' };
    case 'clash':
      return { body: clashConfig(profiles), type: 'text/yaml; charset=utf-8' };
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

export function subscriptionFor(user: User, settings: Settings, servers: OwnServer[], host: string): Profile[] {
  return buildProfiles({ user, settings, servers, requestHost: host });
}

export async function handleSub(req: Request, store: Store, token: string): Promise<Response> {
  const users = await store.users();
  const user = users.find((u) => u.subToken === token);
  if (!user) return text('Not found', 404);
  const [settings, servers, stats] = await Promise.all([store.settings(), store.servers(), store.stats(user.id)]);
  const url = new URL(req.url);
  const format = detectFormat(req.headers.get('user-agent') || '', url.searchParams.get('format'));
  const title = `Maximus · ${user.name}`;
  const denial = evaluateAccess(user, stats, '__sub__');
  let profiles = subscriptionFor(user, settings, servers, url.hostname);
  if (denial && denial !== 'devices') {
    // Keep the client's profile list informative instead of silently empty.
    profiles = profiles.slice(0, 1).map((p) => ({ ...p, tag: `⛔ ${denial === 'expired' ? 'Expired · منقضی شده' : denial === 'quota' ? 'Quota used · حجم تمام شده' : 'Disabled · غیرفعال'}` })) as Profile[];
  }
  const { body, type } = renderSub(profiles, format, title);
  return new Response(body, {
    headers: {
      'content-type': type,
      'cache-control': 'no-store',
      'subscription-userinfo': userInfoHeader(user, stats),
      'profile-title': `base64:${utf8b64(title)}`,
      'profile-update-interval': String(settings.subUpdateHours || 6),
      'support-url': LINKS.telegram,
      'profile-web-page-url': LINKS.github,
      'content-disposition': `inline; filename="maximus-${user.name.replace(/[^\w.-]/g, '_')}.${format === 'clash' ? 'yaml' : format.startsWith('singbox') || format === 'xray' ? 'json' : 'txt'}"`,
      ...SECURITY_HEADERS,
    },
  });
}
