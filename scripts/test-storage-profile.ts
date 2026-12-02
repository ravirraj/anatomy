import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import { parseRepository } from "../lib/parser/index.ts";
import { serializeParseResult } from "../lib/parser/contract.ts";
import { toIr, project } from "../lib/ir/convert.ts";
import { occurrenceId, semanticId } from "../lib/semantic/identity.ts";
import { validateSemanticFacts } from "../lib/semantic/contract.ts";
import { createAnalysisEnvelope, createV7OnlyEnvelope } from "../lib/semantic/envelope.ts";
import { canonicalJson } from "../lib/semantic/safety.ts";
import { encodeStorageValue, decodeStorageValue } from "../lib/semantic/storage-codec.ts";
import { compatibilityUniqueKey, encodeSemanticStorage, decodeSemanticStorage, encodeEnvelopeStorage, decodeEnvelopeStorage, encodeCompatibilityStorage, decodeCompatibilityStorage, projectDurableEnvelope, requireDurableEnvelope, RELATIONAL_PROFILE, FIELD_PROFILE, COMPATIBILITY_PUBLICATION_PROFILE, SEMANTIC_NUMBERS, COMPATIBILITY_COLLECTIONS, encodeSealedMetadata, decodeSealedMetadata, type SealedPublicationMetadata } from "../lib/semantic/storage-profile.ts";
import { envelope, fixture, harness, sha, typeUse, type Mutable } from "./semantic-test-support.ts";
import { FIXTURES, baseline, readBaseline } from "./test-fixtures-shared.ts";
import type { Declaration, Container, SemanticFactsV1 } from "../lib/semantic/types.ts";

const t = harness("Storage profile");
const owner = { organizationId: "org-test", analysisId: "analysis-test", publicationId: "publication-1" };
const options = { reviewedTypeIdentity: () => true };
function rich() {
  const f = fixture(), facts = f.facts;
  facts.declarations[0].origin = { kind: "repository", sites: [
    { extent: f.indices[0].span(5, 6), name: null, role: "declaration" },
    { extent: f.indices[1].span(5, 6), name: f.indices[1].span(5, 6), role: "definition" },
  ] };
  facts.declarations[0].documentation = "\0\ud800😀\r\n";
  facts.declarations[0].details = { test: { nested: [null, -0, 0, 1.5, -2, {}, [], ""], strange: "\udfff\0" } };
  facts.declarations[0].type = { ...typeUse("A"), names: [{ spelling: "F", resolution: { status: "resolved", target: f.fn.id } }] };
  delete facts.declarations[0].type.key;
  facts.declarations[1].type = { ...typeUse("F"), names: [{ spelling: "A", resolution: { status: "resolved", target: f.record.id } }] };
  facts.declarations[1].signatures.push({ ...structuredClone(facts.declarations[1].signatures[0]), id: semanticId("signature", "overload"), returns: [{ declaration: null, type: typeUse("A") }] });
  const externalContainer: Mutable<Container> = { id: semanticId("container", "external"), context: f.context.id, kind: "package", name: "stdlib", nativeKey: "stdlib", parent: null, declaration: null, origin: { kind: "external", coordinate: "stdlib", version: null, fingerprint: sha("stdlib") } };
  const external: Mutable<Declaration> = { id: semanticId("declaration", "external"), context: f.context.id, container: externalContainer.id, owner: null, kind: "record", name: "A", exported: null, visibility: "unspecified", origin: { kind: "external", nativeKey: "stdlib.A" }, type: null, signatures: [], documentation: null };
  const synthetic: Mutable<Declaration> = { ...external, id: semanticId("declaration", "synthetic"), container: f.container.id, origin: { kind: "synthetic", rule: "test.synthetic@1", basedOn: [f.record.id] } };
  facts.containers.push(externalContainer); facts.declarations.push(external, synthetic);
  const span = f.calls[0].calleeSpan;
  facts.occurrences.push({ id: occurrenceId({ context: f.context.id, span, kind: "reference" }), kind: "reference", context: f.context.id, span, enclosingDeclaration: null, evidence: { kind: "syntax", rule: "test.reference@1", spans: [span], premises: [] }, role: "read", spelling: "F", resolution: { status: "ambiguous", candidates: [f.fn.id, external.id], candidatesComplete: false } });
  const call = facts.occurrences[1];
  if (call.kind !== "call") throw Error("fixture");
  call.staticTarget = { status: "dynamic", reason: "function value unknown" }; call.selectedSignature = null; call.dispatch = "dynamic";
  const first = facts.occurrences[0];
  if (first.kind !== "call") throw Error("fixture");
  first.runtimeTargets = { status: "set", targets: [f.fn.id], exhaustive: false, evidence: { kind: "binding", rule: "test.runtime@1", spans: [first.span], premises: [] } };
  const diagnostic = { id: semanticId("diagnostic", "partial"), context: f.context.id, phase: "types" as const, severity: "error" as const, code: "partial", message: "dependency unavailable\0", span: null };
  facts.diagnostics.push(diagnostic); facts.assessments[0].diagnostics.push(diagnostic.id);
  facts.assessments[0].semantics = "partial"; facts.assessments[0].capabilities.calls = { status: "partial", emitted: -0, omitted: null, reasons: ["dependency-unavailable"] };
  facts.relations.push({ id: semanticId("relation", "extends"), context: f.context.id, kind: "extends", from: f.record.id, to: external.id, evidence: { kind: "binding", rule: "test.extends@1", spans: [], premises: [f.record.id] } });
  // A second build context reuses source identities, never declaration IDs.
  const second = fixture().facts;
  const mapping = new Map<string, string>();
  for (const rows of [second.contexts, second.containers, second.declarations, second.occurrences]) for (const r of rows) mapping.set(r.id, semanticId(r.id.split("_")[0] as "context" | "container" | "declaration" | "occurrence", ["second", r.id]));
  for (const d of second.declarations) for (const s of d.signatures) mapping.set(s.id, semanticId("signature", ["second", s.id]));
  const replace = (v: unknown): unknown => typeof v === "string" ? mapping.get(v) ?? v : Array.isArray(v) ? v.map(replace) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, replace(x)])) : v;
  const copied = replace(second) as Mutable<SemanticFactsV1>;
  facts.contexts.push(...copied.contexts); facts.containers.push(...copied.containers); facts.declarations.push(...copied.declarations);
  facts.memberships.push(...copied.memberships); facts.occurrences.push(...copied.occurrences); facts.assessments.push(...copied.assessments);
  return validateSemanticFacts(facts, options);
}
t.test("rich semantic facts reconstruct exactly across publication-owned records", () => {
  const input = rich(), stored = encodeSemanticStorage(input, owner, options);
  assert.deepEqual(decodeSemanticStorage(stored, owner, options), input);
  assert.equal(stored.collections.find(c => c.name === "occurrences")!.rows.length, input.occurrences.length);
  assert.equal(JSON.stringify(stored).includes("\0"), false);
});
t.test("rich envelope round-trips without inventing a compatibility projection", () => {
  const input = envelope(rich()), stored = encodeEnvelopeStorage(input, owner, options);
  assert.deepEqual(decodeEnvelopeStorage(stored, owner, options), input);
});
t.test("encoding is deterministic under object insertion-order differences", () => {
  const input = rich();
  const reorder = (v: unknown): unknown => Array.isArray(v) ? v.map(reorder) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reorder(x)])) : v;
  assert.deepEqual(encodeSemanticStorage(input, owner, options), encodeSemanticStorage(reorder(input), owner, options));
});
t.test("record arrival order cannot change original collection order", () => {
  const input = rich(), stored = encodeSemanticStorage(input, owner, options);
  stored.collections.reverse(); stored.collections.forEach(c => c.rows.reverse()); assert.deepEqual(decodeSemanticStorage(stored, owner, options), input);
});
t.test("semantic identifiers are unchanged while publication ownership separates attempts", () => {
  const facts = rich(), a = encodeSemanticStorage(facts, owner, options), other = { ...owner, publicationId: "publication-2" }, b = encodeSemanticStorage(facts, other, options);
  assert.deepEqual(a.collections, b.collections); assert.notDeepEqual(a.owner, b.owner);
  assert.throws(() => decodeSemanticStorage(a, other, options));
  assert.throws(() => decodeSemanticStorage(a, { ...owner, organizationId: "other" }, options));
  assert.throws(() => decodeSemanticStorage(a, { ...owner, analysisId: "other" }, options));
});
for (const mutation of ["version", "unknown", "collection", "missing", "duplicate-key", "duplicate-ordinal", "gap", "context", "identity", "value", "owner"]) t.test(`storage rejects corrupt ${mutation}`, () => {
  const stored = encodeSemanticStorage(fixture().facts, owner);
  const row = stored.collections.find(c => c.name === "declarations")!.rows[0];
  switch (mutation) {
    case "version": Reflect.set(stored, "storageVersion", 2); break;
    case "unknown": Reflect.set(stored, "extra", true); break;
    case "collection": stored.collections.push(stored.collections[0]); break;
    case "missing": stored.collections.pop(); break;
    case "duplicate-key": stored.collections.find(c => c.name === "declarations")!.rows.push(row); break;
    case "duplicate-ordinal": stored.collections.find(c => c.name === "declarations")!.rows[1].ordinal = row.ordinal; break;
    case "gap": row.ordinal = 50; break;
    case "context": row.contextId = semanticId("context", "wrong"); break;
    case "identity": row.key = "bad"; break;
    case "value": Reflect.set(row.value, "unknown", true); break;
    case "owner": Reflect.set(stored.owner, "publicationId", "other"); break;
  }
  assert.throws(() => decodeSemanticStorage(stored, owner));
});
t.test("semantic validation remains mandatory before and after encoding", () => {
  const f = fixture(); f.facts.declarations[0].owner = f.record.id; assert.throws(() => encodeSemanticStorage(f.facts, owner));
  assert.throws(() => encodeSemanticStorage({ ...fixture().facts, semanticVersion: 2 }, owner));
  assert.throws(() => encodeSemanticStorage({ ...fixture().facts, unknown: [] }, owner));
  const stored = encodeSemanticStorage(fixture().facts, owner), d = stored.collections.find(c => c.name === "declarations")!.rows[0];
  const value = decodeStorageValue(d.value, SEMANTIC_NUMBERS, {}, true) as Record<string, unknown>;
  value.owner = value.id; d.value = encodeStorageValue(value, SEMANTIC_NUMBERS, {}, true);
  assert.throws(() => decodeSemanticStorage(stored, owner));
});
t.test("reviewed producer validation policy cannot be bypassed through storage", () => {
  const f = fixture(); f.facts.declarations[0].type = { ...typeUse(), key: "reviewed" };
  const stored = encodeSemanticStorage(f.facts, owner, options); assert.throws(() => decodeSemanticStorage(stored, owner));
});
t.test("present empty and both absent states remain distinct", () => {
  const f = fixture().facts;
  for (const k of ["sources", "contexts", "containers", "memberships", "declarations", "occurrences", "relations", "assessments", "diagnostics"] as const) f[k] = [];
  for (const e of [envelope(f), envelope(), createAnalysisEnvelope(envelope().base, { status: "absent", reason: "legacy-unrecorded" })]) assert.deepEqual(decodeEnvelopeStorage(encodeEnvelopeStorage(e, owner), owner), e);
});
t.test("invalid absent sections and unknown envelope storage versions reject", () => {
  const stored = encodeEnvelopeStorage(envelope(), owner);
  assert.throws(() => decodeEnvelopeStorage({ ...stored, storageVersion: 2 }, owner));
  assert.throws(() => decodeEnvelopeStorage({ ...stored, semantics: { status: "absent", reason: "not-requested", facts: {} } }, owner));
  assert.throws(() => decodeEnvelopeStorage({ ...stored, semantics: { status: "absent", reason: "unknown" } }, owner));
});
t.test("all fourteen actual v7 fixtures round-trip without regenerated baselines", () => {
  const names = readdirSync(FIXTURES, { withFileTypes: true }).filter(x => x.isDirectory()); assert.equal(names.length, 14);
  for (const n of names) {
    const base = parseRepository(path.join(FIXTURES, n.name, "repo"));
    assert.equal(baseline(base), readBaseline(path.join(FIXTURES, n.name, "expected.json")));
    const durable = projectDurableEnvelope(createV7OnlyEnvelope(base)).envelope;
    const before = serializeParseResult(durable.base);
    const stored = encodeEnvelopeStorage(durable, owner), decoded = decodeEnvelopeStorage(stored, owner);
    assert.deepEqual(decoded, durable); assert.equal(serializeParseResult(decoded.base), before);
    assert.deepEqual(project(toIr(decoded.base)), decoded.base);
    assert.equal(toIr(decoded.base).irVersion, 1);
  }
});
t.test("supplement retains root/configs/env declarations/public API/optional empty values", () => {
  const base = parseRepository(path.join(FIXTURES, "commonjs/repo"));
  const e = projectDurableEnvelope(createV7OnlyEnvelope(base)).envelope;
  e.base.root = "original\0root"; e.base.configs = [{ path: "tsconfig.json", errors: ["problem", ""] }];
  e.base.envDeclarations = [{ path: ".env.example", keys: ["Z", "A", "Z"] }];
  e.base.symbols[0].isPublicApi = false; e.base.symbols[0].signature = ""; e.base.symbols[0].parameters = [];
  e.base.files[0].fanIn = -0; e.base.symbols.reverse();
  const stored = encodeCompatibilityStorage(e, owner);
  assert.deepEqual(decodeCompatibilityStorage(stored, owner), e.base);
  assert.equal(Object.hasOwn(stored.supplement, "files"), false);
  assert.equal(Object.hasOwn(stored.supplement, "base"), false);
  const sym = decodeStorageValue(stored.collections.find(c => c.name === "symbols")!.rows[0].value, { line: "integer", endLine: "integer" }) as Record<string, unknown>;
  assert.equal(Object.hasOwn(sym, "isPublicApi"), false);
});
t.test("compatibility decoding rejects duplicate collections, bad layout and supplements", () => {
  const e = projectDurableEnvelope(createV7OnlyEnvelope(parseRepository(path.join(FIXTURES, "commonjs/repo")))).envelope;
  const a = encodeCompatibilityStorage(e, owner); a.collections.push(a.collections[0]); assert.throws(() => decodeCompatibilityStorage(a, owner));
  const b = encodeCompatibilityStorage(e, owner); b.supplement.layout["/unknown"] = []; assert.throws(() => decodeCompatibilityStorage(b, owner));
  const c = encodeCompatibilityStorage(e, owner); c.supplement.publicApi = []; assert.throws(() => decodeCompatibilityStorage(c, owner));
});
t.test("dependency project provenance is stored instead of inferred from manifests", () => {
  const base = parseRepository(path.join(FIXTURES, "polyglot-manifests/repo"));
  const e = projectDurableEnvelope(createV7OnlyEnvelope(base)).envelope;
  assert(e.base.dependencies.length > 0); e.base.dependencies[0].project = "explicit-original-project";
  const stored = encodeCompatibilityStorage(e, owner);
  assert.deepEqual(decodeCompatibilityStorage(stored, owner), e.base);
  stored.supplement.dependencyProjects.pop(); assert.throws(() => decodeCompatibilityStorage(stored, owner));
});
t.test("current uniqueness conflicts reject rather than silently deduplicate", () => {
  const e = projectDurableEnvelope(createV7OnlyEnvelope(parseRepository(path.join(FIXTURES, "commonjs/repo")))).envelope;
  e.base.files.push(structuredClone(e.base.files[0])); assert.throws(() => encodeCompatibilityStorage(e, owner));
});
t.test("transient property including empty arrays requires explicit projection", () => {
  const e = envelope(); e.base.nonCodeCandidates = [];
  assert.throws(() => requireDurableEnvelope(e)); assert.throws(() => encodeEnvelopeStorage(e, owner));
  const projected = projectDurableEnvelope(e); assert.equal(projected.exclusions[0].candidates, 0);
  assert.equal(Object.hasOwn(projected.envelope.base, "nonCodeCandidates"), false); assert.equal(Object.hasOwn(e.base, "nonCodeCandidates"), true);
});
t.test("transient projection reports exclusions without copying bodies or absolute paths", () => {
  const e = envelope(); e.base.nonCodeCandidates = [{ path: "package.json", absolutePath: "C:/secret/work/package.json", module: ".", content: "SECRET-BODY", bytes: 11, lines: 1, hash: sha("SECRET-BODY"), project: ".", category: "primary_manifest" }];
  const p = projectDurableEnvelope(e), stored = encodeEnvelopeStorage(p.envelope, owner);
  assert.equal(p.exclusions[0].candidates, 1); assert(!JSON.stringify(p).includes("SECRET-BODY")); assert(!JSON.stringify(p).includes("C:/secret"));
  assert(!JSON.stringify(stored).includes("SECRET-BODY")); assert.equal(e.base.nonCodeCandidates.length, 1);
});
t.test("profile dependencies are explicit and acknowledge linking cycles", () => {
  const entries = Object.entries(RELATIONAL_PROFILE); assert.equal(new Set(entries.map(([, v]) => v.table)).size, entries.length);
  for (const [, p] of entries) for (const d of p.dependencies) assert(Object.hasOwn(RELATIONAL_PROFILE, d));
  assert(RELATIONAL_PROFILE.containers.dependencies.includes("declarations"));
  assert.equal(FIELD_PROFILE.typeUse.key, "optional-J"); assert.equal(FIELD_PROFILE.context.options, "M");
  assert(COMPATIBILITY_PUBLICATION_PROFILE.currentConstraints.includes("files(analysis_id,path)"));
  assert(COMPATIBILITY_PUBLICATION_PROFILE.concurrency.includes("multiple publication attempts"));
});
t.test("amended SQL uniqueness separates publications and preserves legacy uniqueness", () => {
  for (const values of [["same.ts"], ["source-id", "target-id", "import"], ["file-id", "GET", "/same"], ["package.json"]]) {
    assert.notEqual(compatibilityUniqueKey("a", "p1", values), compatibilityUniqueKey("a", "p2", values));
    assert.notEqual(compatibilityUniqueKey("a", null, values), compatibilityUniqueKey("a", "p1", values));
    assert.equal(compatibilityUniqueKey("a", null, values), compatibilityUniqueKey("a", null, [...values]));
    assert.equal(compatibilityUniqueKey("a", "p1", values), compatibilityUniqueKey("a", "p1", [...values]));
    assert.notEqual(compatibilityUniqueKey("a", "p1", values), compatibilityUniqueKey("b", "p1", values));
  }
  assert.throws(() => compatibilityUniqueKey("a", "00000000-0000-0000-0000-000000000000", []));
  assert.deepEqual(COMPATIBILITY_PUBLICATION_PROFILE.uniqueness.files, ["analysis_id", "publication_key", "path"]);
});
t.test("codec limits fail explicitly rather than truncating facts", () => {
  assert.throws(() => encodeSemanticStorage(rich(), owner, { ...options, limits: { maxBytes: 20 } }));
  assert.throws(() => decodeSemanticStorage(encodeSemanticStorage(rich(), owner, options), owner, { ...options, limits: { maxNodes: 10 } }));
});
t.test("storage data is detached from caller DTOs and decoded output", () => {
  const facts = rich(), before = canonicalJson(facts), stored = encodeSemanticStorage(facts, owner, options), decoded = decodeSemanticStorage(stored, owner, options);
  (decoded.declarations[0] as { name: string | null }).name = "changed"; assert.equal(canonicalJson(facts), before); assert.deepEqual(decodeSemanticStorage(stored, owner, options), facts);
});
function sealed(): SealedPublicationMetadata {
  return { owner, state: "sealed", attempt: 1, sealedAt: "2026-11-15T00:00:00.000Z", revision: "commit:test", formatVersion: 1, parserVersion: 7, semanticVersion: null,
    semantics: { status: "absent", reason: "not-requested" }, manifestDigest: sha("manifest"), baseDigest: sha("base"), envelopeDigest: sha("envelope"), semanticDigest: null,
    validationPolicy: { id: "test", version: "1" }, counts: Object.fromEntries([...Object.keys(RELATIONAL_PROFILE), ...COMPATIBILITY_COLLECTIONS].map(k => [k, 0])) };
}
t.test("sealed metadata round-trips as data without implementing sealing", () => {
  const m = sealed(); assert.deepEqual(decodeSealedMetadata(encodeSealedMetadata(m), owner), m);
  m.semantics = { status: "present" }; m.semanticVersion = 1; m.semanticDigest = sha("semantic"); m.counts.declarations = 3;
  assert.deepEqual(decodeSealedMetadata(encodeSealedMetadata(m), owner), m);
});
t.test("operational counters never use signed-zero markers", () => {
  for (const n of [-0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    const m = sealed(); m.counts.files = n; assert.throws(() => encodeSealedMetadata(m));
  }
  const stored = encodeSealedMetadata(sealed()); stored.counts.files = "-0"; assert.throws(() => decodeSealedMetadata(stored, owner));
});
t.test("sealed metadata rejects inconsistent states, versions, counts, hashes and scope", () => {
  for (const field of ["state", "formatVersion", "parserVersion", "semanticVersion", "semanticDigest", "manifestDigest", "sealedAt"]) {
    const m = sealed(); Reflect.set(m, field, "invalid"); assert.throws(() => encodeSealedMetadata(m));
  }
  const m = sealed(); m.counts.declarations = 1; assert.throws(() => encodeSealedMetadata(m));
  const n = sealed(); delete n.counts.files; assert.throws(() => encodeSealedMetadata(n));
  const stored = encodeSealedMetadata(sealed()); assert.throws(() => decodeSealedMetadata(stored, { ...owner, publicationId: "other" }));
  assert.throws(() => decodeSealedMetadata({ ...stored, storageVersion: 2 }, owner));
});
t.done();
