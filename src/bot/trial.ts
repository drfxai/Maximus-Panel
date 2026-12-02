// Free-trial accounts issued from the Telegram bot.
// Rules: one trial per Telegram user id per UTC calendar day, the account lives `hours` (default
// 24) from creation, quota/device limit come from Settings.trial, plus an optional global daily cap.
// KV budget: a trial costs 3 writes (day marker with TTL, day counter with TTL, users list); the
// markers expire on their own so nothing has to be deleted later.
// Copyright (c) 2026 DrFXAi. All rights reserved.
import { newUser, type Store } from '../store.ts';
import type { Settings, User } from '../types.ts';

export const GB = 1024 ** 3;
const HOUR = 3_600_000;

/** UTC calendar-day key, e.g. 20261202. */
export function dayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10).replace(/-/g, '');
}

/** Milliseconds until the next UTC midnight. */
export function msToNextDay(now = Date.now()): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - now;
}

export const trialKey = (tgUserId: number, now = Date.now()) => `mx:trial:${tgUserId}:${dayKey(now)}`;
export const trialCountKey = (now = Date.now()) => `mx:trialcount:${dayKey(now)}`;

export type TrialResult =
  | { ok: true; user: User; reused: boolean }
  | { ok: false; reason: 'disabled' | 'today' | 'cap' | 'busy'; retryInMs?: number; user?: User };

/** The newest trial (or linked) account owned by a Telegram user. */
export function trialOf(users: User[], tgUserId: number): User | undefined {
  let best: User | undefined;
  for (const u of users) if (u.tgUserId === tgUserId && u.trial && (!best || u.createdAt > best.createdAt)) best = u;
  return best;
}

export function isExpired(u: User, now = Date.now()): boolean {
  return !!u.expireAt && now > u.expireAt;
}

// Double taps arrive as two webhook calls in the same isolate within milliseconds.
const inFlight = new Set<number>();

export async function issueTrial(store: Store, settings: Settings, tgUserId: number, displayName = '', now = Date.now()): Promise<TrialResult> {
  const t = settings.trial;
  if (!t.enabled) return { ok: false, reason: 'disabled' };
  if (inFlight.has(tgUserId)) return { ok: false, reason: 'busy' };
  inFlight.add(tgUserId);
  try {
    const users = await store.users(true);
    const current = trialOf(users, tgUserId);
    // Still running: show it again instead of issuing a second one.
    if (current && !isExpired(current, now) && current.enabled) return { ok: true, user: current, reused: true };
    const marker = trialKey(tgUserId, now);
    if (await store.getText(marker)) return { ok: false, reason: 'today', retryInMs: msToNextDay(now), user: current };
    const countKey = trialCountKey(now);
    const count = parseInt((await store.getText(countKey)) || '0', 10) || 0;
    if (t.dailyCap > 0 && count >= t.dailyCap) return { ok: false, reason: 'cap', retryInMs: msToNextDay(now) };

    const hours = Math.min(168, Math.max(1, t.hours || 24));
    const quotaGB = Math.min(1000, Math.max(0.05, t.quotaGB || 1));
    let name = `trial-${tgUserId}-${dayKey(now).slice(4)}`;
    if (users.some((u) => u.name.toLowerCase() === name)) name = `${name}-${now.toString(36).slice(-4)}`;
    const u = newUser(name, {
      trial: true,
      tgUserId,
      quotaBytes: Math.round(quotaGB * GB),
      expireAt: now + hours * HOUR,
      deviceLimit: Math.max(0, Math.min(10, Math.round(t.deviceLimit ?? 1))),
      createdAt: now,
      note: `Telegram trial${displayName ? ` · ${displayName.replace(/[<>&]/g, '').slice(0, 40)}` : ''}`,
    });
    // Older expired trials of this Telegram user are replaced in the same users write.
    const removed = users.filter((x) => x.trial && x.tgUserId === tgUserId && isExpired(x, now));
    const next = users.filter((x) => !removed.includes(x));
    if (next.length >= 5000) return { ok: false, reason: 'cap', retryInMs: msToNextDay(now) };
    next.push(u);
    await store.saveUsers(next);
    // Markers outlive the UTC day by an hour so clock skew cannot reopen the day early.
    const ttl = Math.ceil(msToNextDay(now) / 1000) + 3600;
    await store.putText(marker, String(now), ttl);
    await store.putText(countKey, String(count + 1), ttl + 86_400);
    for (const r of removed) await store.deleteStats(r.id).catch(() => {});
    return { ok: true, user: u, reused: false };
  } finally {
    inFlight.delete(tgUserId);
  }
}

/**
 * Removes trial accounts that expired more than `graceMs` ago (default 6 h, so the user still
 * sees "expired" in their app for a while). One users write, and only when something changed.
 */
export async function cleanupTrials(store: Store, now = Date.now(), graceMs = 6 * HOUR): Promise<number> {
  const users = await store.users(true);
  const dead = users.filter((u) => u.trial && u.expireAt && now - u.expireAt > graceMs);
  if (!dead.length) return 0;
  await store.saveUsers(users.filter((u) => !dead.includes(u)));
  for (const d of dead) await store.deleteStats(d.id).catch(() => {});
  return dead.length;
}

export async function trialStats(store: Store, now = Date.now()) {
  const users = await store.users();
  const trials = users.filter((u) => u.trial);
  const active = trials.filter((u) => !isExpired(u, now) && u.enabled).length;
  const today = parseInt((await store.getText(trialCountKey(now))) || '0', 10) || 0;
  return { today, active, total: trials.length };
}

export function fmtDuration(ms: number, lang: 'fa' | 'en'): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  const h = Math.floor(m / 60);
  const mm = m % 60;
  if (lang === 'fa') return h ? `${h} ساعت${mm ? ` و ${mm} دقیقه` : ''}` : `${mm} دقیقه`;
  return h ? `${h}h ${mm}m` : `${mm}m`;
}
