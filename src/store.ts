// KV-backed persistence with short per-isolate caches.
// Copyright (c) 2026 DrFXAi. All rights reserved.
import type { Env, OwnServer, ScanResult, Settings, User, UserStats } from './types.ts';
import { randomToken, b64url, randomBytes, normalizeUuid } from './util/bytes.ts';
import { sha224Hex } from './core/sha224.ts';

const K = {
  settings: 'mx:settings',
  users: 'mx:users',
  servers: 'mx:servers',
  scan: 'mx:scan',
  stat: (id: string) => `mx:stat:${id}`,
};

export function defaultSettings(): Settings {
  return {
    schema: 1,
    setupDone: false,
    adminHash: '',
    sessionSecret: b64url(randomBytes(32)),
    sessionVersion: 1,
    lang: 'fa',
    proxyIPs: [],
    // Workers cannot open sockets to Cloudflare-hosted IPs, so sites behind Cloudflare need a
    // fallback route. Default: the public nat64.net gateway (verified working from Workers on
    // 2026-11-28); admins can switch to their own PROXYIP/NAT64 in Settings.
    nat64: { enabled: true, prefix: '2a01:4f9:c010:3f02:64::' },
    dohURL: 'https://cloudflare-dns.com/dns-query',
    domains: [],
    cleanIPs: [],
    fragment: { preset: 'balanced', custom: { packets: 'tlshello', length: '10-20', interval: '1-3' } },
    tlsPorts: [443, 8443, 2053, 2083, 2087, 2096],
    httpPorts: [80, 8080, 8880, 2052, 2082, 2086, 2095],
    enableNonTLS: false,
    fingerprint: 'chrome',
    ech: { enabled: false, configDomain: 'cloudflare-ech.com', doh: 'https://1.1.1.1/dns-query' },
    warp: { enabled: false, endpoint: 'engage.cloudflareclient.com:2408', accounts: [] },
    chain: { enabled: true },
    maxProfiles: 12,
    portMatrix: false,
    routing: { iranDirect: true, blockAds: true },
    bot: {
      token: '',
      adminChatIds: [],
      secret: randomToken(24),
      headerSecret: b64url(randomBytes(24)).replace(/[^A-Za-z0-9_-]/g, ''),
      userMode: false,
      links: {},
      channel: '',
      supportUrl: '',
    },
    trial: { enabled: false, quotaGB: 1, hours: 24, deviceLimit: 1, dailyCap: 0 },
    subUpdateHours: 6,
  };
}

/** Deep-merges stored settings over defaults so new fields appear after upgrades. */
function mergeDefaults<T>(def: T, val: unknown): T {
  if (val === null || typeof val !== 'object' || Array.isArray(val) || def === null || typeof def !== 'object' || Array.isArray(def)) {
    return (val === undefined ? def : (val as T));
  }
  const out: Record<string, unknown> = { ...(def as Record<string, unknown>) };
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    out[k] = k in out ? mergeDefaults(out[k], v) : v;
  }
  return out as T;
}

interface Cached<T> {
  v: T;
  at: number;
}
const TTL = 15_000;
const cache = new Map<string, Cached<unknown>>();

export function newUser(name: string, opts: Partial<User> = {}): User {
  return {
    id: randomToken(10),
    name: name.trim().slice(0, 48) || 'user',
    uuid: crypto.randomUUID(),
    trojanPass: randomToken(20, 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'),
    subToken: randomToken(22, 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'),
    code: randomToken(8, 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'),
    enabled: true,
    quotaBytes: 0,
    expireAt: 0,
    deviceLimit: 0,
    createdAt: Date.now(),
    note: '',
    ...opts,
  };
}

export class Store {
  private kv: KVNamespace;
  constructor(kv: KVNamespace) {
    this.kv = kv;
  }

  private async getJSON<T>(key: string, fallback: T, fresh = false): Promise<T> {
    const c = cache.get(key) as Cached<T> | undefined;
    if (!fresh && c && Date.now() - c.at < TTL) return c.v;
    const v = (await this.kv.get<T>(key, 'json')) ?? fallback;
    cache.set(key, { v, at: Date.now() });
    return v;
  }

  private async putJSON(key: string, v: unknown, ttl?: number): Promise<void> {
    cache.set(key, { v, at: Date.now() });
    await this.kv.put(key, JSON.stringify(v), ttl ? { expirationTtl: ttl } : undefined);
  }

  async settings(fresh = false): Promise<Settings> {
    const raw = await this.getJSON<Partial<Settings> | null>(K.settings, null, fresh);
    if (!raw) {
      const d = defaultSettings();
      await this.putJSON(K.settings, d);
      return d;
    }
    return mergeDefaults(defaultSettings(), raw);
  }

  async saveSettings(s: Settings): Promise<void> {
    await this.putJSON(K.settings, s);
  }

  async users(fresh = false): Promise<User[]> {
    return this.getJSON<User[]>(K.users, [], fresh);
  }

  async saveUsers(u: User[]): Promise<void> {
    await this.putJSON(K.users, u);
    credCache = null;
  }

  async servers(fresh = false): Promise<OwnServer[]> {
    return this.getJSON<OwnServer[]>(K.servers, [], fresh);
  }

  async saveServers(s: OwnServer[]): Promise<void> {
    await this.putJSON(K.servers, s);
  }

  async scan(): Promise<ScanResult | null> {
    return this.getJSON<ScanResult | null>(K.scan, null);
  }

  async saveScan(r: ScanResult): Promise<void> {
    await this.putJSON(K.scan, r);
  }

  async stats(id: string, fresh = false): Promise<UserStats> {
    return this.getJSON<UserStats>(K.stat(id), { up: 0, down: 0, lastSeen: 0, ips: {} }, fresh);
  }

  async saveStats(id: string, s: UserStats): Promise<void> {
    await this.putJSON(K.stat(id), s);
  }

  async deleteStats(id: string): Promise<void> {
    cache.delete(K.stat(id));
    await this.kv.delete(K.stat(id));
  }

  /** Map of VLESS uuid(hex) and Trojan sha224(hex) -> user, cached per isolate. */
  async credentialIndex(): Promise<Map<string, User>> {
    if (credCache && Date.now() - credCache.at < TTL) return credCache.map;
    const users = await this.users();
    const map = new Map<string, User>();
    for (const u of users) {
      const h = normalizeUuid(u.uuid);
      if (h) map.set(h, u);
      map.set(sha224Hex(u.trojanPass), u);
    }
    credCache = { map, at: Date.now() };
    return map;
  }

  // ---- small raw keys (trial markers, bot language, broadcast queue) ----
  async getText(key: string): Promise<string | null> {
    return this.kv.get(key);
  }
  async putText(key: string, value: string, ttl?: number): Promise<void> {
    await this.kv.put(key, value, ttl ? { expirationTtl: Math.max(60, Math.ceil(ttl)) } : undefined);
  }
  async delKey(key: string): Promise<void> {
    await this.kv.delete(key);
  }

  // ---- generic helpers for rate limiting ----
  async counter(key: string): Promise<number> {
    const v = await this.kv.get(`mx:rl:${key}`);
    return v ? parseInt(v, 10) || 0 : 0;
  }
  async bump(key: string, ttl: number): Promise<number> {
    const n = (await this.counter(key)) + 1;
    await this.kv.put(`mx:rl:${key}`, String(n), { expirationTtl: Math.max(60, ttl) });
    return n;
  }
  async clearCounter(key: string): Promise<void> {
    await this.kv.delete(`mx:rl:${key}`);
  }
}

let credCache: { map: Map<string, User>; at: number } | null = null;

export function storeFor(env: Env): Store {
  return new Store(env.KV);
}

export const _test = { mergeDefaults, K };
