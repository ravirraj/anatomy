// Stores and reads source-file contents, addressed by the hash the parser
// computed. Rows never rewritten: putting a body a second time is a no-op,
// and the schema refuses updates (migration 20261030040722). The database's
// row policies do the tenant isolation; this module passes organization_id
// the way every writer in this repository does (lib/supabase/admin.ts), it
// does not filter by it as if that were a boundary.

import { createHash } from "node:crypto";
import { MAX_FILE_BYTES } from "../parser/walk.ts";
import { ContentExcludedError, IntegrityError, type ContentKey, type ContentReference, type ContentWrite, type ContentWriteResult } from "./types.ts";
import type { Db } from "./types.ts";

export { ContentExcludedError, IntegrityError } from "./types.ts";
export type { ContentKey, ContentReference, ContentWrite, ContentWriteResult } from "./types.ts";

/** The parser sets the bound twice over — once here, once in the schema. */
export const MAX_CONTENT_BYTES = MAX_FILE_BYTES;

const HASH_PATTERN = /^[0-9a-f]{64}$/;

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function isContentHash(value: string): boolean {
  return HASH_PATTERN.test(value);
}

/**
 * bytea over PostgREST travels as a hex literal ("\x…"); that is the wire
 * format, not a storage choice. The database stores raw bytes; between the
 * client and Postgres only the JSON text form exists.
 */
function toPayload(content: Uint8Array): string {
  return "\\x" + Buffer.from(content).toString("hex");
}

function fromPayload(value: unknown): Uint8Array {
  if (typeof value === "string") {
    // PostgREST's bytea text: "\x<hex>". Lower-case hex; case-insensitive to read.
    const hex = value.startsWith("\\x") ? value.slice(2) : value;
    if (!/^(?:[0-9a-fA-F]{2})*$/.test(hex)) throw new IntegrityError("stored payload is not a bytea hex literal");
    return new Uint8Array(Buffer.from(hex, "hex"));
  }
  if (value instanceof Uint8Array) return value;
  throw new IntegrityError("stored payload arrived in neither the bytea text form nor bytes");
}

/**
 * Writes bytes under their own hash. The hash comes from the bytes, never
 * from the caller; the row's payload is the whole bytes, never a decode of
 * them; an identical body already stored is left exactly as it is.
 */
export async function putContents(db: Db, organizationId: string, content: Uint8Array): Promise<ContentReference> {
  if (content.byteLength > MAX_CONTENT_BYTES) {
    throw new Error(`A file over ${MAX_CONTENT_BYTES} bytes is skipped by the parser and never stored (${content.byteLength} bytes given)`);
  }
  const [result] = await putContentsBatch(db, organizationId, [{ body: content }]);
  if (!result.stored) {
    if (result.reasonCode === "CG001") throw new ContentExcludedError();
    throw new Error(`Storing content failed: ${result.reason}`);
  }
  return { organizationId, contentHash: result.contentHash, size: result.size };
}

/**
 * Writes several bodies in one conflict-safe request. The bodies are hashed
 * here, duplicates within the batch collapse to one row (the first write of
 * a body wins, every later identical write is a no-op), and nothing already
 * stored is ever rewritten. The caller owns chunking: this takes exactly
 * what it is given as one database request, so keep a batch inside the
 * wire's comfort — lib/pipeline/store.ts holds the policy.
 */
export async function putContentsBatch(db: Db, organizationId: string, writes: readonly ContentWrite[]): Promise<ContentWriteResult[]> {
  const results: ContentWriteResult[] = new Array(writes.length);

  // Hash and validate every write once; identical bodies (the only bodies
  // that can share a hash) collapse to one row: the hash's first body stands
  // in for the rest.
  const canonicalOf = new Map<string, number>();
  type Prepared = { contentHash: string; payload: string; size: number; first: number; dupes?: number[] };
  const prepared: Prepared[] = [];
  for (const [i, write] of writes.entries()) {
    if (write.body.byteLength > MAX_CONTENT_BYTES) {
      results[i] = { stored: false, reason: `A file over ${MAX_CONTENT_BYTES} bytes is skipped by the parser and never stored (${write.body.byteLength} bytes given)` };
      continue;
    }
    const contentHash = sha256(write.body);
    const canonical = canonicalOf.get(contentHash);
    if (canonical !== undefined) {
      // A repeat of a body this batch already holds; it gets the same
      // outcome as the body that carries the row.
      (prepared[canonical].dupes ??= []).push(i);
      continue;
    }
    canonicalOf.set(contentHash, prepared.length);
    prepared.push({ contentHash, payload: toPayload(write.body), size: write.body.byteLength, first: i });
  }

  if (prepared.length > 0) {
    // The database security trigger takes one transaction advisory lock per
    // hash. A stable lock order prevents two overlapping batches from
    // deadlocking when their caller order differs.
    prepared.sort((a, b) => a.contentHash.localeCompare(b.contentHash));
    const nowIso = new Date().toISOString();
    const { error } = await db
      .from("file_contents")
      .upsert(
        prepared.map((p) => ({
          organization_id: organizationId,
          content_hash: p.contentHash,
          payload: p.payload,
          size: p.size,
          last_referenced_at: nowIso,
        })),
        { onConflict: "organization_id,content_hash" },
      );
    if (error) {
      for (const p of prepared) {
        results[p.first] = { stored: false, reason: error.message, reasonCode: error.code };
        for (const i of p.dupes ?? []) results[i] = { stored: false, reason: error.message, reasonCode: error.code };
      }
      return results;
    }
  }

  for (const p of prepared) {
    results[p.first] = { stored: true, contentHash: p.contentHash, size: p.size };
    for (const i of p.dupes ?? []) results[i] = { stored: true, contentHash: p.contentHash, size: p.size };
  }
  return results;
}

/** One row of file_contents, as the client sees it. */
type StoredContent = { payload: unknown; size: number };

export function verifiedContent(key: ContentKey, row: StoredContent): Uint8Array {
  const bytes = fromPayload(row.payload);
  if (sha256(bytes) !== key.contentHash) throw new IntegrityError(`stored bytes hash differently than ${key.contentHash}, the identity they are stored under`);
  if (bytes.byteLength !== row.size) {
    throw new IntegrityError(`stored bytes are ${bytes.byteLength} long but the row says ${row.size}, for ${key.contentHash}`);
  }
  return bytes;
}

/**
 * The exact bytes the parser read, or null when the organization holds no
 * such content. The read verifies itself — hash against the identity,
 * length against the row's own record — and throws rather than pass a
 * changed payload along as if it were the file.
 */
export async function getContent(db: Db, organizationId: string, contentHash: string): Promise<Uint8Array | null> {
  if (!isContentHash(contentHash)) throw new IntegrityError(`not a content hash: ${contentHash}`);
  const { data, error } = await db
    .from("file_contents")
    .select("payload, size")
    .eq("organization_id", organizationId)
    .eq("content_hash", contentHash)
    .maybeSingle();
  if (error) throw new Error(`Reading content failed: ${error.message}`);
  if (!data) return null;
  return verifiedContent({ organizationId, contentHash }, data);
}

/** Whether the bytes are held, without reading them: size is selected, payload is not. */
export async function existsContent(db: Db, organizationId: string, contentHash: string): Promise<boolean> {
  if (!isContentHash(contentHash)) throw new IntegrityError(`not a content hash: ${contentHash}`);
  const { data, error } = await db
    .from("file_contents")
    .select("size")
    .eq("organization_id", organizationId)
    .eq("content_hash", contentHash)
    .maybeSingle();
  if (error) throw new Error(`Checking for content failed: ${error.message}`);
  return data !== null;
}
