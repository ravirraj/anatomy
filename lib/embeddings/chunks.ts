import { createHash } from "node:crypto";
import { toIr } from "../ir/convert.ts";
import { readAnalysis, getParseResultProjection, getSemanticSection } from "../semantic/compatibility.ts";
import { createSourceIndex } from "../semantic/coordinates.ts";
import { sourceId } from "../semantic/identity.ts";
import type { SourceFile, Span } from "../semantic/types.ts";

export const CHUNK_POLICY = "structural-bytes-1";
export const digest = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export type ChunkScope = { organizationId: string; analysisId: string; publicationId: string; repositoryKey: string; revision: string };
export type ChunkFile = ChunkScope & { fileId: string; path: string; contentHash: string; raw: Uint8Array; status: "eligible" | "skipped" | "quarantined" };
type Unit = { id: string; name: string | null; kind: string; owner: string | null; scope: readonly string[]; start: number; end: number; provenance: string };
export type SourceChunk = {
  id: string; embeddingInputId: string; scope: ChunkScope; fileId: string; path: string; contentHash: string;
  extent: Span; coordinates: "utf8-bytes-half-open/lines-1/columns-byte-0";
  language: string | null; type: "declaration" | "declaration-window" | "source-window";
  declaration: Omit<Unit, "start" | "end"> | null; text: string;
  context: { path: string; name: string | null; scope: readonly string[] };
  provenance: { policy: string; producer: string; coverage: string; basis: "semantic-extent" | "ir-lines" | "bounded-window" };
};
export type ChunkResult = { ok: true; chunks: SourceChunk[]; bytes: number; invalidExtents: number; empty: boolean } |
  { ok: false; code: "scope-mismatch" | "ineligible" | "source-integrity" | "resource-limit" };
const scopeKeys = ["organizationId", "analysisId", "publicationId", "repositoryKey", "revision"] as const;
// Parameters, locals and member fields stay in their enclosing implementation.
// Treating every indexed token as a separate unit fragments useful context.
const structuralKinds = new Set(["function", "method", "constructor", "class", "record", "interface", "type-alias", "type-definition", "enum", "namespace", "module"]);

/** Standalone foundation. The host must supply an authorized, sealed publication
 * and its RLS-read file row; identity equality here does not grant authorization.
 * No database, source fetching, model loading or persistence occurs here. */
export function createChunker(scope: ChunkScope, analysis: unknown, targetTokens = 384) {
  if (scopeKeys.some(k => typeof scope[k] !== "string" || !scope[k])) throw new Error("Chunk scope is incomplete");
  if (!Number.isSafeInteger(targetTokens) || targetTokens < 64 || targetTokens > 2048) throw new Error("Invalid chunk target");
  const pin = { ...scope };
  const result = readAnalysis(analysis);
  if ("error" in result) throw new Error("Invalid chunk analysis");
  const ir = result.kind === "ir-v1" ? result.value : toIr(getParseResultProjection(result));
  const section = getSemanticSection(result);
  // Byte sizing is an estimate, not model tokenization. Providers enforce their
  // own exact tokenizer or conservative byte ceiling and never truncate.
  const maxBytes = targetTokens * 3;
  return { chunk(file: ChunkFile): ChunkResult {
    if (scopeKeys.some(k => file[k] !== pin[k])) return { ok: false, code: "scope-mismatch" };
    if (file.status !== "eligible" || ir.coverage.files.skippedFiles.some(f => f.path === file.path)) return { ok: false, code: "ineligible" };
    const record = ir.files.find(f => f.path === file.path);
    if (!record || record.hash !== file.contentHash) return { ok: false, code: "source-integrity" };
    if (file.raw.byteLength > 8 * 1024 * 1024) return { ok: false, code: "resource-limit" };
    const raw = Uint8Array.from(file.raw);
    const facts = section.status === "present" ? section.facts : null;
    const semanticSource = facts?.sources.find(s => s.path === file.path);
    const source: SourceFile = semanticSource ?? { id: sourceId(pin.repositoryKey, file.path, file.contentHash), path: file.path,
      sha256: file.contentHash, bytes: record.bytes, generated: false };
    let index: ReturnType<typeof createSourceIndex>;
    try {
      if (source.sha256 !== file.contentHash || source.bytes !== record.bytes) throw new Error();
      index = createSourceIndex(source, raw);
    } catch { return { ok: false, code: "source-integrity" }; }
    const starts = [0]; for (let i = 0; i < raw.length; i++) if (raw[i] === 10) starts.push(i + 1);
    const units: Unit[] = []; let invalidExtents = 0;
    const coverage = ir.fileCoverage.find(f => f.path === file.path);
    const semanticCoverage = facts && semanticSource ? facts.assessments.filter(a => a.files.some(f => f.source === source.id))
      .map(a => `${a.semantics}/declarations:${a.capabilities.declarations.status}`).sort().join(",") || "unrecorded" : "absent";
    let language: string | null = coverage?.language ?? null;
    if (facts && semanticSource) {
      const contexts = new Map(facts.contexts.map(c => [c.id, c]));
      const declarations = new Map(facts.declarations.map(d => [d.id, d]));
      for (const d of facts.declarations) {
        if (d.origin.kind !== "repository") continue;
        if (!structuralKinds.has(d.kind) && !(d.owner === null && (d.kind === "constant" || d.kind === "variable"))) continue;
        const context = contexts.get(d.context);
        if (!context || context.repositoryKey !== pin.repositoryKey || context.revision !== pin.revision) return { ok: false, code: "scope-mismatch" };
        const assessments = facts.assessments.filter(a => a.context === d.context).flatMap(a => a.files).filter(f => f.source === source.id);
        if (assessments.some(f => f.selection !== "included" || f.syntax === "unavailable" || f.syntax === "not-requested")) continue;
        for (const site of d.origin.sites.filter(s => s.extent.source === source.id)) {
          try {
            index.validate(site.extent); if (site.extent.startByte === site.extent.endByte) throw new Error();
            const ancestors: string[] = []; let owner = d.owner; const seen = new Set<string>([d.id]);
            while (owner) { if (seen.has(owner)) throw new Error(); seen.add(owner); const parent = declarations.get(owner); if (!parent) throw new Error();
              if (parent.name) ancestors.unshift(parent.name); owner = parent.owner; }
            language = context.language;
            units.push({ id: d.id, name: d.name, kind: d.kind, owner: d.owner, scope: ancestors,
              start: site.extent.startByte, end: site.extent.endByte, provenance: `${context.analyzer.name}/${context.analyzer.version}/${context.analyzer.factRulesVersion}` });
          } catch { invalidExtents++; }
        }
      }
    } else {
      for (const s of ir.symbols.filter(s => s.file === file.path)) {
        if (!Number.isSafeInteger(s.line) || !Number.isSafeInteger(s.endLine) || s.line < 1 || !s.endLine || s.endLine < s.line || s.endLine > starts.length) { invalidExtents++; continue; }
        units.push({ id: digest([ir.source, file.contentHash, s.name, s.line, s.endLine]), name: s.leafName, kind: s.declaration,
          owner: null, scope: s.scope.map(x => x.name), start: starts[s.line - 1], end: starts[s.endLine] ?? raw.length, provenance: ir.source.producer });
      }
    }
    if (units.length > 10000) return { ok: false, code: "resource-limit" };
    const unique = [...new Map(units.map(u => [JSON.stringify([u.start, u.end, u.id]), u])).values()];
    const bounds = [...new Set([0, raw.length, ...unique.flatMap(u => [u.start, u.end])])].sort((a,b) => a-b);
    // Sweep with a min-heap: innermost (smallest) verified extent wins. Parent
    // fragments retain identity; every source byte is emitted exactly once.
    const order = (a: Unit, b: Unit) => (a.end-a.start)-(b.end-b.start) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const heap: Unit[] = [];
    const push = (u: Unit) => { heap.push(u); let i=heap.length-1; while(i>0){const p=(i-1)>>>1;if(order(heap[p],u)<=0)break;heap[i]=heap[p];i=p;}heap[i]=u; };
    const pop = () => { const last=heap.pop();if(!heap.length || !last)return;let i=0;while(i*2+1<heap.length){let c=i*2+1;if(c+1<heap.length && order(heap[c+1],heap[c])<0)c++;if(order(last,heap[c])<=0)break;heap[i]=heap[c];i=c;}heap[i]=last; };
    unique.sort((a,b)=>a.start-b.start || order(a,b)); let cursor=0;
    const chunks: SourceChunk[] = [];
    for (let i=0;i+1<bounds.length;i++) {
      let begin=bounds[i]; const finish=bounds[i+1];
      while(cursor<unique.length && unique[cursor].start<=begin)push(unique[cursor++]);
      while(heap.length && heap[0].end<=begin)pop();
      const u=heap[0] ?? null;
      while(begin<finish){
        let end=Math.min(finish,begin+maxBytes);
        while(end<raw.length && (raw[end]&0xc0)===0x80)end--;
        if(end<finish){for(let n=end-1;n>begin+maxBytes/2;n--){if(raw[n]===10){end=n+1;break;}}}
        const text=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(raw.subarray(begin,end));
        const { start: _start, end: _end, ...declaration } = u ?? {start:0,end:0};
        void _start; void _end;
        const context={path:file.path,name:u?.name??null,scope:u?.scope??[]};
        const provenance={policy:CHUNK_POLICY,producer:u?.provenance??ir.source.producer,coverage:`ir:${coverage?.extraction??"unavailable"};semantic:${semanticCoverage}`,
          basis: (u ? semanticSource ? "semantic-extent" : "ir-lines" : "bounded-window") as SourceChunk["provenance"]["basis"]};
        const extent=index.span(begin,end);
        const identity=[pin,file.fileId,file.path,file.contentHash,extent,u?.id??null,provenance,targetTokens];
        chunks.push({id:digest(identity),embeddingInputId:digest(["raw-source-input-1",text]),scope:{...pin},fileId:file.fileId,
          path:file.path,contentHash:file.contentHash,extent,coordinates:"utf8-bytes-half-open/lines-1/columns-byte-0",language,
          type:u ? begin===u.start && end===u.end ? "declaration" : "declaration-window" : "source-window",
          declaration:u ? declaration as Omit<Unit,"start"|"end"> : null,text,context,provenance});
        begin=end;
      }
    }
    return {ok:true,chunks,bytes:raw.length,invalidExtents,empty:raw.length===0};
  }};
}
