// Telegram bot v2: inline-keyboard menus (FA/EN), free trial, service card, guides, support,
// an admin menu, plus the original slash commands.
// Webhook: POST /bot/<secret> with header X-Telegram-Bot-Api-Secret-Token.
// Copyright (c) 2026 DrFXAi. All rights reserved.
import type { Store } from '../store.ts';
import type { Settings, User } from '../types.ts';
import { Telegram, escapeHtml as h, kb, type InlineKeyboard, type TgMessage, type TgUpdate, type TgUser } from './telegram.ts';
import { qrPng } from './png.ts';
import {
  GB,
  buildBackup,
  createUser,
  findUser,
  publicOrigin,
  removeUser,
  renewUser,
  statusSummary,
  subUrls,
} from '../panel/service.ts';
import { formatBytes, randomToken, safeEqual } from '../util/bytes.ts';
import { ECHO, LINKS, MOTTO, PRODUCT, VERSION } from '../brand.ts';
import { APPS, BOT_TEXT, type BotDict, type BotLang } from './i18n.ts';
import { fmtDuration, isExpired, issueTrial, trialOf, trialStats } from './trial.ts';

export interface BotContext {
  store: Store;
  settings: Settings;
  token: string;
  origin: string;
  fetcher?: typeof fetch;
  now?: () => number;
}

export const ADMIN_COMMANDS = [
  { command: 'admin', description: 'Admin menu' },
  { command: 'status', description: 'Panel status' },
  { command: 'users', description: 'List users' },
  { command: 'add', description: 'add <name> [days] [GB]' },
  { command: 'del', description: 'del <name>' },
  { command: 'renew', description: 'renew <name> <days> [GB]' },
  { command: 'sub', description: 'sub <name> — links + QR' },
  { command: 'broadcast', description: 'broadcast <text>' },
  { command: 'servers', description: 'Own servers' },
  { command: 'scan', description: 'Last clean-IP scan' },
  { command: 'backup', description: 'Download backup' },
  { command: 'about', description: 'About Maximus' },
];

export const PUBLIC_COMMANDS: Record<BotLang, { command: string; description: string }[]> = {
  en: [
    { command: 'start', description: 'Main menu' },
    { command: 'trial', description: 'Free trial' },
    { command: 'service', description: 'My service' },
    { command: 'guide', description: 'Connection guide' },
    { command: 'support', description: 'Support' },
    { command: 'lang', description: 'Language / زبان' },
    { command: 'about', description: 'About' },
  ],
  fa: [
    { command: 'start', description: 'منوی اصلی' },
    { command: 'trial', description: 'تست رایگان' },
    { command: 'service', description: 'سرویس من' },
    { command: 'guide', description: 'آموزش اتصال' },
    { command: 'support', description: 'پشتیبانی' },
    { command: 'lang', description: 'Language / زبان' },
    { command: 'about', description: 'درباره' },
  ],
};

/** Registers the public command list (default scope, en + fa) and the admin list per admin chat. */
export async function registerCommands(tg: Telegram, settings: Settings): Promise<void> {
  await tg.setMyCommands(PUBLIC_COMMANDS.en, { type: 'default' });
  await tg.setMyCommands(PUBLIC_COMMANDS.fa, { type: 'default' }, 'fa').catch(() => {});
  const admin = [{ command: 'start', description: 'Main menu' }, ...ADMIN_COMMANDS];
  for (const id of settings.bot.adminChatIds.slice(0, 10)) await tg.setMyCommands(admin, { type: 'chat', chat_id: id }).catch(() => {});
}

function fmtExpiry(u: User, now = Date.now()): string {
  if (!u.expireAt) return '∞';
  const ms = u.expireAt - now;
  if (ms <= 0) return 'expired';
  const d = Math.ceil(ms / 86_400_000);
  return d > 1 ? `${d}d` : `${Math.max(1, Math.round(ms / 3_600_000))}h`;
}

const ABOUT = `<b>${PRODUCT}</b> V${VERSION} — Exclusive Edition
<i>${MOTTO.en} · ${MOTTO.fa}</i>

▶️ YouTube: ${LINKS.youtube}
✈️ Telegram: ${LINKS.telegram}
💻 GitHub: ${LINKS.github}

<i>${ECHO.en}</i>`;

export function isAdmin(settings: Settings, chatId: number | string): boolean {
  return settings.bot.adminChatIds.map(String).includes(String(chatId));
}

export function verifyWebhook(settings: Settings, pathSecret: string, headerSecret: string | null): boolean {
  return safeEqual(pathSecret, settings.bot.secret) && !!headerSecret && safeEqual(headerSecret, settings.bot.headerSecret);
}

/** Text-mode usage bar, e.g. ▰▰▰▱▱▱▱▱▱▱ 30% */
export function usageBar(used: number, total: number, width = 10): string {
  if (!total) return `${'▱'.repeat(width)} ∞`;
  const pct = Math.max(0, Math.min(1, used / total));
  const full = Math.round(pct * width);
  return `${'▰'.repeat(full)}${'▱'.repeat(width - full)} ${Math.round(pct * 100)}%`;
}

// ---------- per-user language (KV key per Telegram user, cached per isolate) ----------
const langCache = new Map<number, { v: BotLang; at: number }>();
const langKey = (uid: number) => `mx:tglang:${uid}`;

async function langOf(ctx: BotContext, from: TgUser | undefined): Promise<BotLang> {
  const def: BotLang = ctx.settings.lang === 'en' ? 'en' : 'fa';
  if (!from) return def;
  const c = langCache.get(from.id);
  if (c && Date.now() - c.at < 600_000) return c.v;
  const v = await ctx.store.getText(langKey(from.id)).catch(() => null);
  const lang: BotLang = v === 'en' || v === 'fa' ? v : def;
  langCache.set(from.id, { v: lang, at: Date.now() });
  return lang;
}

async function setLang(ctx: BotContext, uid: number, lang: BotLang) {
  langCache.set(uid, { v: lang, at: Date.now() });
  await ctx.store.putText(langKey(uid), lang);
}

// ---------- session ----------
interface Session {
  tg: Telegram;
  ctx: BotContext;
  chat: number;
  chatType: string;
  from: TgUser;
  lang: BotLang;
  T: BotDict;
  admin: boolean;
  /** Message to edit in place (callback navigation). */
  editId?: number;
  editIsPhoto?: boolean;
  /** Toast for answerCallbackQuery. */
  toast?: { text: string; alert?: boolean };
  now: number;
}

async function show(S: Session, text: string, rows: InlineKeyboard = []) {
  const extra = kb(rows);
  if (S.editId && !S.editIsPhoto) {
    try {
      await S.tg.editMessageText(S.chat, S.editId, text, extra);
      return;
    } catch (e) {
      if (/not modified/i.test((e as Error).message)) return;
      // Fall through: message too old / deleted -> send a new one.
    }
  }
  await S.tg.sendMessage(S.chat, text, extra);
}

const cb = (text: string, data: string) => ({ text, callback_data: data });
const url = (text: string, href: string) => ({ text, url: href });

function homeRows(S: Session): InlineKeyboard {
  const T = S.T;
  const s = S.ctx.settings;
  const rows: InlineKeyboard = [];
  rows.push(s.trial.enabled ? [cb(T.bTrial, 'm:trial'), cb(T.bService, 'm:svc')] : [cb(T.bService, 'm:svc')]);
  rows.push([cb(T.bGuide, 'm:guide'), cb(T.bSupport, 'm:sup')]);
  rows.push([cb(T.bLang, 'm:lang'), cb(T.bAbout, 'm:about')]);
  if (S.admin) rows.push([cb(T.bAdmin, 'a:home')]);
  return rows;
}

async function home(S: Session) {
  await show(S, S.T.welcome(h(S.from.first_name || '')), homeRows(S));
  return 'menu';
}

/** A chat's own account: an admin-linked user first, else the newest trial of this Telegram user. */
function serviceFor(users: User[], settings: Settings, chat: number, uid: number): User | undefined {
  const linkedId = settings.bot.links[String(chat)];
  const linked = linkedId ? users.find((u) => u.id === linkedId) : undefined;
  return linked ?? trialOf(users, uid);
}

function tehranTime(ms: number): string {
  try {
    return new Date(ms).toLocaleString('en-GB', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' (Tehran)';
  } catch {
    return new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  }
}

export async function serviceCard(ctx: BotContext, u: User, lang: BotLang, now = Date.now()): Promise<string> {
  const T = BOT_TEXT[lang];
  const st = await ctx.store.stats(u.id);
  const used = st.up + st.down;
  const urls = subUrls(publicOrigin(ctx.settings, ctx.origin), u);
  const status = !u.enabled ? T.disabled : isExpired(u, now) ? T.expired : u.quotaBytes && used >= u.quotaBytes ? T.quotaUsed : T.active;
  const exp = u.expireAt ? `${tehranTime(u.expireAt)}${u.expireAt > now ? ` · ${fmtDuration(u.expireAt - now, lang)} ${T.left}` : ''}` : T.never;
  return (
    `${T.card}\n━━━━━━━━━━━━\n` +
    `👤 <b>${h(u.name)}</b>${u.trial ? ` · ${T.trialTag}` : ''}\n` +
    `🔰 ${T.status}: ${status}\n` +
    `📊 ${T.usage}: <b>${formatBytes(used)}</b> / ${u.quotaBytes ? formatBytes(u.quotaBytes) : T.unlimited}\n` +
    `${usageBar(used, u.quotaBytes)}\n` +
    `⏳ ${T.expiry}: ${exp}\n` +
    (u.deviceLimit ? `📱 ${T.devices}: ${u.deviceLimit}\n` : '') +
    `━━━━━━━━━━━━\n🔗 ${T.subFor}\n\n` +
    `<b>${T.subAuto}</b>\n<code>${h(urls.auto)}</code>\n\n` +
    `<b>sing-box</b>\n<code>${h(urls.singbox)}</code>\n\n` +
    `<b>Clash Meta</b>\n<code>${h(urls.clash)}</code>`
  );
}

function serviceRows(S: Session, u: User): InlineKeyboard {
  const T = S.T;
  const sub = subUrls(publicOrigin(S.ctx.settings, S.ctx.origin), u).auto;
  return [
    [{ text: T.bCopy, copy_text: { text: sub } }],
    [cb(T.bQr, 'm:qr'), cb(T.bRefresh, 'm:svc')],
    [cb(T.bGuide, 'm:guide'), cb(T.bHome, 'm:home')],
  ];
}

async function myService(S: Session) {
  const users = await S.ctx.store.users();
  const u = serviceFor(users, S.ctx.settings, S.chat, S.from.id);
  if (!u) {
    await show(S, S.T.noService, [S.ctx.settings.trial.enabled ? [cb(S.T.bTrial, 'm:trial')] : [], [cb(S.T.bHome, 'm:home')]]);
    return 'svc-none';
  }
  await show(S, await serviceCard(S.ctx, u, S.lang, S.now), serviceRows(S, u));
  return 'svc';
}

async function sendQr(S: Session, u: User, rows: InlineKeyboard) {
  const sub = subUrls(publicOrigin(S.ctx.settings, S.ctx.origin), u).auto;
  const caption = `📷 <b>${h(u.name)}</b>\n<code>${h(sub)}</code>`;
  try {
    const png = await qrPng(sub, 8);
    await S.tg.sendFile('sendPhoto', S.chat, 'photo', png, 'maximus-qr.png', 'image/png', caption, rows);
  } catch {
    await S.tg.sendMessage(S.chat, caption, kb(rows));
  }
}

function channelUrl(ch: string): string | null {
  const c = ch.trim();
  if (/^@[A-Za-z0-9_]{4,64}$/.test(c)) return `https://t.me/${c.slice(1)}`;
  if (/^https:\/\/t\.me\/[\w+\-/]{2,80}$/.test(c)) return c;
  return null;
}

/** Channel identifier for getChatMember: @username or numeric id (a t.me link maps to @name). */
function channelId(ch: string): string | null {
  const c = ch.trim();
  if (/^@[A-Za-z0-9_]{4,64}$/.test(c) || /^-100\d{5,20}$/.test(c)) return c;
  const m = c.match(/^https:\/\/t\.me\/([A-Za-z0-9_]{4,64})$/);
  return m ? `@${m[1]}` : null;
}

export async function isChannelMember(tg: Telegram, channel: string, uid: number): Promise<boolean> {
  const id = channelId(channel);
  if (!id) return true; // nothing usable configured
  try {
    const m = await tg.getChatMember(id, uid);
    return ['creator', 'administrator', 'member'].includes(m.status) || (m.status === 'restricted' && !!m.is_member);
  } catch {
    // Bot is not an admin of the channel (or the id is wrong): fail closed, the admin sees it.
    return false;
  }
}

async function trial(S: Session, recheck = false) {
  const T = S.T;
  const s = S.ctx.settings;
  if (S.chatType !== 'private') {
    await show(S, T.trialPrivate, [[cb(T.bHome, 'm:home')]]);
    return 'trial-private';
  }
  if (!s.trial.enabled) {
    if (S.editId) S.toast = { text: T.trialOff, alert: true };
    else await show(S, T.trialOff, [[cb(T.bHome, 'm:home')]]);
    return 'trial-off';
  }
  if (s.bot.channel && !(await isChannelMember(S.tg, s.bot.channel, S.from.id))) {
    if (recheck) S.toast = { text: T.notJoined, alert: true };
    const link = channelUrl(s.bot.channel);
    await show(S, T.joinFirst(h(s.bot.channel)), [link ? [url(T.bJoin, link)] : [], [cb(T.bJoined, 't:chk')], [cb(T.bHome, 'm:home')]]);
    return 'trial-join';
  }
  const r = await issueTrial(S.ctx.store, s, S.from.id, S.from.username || S.from.first_name || '', S.now);
  if (!r.ok) {
    const wait = fmtDuration(r.retryInMs ?? 0, S.lang);
    const text = r.reason === 'today' ? T.trialToday(wait) : r.reason === 'cap' ? T.trialCap(wait) : r.reason === 'busy' ? T.trialBusy : T.trialOff;
    const rows: InlineKeyboard = [r.user ? [cb(T.bService, 'm:svc')] : [], [cb(T.bHome, 'm:home')]];
    await show(S, text, rows);
    return `trial-${r.reason}`;
  }
  const head = r.reused ? T.trialReuse : T.trialOk(formatBytes(r.user.quotaBytes), Math.round((r.user.expireAt - r.user.createdAt) / 3_600_000));
  await show(S, `${head}\n\n${await serviceCard(S.ctx, r.user, S.lang, S.now)}`, serviceRows(S, r.user));
  return r.reused ? 'trial-reused' : 'trial-ok';
}

async function guide(S: Session, appId?: string) {
  const T = S.T;
  if (!appId) {
    const rows: InlineKeyboard = [];
    for (let i = 0; i < APPS.length; i += 2) rows.push(APPS.slice(i, i + 2).map((a) => cb(a.name, `g:${a.id}`)));
    rows.push([cb(T.bHome, 'm:home')]);
    await show(S, T.guideTitle, rows);
    return 'guide';
  }
  const app = APPS.find((a) => a.id === appId);
  if (!app) return guide(S);
  const users = await S.ctx.store.users();
  const u = serviceFor(users, S.ctx.settings, S.chat, S.from.id);
  let link = '';
  if (u) {
    const urls = subUrls(publicOrigin(S.ctx.settings, S.ctx.origin), u);
    link = `\n\n🔗 <code>${h(app.format === 'singbox' ? urls.singbox : app.format === 'clash' ? urls.clash : urls.auto)}</code>`;
  }
  await show(S, `<b>${h(app.name)}</b>\n\n${S.lang === 'fa' ? app.fa : app.en}${link}${T.guideCommon}`, [
    [url(S.lang === 'fa' ? '⬇️ دانلود' : '⬇️ Download', app.url)],
    [cb(T.bBack, 'm:guide'), cb(T.bHome, 'm:home')],
  ]);
  return `guide-${app.id}`;
}

export function supportLink(v: string): string | null {
  const s = v.trim();
  if (/^@[A-Za-z0-9_]{4,64}$/.test(s)) return `https://t.me/${s.slice(1)}`;
  if (/^https:\/\/[\w.\-]+(\/[\w\-./?=&%+#@~]*)?$/.test(s)) return s;
  return null;
}

async function support(S: Session) {
  const link = supportLink(S.ctx.settings.bot.supportUrl || '');
  if (!link) {
    await show(S, S.T.supportNone, [[cb(S.T.bHome, 'm:home')]]);
    return 'support-none';
  }
  await show(S, S.T.supportText, [[url(S.T.bSupportOpen, link)], [cb(S.T.bHome, 'm:home')]]);
  return 'support';
}

async function about(S: Session) {
  await show(S, `${S.T.about(VERSION)}\n\n🆔 ${S.T.yourId}: <code>${S.chat}</code>`, [
    [url('▶️ YouTube', LINKS.youtube), url('✈️ Telegram', LINKS.telegram)],
    [url('💻 GitHub', LINKS.github)],
    [cb(S.T.bHome, 'm:home')],
  ]);
  return 'about';
}

async function langMenu(S: Session) {
  await show(S, S.T.langPick, [[cb('🇮🇷 فارسی', 'l:fa'), cb('🇬🇧 English', 'l:en')], [cb(S.T.bHome, 'm:home')]]);
  return 'lang';
}

// ---------- admin menu ----------
const PAGE = 8;

function adminRows(S: Session): InlineKeyboard {
  const T = S.T;
  return [
    [cb(T.aStatus, 'a:st'), cb(T.aUsers, 'a:u:0')],
    [cb(T.aAdd, 'a:add'), cb(T.aTrial, 'a:ts')],
    [cb(S.ctx.settings.trial.enabled ? T.aTrialOn : T.aTrialOff, 'a:tt'), cb(T.aBroadcast, 'a:bc')],
    [cb(T.bHome, 'm:home')],
  ];
}

async function statusText(ctx: BotContext): Promise<string> {
  const st = await statusSummary(ctx.store);
  return (
    `📈 <b>Status</b> v${st.version}\n👥 Users: ${st.users} (enabled ${st.enabledUsers}, active 24h ${st.active24h})\n` +
    `⬆️ ${formatBytes(st.up)} · ⬇️ ${formatBytes(st.down)}\n🖥 Servers: ${st.serversOnline}/${st.servers} online\n🌐 Domains: ${st.domains} · Clean IPs: ${st.cleanIPs}`
  );
}

async function adminUsers(S: Session, page: number) {
  const users = await S.ctx.store.users(true);
  if (!users.length) {
    await show(S, S.T.aNoUsers, [[cb(S.T.aAdd, 'a:add')], [cb(S.T.bBack, 'a:home')]]);
    return 'a-users';
  }
  const pages = Math.max(1, Math.ceil(users.length / PAGE));
  const p = Math.min(pages - 1, Math.max(0, page));
  const slice = users.slice(p * PAGE, p * PAGE + PAGE);
  const rows: InlineKeyboard = await Promise.all(
    slice.map(async (u) => {
      const st = await S.ctx.store.stats(u.id);
      const dead = !u.enabled || isExpired(u, S.now);
      const label = `${dead ? '🔴' : '🟢'}${u.trial ? '🎁' : ''} ${u.name} · ${formatBytes(st.up + st.down)}/${u.quotaBytes ? formatBytes(u.quotaBytes) : '∞'} · ${fmtExpiry(u, S.now)}`;
      return [cb(label.slice(0, 60), `a:v:${u.id}`)];
    }),
  );
  const nav = [];
  if (p > 0) nav.push(cb('◀️', `a:u:${p - 1}`));
  if (p < pages - 1) nav.push(cb('▶️', `a:u:${p + 1}`));
  rows.push(nav, [cb(S.T.aAdd, 'a:add'), cb(S.T.bBack, 'a:home')]);
  await show(S, S.T.aUsersTitle(users.length, p + 1, pages), rows);
  return 'a-users';
}

async function adminUser(S: Session, id: string, prefix = '') {
  const users = await S.ctx.store.users(true);
  const u = users.find((x) => x.id === id);
  if (!u) return adminUsers(S, 0);
  await show(S, `${prefix}${await serviceCard(S.ctx, u, S.lang, S.now)}\n\n🔑 code: <code>${h(u.code)}</code>`, [
    [cb('➕ 7d', `a:r:${u.id}:7`), cb('➕ 30d', `a:r:${u.id}:30`), cb('➕ 90d', `a:r:${u.id}:90`)],
    [cb(S.T.bQr, `a:q:${u.id}`), cb('🗑', `a:d:${u.id}`)],
    [cb(S.T.bBack, 'a:u:0'), cb('👑', 'a:home')],
  ]);
  return 'a-user';
}

async function trialStatsView(S: Session) {
  const t = S.ctx.settings.trial;
  const st = await trialStats(S.ctx.store, S.now);
  const cap = t.dailyCap > 0 ? String(t.dailyCap) : '∞';
  await show(S, S.T.aTrialStats(st.today, st.active, st.total, t.enabled, `${t.quotaGB} GB`, t.hours, cap, h(S.ctx.settings.bot.channel || '—')), [
    [cb(t.enabled ? S.T.aTrialOn : S.T.aTrialOff, 'a:tt'), cb('🔄', 'a:ts')],
    [cb(S.T.bBack, 'a:home')],
  ]);
  return 'a-trial';
}

// ---------- broadcast (batched: free Workers allow 50 subrequests per invocation) ----------
export const BC_BATCH = 40;
const BC_DRAFT = (chat: number) => `mx:bcdraft:${chat}`;
export const BC_QUEUE = 'mx:bcq';

interface BcQueue {
  text: string;
  ids: string[];
  sent: number;
  fail: number;
  by: number;
}

export async function broadcastRecipients(store: Store, settings: Settings): Promise<string[]> {
  const set = new Set<string>(Object.keys(settings.bot.links));
  for (const u of await store.users()) if (u.tgUserId) set.add(String(u.tgUserId));
  return [...set].filter((x) => /^-?\d{3,20}$/.test(x));
}

/** Sends the next batch of a queued broadcast. Returns what is left. */
export async function drainBroadcast(store: Store, tg: Telegram, batch = BC_BATCH): Promise<BcQueue | null> {
  const raw = await store.getText(BC_QUEUE);
  if (!raw) return null;
  const q = JSON.parse(raw) as BcQueue;
  const now = q.ids.splice(0, batch);
  for (const id of now) {
    try {
      await tg.sendMessage(id, q.text);
      q.sent++;
    } catch {
      q.fail++;
    }
  }
  if (q.ids.length) await store.putText(BC_QUEUE, JSON.stringify(q), 3 * 86_400);
  else await store.delKey(BC_QUEUE);
  return q;
}

async function broadcastConfirm(S: Session) {
  const text = await S.ctx.store.getText(BC_DRAFT(S.chat));
  if (!text) {
    await show(S, S.T.aBcHelp, [[cb(S.T.bBack, 'a:home')]]);
    return 'a-bc-none';
  }
  const ids = await broadcastRecipients(S.ctx.store, S.ctx.settings);
  if (!ids.length) {
    await show(S, S.T.aBcNone, [[cb(S.T.bBack, 'a:home')]]);
    return 'a-bc-empty';
  }
  await S.ctx.store.delKey(BC_DRAFT(S.chat));
  await S.ctx.store.putText(BC_QUEUE, JSON.stringify({ text, ids, sent: 0, fail: 0, by: S.chat } satisfies BcQueue), 3 * 86_400);
  return broadcastMore(S);
}

async function broadcastMore(S: Session) {
  const q = await drainBroadcast(S.ctx.store, S.tg);
  if (!q) {
    await show(S, S.T.aBcCancelled, [[cb(S.T.bBack, 'a:home')]]);
    return 'a-bc-none';
  }
  await show(S, S.T.aBcDone(q.sent, q.fail, q.ids.length), [q.ids.length ? [cb(S.T.aBcMore, 'a:bcm')] : [], [cb(S.T.bBack, 'a:home')]]);
  return q.ids.length ? 'a-bc-partial' : 'a-bc-done';
}

// ---------- callback router ----------
export function parseCallback(data: string): { scope: 'm' | 'l' | 'g' | 't' | 'a' | '?'; parts: string[] } {
  const parts = data.split(':');
  const scope = parts.shift() || '';
  return { scope: (['m', 'l', 'g', 't', 'a'].includes(scope) ? scope : '?') as 'm', parts };
}

async function routeCallback(S: Session, data: string): Promise<string> {
  const { scope, parts } = parseCallback(data);
  const [a, b, c] = parts;
  if (scope === 'm') {
    switch (a) {
      case 'home': return home(S);
      case 'trial': return trial(S);
      case 'svc': return myService(S);
      case 'guide': return guide(S);
      case 'sup': return support(S);
      case 'lang': return langMenu(S);
      case 'about': return about(S);
      case 'qr': {
        const u = serviceFor(await S.ctx.store.users(), S.ctx.settings, S.chat, S.from.id);
        if (!u) return myService(S);
        await sendQr(S, u, [[cb(S.T.bService, 'm:svc'), cb(S.T.bHome, 'm:home')]]);
        return 'qr';
      }
    }
    return home(S);
  }
  if (scope === 'l' && (a === 'fa' || a === 'en')) {
    await setLang(S.ctx, S.from.id, a);
    S.lang = a;
    S.T = BOT_TEXT[a];
    S.toast = { text: S.T.langSet };
    await home(S);
    return `lang-${a}`;
  }
  if (scope === 'g') return guide(S, a);
  if (scope === 't' && a === 'chk') return trial(S, true);
  if (scope === 'a') {
    if (!S.admin) {
      S.toast = { text: S.T.aDenied, alert: true };
      return 'a-denied';
    }
    const store = S.ctx.store;
    switch (a) {
      case 'home':
        await show(S, S.T.adminTitle, adminRows(S));
        return 'a-home';
      case 'st':
        await show(S, await statusText(S.ctx), [[cb('🔄', 'a:st'), cb(S.T.bBack, 'a:home')]]);
        return 'a-status';
      case 'u':
        return adminUsers(S, parseInt(b || '0', 10) || 0);
      case 'v':
        return adminUser(S, b || '');
      case 'r': {
        const days = [7, 30, 90].includes(Number(c)) ? Number(c) : 30;
        try {
          const u = await renewUser(store, b || '', days);
          S.toast = { text: `🔄 +${days}d` };
          return adminUser(S, u.id, `${S.T.aRenewed(h(u.name))}\n\n`);
        } catch {
          return adminUsers(S, 0);
        }
      }
      case 'q': {
        const u = (await store.users()).find((x) => x.id === b);
        if (!u) return adminUsers(S, 0);
        await sendQr(S, u, [[cb(S.T.bBack, `a:v:${u.id}`)]]);
        return 'a-qr';
      }
      case 'd': {
        const u = (await store.users()).find((x) => x.id === b);
        if (!u) return adminUsers(S, 0);
        await show(S, S.T.aDelAsk(h(u.name)), [[cb(S.T.aYesDel, `a:dy:${u.id}`), cb(S.T.aNo, `a:v:${u.id}`)]]);
        return 'a-del-ask';
      }
      case 'dy': {
        const u = (await store.users(true)).find((x) => x.id === b);
        if (!u) return adminUsers(S, 0);
        await removeUser(store, u.id);
        S.toast = { text: S.T.aDeleted(u.name).replace(/<\/?b>/g, '') };
        await show(S, S.T.aDeleted(h(u.name)), [[cb(S.T.aUsers, 'a:u:0'), cb('👑', 'a:home')]]);
        return 'a-deleted';
      }
      case 'add':
        await show(S, S.T.aAddTitle, [
          [cb('7d · 10 GB', 'a:ap:7:10'), cb('30d · 50 GB', 'a:ap:30:50')],
          [cb('30d · ∞', 'a:ap:30:0'), cb('90d · 150 GB', 'a:ap:90:150')],
          [cb(S.T.bBack, 'a:home')],
        ]);
        return 'a-add';
      case 'ap': {
        const days = Math.min(3650, Math.max(1, Number(b) || 30));
        const gb = Math.min(100_000, Math.max(0, Number(c) || 0));
        const u = await createUser(store, { name: `u-${randomToken(5)}`, days, quotaGB: gb });
        return adminUser(S, u.id, `${S.T.aCreated(h(u.name))}\n\n`);
      }
      case 'ts':
        return trialStatsView(S);
      case 'tt': {
        const s = await store.settings(true);
        s.trial.enabled = !s.trial.enabled;
        await store.saveSettings(s);
        S.ctx.settings = s;
        S.toast = { text: s.trial.enabled ? S.T.aTrialOn : S.T.aTrialOff };
        return trialStatsView(S);
      }
      case 'bc':
        await show(S, S.T.aBcHelp, [[cb(S.T.bBack, 'a:home')]]);
        return 'a-bc-help';
      case 'bcy':
        return broadcastConfirm(S);
      case 'bcm':
        return broadcastMore(S);
      case 'bcn':
        await store.delKey(BC_DRAFT(S.chat));
        await show(S, S.T.aBcCancelled, [[cb(S.T.bBack, 'a:home')]]);
        return 'a-bc-cancel';
    }
    await show(S, S.T.adminTitle, adminRows(S));
    return 'a-home';
  }
  return home(S);
}

async function session(ctx: BotContext, tg: Telegram, msg: TgMessage, from: TgUser): Promise<Session> {
  const lang = await langOf(ctx, from);
  return {
    tg,
    ctx,
    chat: msg.chat.id,
    chatType: msg.chat.type,
    from,
    lang,
    T: BOT_TEXT[lang],
    admin: isAdmin(ctx.settings, msg.chat.id),
    now: ctx.now ? ctx.now() : Date.now(),
  };
}

async function handleCallback(tg: Telegram, q: NonNullable<TgUpdate['callback_query']>, ctx: BotContext): Promise<string> {
  if (!q.message) {
    await tg.answerCallbackQuery(q.id).catch(() => {});
    return 'cb-nomsg';
  }
  const S = await session(ctx, tg, q.message, q.from);
  S.editId = q.message.message_id;
  S.editIsPhoto = !!q.message.photo;
  let out = 'cb-error';
  try {
    out = await routeCallback(S, String(q.data || '').slice(0, 64));
  } finally {
    await tg.answerCallbackQuery(q.id, S.toast?.text, S.toast?.alert).catch(() => {});
  }
  return `cb:${out}`;
}

// ---------- legacy admin helper (photo + caption) ----------
async function sendSub(tg: Telegram, chat: number, ctx: BotContext, u: User) {
  const urls = subUrls(publicOrigin(ctx.settings, ctx.origin), u);
  const st = await ctx.store.stats(u.id);
  const used = st.up + st.down;
  const caption =
    `👤 <b>${h(u.name)}</b> ${u.enabled ? '✅' : '⛔'}\n` +
    `📊 ${formatBytes(used)} / ${u.quotaBytes ? formatBytes(u.quotaBytes) : '∞'} · ⏳ ${fmtExpiry(u)}\n\n` +
    `🔗 <b>Subscription</b> (v2rayNG / Hiddify / Streisand):\n<code>${h(urls.auto)}</code>\n\n` +
    `sing-box: <code>${h(urls.singbox)}</code>\nClash Meta: <code>${h(urls.clash)}</code>`;
  try {
    const png = await qrPng(urls.auto, 8);
    await tg.sendFile('sendPhoto', chat, 'photo', png, 'maximus-qr.png', 'image/png', caption);
  } catch {
    await tg.sendMessage(chat, caption);
  }
}

const PUBLIC_CMDS = new Set(['/start', '/menu', '/help', '/trial', '/service', '/myservice', '/guide', '/support', '/lang', '/language', '/about', '/id']);

async function publicCommand(S: Session, cmd: string): Promise<string | null> {
  switch (cmd) {
    case '/start':
    case '/menu':
      return home(S);
    case '/trial':
      return trial(S);
    case '/service':
    case '/myservice':
      return myService(S);
    case '/guide':
      return guide(S);
    case '/support':
      return support(S);
    case '/lang':
    case '/language':
      return langMenu(S);
    case '/about':
      return about(S);
    case '/id':
      await S.tg.sendMessage(S.chat, `🆔 ${S.T.yourId}: <code>${S.chat}</code>`);
      return 'id';
  }
  return null;
}

export async function handleUpdate(update: TgUpdate, ctx: BotContext): Promise<string> {
  const tg = new Telegram(ctx.token, ctx.fetcher);
  if (update.callback_query) return handleCallback(tg, update.callback_query, ctx);
  const msg = update.message;
  if (!msg || !msg.text) return 'ignored';
  const from: TgUser = msg.from ?? { id: msg.chat.id };
  if (from.is_bot) return 'ignored';
  const chat = msg.chat.id;
  const [rawCmd, ...args] = msg.text.trim().split(/\s+/);
  let cmd = rawCmd.replace(/@\w+$/, '').toLowerCase();
  const s = ctx.settings;
  const S = await session(ctx, tg, msg, from);

  if (!S.admin) {
    if (cmd === '/start' && args[0] === 'trial') return trial(S);
    if (s.bot.userMode) {
      if (cmd === '/start' && args[0]) cmd = '/code';
      const r = await userMode(S, cmd, args);
      if (r) return r;
    }
    if (cmd === '/help') return home(S);
    const r = await publicCommand(S, cmd);
    if (r) return r;
    if (!s.bot.userMode && !s.trial.enabled) return 'not-admin';
    await tg.sendMessage(chat, S.T.unknown);
    return 'unknown-user';
  }

  if (cmd === '/about') {
    await tg.sendMessage(chat, ABOUT);
    return 'about';
  }
  if (cmd !== '/help' && PUBLIC_CMDS.has(cmd)) {
    const r = await publicCommand(S, cmd);
    if (r) return r;
  }

  const users = await ctx.store.users(true);
  switch (cmd) {
    case '/help': {
      await tg.sendMessage(
        chat,
        `🛡 <b>${PRODUCT}</b> — <i>${MOTTO.en}</i>\n\n` + ADMIN_COMMANDS.map((c) => `/${c.command} — ${h(c.description)}`).join('\n'),
        kb([[cb(S.T.bAdmin, 'a:home')]]),
      );
      return 'help';
    }
    case '/admin': {
      await show(S, S.T.adminTitle, adminRows(S));
      return 'a-home';
    }
    case '/broadcast': {
      const text = msg.text.trim().slice(rawCmd.length).trim();
      if (!text) {
        await tg.sendMessage(chat, S.T.aBcHelp);
        return 'usage';
      }
      const body = text.slice(0, 3500);
      await ctx.store.putText(BC_DRAFT(chat), body, 900);
      const n = (await broadcastRecipients(ctx.store, s)).length;
      await tg.sendMessage(chat, `${S.T.aBcPreview(n)}\n${h(body)}`, kb([[cb(S.T.aBcSend, 'a:bcy'), cb(S.T.aBcCancel, 'a:bcn')]]));
      return 'bc-preview';
    }
    case '/status': {
      await tg.sendMessage(chat, await statusText(ctx), kb([[cb('🔄', 'a:st'), cb('👑', 'a:home')]]));
      return 'status';
    }
    case '/users': {
      if (!users.length) {
        await tg.sendMessage(chat, 'No users yet. /add name 30 50');
        return 'users';
      }
      const lines = await Promise.all(
        users.slice(0, 60).map(async (u) => {
          const st = await ctx.store.stats(u.id);
          return `${u.enabled ? '🟢' : '🔴'}${u.trial ? '🎁' : ''} <b>${h(u.name)}</b> · ${formatBytes(st.up + st.down)}/${u.quotaBytes ? formatBytes(u.quotaBytes) : '∞'} · ${fmtExpiry(u)}`;
        }),
      );
      await tg.sendMessage(chat, `👥 <b>Users</b> (${users.length})\n` + lines.join('\n'), kb([[cb(S.T.aUsers, 'a:u:0')]]));
      return 'users';
    }
    case '/add': {
      if (!args[0]) {
        await tg.sendMessage(chat, 'Usage: /add &lt;name&gt; [days] [GB]');
        return 'usage';
      }
      try {
        const u = await createUser(ctx.store, { name: args[0], days: parseFloat(args[1] || '0'), quotaGB: parseFloat(args[2] || '0') });
        await tg.sendMessage(chat, `✅ User <b>${h(u.name)}</b> created.`);
        await sendSub(tg, chat, ctx, u);
      } catch (e) {
        await tg.sendMessage(chat, `⚠️ ${h((e as Error).message)}`);
      }
      return 'add';
    }
    case '/del':
    case '/remove': {
      const u = args[0] ? findUser(users, args[0]) : undefined;
      if (!u) {
        await tg.sendMessage(chat, 'User not found.');
        return 'notfound';
      }
      await removeUser(ctx.store, u.id);
      await tg.sendMessage(chat, `🗑 Removed <b>${h(u.name)}</b>.`);
      return 'del';
    }
    case '/renew': {
      const u = args[0] ? findUser(users, args[0]) : undefined;
      const days = parseFloat(args[1] || '');
      if (!u || !Number.isFinite(days)) {
        await tg.sendMessage(chat, 'Usage: /renew &lt;name&gt; &lt;days&gt; [GB]');
        return 'usage';
      }
      const gb = args[2] !== undefined ? parseFloat(args[2]) : undefined;
      const r = await renewUser(ctx.store, u.id, days, Number.isFinite(gb as number) ? gb : undefined);
      await tg.sendMessage(chat, `🔄 <b>${h(r.name)}</b> renewed · ⏳ ${fmtExpiry(r)} · ${r.quotaBytes ? formatBytes(r.quotaBytes) : '∞'} (traffic reset)`);
      return 'renew';
    }
    case '/sub':
    case '/qr': {
      const u = args[0] ? findUser(users, args[0]) : users[0];
      if (!u) {
        await tg.sendMessage(chat, 'User not found.');
        return 'notfound';
      }
      await sendSub(tg, chat, ctx, u);
      return 'sub';
    }
    case '/servers': {
      const servers = await ctx.store.servers();
      await tg.sendMessage(
        chat,
        servers.length
          ? `🖥 <b>Servers</b>\n` + servers.map((x) => `${x.status === 'online' ? '🟢' : '🟡'} <b>${h(x.name)}</b> ${h(x.ip || 'pending')} · ${x.links.length} link(s)`).join('\n')
          : 'No personal servers yet. Add one in the panel → Servers.',
      );
      return 'servers';
    }
    case '/scan': {
      const r = await ctx.store.scan();
      await tg.sendMessage(
        chat,
        r && r.results.length
          ? `🔎 <b>Clean IP scan</b> (${new Date(r.at).toISOString().slice(0, 16)} UTC)\n` + r.results.slice(0, 15).map((x) => `<code>${h(x.ip)}</code> · ${x.ms} ms`).join('\n') + `\n\nApplied clean IPs: ${s.cleanIPs.length}`
          : 'No scan yet. Run the scanner from the panel on the network you want to test (results depend on that network).',
      );
      return 'scan';
    }
    case '/backup': {
      const b = await buildBackup(ctx.store);
      const data = new TextEncoder().encode(JSON.stringify(b, null, 2));
      await tg.sendFile('sendDocument', chat, 'document', data, `maximus-backup-${new Date().toISOString().slice(0, 10)}.json`, 'application/json', '🗄 Backup (contains secrets — keep it private)');
      return 'backup';
    }
    default:
      await tg.sendMessage(chat, 'Unknown command. /help', kb([[cb(S.T.bAdmin, 'a:home')]]));
      return 'unknown';
  }
}

/** Code-linking commands of user mode. Returns null when the command is not one of them. */
async function userMode(S: Session, cmd: string, args: string[]): Promise<string | null> {
  const { ctx, tg, chat } = S;
  if (cmd === '/code' || cmd === '/login') {
    const users = await ctx.store.users(true);
    const settings = await ctx.store.settings(true);
    const code = (args[0] || '').toUpperCase();
    const u = users.find((x) => x.code && safeEqual(x.code, code));
    if (!u) {
      await tg.sendMessage(chat, S.T.badCode);
      return 'user-badcode';
    }
    settings.bot.links[String(chat)] = u.id;
    await ctx.store.saveSettings(settings);
    ctx.settings = settings;
    await show(S, `${S.T.linked(h(u.name))}\n\n${await serviceCard(ctx, u, S.lang, S.now)}`, serviceRows(S, u));
    return 'user-linked';
  }
  if (cmd === '/usage' || cmd === '/sub' || cmd === '/logout') {
    const settings = await ctx.store.settings(true);
    const linkedId = settings.bot.links[String(chat)];
    const linked = linkedId ? (await ctx.store.users(true)).find((u) => u.id === linkedId) : undefined;
    if (!linked) {
      await show(S, S.T.noService, [[cb(S.T.bHome, 'm:home')]]);
      return 'user-unlinked';
    }
    if (cmd === '/logout') {
      delete settings.bot.links[String(chat)];
      await ctx.store.saveSettings(settings);
      ctx.settings = settings;
      await tg.sendMessage(chat, S.T.unlinked);
      return 'user-logout';
    }
    if (cmd === '/usage') {
      const st = await ctx.store.stats(linked.id);
      await tg.sendMessage(chat, `📊 ${formatBytes(st.up + st.down)} / ${linked.quotaBytes ? formatBytes(linked.quotaBytes) : '∞'}\n${usageBar(st.up + st.down, linked.quotaBytes)}\n⏳ ${fmtExpiry(linked)}`);
      return 'user-usage';
    }
    await show(S, await serviceCard(ctx, linked, S.lang, S.now), serviceRows(S, linked));
    return 'user-sub';
  }
  return null;
}

export const _GB = GB;
