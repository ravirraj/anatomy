import { validateFrozenPublication, type FrozenScope, type PublicationReader } from "./publication-validation.ts";
import { decodeJ } from "./storage-codec.ts";
import { digest } from "./writer-rows.ts";
import { canonicalJson } from "./safety.ts";
import type { Coverage } from "../parser/types.ts";

export function attestationCoverage(coverage: Coverage) {
  const { found, parsed, skipped, excludedDirectories } = coverage.files;
  const projected = { ...coverage, files: { found, parsed, skipped, excludedDirectories } };
  if (Buffer.byteLength(JSON.stringify(projected)) <= 256 * 1024) return displayJson(projected);
  // The full lossless coverage stays inside the validated, digest-bound
  // publication. Analyses.coverage is only a display projection on managed reads.
  return displayJson({
    files: { found, parsed, skipped, excludedDirectories },
    imports: {
      total: coverage.imports.total,
      byKind: coverage.imports.byKind,
      external: coverage.imports.external,
      excluded: coverage.imports.excluded,
      unresolvedByReason: coverage.imports.unresolvedByReason,
    },
    ...(coverage.calls ? { calls: {
      total: coverage.calls.total, resolved: coverage.calls.resolved, unresolved: coverage.calls.unresolved,
    } } : {}),
    details: { storage: "validated-publication", coverageDigest: digest(canonicalJson(coverage)) },
  });
}

export type ValidatorRpc = (name: "attest_frozen_publication" | "seal_publication", args: Record<string, unknown>) => Promise<unknown>;
export type AttestationReceipt = { attestationId: string; priorPublicationId: string | null; validationResultDigest: string; issuedAt: string };
type ValidationOptions = Parameters<typeof validateFrozenPublication>[2];

// The sealed compatibility header is authoritative. Legacy analyses JSONB
// cannot represent NUL or unpaired surrogates. Project only the same subset of
// coverage as legacy storage, with display-safe strings in this projection.
function displayJson(value: unknown): unknown {
  if (typeof value === "string") return value.toWellFormed().replaceAll("\0", "\ufffd");
  if (Array.isArray(value)) return value.map(displayJson);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, v]) => {
    if (!key.isWellFormed() || key.includes("\0")) throw Error("unsupported completion metadata key");
    return [key, displayJson(v)];
  }));
}
const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const args = (scope: FrozenScope) => ({
  p_org: scope.organizationId, p_analysis: scope.analysisId, p_publication: scope.publicationId, p_attempt: scope.attempt,
});

/** Construct only inside the independent validator process with its dedicated SQL login. */
export function publicationAttestor(reader: PublicationReader, validatorRpc: ValidatorRpc) {
  return {
    async validateAndAttest(scope: FrozenScope, options?: ValidationOptions) {
      const result = await validateFrozenPublication(reader, scope, options);
      if (result.status !== "validated") return result;
      const { envelope, revisionJ, ...binding } = result;
      const revision = decodeJ(revisionJ);
      if (!revision || !revision.isWellFormed() || revision.includes("\0")) throw Error("unsupported completion revision");
      const { coverage, projects } = envelope.base;
      const proof = {
        ...binding, validatorImplementation: "anatomy-physical-readback", scope: { organizationId: scope.organizationId, analysisId: scope.analysisId,
          publicationId: scope.publicationId, attempt: scope.attempt }, revision,
        baseDigest: digest(canonicalJson(envelope.base)),
        semanticDigest: envelope.semantics.status === "present" ? digest(canonicalJson(envelope.semantics.facts)) : null,
        coverage: attestationCoverage(coverage),
        projects: displayJson(projects),
      };
      if (Buffer.byteLength(JSON.stringify(proof)) > 2 * 1024 * 1024) throw Error("attestation proof budget exceeded");
      const raw = await validatorRpc("attest_frozen_publication", { ...args(scope), p_proof: proof });
      const receipt = raw as AttestationReceipt | null;
      if (!receipt || !uuid(receipt.attestationId) || (receipt.priorPublicationId !== null && !uuid(receipt.priorPublicationId))
        || !/^[a-f0-9]{64}$/.test(receipt.validationResultDigest) || !Number.isFinite(Date.parse(receipt.issuedAt))) {
        throw Error("invalid attestation response");
      }
      return { status: "attested" as const, scope, receipt };
    },
    async seal(scope: FrozenScope, receipt: AttestationReceipt) {
      const raw = await validatorRpc("seal_publication", {
        ...args(scope), p_attestation: receipt.attestationId, p_prior: receipt.priorPublicationId,
      });
      const result = raw as { publicationId: string; attempt: number; sealedAt: string; attestationId: string; priorPublicationId: string | null } | null;
      if (!result || result.publicationId !== scope.publicationId || result.attempt !== scope.attempt
        || result.attestationId !== receipt.attestationId || result.priorPublicationId !== receipt.priorPublicationId
        || !Number.isFinite(Date.parse(result.sealedAt))) throw Error("invalid seal response");
      return result;
    },
  };
}
