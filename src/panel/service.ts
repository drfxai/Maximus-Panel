// Operations shared by the admin API and the Telegram bot.
// Copyright (c) 2026 DrFXAi. All rights reserved.
import { newUser, type Store } from '../store.ts';
import type { OwnServer, Settings, User, UserStats } from '../types.ts';
import { subscriptionFor } from '../sub/handler.ts';
import { linksList } from '../sub/links.ts';
import { VERSION } from '../brand.ts';

export const GB = 1024 ** 3;
export const DAY = 86_400_000;

export interface UserInput {
  name?: string;
  quotaGB?: number;
  days?: number;
  deviceLimit?: number;
  note?: string;
  enabled?: boolean;
}

function clampNum(v: unknown, min: number, max: number): number | undefined {
  const n = typeof v === 'string' ? parseFloat(v) : (v as number);
  if (typeof n !== 'number' || !Number.isFinite(n)) return undefined;
  return Math.min(max, Math.max(min, n));
}

export function sanitizeName(s: unknown): string {
  return String(s ?? '').replace(/[^\p{L}\p{N}_.\- ]/gu, '').trim().slice(0, 48);
}

export async function createUser(store: Store, input: UserInput): Promise<User> {
  const users = await store.users(true);
  const name = sanitizeName(input.name) || `user${users.length + 1}`;
  if (users.some((u) => u.name.toLowerCase() === name.toLowerCase())) throw new Error('name_taken');
  if (users.length >= 5000) throw new Error('too_many_users');
  const quota = clampNum(input.quotaGB, 0, 100_000) ?? 0;
  const days = clampNum(input.days, 0, 3650) ?? 0;
  const u = newUser(name, {
    quotaBytes: Math.round(quota * GB),
    expireAt: days ? Date.now() + days * DAY : 0,
    deviceLimit: Math.round(clampNum(input.deviceLimit, 0, 100) ?? 0),
    note: String(input.note ?? '').slice(0, 200),
  });
  users.push(u);
  await store.saveUsers(users);
  return u;
}

export async function updateUser(store: Store, id: string, input: UserInput & { expireAt?: number; quotaBytes?: number }): Promise<User> {
  const users = await store.users(true);
  const u = users.find((x) => x.id === id);
  if (!u) throw new Error('not_found');
  if (input.name !== undefined) {
    const name = sanitizeName(input.name);
    if (name && users.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) throw new Error('name_taken');
    if (name) u.name = name;
  }
  if (input.quotaGB !== undefined) u.quotaBytes = Math.round((clampNum(input.quotaGB, 0, 100_000) ?? 0) * GB);
  if (input.days !== undefined) {
    const d = clampNum(input.days, 0, 3650) ?? 0;
    u.expireAt = d ? Date.now() + d * DAY : 0;
  }
  if (input.deviceLimit !== undefined) u.deviceLimit = Math.round(clampNum(input.deviceLimit, 0, 100) ?? 0);
  if (input.note !== undefined) u.note = String(input.note).slice(0, 200);
  if (input.enabled !== undefined) u.enabled = !!input.enabled;
  await store.saveUsers(users);
  return u;
}

export async function renewUser(store: Store, id: string, days: number, quotaGB?: number, resetTraffic = true): Promise<User> {
  const users = await store.users(true);
  const u = users.find((x) => x.id === id);
  if (!u) throw new Error('not_found');
  const base = u.expireAt && u.expireAt > Date.now() ? u.expireAt : Date.now();
  u.expireAt = days > 0 ? base + days * DAY : 0;
  if (quotaGB !== undefined) u.quotaBytes = Math.round(quotaGB * GB);
  u.enabled = true;
  await store.saveUsers(users);
  if (resetTraffic) await store.saveStats(u.id, { up: 0, down: 0, lastSeen: 0, ips: {} });
  return u;
}

export async function removeUser(store: Store, id: string): Promise<void> {
  const users = await store.users(true);
  const next = users.filter((u) => u.id !== id);
  if (next.length === users.length) throw new Error('not_found');
  await store.saveUsers(next);
  await store.deleteStats(id);
}

export async function rotateUser(store: Store, id: string): Promise<User> {
  const users = await store.users(true);
  const u = users.find((x) => x.id === id);
  if (!u) throw new Error('not_found');
  const fresh = newUser(u.name);
  u.uuid = fresh.uuid;
  u.trojanPass = fresh.trojanPass;
  u.subToken = fresh.subToken;
  await store.saveUsers(users);
  return u;
}

export function findUser(users: User[], q: string): User | undefined {
  const s = q.trim().toLowerCase();
  return users.find((u) => u.id === q || u.name.toLowerCase() === s || u.code.toLowerCase() === s);
}

/** Public base URL for links: first custom domain (workers.dev is filtered in Iran). */
export function publicOrigin(settings: Settings, reqOrigin: string): string {
  const d = settings.domains[0];
  return d ? `https://${d.host}` : reqOrigin;
}

export function subUrls(origin: string, u: User) {
  const base = `${origin}/sub/${u.subToken}`;
  return {
    auto: base,
    base64: `${base}?format=base64`,
    xray: `${base}?format=xray`,
    singbox: `${base}?format=singbox`,
    clash: `${base}?format=clash`,
  };
}

export function importLinks(subUrl: string, name: string) {
  const e = encodeURIComponent(subUrl);
  const n = encodeURIComponent(`Maximus-${name}`);
  return {
    v2rayng: `v2rayng://install-config?url=${e}#${n}`,
    hiddify: `hiddify://import/${subUrl}#${n}`,
    singbox: `sing-box://import-remote-profile?url=${e}#${n}`,
    streisand: `streisand://import/${subUrl}#${n}`,
    clash: `clash://install-config?url=${e}&name=${n}`,
  };
}

export function userView(origin: string, u: User, st: UserStats, settings: Settings, servers: OwnServer[], host: string) {
  const subs = subUrls(origin, u);
  const links = linksList(subscriptionFor(u, settings, servers, host));
  return {
    ...u,
    stats: { up: st.up, down: st.down, lastSeen: st.lastSeen, devices: Object.values(st.ips).filter((t) => Date.now() - t < 30 * 60_000).length },
    subs,
    imports: importLinks(subs.auto, u.name),
    bestLink: links.find((l) => l.startsWith('vless://') && !l.includes('No-TLS')) ?? links[0] ?? '',
    links,
  };
}

export async function statusSummary(store: Store) {
  const [users, servers, settings] = await Promise.all([store.users(), store.servers(), store.settings()]);
  let up = 0;
  let down = 0;
  let active = 0;
  const now = Date.now();
  const stats = await Promise.all(users.map((u) => store.stats(u.id)));
  stats.forEach((s, i) => {
    up += s.up;
    down += s.down;
    if (users[i].enabled && (!users[i].expireAt || users[i].expireAt > now) && now - s.lastSeen < 24 * 3600_000) active++;
  });
  return {
    version: VERSION,
    users: users.length,
    enabledUsers: users.filter((u) => u.enabled).length,
    active24h: active,
    up,
    down,
    servers: servers.length,
    serversOnline: servers.filter((s) => s.status === 'online').length,
    domains: settings.domains.length,
    cleanIPs: settings.cleanIPs.length,
  };
}

export const BACKUP_KIND = 'maximus-backup';

export async function buildBackup(store: Store) {
  const [settings, users, servers] = await Promise.all([store.settings(true), store.users(true), store.servers(true)]);
  const stats: Record<string, UserStats> = {};
  for (const u of users) stats[u.id] = await store.stats(u.id);
  return { kind: BACKUP_KIND, version: VERSION, createdAt: new Date().toISOString(), settings, users, servers, stats };
}

export async function restoreBackup(store: Store, data: unknown): Promise<{ users: number; servers: number }> {
  const b = data as { kind?: string; settings?: Settings; users?: User[]; servers?: OwnServer[]; stats?: Record<string, UserStats> };
  if (!b || b.kind !== BACKUP_KIND || !Array.isArray(b.users) || !b.settings) throw new Error('invalid_backup');
  const users = b.users.filter((u) => u && typeof u.id === 'string' && typeof u.uuid === 'string' && typeof u.subToken === 'string');
  const current = await store.settings(true);
  // Keep the current admin credentials/session secret unless the backup carries a hash.
  const settings: Settings = { ...current, ...b.settings, setupDone: true };
  if (!b.settings.adminHash) settings.adminHash = current.adminHash;
  settings.sessionSecret = current.sessionSecret;
  settings.sessionVersion = current.sessionVersion;
  await store.saveSettings(settings);
  await store.saveUsers(users);
  await store.saveServers(Array.isArray(b.servers) ? b.servers : []);
  if (b.stats) for (const u of users) if (b.stats[u.id]) await store.saveStats(u.id, b.stats[u.id]);
  return { users: users.length, servers: Array.isArray(b.servers) ? b.servers.length : 0 };
}
