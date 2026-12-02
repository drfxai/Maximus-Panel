// Clash Meta (mihomo) YAML emitter: Clash Verge Rev, FlClash, Stash, ClashMi.
// Copyright (c) 2026 DrFXAi. All rights reserved.
import type { CdnProfile, Hy2Info, Profile, RealityInfo } from './profiles.ts';
import { EARLY_DATA } from './links.ts';
import { toYaml, type YamlValue } from '../util/yaml.ts';
import type { RoutingSettings, WarpAccount } from '../types.ts';
import { AUTO_TAG, SELECT_TAG } from './singbox.ts';

type Obj = { [k: string]: YamlValue };

function cdnProxy(p: CdnProfile, name: string): Obj {
  const o: Obj = { name, type: p.proto, server: p.address, port: p.port, udp: false };
  if (p.proto === 'vless') o.uuid = p.secret;
  else o.password = p.secret;
  o.network = 'ws';
  o.tls = p.tls;
  if (p.tls) {
    o[p.proto === 'vless' ? 'servername' : 'sni'] = p.sni;
    o['client-fingerprint'] = p.fp;
    o.alpn = ['http/1.1'];
    o['skip-cert-verify'] = false;
    if (p.ech) o['ech-opts'] = { enable: true };
  }
  o['ws-opts'] = { path: p.path, headers: { Host: p.host }, 'max-early-data': EARLY_DATA, 'early-data-header-name': 'Sec-WebSocket-Protocol' };
  return o;
}

function realityProxy(r: RealityInfo, name: string, dialer?: string): Obj {
  const o: Obj = {
    name,
    type: 'vless',
    server: r.server,
    port: r.port,
    uuid: r.uuid,
    flow: r.flow,
    network: 'tcp',
    tls: true,
    udp: true,
    servername: r.sni,
    'client-fingerprint': r.fp,
    'reality-opts': { 'public-key': r.pbk, 'short-id': r.sid },
  };
  if (dialer) o['dialer-proxy'] = dialer;
  return o;
}

function hy2Proxy(h: Hy2Info, name: string): Obj {
  const o: Obj = { name, type: 'hysteria2', server: h.server, port: h.port, password: h.password, sni: h.sni || h.server, 'skip-cert-verify': h.insecure, alpn: ['h3'] };
  if (h.obfs) {
    o.obfs = h.obfs;
    o['obfs-password'] = h.obfsPassword ?? '';
  }
  return o;
}

function wgProxy(a: WarpAccount, endpoint: string, name: string, dialer?: string): Obj {
  const m = endpoint.match(/^\[?([^\]]+?)\]?:(\d+)$/);
  const o: Obj = {
    name,
    type: 'wireguard',
    server: m ? m[1] : endpoint,
    port: m ? parseInt(m[2], 10) : 2408,
    ip: a.v4,
    ipv6: a.v6,
    'private-key': a.privateKey,
    'public-key': a.peerPublicKey,
    reserved: a.reserved,
    udp: true,
    mtu: 1280,
  };
  if (dialer) o['dialer-proxy'] = dialer;
  return o;
}

export function clashConfig(profiles: Profile[], rs?: RoutingSettings): string {
  const proxies: Obj[] = [];
  const names: string[] = [];
  for (const p of profiles) {
    switch (p.kind) {
      case 'cdn':
        proxies.push(cdnProxy(p, p.tag));
        names.push(p.tag);
        break;
      case 'own':
        proxies.push(p.info.type === 'reality' ? realityProxy(p.info, p.tag) : hy2Proxy(p.info, p.tag));
        names.push(p.tag);
        break;
      case 'chain':
        proxies.push(cdnProxy(p.via, p.via.tag));
        proxies.push(realityProxy(p.info, p.tag, p.via.tag));
        names.push(p.tag);
        break;
      case 'warp':
        if (p.entry) {
          proxies.push(wgProxy(p.entry.account, p.endpoint, p.entry.tag));
          proxies.push(wgProxy(p.account, p.endpoint, p.tag, p.entry.tag));
        } else proxies.push(wgProxy(p.account, p.endpoint, p.tag));
        names.push(p.tag);
        break;
    }
  }
  const doc: Obj = {
    'mixed-port': 7890,
    'allow-lan': false,
    mode: 'rule',
    'log-level': 'warning',
    ipv6: true,
    'unified-delay': true,
    'tcp-concurrent': true,
    dns: {
      enable: true,
      ipv6: true,
      'enhanced-mode': 'fake-ip',
      'fake-ip-range': '198.18.0.1/16',
      nameserver: ['https://1.1.1.1/dns-query', 'https://8.8.8.8/dns-query'],
    },
    proxies,
    'proxy-groups': [
      { name: SELECT_TAG, type: 'select', proxies: [AUTO_TAG, ...names] },
      { name: AUTO_TAG, type: 'url-test', proxies: names, url: 'https://www.gstatic.com/generate_204', interval: 180, tolerance: 80, lazy: false },
    ],
    rules: [
      'IP-CIDR,127.0.0.0/8,DIRECT,no-resolve',
      'IP-CIDR,10.0.0.0/8,DIRECT,no-resolve',
      'IP-CIDR,172.16.0.0/12,DIRECT,no-resolve',
      'IP-CIDR,192.168.0.0/16,DIRECT,no-resolve',
      // QUIC cannot cross the Worker; reject it so YouTube & co. fall back to TCP at once.
      'AND,((NETWORK,UDP),(DST-PORT,443)),REJECT',
      ...(rs?.blockAds ? ['GEOSITE,category-ads-all,REJECT'] : []),
      ...(rs?.iranDirect ? ['DOMAIN-SUFFIX,ir,DIRECT', 'GEOIP,IR,DIRECT,no-resolve'] : []),
      `MATCH,${SELECT_TAG}`,
    ],
  };
  if (rs?.blockAds || rs?.iranDirect) {
    // GEOIP/GEOSITE need the geo databases; point mihomo at a CDN mirror that is usually
    // reachable from Iran instead of GitHub releases.
    doc['geodata-mode'] = true;
    doc['geox-url'] = {
      geoip: 'https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/geoip.dat',
      geosite: 'https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/geosite.dat',
      mmdb: 'https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/country.mmdb',
    };
  }
  return toYaml(doc);
}
