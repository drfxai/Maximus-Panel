// Telegram bot: admin commands + optional self-service user mode.
// Webhook: POST /bot/<secret> with header X-Telegram-Bot-Api-Secret-Token.
// Copyright (c) 2026 DrFXAi. All rights reserved.
import type { Store } from '../store.ts';
import type { Settings, User } from '../types.ts';
import { Telegram, escapeHtml as h, type TgUpdate } from './telegram.ts';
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
import { formatBytes, safeEqual } from '../util/bytes.ts';
import { ECHO, LINKS, MOTTO, PRODUCT, VERSION } from '../brand.ts';

export interface BotContext {
  store: Store;
  settings: Settings;
  token: string;
  origin: string;
  fetcher?: typeof fetch;
}

export const ADMIN_COMMANDS = [
  { command: 'status', description: 'Panel status' },
  { command: 'users', description: 'List users' },
  { command: 'add', description: 'add <name> [days] [GB]' },
  { command: 'del', description: 'del <name>' },
  { command: 'renew', description: 'renew <name> <days> [GB]' },
  { command: 'sub', description: 'sub <name> — links + QR' },
  { command: 'servers', description: 'Own servers' },
  { command: 'scan', description: 'Last clean-IP scan' },
  { command: 'backup', description: 'Download backup' },
  { command: 'about', description: 'About Maximus' },
];

function fmtExpiry(u: User): string {
  if (!u.expireAt) return '∞';
  const d = Math.ceil((u.expireAt - Date.now()) / 86_400_000);
  return d > 0 ? `${d}d` : 'expired';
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

export async function handleUpdate(update: TgUpdate, ctx: BotContext): Promise<string> {
  const msg = update.message;
  if (!msg || !msg.text) return 'ignored';
  const tg = new Telegram(ctx.token, ctx.fetcher);
  const chat = msg.chat.id;
  const [rawCmd, ...args] = msg.text.trim().split(/\s+/);
  const cmd = rawCmd.replace(/@\w+$/, '').toLowerCase();
  const s = ctx.settings;

  if (cmd === '/about') {
    await tg.sendMessage(chat, ABOUT);
    return 'about';
  }

  if (!isAdmin(s, chat)) {
    if (!s.bot.userMode) {
      if (cmd === '/start' || cmd === '/id') await tg.sendMessage(chat, `🛡 ${PRODUCT}\nYour chat id: <code>${chat}</code>\n\n${MOTTO.en}`);
      return 'not-admin';
    }
    return userMode(tg, chat, cmd, args, ctx);
  }

  const users = await ctx.store.users(true);
  switch (cmd) {
    case '/start':
    case '/help': {
      await tg.sendMessage(
        chat,
        `🛡 <b>${PRODUCT}</b> — <i>${MOTTO.en}</i>\n\n` + ADMIN_COMMANDS.map((c) => `/${c.command} — ${h(c.description)}`).join('\n'),
      );
      return 'help';
    }
    case '/status': {
      const st = await statusSummary(ctx.store);
      await tg.sendMessage(
        chat,
        `📈 <b>Status</b> v${st.version}\n👥 Users: ${st.users} (enabled ${st.enabledUsers}, active 24h ${st.active24h})\n` +
          `⬆️ ${formatBytes(st.up)} · ⬇️ ${formatBytes(st.down)}\n🖥 Servers: ${st.serversOnline}/${st.servers} online\n🌐 Domains: ${st.domains} · Clean IPs: ${st.cleanIPs}`,
      );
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
          return `${u.enabled ? '🟢' : '🔴'} <b>${h(u.name)}</b> · ${formatBytes(st.up + st.down)}/${u.quotaBytes ? formatBytes(u.quotaBytes) : '∞'} · ${fmtExpiry(u)}`;
        }),
      );
      await tg.sendMessage(chat, `👥 <b>Users</b> (${users.length})\n` + lines.join('\n'));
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
      await tg.sendMessage(chat, 'Unknown command. /help');
      return 'unknown';
  }
}

async function userMode(tg: Telegram, chat: number, cmd: string, args: string[], ctx: BotContext): Promise<string> {
  const users = await ctx.store.users(true);
  const settings = await ctx.store.settings(true);
  const linkedId = settings.bot.links[String(chat)];
  const linked = linkedId ? users.find((u) => u.id === linkedId) : undefined;
  if (cmd === '/start' && args[0]) cmd = '/code';
  if (cmd === '/code' || cmd === '/login') {
    const code = (args[0] || '').toUpperCase();
    const u = users.find((x) => x.code && safeEqual(x.code, code));
    if (!u) {
      await tg.sendMessage(chat, '❌ Invalid code. Ask your admin for your 8-character access code.');
      return 'user-badcode';
    }
    settings.bot.links[String(chat)] = u.id;
    await ctx.store.saveSettings(settings);
    await tg.sendMessage(chat, `✅ Linked to <b>${h(u.name)}</b>. Use /sub or /usage.`);
    return 'user-linked';
  }
  if (!linked) {
    await tg.sendMessage(chat, `🛡 ${PRODUCT}\nSend <code>/code YOURCODE</code> to get your subscription.\n\n${MOTTO.fa}`);
    return 'user-unlinked';
  }
  if (cmd === '/usage') {
    const st = await ctx.store.stats(linked.id);
    await tg.sendMessage(chat, `📊 ${formatBytes(st.up + st.down)} / ${linked.quotaBytes ? formatBytes(linked.quotaBytes) : '∞'}\n⏳ ${fmtExpiry(linked)}`);
    return 'user-usage';
  }
  if (cmd === '/logout') {
    delete settings.bot.links[String(chat)];
    await ctx.store.saveSettings(settings);
    await tg.sendMessage(chat, 'Unlinked.');
    return 'user-logout';
  }
  await sendSub(tg, chat, ctx, linked);
  return 'user-sub';
}

export const _GB = GB;
