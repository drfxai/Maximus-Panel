// Traffic accounting and access checks. Counters are aggregated per isolate and flushed
// to KV sparingly (KV free tier allows ~1000 writes/day), so usage is approximate.
// Copyright (c) 2026 DrFXAi. All rights reserved.
import type { Store } from '../store.ts';
import type { User, UserStats } from '../types.ts';

interface Pending {
  up: number;
  down: number;
  ips: Map<string, number>;
  lastFlush: number;
}

const pending = new Map<string, Pending>();
const FLUSH_INTERVAL = 90_000;
const FLUSH_BYTES = 32 * 1024 * 1024;
export const DEVICE_WINDOW = 30 * 60_000;

function slot(id: string): Pending {
  let p = pending.get(id);
  if (!p) {
    p = { up: 0, down: 0, ips: new Map(), lastFlush: 0 };
    pending.set(id, p);
  }
  return p;
}

export function account(userId: string, up: number, down: number, ip?: string) {
  const p = slot(userId);
  p.up += up;
  p.down += down;
  if (ip) p.ips.set(ip, Date.now());
}

export function pendingBytes(userId: string): number {
  const p = pending.get(userId);
  return p ? p.up + p.down : 0;
}

export async function flush(store: Store, userId: string, force = false): Promise<void> {
  const p = pending.get(userId);
  if (!p) return;
  const now = Date.now();
  const due = force || now - p.lastFlush > FLUSH_INTERVAL || p.up + p.down > FLUSH_BYTES;
  if (!due || (p.up + p.down === 0 && p.ips.size === 0)) return;
  const up = p.up;
  const down = p.down;
  const ips = new Map(p.ips);
  p.up = 0;
  p.down = 0;
  p.ips.clear();
  p.lastFlush = now;
  try {
    const s = await store.stats(userId, true);
    s.up += up;
    s.down += down;
    s.lastSeen = now;
    for (const [ip, t] of ips) s.ips[ip] = t;
    for (const [ip, t] of Object.entries(s.ips)) if (now - t > DEVICE_WINDOW * 4) delete s.ips[ip];
    await store.saveStats(userId, s);
  } catch {
    // Put the numbers back so a later flush can retry.
    p.up += up;
    p.down += down;
  }
}

export type Denial = 'disabled' | 'expired' | 'quota' | 'devices' | null;

export function evaluateAccess(user: User, stats: UserStats, ip: string, now = Date.now()): Denial {
  if (!user.enabled) return 'disabled';
  if (user.expireAt && now > user.expireAt) return 'expired';
  if (user.quotaBytes && stats.up + stats.down + pendingBytes(user.id) >= user.quotaBytes) return 'quota';
  if (user.deviceLimit) {
    const active = new Set<string>();
    for (const [k, t] of Object.entries(stats.ips)) if (now - t < DEVICE_WINDOW) active.add(k);
    const p = pending.get(user.id);
    if (p) for (const [k, t] of p.ips) if (now - t < DEVICE_WINDOW) active.add(k);
    if (!active.has(ip) && active.size >= user.deviceLimit) return 'devices';
  }
  return null;
}

export async function checkAccess(store: Store, user: User, ip: string): Promise<Denial> {
  const stats = await store.stats(user.id);
  return evaluateAccess(user, stats, ip);
}
