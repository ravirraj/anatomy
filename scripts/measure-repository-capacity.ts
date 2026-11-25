import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { parseSelection, parseSelectionEnvelope, selectFiles } from "../lib/parser/index.ts";
import { downloadArchive, parseRepositoryUrl, resolveHeadCommit } from "../lib/pipeline/github.ts";
import { createV7OnlyEnvelope } from "../lib/semantic/envelope.ts";
import { projectDurableEnvelope } from "../lib/semantic/storage-profile.ts";
import { publicationManifest, preparePublication } from "../lib/semantic/writer.ts";
import { compatibilityRows } from "../lib/semantic/writer-rows.ts";
import { envelopeSafetyUsage, jsonSafetyUsage } from "../lib/semantic/safety.ts";
import { attestationCoverage } from "../lib/semantic/publication-attestation.ts";

const [url, revisionArg, mode] = process.argv.slice(2);
if (!url || (mode && mode !== "--baseline")) {
  throw Error("Usage: node scripts/measure-repository-capacity.ts <github-url> [revision] [--baseline]");
}
const repository = parseRepositoryUrl(url);
const revision = revisionArg ?? await resolveHeadCommit(repository);
const root = await mkdtemp(join(tmpdir(), "anatomy-capacity-"));
const clock = () => performance.now();
const byteSize = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const scope = {
  organizationId: "org_capacity_probe",
  analysisId: "10000000-0000-0000-0000-000000000001",
  publicationId: "20000000-0000-0000-0000-000000000001",
};
try {
  let started = clock();
  await downloadArchive(repository, revision, root);
  const selection = selectFiles(root);
  console.log(JSON.stringify({
    revision,
    fetchAndSelectMs: Math.round(clock() - started),
    filesFound: selection.walk.found,
    admittedFiles: selection.walk.candidates.length,
    sourceBytes: selection.walk.candidates.reduce((sum, file) => sum + file.bytes, 0),
  }));
  const request = { repositoryKey: `https://github.com/${repository.owner}/${repository.name}`.toLowerCase(), revision };
  let envelope;
  started = clock();
  if (mode === "--baseline") {
    try {
      parseSelection(selection, request);
      console.log(JSON.stringify({ fullSemanticParseMs: Math.round(clock() - started) }));
    } catch (error) {
      console.log(JSON.stringify({ fullSemanticParseMs: Math.round(clock() - started), semanticError: String(error),
        rejectedSemanticSafety: error && typeof error === "object" && "usage" in error ? error.usage : undefined }));
    }
    started = clock();
    envelope = createV7OnlyEnvelope(parseSelection(selection));
  } else {
    envelope = parseSelectionEnvelope(selection, request);
  }
  const { base, semantics } = envelope;
  const facts = semantics.status === "present" ? semantics.facts : undefined;
  console.log(JSON.stringify({
    parseMs: Math.round(clock() - started),
    parseResultBytes: byteSize(base),
    files: base.files.length,
    symbols: base.symbols.length,
    edges: base.edges.length,
    semanticBytes: facts && byteSize(facts),
    semanticDeclarations: facts?.declarations.length,
    semanticSourcesExcluded: facts?.assessments.flatMap((unit) => unit.files)
      .filter((file) => file.selection === "excluded-policy").length,
    baseSafety: jsonSafetyUsage(base),
    semanticSafety: facts && jsonSafetyUsage(facts),
    envelopeSafety: envelopeSafetyUsage(envelope),
    projectedProofCoverageBytes: byteSize(attestationCoverage(base.coverage)),
    managedProofCoverageBytes: byteSize({
      ...base.coverage,
      files: {
        found: base.coverage.files.found,
        parsed: base.coverage.files.parsed,
        skipped: base.coverage.files.skipped,
        excludedDirectories: base.coverage.files.excludedDirectories,
      },
    }),
  }));
  const durable = projectDurableEnvelope(envelope).envelope;
  let rowCount = 0;
  for (const row of compatibilityRows(durable, scope.publicationId)) {
    rowCount++;
    if (row.table === "analysis_compatibility_metadata") {
      console.log(JSON.stringify({ headerFieldBytes: Object.fromEntries(Object.entries(row.row)
        .map(([field, value]) => [field, byteSize(value)])),
      compressedHeaderBytes: brotliCompressSync(JSON.stringify(row.row), {
        params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
      }).byteLength }));
    }
  }
  console.log(JSON.stringify({ compatibilityRows: rowCount }));
  try {
    started = clock();
    const plan = preparePublication(durable, scope);
    const manifest = publicationManifest(plan);
    console.log(JSON.stringify({
      planMs: Math.round(clock() - started),
      rows: Object.values(manifest.counts).reduce((sum, count) => sum + count, 0),
      chunks: manifest.chunks.length,
      maxChunkBytes: Math.max(...manifest.chunks.map((chunk) => Number(chunk[4]))),
    }));
  } catch (error) {
    console.log(JSON.stringify({ planMs: Math.round(clock() - started), publicationError: String(error) }));
    process.exitCode = 1;
  }
  console.log(JSON.stringify({ peakRssKiB: process.resourceUsage().maxRSS }));
} finally {
  await rm(root, { recursive: true, force: true });
}
