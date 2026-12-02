// "Always connected" strategy: turns one user + panel settings into an ordered list of
// endpoint profiles, most censorship-resilient first. Emitters (links/xray/sing-box/clash)
// render the same list so every client sees the same fallback order.
// Copyright (c) 2026 DrFXAi. All rights reserved.
import type { FragmentPreset, FragmentSpec, OwnServer, Settings, User, WarpAccount } from '../types.ts';
import { randomToken } from '../util/bytes.ts';

// Measured live (Xray 26.11, chrome fingerprint, ~1.8 KB ClientHello with the post-quantum
// key share): the old 10-20 ms intervals added ~2 s to every new connection. These keep the
// SNI split across small records but cost ~0.1-0.3 s.
//
// Operator presets are starting points for the main Iranian networks, not measurements of
// any one region: DPI behaviour differs by city and changes over time, so admins should
// switch preset (or use custom) when a network stops connecting. A subscription can also
// pick one per fetch with ?frag=<preset> (e.g. one sub link for MCI users, one for Irancell).
export type NamedFragment = Exclude<FragmentPreset, 'off' | 'custom'>;
export const FRAGMENT_PRESETS: Record<NamedFragment, FragmentSpec> = {
  light: { packets: 'tlshello', length: '100-200', interval: '1-3' },
  balanced: { packets: 'tlshello', length: '10-20', interval: '1-3' },
  strong: { packets: '1-3', length: '1-5', interval: '1-2' },
  /** Hamrah-e Aval (MCI) mobile. */
  mci: { packets: 'tlshello', length: '50-100', interval: '1-5' },
  /** Irancell (MTN) mobile. */
  irancell: { packets: 'tlshello', length: '10-30', interval: '2-5' },
  /** TCI / Mokhaberat fixed lines (ADSL/VDSL/FTTH). */
  tci: { packets: 'tlshello', length: '20-50', interval: '1-3' },
  /** Rightel mobile. */
  rightel: { packets: 'tlshello', length: '30-60', interval: '2-4' },
  /** Lowest added latency; for gaming / calls on lightly filtered links. */
  gaming: { packets: 'tlshello', length: '100-200', interval: '0-1' },
};

export const FRAGMENT_LABELS: Record<NamedFragment, { fa: string; en: string }> = {
  light: { fa: 'سبک', en: 'Light' },
  balanced: { fa: 'متعادل', en: 'Balanced' },
  strong: { fa: 'قوی', en: 'Strong' },
  mci: { fa: 'همراه اول', en: 'MCI (Hamrah-e Aval)' },
  irancell: { fa: 'ایرانسل', en: 'Irancell' },
  tci: { fa: 'مخابرات', en: 'TCI (fixed line)' },
  rightel: { fa: 'رایتل', en: 'Rightel' },
  gaming: { fa: 'گیمینگ (کم‌تأخیر)', en: 'Gaming (low latency)' },
};

export function isNamedFragment(p: string): p is NamedFragment {
  return Object.prototype.hasOwnProperty.call(FRAGMENT_PRESETS, p);
}

export function fragmentFor(s: Settings, override?: string | null): FragmentSpec | undefined {
  if (override === 'off') return undefined;
  if (override && isNamedFragment(override)) return FRAGMENT_PRESETS[override];
  const p = s.fragment.preset;
  if (p === 'off') return undefined;
  if (p === 'custom') return s.fragment.custom;
  return FRAGMENT_PRESETS[p] ?? FRAGMENT_PRESETS.balanced;
}

/** Deterministic token source: same seed -> same paths/SNIs, so a sub body can carry an ETag. */
export function seededRand(seed: string, len = 6): () => string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0;
  let a = h || 1;
  const next = () => {
    // mulberry32
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const alpha = 'abcdefghijkmnopqrstuvwxyz23456789';
  return () => {
    let s = '';
    for (let i = 0; i < len; i++) s += alpha[Math.floor(next() * alpha.length)];
    return s;
  };
}

export interface CdnProfile {
  kind: 'cdn';
  tag: string;
  proto: 'vless' | 'trojan';
  address: string;
  port: number;
  tls: boolean;
  sni: string;
  host: string;
  /** Path without the ed query; emitters add early-data their own way. */
  path: string;
  fp: string;
  fragment?: FragmentSpec;
  ech?: { configDomain: string; doh: string };
  secret: string; // uuid or trojan password
}

export interface RealityInfo {
  type: 'reality';
  uuid: string;
  server: string;
  port: number;
  sni: string;
  pbk: string;
  sid: string;
  fp: string;
  flow: string;
}
export interface Hy2Info {
  type: 'hy2';
  password: string;
  server: string;
  port: number;
  sni: string;
  insecure: boolean;
  obfs?: string;
  obfsPassword?: string;
}
export type OwnInfo = RealityInfo | Hy2Info;

export interface OwnProfile {
  kind: 'own';
  tag: string;
  link: string;
  info: OwnInfo;
}
export interface ChainProfile {
  kind: 'chain';
  tag: string;
  info: RealityInfo;
  via: CdnProfile;
}
export interface WarpProfile {
  kind: 'warp';
  tag: string;
  account: WarpAccount;
  endpoint: string;
  /** For WARP-on-WARP: the entry hop. */
  entry?: { tag: string; account: WarpAccount };
}
export type Profile = CdnProfile | OwnProfile | ChainProfile | WarpProfile;

export function parseOwnLink(link: string): OwnInfo | null {
  try {
    const u = new URL(link);
    const host = u.hostname.replace(/^\[|\]$/g, '');
    const port = parseInt(u.port || '443', 10);
    const q = u.searchParams;
    if (u.protocol === 'vless:' && q.get('security') === 'reality') {
      return {
        type: 'reality',
        uuid: decodeURIComponent(u.username),
        server: host,
        port,
        sni: q.get('sni') || '',
        pbk: q.get('pbk') || '',
        sid: q.get('sid') || '',
        fp: q.get('fp') || 'chrome',
        flow: q.get('flow') || 'xtls-rprx-vision',
      };
    }
    if (u.protocol === 'hysteria2:' || u.protocol === 'hy2:') {
      return {
        type: 'hy2',
        password: decodeURIComponent(u.username),
        server: host,
        port,
        sni: q.get('sni') || '',
        insecure: q.get('insecure') === '1',
        obfs: q.get('obfs') || undefined,
        obfsPassword: q.get('obfs-password') || undefined,
      };
    }
  } catch {
    /* ignore malformed */
  }
  return null;
}

export interface BuildContext {
  user: User;
  settings: Settings;
  servers: OwnServer[];
  /** Host the request arrived on (workers.dev or custom domain). */
  requestHost: string;
  rand?: () => string;
  /** Per-fetch fragment preset (?frag=mci), overriding the panel default. */
  fragment?: string | null;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Fallback "clean" addresses used until the scanner has picked IPs for this network:
 * busy Cloudflare-hosted names that are rarely filtered, so configs never dial the
 * (filtered) workers.dev name directly by default.
 */
export const DEFAULT_CLEAN = ['www.speedtest.net', 'icook.hk', 'www.digitalocean.com'];

export function buildProfiles(ctx: BuildContext): Profile[] {
  const { user, settings: s } = ctx;
  const rand = ctx.rand ?? (() => randomToken(6));
  const out: Profile[] = [];
  let n = 0;
  const tagOf = (label: string) => `MX-${pad(++n)} ${label}`;
  const frag = fragmentFor(s, ctx.fragment);

  const domains = s.domains.length ? s.domains : [{ host: ctx.requestHost, wildcard: false, addedAt: 0 }];
  let di = 0;
  const nextDomain = () => domains[di++ % domains.length];
  const sniFor = (d: { host: string; wildcard: boolean }) => (d.wildcard ? `${rand()}.${d.host}` : d.host);
  const clean = s.cleanIPs.filter(Boolean).length ? s.cleanIPs.filter(Boolean) : DEFAULT_CLEAN;
  let ci = 0;
  const nextAddr = (fallback: string) => (clean.length ? clean[ci++ % clean.length] : fallback);
  const tlsPorts = s.tlsPorts.length ? s.tlsPorts : [443];
  let pi = 0;
  const nextPort = () => tlsPorts[pi++ % tlsPorts.length];

  const cdn = (proto: 'vless' | 'trojan', label: string, o: { useClean: boolean; fragment: boolean; ech?: boolean; tls?: boolean; port?: number; tag?: string; address?: string }): CdnProfile => {
    const d = nextDomain();
    const sni = sniFor(d);
    const tls = o.tls ?? true;
    return {
      kind: 'cdn',
      tag: o.tag ?? tagOf(label),
      proto,
      address: o.address ?? (o.useClean ? nextAddr(d.host) : d.host),
      port: o.port ?? (tls ? nextPort() : s.httpPorts[0] ?? 80),
      tls,
      sni,
      host: sni,
      path: `/${rand()}${rand()}`,
      fp: s.fingerprint || 'chrome',
      fragment: o.fragment && tls ? frag : undefined,
      ech: o.ech ? { configDomain: s.ech.configDomain, doh: s.ech.doh } : undefined,
      secret: proto === 'vless' ? user.uuid : user.trojanPass,
    };
  };

  const online = ctx.servers.filter((x) => x.status === 'online');
  const ownInfos: { srv: OwnServer; link: string; info: OwnInfo }[] = [];
  for (const srv of online) for (const link of srv.links) {
    const info = parseOwnLink(link);
    if (info) ownInfos.push({ srv, link, info });
  }

  // 1. Own Reality servers: no CDN, no SNI of ours to block.
  for (const o of ownInfos.filter((x) => x.info.type === 'reality')) {
    out.push({ kind: 'own', tag: tagOf(`Reality · ${o.srv.name}`), link: o.link, info: o.info });
  }
  // 2-4. CDN core trio, each on a different port/IP so one block does not take all.
  // Name only what the profile really uses (no clean IPs -> it dials the domain).
  const coreLabel = (p: string) => [p, frag ? 'Fragment' : '', clean.length ? 'CleanIP' : 'Domain'].filter(Boolean).join(' · ');
  out.push(cdn('vless', coreLabel('VLESS'), { useClean: true, fragment: true }));
  out.push(cdn('trojan', coreLabel('Trojan'), { useClean: true, fragment: true }));
  out.push(cdn('vless', 'VLESS · Domain', { useClean: false, fragment: false }));
  // 5. ECH (client must support it; Iran has at times blocked ECH outright).
  if (s.ech.enabled) out.push(cdn('vless', 'VLESS · ECH', { useClean: false, fragment: false, ech: true }));
  // 6. Chain: reach own server through Cloudflare when its IP is blocked.
  if (s.chain.enabled) {
    for (const o of ownInfos.filter((x) => x.info.type === 'reality').slice(0, 2)) {
      const via = cdn('vless', 'hop', { useClean: true, fragment: true, tag: `hop-${o.srv.id}` });
      out.push({ kind: 'chain', tag: tagOf(`Chain CDN→${o.srv.name}`), info: o.info as RealityInfo, via });
    }
  }
  // 7. Hysteria2 on own servers (UDP; great on throttled links, blocked on some ISPs).
  for (const o of ownInfos.filter((x) => x.info.type === 'hy2')) {
    out.push({ kind: 'own', tag: tagOf(`Hysteria2 · ${o.srv.name}`), link: o.link, info: o.info });
  }
  // 8. WARP / WARP-on-WARP.
  if (s.warp.enabled && s.warp.accounts.length) {
    const [a, b] = s.warp.accounts;
    out.push({ kind: 'warp', tag: tagOf('WARP'), account: a, endpoint: s.warp.endpoint });
    if (b) {
      out.push({ kind: 'warp', tag: tagOf('WARP on WARP'), account: b, endpoint: s.warp.endpoint, entry: { tag: `warp-entry-${pad(n)}`, account: a } });
    }
  }
  // 9. Extra clean-IP variants until the cap.
  const cap = Math.max(3, Math.min(40, s.maxProfiles || 12));
  const nonTLSReserve = s.enableNonTLS ? 1 : 0;
  let k = 0;
  if (s.portMatrix && tlsPorts.length) {
    // Every clean IP on every TLS port (IP-major, so the first IPs get all ports first),
    // skipping combinations the core profiles already use.
    const used = new Set(out.filter((p): p is CdnProfile => p.kind === 'cdn').map((p) => `${p.address}|${p.port}`));
    outer: for (const ip of clean) {
      for (const port of tlsPorts) {
        if (out.length >= cap - nonTLSReserve) break outer;
        if (used.has(`${ip}|${port}`)) continue;
        used.add(`${ip}|${port}`);
        const proto = k++ % 2 ? 'trojan' : 'vless';
        out.push(cdn(proto, `${proto === 'vless' ? 'VLESS' : 'Trojan'} · ${ip.includes(':') ? `[${ip}]` : ip}:${port}`, { useClean: true, fragment: true, address: ip, port }));
      }
    }
  } else {
    while (out.length < cap - nonTLSReserve && clean.length > 1 && k < clean.length * 2) {
      out.push(cdn(k % 2 ? 'trojan' : 'vless', `${k % 2 ? 'Trojan' : 'VLESS'} · CleanIP ${ci % clean.length + 1}`, { useClean: true, fragment: true }));
      k++;
    }
  }
  // 10. Plain HTTP via Cloudflare as a last resort (Host header visible to DPI).
  // Dial the domain, not a clean IP (Xray JSON skips this profile: Xray 26 refuses any
  // plaintext VLESS/Trojan to a public server and would reject the whole config).
  if (s.enableNonTLS) out.push(cdn('vless', 'VLESS · No-TLS (last resort)', { useClean: false, fragment: false, tls: false }));
  return out.slice(0, cap + 2);
}
