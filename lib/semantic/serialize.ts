import { validateAnalysisEnvelope, validateSemanticFacts, type ValidationOptions } from "./contract.ts";
import { canonicalEnvelope, canonicalJson, fail, limits } from "./safety.ts";
import type { AnalysisEnvelopeV1, DeclarationId, DiagnosticId, SemanticFactsV1, Span } from "./types.ts";

const cmp = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
function ordered(f: SemanticFactsV1): SemanticFactsV1 {
  // Validators returned detached DTOs; only semantically unordered collections
  // are sorted. Parameters, signatures, type arguments and legacy arrays stay ordered.
  const paths = new Map(f.sources.map(s => [s.id, s.path]));
  const location = (a: Span, b: Span) => cmp(paths.get(a.source)!, paths.get(b.source)!) || a.startByte - b.startByte || a.endByte - b.endByte;
  const ids = <T extends { id: string }>(a: T, b: T) => cmp(a.id, b.id);
  const sortEvidence = (e: { spans: readonly Span[]; premises: readonly string[] }) => {
    (e.spans as Span[]).sort(location); (e.premises as string[]).sort(cmp);
  };
  const sortResolution = (r: { status: string; candidates?: readonly string[] }) => { if (r.status === "ambiguous") (r.candidates as string[]).sort(cmp); };
  const typeUse = (t: { names: readonly { resolution: { status: string; candidates?: readonly string[] } }[] } | null) => { if (t) for (const n of t.names) sortResolution(n.resolution); };
  (f.sources as typeof f.sources[number][]).sort((a, b) => cmp(a.path, b.path) || ids(a, b));
  (f.contexts as typeof f.contexts[number][]).sort(ids);
  (f.containers as typeof f.containers[number][]).sort(ids);
  for (const c of f.containers) if (c.origin.kind === "repository") (c.origin.roots as string[]).sort(cmp);
  (f.memberships as typeof f.memberships[number][]).sort((a, b) => cmp(canonicalJson(a), canonicalJson(b)));
  (f.declarations as typeof f.declarations[number][]).sort(ids);
  for (const d of f.declarations) {
    if (d.origin.kind === "repository") (d.origin.sites as typeof d.origin.sites[number][]).sort((a, b) => location(a.extent, b.extent) || cmp(a.role, b.role));
    if (d.origin.kind === "synthetic") (d.origin.basedOn as DeclarationId[]).sort(cmp);
    typeUse(d.type);
    for (const s of d.signatures) { typeUse(s.receiver?.type ?? null); for (const r of s.returns) typeUse(r.type); }
  }
  (f.occurrences as typeof f.occurrences[number][]).sort((a, b) => cmp(a.context, b.context) || location(a.span, b.span) || ids(a, b));
  for (const o of f.occurrences) {
    sortEvidence(o.evidence);
    if (o.kind === "reference") sortResolution(o.resolution);
    else {
      sortResolution(o.staticTarget); o.typeArguments.forEach(typeUse);
      if (o.runtimeTargets.status === "set") { (o.runtimeTargets.targets as DeclarationId[]).sort(cmp); sortEvidence(o.runtimeTargets.evidence); }
    }
  }
  (f.relations as typeof f.relations[number][]).sort(ids);
  for (const r of f.relations) { sortEvidence(r.evidence); if (r.kind === "implements") typeUse(r.subjectType); }
  for (const u of f.assessments) {
    (u.files as typeof u.files[number][]).sort((a, b) => cmp(paths.get(a.source)!, paths.get(b.source)!));
    (u.diagnostics as DiagnosticId[]).sort(cmp);
    for (const c of Object.values(u.capabilities)) (c.reasons as string[]).sort(cmp);
  }
  (f.assessments as typeof f.assessments[number][]).sort((a, b) => cmp(canonicalJson(a), canonicalJson(b)));
  (f.diagnostics as typeof f.diagnostics[number][]).sort((a, b) => cmp(a.context, b.context) || (a.span && b.span ? location(a.span, b.span) : a.span ? 1 : b.span ? -1 : 0) || ids(a, b));
  return f;
}
export function serializeSemanticFacts(value: unknown, options: ValidationOptions = {}): string {
  return `${canonicalJson(ordered(validateSemanticFacts(value, options)), limits(options.limits))}\n`;
}
export function serializeAnalysisEnvelope(value: unknown, options: ValidationOptions = {}): string {
  const result = validateAnalysisEnvelope(value, options);
  if (result.semantics.status === "present") ordered(result.semantics.facts);
  return `${canonicalEnvelope(result, limits(options.limits))}\n`;
}
function parseText(text: string, options: ValidationOptions): unknown {
  const budget = limits(options.limits);
  if (typeof text !== "string") fail("$", "expected serialized JSON text");
  if (Buffer.byteLength(text, "utf8") > budget.maxBytes) fail("$", "serialized byte safety budget exceeded");
  // JSON.parse alone silently overwrites duplicate keys. Scan strings/containers
  // first, then let JSON.parse enforce the full JSON grammar.
  const stack: (Set<string> | null)[] = [];
  let nodes = 0, keys = 0;
  const count = () => { if (++nodes > budget.maxNodes) fail("$", "JSON node safety budget exceeded"); };
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\"") {
      const start = i++;
      for (; i < text.length; i++) { if (text[i] === "\\") i++; else if (text[i] === "\"") break; }
      let next = i + 1; while (/\s/.test(text[next] ?? "") && next < text.length) next++;
      if (text[next] === ":" && stack.at(-1)) {
        if (++keys > budget.maxNodes) fail("$", "JSON key safety budget exceeded");
        let key: string;
        try { key = JSON.parse(text.slice(start, i + 1)); } catch { return fail("$", "malformed JSON property"); }
        if (stack.at(-1)!.has(key)) fail("$", "duplicate JSON property"); stack.at(-1)!.add(key);
      } else count();
    } else if (text[i] === "{" || text[i] === "[") {
      count();
      stack.push(text[i] === "{" ? new Set() : null); if (stack.length > budget.maxDepth) fail("$", "JSON depth safety budget exceeded");
    } else if (text[i] === "}" || text[i] === "]") stack.pop();
    else if (/[-0-9tfn]/.test(text[i])) {
      count(); while (i + 1 < text.length && !/[,\]}\s]/.test(text[i + 1])) i++;
    }
  }
  try { return JSON.parse(text); } catch { return fail("$", "malformed JSON"); }
}
export function deserializeSemanticFacts(text: string, options: ValidationOptions = {}): SemanticFactsV1 { return validateSemanticFacts(parseText(text, options), options); }
export function deserializeAnalysisEnvelope(text: string, options: ValidationOptions = {}): AnalysisEnvelopeV1 { return validateAnalysisEnvelope(parseAnalysisInputJson(text, options), options); }

/** Bounded scan for a possible two-component envelope; the subsequent reader
 * enforces the original per-component caps, including for bare v7 and IR.
 */
export function parseAnalysisInputJson(text: string, options: ValidationOptions = {}): unknown {
  const budget = limits(options.limits);
  return parseText(text, { ...options, limits: { ...budget, maxNodes: budget.maxNodes * 2 + 3 } });
}

// Compatibility readers share the same bounded, duplicate-key-rejecting JSON
// decoder. Parsing alone does not validate any analysis format.
export { parseText as parseAnalysisJson };
