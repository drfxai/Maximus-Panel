import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.ts';
import { handleUpdate, parseCallback, usageBar, drainBroadcast, BC_QUEUE, registerCommands, supportLink } from '../src/bot/bot.ts';
import { cleanupTrials, dayKey, issueTrial, msToNextDay, trialKey, trialCountKey } from '../src/bot/trial.ts';
import { Telegram } from '../src/bot/telegram.ts';
import { applyTrial } from '../src/panel/api.ts';
import { MemoryKV } from './helpers.ts';

const GB = 1024 ** 3;
const HOUR = 3_600_000;
// 2026-12-02 10:00 UTC
const T0 = Date.UTC(2026, 11, 2, 10, 0, 0);

async function setup(trial = true) {
  const kv = new MemoryKV();
  const store = new Store(kv as unknown as KVNamespace);
  const s = await store.settings(true);
  s.bot.token = '123456:TEST_TOKEN_abcdefghijklmnopqrstuvwxyz';
  s.bot.adminChatIds = ['42'];
  s.trial.enabled = trial;
  await store.saveSettings(s);
  return { kv, store, s };
}

function mockTelegram(opts: { member?: string; failEdit?: boolean } = {}) {
  const calls: { method: string; body: any }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    const method = String(url).split('/').pop()!;
    const body = init.body instanceof FormData ? Object.fromEntries([...init.body.keys()].map((k) => [k, (init.body as FormData).get(k)])) : JSON.parse(String(init.body));
    calls.push({ method, body });
    if (method === 'getChatMember') return new Response(JSON.stringify({ ok: true, result: { status: opts.member ?? 'member' } }));
    if (method === 'editMessageText' && opts.failEdit) return new Response(JSON.stringify({ ok: false, description: 'Bad Request: message to edit not found' }));
    return new Response(JSON.stringify({ ok: true, result: {} }));
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}

const msg = (text: string, chat = 7, from = chat) => ({ update_id: 1, message: { message_id: 5, chat: { id: chat, type: 'private' }, from: { id: from, first_name: 'Ali' }, text } });
const cbq = (data: string, chat = 7, from = chat) => ({
  update_id: 2,
  callback_query: { id: 'cb1', from: { id: from, first_name: 'Ali' }, data, message: { message_id: 9, chat: { id: chat, type: 'private' }, text: 'x' } },
});

// ---------- trial rules ----------

test('trial: one per Telegram user per UTC day, 24 h expiry, quota and device limit from settings', async () => {
  const { kv, store, s } = await setup();
  const r1 = await issueTrial(store, s, 1001, 'ali', T0);
  assert.ok(r1.ok && !r1.reused);
  const u = r1.ok ? r1.user : null!;
  assert.equal(u.trial, true);
  assert.equal(u.tgUserId, 1001);
  assert.equal(u.quotaBytes, 1 * GB, 'default quota 1 GB');
  assert.equal(u.deviceLimit, 1, 'default device limit 1');
  assert.equal(u.expireAt - u.createdAt, 24 * HOUR, 'expires 24 h after creation');
  // Marker stored with a TTL that reaches past the end of the UTC day.
  const key = trialKey(1001, T0);
  assert.equal(key, `mx:trial:1001:${dayKey(T0)}`);
  assert.ok(kv.data.has(key));
  assert.ok(kv.ttl.get(key)! >= Math.ceil(msToNextDay(T0) / 1000), 'marker TTL covers the rest of the day');
  assert.equal(kv.data.get(trialCountKey(T0)), '1');

  // Same day while the trial runs: the same account comes back, no second one.
  const r2 = await issueTrial(store, s, 1001, 'ali', T0 + HOUR);
  assert.ok(r2.ok && r2.reused && r2.user.id === u.id);
  assert.equal((await store.users(true)).filter((x) => x.trial).length, 1);

  // Same UTC day after it was disabled/used up: refused until tomorrow.
  const users = await store.users(true);
  users.find((x) => x.id === u.id)!.expireAt = T0 + 2 * HOUR;
  await store.saveUsers(users);
  const r3 = await issueTrial(store, s, 1001, 'ali', T0 + 3 * HOUR);
  assert.ok(!r3.ok && r3.reason === 'today');
  assert.ok(!r3.ok && r3.retryInMs! > 0 && r3.retryInMs! <= 24 * HOUR);

  // Next UTC day: a new trial, and the expired one is replaced in the same write.
  const tomorrow = Date.UTC(2026, 11, 3, 0, 5);
  const r4 = await issueTrial(store, s, 1001, 'ali', tomorrow);
  assert.ok(r4.ok && !r4.reused && r4.user.id !== u.id);
  const after = await store.users(true);
  assert.equal(after.filter((x) => x.tgUserId === 1001).length, 1, 'old expired trial removed');
});

test('trial: per user id, not per chat; disabled toggle; custom quota; global daily cap', async () => {
  const { store, s } = await setup();
  s.trial.quotaGB = 2.5;
  s.trial.hours = 24;
  s.trial.deviceLimit = 0;
  s.trial.dailyCap = 2;
  assert.ok((await issueTrial(store, s, 1, '', T0)).ok);
  const r = await issueTrial(store, s, 2, '', T0);
  assert.ok(r.ok && r.user.quotaBytes === Math.round(2.5 * GB) && r.user.deviceLimit === 0);
  const capped = await issueTrial(store, s, 3, '', T0);
  assert.ok(!capped.ok && capped.reason === 'cap');
  s.trial.enabled = false;
  const off = await issueTrial(store, s, 4, '', T0 + 86_400_000);
  assert.ok(!off.ok && off.reason === 'disabled');
});

test('trial: expired trials are cleaned (after grace) by the cron helper', async () => {
  const { store, s } = await setup();
  const r = await issueTrial(store, s, 9, '', T0);
  assert.ok(r.ok);
  assert.equal(await cleanupTrials(store, T0 + 25 * HOUR), 0, 'inside the 6 h grace');
  assert.equal(await cleanupTrials(store, T0 + 31 * HOUR), 1);
  assert.equal((await store.users(true)).length, 0);
});

test('trial settings are clamped', () => {
  const t = applyTrial({ enabled: false, quotaGB: 1, hours: 24, deviceLimit: 1, dailyCap: 0 }, { enabled: true, quotaGB: -3, hours: 9999, deviceLimit: 50, dailyCap: 12.4 });
  assert.deepEqual(t, { enabled: true, quotaGB: 0.05, hours: 168, deviceLimit: 10, dailyCap: 12 });
});

// ---------- callback routing ----------

test('callback data parsing', () => {
  assert.deepEqual(parseCallback('a:r:abc:30'), { scope: 'a', parts: ['r', 'abc', '30'] });
  assert.equal(parseCallback('zzz').scope, '?');
  assert.equal(usageBar(0, 0), '▱▱▱▱▱▱▱▱▱▱ ∞');
  assert.equal(usageBar(3, 10), '▰▰▰▱▱▱▱▱▱▱ 30%');
  assert.equal(supportLink('@help_desk'), 'https://t.me/help_desk');
  assert.equal(supportLink('javascript:alert(1)'), null);
});

test('bot: /start shows the inline menu; callbacks edit in place and are answered', async () => {
  const { store, s } = await setup();
  const { calls, fetcher } = mockTelegram();
  const ctx = { store, settings: s, token: s.bot.token, origin: 'https://mx.example', fetcher, now: () => T0 };
  assert.equal(await handleUpdate(msg('/start'), ctx), 'menu');
  const start = calls.at(-1)!;
  assert.equal(start.method, 'sendMessage');
  const datas = start.body.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data);
  for (const d of ['m:trial', 'm:svc', 'm:guide', 'm:sup', 'm:lang', 'm:about']) assert.ok(datas.includes(d), d);
  assert.ok(!datas.includes('a:home'), 'no admin button for users');
  assert.match(start.body.text, /ماکسیموس/, 'Persian by default');

  calls.length = 0;
  assert.equal(await handleUpdate(cbq('m:guide'), ctx), 'cb:guide');
  assert.equal(calls[0].method, 'editMessageText');
  assert.equal(calls[0].body.message_id, 9);
  assert.equal(calls.at(-1)!.method, 'answerCallbackQuery');

  // Language switch persists per Telegram user.
  assert.equal(await handleUpdate(cbq('l:en'), ctx), 'cb:lang-en');
  assert.equal(await store.getText('mx:tglang:7'), 'en');
  calls.length = 0;
  await handleUpdate(cbq('m:home'), ctx);
  assert.match(calls[0].body.text, /Welcome to Maximus/);

  // Service before any trial -> "no service" with the trial button.
  assert.equal(await handleUpdate(cbq('m:svc'), ctx), 'cb:svc-none');

  // Trial from the menu creates the account and shows the card with sub links.
  calls.length = 0;
  assert.equal(await handleUpdate(cbq('m:trial'), ctx), 'cb:trial-ok');
  const card = calls.find((c) => c.method === 'editMessageText')!.body;
  assert.match(card.text, /https:\/\/mx\.example\/sub\//);
  assert.match(card.text, /format=singbox/);
  assert.match(card.text, /format=clash/);
  assert.match(card.text, /▱/);
  assert.ok(card.reply_markup.inline_keyboard.flat().some((b: any) => b.copy_text?.text?.includes('/sub/')));
  assert.equal(await handleUpdate(cbq('m:svc'), ctx), 'cb:svc');
  assert.equal(await handleUpdate(cbq('m:qr'), ctx), 'cb:qr');
  assert.ok(calls.some((c) => c.method === 'sendPhoto'));

  // A second chat of the same Telegram user gets the same trial back (per user, not chat).
  assert.equal(await handleUpdate(cbq('m:trial', 7000, 7), ctx), 'cb:trial-reused');

  // Admin buttons are refused for users.
  calls.length = 0;
  assert.equal(await handleUpdate(cbq('a:st'), ctx), 'cb:a-denied');
  const ans = calls.find((c) => c.method === 'answerCallbackQuery')!.body;
  assert.equal(ans.show_alert, true);
});

test('bot: edit failure falls back to a new message', async () => {
  const { store, s } = await setup();
  const { calls, fetcher } = mockTelegram({ failEdit: true });
  const ctx = { store, settings: s, token: s.bot.token, origin: 'https://mx.example', fetcher };
  await handleUpdate(cbq('m:about'), ctx);
  assert.deepEqual(calls.map((c) => c.method), ['editMessageText', 'sendMessage', 'answerCallbackQuery']);
});

test('bot: forced channel join gates the trial', async () => {
  const { store, s } = await setup();
  s.bot.channel = '@maximus_news';
  const left = mockTelegram({ member: 'left' });
  const ctx = { store, settings: s, token: s.bot.token, origin: 'https://mx.example', fetcher: left.fetcher };
  assert.equal(await handleUpdate(cbq('m:trial'), ctx), 'cb:trial-join');
  const kbd = left.calls.find((c) => c.method === 'editMessageText')!.body.reply_markup.inline_keyboard.flat();
  assert.ok(kbd.some((b: any) => b.url === 'https://t.me/maximus_news'));
  assert.ok(kbd.some((b: any) => b.callback_data === 't:chk'));
  assert.equal((await store.users(true)).length, 0);
  const joined = mockTelegram({ member: 'member' });
  assert.equal(await handleUpdate(cbq('t:chk'), { ...ctx, fetcher: joined.fetcher }), 'cb:trial-ok');
  assert.equal(joined.calls.find((c) => c.method === 'getChatMember')!.body.chat_id, '@maximus_news');
});

test('bot: trial off -> alert; non-admin slash command rejected when bot is closed', async () => {
  const { store, s } = await setup(false);
  const { calls, fetcher } = mockTelegram();
  const ctx = { store, settings: s, token: s.bot.token, origin: 'https://mx.example', fetcher };
  assert.equal(await handleUpdate(cbq('m:trial'), ctx), 'cb:trial-off');
  assert.equal(calls.at(-1)!.body.show_alert, true);
  assert.equal(await handleUpdate(msg('/users'), ctx), 'not-admin');
});

test('bot: admin menu, paginated users, renew/delete with confirmation, toggle trial', async () => {
  const { store, s } = await setup(false);
  const { calls, fetcher } = mockTelegram();
  const ctx = { store, settings: s, token: s.bot.token, origin: 'https://mx.example', fetcher };
  for (let i = 0; i < 10; i++) await handleUpdate(msg(`/add user${i} 30 5`, 42), ctx);
  assert.equal(await handleUpdate(msg('/admin', 42), ctx), 'a-home');
  assert.equal(await handleUpdate(cbq('a:u:0', 42), ctx), 'cb:a-users');
  let kbd = calls.filter((c) => c.method === 'editMessageText').at(-1)!.body.reply_markup.inline_keyboard.flat();
  assert.equal(kbd.filter((b: any) => b.callback_data?.startsWith('a:v:')).length, 8, 'page size 8');
  assert.ok(kbd.some((b: any) => b.callback_data === 'a:u:1'));
  await handleUpdate(cbq('a:u:1', 42), ctx);
  kbd = calls.filter((c) => c.method === 'editMessageText').at(-1)!.body.reply_markup.inline_keyboard.flat();
  assert.equal(kbd.filter((b: any) => b.callback_data?.startsWith('a:v:')).length, 2);

  const u = (await store.users(true))[0];
  assert.equal(await handleUpdate(cbq(`a:v:${u.id}`, 42), ctx), 'cb:a-user');
  const before = u.expireAt;
  assert.equal(await handleUpdate(cbq(`a:r:${u.id}:7`, 42), ctx), 'cb:a-user');
  assert.ok((await store.users(true))[0].expireAt - before >= 7 * 86_400_000 - 1000);
  assert.equal(await handleUpdate(cbq(`a:d:${u.id}`, 42), ctx), 'cb:a-del-ask');
  assert.equal((await store.users(true)).length, 10, 'nothing deleted before confirm');
  assert.equal(await handleUpdate(cbq(`a:dy:${u.id}`, 42), ctx), 'cb:a-deleted');
  assert.equal((await store.users(true)).length, 9);

  assert.equal(await handleUpdate(cbq('a:ap:30:50', 42), ctx), 'cb:a-user');
  assert.equal((await store.users(true)).length, 10);

  assert.equal(await handleUpdate(cbq('a:tt', 42), ctx), 'cb:a-trial');
  assert.equal((await store.settings(true)).trial.enabled, true);
  assert.equal(await handleUpdate(cbq('a:st', 42), ctx), 'cb:a-status');
});

test('bot: broadcast needs confirmation and is sent in batches', async () => {
  const { store, s } = await setup();
  const { calls, fetcher } = mockTelegram();
  const ctx = { store, settings: s, token: s.bot.token, origin: 'https://mx.example', fetcher };
  for (let i = 0; i < 45; i++) await issueTrial(store, s, 5000 + i, '', T0);
  assert.equal(await handleUpdate(msg('/broadcast Hello <b>all</b>', 42), ctx), 'bc-preview');
  assert.equal(calls.filter((c) => c.method === 'sendMessage' && /Hello/.test(c.body.text)).length, 1, 'only the preview so far');
  assert.match(calls.at(-1)!.body.text, /&lt;b&gt;/, 'preview is escaped');
  calls.length = 0;
  assert.equal(await handleUpdate(cbq('a:bcy', 42), ctx), 'cb:a-bc-partial');
  assert.equal(calls.filter((c) => c.method === 'sendMessage' && c.body.chat_id !== 42).length, 40);
  assert.ok(await store.getText(BC_QUEUE));
  const q = await drainBroadcast(store, new Telegram(s.bot.token, fetcher));
  assert.equal(q!.ids.length, 0);
  assert.equal(q!.sent, 45);
  assert.equal(await store.getText(BC_QUEUE), null);
});

test('bot: setMyCommands for default (en+fa) and admin chat scopes', async () => {
  const { s } = await setup();
  const { calls, fetcher } = mockTelegram();
  await registerCommands(new Telegram(s.bot.token, fetcher), s);
  const scopes = calls.filter((c) => c.method === 'setMyCommands').map((c) => `${c.body.scope.type}:${c.body.language_code || ''}${c.body.scope.chat_id || ''}`);
  assert.deepEqual(scopes, ['default:', 'default:fa', 'chat:42']);
});
