// Reads source-file contents through a live `files` row, so file identity,
// organization isolation and content integrity are checked in one place —
// never from an id or organization a caller just asserted.
//
// A read goes: file row (the caller's own policies filter it) → its hash and
// content_status → the immutable content row by (organization, hash),
// verified hash-and-size before anything is served. A file whose content is
// `absent` is fetched back from GitHub at the commit that was analysed,
// hash-verified against the parsed identity, stored through the same
// immutable store the pipeline writes with, and only then marked `stored` —
// the lazy backfill TODO §3.4 describes. This module imports no Next.js and
// no Clerk, so a script can drive it like lib/content/store.ts can; the
// caller chooses the client and thereby the policies.

import { countLines } from "../parser/walk.ts";
import { withinQuestionPublication, type QuestionPublication } from "../analysis/question-publication.ts";
import { fetchFileAt, type Repository } from "../pipeline/github.ts";
import { createAdminSupabase } from "../supabase/admin.ts";
import { cachedGetContent, getContentCache, type ContentCache } from "./cache.ts";
import { ContentExcludedError, ConsistencyError, isBackfillEligible, type Db } from "./types.ts";
import { existsContent, getContent, putContents, sha256, verifiedContent } from "./store.ts";

export { ConsistencyError, IntegrityError } from "./types.ts";

/**
 * The read service's dependencies. Members have no write grant on
 * `files` or `file_contents`, so a backfill's writes go through the
 * pipeline's writer; the read client stays the caller's own so its policies
 * hold. `fetchFile` is injectable for tests; production uses the
 * commit-pinned GitHub fetch every other consumer already uses.
 */
export type BackfillDeps = {
  /** The writer client for content and metadata; defaults to the admin client. */
  writer?: Db;
  /** One file's bytes at one commit; defaults to the pipeline's fetch. */
  fetchFile?: typeof fetchFileAt;
  /** Optional content cache; defaults to the process-wide singleton. Pass null to bypass. */
  cache?: ContentCache | null;
  /** A sealed file keeps its publication-owned status during source retrieval. */
  preserveFileStatus?: boolean;
  publication?: QuestionPublication;
  expectedHash?: string;
};

/**
 * The whole source of one file, verified. `text` is the file's decoded
 * source text — the exact bytes the parser read, nothing normalized. The
 * `lineCount` is the parser's own convention (`files.lines`), never a new
 * one.
 */
export type FileSource = {
  fileId: string;
  path: string;
  /** sha256 of the bytes, the same value the files row and the content row hold. */
  contentHash: string;
  text: string;
  lineCount: number;
};

/** One row of files, as the read needs it, with its analysis and project resolved to the analysed commit's repository. */
type FileRecord = {
  id: string;
  path: string;
  hash: string | null;
  content_status: string;
  organization_id: string;
  publication_id?: string | null;
  lines: number | null;
  analysis: {
    commit_sha: string | null;
    project: { repo_owner: string; repo_name: string } | null;
  } | null;
};

async function resolveFile(db: Db, fileId: string, pin?: QuestionPublication): Promise<FileRecord | null> {
  const query = db
    .from("files")
    .select(
      "id, path, hash, lines, content_status, organization_id, publication_id, analysis:analyses(commit_sha, project:projects(repo_owner, repo_name))",
    )
    .eq("id", fileId);
  const { data, error } = await (pin
    ? withinQuestionPublication(query.eq("analysis_id", pin.analysisId), pin)
    : query).maybeSingle();
  if (error) throw new Error(`Reading the file failed: ${error.message}`);
  if (pin && data?.analysis?.commit_sha !== pin.revision) return null;
  return data ?? null;
}

async function loadSource(db: Db, fileId: string, deps: BackfillDeps): Promise<FileSource | null> {
  const file = await resolveFile(db, fileId, deps.publication);
  if (!file) return null;
  if (deps.expectedHash !== undefined && file.hash !== deps.expectedHash) return null;
  // The parser sets hash only on files it indexed (an indexed file is
  // exactly a storeable one); skipped rows carry no hash and no content.
  const { hash } = file;
  if (hash === null) return null;

  const text = await sourceOfCheckedRows(db, { ...file, hash }, deps);
  if (text === null) return null;
  // The decode is the parser's own (bytes → utf8), so line N here is the
  // line N the parser recorded, without inventing a second convention.
  return {
    fileId,
    path: file.path,
    contentHash: hash,
    text,
    lineCount: countLines(text),
  };
}

/**
 * The bytes of `file`'s parsed source as a utf8 string. A `stored` claim is
 * checked against the content table — it is a promise, not proof — and an
 * `absent` one goes to the verified backfill.
 */
async function sourceOfCheckedRows(db: Db, file: FileRecord & { hash: string }, deps: BackfillDeps): Promise<string | null> {
  // Security states are terminal for this read. They never inspect the
  // content table and, critically, never reach GitHub backfill.
  if (file.content_status === "excluded" || file.content_status === "legacy_unclassified") return null;
  if (file.content_status === "stored") {
    // The store verifies the row itself — hash against the identity, length
    // against the row's own record — and throws rather than serve damaged
    // bytes. A stored claim with no row behind it is a database that
    // contradicts itself: reported, never smoothed into a null.
    const bytes = await getCachedOrDb(db, file.organization_id, file.hash, deps);
    if (bytes === null) {
      throw new ConsistencyError(
        `${file.path} claims its content is stored, but the content table holds nothing under ${file.hash}`,
      );
    }
    return bytesToText(bytes);
  }
  if (!isBackfillEligible(file.content_status)) {
    throw new ConsistencyError(
      `content_status of ${file.path} is ${JSON.stringify(file.content_status)}, which the schema does not define`,
    );
  }

  // An `absent` claim, too, is not proof of absence: a backfill that wrote
  // content but died before its metadata update leaves exactly this state,
  // and a concurrent backfill may have landed between our read and now.
  // The content table, not the status, is the record.
  // The member content policy requires a stored reference, while a managed
  // reference can remain absent after ingestion. This backend read is only
  // reached after resolving the exact pinned file under the member's RLS.
  const isManaged = Boolean(deps.preserveFileStatus || deps.publication?.publicationId || file.publication_id);
  const contentDb = isManaged ? writerFor(deps) : db;
  const bytes = isManaged
    ? await getCachedOrDb(contentDb, file.organization_id, file.hash, deps)
    : await getContent(contentDb, file.organization_id, file.hash);
  if (bytes !== null) {
    // Content is there and verified; the status is bookkeeping. Managed
    // publications never mutate `files.content_status` via legacy writes.
    const outcome = isManaged ? { state: "done" as const }
      : await flagStored(deps, { id: file.id, organizationId: file.organization_id, hash: file.hash });
    if (outcome.state === "blocked" || outcome.state === "stale" || outcome.state === "vanished") return null;
    return bytesToText(bytes);
  }
  return backfillFromGitHub(db, file, deps);
}

/**
 * The verified backfill: the file's own bytes, fetched from GitHub at
 * exactly the commit this analysis parsed (never a branch, never HEAD),
 * refused unless they hash to the parsed identity, stored through the
 * immutable store, the store's write confirmed, and the files row marked
 * `stored` only if it is still the row this content belongs to. Nothing in
 * this flow writes before verifying, and nothing is written twice.
 */
async function backfillFromGitHub(db: Db, file: FileRecord & { hash: string }, deps: BackfillDeps): Promise<string | null> {
  const project = file.analysis?.project ?? null;
  const commitSha = file.analysis?.commit_sha ?? null;
  // Without the analysed commit there is nothing verified to fetch from:
  // falling back to a branch would serve code that was never parsed.
  if (project === null || commitSha === null) return null;
  const repository: Repository = { owner: project.repo_owner, name: project.repo_name };

  const bytes = await fetchFor(deps)(repository, commitSha, file.path);
  if (bytes === null) return null; // not at the analysed commit — genuinely unavailable content
  const bytesHash = sha256(bytes);
  if (bytesHash !== file.hash) {
    throw new ConsistencyError(
      `GitHub's copy of ${file.path} at ${commitSha.slice(0, 7)} hashes to ${bytesHash}, not to the parsed ${file.hash}`,
    );
  }

  try {
    await putContents(writerFor(deps), file.organization_id, bytes);
  } catch (error) {
    // Quarantine may have won after the GitHub request began. That is a
    // normal security race: retain, cache, and serve nothing.
    if (error instanceof ContentExcludedError) return null;
    throw error;
  }
  if (!(await existsContent(writerFor(deps), file.organization_id, file.hash))) {
    throw new Error(`putContents reported success but ${file.hash}'s content row is not there`);
  }

  const isManaged = Boolean(deps.preserveFileStatus || deps.publication?.publicationId || file.publication_id);
  const outcome = isManaged ? { state: "done" as const }
    : await flagStored(deps, { id: file.id, organizationId: file.organization_id, hash: file.hash });
  if (deps.publication?.publicationId) {
    const current = await resolveFile(db, file.id, deps.publication);
    if (current?.hash !== file.hash || current.path !== file.path
      || (current.content_status !== "stored" && current.content_status !== "absent")) return null;
  }
  switch (outcome.state) {
    case "done":
    case "failed":
      // "failed": bookkeeping did not go through; the content did. The text
      // is verified either way, and the next read re-tries the flip.
      if (deps.cache !== null) {
        (deps.cache ?? fromCacheSingleton()).set(file.organization_id, file.hash, bytes);
      }
      return bytesToText(bytes);
    case "stale":
    case "vanished":
    case "blocked":
      // The row is no longer the one this content belongs to (a re-index
      // replaced it mid-read, the id died, or quarantine won). Any old bytes
      // are either quarantine's deletion or GC's business; they are never
      // served as the current file.
      return null;
  }
}

// ---- the conditional metadata update ----

type FlagOutcome = { state: "done" | "failed" | "blocked" | "stale" | "vanished" };

/**
 * Marks the row stored, but only while the row still says what it said when
 * the content was resolved — same id, same hash, still `absent` — so a
 * re-index that replaced the row mid-backfill is never stamped by it. Two
 * losers of that race are still both true writes: the metadata update is
 * idempotent and re-entrant, and the re-check below tells "another worker
 * already marked it", which is fine, from "the identity moved", which is
 * not.
 */
async function flagStored(deps: BackfillDeps, file: { id: string; organizationId: string; hash: string }): Promise<FlagOutcome> {
  const { data: flipped, error } = await writerFor(deps)
    .from("files")
    .update({ content_status: "stored" })
    .eq("id", file.id)
    .eq("organization_id", file.organizationId)
    .eq("hash", file.hash)
    .eq("content_status", "absent")
    .select("id");
  if (error) {
    if (error.code === "CG001") return { state: "blocked" };
    // A failed bookkeeping write: content stays verified, the row still
    // says absent, the next read re-tries. Warned, not swallowed.
    console.warn(`flagging ${file.id} as stored failed (${error.message}); content is stored and the next read re-tries`);
    return { state: "failed" };
  }
  if (flipped.length > 0) return { state: "done" };
  const { data: row, error: rereadError } = await writerFor(deps)
    .from("files")
    .select("hash, content_status")
    .eq("id", file.id)
    .eq("organization_id", file.organizationId)
    .maybeSingle();
  if (rereadError) throw new Error(`The recheck after the metadata update failed: ${rereadError.message}`);
  if (row === null) return { state: "vanished" };
  if (row.hash !== file.hash) return { state: "stale" };
  if (row.content_status === "excluded" || row.content_status === "legacy_unclassified") return { state: "blocked" };
  // The row is still the file, still with the hash the content backs: it was
  // flipped already (a concurrent backfill won the identical race), or it
  // was stored all along. Both are the same finished state.
  return { state: "done" };
}

// ---- the service surface ----

/**
 * The file's complete source text, or null when there is none. The text is
 * the exact parsed bytes, decoded the parser's way — line endings kept as
 * they are, trailing whitespace kept, an empty file returned as "" (never
 * mistaken for missing content), never truncated.
 */
export async function getFileContent(db: Db, fileId: string, deps: BackfillDeps = {}): Promise<string | null> {
  const source = await loadSource(db, fileId, deps);
  return source === null ? null : source.text;
}

/**
 * Bounded batch prefetch for request-scoped retrieval. Verifies the exact
 * same publication pinning, commit_sha, content_status, expectedHash, and
 * sha256/size invariants as loadSource, returning only verified files.
 */
export async function prefetchFileContents(
  db: Db,
  requested: readonly { fileId: string; contentHash: string }[],
  deps: BackfillDeps = {},
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const unique = new Map<string, string>();
  for (const item of requested) {
    if (item.fileId && item.contentHash && !unique.has(item.fileId)) unique.set(item.fileId, item.contentHash);
  }
  const entries = [...unique.entries()];
  const cache = deps.cache === null ? null : (deps.cache ?? getContentCache());
  for (let i = 0; i < entries.length; i += 50) {
    const chunk = entries.slice(i, i + 50);
    const expectedById = new Map(chunk);
    const query = db
      .from("files")
      .select("id, path, hash, lines, content_status, organization_id, publication_id, analysis:analyses(commit_sha)")
      .in("id", chunk.map(([id]) => id));
    const { data, error } = await (deps.publication
      ? withinQuestionPublication(query.eq("analysis_id", deps.publication.analysisId), deps.publication)
      : query);
    if (error) throw new Error(`Failed to prefetch files: ${error.message}`);
    if (!data) continue;

    type ValidRow = { id: string; organization_id: string; hash: string; isManaged: boolean };
    const pending: ValidRow[] = [];
    for (const row of data as unknown as Array<FileRecord & { id: string }>) {
      if (!row.hash || row.hash !== expectedById.get(row.id)) continue;
      if (deps.publication && row.analysis?.commit_sha !== deps.publication.revision) continue;
      if (row.content_status === "excluded" || row.content_status === "legacy_unclassified") continue;
      if (row.content_status !== "stored" && !isBackfillEligible(row.content_status)) continue;
      const isManaged = Boolean(deps.preserveFileStatus || deps.publication?.publicationId || row.publication_id);
      if (row.content_status !== "stored" && !isManaged) continue;
      const cached = cache?.get(row.organization_id, row.hash);
      if (cached) {
        result.set(row.id, bytesToText(cached));
      } else {
        pending.push({ id: row.id, organization_id: row.organization_id, hash: row.hash, isManaged });
      }
    }

    const byOrgDb = new Map<string, { db: Db; orgId: string; rows: ValidRow[] }>();
    for (const item of pending) {
      const key = `${item.organization_id}:${item.isManaged ? "m" : "r"}`;
      let group = byOrgDb.get(key);
      if (!group) {
        group = { db: item.isManaged ? writerFor(deps) : db, orgId: item.organization_id, rows: [] };
        byOrgDb.set(key, group);
      }
      group.rows.push(item);
    }
    for (const group of byOrgDb.values()) {
      const hashes = [...new Set(group.rows.map((r) => r.hash))];
      for (let j = 0; j < hashes.length; j += 32) {
        const hashSlice = hashes.slice(j, j + 32);
        const { data: contentRows, error: contentErr } = await group.db
          .from("file_contents")
          .select("content_hash, payload, size")
          .eq("organization_id", group.orgId)
          .in("content_hash", hashSlice);
        if (contentErr) throw new Error(`Failed to prefetch file contents: ${contentErr.message}`);
        if (!contentRows) continue;
        const decodedByHash = new Map<string, string>();
        for (const cr of contentRows as Array<{ content_hash: string; payload: unknown; size: number }>) {
          const bytes = verifiedContent({ organizationId: group.orgId, contentHash: cr.content_hash }, cr);
          cache?.set(group.orgId, cr.content_hash, bytes);
          decodedByHash.set(cr.content_hash, bytesToText(bytes));
        }
        for (const r of group.rows) {
          const text = decodedByHash.get(r.hash);
          if (text !== undefined) result.set(r.id, text);
        }
      }
    }
  }
  return result;
}

/**
 * Lines 1-based inclusive, in the parser's own numbering (files.lines). The
 * returned text joins the lines with \n; a line that ends in \r (a CRLF
 * file) is returned without it, the way the parser reads a line's own text.
 * Strict bounds: a range that runs past the file's last line is null, not a
 * clamped prefix, and never silently truncated. Invalid numbers — not
 * integers, zero or negative, start after end — are the caller's bug and
 * rejected loudly.
 */
export async function getFileLines(
  db: Db,
  fileId: string,
  startLine: number,
  endLine: number,
  deps: BackfillDeps = {},
): Promise<string | null> {
  requireRange(startLine, endLine);
  const source = await loadSource(db, fileId, deps);
  if (source === null) return null;
  return sliceLines(source.text, startLine, endLine);
}

// ---- the line view ----

function requireRange(startLine: number, endLine: number): void {
  if (!Number.isInteger(startLine) || !Number.isInteger(endLine)) {
    throw new RangeError(`lines are whole numbers, not ${startLine} and ${endLine}`);
  }
  if (startLine < 1 || endLine < 1) {
    throw new RangeError(`lines are 1-based, not ${startLine} and ${endLine}`);
  }
  if (startLine > endLine) {
    throw new RangeError(`the range ${startLine}..${endLine} ends before it starts`);
  }
}

/**
 * The source line view. The split is the parser's own: content breaks on \n,
 * and the trailing "" a final newline leaves in its own split is not a line,
 * exactly the adjustment `countLines` in lib/parser/walk.ts (files.lines)
 * makes. A line's text is what separates it from the next; its terminator is
 * not the text. Returns null when either end of the range lies past the
 * file's last line.
 */
export function sliceLines(content: string, startLine: number, endLine: number): string | null {
  requireRange(startLine, endLine);
  const parts = content.split("\n");
  if (parts.length > 0 && parts[parts.length - 1] === "") parts.pop();
  if (startLine > parts.length || endLine > parts.length) return null;
  const lines: string[] = [];
  for (let at = startLine - 1; at < endLine; at++) {
    const line = parts[at]!;
    lines.push(line.endsWith("\r") ? line.slice(0, -1) : line);
  }
  return lines.join("\n");
}

// ---- dependency resolution ----

function writerFor(deps: BackfillDeps): Db {
  return deps.writer ?? createAdminSupabase();
}

function fetchFor(deps: BackfillDeps): typeof fetchFileAt {
  return deps.fetchFile ?? fetchFileAt;
}

function fromCacheSingleton(): ContentCache {
  return getContentCache();
}

/**
 * Read content through the cache, falling back to the database.
 * The cache is keyed by (organization_id, content_hash), so a re-index
 * that changes the hash naturally produces a miss — no purge needed.
 * When deps.cache is null, no caching is used.
 */
async function getCachedOrDb(db: Db, organizationId: string, contentHash: string, deps: BackfillDeps): Promise<Uint8Array | null> {
  // cache === null means explicitly bypass caching for this call
  if (deps.cache === null) {
    return getContent(db, organizationId, contentHash);
  }
  return cachedGetContent(organizationId, contentHash, () => getContent(db, organizationId, contentHash), deps.cache ?? undefined);
}

function bytesToText(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("utf8");
}
