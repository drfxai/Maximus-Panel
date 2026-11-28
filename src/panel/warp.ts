// WARP account generator: creates an X25519 key pair with WebCrypto and registers a free
// WARP device, returning the WireGuard parameters clients need.
// Copyright (c) 2026 DrFXAi. All rights reserved.
import type { WarpAccount } from '../types.ts';
import { b64encode, b64decode } from '../util/bytes.ts';

const REG_URL = 'https://api.cloudflareclient.com/v0a2158/reg';

export async function x25519KeyPair(): Promise<{ privateKey: string; publicKey: string }> {
  const kp = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
  const pub = new Uint8Array((await crypto.subtle.exportKey('raw', kp.publicKey)) as ArrayBuffer);
  const pkcs8 = new Uint8Array((await crypto.subtle.exportKey('pkcs8', kp.privateKey)) as ArrayBuffer);
  // PKCS#8 for X25519 ends with the 32-byte private scalar.
  const priv = pkcs8.slice(pkcs8.length - 32);
  return { privateKey: b64encode(priv), publicKey: b64encode(pub) };
}

export function reservedFromClientId(clientId: string | undefined): [number, number, number] {
  const b = clientId ? b64decode(clientId) : null;
  return b && b.length >= 3 ? [b[0], b[1], b[2]] : [0, 0, 0];
}

export async function registerWarp(fetcher: typeof fetch = fetch): Promise<WarpAccount> {
  const keys = await x25519KeyPair();
  const res = await fetcher(REG_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'okhttp/3.12.1', 'cf-client-version': 'a-6.30-3596' },
    body: JSON.stringify({ key: keys.publicKey, install_id: '', fcm_token: '', tos: new Date().toISOString(), type: 'Android', model: 'PC', locale: 'en_US' }),
  });
  if (!res.ok) throw new Error(`WARP registration failed: HTTP ${res.status}`);
  const j = (await res.json()) as {
    config?: { client_id?: string; peers?: { public_key: string }[]; interface?: { addresses?: { v4: string; v6: string } } };
  };
  const peer = j.config?.peers?.[0]?.public_key;
  const addr = j.config?.interface?.addresses;
  if (!peer || !addr) throw new Error('WARP registration: unexpected response');
  return {
    privateKey: keys.privateKey,
    peerPublicKey: peer,
    v4: addr.v4,
    v6: addr.v6,
    reserved: reservedFromClientId(j.config?.client_id),
    createdAt: Date.now(),
  };
}
