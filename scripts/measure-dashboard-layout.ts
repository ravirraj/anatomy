import assert from "node:assert/strict";
import { createAdminSupabase } from "../lib/supabase/admin.ts";
import { readComplete } from "../lib/analysis/load.ts";
import { foldDirectories } from "../lib/graph/fold.ts";
import { buildView } from "../lib/graph/view.ts";
import { layout } from "../components/map/layout.ts";
import { ROLE_IDS } from "../lib/roles.ts";
import { EDGE_KINDS } from "../lib/parser/types.ts";

// Read-only diagnostic against the disposable publication, not UI acceptance.
assert(process.env.ANATOMY_SUPABASE_INTERNAL_URL?.includes("supabase-anatomy-phase7-check"));
const db = createAdminSupabase();
const analysisId = "4a8fe6a2-26b4-4763-bb54-27a2eef426f8";
const { data: analysis, error } = await db.from("analyses").select("active_publication_id").eq("id", analysisId).single();
assert.ifError(error);
assert(analysis.active_publication_id);
const fq = () => db.from("files").select("id,path,module,lines,bytes,hash,fan_in,fan_out,reached_by,exports,file_roles(role,source)", { count: "exact" })
  .eq("analysis_id", analysisId).eq("publication_id", analysis.active_publication_id!).is("skip_reason", null);
const records = await readComplete(fq(), (from, to) => fq().order("id").range(from, to));
const paths = new Map(records.map(f => [f.id, f.path]));
const files = records.map(f => {
  assert(f.module !== null && f.lines !== null && f.bytes !== null && f.hash !== null
    && f.fan_in !== null && f.fan_out !== null && f.exports !== null);
  const storedRole = f.file_roles.find(r => r.source === "convention")?.role ?? null;
  const role = ROLE_IDS.find(value => value === storedRole) ?? null;
  assert(storedRole === null || role !== null);
  return { path: f.path, module: f.module, lines: f.lines, bytes: f.bytes, hash: f.hash,
    fanIn: f.fan_in, fanOut: f.fan_out, reachedBy: f.reached_by, exports: f.exports, role };
});
const eq = () => db.from("edges").select("source_file_id,target_file_id,kind,type_only,specifier,line", { count: "exact" })
  .eq("analysis_id", analysisId).eq("publication_id", analysis.active_publication_id!);
const edgeRecords = await readComplete(eq(), (from, to) => eq().order("id").range(from, to));
const edges = edgeRecords.map(e => {
  const source = paths.get(e.source_file_id), target = paths.get(e.target_file_id);
  const kind = EDGE_KINDS.find(value => value === e.kind);
  assert(source && target && kind);
  return { source, target, kind, typeOnly: e.type_only, specifier: e.specifier, line: e.line };
});
const start = performance.now();
const folding = foldDirectories(files);
const view = buildView(files, edges, folding, new Map());
console.log(JSON.stringify({ files: files.length, edges: edges.length, groups: folding.groups.length,
  objects: view.objects.length, projectedEdges: view.edges.length, prepareMs: Math.round(performance.now() - start) }));
const layoutStart = performance.now();
const boxes = layout(view.objects, view.edges);
console.log(JSON.stringify({ boxes: boxes.size, layoutMs: Math.round(performance.now() - layoutStart) }));
