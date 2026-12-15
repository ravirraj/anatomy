import type { ValidationOptions } from "./contract.ts";
import { assertJson, canonicalEnvelope, canonicalJson, limits } from "./safety.ts";
import { parseAnalysisJson } from "./serialize.ts";
import { reconstructPhysicalEnvelope } from "./publication-readback.ts";
import { preparePublication, publicationManifest } from "./writer.ts";
import { digest, type SqlRow } from "./writer-rows.ts";
import { WRITER_LIMITS } from "./writer-plan.ts";
import { WRITER_TABLES } from "./writer-tables.ts";
import type { PublicationScope } from "./storage-profile.ts";
import type { AnalysisEnvelopeV1, SourceId } from "./types.ts";

export type FrozenScope = PublicationScope & { attempt: number };
export type FrozenSnapshot = {
  scope: FrozenScope;
  frozenAt: string;
  freezeToken: string;
  planDigest: string;
  envelopeDigest: string;
  revisionJ: string;
  presence: { status: "present" } | { status: "absent"; reason: string };
  /** Exact PostgreSQL JSONB text that the freeze migration hashes. */
  planPreimage: string;
};
export type Cursor = readonly (number | string)[];
export type PublicationReader = {
  /** Additional queued transport DTOs must share the existing memory budget. */
  retainedMemoryBytes?(): number;
  frozen(scope: FrozenScope): Promise<FrozenSnapshot | null>;
  page(scope: FrozenScope, table: string, after: Cursor | null, limit: number): Promise<{ scope: FrozenScope; rows: SqlRow[] }>;
};
export const READBACK_LIMITS = Object.freeze({
  rows: WRITER_LIMITS.planRows, bytes: WRITER_LIMITS.planBytes, fieldBytes: WRITER_LIMITS.chunkBytes,
  pageRows: 16, memoryBytes: 512 * 1024 * 1024, indexBytes: 128 * 1024 * 1024,
  reconstructionBytes: 384 * 1024 * 1024, depth: 64, nodes: 500_000,
});
export type ReadbackLimits = Partial<Record<keyof typeof READBACK_LIMITS, number>>;
export class ReadbackBudgetError extends Error {
  readonly limit?: keyof typeof READBACK_LIMITS;
  constructor(limit?: keyof typeof READBACK_LIMITS) {
    super("publication validation budget exceeded");
    this.name = "ReadbackBudgetError";
    this.limit = limit;
  }
}
export const pk = (table: string) => WRITER_TABLES[table].keys.find(k => k.type === "p")!.columns
  .filter(k => !["organization_id", "analysis_id", "publication_id"].includes(k));
export function cursorFor(table: string, row: SqlRow): Cursor {
  return pk(table).map(column => {
    const v = row[column];
    if (typeof v === "string" || (typeof v === "number" && Number.isSafeInteger(v))) return v;
    throw Error("invalid physical primary key");
  });
}
export function compareCursor(a: Cursor, b: Cursor) {
  for (const [index, value] of a.entries()) {
    const other = b[index];
    const delta = typeof value === "string" && typeof other === "string"
      ? Buffer.compare(Buffer.from(value), Buffer.from(other)) : Number(value) - Number(other);
    if (delta !== 0) return delta;
  }
  return 0;
}
export function normalizePhysicalRow(table: string, data: SqlRow, scope: PublicationScope): SqlRow {
  const descriptor = WRITER_TABLES[table];
  const owned = { ...descriptor.defaults, ...data, organization_id: scope.organizationId,
    ...(table === "file_roles" ? {} : { analysis_id: scope.analysisId, publication_id: scope.publicationId, publication_key: scope.publicationId }) };
  return Object.fromEntries(descriptor.columns.map(column => [column,
    column === "content_status" ? "absent" : Reflect.get(owned, column) ?? null]));
}
function validScope(expected: FrozenScope, actual: FrozenScope) {
  return expected.organizationId === actual.organizationId && expected.analysisId === actual.analysisId
    && expected.publicationId === actual.publicationId && expected.attempt === actual.attempt;
}
// Charge the resident representation rather than escaped wire JSON.
// Each object reserves space for its properties, keys and references.
export function residentBytes(value: unknown): number {
  if (typeof value === "string") return 32 + value.length * 2;
  if (value === null || typeof value !== "object") return 16;
  if (Array.isArray(value)) return 64 + value.reduce((sum, item) => sum + 16 + residentBytes(item), 0);
  return 64 + Object.entries(value).reduce((sum, [key, item]) =>
    sum + 64 + key.length * 2 + residentBytes(item), 0);
}
function ownedRow(table: string, row: SqlRow, scope: FrozenScope) {
  const columns = WRITER_TABLES[table].columns;
  if (Object.keys(row).length !== columns.length || columns.some(k => !Object.hasOwn(row, k))) throw Error("invalid physical columns");
  if (row.organization_id !== scope.organizationId || (table !== "file_roles"
    && (row.analysis_id !== scope.analysisId || row.publication_id !== scope.publicationId))) throw Error("invalid physical owner");
  if (columns.includes("publication_key") && row.publication_key !== scope.publicationId) throw Error("invalid publication key");
  if (table === "files" && row.content_status !== "absent" && row.content_status !== "excluded") throw Error("invalid managed content status");
}
type Failure = "not-frozen" | "reader-failure" | "invalid-commitment" | "invalid-physical-rows" |
  "invalid-envelope" | "envelope-digest-mismatch" | "physical-plan-mismatch" | "publication-turnover" | "validation-budget";
type ValidationResult =
  | { status: "rejected"; code: Failure; scope: FrozenScope }
  | { status: "validated"; scope: FrozenScope; freezeToken: string; frozenAt: string; planDigest: string;
    receiptDigest: string; revisionJ: string; envelopeDigest: string; plannerVersion: 1;
    mappingVersion: 1; validatorVersion: 1; checksPerformed: string[]; checksNotPerformed: string[];
    resources: { memoryAccountingVersion: 2; milliseconds: number; peakHeapBytes: number; estimatedMemoryBytes: number; isolatedProcess: boolean };
    physicalCounts: Record<string, number>; reconstructedCounts: Record<string, number>; envelope: AnalysisEnvelopeV1 };
export type AuthorizedSources = { revision: string; bytes: ReadonlyMap<SourceId, Uint8Array> };

export async function validateFrozenPublication(reader: PublicationReader, scope: FrozenScope, options: {
  limits?: ReadbackLimits; policy?: Omit<ValidationOptions, "sources" | "limits">; sources?: AuthorizedSources;
  /** Only a dedicated validator process can attribute its entire heap to this job. */
  isolatedProcess?: boolean;
  onBudgetExceeded?: (limit: keyof typeof READBACK_LIMITS, usage: { peakHeapBytes: number; estimatedMemoryBytes: number }) => void;
} = {}): Promise<ValidationResult> {
  let phase: Failure = "reader-failure";
  const started = performance.now();
  let peakHeapBytes = 0, estimatedMemoryBytes = 0;
  const reject = (code: Failure): ValidationResult => ({ status: "rejected", code, scope });
  try {
    const budget = { ...READBACK_LIMITS, ...options.limits };
    for (const [k, cap] of Object.entries(READBACK_LIMITS)) {
      const value = budget[k as keyof typeof budget];
      if (!Number.isSafeInteger(value) || value < 1 || value > cap) throw new ReadbackBudgetError();
    }
    const jsonLimits = limits({ maxDepth: budget.depth, maxNodes: budget.nodes, metadataDepth: Math.min(budget.depth, 16) });
    const snapshot = await reader.frozen(scope);
    if (!snapshot || !validScope(scope, snapshot.scope)) return reject("not-frozen");
    phase = "invalid-commitment";
    if (Buffer.byteLength(snapshot.planPreimage) > 4 * 1024 * 1024) throw new ReadbackBudgetError();
    const parsed = parseAnalysisJson(snapshot.planPreimage, { limits: jsonLimits }) as unknown[];
    if (!Array.isArray(parsed) || parsed.length !== 7 || parsed[0] !== "anatomy.publication.plan.v1"
      || parsed[1] !== scope.organizationId || parsed[2] !== scope.analysisId || parsed[3] !== scope.publicationId
      || parsed[4] !== scope.attempt || parsed[5] !== snapshot.envelopeDigest
      || digest(snapshot.planPreimage) !== snapshot.planDigest
      || digest("anatomy.publication.freeze.v1:" + snapshot.planDigest) !== snapshot.freezeToken) return reject(phase);
    const manifest = parsed[6] as ReturnType<typeof publicationManifest>;
    const tableNames = Object.keys(WRITER_TABLES).filter(table =>
      table !== "analysis_compatibility_metadata_fragments" || Object.hasOwn(manifest?.counts ?? {}, table));
    if (!manifest || manifest.plannerVersion !== 1 || !Array.isArray(manifest.chunks)
      || !manifest.counts || Object.keys(manifest.counts).length !== tableNames.length
      || tableNames.some(table => !Number.isSafeInteger(manifest.counts[table]) || manifest.counts[table] < 0)) return reject(phase);
    if (Object.values(manifest.counts).reduce((sum, count) => sum + count, 0) > budget.rows) throw new ReadbackBudgetError();

    const tables: Record<string, SqlRow[]> = {};
    let bytes = Buffer.byteLength(snapshot.planPreimage), rows = 0, rawSourceBytes = 0, metadataBytes = 0, indexBytes = 0;
    let physicalMemory = residentBytes(snapshot.planPreimage), reconstructionMemory = 0;
    let memoryChecks = 0;
    let lastHeapBytes = 0;
    // Conservative accounting for copies, UTF-16 strings, objects and row indexes.
    // This is an admission budget, not a process-wide V8 heap limit.
    const memory = (sampleHeap = false) => {
      const indexes = indexBytes;
      // Collection holds one physical row graph. Reconstruction reserves its
      // decoded metadata until the actual DTO size is known. Replanning below
      // reserves the second row graph and both DTOs before allocating them.
      const queued = reader.retainedMemoryBytes?.() ?? 0;
      if (!Number.isSafeInteger(queued) || queued < 0) throw new ReadbackBudgetError("memoryBytes");
      const copies = physicalMemory + reconstructionMemory + rawSourceBytes * 32 + metadataBytes * 4 + queued;
      const heapBytes = (sampleHeap || (++memoryChecks & 63) === 0)
        ? (lastHeapBytes = process.memoryUsage().heapUsed)
        : lastHeapBytes;
      peakHeapBytes = Math.max(peakHeapBytes, heapBytes);
      estimatedMemoryBytes = Math.max(estimatedMemoryBytes, indexes + copies);
      if (bytes + rawSourceBytes > budget.bytes) throw new ReadbackBudgetError("bytes");
      if (indexes > budget.indexBytes) throw new ReadbackBudgetError("indexBytes");
      if (copies > budget.reconstructionBytes) throw new ReadbackBudgetError("reconstructionBytes");
      if (indexes + copies > budget.memoryBytes || (options.isolatedProcess && heapBytes > budget.memoryBytes)) throw new ReadbackBudgetError("memoryBytes");
    };
    memory(true);
    for (const table of tableNames) {
      const all: SqlRow[] = tables[table] = [];
      let after: Cursor | null = null;
      for (;;) {
        phase = "reader-failure";
        const page = await reader.page(scope, table, after, budget.pageRows);
        phase = "invalid-physical-rows";
        if (!validScope(scope, page.scope) || !Array.isArray(page.rows) || page.rows.length > budget.pageRows) return reject(phase);
        if (page.rows.length === 0) break;
        for (const row of page.rows) {
          assertJson(row, jsonLimits);
          ownedRow(table, row, scope);
          for (const field of Object.values(row)) {
            if ((typeof field === "object" && field !== null) || (typeof field === "string" && field.length * 6 + 2 > budget.fieldBytes)) {
              if (Buffer.byteLength(JSON.stringify(field)) > budget.fieldBytes) throw new ReadbackBudgetError();
            }
          }
          bytes += Buffer.byteLength(JSON.stringify(row));
          physicalMemory += residentBytes(row);
          if (++rows > budget.rows) throw new ReadbackBudgetError();
          memory();
          const key = cursorFor(table, row);
          if (after && compareCursor(after, key) >= 0) return reject(phase);
          after = key;
          all.push(row);
          if (all.length > manifest.counts[table]) return reject(phase);
        }
      }
      if (all.length !== manifest.counts[table]) return reject("invalid-physical-rows");
    }
    phase = "invalid-envelope";
    tables.analysis_compatibility_metadata_fragments ??= [];
    let envelope: ReturnType<typeof reconstructPhysicalEnvelope> | undefined = reconstructPhysicalEnvelope(tables, snapshot.presence, (size) => {
      metadataBytes += size;
      memory();
    }, (size) => {
      indexBytes += size;
      memory();
    });
    memory();
    let sourceBytes: ReadonlyMap<SourceId, Uint8Array> | undefined;
    if (options.sources) {
      const revision = parseAnalysisJson(snapshot.revisionJ, {});
      if (revision !== options.sources.revision || envelope.semantics.status !== "present" || !("facts" in envelope.semantics)) return reject(phase);
      if (envelope.semantics.facts.contexts.some(context => context.revision !== revision)) return reject(phase);
      const expected = new Set(envelope.semantics.facts.sources.map(source => source.id));
      for (const [id, content] of options.sources.bytes) {
        if (!expected.has(id)) return reject(phase);
        rawSourceBytes += content.byteLength;
        memory();
      }
      sourceBytes = options.sources.bytes;
    }
    const validation = { ...options.policy, limits: jsonLimits, sources: sourceBytes };
    const layoutFormat = JSON.parse(String(tables.analysis_compatibility_metadata[0].layout_json)).format;
    const encoding = !Object.hasOwn(manifest.counts, "analysis_compatibility_metadata_fragments") &&
      layoutFormat !== "anatomy.property-layout.v2" ? "legacy" : "auto";
    // Commit every normalized physical row before releasing the collected
    // graph. Comparison needs its canonical digest, not another resident copy
    // of every row while the validated envelope is lowered again.
    const loweredRowReservation = physicalMemory;
    const dtoMemory = residentBytes(envelope);
    reconstructionMemory = dtoMemory;
    metadataBytes = 0;
    indexBytes = 0; // Reconstruction's temporary grouping indexes are released.
    const physical = new Map<string, Map<string, string>>();
    for (const table of tableNames) {
      const index = new Map<string, string>();
      physical.set(table, index);
      for (const row of tables[table]) {
        const key = JSON.stringify(cursorFor(table, row));
        indexBytes += 640 + key.length * 2;
        memory();
        index.set(key, digest(canonicalJson(normalizePhysicalRow(table, row, scope))));
      }
      physicalMemory -= tables[table].reduce((sum, row) => sum + residentBytes(row), 0);
      tables[table] = [];
    }
    // Validate once through the existing planner. Keeping a separately
    // validated envelope would retain another entire DTO and validate twice.
    // Validation's temporary DTO is released before lowering. Exclusive input
    // ownership keeps the original graph, so these phases do not overlap.
    reconstructionMemory = Math.max(dtoMemory * 2, loweredRowReservation + dtoMemory);
    indexBytes += rows * 512; // Reserve planner dependency/identity indexes.
    memory();
    const plan = preparePublication(envelope, scope, validation, encoding, "exclusive");
    const restored = plan.envelope;
    envelope = undefined;
    reconstructionMemory = loweredRowReservation + residentBytes(restored);
    memory();
    if (digest(canonicalEnvelope(restored, jsonLimits)) !== snapshot.envelopeDigest) return reject("envelope-digest-mismatch");
    phase = "physical-plan-mismatch";
    if (canonicalJson(publicationManifest(plan)) !== canonicalJson(manifest)) return reject(phase);
    for (const chunk of plan.chunks) {
      const { operations } = JSON.parse(chunk.payload) as { operations: { table: string; row: SqlRow }[] };
      for (const operation of operations) {
        const expected = normalizePhysicalRow(operation.table, operation.row, scope);
        const index = physical.get(operation.table)!;
        const key = JSON.stringify(cursorFor(operation.table, expected)), actual = index.get(key);
        if (!actual || actual !== digest(canonicalJson(expected))) return reject(phase);
        index.delete(key);
      }
    }
    if ([...physical.values()].some(rows => rows.size)) return reject(phase);
    phase = "reader-failure";
    const final = await reader.frozen(scope);
    if (!final || canonicalJson(final) !== canonicalJson(snapshot)) return reject("publication-turnover");
    const verified = sourceBytes?.size ?? 0;
    const totalSources = restored.semantics.status === "present" ? restored.semantics.facts.sources.length : 0;
    const receiptDigest = digest("anatomy.publication.receipts.v1:" + manifest.chunks.map(chunk => chunk.join(":")).join("\n"));
    return { status: "validated", scope, freezeToken: snapshot.freezeToken, frozenAt: snapshot.frozenAt,
      planDigest: snapshot.planDigest, receiptDigest, revisionJ: snapshot.revisionJ, envelopeDigest: snapshot.envelopeDigest,
      plannerVersion: 1, mappingVersion: 1, validatorVersion: 1, physicalCounts: plan.physicalCounts,
      reconstructedCounts: Object.fromEntries([
        ...Object.entries(restored.base).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, (v as unknown[]).length]),
        ...(restored.semantics.status === "present" ? Object.entries(restored.semantics.facts).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, (v as unknown[]).length]) : []),
      ]),
      checksPerformed: ["frozen-commitment", "ownership-and-cardinality", "physical-order-and-relations", "strict-codecs",
        "envelope-digest", "replanned-chunks-and-physical-rows", ...(verified ? ["authorized-supplied-source-bytes"] : [])],
      checksNotPerformed: ["producer-native-identity-provenance", ...(!verified || verified < totalSources ? ["source-bytes-unavailable"] : [])],
      resources: { memoryAccountingVersion: 2, milliseconds: Math.round(performance.now() - started), peakHeapBytes, estimatedMemoryBytes,
        isolatedProcess: options.isolatedProcess === true },
      envelope: restored };
  } catch (error) {
    if (error instanceof ReadbackBudgetError && error.limit) {
      options.onBudgetExceeded?.(error.limit, { peakHeapBytes, estimatedMemoryBytes });
      return reject("validation-budget");
    }
    return reject(error instanceof ReadbackBudgetError || (error instanceof Error && /safety budget exceeded|planning budget exceeded/.test(error.message))
      ? "validation-budget" : phase);
  }
}
