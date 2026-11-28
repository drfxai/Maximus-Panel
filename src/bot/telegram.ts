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
}
export interface TgMessage {
  message_id: number;
  chat: { id: number; type: string };
  from?: TgUser;
  text?: string;
}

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

  async sendFile(method: 'sendPhoto' | 'sendDocument', chatId: number | string, field: 'photo' | 'document', data: Uint8Array, filename: string, type: string, caption = '') {
    const fd = new FormData();
    fd.set('chat_id', String(chatId));
    if (caption) {
      fd.set('caption', caption);
      fd.set('parse_mode', 'HTML');
    }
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

  setMyCommands(commands: { command: string; description: string }[]) {
    return this.call('setMyCommands', { commands });
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
