import { encodeJ } from "./storage-codec.ts";
import { RELATIONAL_PROFILE, COMPATIBILITY_COLLECTIONS, type PublicationScope } from "./storage-profile.ts";
import { canonicalEnvelope, limits } from "./safety.ts";
import { durableInput, compatibilityRows, semanticRows, digest, type WriteRow } from "./writer-rows.ts";
import { planChunks, type Chunk } from "./writer-plan.ts";
import type { AnalysisEnvelopeV1 } from "./types.ts";
import type { ValidationOptions } from "./contract.ts";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../supabase/database.types.ts";

export type PublicationRpc = "create_analysis_publication" | "write_analysis_publication_chunk" | "fail_analysis_publication" | "cancel_analysis_publication" | "install_publication_plan" | "freeze_publication";
// A transport seam, not an analyzer API. Adapt a service-only database client
// with (name,args) => db.rpc(name,args); no credentials or environment loading.
export type PublicationTransport = (name: PublicationRpc, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
/** Backend-only caller supplies an existing service client; no env access. */
export function supabaseSemanticWriter(db: Pick<SupabaseClient<Database>, "rpc">) {
  return semanticWriter((name, args) => db.rpc(name, args as Database["public"]["Functions"][PublicationRpc]["Args"]));
}
const PUBLICATION_STATES = ["staging", "frozen", "validating", "sealed", "failed", "cancelled", "superseded"] as const;
export type Publication = PublicationScope & { attempt: number; state: typeof PUBLICATION_STATES[number]; inputDigest: string };
export type PublicationPolicy = { revision: string; validationPolicy: { id: string; version: string }; validation?: ValidationOptions };
export class StagingWriteError extends Error {
  publication: Publication;
  constructor(publication: Publication, cause: unknown) {
    super("Publication remains staging; retry the exact envelope or explicitly fail/cancel it", { cause }); this.publication = publication;
  }
}
function* rows(e: AnalysisEnvelopeV1, publicationId: string, encoding: "auto" | "legacy"): Generator<WriteRow> {
  yield* compatibilityRows(e, publicationId, encoding);
  if (e.semantics.status === "present") yield* semanticRows(e.semantics.facts);
}
export function preparePublication(input: unknown, owner: PublicationScope, options: ValidationOptions = {}, encoding: "auto" | "legacy" = "auto", ownership: "detached" | "exclusive" = "detached") {
  const envelope = durableInput(input, options, ownership), inputDigest = digest(canonicalEnvelope(envelope, limits(options.limits)));
  const planned = planChunks(rows(envelope, owner.publicationId, encoding), owner, inputDigest);
  const counts = Object.fromEntries([...Object.keys(RELATIONAL_PROFILE), ...COMPATIBILITY_COLLECTIONS].map(k => [k, planned.counts[k] ?? 0]));
  return { envelope, inputDigest, counts, chunks: planned.chunks, physicalCounts: planned.physicalCounts };
}
export function publicationManifest(plan: ReturnType<typeof preparePublication>) {
  return {
    plannerVersion: 1,
    counts: plan.physicalCounts,
    chunks: Array.from(plan.chunks, chunk => [chunk.collection, chunk.chunkNo, chunk.digest, chunk.rows, chunk.bytes]),
  };
}
export function semanticWriter(transport: PublicationTransport) {
  async function rpc(name: PublicationRpc, args: Record<string, unknown>) {
    const result = await transport(name, args); if (result.error) throw Error(`${name}: ${result.error.message}`); return result.data;
  }
  const fence = (p: Publication) => ({ p_organization_id: p.organizationId, p_analysis_id: p.analysisId, p_publication_id: p.publicationId, p_attempt: p.attempt });
  async function create(owner: Omit<PublicationScope, "publicationId">, input: unknown, policy: PublicationPolicy, requestId: string): Promise<Publication> {
    // Validate and check all dependency/size budgets before creating an attempt.
    const prepared = preparePublication(input, { ...owner, publicationId: "00000000-0000-0000-0000-000000000001" }, policy.validation);
    const section = prepared.envelope.semantics;
    if (!policy.validationPolicy.id || !policy.validationPolicy.version) throw Error("validation policy identity required");
    const raw = await rpc("create_analysis_publication", { p_organization_id: owner.organizationId, p_analysis_id: owner.analysisId, p_request_id: requestId, p_counts: prepared.counts,
      p_metadata: { envelopeVersion: 1, parserVersion: 7, semanticVersion: section.status === "present" ? 1 : null, semanticsStatus: section.status, absentReason: section.status === "absent" ? section.reason : null,
        revisionJ: encodeJ(policy.revision), policyIdJ: encodeJ(policy.validationPolicy.id), policyVersionJ: encodeJ(policy.validationPolicy.version), inputDigest: prepared.inputDigest } });
    const r = raw as Record<string, unknown> | null;
    if (!r || r.organizationId !== owner.organizationId || r.analysisId !== owner.analysisId || typeof r.publicationId !== "string" || !/^[a-f0-9-]{36}$/.test(r.publicationId) || !Number.isSafeInteger(r.attempt) || (r.attempt as number) < 1 || !PUBLICATION_STATES.some(state => state === r.state)) throw Error("invalid publication creation response");
    return { ...owner, publicationId: r.publicationId, attempt: r.attempt as number, state: r.state as Publication["state"], inputDigest: prepared.inputDigest };
  }
  async function installPlan(p: Publication, plan: ReturnType<typeof preparePublication>) {
    if (plan.inputDigest !== p.inputDigest) throw Error("retry envelope differs from publication");
    const raw = await rpc("install_publication_plan", { ...fence(p), p_manifest: publicationManifest(plan) });
    const digest = (raw as { manifestDigest?: unknown } | null)?.manifestDigest;
    if (typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest)) throw Error("invalid publication manifest response");
    return digest;
  }
  async function freeze(p: Publication, manifestDigest: string) {
    const raw = await rpc("freeze_publication", { ...fence(p), p_manifest_digest: manifestDigest });
    const result = raw as { freezeToken?: unknown; frozenAt?: unknown } | null;
    if (typeof result?.freezeToken !== "string" || !/^[a-f0-9]{64}$/.test(result.freezeToken) || typeof result.frozenAt !== "string" || !Number.isFinite(Date.parse(result.frozenAt))) throw Error("invalid publication freeze response");
    return { freezeToken: result.freezeToken, frozenAt: result.frozenAt };
  }
  async function writeChunk(p: Publication, chunk: Chunk) {
    const raw = await rpc("write_analysis_publication_chunk", { ...fence(p), p_chunk_no: chunk.chunkNo, p_payload: chunk.payload, p_digest: chunk.digest });
    const r = raw as Record<string, unknown> | null;
    if (!r || r.digest !== chunk.digest || r.rows !== chunk.rows || r.bytes !== chunk.bytes || typeof r.duplicate !== "boolean") throw Error("chunk receipt response mismatch");
    return { duplicate: r.duplicate };
  }
  async function write(p: Publication, input: unknown, validation: ValidationOptions = {}) {
    const prepared = preparePublication(input, p, validation);
    if (prepared.inputDigest !== p.inputDigest) throw Error("retry envelope differs from publication");
    let chunks = 0;
    let manifestDigest: string;
    try { manifestDigest = await installPlan(p, prepared); for (const chunk of prepared.chunks) { await writeChunk(p, chunk); chunks++; } }
    catch (cause) { throw new StagingWriteError(p, cause); }
    return { publication: p, chunks, manifestDigest, state: "staging" as const };
  }
  return {
    create, write, writeChunk, installPlan, freeze,
    async stage(owner: Omit<PublicationScope, "publicationId">, input: unknown, policy: PublicationPolicy, requestId: string) { const p = await create(owner, input, policy, requestId); return write(p, input, policy.validation); },
    async fail(p: Publication, code: string) { if (!/^[A-Z0-9_.-]{1,64}$/.test(code)) throw Error("invalid bounded failure code"); await rpc("fail_analysis_publication", { ...fence(p), p_code: code }); },
    async cancel(p: Publication) { await rpc("cancel_analysis_publication", fence(p)); },
  };
}
