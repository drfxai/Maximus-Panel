// Test helpers: in-memory KV. Copyright (c) 2026 DrFXAi.
export class MemoryKV {
  data = new Map<string, string>();
  /** expirationTtl (seconds) of the last put per key, for TTL assertions. */
  ttl = new Map<string, number>();
  writes = 0;
  async get(key: string, type?: string): Promise<unknown> {
    const v = this.data.get(key);
    if (v === undefined) return null;
    return type === 'json' ? JSON.parse(v) : v;
  }
  async put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void> {
    this.writes++;
    this.data.set(key, value);
    if (opts?.expirationTtl) this.ttl.set(key, opts.expirationTtl);
    else this.ttl.delete(key);
  }
  async delete(key: string): Promise<void> {
    this.data.delete(key);
    this.ttl.delete(key);
  }
}
