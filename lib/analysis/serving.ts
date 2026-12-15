import type { SupabaseClient } from "@supabase/supabase-js";
import { SCHEMA_VERSION } from "../parser/types.ts";
import { isModelRole, type ModelRole } from "../roles.ts";
import { getParseResultProjection, readAnalysis } from "../semantic/compatibility.ts";
import {
  compareCursor, cursorFor, READBACK_LIMITS, validateFrozenPublication, residentBytes,
  type Cursor, type FrozenScope, type FrozenSnapshot, type PublicationReader,
} from "../semantic/publication-validation.ts";
import { digest as hashDigest, type SqlRow } from "../semantic/writer-rows.ts";
import type { Database } from "../supabase/database.types.ts";
import type { AnalysisEnvelopeV1 } from "../semantic/types.ts";
import { ValidatedServingCache } from "./serving-cache.ts";

type Db = SupabaseClient<Database>;
export type AnalysisPointer =
  | { kind: "legacy-unmanaged"; organizationId: string; analysisId: string; publicationId: null }
  | { kind: "managed"; organizationId: string; analysisId: string; publicationId: string };
export type ManagedPointer = Extract<AnalysisPointer, { kind: "managed" }>;
export type ServingSnapshot = { snapshot: FrozenSnapshot; rowCount: number; physicalBytes: number };
export type ValidatedPayload = { envelope: AnalysisEnvelopeV1; paths: [string, string][] };
export const servingPublicationCache = new ValidatedServingCache<ValidatedPayload>();

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const digest = /^[0-9a-f]{64}$/;
const annotationPageSize = 1000;
const pageByteLimit = 16_781_312;
const manifestByteLimit = 4 * 1024 * 1024;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;

const messages = {
  "analysis-not-found": "Analysis is unavailable.",
  "unauthorized": "Analysis access is no longer available.",
  "invalid-serving-pointer": "The serving publication is unavailable.",
  "rpc-failure": "The serving publication could not be read.",
  "incomplete-pagination": "The serving publication returned incomplete data.",
  "physical-reconstruction": "The serving publication failed validation.",
  "annotation-corruption": "The serving publication returned invalid classifications.",
  "annotation-read": "The serving classifications could not be read.",
  "publication-turnover": "The serving publication changed. Reload to try again.",
  "budget-exceeded": "The serving publication exceeds the read limits.",
} as const;

export class AnalysisLoadError extends Error {
  readonly code: keyof typeof messages;

  constructor(code: keyof typeof messages) {
    super(messages[code]);
    this.name = "AnalysisLoadError";
    this.code = code;
  }
}

const denied = (error: { code: string }, status: number) =>
  status === 401 || status === 403 || error.code === "42501";

export async function resolveAnalysisPointer(db: Db, id: string): Promise<AnalysisPointer> {
  const { data, error, status } = await db.from("analyses").select("id,organization_id,status,active_publication_id")
    .eq("id", id).maybeSingle();
  if (error) throw new AnalysisLoadError(denied(error, status) ? "unauthorized" : "rpc-failure");
  // RLS deliberately makes an inaccessible analysis indistinguishable from an absent one.
  if (!data) throw new AnalysisLoadError("analysis-not-found");
  if (data.id !== id || typeof data.organization_id !== "string" || !data.organization_id) {
    throw new AnalysisLoadError("invalid-serving-pointer");
  }
  const owner = { organizationId: data.organization_id, analysisId: id };
  if (data.active_publication_id === null) return { ...owner, kind: "legacy-unmanaged", publicationId: null };
  if (typeof data.active_publication_id !== "string" || !uuid.test(data.active_publication_id)
    || data.status !== "complete") throw new AnalysisLoadError("invalid-serving-pointer");
  return { ...owner, kind: "managed", publicationId: data.active_publication_id };
}

export function parseServingSnapshot(pin: ManagedPointer, data: unknown, recheck = false): ServingSnapshot {
  const unavailable = recheck ? "publication-turnover" : "invalid-serving-pointer";
  if (!record(data)) throw new AnalysisLoadError(unavailable);
  const response = data as Record<string, unknown>;
  const { organizationId, analysisId, publicationId, attempt, frozenAt, freezeToken, planDigest, envelopeDigest,
    revisionJ, planPreimage, semanticsStatus, absentReason, rowCount, physicalBytes } = response;
  if (organizationId !== pin.organizationId || analysisId !== pin.analysisId || publicationId !== pin.publicationId
    || !integer(attempt, 1, Number.MAX_SAFE_INTEGER) || typeof frozenAt !== "string" || !Number.isFinite(Date.parse(frozenAt))
    || typeof freezeToken !== "string" || !digest.test(freezeToken) || typeof planDigest !== "string" || !digest.test(planDigest)
    || typeof envelopeDigest !== "string" || !digest.test(envelopeDigest) || typeof revisionJ !== "string"
    || typeof planPreimage !== "string" || planPreimage.length === 0
    || response.plannerVersion !== 1 || response.mappingVersion !== 1 || response.envelopeVersion !== 1
    || response.parserVersion !== SCHEMA_VERSION
    || !(semanticsStatus === "present" && absentReason === null && response.semanticVersion === 1
      || semanticsStatus === "absent" && (absentReason === "not-requested" || absentReason === "legacy-unrecorded")
        && response.semanticVersion === null)) throw new AnalysisLoadError(unavailable);
  const preimageBytes = Buffer.byteLength(planPreimage);
  if (!integer(rowCount, 0, READBACK_LIMITS.rows) || preimageBytes > manifestByteLimit
    || !integer(physicalBytes, preimageBytes, READBACK_LIMITS.bytes)) throw new AnalysisLoadError("budget-exceeded");
  const presence = semanticsStatus === "present" ? { status: "present" as const }
    : { status: "absent" as const, reason: absentReason as string };
  return {
    snapshot: { scope: { organizationId, analysisId, publicationId, attempt }, frozenAt, freezeToken,
      planDigest, envelopeDigest, revisionJ, presence, planPreimage },
    rowCount, physicalBytes,
  };
}

export function tryBuildServingSnapshot(pin: ManagedPointer, data: unknown): ServingSnapshot | undefined {
  if (!record(data) || !("planPreimage" in data)) return undefined;
  return parseServingSnapshot(pin, data, false);
}

async function readSnapshot(db: Db, pin: ManagedPointer, recheck = false): Promise<ServingSnapshot> {
  const { data, error, status } = await db.rpc("read_serving_publication", {
    p_org: pin.organizationId, p_analysis: pin.analysisId,
  });
  if (error) {
    throw new AnalysisLoadError(error.code === "SR001" ? (recheck ? "publication-turnover" : "invalid-serving-pointer")
      : error.code === "SR003" ? "budget-exceeded" : denied(error, status) ? "unauthorized" : "rpc-failure");
  }
  const unavailable = recheck ? "publication-turnover" : "invalid-serving-pointer";
  if (!record(data)) throw new AnalysisLoadError(unavailable);
  const response = data as Record<string, unknown>;
  const { organizationId, analysisId, publicationId } = response;
  if (!recheck && organizationId === pin.organizationId && analysisId === pin.analysisId &&
    typeof publicationId === "string" && uuid.test(publicationId) && publicationId !== pin.publicationId) {
    const current = await resolveAnalysisPointer(db, pin.analysisId);
    if (current.organizationId === pin.organizationId && current.publicationId === publicationId) {
      throw new AnalysisLoadError("publication-turnover");
    }
  }
  return parseServingSnapshot(pin, data, recheck);
}

function sameCursor(value: unknown, cursor: Cursor): boolean {
  return Array.isArray(value) && value.length === cursor.length && cursor.every((part, i) => value[i] === part);
}

async function readAnnotations(db: Db, scope: FrozenScope, paths: ReadonlyMap<string, string>) {
  const annotations = new Map<string, ModelRole>();
  let after: string | undefined;
  for (;;) {
    const query = db.from("analysis_file_model_roles").select("organization_id,analysis_id,publication_id,file_id,role")
      .eq("organization_id", scope.organizationId).eq("analysis_id", scope.analysisId)
      .eq("publication_id", scope.publicationId).order("file_id").limit(annotationPageSize);
    const { data, error, status } = await (after === undefined ? query : query.gt("file_id", after));
    if (error) throw new AnalysisLoadError(denied(error, status) ? "unauthorized" : "annotation-read");
    if (!Array.isArray(data) || data.length > annotationPageSize) throw new AnalysisLoadError("annotation-corruption");
    for (const row of data) {
      if (!record(row) || row.organization_id !== scope.organizationId || row.analysis_id !== scope.analysisId
        || row.publication_id !== scope.publicationId || typeof row.file_id !== "string" || !uuid.test(row.file_id)
        || (after !== undefined && row.file_id <= after) || typeof row.role !== "string" || !isModelRole(row.role)) {
        throw new AnalysisLoadError("annotation-corruption");
      }
      const path = paths.get(row.file_id);
      if (path === undefined || annotations.has(path)) throw new AnalysisLoadError("annotation-corruption");
      annotations.set(path, row.role);
      after = row.file_id;
    }
    if (data.length === 0) return Object.fromEntries(annotations);
  }
}

async function recheckSnapshot(db: Db, pin: ManagedPointer, expected: ServingSnapshot) {
  const current = await readSnapshot(db, pin, true);
  if (JSON.stringify(current) !== JSON.stringify(expected)) throw new AnalysisLoadError("publication-turnover");
  return current.snapshot;
}

export async function loadServingAnalysis(db: Db, pin: ManagedPointer, options?: {
  includeSemantics?: boolean;
  cache?: ValidatedServingCache<ValidatedPayload>;
  batchPages?: boolean;
  initialSnapshot?: ServingSnapshot;
}) {
  const initial = options?.initialSnapshot ?? await readSnapshot(db, pin);
  const scope = initial.snapshot.scope;
  if (scope.organizationId !== pin.organizationId || scope.analysisId !== pin.analysisId
    || scope.publicationId !== pin.publicationId) {
    throw new AnalysisLoadError("invalid-serving-pointer");
  }
  // The authenticated snapshot is required even on cache hits. Every immutable
  // commitment and owner participates; a new publication cannot reuse this DTO.
  const key = hashDigest(JSON.stringify(initial));
  const read = () => readPhysicalServing(db, pin, initial, options?.batchPages === true || Boolean(options?.cache));
  const payload = options?.cache ? await options.cache.load(key, read) : await read();
  const checked = readAnalysis(payload.envelope);
  if ("error" in checked) throw new AnalysisLoadError("physical-reconstruction");
  const result = getParseResultProjection(checked);
  const modelRoles = await readAnnotations(db, initial.snapshot.scope, new Map(payload.paths));
  await recheckSnapshot(db, pin, initial);
  return { result, modelRoles, ...(options?.includeSemantics ? { semantics: payload.envelope.semantics } : {}) };
}

async function readPhysicalServing(db: Db, pin: ManagedPointer, initial: ServingSnapshot, batching: boolean): Promise<ValidatedPayload> {
  const { snapshot, rowCount, physicalBytes } = initial;
  const { scope, freezeToken } = snapshot;
  const capturedFiles: SqlRow[] = [];
  const exhausted = new Set<string>();
  let queued: unknown[] = [];
  let queuedFamily: string | undefined;
  let seenRows = 0;
  let seenBytes = Buffer.byteLength(snapshot.planPreimage);
  let first = true;
  let readerError: AnalysisLoadError | undefined;
  async function capture<T>(read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (error) {
      readerError = error instanceof AnalysisLoadError ? error : new AnalysisLoadError("rpc-failure");
      throw readerError;
    }
  }
  async function recheck() {
    return recheckSnapshot(db, pin, initial);
  }
  const reader: PublicationReader = {
    retainedMemoryBytes: () => residentBytes(queued),
    frozen: () => capture(async () => {
      if (first) {
        first = false;
        return snapshot;
      }
      if (seenRows !== rowCount || seenBytes !== physicalBytes) throw new AnalysisLoadError("incomplete-pagination");
      return recheck();
    }),
    page: (_scope, family, after, limit) => capture(async () => {
      if (exhausted.has(family)) return { scope, rows: [] };
      const args = {
        p_org: scope.organizationId, p_analysis: scope.analysisId, p_publication: scope.publicationId,
        p_attempt: scope.attempt, p_freeze_token: freezeToken, p_family: family, p_after: after ? [...after] : null, p_limit: limit,
      };
      let data: unknown;
      let singlePageFallback = false;
      if (queued.length) {
        if (queuedFamily !== family) throw new AnalysisLoadError("incomplete-pagination");
        data = queued.shift();
      } else if (batching) {
        const response = await db.rpc("read_serving_publication_batch", { ...args, p_pages: 16 });
        if (response.error && ["PGRST202", "42883"].includes(response.error.code)) batching = false;
        else if (response.error?.code === "SR003") singlePageFallback = true;
        else {
          if (response.error) throw new AnalysisLoadError(denied(response.error, response.status) ? "unauthorized"
            : response.error.code === "SR001" ? "publication-turnover" : "rpc-failure");
          const batch = response.data;
          if (!record(batch) || !Array.isArray(batch.pages) || !batch.pages.length || batch.pages.length > 16
            || Buffer.byteLength(JSON.stringify(batch)) > 524288) throw new AnalysisLoadError("incomplete-pagination");
          queued = [...batch.pages]; queuedFamily = family; data = queued.shift();
        }
      }
      if ((!batching || singlePageFallback) && data === undefined) {
        const response = await db.rpc("read_serving_publication_page", args);
        if (response.error) throw new AnalysisLoadError(response.error.code === "SR001" ? "publication-turnover"
          : response.error.code === "SR003" ? "budget-exceeded" : denied(response.error, response.status) ? "unauthorized" : "rpc-failure");
        data = response.data;
      }
      if (!record(data)) throw new AnalysisLoadError("incomplete-pagination");
      const page = data as Record<string, unknown>;
      if (page.organizationId !== scope.organizationId || page.analysisId !== scope.analysisId
        || page.publicationId !== scope.publicationId || page.attempt !== scope.attempt
        || page.freezeToken !== freezeToken) throw new AnalysisLoadError("publication-turnover");
      const { rows, nextCursor } = page;
      if (!Array.isArray(rows) || !rows.every(record) || rows.length > limit || page.rowCount !== rows.length
        || !integer(page.physicalBytes, rows.length, pageByteLimit)) throw new AnalysisLoadError("incomplete-pagination");
      let key = after;
      for (const row of rows) {
        const cursor = cursorFor(family, row);
        if (key && compareCursor(key, cursor) >= 0) throw new AnalysisLoadError("incomplete-pagination");
        key = cursor;
      }
      if (nextCursor === null) {
        if (queued.length) throw new AnalysisLoadError("incomplete-pagination");
        exhausted.add(family);
      }
      else if (rows.length !== limit || !key || !sameCursor(nextCursor, key)) throw new AnalysisLoadError("incomplete-pagination");
      seenRows += rows.length;
      seenBytes += page.physicalBytes;
      if (seenRows > rowCount || seenBytes > physicalBytes) throw new AnalysisLoadError("incomplete-pagination");
      if (family === "files") capturedFiles.push(...rows);
      return { scope, rows };
    }),
  };
  const validated = await validateFrozenPublication(reader, scope, {
    onBudgetExceeded: (limit, usage) => console.error(JSON.stringify({
      event: "serving_readback_budget", publicationId: scope.publicationId, limit, ...usage,
    })),
  });
  if (validated.status === "rejected") {
    if (readerError) throw readerError;
    throw new AnalysisLoadError(validated.code === "publication-turnover" ? "publication-turnover"
      : validated.code === "validation-budget" ? "budget-exceeded"
        : validated.code === "invalid-physical-rows" && seenRows < rowCount ? "incomplete-pagination"
          : "physical-reconstruction");
  }
  const result = validated.envelope.base;
  const projected = new Set(result.files.map(file => file.path));
  const paths = new Map<string, string>();
  for (const row of capturedFiles) {
    if (row.skip_reason === null && typeof row.path === "string" && projected.delete(row.path)
      && typeof row.id === "string" && uuid.test(row.id)) paths.set(row.id, row.path);
  }
  if (projected.size !== 0 || paths.size !== result.files.length) throw new AnalysisLoadError("physical-reconstruction");
  return { envelope: validated.envelope, paths: [...paths] };
}
