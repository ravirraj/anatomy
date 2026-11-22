// Contract fixtures, not a language analyzer or fabricated production facts.
import { envelope, fixture, typeUse, sha, type Mutable } from "./semantic-test-support.ts";
import type { Declaration } from "../lib/semantic/types.ts";
import { semanticId, occurrenceId } from "../lib/semantic/identity.ts";
import { validateSemanticFacts } from "../lib/semantic/contract.ts";

export function writerFixture() {
  const f = fixture(), facts = f.facts, context = f.context.id;
  const externalContainer = { ...facts.containers[0], id: semanticId("container", "writer.external"), origin: { kind: "external" as const, coordinate: "external", version: null, fingerprint: sha("external") } };
  facts.containers.push(externalContainer);
  const external = { ...facts.declarations[0], id: semanticId("declaration", "writer.external"), container: externalContainer.id, origin: { kind: "external" as const, nativeKey: "external.A" }, signatures: [] };
  const synthetic = { ...external, id: semanticId("declaration", "writer.synthetic"), container: f.container.id, origin: { kind: "synthetic" as const, rule: "writer.synthetic@1", basedOn: [f.record.id] } };
  facts.declarations.push(external, synthetic);
  facts.declarations[0].documentation = "\0\ud800";
  facts.declarations[0].details = { test: { negativeZero: -0, nested: [null, "\0\udfff", [], {}] } };
  facts.declarations[0].type = { ...typeUse("A\0\ud800"), names: [{ spelling: "F", resolution: { status: "resolved", target: f.fn.id } }] };
  delete facts.declarations[0].type.key;
  facts.declarations[1].type = { ...typeUse("F"), names: [{ spelling: "A", resolution: { status: "resolved", target: f.record.id } }] };
  // A genuine FK cycle: a container points at its declaration in that container.
  facts.containers[0].declaration = f.record.id;
  const tp = f.makeDeclaration("T", "type-parameter", 22, 23, f.fn.id) as Mutable<Declaration>;
  facts.declarations.push(tp);
  const signature = facts.declarations[1].signatures[0];
  signature.typeParameters.push(tp.id);
  signature.receiver = { parameter: f.param.id, type: typeUse("receiver"), mode: "explicit" };
  signature.returns.push({ declaration: f.param.id, type: typeUse("return") });
  const first = facts.occurrences[0]; if (first.kind !== "call") throw Error("fixture");
  first.runtimeTargets = { status: "set", targets: [f.fn.id], exhaustive: false, evidence: { kind: "binding", rule: "writer.runtime@1", spans: [first.span], premises: [f.fn.id] } };
  first.typeArguments.push(typeUse("arg"));
  const s = first.calleeSpan;
  const ref = { id: occurrenceId({ context, span: s, kind: "reference" }), context, span: s, enclosingDeclaration: f.fn.id, kind: "reference" as const, role: "read" as const, spelling: "F\0\udfff",
    evidence: { kind: "binding" as const, rule: "writer.reference@1", spans: [s], premises: [] }, resolution: { status: "ambiguous" as const, candidates: [f.fn.id, external.id], candidatesComplete: false } };
  facts.occurrences.push(ref); first.calleeReference = ref.id;
  facts.relations.push({ id: semanticId("relation", "writer.extends"), context, kind: "extends", from: f.record.id, to: external.id, evidence: { kind: "binding", rule: "writer.extends@1", spans: [], premises: [f.record.id, f.container.id, first.id] } });
  const diagnostic = { id: semanticId("diagnostic", "writer.partial"), context, phase: "types" as const, severity: "error" as const, code: "partial\0", message: "missing\udfff", span: f.indices[0].span(0, 0) };
  facts.diagnostics.push(diagnostic); facts.assessments[0].diagnostics.push(diagnostic.id);
  facts.assessments[0].semantics = "partial";
  facts.assessments[0].capabilities.calls = { status: "partial", emitted: -0, omitted: null, reasons: ["dependency-unavailable"] };
  const e = envelope(validateSemanticFacts(facts));
  e.base.files.push({ path: "a.ts", module: "\0\ud800", lines: 2147483648, bytes: 0, hash: sha(""), fanIn: -0, fanOut: Number.MAX_SAFE_INTEGER, reachedBy: "", role: "controller", exports: ["\udfff", ""] },
    { path: "b.ts", module: ".", lines: 0, bytes: 0, hash: sha(""), fanIn: 0, fanOut: 0, reachedBy: null, role: null, exports: [] });
  e.base.edges.push({ source: "a.ts", target: "b.ts", kind: "import", typeOnly: false, specifier: "\0\ud800", line: 2147483648 });
  e.base.routes.push({ file: "a.ts", method: "GET", pattern: "/x\0\ud800", line: 2147483648 });
  e.base.symbols.push({ file: "a.ts", name: "\0\ud800", kind: "function", line: 2147483648, endLine: Number.MAX_SAFE_INTEGER, exported: true, exportKind: "named", parameters: [{ name: "\0", type: "\udfff" }], returnType: "", signature: "\0\ud800", documentation: "", isPublicApi: false },
    { file: "a.ts", name: "empty", kind: "function", line: 1, exported: false, parameters: [] });
  e.base.manifests.push({ path: "package.json", dir: ".", project: ".", ecosystem: "npm", name: "\0\ud800", workspaces: ["\udfff"], scripts: [{ name: "\0", command: "\ud800" }], problems: ["\0"] });
  e.base.dependencies.push({ manifest: "package.json", dir: ".", project: "original-project\0\ud800", name: "\0", version: null, kind: "runtime", importedBy: Number.MAX_SAFE_INTEGER });
  e.base.configReferences.push({ file: "a.ts", variable: "\0\ud800", line: -0, kind: "process.env", detail: "" });
  e.base.entryPoints.push({ path: "a.ts", kind: "declared", source: "\0\ud800", manifest: "package.json", detail: "", resolved: true, via: [] });
  e.base.configs.push({ path: "tsconfig.json", errors: ["\0\ud800"] });
  e.base.projects.push({ path: "packages/a", adapter: "none" });
  e.base.coverage.files = { found: 3, parsed: 2, skipped: 1, skippedFiles: [{ path: "bad.ts", reason: "syntax-error", detail: "\0\ud800" }], excludedDirectories: [] };
  return e;
}
