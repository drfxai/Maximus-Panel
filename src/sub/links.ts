// Share-link (URI) emitter: vless://, trojan://, wireguard:// plus own-server links.
// Copyright (c) 2026 DrFXAi. All rights reserved.
import type { CdnProfile, Profile } from './profiles.ts';
import { utf8b64 } from '../util/bytes.ts';

export const EARLY_DATA = 2560;

function hostForUri(h: string): string {
  return h.includes(':') && !h.startsWith('[') ? `[${h}]` : h;
}

export function cdnLink(p: CdnProfile): string {
  const q = new URLSearchParams();
  if (p.proto === 'vless') q.set('encryption', 'none');
  q.set('security', p.tls ? 'tls' : 'none');
  if (p.tls) {
    q.set('sni', p.sni);
    q.set('fp', p.fp);
    q.set('alpn', 'http/1.1');
    if (p.ech) q.set('ech', `${p.ech.configDomain}+${p.ech.doh}`);
  }
  q.set('type', 'ws');
  q.set('host', p.host);
  q.set('path', `${p.path}?ed=${EARLY_DATA}`);
  const cred = encodeURIComponent(p.secret);
  return `${p.proto}://${cred}@${hostForUri(p.address)}:${p.port}?${q.toString()}#${encodeURIComponent(p.tag)}`;
}

export function profileLink(p: Profile): string | null {
  switch (p.kind) {
    case 'cdn':
      return cdnLink(p);
    case 'own': {
      const u = p.link.split('#')[0];
      return `${u}#${encodeURIComponent(p.tag)}`;
    }
    case 'warp': {
      if (p.entry) return null; // chains cannot be expressed as a single URI
      const a = p.account;
      const q = new URLSearchParams({
        address: `${a.v4}/32,${a.v6}/128`,
        publickey: a.peerPublicKey,
        reserved: a.reserved.join(','),
        mtu: '1280',
      });
      return `wireguard://${encodeURIComponent(a.privateKey)}@${p.endpoint}?${q.toString()}#${encodeURIComponent(p.tag)}`;
    }
    case 'chain':
      return null;
  }
}

export function linksList(profiles: Profile[]): string[] {
  return profiles.map(profileLink).filter((x): x is string => !!x);
}

export function base64Sub(profiles: Profile[], extra: string[] = []): string {
  return utf8b64([...extra, ...linksList(profiles)].join('\n'));
}
