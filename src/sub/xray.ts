// Xray-core JSON emitter (v2rayNG / v2rayN / Streisand "custom config" subscriptions).
// Output: an array of complete configs. The first one is an automatic balancer
// (observatory + leastPing) over every profile, the rest are single-profile configs.
// Copyright (c) 2026 DrFXAi. All rights reserved.
import type { CdnProfile, ChainProfile, Profile, RealityInfo, WarpProfile } from './profiles.ts';
import { EARLY_DATA } from './links.ts';
import type { RoutingSettings, WarpAccount } from '../types.ts';

type Obj = Record<string, unknown>;

function cdnOutbound(p: CdnProfile, tag: string): Obj {
  const settings =
    p.proto === 'vless'
      ? { vnext: [{ address: p.address, port: p.port, users: [{ id: p.secret, encryption: 'none', level: 8 }] }] }
      : { servers: [{ address: p.address, port: p.port, password: p.secret, level: 8 }] };
  const stream: Obj = {
    network: 'ws',
    security: p.tls ? 'tls' : 'none',
    wsSettings: { path: `${p.path}?ed=${EARLY_DATA}`, host: p.host, headers: { Host: p.host } },
  };
  if (p.tls) {
    const tls: Obj = { serverName: p.sni, fingerprint: p.fp, alpn: ['http/1.1'], allowInsecure: false };
    if (p.ech) tls.echConfigList = `${p.ech.configDomain}+${p.ech.doh}`;
    stream.tlsSettings = tls;
  }
  if (p.fragment) stream.sockopt = { dialerProxy: 'fragment', tcpKeepAliveIdle: 100, tcpNoDelay: true };
  return { tag, protocol: p.proto, settings, streamSettings: stream, mux: { enabled: false } };
}

function realityOutbound(r: RealityInfo, tag: string, dialerProxy?: string): Obj {
  const stream: Obj = {
    network: 'tcp',
    security: 'reality',
    realitySettings: { serverName: r.sni, fingerprint: r.fp, publicKey: r.pbk, shortId: r.sid, spiderX: '/' },
  };
  if (dialerProxy) stream.sockopt = { dialerProxy };
  return {
    tag,
    protocol: 'vless',
    settings: { vnext: [{ address: r.server, port: r.port, users: [{ id: r.uuid, encryption: 'none', flow: r.flow, level: 8 }] }] },
    streamSettings: stream,
  };
}

function wgOutbound(a: WarpAccount, endpoint: string, tag: string, dialerProxy?: string): Obj {
  const o: Obj = {
    tag,
    protocol: 'wireguard',
    settings: {
      secretKey: a.privateKey,
      address: [`${a.v4}/32`, `${a.v6}/128`],
      peers: [{ publicKey: a.peerPublicKey, endpoint, allowedIPs: ['0.0.0.0/0', '::/0'] }],
      reserved: a.reserved,
      mtu: 1280,
      domainStrategy: 'ForceIPv4v6',
    },
  };
  if (dialerProxy) o.streamSettings = { sockopt: { dialerProxy } };
  return o;
}

/** Outbounds needed for one profile. The first element is the entry tag users route to. */
export function xrayOutbounds(p: Profile, tag: string): Obj[] | null {
  switch (p.kind) {
    case 'cdn':
      // Xray >= 26 refuses plaintext VLESS/Trojan to public servers and fails the whole
      // config, so the No-TLS last resort is left to links / sing-box / Clash.
      return p.tls ? [cdnOutbound(p, tag)] : null;
    case 'own':
      return p.info.type === 'reality' ? [realityOutbound(p.info, tag)] : null; // hy2: use sing-box/clash
    case 'chain': {
      const c = p as ChainProfile;
      return [realityOutbound(c.info, tag, `hop-${tag}`), cdnOutbound(c.via, `hop-${tag}`)];
    }
    case 'warp': {
      const w = p as WarpProfile;
      if (w.entry) return [wgOutbound(w.account, w.endpoint, tag, `entry-${tag}`), wgOutbound(w.entry.account, w.endpoint, `entry-${tag}`)];
      return [wgOutbound(w.account, w.endpoint, tag)];
    }
  }
}

function fragmentOutbound(p: Profile[]): Obj | null {
  const f = p.find((x) => x.kind === 'cdn' && x.fragment) as CdnProfile | undefined;
  const fc = f?.fragment ?? (p.find((x) => x.kind === 'chain') as ChainProfile | undefined)?.via.fragment;
  if (!fc) return null;
  return {
    tag: 'fragment',
    protocol: 'freedom',
    settings: { fragment: { packets: fc.packets, length: fc.length, interval: fc.interval }, domainStrategy: 'UseIPv4v6' },
    streamSettings: { sockopt: { tcpNoDelay: true, tcpKeepAliveIdle: 100 } },
  };
}

const IP_LITERAL = /^(\d{1,3}(\.\d{1,3}){3}|\[?[0-9a-f:]+\]?)$/i;

/** Hostnames the outbounds dial: they must resolve outside the tunnel, or DNS deadlocks. */
export function serverDomains(outbounds: Obj[]): string[] {
  const set = new Set<string>();
  const add = (h: unknown) => {
    if (typeof h === 'string' && h && !IP_LITERAL.test(h)) set.add(h.toLowerCase());
  };
  for (const o of outbounds) {
    const st = o.settings as { vnext?: { address: string }[]; servers?: { address: string }[]; peers?: { endpoint: string }[] } | undefined;
    st?.vnext?.forEach((v) => add(v.address));
    st?.servers?.forEach((v) => add(v.address));
    st?.peers?.forEach((p) => add(p.endpoint.replace(/:\d+$/, '').replace(/^\[|\]$/g, '')));
  }
  return [...set];
}

function base(remarks: string, outbounds: Obj[], routing: Obj, extra: Obj = {}, rs?: RoutingSettings): Obj {
  const own = serverDomains(outbounds);
  // Google DoH first: the Worker reaches it directly, while 1.1.1.1 is Cloudflare-hosted
  // and needs the relay/NAT64 detour from inside a Worker.
  const servers: unknown[] = ['https://8.8.8.8/dns-query', 'https://1.1.1.1/dns-query', 'localhost'];
  // The DoH servers above are reached through the proxy; the proxy's own hostnames are
  // resolved by the system resolver first so the very first connection can be made.
  if (own.length) servers.unshift({ address: 'localhost', domains: own.map((d) => `full:${d}`), skipFallback: true });
  // Iranian sites go direct, so resolve them with the local resolver too (they often answer
  // foreign resolvers with a different, or no, address).
  if (rs?.iranDirect) servers.unshift({ address: 'localhost', domains: ['domain:ir'], skipFallback: true });
  return {
    remarks,
    log: { loglevel: 'warning' },
    dns: { servers, queryStrategy: 'UseIP' },
    inbounds: [
      { tag: 'socks-in', port: 10808, listen: '127.0.0.1', protocol: 'socks', settings: { udp: true, auth: 'noauth' }, sniffing: { enabled: true, destOverride: ['http', 'tls', 'quic'], routeOnly: true } },
      { tag: 'http-in', port: 10809, listen: '127.0.0.1', protocol: 'http', settings: {} },
    ],
    outbounds: [...outbounds, { tag: 'direct', protocol: 'freedom', settings: {} }, { tag: 'block', protocol: 'blackhole', settings: {} }],
    routing,
    ...extra,
  };
}

// AsIs routing: domains go to the proxy unresolved (the Worker resolves them), which saves a
// DoH round trip per new host and avoids leaking lookups; private IP literals stay local.
const privateRule = { type: 'field', ip: ['geoip:private'], outboundTag: 'direct' };
// QUIC (UDP/443) cannot cross a Worker (only TCP and DNS go through), so YouTube, Google and
// Instagram would sit waiting on QUIC. Refusing it locally makes apps fall back to TCP at once.
const quicRule = { type: 'field', network: 'udp', port: '443', outboundTag: 'block' };

/** Iran pack: ads blocked, .ir / geoip:ir direct. Uses only tags of the stock geo files. */
export function iranRules(rs?: RoutingSettings): Obj[] {
  const out: Obj[] = [];
  if (rs?.blockAds) out.push({ type: 'field', domain: ['geosite:category-ads-all'], outboundTag: 'block' });
  if (rs?.iranDirect) {
    out.push({ type: 'field', domain: ['domain:ir'], outboundTag: 'direct' });
    out.push({ type: 'field', ip: ['geoip:ir'], outboundTag: 'direct' });
  }
  return out;
}

export function xrayConfigs(profiles: Profile[], title: string, rs?: RoutingSettings): Obj[] {
  const configs: Obj[] = [];
  const geo = iranRules(rs);
  const usable = profiles.map((p) => ({ p, obs: xrayOutbounds(p, 'proxy') })).filter((x) => x.obs);
  const frag = fragmentOutbound(profiles);

  // Balancer config.
  if (usable.length > 1) {
    const outs: Obj[] = [];
    usable.forEach(({ p }, i) => {
      const o = xrayOutbounds(p, `proxy-${String(i + 1).padStart(2, '0')}`);
      if (o) outs.push(...o);
    });
    if (frag) outs.push(frag);
    configs.push(
      base(
        `⚡ ${title} · Auto (best of ${usable.length})`,
        outs,
        {
          domainStrategy: 'AsIs',
          balancers: [{ tag: 'auto', selector: ['proxy-'], strategy: { type: 'leastPing' }, fallbackTag: 'proxy-01' }],
          rules: [privateRule, quicRule, ...geo, { type: 'field', network: 'tcp,udp', balancerTag: 'auto' }],
        },
        {
          observatory: {
            subjectSelector: ['proxy-'],
            probeUrl: 'https://www.gstatic.com/generate_204',
            probeInterval: '1m',
            enableConcurrency: true,
          },
        },
        rs,
      ),
    );
  }
  for (const { p, obs } of usable) {
    const outs = [...(obs as Obj[])];
    if (frag && JSON.stringify(outs).includes('"dialerProxy":"fragment"')) outs.push(frag);
    configs.push(base(p.tag, outs, { domainStrategy: 'AsIs', rules: [privateRule, quicRule, ...geo, { type: 'field', network: 'tcp,udp', outboundTag: 'proxy' }] }, {}, rs));
  }
  return configs;
}
