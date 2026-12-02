// sing-box JSON emitter (sing-box, Hiddify, NekoBox, Karing). Targets sing-box 1.12+ by
// default; `legacy` drops 1.12-only fields (new DNS server format, TLS fragment) for 1.11.
// Copyright (c) 2026 DrFXAi. All rights reserved.
import type { CdnProfile, Hy2Info, Profile, RealityInfo } from './profiles.ts';
import { EARLY_DATA } from './links.ts';
import type { RoutingSettings, WarpAccount } from '../types.ts';

type Obj = Record<string, unknown>;
export const SELECT_TAG = '🚀 Maximus';
export const AUTO_TAG = '⚡ Auto';

function splitHostPort(ep: string): { host: string; port: number } {
  const m = ep.match(/^\[?([^\]]+?)\]?:(\d+)$/);
  return m ? { host: m[1], port: parseInt(m[2], 10) } : { host: ep, port: 2408 };
}

function cdnOut(p: CdnProfile, tag: string, legacy: boolean): Obj {
  const o: Obj = { type: p.proto, tag, server: p.address, server_port: p.port };
  if (p.proto === 'vless') o.uuid = p.secret;
  else o.password = p.secret;
  if (p.tls) {
    const tls: Obj = { enabled: true, server_name: p.sni, insecure: false, alpn: ['http/1.1'] };
    if (p.ech) tls.ech = { enabled: true };
    else tls.utls = { enabled: true, fingerprint: p.fp };
    if (p.fragment && !legacy) tls.fragment = true;
    o.tls = tls;
  }
  o.transport = { type: 'ws', path: p.path, headers: { Host: p.host }, max_early_data: EARLY_DATA, early_data_header_name: 'Sec-WebSocket-Protocol' };
  return o;
}

function realityOut(r: RealityInfo, tag: string, detour?: string): Obj {
  const o: Obj = {
    type: 'vless',
    tag,
    server: r.server,
    server_port: r.port,
    uuid: r.uuid,
    flow: r.flow,
    tls: { enabled: true, server_name: r.sni, utls: { enabled: true, fingerprint: r.fp }, reality: { enabled: true, public_key: r.pbk, short_id: r.sid } },
  };
  if (detour) o.detour = detour;
  return o;
}

function hy2Out(h: Hy2Info, tag: string): Obj {
  const o: Obj = {
    type: 'hysteria2',
    tag,
    server: h.server,
    server_port: h.port,
    password: h.password,
    tls: { enabled: true, server_name: h.sni || h.server, insecure: h.insecure, alpn: ['h3'] },
  };
  if (h.obfs) o.obfs = { type: h.obfs, password: h.obfsPassword ?? '' };
  return o;
}

function wgEndpoint(a: WarpAccount, endpoint: string, tag: string, detour?: string): Obj {
  const ep = splitHostPort(endpoint);
  const o: Obj = {
    type: 'wireguard',
    tag,
    mtu: 1280,
    address: [`${a.v4}/32`, `${a.v6}/128`],
    private_key: a.privateKey,
    peers: [{ address: ep.host, port: ep.port, public_key: a.peerPublicKey, allowed_ips: ['0.0.0.0/0', '::/0'], reserved: a.reserved }],
  };
  if (detour) o.detour = detour;
  return o;
}

const RULE_SET_BASE = {
  'geoip-ir': 'https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-ir.srs',
  'geosite-category-ads-all': 'https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-category-ads-all.srs',
};

export function singboxConfig(profiles: Profile[], opts: { legacy?: boolean; routing?: RoutingSettings } = {}): Obj {
  const legacy = !!opts.legacy;
  const outbounds: Obj[] = [];
  const endpoints: Obj[] = [];
  const selectable: string[] = [];
  const hidden: string[] = [];
  for (const p of profiles) {
    switch (p.kind) {
      case 'cdn':
        outbounds.push(cdnOut(p, p.tag, legacy));
        selectable.push(p.tag);
        break;
      case 'own':
        outbounds.push(p.info.type === 'reality' ? realityOut(p.info, p.tag) : hy2Out(p.info, p.tag));
        selectable.push(p.tag);
        break;
      case 'chain':
        outbounds.push(cdnOut(p.via, p.via.tag, legacy));
        hidden.push(p.via.tag);
        outbounds.push(realityOut(p.info, p.tag, p.via.tag));
        selectable.push(p.tag);
        break;
      case 'warp':
        if (p.entry) {
          endpoints.push(wgEndpoint(p.entry.account, p.endpoint, p.entry.tag));
          endpoints.push(wgEndpoint(p.account, p.endpoint, p.tag, p.entry.tag));
        } else endpoints.push(wgEndpoint(p.account, p.endpoint, p.tag));
        selectable.push(p.tag);
        break;
    }
  }
  const all: Obj[] = [
    { type: 'selector', tag: SELECT_TAG, outbounds: [AUTO_TAG, ...selectable], default: AUTO_TAG, interrupt_exist_connections: false },
    { type: 'urltest', tag: AUTO_TAG, outbounds: selectable, url: 'https://www.gstatic.com/generate_204', interval: '3m', tolerance: 80, idle_timeout: '30m' },
    ...outbounds,
    { type: 'direct', tag: 'direct' },
  ];
  const dns = legacy
    ? {
        servers: [
          { tag: 'remote', address: 'https://8.8.8.8/dns-query', detour: SELECT_TAG },
          { tag: 'local', address: 'local', detour: 'direct' },
        ],
        rules: [{ outbound: 'any', server: 'local' }, ...(opts.routing?.iranDirect ? [{ domain_suffix: ['ir'], server: 'local' }] : [])],
        final: 'remote',
        strategy: 'prefer_ipv4',
      }
    : {
        servers: [
          { type: 'https', tag: 'remote', server: '8.8.8.8', detour: SELECT_TAG },
          { type: 'local', tag: 'local' },
        ],
        ...(opts.routing?.iranDirect ? { rules: [{ domain_suffix: ['ir'], server: 'local' }] } : {}),
        final: 'remote',
        strategy: 'prefer_ipv4',
      };
  const route: Obj = {
    rules: [
      { action: 'sniff' },
      { protocol: 'dns', action: 'hijack-dns' },
      { ip_is_private: true, outbound: 'direct' },
      // QUIC cannot cross the Worker; reject it so YouTube & co. fall back to TCP at once.
      { network: 'udp', port: 443, action: 'reject' },
    ],
    final: SELECT_TAG,
    auto_detect_interface: true,
  };
  // Iran pack: ads rejected, .ir and Iranian IPs direct. Rule sets download through the proxy
  // (GitHub raw is often unreachable from inside Iran) and are cached by the client.
  const rules = route.rules as Obj[];
  const sets: Obj[] = [];
  const addSet = (tag: keyof typeof RULE_SET_BASE) => {
    sets.push({ type: 'remote', tag, format: 'binary', url: RULE_SET_BASE[tag], download_detour: SELECT_TAG, update_interval: '7d' });
    return tag;
  };
  if (opts.routing?.blockAds) rules.push({ rule_set: [addSet('geosite-category-ads-all')], action: 'reject' });
  if (opts.routing?.iranDirect) {
    rules.push({ domain_suffix: ['ir'], outbound: 'direct' });
    rules.push({ rule_set: [addSet('geoip-ir')], outbound: 'direct' });
  }
  if (sets.length) route.rule_set = sets;
  if (!legacy) route.default_domain_resolver = 'local';
  const cfg: Obj = {
    log: { level: 'warn', timestamp: true },
    dns,
    inbounds: [
      { type: 'tun', tag: 'tun-in', address: ['172.19.0.1/30', 'fdfe:dcba:9876::1/126'], auto_route: true, strict_route: true, stack: 'mixed' },
      { type: 'mixed', tag: 'mixed-in', listen: '127.0.0.1', listen_port: 2080 },
    ],
    outbounds: all,
    route,
  };
  if (endpoints.length) cfg.endpoints = endpoints;
  void hidden;
  return cfg;
}
