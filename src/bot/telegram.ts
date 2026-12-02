// Thin Telegram Bot API client. `fetcher` is injectable so tests can mock the network.
// Copyright (c) 2026 DrFXAi. All rights reserved.

export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: { id: string; from: TgUser; data?: string; message?: TgMessage };
}
export interface TgUser {
  id: number;
  username?: string;
  first_name?: string;
  language_code?: string;
  is_bot?: boolean;
}
export interface TgMessage {
  message_id: number;
  chat: { id: number; type: string };
  from?: TgUser;
  text?: string;
  photo?: unknown[];
}
export interface InlineButton {
  text: string;
  callback_data?: string;
  url?: string;
  copy_text?: { text: string };
}
export type InlineKeyboard = InlineButton[][];
export type CommandScope = { type: 'default' } | { type: 'all_private_chats' } | { type: 'chat'; chat_id: number | string };

export class Telegram {
  private token: string;
  private fetcher: typeof fetch;
  constructor(token: string, fetcher: typeof fetch = fetch) {
    this.token = token;
    // Never call the global fetch as a method: workerd throws "Illegal invocation" when
    // fetch runs with a `this` other than globalThis (found live; Node does not care).
    this.fetcher = (input, init) => fetcher(input, init);
  }

  private url(method: string) {
    return `https://api.telegram.org/bot${this.token}/${method}`;
  }

  async call<T = unknown>(method: string, body: Record<string, unknown>): Promise<T> {
    const res = await this.fetcher(this.url(method), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j = (await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }))) as { ok: boolean; result?: T; description?: string };
    if (!j.ok) throw new Error(j.description || `Telegram ${method} failed`);
    return j.result as T;
  }

  sendMessage(chatId: number | string, text: string, extra: Record<string, unknown> = {}) {
    return this.call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
  }

  async sendFile(method: 'sendPhoto' | 'sendDocument', chatId: number | string, field: 'photo' | 'document', data: Uint8Array, filename: string, type: string, caption = '', keyboard?: InlineKeyboard) {
    const fd = new FormData();
    fd.set('chat_id', String(chatId));
    if (caption) {
      fd.set('caption', caption);
      fd.set('parse_mode', 'HTML');
    }
    if (keyboard) fd.set('reply_markup', JSON.stringify({ inline_keyboard: keyboard }));
    fd.set(field, new Blob([data], { type }), filename);
    const res = await this.fetcher(this.url(method), { method: 'POST', body: fd });
    const j = (await res.json().catch(() => ({ ok: false }))) as { ok: boolean; description?: string };
    if (!j.ok) throw new Error(j.description || `Telegram ${method} failed`);
  }

  setWebhook(url: string, secretToken: string) {
    return this.call('setWebhook', { url, secret_token: secretToken, allowed_updates: ['message', 'callback_query'], drop_pending_updates: true });
  }

  getMe() {
    return this.call<{ username: string; id: number }>('getMe', {});
  }

  setMyCommands(commands: { command: string; description: string }[], scope?: CommandScope, languageCode?: string) {
    const body: Record<string, unknown> = { commands };
    if (scope) body.scope = scope;
    if (languageCode) body.language_code = languageCode;
    return this.call('setMyCommands', body);
  }

  editMessageText(chatId: number | string, messageId: number, text: string, extra: Record<string, unknown> = {}) {
    return this.call('editMessageText', { chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
  }

  answerCallbackQuery(id: string, text?: string, showAlert = false) {
    const body: Record<string, unknown> = { callback_query_id: id };
    if (text) {
      body.text = text.slice(0, 200);
      body.show_alert = showAlert;
    }
    return this.call('answerCallbackQuery', body);
  }

  getChatMember(chatId: number | string, userId: number) {
    return this.call<{ status: string; is_member?: boolean }>('getChatMember', { chat_id: chatId, user_id: userId });
  }

  deleteMessage(chatId: number | string, messageId: number) {
    return this.call('deleteMessage', { chat_id: chatId, message_id: messageId });
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Wraps rows of buttons as reply_markup. */
export function kb(rows: InlineKeyboard): { reply_markup: { inline_keyboard: InlineKeyboard } } {
  return { reply_markup: { inline_keyboard: rows.filter((r) => r.length) } };
}
