// The proxy core: WebSocket in, raw TCP (or DoH for UDP/53) out.
// Design notes:
//  * One serial write queue to the remote socket gives natural backpressure: the next
//    WebSocket chunk is not pulled until the previous write resolved.
//  * Until the remote has sent its first byte we keep a bounded replay buffer of what the
//    client sent, so a dead first route (e.g. a Cloudflare-hosted target that refuses
//    direct Worker sockets) can be retried through a relay (PROXYIP) or NAT64 transparently.
//  * Every exit path closes both the socket and the WebSocket (no leaked sockets).
// Copyright (c) 2026 DrFXAi. All rights reserved.
import {
  NeedMore,
  ProtocolError,
  lengthPrefix,
  muxEnd,
  muxUdpReply,
  parseRequest,
  splitMuxFrames,
  splitLengthPrefixed,
  splitTrojanUdp,
  trojanUdpFrame,
  type ProxyRequest,
} from './protocol.ts';
import { concat, b64decode } from '../util/bytes.ts';
import { dohQuery, expandProxyIPs, isIPv4, nat64Address, resolveAll } from './dns.ts';
import { isForbiddenHost, isForbiddenIPv4 } from './guard.ts';
import type { User } from '../types.ts';
import type { Denial } from './accounting.ts';

export interface SocketLike {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  opened: Promise<unknown>;
  closed: Promise<unknown>;
  close(): Promise<void> | void;
}
export type Dialer = (addr: { hostname: string; port: number }) => SocketLike;

export interface WSLike {
  readyState: number;
  send(data: ArrayBuffer | ArrayBufferView | string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'message', fn: (ev: { data: unknown }) => void): void;
  addEventListener(type: 'close' | 'error', fn: (ev: unknown) => void): void;
}

export interface TunnelOptions {
  dial: Dialer;
  resolveUser(credential: string): Promise<User | null>;
  checkAccess(user: User): Promise<Denial>;
  onTraffic(user: User, up: number, down: number): void;
  onEnd(user: User): void;
  dohURL: string;
  proxyIPs: string[];
  nat64: { enabled: boolean; prefix: string };
  fetcher?: typeof fetch;
  connectTimeoutMs?: number;
  headerTimeoutMs?: number;
  log?: (msg: string) => void;
  /** Local testing only: allow loopback/private destinations. */
  allowPrivate?: boolean;
}

const WS_OPEN = 1;
const MAX_HEADER = 8 * 1024;
const MAX_REPLAY = 256 * 1024;
const MAX_INFLIGHT = 512 * 1024;

export function decodeEarlyData(header: string | null): Uint8Array | null {
  if (!header) return null;
  // Browsers/clients may send several comma-separated protocols; ed is the first token.
  const tok = header.split(',')[0].trim();
  if (!tok || tok.length > 8192) return null;
  const b = b64decode(tok);
  return b && b.length ? b : null;
}

export function safeCloseWs(ws: WSLike, code = 1000, reason = '') {
  try {
    if (ws.readyState === WS_OPEN || ws.readyState === 0) ws.close(code, reason);
  } catch {
    /* already closing */
  }
}

function safeCloseSocket(s: SocketLike | null | undefined) {
  if (!s) return;
  try {
    const r = s.close();
    if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => {});
  } catch {
    /* ignore */
  }
}

function toBytes(d: unknown): Uint8Array | null {
  if (d instanceof Uint8Array) return d;
  if (d instanceof ArrayBuffer) return new Uint8Array(d);
  if (ArrayBuffer.isView(d)) return new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
  return null; // text frames are not part of either protocol
}

/** Turns the push-style WebSocket into a pull-style stream. */
export function wsReadable(ws: WSLike, early: Uint8Array | null): ReadableStream<Uint8Array> {
  let done = false;
  return new ReadableStream<Uint8Array>({
    start(ctrl) {
      if (early && early.length) ctrl.enqueue(early);
      ws.addEventListener('message', (ev) => {
        if (done) return;
        const b = toBytes(ev.data);
        if (b && b.length) ctrl.enqueue(b);
      });
      ws.addEventListener('close', () => {
        if (done) return;
        done = true;
        try {
          ctrl.close();
        } catch {
          /* ignore */
        }
      });
      ws.addEventListener('error', (err) => {
        if (done) return;
        done = true;
        try {
          ctrl.error(err);
        } catch {
          /* ignore */
        }
      });
    },
    cancel() {
      done = true;
    },
  });
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([
    p.finally(() => clearTimeout(t)),
    new Promise<T>((_, rej) => {
      t = setTimeout(() => rej(new Error(`${what} timeout`)), ms);
    }),
  ]);
}

export interface Candidate {
  label: string;
  /** Connect timeout override; NAT64 gateways that drop a SYN are better retried fast. */
  timeoutMs?: number;
  /** Consecutive candidates with the same group are dialled at once: first open wins. */
  group?: string;
  resolve(): Promise<{ hostname: string; port: number } | null>;
}

function parseHostPort(spec: string, defPort: number): { hostname: string; port: number } | null {
  const s = spec.trim();
  if (!s) return null;
  let host = s;
  let port = defPort;
  const v6 = s.match(/^\[([0-9a-f:.]+)\](?::(\d+))?$/i);
  if (v6) {
    host = `[${v6[1]}]`;
    if (v6[2]) port = parseInt(v6[2], 10);
  } else if (/^[^:]+:\d+$/.test(s)) {
    const i = s.lastIndexOf(':');
    host = s.slice(0, i);
    port = parseInt(s.slice(i + 1), 10);
  }
  if (!/^[\w.\-\[\]:]+$/.test(host) || !(port > 0 && port < 65536)) return null;
  return { hostname: host, port };
}

// YouTube signs every video URL with the IP that loaded the page (…&ip=…). A Worker's
// direct egress IP changes from one connection to the next (and between IPv4 and IPv6),
// so googlevideo.com answers 403 and the page loads while videos never play. These hosts
// therefore leave through one fixed exit first: a PROXYIP relay, else the NAT64 gateway.
const STICKY_EXIT = /(^|\.)(youtube\.com|youtu\.be|googlevideo\.com|ytimg\.com|ggpht\.com|youtube-nocookie\.com|youtubei\.googleapis\.com|youtube\.googleapis\.com|withyoutube\.com)$/i;
export function needsStickyExit(host: string): boolean {
  return STICKY_EXIT.test(host.replace(/\.$/, ''));
}

export function buildCandidates(req: ProxyRequest, opts: Pick<TunnelOptions, 'proxyIPs' | 'nat64' | 'dohURL' | 'fetcher'>): Candidate[] {
  const list = buildCandidatesRaw(req, opts);
  if (req.addressType !== 'domain' || !needsStickyExit(req.address) || list.length < 2) return list;
  // Fixed exit first; direct stays as the last resort.
  return [...list.slice(1), list[0]];
}

function buildCandidatesRaw(req: ProxyRequest, opts: Pick<TunnelOptions, 'proxyIPs' | 'nat64' | 'dohURL' | 'fetcher'>): Candidate[] {
  const host = req.addressType === 'ipv6' ? `[${req.address}]` : req.address;
  const list: Candidate[] = [{ label: 'direct', resolve: async () => ({ hostname: host, port: req.port }) }];
  const relays = opts.proxyIPs.filter(Boolean).slice();
  // Spread load across relays (except for sticky-exit hosts, which must keep one exit).
  if (!needsStickyExit(req.address)) for (let i = relays.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [relays[i], relays[j]] = [relays[j], relays[i]];
  }
  // Relays race each other (first TCP open wins, the rest are closed), except for sticky-exit
  // hosts, which must keep the first relay as their one fixed exit.
  const raceRelays = !needsStickyExit(req.address) && relays.length > 1;
  for (const r of relays.slice(0, 3)) {
    const hp = parseHostPort(r, req.port);
    if (hp) list.push({ label: `relay ${r}`, group: raceRelays ? 'relay' : undefined, resolve: async () => hp });
  }
  if (opts.nat64.enabled && req.addressType !== 'ipv6') {
    // Public NAT64 gateways drop the odd SYN, so there are two attempts, on different A
    // records when the name has several.
    let addrs: Promise<string[]> | null = null;
    const v4s = () => (addrs ??= isIPv4(req.address) ? Promise.resolve([req.address]) : resolveAll(req.address, opts.dohURL, opts.fetcher)
            .then((l) => l.filter((a) => !isForbiddenIPv4(a)))
            .catch(() => []));
    for (const attempt of [0, 1]) {
      list.push({
        label: attempt ? 'nat64 retry' : 'nat64',
        // Both attempts are dialled together (different A records when there are several),
        // so a dropped SYN no longer costs a 2.5 s timeout.
        group: 'nat64',
        timeoutMs: attempt ? undefined : 2_500,
        resolve: async () => {
          const all = await v4s();
          const v4 = all[attempt % Math.max(1, all.length)];
          if (!v4) return null;
          return { hostname: `[${nat64Address(opts.nat64.prefix, v4)}]`, port: req.port };
        },
      });
    }
  }
  return list;
}

/** Splits candidates into stages: a run of the same group is one stage, others are alone. */
export function stagesOf(list: Candidate[]): Candidate[][] {
  const out: Candidate[][] = [];
  for (const c of list) {
    const last = out[out.length - 1];
    if (c.group && last && last[0].group === c.group) last.push(c);
    else out.push([c]);
  }
  return out;
}

export interface DialWin {
  sock: SocketLike;
  cand: Candidate;
  target: { hostname: string; port: number };
}

/**
 * Dials every candidate of a stage at once and keeps the first socket that opens; every
 * other socket is closed (also ones that open later). Null when none opens in time.
 */
export async function raceDial(stage: Candidate[], opts: Pick<TunnelOptions, 'dial' | 'connectTimeoutMs'>, log: (m: string) => void = () => {}): Promise<DialWin | null> {
  let winner: DialWin | null = null;
  const all: SocketLike[] = [];
  const attempt = async (c: Candidate): Promise<DialWin> => {
    const target = await c.resolve().catch(() => null);
    if (!target) throw new Error('no target');
    if (winner) throw new Error('lost');
    const s = opts.dial(target);
    all.push(s);
    try {
      await withTimeout(Promise.resolve(s.opened), c.timeoutMs ?? opts.connectTimeoutMs ?? 6_000, 'connect');
    } catch (e) {
      log(`${c.label} connect failed: ${(e as Error).message}`);
      safeCloseSocket(s);
      throw e;
    }
    if (winner) {
      safeCloseSocket(s);
      throw new Error('lost');
    }
    winner = { sock: s, cand: c, target };
    return winner;
  };
  if (stage.length === 1) return attempt(stage[0]).catch(() => null);
  try {
    const w = await Promise.any(stage.map(attempt));
    for (const s of all) if (s !== w.sock) safeCloseSocket(s);
    log(`race: ${w.cand.label} won of ${stage.length}`);
    return w;
  } catch {
    return null;
  }
}

/** Reads the first chunk(s) until a full VLESS/Trojan header is available. */
async function readHeader(reader: ReadableStreamDefaultReader<Uint8Array>, timeoutMs: number): Promise<ProxyRequest | null> {
  let buf: Uint8Array = new Uint8Array(0);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const left = deadline - Date.now();
    if (left <= 0) return null;
    const { value, done } = await withTimeout(reader.read(), left, 'header');
    if (done) return null;
    buf = buf.length ? concat(buf, value) : value;
    try {
      return parseRequest(buf);
    } catch (e) {
      if (e instanceof NeedMore && buf.length < MAX_HEADER) continue;
      throw e;
    }
  }
}

export async function runTunnel(ws: WSLike, early: Uint8Array | null, opts: TunnelOptions): Promise<void> {
  const t0 = Date.now();
  const sink = opts.log;
  const log = sink ? (m: string) => sink(`+${Date.now() - t0}ms ${m}`) : () => {};
  opts = { ...opts, log };
  const reader = wsReadable(ws, early).getReader();
  let user: User | null = null;
  try {
    let req: ProxyRequest | null;
    try {
      req = await readHeader(reader, opts.headerTimeoutMs ?? 10_000);
    } catch (e) {
      log(`header: ${(e as Error).message}`);
      req = null;
    }
    if (!req) return;
    log(`header ${req.protocol} ${req.command} ${req.address}:${req.port}`);
    user = await opts.resolveUser(req.credential);
    if (!user) {
      log('unknown credential');
      return;
    }
    const denial = await opts.checkAccess(user);
    if (denial) {
      log(`denied: ${denial}`);
      return;
    }
    if (!opts.allowPrivate && isForbiddenHost(req.address) && !(req.command === 'udp' && req.port === 53)) {
      log(`forbidden target ${req.address}`);
      return;
    }
    if (req.command === 'mux') {
      // XUDP / Mux.Cool (v2rayNG and other Xray clients send all UDP this way): DNS is
      // answered over DoH; anything else (QUIC and other UDP, muxed TCP) is ended at once
      // so the app falls back to plain TCP instead of hanging.
      await muxMode(ws, reader, req, user, opts);
      return;
    }
    if (req.command === 'udp') {
      // VLESS UDP is per-destination; Trojan UDP frames carry their own address and are
      // filtered per packet inside dnsMode.
      if (req.protocol === 'vless' && req.port !== 53) {
        log(`udp only for dns (refused ${req.address}:${req.port}${req.port === 443 ? ', QUIC' : ''})`);
        return;
      }
      await dnsMode(ws, reader, req, user, opts);
      return;
    }
    await tcpMode(ws, reader, req, user, opts);
  } catch (e) {
    if (!(e instanceof ProtocolError)) log(`tunnel: ${(e as Error).message}`);
  } finally {
    try {
      reader.cancel().catch(() => {});
    } catch {
      /* ignore */
    }
    safeCloseWs(ws);
    if (user) opts.onEnd(user);
  }
}

async function tcpMode(
  ws: WSLike,
  reader: ReadableStreamDefaultReader<Uint8Array>,
  req: ProxyRequest,
  user: User,
  opts: TunnelOptions,
): Promise<void> {
  const log = opts.log ?? (() => {});
  const replay: Uint8Array[] = [];
  let replayBytes = 0;
  let canRetry = true;
  let established = false;
  let headerPending = req.protocol === 'vless';
  let writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  let sock: SocketLike | null = null;
  let queue: Promise<void> = Promise.resolve();
  let clientEnded = false;

  const remember = (c: Uint8Array) => {
    if (established || !canRetry) return;
    replayBytes += c.length;
    if (replayBytes > MAX_REPLAY) {
      canRetry = false;
      replay.length = 0;
    } else replay.push(c);
  };

  // Socket writes resolve only once the data is acknowledged, so awaiting each one made
  // uploads RTT-bound (~100 KB/s at 70 ms). Keep up to MAX_INFLIGHT bytes in flight instead;
  // WritableStream keeps them in order, and the cap still gives backpressure.
  let inflight = 0;
  const enqueueWrite = (c: Uint8Array) => {
    queue = queue.then(async () => {
      const w = writer;
      if (!w) return;
      inflight += c.length;
      const settled = w.write(c).then(
        () => {
          inflight -= c.length;
        },
        () => {
          inflight -= c.length;
          // A failed write on the live route ends the session; on a route that has not
          // answered yet the replay buffer covers it.
          if (established && writer === w) safeCloseSocket(sock);
        },
      );
      if (inflight > MAX_INFLIGHT) await settled;
    });
    return queue;
  };

  if (req.payload.length) {
    remember(req.payload);
    opts.onTraffic(user, req.payload.length, 0);
  }

  // Client -> remote pump runs for the life of the connection.
  const clientPump = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        opts.onTraffic(user, value.length, 0);
        remember(value);
        await enqueueWrite(value);
      }
    } catch {
      /* client went away or remote write failed */
    } finally {
      clientEnded = true;
      // A WebSocket has no half-close: client EOF means the session is over.
      safeCloseSocket(sock);
    }
  })();

  const relays = await expandProxyIPs(opts.proxyIPs, opts.dohURL, opts.fetcher).catch(() => opts.proxyIPs.filter((x) => !/^txt:/i.test(x)));
  const stages = stagesOf(buildCandidates(req, { ...opts, proxyIPs: relays }));
  for (let i = 0; i < stages.length; i++) {
    if (clientEnded || ws.readyState !== WS_OPEN) break;
    const win = await raceDial(stages[i], opts, log);
    if (!win) continue;
    const { sock: s, cand: c, target } = win;
    log(`${c.label} connected ${target.hostname}:${target.port}`);
    sock = s;
    const w = s.writable.getWriter();
    // Swap writer and replay everything the client already sent, in order.
    queue = queue.then(async () => {
      writer = w;
      for (const chunk of replay) {
        try {
          await w.write(chunk);
        } catch {
          break;
        }
      }
    });
    await queue.catch(() => {});

    const outcome = await pumpRemote(s, ws, () => {
      if (!established) {
        established = true;
        replay.length = 0;
      }
    }, (chunk) => {
      opts.onTraffic(user, 0, chunk.length);
      if (headerPending) {
        headerPending = false;
        return concat(new Uint8Array([req.version, 0]), chunk);
      }
      return chunk;
    });

    log(`${c.label} ${req.address}:${req.port} -> ${outcome}`);
    if (outcome === 'nodata' && canRetry && !clientEnded && i < stages.length - 1) {
      log(`${c.label} returned no data, trying next route`);
      writer = null;
      try {
        w.releaseLock();
      } catch {
        /* ignore */
      }
      safeCloseSocket(s);
      sock = null;
      continue;
    }
    safeCloseSocket(s);
    break;
  }
  safeCloseSocket(sock);
  safeCloseWs(ws);
  await clientPump.catch(() => {});
}

async function pumpRemote(
  s: SocketLike,
  ws: WSLike,
  onFirstByte: () => void,
  transform: (c: Uint8Array) => Uint8Array,
): Promise<'nodata' | 'ok' | 'aborted'> {
  const r = s.readable.getReader();
  let got = false;
  try {
    for (;;) {
      const { value, done } = await r.read();
      if (done) break;
      if (!value || !value.length) continue;
      if (!got) {
        got = true;
        onFirstByte();
      }
      if (ws.readyState !== WS_OPEN) return 'aborted';
      ws.send(transform(value));
    }
  } catch {
    /* socket reset */
  } finally {
    try {
      r.releaseLock();
    } catch {
      /* ignore */
    }
  }
  return got ? 'ok' : 'nodata';
}

async function dnsMode(
  ws: WSLike,
  reader: ReadableStreamDefaultReader<Uint8Array>,
  req: ProxyRequest,
  user: User,
  opts: TunnelOptions,
): Promise<void> {
  let headerPending = req.protocol === 'vless';
  let rest: Uint8Array = new Uint8Array(0);
  const inflight = new Set<Promise<void>>();

  const send = (frame: Uint8Array) => {
    if (ws.readyState !== WS_OPEN) return;
    opts.onTraffic(user, 0, frame.length);
    if (headerPending) {
      headerPending = false;
      ws.send(concat(new Uint8Array([req.version, 0]), frame));
    } else ws.send(frame);
  };

  const handle = (chunk: Uint8Array) => {
    const buf = rest.length ? concat(rest, chunk) : chunk;
    if (req.protocol === 'vless') {
      const { packets, rest: r } = splitLengthPrefixed(buf);
      rest = r;
      for (const p of packets) {
        const job = dohQuery(opts.dohURL, p, opts.fetcher)
          .then((ans) => send(lengthPrefix(ans)))
          .catch(() => {})
          .finally(() => inflight.delete(job));
        inflight.add(job);
      }
    } else {
      const { packets, rest: r } = splitTrojanUdp(buf);
      rest = r;
      for (const p of packets) {
        if (p.port !== 53) continue;
        const job = dohQuery(opts.dohURL, p.data, opts.fetcher)
          .then((ans) => send(trojanUdpFrame(p.header, ans)))
          .catch(() => {})
          .finally(() => inflight.delete(job));
        inflight.add(job);
      }
    }
    if (rest.length > 65_600) throw new ProtocolError('udp frame too large');
  };

  if (req.payload.length) {
    opts.onTraffic(user, req.payload.length, 0);
    // For Trojan UDP the payload after the request header is the first framed packet.
    handle(req.payload);
  }
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    opts.onTraffic(user, value.length, 0);
    handle(value);
  }
  await Promise.allSettled([...inflight]);
}

async function muxMode(
  ws: WSLike,
  reader: ReadableStreamDefaultReader<Uint8Array>,
  req: ProxyRequest,
  user: User,
  opts: TunnelOptions,
): Promise<void> {
  let headerPending = true;
  let rest: Uint8Array = new Uint8Array(0);
  const inflight = new Set<Promise<void>>();
  const ended = new Set<number>();
  const targets = new Map<number, { network: number; port: number; target: Uint8Array | null }>();

  const send = (frame: Uint8Array) => {
    if (ws.readyState !== WS_OPEN) return;
    opts.onTraffic(user, 0, frame.length);
    if (headerPending) {
      headerPending = false;
      ws.send(concat(new Uint8Array([req.version, 0]), frame));
    } else ws.send(frame);
  };
  const end = (sid: number) => {
    if (ended.has(sid)) return;
    ended.add(sid);
    send(muxEnd(sid));
  };

  const handle = (chunk: Uint8Array) => {
    const buf = rest.length ? concat(rest, chunk) : chunk;
    const { frames, rest: r } = splitMuxFrames(buf);
    rest = r;
    for (const f of frames) {
      if (f.status === 4) continue; // KeepAlive
      if (f.status === 3) {
        targets.delete(f.sessionId);
        ended.add(f.sessionId);
        continue;
      }
      if (f.status === 1) {
        ended.delete(f.sessionId);
        targets.set(f.sessionId, { network: f.network, port: f.port, target: f.target });
      }
      if (ended.has(f.sessionId)) continue;
      const known = targets.get(f.sessionId);
      const network = f.network || known?.network || 0;
      const port = f.target ? f.port : known?.port ?? 0;
      const target = f.target ?? known?.target ?? null;
      if (network !== 2 || port !== 53) {
        opts.log?.(`mux: refused ${network === 2 ? 'udp' : 'tcp'} :${port}${network === 2 && port === 443 ? ' (QUIC)' : ''}`);
        end(f.sessionId);
        continue;
      }
      if (!f.data || !f.data.length) continue;
      const sid = f.sessionId;
      const job = dohQuery(opts.dohURL, f.data, opts.fetcher)
        .then((ans) => send(muxUdpReply(sid, target, ans)))
        .catch(() => {})
        .finally(() => inflight.delete(job));
      inflight.add(job);
    }
    if (rest.length > 65_600) throw new ProtocolError('mux frame too large');
  };

  if (req.payload.length) {
    opts.onTraffic(user, req.payload.length, 0);
    handle(req.payload);
  }
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    opts.onTraffic(user, value.length, 0);
    handle(value);
  }
  await Promise.allSettled([...inflight]);
}
