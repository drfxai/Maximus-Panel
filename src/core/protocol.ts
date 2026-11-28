// Wire-format parsers for the two inbound protocols Maximus speaks over WebSocket.
// Written from the public protocol descriptions (Xray VLESS docs, Trojan-GFW spec).
// Copyright (c) 2026 DrFXAi. All rights reserved.
import { toHex, td } from '../util/bytes.ts';

export type Command = 'tcp' | 'udp' | 'mux';
export type AddrType = 'ipv4' | 'domain' | 'ipv6';

export interface ProxyRequest {
  protocol: 'vless' | 'trojan';
  /** VLESS: 32-char hex UUID. Trojan: 56-char hex SHA-224 of the password. */
  credential: string;
  command: Command;
  addressType: AddrType;
  address: string;
  port: number;
  /** Bytes after the header that belong to the tunnelled stream. */
  payload: Uint8Array;
  /** VLESS version byte, echoed in the response header. */
  version: number;
}

export class ProtocolError extends Error {}
/** Thrown when the header is truncated: the caller should wait for more bytes. */
export class NeedMore extends Error {}

function ipv6ToString(b: Uint8Array): string {
  const groups: string[] = [];
  for (let i = 0; i < 16; i += 2) groups.push(((b[i] << 8) | b[i + 1]).toString(16));
  // Compress the longest run of zero groups (RFC 5952).
  let bestStart = -1;
  let bestLen = 0;
  for (let i = 0; i < 8; ) {
    if (groups[i] !== '0') {
      i++;
      continue;
    }
    let j = i;
    while (j < 8 && groups[j] === '0') j++;
    if (j - i > bestLen && j - i > 1) {
      bestStart = i;
      bestLen = j - i;
    }
    i = j;
  }
  if (bestStart < 0) return groups.join(':');
  const head = groups.slice(0, bestStart).join(':');
  const tail = groups.slice(bestStart + bestLen).join(':');
  return `${head}::${tail}`;
}

function need(buf: Uint8Array, n: number) {
  if (buf.length < n) throw new NeedMore(`need ${n} bytes`);
}

/** Reads an address in either VLESS (1/2/3) or SOCKS-style Trojan (1/3/4) numbering. */
function readAddress(
  buf: Uint8Array,
  off: number,
  codes: { ipv4: number; domain: number; ipv6: number },
): { type: AddrType; address: string; next: number } {
  need(buf, off + 1);
  const t = buf[off];
  off++;
  if (t === codes.ipv4) {
    need(buf, off + 4);
    return { type: 'ipv4', address: Array.from(buf.subarray(off, off + 4)).join('.'), next: off + 4 };
  }
  if (t === codes.domain) {
    need(buf, off + 1);
    const len = buf[off];
    off++;
    if (len === 0) throw new ProtocolError('empty domain');
    need(buf, off + len);
    const address = td.decode(buf.subarray(off, off + len));
    if (!/^[\w.\-:\[\]]+$/.test(address)) throw new ProtocolError('bad domain');
    return { type: 'domain', address, next: off + len };
  }
  if (t === codes.ipv6) {
    need(buf, off + 16);
    return { type: 'ipv6', address: ipv6ToString(buf.subarray(off, off + 16)), next: off + 16 };
  }
  throw new ProtocolError(`unknown address type ${t}`);
}

/**
 * VLESS request header:
 *   ver(1) uuid(16) addonsLen(1) addons(n) cmd(1) port(2, BE) atyp(1) addr(...)
 */
export function parseVless(buf: Uint8Array): ProxyRequest {
  need(buf, 1 + 16 + 1);
  const version = buf[0];
  if (version !== 0) throw new ProtocolError(`unsupported VLESS version ${version}`);
  const credential = toHex(buf.subarray(1, 17));
  const addonsLen = buf[17];
  let off = 18 + addonsLen;
  need(buf, off + 1);
  const cmdByte = buf[off++];
  if (cmdByte !== 3) need(buf, off + 2);
  const command: Command | null = cmdByte === 1 ? 'tcp' : cmdByte === 2 ? 'udp' : cmdByte === 3 ? 'mux' : null;
  if (!command) throw new ProtocolError(`unknown VLESS command ${cmdByte}`);
  if (command === 'mux') {
    // Mux.Cool / XUDP: Xray writes no address after the command; frames carry their own.
    return { protocol: 'vless', credential, command, addressType: 'domain', address: 'v1.mux.cool', port: 0, payload: buf.subarray(off), version };
  }
  const port = (buf[off] << 8) | buf[off + 1];
  off += 2;
  const a = readAddress(buf, off, { ipv4: 1, domain: 2, ipv6: 3 });
  return {
    protocol: 'vless',
    credential,
    command,
    addressType: a.type,
    address: a.address,
    port,
    payload: buf.subarray(a.next),
    version,
  };
}

/**
 * Trojan request:
 *   hex(SHA224(password))(56) CRLF cmd(1) atyp(1) addr port(2) CRLF payload
 */
export function parseTrojan(buf: Uint8Array): ProxyRequest {
  need(buf, 58);
  if (buf[56] !== 0x0d || buf[57] !== 0x0a) throw new ProtocolError('not trojan');
  const credential = td.decode(buf.subarray(0, 56)).toLowerCase();
  if (!/^[0-9a-f]{56}$/.test(credential)) throw new ProtocolError('bad trojan hash');
  need(buf, 59);
  const cmdByte = buf[58];
  const command: Command | null = cmdByte === 1 ? 'tcp' : cmdByte === 3 ? 'udp' : null;
  if (!command) throw new ProtocolError(`unknown trojan command ${cmdByte}`);
  const a = readAddress(buf, 59, { ipv4: 1, domain: 3, ipv6: 4 });
  need(buf, a.next + 4);
  const port = (buf[a.next] << 8) | buf[a.next + 1];
  const crlf = a.next + 2;
  if (buf[crlf] !== 0x0d || buf[crlf + 1] !== 0x0a) throw new ProtocolError('missing trojan CRLF');
  return {
    protocol: 'trojan',
    credential,
    command,
    addressType: a.type,
    address: a.address,
    port,
    payload: buf.subarray(crlf + 2),
    version: 0,
  };
}

/** A VLESS header starts with version byte 0; a Trojan header starts with an ASCII hex
 * digit and has CRLF at offset 56. */
export function sniffProtocol(buf: Uint8Array): 'vless' | 'trojan' | 'unknown' {
  if (buf.length >= 1 && buf[0] === 0) return 'vless';
  if (buf.length >= 58 && buf[56] === 0x0d && buf[57] === 0x0a) return 'trojan';
  return 'unknown';
}

export function parseRequest(buf: Uint8Array): ProxyRequest {
  const kind = sniffProtocol(buf);
  if (kind === 'trojan') return parseTrojan(buf);
  if (kind === 'vless') return parseVless(buf);
  if (buf.length < 58) throw new NeedMore('undetermined');
  throw new ProtocolError('unknown protocol');
}

// ---- UDP framing ----

/** VLESS UDP: repeated [len(2,BE)][packet]. Returns complete packets + leftover. */
export function splitLengthPrefixed(buf: Uint8Array): { packets: Uint8Array[]; rest: Uint8Array } {
  const packets: Uint8Array[] = [];
  let off = 0;
  while (off + 2 <= buf.length) {
    const len = (buf[off] << 8) | buf[off + 1];
    if (off + 2 + len > buf.length) break;
    packets.push(buf.slice(off + 2, off + 2 + len));
    off += 2 + len;
  }
  return { packets, rest: buf.slice(off) };
}

export function lengthPrefix(p: Uint8Array): Uint8Array {
  const out = new Uint8Array(p.length + 2);
  out[0] = (p.length >> 8) & 0xff;
  out[1] = p.length & 0xff;
  out.set(p, 2);
  return out;
}

/** Trojan UDP: repeated [atyp addr port(2) len(2) CRLF payload]. */
export function splitTrojanUdp(buf: Uint8Array): {
  packets: { address: string; type: AddrType; port: number; data: Uint8Array; header: Uint8Array }[];
  rest: Uint8Array;
} {
  const packets: { address: string; type: AddrType; port: number; data: Uint8Array; header: Uint8Array }[] = [];
  let off = 0;
  while (off < buf.length) {
    try {
      const a = readAddress(buf, off, { ipv4: 1, domain: 3, ipv6: 4 });
      need(buf, a.next + 6);
      const port = (buf[a.next] << 8) | buf[a.next + 1];
      const len = (buf[a.next + 2] << 8) | buf[a.next + 3];
      const start = a.next + 6;
      need(buf, start + len);
      packets.push({
        address: a.address,
        type: a.type,
        port,
        header: buf.slice(off, a.next + 2),
        data: buf.slice(start, start + len),
      });
      off = start + len;
    } catch (e) {
      if (e instanceof NeedMore) break;
      throw e;
    }
  }
  return { packets, rest: buf.slice(off) };
}

/** Builds a Trojan UDP frame: addrHeader(atyp+addr+port) len CRLF payload. */
export function trojanUdpFrame(addrHeader: Uint8Array, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(addrHeader.length + 4 + data.length);
  out.set(addrHeader, 0);
  out[addrHeader.length] = (data.length >> 8) & 0xff;
  out[addrHeader.length + 1] = data.length & 0xff;
  out[addrHeader.length + 2] = 0x0d;
  out[addrHeader.length + 3] = 0x0a;
  out.set(data, addrHeader.length + 4);
  return out;
}

/**
 * Mux.Cool frame (also XUDP, Xray's per-packet UDP over VLESS):
 *   metaLen(2) sessionId(2) status(1) option(1) [network(1) port(2) atyp(1) addr] [globalId(8)]
 *   then, if option has data (0x01): dataLen(2) data
 * status: 1 New, 2 Keep, 3 End, 4 KeepAlive. network: 1 TCP, 2 UDP. atyp: 1 v4, 2 domain, 3 v6.
 */
export interface MuxFrame {
  sessionId: number;
  status: number;
  option: number;
  network: number; // 0 when the frame carries no target
  port: number;
  /** Raw port+atyp+addr bytes, echoed back on replies. */
  target: Uint8Array | null;
  data: Uint8Array | null;
}

export function splitMuxFrames(buf: Uint8Array): { frames: MuxFrame[]; rest: Uint8Array } {
  const frames: MuxFrame[] = [];
  let off = 0;
  for (;;) {
    if (buf.length - off < 2) break;
    const metaLen = (buf[off] << 8) | buf[off + 1];
    if (metaLen < 4) throw new ProtocolError('bad mux metadata');
    const metaEnd = off + 2 + metaLen;
    if (buf.length < metaEnd) break;
    const m = off + 2;
    const sessionId = (buf[m] << 8) | buf[m + 1];
    const status = buf[m + 2];
    const option = buf[m + 3];
    let network = 0;
    let port = 0;
    let target: Uint8Array | null = null;
    if (metaLen > 4) {
      network = buf[m + 4];
      const t = m + 5;
      if (metaEnd - t >= 3) {
        port = (buf[t] << 8) | buf[t + 1];
        const atyp = buf[t + 2];
        let end = t + 3;
        if (atyp === 1) end += 4;
        else if (atyp === 3) end += 16;
        else if (atyp === 2) end += 1 + buf[t + 3];
        else throw new ProtocolError(`bad mux address type ${atyp}`);
        if (end > metaEnd) throw new ProtocolError('mux address overflows metadata');
        target = buf.slice(t, end);
      }
    }
    let next = metaEnd;
    let data: Uint8Array | null = null;
    if (option & 1) {
      if (buf.length - next < 2) break;
      const dl = (buf[next] << 8) | buf[next + 1];
      if (buf.length - next - 2 < dl) break;
      data = buf.slice(next + 2, next + 2 + dl);
      next += 2 + dl;
    }
    frames.push({ sessionId, status, option, network, port, target, data });
    off = next;
  }
  return { frames, rest: buf.slice(off) };
}

/** A Keep frame carrying UDP data back to the client (XUDP form, with the source address). */
export function muxUdpReply(sessionId: number, target: Uint8Array | null, data: Uint8Array): Uint8Array {
  const tgt = target ?? new Uint8Array(0);
  const metaLen = 4 + (tgt.length ? 1 + tgt.length : 0);
  const out = new Uint8Array(2 + metaLen + 2 + data.length);
  out[0] = metaLen >> 8; out[1] = metaLen & 255;
  out[2] = sessionId >> 8; out[3] = sessionId & 255;
  out[4] = 2; out[5] = 1;
  let o = 6;
  if (tgt.length) { out[o++] = 2; out.set(tgt, o); o += tgt.length; }
  out[o++] = data.length >> 8; out[o++] = data.length & 255;
  out.set(data, o);
  return out;
}

/** An End frame closing one mux session (fast failure, so apps fall back at once). */
export function muxEnd(sessionId: number): Uint8Array {
  return new Uint8Array([0, 4, sessionId >> 8, sessionId & 255, 3, 0]);
}
