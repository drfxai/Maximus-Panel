// Maximus Panel — admin single-page app (vanilla TS, no framework).
// Copyright (c) 2026 DrFXAi. All rights reserved.
import qrcode from 'qrcode-generator';
import { DICT, type Key, type Lang } from './i18n.ts';
import { ICONS, LOGO } from './icons.ts';

type Any = Record<string, any>;
const BASE = document.body.dataset.base || '/panel';
const root = document.getElementById('app') as HTMLElement;

const state = {
  lang: (localStorage.getItem('mx.lang') as Lang) || 'fa',
  theme: localStorage.getItem('mx.theme') || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'),
  csrf: '' as string,
  view: (location.hash.slice(1) || 'dashboard') as string,
  links: { youtube: 'https://www.youtube.com/@DrFXAi', telegram: 'https://t.me/DrFXAi', github: 'https://github.com/drfxai/Maximus-Panel' },
  version: '',
  scanAbort: null as AbortController | null,
};

const t = (k: Key) => DICT[state.lang][k] ?? k;

// ---------- DOM helper ----------
type Child = Node | string | number | null | undefined | false | Child[];
function h(tag: string, attrs: Any = {}, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v; // trusted, generated SVG only
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v; // CSSOM: allowed under the strict CSP
    else if (k === 'value') (el as HTMLInputElement).value = v;
    else if (k === 'checked') (el as HTMLInputElement).checked = !!v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  const add = (c: Child) => {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  children.forEach(add);
  return el;
}
const icon = (name: string) => h('span', { html: ICONS[name] || '', style: 'display:inline-flex' });

// ---------- API ----------
async function api(method: string, path: string, body?: unknown): Promise<Any> {
  const res = await fetch(`${BASE}/api/${path}`, {
    method,
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', ...(state.csrf ? { 'x-csrf-token': state.csrf } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if (res.status === 401 && path !== 'login') {
    void boot();
    throw new Error('unauthorized');
  }
  if (!j.ok) throw new Error(j.error || 'error');
  return j;
}

// ---------- utils ----------
function fmtBytes(n: number): string {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(n >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
}
function toast(msg: string) {
  let el = document.querySelector('.toast') as HTMLElement | null;
  if (!el) {
    el = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite' });
    document.body.append(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout((el as any)._t);
  (el as any)._t = setTimeout(() => el!.classList.remove('show'), 2200);
}
async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = h('textarea', {}, text) as HTMLTextAreaElement;
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast(t('copied'));
}
function qrSvg(text: string): string {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 2} ${r + 2}h1v1h-1z`;
  const cs = getComputedStyle(document.body);
  return `<svg viewBox="0 0 ${n + 4} ${n + 4}" shape-rendering="crispEdges" role="img" aria-label="QR"><rect width="100%" height="100%" fill="${cs.getPropertyValue('--qr-light').trim() || '#fff'}"/><path d="${d}" fill="${cs.getPropertyValue('--qr-dark').trim() || '#000'}"/></svg>`;
}
function applyChrome() {
  document.body.dataset.theme = state.theme;
  document.documentElement.lang = state.lang;
  document.documentElement.dir = state.lang === 'fa' ? 'rtl' : 'ltr';
  document.body.dir = document.documentElement.dir;
  document.title = `${t('brand')} · ${t('motto')}`;
}
function errText(e: unknown): string {
  const m = (e as Error).message || 'error';
  const map: Record<string, Key> = { weak_password: 'pwWeak', bad_password: 'error' };
  return map[m] ? t(map[m]) : `${t('error')}: ${m}`;
}
function linkbox(value: string) {
  return h('div', { class: 'linkbox' }, h('code', { title: value }, value), h('button', { class: 'btn ghost sm', onclick: () => copy(value), 'aria-label': t('copy') }, icon('copy'), t('copy')));
}

// ---------- chrome: topbar / nav / footer ----------
function topbar() {
  return h(
    'header',
    { class: 'topbar glass' },
    h('span', { html: LOGO, style: 'display:flex' }),
    h('div', { class: 'titles' }, h('span', { class: 'wordmark' }, 'MAXIMUS'), h('span', { class: 'motto' }, t('motto'), h('span', { class: 'edition' }, ` · ${t('edition')}`))),
    h('div', { class: 'spacer' }),
    h('button', { class: 'iconbtn', title: t('lang'), 'aria-label': t('lang'), onclick: () => switchLang() }, h('b', { style: 'font-size:.75rem' }, state.lang === 'fa' ? 'EN' : 'فا')),
    h('button', { class: 'iconbtn', title: t('theme'), 'aria-label': t('theme'), onclick: () => switchTheme() }, icon(state.theme === 'dark' ? 'sun' : 'moon')),
    state.csrf ? h('button', { class: 'iconbtn', title: t('logout'), 'aria-label': t('logout'), onclick: logout }, icon('logout')) : null,
  );
}
function footer() {
  return h(
    'footer',
    { class: 'footer' },
    h('div', { class: 'echo' }, t('echo')),
    h(
      'div',
      { class: 'links' },
      h('a', { href: state.links.youtube, target: '_blank', rel: 'noopener' }, icon('youtube'), 'YouTube'),
      h('a', { href: state.links.telegram, target: '_blank', rel: 'noopener' }, icon('telegram'), 'Telegram'),
      h('a', { href: state.links.github, target: '_blank', rel: 'noopener' }, icon('github'), 'GitHub'),
    ),
    h('div', { class: 'small', style: 'margin-top:8px' }, `Maximus Panel ${state.version ? 'V' + state.version : ''} · © 2026 DrFXAi`),
  );
}
const NAV: Key[] = ['dashboard', 'users', 'scanner', 'domains', 'servers', 'bot', 'settings', 'backup', 'guide', 'about'];
function nav() {
  return h(
    'nav',
    { class: 'nav glass', 'aria-label': 'Main' },
    NAV.map((k) => h('button', { 'aria-current': state.view === k ? 'page' : null, onclick: () => go(k) }, icon(k), h('span', {}, t(k)))),
  );
}
function switchLang() {
  state.lang = state.lang === 'fa' ? 'en' : 'fa';
  localStorage.setItem('mx.lang', state.lang);
  applyChrome();
  if (state.csrf) void renderShell();
  else void boot();
}
function switchTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('mx.theme', state.theme);
  applyChrome();
  if (state.csrf) void renderShell();
  else void boot();
}
async function logout() {
  await api('POST', 'logout').catch(() => {});
  state.csrf = '';
  void boot();
}
function go(v: string) {
  state.view = v;
  history.replaceState(null, '', `#${v}`);
  void renderShell();
}

// ---------- auth screens ----------
function authScreen(mode: 'setup' | 'login', needsKey: boolean) {
  const err = h('div', { class: 'err', role: 'alert' });
  const pw = h('input', { type: 'password', id: 'pw', autocomplete: mode === 'setup' ? 'new-password' : 'current-password', required: true, minlength: 8 }) as HTMLInputElement;
  const pw2 = h('input', { type: 'password', id: 'pw2', autocomplete: 'new-password', required: true }) as HTMLInputElement;
  const key = h('input', { type: 'password', id: 'sk', autocomplete: 'off' }) as HTMLInputElement;
  const btn = h('button', { class: 'btn block', type: 'submit' }, mode === 'setup' ? t('begin') : t('login')) as HTMLButtonElement;
  const form = h(
    'form',
    {
      onsubmit: async (e: Event) => {
        e.preventDefault();
        err.textContent = '';
        if (mode === 'setup') {
          if (pw.value.length < 8) return void (err.textContent = t('pwWeak'));
          if (pw.value !== pw2.value) return void (err.textContent = t('pwMismatch'));
        }
        btn.disabled = true;
        try {
          const r = await api('POST', mode, mode === 'setup' ? { password: pw.value, setupKey: key.value, lang: state.lang } : { password: pw.value });
          state.csrf = r.csrf;
          state.view = 'dashboard';
          history.replaceState(null, '', '#dashboard');
          await renderShell();
        } catch (ex) {
          err.textContent = errText(ex);
          btn.disabled = false;
        }
      },
    },
    h('div', { class: 'field' }, h('label', { for: 'pw' }, t('password')), pw),
    mode === 'setup' ? h('div', { class: 'field' }, h('label', { for: 'pw2' }, t('confirm')), pw2) : null,
    mode === 'setup' && needsKey ? h('div', { class: 'field' }, h('label', { for: 'sk' }, t('setupKey')), key) : null,
    err,
    btn,
  );
  root.replaceChildren(
    h(
      'div',
      { class: 'app' },
      h(
        'div',
        { class: 'auth' },
        h(
          'div',
          { class: 'card glass' },
          h('div', { class: 'row', style: 'justify-content:flex-end;gap:6px' },
            h('button', { class: 'iconbtn', 'aria-label': t('lang'), onclick: () => switchLang() }, h('b', { style: 'font-size:.75rem' }, state.lang === 'fa' ? 'EN' : 'فا')),
            h('button', { class: 'iconbtn', 'aria-label': t('theme'), onclick: () => switchTheme() }, icon(state.theme === 'dark' ? 'sun' : 'moon'))),
          h('span', { class: 'auth-logo', html: LOGO }),
          h('span', { class: 'wordmark' }, 'MAXIMUS'),
          h('div', { class: 'motto', style: 'margin-bottom:14px' }, `${t('motto')} · ${t('edition')}`),
          h('h1', {}, mode === 'setup' ? t('setupTitle') : t('loginTitle')),
          mode === 'setup' ? h('p', { class: 'muted small' }, t('setupLead')) : null,
          form,
        ),
      ),
      footer(),
    ),
  );
  setTimeout(() => pw.focus(), 50);
}

// ---------- shell ----------
async function renderShell() {
  applyChrome();
  const main = h('main', { class: 'view', id: 'main' }, h('p', { class: 'muted' }, t('loading')));
  root.replaceChildren(h('div', { class: 'app' }, topbar(), h('div', { class: 'shell' }, nav(), main), footer()));
  try {
    const fn = VIEWS[state.view] || VIEWS.dashboard;
    const content = await fn();
    main.replaceChildren(...(Array.isArray(content) ? content : [content]));
  } catch (e) {
    if ((e as Error).message !== 'unauthorized') main.replaceChildren(h('div', { class: 'card glass' }, errText(e)));
  }
}

// ---------- connect card (shared by dashboard + user modal) ----------
function connectCard(u: Any, heading = true) {
  const qr = h('div', { class: 'qrbox', html: qrSvg(u.subs.auto) });
  const modes: [string, string][] = [
    [t('subscription'), u.subs.auto],
    [t('singleConfig'), u.bestLink],
  ];
  let sel = 0;
  const box = h('div', {});
  const tabs = h('div', { class: 'tabs', role: 'tablist' });
  const draw = () => {
    qr.innerHTML = qrSvg(modes[sel][1] || u.subs.auto);
    tabs.replaceChildren(...modes.map(([label], i) => h('button', { role: 'tab', 'aria-selected': String(i === sel), onclick: () => ((sel = i), draw()) }, label)));
    box.replaceChildren(linkbox(modes[sel][1]));
  };
  draw();
  const apps: [string, string][] = [
    ['v2rayNG', u.imports.v2rayng],
    ['Hiddify', u.imports.hiddify],
    ['Streisand', u.imports.streisand],
    ['sing-box', u.imports.singbox],
    ['Clash', u.imports.clash],
  ];
  return h(
    'div',
    { class: 'connect' },
    qr,
    h(
      'div',
      { class: 'stack' },
      heading ? h('div', {}, h('span', { class: 'chip badge' }, '⚔ ' + t('connectNow')), h('h1', {}, `${t('brand')} · ${u.name}`), h('p', { class: 'muted small' }, t('connectLead'))) : null,
      tabs,
      box,
      h('div', { class: 'small muted' }, t('importIn')),
      h('div', { class: 'apps' }, apps.map(([n, href]) => h('a', { class: 'btn ghost sm', href }, n))),
      h('div', { class: 'small muted' }, t('formats')),
      h(
        'div',
        { class: 'apps' },
        [
          ['Xray JSON', u.subs.xray],
          ['sing-box', u.subs.singbox],
          ['Clash Meta', u.subs.clash],
          ['Base64', u.subs.base64],
        ].map(([n, v]) => h('button', { class: 'btn ghost sm', onclick: () => copy(v) }, icon('copy'), n)),
      ),
    ),
  );
}

// ---------- views ----------
const VIEWS: Record<string, () => Promise<Node | Node[]>> = {
  async dashboard() {
    const d = await api('GET', 'dashboard');
    const s = d.summary;
    const out: Node[] = [];
    if (d.defaultUser) out.push(h('section', { class: 'hero glass' }, connectCard(d.defaultUser)));
    out.push(
      h(
        'div',
        { class: 'stats' },
        [
          [t('totalUsers'), s.users],
          [t('active24h'), s.active24h],
          [t('traffic'), fmtBytes(s.up + s.down)],
          [t('serversOnline'), `${s.serversOnline}/${s.servers}`],
        ].map(([k, v]) => h('div', { class: 'stat glass' }, h('div', { class: 'v' }, h('bdi', {}, v)), h('div', { class: 'k' }, k))),
      ),
    );
    if (d.warnings.length) {
      out.push(h('div', { class: 'card glass' }, h('h2', {}, t('warnings')), d.warnings.map((w: string) => h('div', { class: 'warn-box' }, t(`w_${w}` as Key)))));
    }
    out.push(h('div', { class: 'card glass' }, h('p', { class: 'small muted', style: 'margin:0' }, '🛡 ' + t('honest'))));
    return out;
  },

  async users() {
    const d = await api('GET', 'users');
    const f = { name: '', quotaGB: '', days: '', deviceLimit: '' };
    const inp = (k: keyof typeof f, label: Key, type = 'text') =>
      h('div', { class: 'field' }, h('label', {}, t(label)), h('input', { type, value: f[k], oninput: (e: Event) => (f[k] = (e.target as HTMLInputElement).value), min: type === 'number' ? '0' : null }));
    const form = h(
      'form',
      {
        class: 'card glass',
        onsubmit: async (e: Event) => {
          e.preventDefault();
          try {
            await api('POST', 'users', { name: f.name, quotaGB: +f.quotaGB || 0, days: +f.days || 0, deviceLimit: +f.deviceLimit || 0 });
            toast(t('saved'));
            void renderShell();
          } catch (ex) {
            toast(errText(ex));
          }
        },
      },
      h('h2', {}, t('addUser')),
      h('div', { class: 'grid cols-4' }, inp('name', 'name'), inp('quotaGB', 'quotaGB', 'number'), inp('days', 'days', 'number'), inp('deviceLimit', 'devices', 'number')),
      h('button', { class: 'btn', type: 'submit' }, t('create')),
    );
    const list = h(
      'div',
      { class: 'list' },
      d.users.map((u: Any) => {
        const used = u.stats.up + u.stats.down;
        const pct = u.quotaBytes ? Math.min(100, (used / u.quotaBytes) * 100) : 0;
        const expired = u.expireAt && u.expireAt < Date.now();
        const left = u.expireAt ? Math.ceil((u.expireAt - Date.now()) / 864e5) : null;
        return h(
          'div',
          { class: 'item glass' },
          h(
            'div',
            {},
            h('div', { class: 'top' }, h('span', { class: 'row', style: 'gap:8px' }, h('span', { class: `dot ${!u.enabled || expired ? 'bad' : u.stats.devices ? 'ok' : 'warn'}` }), h('span', { class: 'name' }, u.name)), h('span', { class: 'chip' }, `${t('code')}: ${u.code}`)),
            h('div', { class: 'small muted' },
              `${t('used')}: `, h('bdi', {}, fmtBytes(used)), ' / ', h('bdi', {}, u.quotaBytes ? fmtBytes(u.quotaBytes) : t('unlimited')),
              ' · ', h('bdi', {}, u.expireAt ? (expired ? t('expired') : `${left} ${t('daysLeft')}`) : '∞'),
              ' · ', `${t('devices').split(' ')[0]}: `, h('bdi', {}, `${u.stats.devices}${u.deviceLimit ? '/' + u.deviceLimit : ''}`)),
          ),
          h('div', { class: 'meter', title: `${pct.toFixed(0)}%` }, h('i', { style: `width:${u.quotaBytes ? pct : 4}%` })),
          h(
            'div',
            { class: 'row' },
            h('button', { class: 'btn sm', onclick: () => userModal(u) }, t('showQR')),
            h('button', { class: 'btn ghost sm', onclick: () => act(`users/${u.id}/renew`, { days: 30 }) }, `${t('renew')} +30`),
            h('button', { class: 'btn ghost sm', onclick: () => act(`users/${u.id}`, { enabled: !u.enabled }, 'PUT') }, u.enabled ? t('disabled') : t('enabled')),
            h('button', { class: 'btn ghost sm', onclick: () => act(`users/${u.id}/reset`, {}) }, t('resetTraffic')),
            h('button', { class: 'btn ghost sm', onclick: () => act(`users/${u.id}/rotate`, {}) }, t('rotate')),
            h('button', { class: 'btn danger sm', onclick: () => confirm(t('confirmDelete')) && act(`users/${u.id}`, undefined, 'DELETE') }, t('delete')),
          ),
        );
      }),
    );
    return [form, list];
  },

  async scanner() {
    const d = await api('GET', 'scan');
    let results: { ip: string; ms: number }[] = d.scan?.results || [];
    let count = 60;
    const bar = h('i', {});
    const table = h('div', {});
    const cur = h('div', { class: 'small muted' });
    const drawCur = (ips: string[]) => (cur.textContent = `${t('currentClean')}: ${ips.length ? ips.join(' · ') : '—'}`);
    drawCur(d.cleanIPs || []);
    const draw = () => {
      table.replaceChildren(
        results.length
          ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'IP'), h('th', {}, t('latency')))), h('tbody', {}, results.slice(0, 30).map((r) => h('tr', {}, h('td', { class: 'mono' }, r.ip), h('td', {}, `${r.ms} ms`)))))
          : h('p', { class: 'muted' }, t('noResults')),
      );
    };
    draw();
    const startBtn = h('button', { class: 'btn' }, t('startScan')) as HTMLButtonElement;
    startBtn.onclick = async () => {
      if (state.scanAbort) {
        state.scanAbort.abort();
        return;
      }
      state.scanAbort = new AbortController();
      startBtn.textContent = t('stopScan');
      results = await runScan(count, state.scanAbort.signal, (done, total) => (bar.style.width = `${(done / total) * 100}%`));
      state.scanAbort = null;
      startBtn.textContent = t('startScan');
      draw();
      const r = await api('POST', 'scan', { results }).catch(() => null);
      if (r?.cleanIPs) drawCur(r.cleanIPs);
    };
    return h(
      'div',
      { class: 'card glass' },
      h('h2', {}, t('scanner')),
      h('p', { class: 'small muted' }, t('scanLead')),
      h(
        'div',
        { class: 'row' },
        h('label', { style: 'margin:0' }, t('scanCount')),
        h('select', { style: 'width:auto', onchange: (e: Event) => (count = +(e.target as HTMLSelectElement).value) }, [30, 60, 120, 200].map((n) => h('option', { value: n, selected: n === count ? true : null }, n))),
        startBtn,
        h('button', {
          class: 'btn ghost',
          onclick: async () => {
            const r = await api('POST', 'scan', { results, apply: 10 });
            drawCur(r.cleanIPs);
            toast(t('applied'));
          },
        }, t('applyTop')),
      ),
      h('div', { class: 'progress' }, bar),
      cur,
      table,
    );
  },

  async domains() {
    const d = await api('GET', 'settings');
    const domains = d.settings.domains as Any[];
    let host = '';
    let wildcard = false;
    return [
      h(
        'form',
        {
          class: 'card glass',
          onsubmit: async (e: Event) => {
            e.preventDefault();
            await act('domains', { host, wildcard });
          },
        },
        h('h2', {}, t('domains')),
        h('p', { class: 'small muted' }, t('domainLead')),
        h('div', { class: 'field' }, h('label', {}, t('host')), h('input', { type: 'text', class: 'ltr', placeholder: 'cdn.example.com', oninput: (e: Event) => (host = (e.target as HTMLInputElement).value) })),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: (e: Event) => (wildcard = (e.target as HTMLInputElement).checked) }), t('wildcard')),
        h('button', { class: 'btn', type: 'submit' }, t('add')),
      ),
      h(
        'div',
        { class: 'list' },
        domains.map((x, i) =>
          h(
            'div',
            { class: 'item glass' },
            h('div', {}, h('div', { class: 'name ltr' }, x.host, i === 0 ? h('span', { class: 'chip', style: 'margin-inline-start:8px' }, t('primary')) : null), h('div', { class: 'small muted' }, x.wildcard ? `✓ ${t('wildcard')}` : '', x.lastCheck ? h('span', { class: x.lastCheck.ok ? 'ok-text' : 'bad-text' }, ` · ${x.lastCheck.detail}`) : '')),
            h('div', {}),
            h(
              'div',
              { class: 'row' },
              h('button', { class: 'btn ghost sm', onclick: () => act(`domains/${encodeURIComponent(x.host)}/check`, {}) }, t('check')),
              i ? h('button', { class: 'btn ghost sm', onclick: () => act(`domains/${encodeURIComponent(x.host)}/primary`, {}) }, t('makePrimary')) : null,
              h('button', { class: 'btn danger sm', onclick: () => act(`domains/${encodeURIComponent(x.host)}`, undefined, 'DELETE') }, t('delete')),
            ),
          ),
        ),
      ),
    ];
  },

  async servers() {
    const d = await api('GET', 'servers');
    const f = { name: '', hysteria2: false, sni: 'www.speedtest.net' };
    return [
      h(
        'form',
        {
          class: 'card glass',
          onsubmit: async (e: Event) => {
            e.preventDefault();
            await act('servers', f);
          },
        },
        h('h2', {}, t('servers')),
        h('p', { class: 'small muted' }, t('serverLead')),
        h('div', { class: 'grid cols-2' },
          h('div', { class: 'field' }, h('label', {}, t('name')), h('input', { type: 'text', oninput: (e: Event) => (f.name = (e.target as HTMLInputElement).value) })),
          h('div', { class: 'field' }, h('label', {}, t('realitySni')), h('input', { type: 'text', class: 'ltr', value: f.sni, oninput: (e: Event) => (f.sni = (e.target as HTMLInputElement).value) }))),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: (e: Event) => (f.hysteria2 = (e.target as HTMLInputElement).checked) }), t('hysteria2')),
        h('button', { class: 'btn', type: 'submit' }, t('add')),
      ),
      h(
        'div',
        { class: 'list' },
        d.servers.map((x: Any) =>
          h(
            'div',
            { class: 'card glass' },
            h('div', { class: 'row between' }, h('span', { class: 'row' }, h('span', { class: `dot ${x.status === 'online' ? 'ok' : 'warn'}` }), h('b', {}, x.name), h('span', { class: 'small muted ltr' }, x.ip)), h('span', { class: 'chip' }, x.status === 'online' ? t('online') : t('pending'))),
            h('div', { class: 'small muted', style: 'margin:10px 0 6px' }, t('installCmd')),
            linkbox(x.command),
            x.links.map((l: string) => h('div', { style: 'margin-top:8px' }, linkbox(l))),
            h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn danger sm', onclick: () => act(`servers/${x.id}`, undefined, 'DELETE') }, t('delete'))),
          ),
        ),
      ),
    ];
  },

  async bot() {
    const [d, tr] = await Promise.all([api('GET', 'settings'), api('GET', 'bot/trial').catch(() => null)]);
    const b = d.settings.bot;
    const tset = d.settings.trial || { enabled: false, quotaGB: 1, hours: 24, deviceLimit: 1, dailyCap: 0 };
    const f: Any = {
      token: '',
      adminChatIds: (b.adminChatIds || []).join(', '),
      userMode: !!b.userMode,
      channel: b.channel || '',
      supportUrl: b.supportUrl || '',
      trial: { ...tset },
    };
    const num = (label: Key, key: string, min: number, max: number, step = 1) =>
      h('div', { class: 'field' }, h('label', {}, t(label)), h('input', { type: 'number', min, max, step, class: 'ltr', value: f.trial[key], oninput: (e: Event) => (f.trial[key] = +(e.target as HTMLInputElement).value) }));
    const submit = async (e: Event) => {
      e.preventDefault();
      try {
        await api('PUT', 'bot', f);
        toast(t('saved'));
      } catch (ex) {
        toast(errText(ex));
      }
    };
    return [
      h(
        'form',
        { class: 'card glass', onsubmit: submit },
        h('h2', {}, t('bot')),
        h('p', { class: 'small muted' }, t('botLead')),
        h('div', { class: 'field' }, h('label', {}, t('botToken')), h('input', { type: 'password', class: 'ltr', placeholder: b.hasToken ? b.token : '123456:ABC…', oninput: (e: Event) => (f.token = (e.target as HTMLInputElement).value) })),
        h('div', { class: 'field' }, h('label', {}, t('adminIds')), h('input', { type: 'text', class: 'ltr', value: f.adminChatIds, oninput: (e: Event) => (f.adminChatIds = (e.target as HTMLInputElement).value) })),
        h('div', { class: 'field' }, h('label', {}, t('supportUrl')), h('input', { type: 'text', class: 'ltr', value: f.supportUrl, placeholder: '@support', oninput: (e: Event) => (f.supportUrl = (e.target as HTMLInputElement).value) })),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.userMode, onchange: (e: Event) => (f.userMode = (e.target as HTMLInputElement).checked) }), t('userMode')),
        h(
          'div',
          { class: 'row' },
          h('button', { class: 'btn', type: 'submit' }, t('save')),
          h('button', {
            class: 'btn ghost',
            type: 'button',
            onclick: async () => {
              try {
                const r = await api('POST', 'bot/webhook', {});
                toast(`${t('webhookOk')} · @${r.username}`);
              } catch (ex) {
                toast(errText(ex));
              }
            },
          }, t('setWebhook')),
        ),
      ),
      h(
        'form',
        { class: 'card glass', onsubmit: submit },
        h('h2', {}, `🎁 ${t('sTrial')}`),
        h('p', { class: 'small muted' }, t('trialLead')),
        tr ? h('p', { class: 'small' }, `${t('trialToday')}: ${tr.stats.today} · ${t('trialActive')}: ${tr.stats.active}`) : null,
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!f.trial.enabled, onchange: (e: Event) => (f.trial.enabled = (e.target as HTMLInputElement).checked) }), t('trialEnabled')),
        h('div', { class: 'grid cols-2' },
          num('trialQuota', 'quotaGB', 0.05, 1000, 0.05),
          num('trialHours', 'hours', 1, 168),
          num('trialDevices', 'deviceLimit', 0, 10),
          num('trialCap', 'dailyCap', 0, 100000)),
        h('div', { class: 'field' }, h('label', {}, t('channel')), h('input', { type: 'text', class: 'ltr', value: f.channel, placeholder: '@mychannel', oninput: (e: Event) => (f.channel = (e.target as HTMLInputElement).value) })),
        h('button', { class: 'btn', type: 'submit' }, t('save')),
      ),
    ];
  },

  async settings() {
    const d = await api('GET', 'settings');
    const s = d.settings;
    const lines = (a: string[]) => (a || []).join('\n');
    const parse = (v: string) => v.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
    const draft: Any = {
      proxyIPs: s.proxyIPs,
      cleanIPs: s.cleanIPs,
      nat64: { ...s.nat64 },
      fragment: { preset: s.fragment.preset, custom: { ...s.fragment.custom } },
      enableNonTLS: s.enableNonTLS,
      fingerprint: s.fingerprint,
      ech: { ...s.ech },
      warp: { enabled: s.warp.enabled, endpoint: s.warp.endpoint },
      chain: { ...s.chain },
      maxProfiles: s.maxProfiles,
      tlsPorts: s.tlsPorts,
      portMatrix: !!s.portMatrix,
      routing: { iranDirect: s.routing?.iranDirect !== false, blockAds: s.routing?.blockAds !== false },
    };
    const tog = (label: Key, get: () => boolean, set: (v: boolean) => void) =>
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: get(), onchange: (e: Event) => set((e.target as HTMLInputElement).checked) }), t(label));
    const save = async () => {
      try {
        await api('PUT', 'settings', draft);
        toast(t('saved'));
      } catch (ex) {
        toast(errText(ex));
      }
    };
    const pw = { current: '', next: '' };
    return [
      h(
        'div',
        { class: 'card glass' },
        h('h2', {}, t('sAnti')),
        h('div', { class: 'field' }, h('label', {}, t('fragment')),
          h('div', { class: 'tabs', style: 'flex-wrap:wrap' }, (['off', 'light', 'balanced', 'strong', 'mci', 'irancell', 'tci', 'rightel', 'gaming', 'custom'] as const).map((p) => {
            const b = h('button', { type: 'button', 'aria-selected': String(draft.fragment.preset === p) }, t(p));
            b.onclick = () => {
              draft.fragment.preset = p;
              b.parentElement!.querySelectorAll('button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
            };
            return b;
          })),
          h('p', { class: 'small muted' }, t('fragOpHint'))),
        h('div', { class: 'grid cols-3' },
          (['packets', 'length', 'interval'] as const).map((k) => h('div', { class: 'field' }, h('label', {}, `${t('custom')} · ${k}`), h('input', { type: 'text', class: 'ltr', value: draft.fragment.custom[k], oninput: (e: Event) => (draft.fragment.custom[k] = (e.target as HTMLInputElement).value) })))),
        h('div', { class: 'field' }, h('label', {}, t('cleanIPs')), h('textarea', { oninput: (e: Event) => (draft.cleanIPs = parse((e.target as HTMLTextAreaElement).value)) }, lines(s.cleanIPs))),
        h('div', { class: 'grid cols-2' },
          h('div', { class: 'field' }, h('label', {}, t('fingerprint')), h('select', { onchange: (e: Event) => (draft.fingerprint = (e.target as HTMLSelectElement).value) }, ['chrome', 'firefox', 'safari', 'ios', 'android', 'edge', 'randomized'].map((x) => h('option', { value: x, selected: x === s.fingerprint ? true : null }, x)))),
          h('div', { class: 'field' }, h('label', {}, t('maxProfiles')), h('input', { type: 'number', min: 3, max: 40, value: s.maxProfiles, oninput: (e: Event) => (draft.maxProfiles = +(e.target as HTMLInputElement).value) }))),
        tog('ech', () => draft.ech.enabled, (v) => (draft.ech.enabled = v)),
        tog('chain', () => draft.chain.enabled, (v) => (draft.chain.enabled = v)),
        tog('nonTls', () => draft.enableNonTLS, (v) => (draft.enableNonTLS = v)),
        tog('portMatrix', () => draft.portMatrix, (v) => (draft.portMatrix = v)),
        h('h3', { style: 'margin-top:14px' }, t('sRouting')),
        h('p', { class: 'small muted' }, t('routingHint')),
        tog('iranDirect', () => draft.routing.iranDirect, (v) => (draft.routing.iranDirect = v)),
        tog('blockAds', () => draft.routing.blockAds, (v) => (draft.routing.blockAds = v)),
        h('h3', { style: 'margin-top:14px' }, t('warp')),
        h('p', { class: 'small muted' }, s.warp.accounts.length ? s.warp.accounts.map((a: Any) => a.v4).join(' · ') : '—'),
        tog('warp', () => draft.warp.enabled, (v) => (draft.warp.enabled = v)),
        h('div', { class: 'field' }, h('label', {}, t('warpEndpoint')), h('input', { type: 'text', class: 'ltr', value: s.warp.endpoint, oninput: (e: Event) => (draft.warp.endpoint = (e.target as HTMLInputElement).value) })),
        h('div', { class: 'row' },
          h('button', { class: 'btn ghost sm', type: 'button', onclick: () => act('warp', { count: 1 }) }, t('warpGen')),
          h('button', { class: 'btn ghost sm', type: 'button', onclick: () => act('warp', { count: 2 }) }, t('warpGen2'))),
        h('div', { style: 'margin-top:14px' }, h('button', { class: 'btn', onclick: save }, t('save'))),
      ),
      h(
        'div',
        { class: 'card glass' },
        h('h2', {}, t('sProxy')),
        h('div', { class: 'field' }, h('label', {}, t('proxyIPs')), h('textarea', { oninput: (e: Event) => (draft.proxyIPs = parse((e.target as HTMLTextAreaElement).value)) }, lines(s.proxyIPs))),
        tog('nat64', () => draft.nat64.enabled, (v) => (draft.nat64.enabled = v)),
        h('div', { class: 'field' }, h('label', {}, t('nat64Prefix')), h('input', { type: 'text', class: 'ltr', value: s.nat64.prefix, oninput: (e: Event) => (draft.nat64.prefix = (e.target as HTMLInputElement).value) })),
        h('button', { class: 'btn', onclick: save }, t('save')),
      ),
      h(
        'form',
        {
          class: 'card glass',
          onsubmit: async (e: Event) => {
            e.preventDefault();
            try {
              const r = await api('POST', 'password', pw);
              state.csrf = r.csrf;
              toast(t('saved'));
            } catch (ex) {
              toast(errText(ex));
            }
          },
        },
        h('h2', {}, t('sAccount')),
        h('div', { class: 'grid cols-2' },
          h('div', { class: 'field' }, h('label', {}, t('currentPw')), h('input', { type: 'password', autocomplete: 'current-password', oninput: (e: Event) => (pw.current = (e.target as HTMLInputElement).value) })),
          h('div', { class: 'field' }, h('label', {}, t('newPw')), h('input', { type: 'password', autocomplete: 'new-password', oninput: (e: Event) => (pw.next = (e.target as HTMLInputElement).value) }))),
        h('div', { class: 'row' },
          h('button', { class: 'btn', type: 'submit' }, t('changePw')),
          h('button', { class: 'btn ghost', type: 'button', onclick: async () => { await api('POST', 'logout-all').catch(() => {}); state.csrf = ''; void boot(); } }, t('logoutAll'))),
      ),
    ];
  },

  async backup() {
    const file = h('input', { type: 'file', accept: 'application/json,.json', style: 'display:none' }) as HTMLInputElement;
    file.onchange = async () => {
      const f = file.files?.[0];
      if (!f) return;
      try {
        const r = await api('POST', 'restore', JSON.parse(await f.text()));
        toast(`${t('restored')} · ${r.users} ${t('users')}`);
      } catch (ex) {
        toast(errText(ex));
      }
    };
    const upd = h('div', { class: 'small muted', style: 'margin-top:10px' });
    return h(
      'div',
      { class: 'card glass' },
      h('h2', {}, t('backup')),
      h('p', { class: 'small muted' }, t('backupLead')),
      h(
        'div',
        { class: 'row' },
        h('button', {
          class: 'btn',
          onclick: async () => {
            const b = await api('GET', 'backup');
            const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(b, null, 2)], { type: 'application/json' })), download: `maximus-backup-${new Date().toISOString().slice(0, 10)}.json` }) as HTMLAnchorElement;
            a.click();
          },
        }, t('download')),
        h('button', { class: 'btn ghost', onclick: () => file.click() }, t('restore')),
        h('button', {
          class: 'btn ghost',
          onclick: async () => {
            try {
              const r = await api('GET', 'update');
              upd.replaceChildren(r.available ? h('a', { href: r.url, target: '_blank', rel: 'noopener' }, `${t('newVersion')}: ${r.latest}`) : `${t('upToDate')} (v${r.current})${r.error ? ' · ' + r.error : ''}`);
            } catch (ex) {
              upd.textContent = errText(ex);
            }
          },
        }, t('update')),
      ),
      file,
      upd,
    );
  },

  async guide() {
    const apps = [
      ['Android', 'v2rayNG · Hiddify · NekoBox'],
      ['iOS / macOS', 'Streisand · Hiddify · sing-box (SFI)'],
      ['Windows', 'Hiddify · v2rayN · Clash Verge Rev'],
      ['Linux', 'Hiddify · NekoRay · sing-box'],
    ];
    return h(
      'div',
      { class: 'card glass' },
      h('h2', {}, t('guide')),
      h('p', {}, t('guideIntro')),
      h('ol', { class: 'steps' }, h('li', {}, t('g1')), h('li', {}, t('g2')), h('li', {}, t('g3'))),
      h('div', { class: 'appgrid' }, apps.map(([os, list]) => h('div', { class: 'appcard' }, h('b', {}, os), h('span', { class: 'small muted' }, list)))),
      h('p', { class: 'small muted', style: 'margin-top:14px' }, t('gTips')),
      h('p', { class: 'small muted' }, '🛡 ' + t('honest')),
    );
  },

  async about() {
    return h(
      'div',
      { class: 'card glass' },
      h('div', { class: 'row' }, h('span', { html: LOGO }), h('div', {}, h('div', { class: 'wordmark' }, 'MAXIMUS PANEL'), h('div', { class: 'small muted' }, `${t('edition')} · v${state.version}`))),
      h('p', { style: 'margin-top:12px' }, t('aboutLead')),
      h('p', { class: 'small muted' }, t('honest')),
      h('p', {}, h('span', { class: 'pro' }, t('pro')), ' ', h('span', { class: 'small muted' }, t('allFree'))),
      h(
        'div',
        { class: 'links', style: 'justify-content:flex-start' },
        h('a', { href: state.links.youtube, target: '_blank', rel: 'noopener' }, icon('youtube'), '@DrFXAi'),
        h('a', { href: state.links.telegram, target: '_blank', rel: 'noopener' }, icon('telegram'), 't.me/DrFXAi'),
        h('a', { href: state.links.github, target: '_blank', rel: 'noopener' }, icon('github'), 'drfxai/Maximus-Panel'),
      ),
      h('p', { class: 'small muted', style: 'margin-top:14px' }, '© 2026 DrFXAi. All rights reserved.'),
    );
  },
};

async function act(path: string, body?: unknown, method = 'POST') {
  try {
    await api(method, path, body);
    toast(t('saved'));
    await renderShell();
  } catch (ex) {
    toast(errText(ex));
  }
}

function userModal(u: Any) {
  const close = () => bg.remove();
  const bg = h('div', { class: 'modal-bg', onclick: (e: Event) => e.target === bg && close() },
    h('div', { class: 'modal glass', role: 'dialog', 'aria-modal': 'true' },
      h('div', { class: 'row between' }, h('h2', { style: 'margin:0' }, u.name), h('button', { class: 'iconbtn', onclick: close, 'aria-label': t('cancel') }, '✕')),
      connectCard(u, false)));
  document.body.append(bg);
}

// ---------- clean IP scanner (client-side) ----------
const CF_RANGES = ['104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '162.158.0.0/15', '188.114.96.0/20', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '198.41.128.0/17', '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '131.0.72.0/22'];
function randomIP(): string {
  const r = CF_RANGES[Math.floor(Math.random() * CF_RANGES.length)];
  const [base, bitsS] = r.split('/');
  const bits = +bitsS;
  const b = base.split('.').map(Number);
  const n = ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
  const size = 2 ** (32 - bits);
  const ip = (n + 1 + Math.floor(Math.random() * (size - 2))) >>> 0;
  return [ip >>> 24, (ip >>> 16) & 255, (ip >>> 8) & 255, ip & 255].join('.');
}
async function probe(ip: string, signal: AbortSignal, timeout = 2500): Promise<number | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  const onAbort = () => ctl.abort();
  signal.addEventListener('abort', onAbort);
  const t0 = performance.now();
  try {
    // The TLS handshake completes (or fails on the certificate) only if the IP is reachable;
    // a filtered IP times out. Either settle before the timeout counts as reachable.
    await fetch(`https://${ip}/cdn-cgi/trace`, { mode: 'no-cors', cache: 'no-store', signal: ctl.signal });
  } catch {
    if (ctl.signal.aborted) return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
  const ms = performance.now() - t0;
  return ms < timeout ? Math.round(ms) : null;
}
async function runScan(count: number, signal: AbortSignal, onProgress: (d: number, t: number) => void) {
  const ips = new Set<string>();
  while (ips.size < count) ips.add(randomIP());
  const queue = [...ips];
  const out: { ip: string; ms: number }[] = [];
  let done = 0;
  const worker = async () => {
    while (queue.length && !signal.aborted) {
      const ip = queue.shift()!;
      const ms = await probe(ip, signal);
      if (ms !== null) out.push({ ip, ms });
      onProgress(++done, count);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return out.sort((a, b) => a.ms - b.ms);
}

// ---------- boot ----------
async function boot() {
  applyChrome();
  try {
    const st = await (await fetch(`${BASE}/api/state`, { credentials: 'same-origin' })).json();
    state.version = st.version;
    if (st.links) state.links = st.links;
    if (!localStorage.getItem('mx.lang') && st.lang) state.lang = st.lang;
    applyChrome();
    if (!st.setupDone) return authScreen('setup', st.needsSetupKey);
    if (!st.authed) return authScreen('login', false);
    state.csrf = st.csrf;
    await renderShell();
  } catch (e) {
    root.replaceChildren(h('div', { class: 'auth' }, h('div', { class: 'card glass' }, errText(e))));
  }
}
window.addEventListener('hashchange', () => {
  const v = location.hash.slice(1);
  if (v && v !== state.view && state.csrf) go(v);
});
void boot();
