import { serialize, deserialize } from "node:v8";

/** Only immutable, fully validated publication payloads belong here. Access,
 * serving eligibility and mutable annotations are rechecked outside this cache. */
export class ValidatedServingCache<T> {
  private entries = new Map<string, { bytes: Buffer; expires: number }>();
  private pending = new Map<string, Promise<Buffer>>();
  private bytes = 0;
  private readonly options: { maxBytes: number; maxEntries: number; ttlMs: number };
  private readonly now: () => number;
  constructor(options = { maxBytes: 32 * 1024 * 1024, maxEntries: 2, ttlMs: 10 * 60_000 }, now = Date.now) {
    this.options = options; this.now = now;
  }

  async load(key: string, read: () => Promise<T>): Promise<T> {
    for (const [id, entry] of this.entries) {
      if (entry.expires <= this.now()) { this.entries.delete(id); this.bytes -= entry.bytes.byteLength; }
    }
    const hit = this.entries.get(key);
    if (hit) {
      this.entries.delete(key); this.entries.set(key, hit);
      return deserialize(hit.bytes) as T;
    }
    const existing = this.pending.get(key);
    if (existing) return deserialize(await existing) as T;
    // Do not retain unbounded flights. Overflow uses the original validated path.
    if (this.pending.size >= this.options.maxEntries) return read();
    const flight = (async () => {
      const value = await read();
      // V8's local binary codec preserves -0 and own-property presence and gives
      // every caller a detached DTO; mutations cannot poison later readers.
      const bytes = serialize(value);
      if (bytes.byteLength <= this.options.maxBytes) {
        while (this.entries.size && (this.entries.size >= this.options.maxEntries || this.bytes + bytes.byteLength > this.options.maxBytes)) {
          const first = this.entries.keys().next().value!;
          this.bytes -= this.entries.get(first)!.bytes.byteLength; this.entries.delete(first);
        }
        this.entries.set(key, { bytes, expires: this.now() + this.options.ttlMs });
        this.bytes += bytes.byteLength;
      }
      return bytes;
    })();
    this.pending.set(key, flight);
    try { return deserialize(await flight) as T; }
    finally { this.pending.delete(key); }
  }
}
