// Shared data model. Copyright (c) 2026 DrFXAi. All rights reserved.

export interface Env {
  KV: KVNamespace;
  /** Optional: required on the first-run setup form if set (protects a fresh deploy). */
  SETUP_KEY?: string;
  /** Optional: admin panel path, default "/panel". */
  PANEL_PATH?: string;
  /** Optional: Telegram bot token as a Worker secret (overrides the panel value). */
  BOT_TOKEN?: string;
  /** Optional: default relay IP(s) for Cloudflare-hosted targets, comma separated. */
  PROXYIP?: string;
  /** Optional: "1" logs tunnel route decisions (wrangler tail). */
  DEBUG?: string;
  /** Local e2e only: "1" lets the tunnel reach loopback/private targets. Never set in production. */
  ALLOW_PRIVATE_TARGETS?: string;
}

export interface FragmentSpec {
  packets: string;
  length: string;
  interval: string;
}

export type FragmentPreset = 'off' | 'light' | 'balanced' | 'strong' | 'custom';

export interface CustomDomain {
  host: string;
  /** Wildcard DNS (*.host) routed to this worker: enables random subdomain SNI. */
  wildcard: boolean;
  addedAt: number;
  lastCheck?: { ok: boolean; at: number; detail: string };
}

export interface WarpAccount {
  privateKey: string;
  peerPublicKey: string;
  v4: string;
  v6: string;
  reserved: [number, number, number];
  createdAt: number;
}

export interface BotSettings {
  token: string;
  adminChatIds: string[];
  /** Path secret: webhook lives at /bot/<secret>. */
  secret: string;
  /** Telegram secret_token header value. */
  headerSecret: string;
  userMode: boolean;
  /** chatId -> userId links created in user mode. */
  links: Record<string, string>;
  webhookSetAt?: number;
}

export interface Settings {
  schema: number;
  setupDone: boolean;
  adminHash: string;
  sessionSecret: string;
  sessionVersion: number;
  lang: 'fa' | 'en';
  /** Relay IPs/hosts tried when a direct connection to a Cloudflare-hosted target fails. */
  proxyIPs: string[];
  nat64: { enabled: boolean; prefix: string };
  dohURL: string;
  domains: CustomDomain[];
  cleanIPs: string[];
  fragment: { preset: FragmentPreset; custom: FragmentSpec };
  tlsPorts: number[];
  httpPorts: number[];
  enableNonTLS: boolean;
  fingerprint: string;
  ech: { enabled: boolean; configDomain: string; doh: string };
  warp: { enabled: boolean; endpoint: string; accounts: WarpAccount[] };
  chain: { enabled: boolean };
  maxProfiles: number;
  bot: BotSettings;
  subUpdateHours: number;
}

export interface User {
  id: string;
  name: string;
  uuid: string;
  trojanPass: string;
  subToken: string;
  /** Short code a user sends to the Telegram bot in user mode. */
  code: string;
  enabled: boolean;
  /** 0 = unlimited. */
  quotaBytes: number;
  /** epoch ms, 0 = never. */
  expireAt: number;
  /** 0 = unlimited. Approximate: distinct client IPs seen in the last 30 minutes. */
  deviceLimit: number;
  createdAt: number;
  note: string;
}

export interface UserStats {
  up: number;
  down: number;
  lastSeen: number;
  /** ip -> last seen epoch ms */
  ips: Record<string, number>;
}

export interface OwnServer {
  id: string;
  name: string;
  token: string;
  createdAt: number;
  status: 'pending' | 'online';
  ip: string;
  links: string[];
  options: { reality: boolean; hysteria2: boolean; sni: string; port: number; hy2Port: number };
  lastCallback?: number;
}

export interface ScanResult {
  at: number;
  results: { ip: string; ms: number }[];
}
