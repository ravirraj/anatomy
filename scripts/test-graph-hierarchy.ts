import assert from "node:assert/strict";
import { test } from "node:test";
import { foldDirectories } from "../lib/graph/fold.ts";
import { buildView, groupId } from "../lib/graph/view.ts";
import { directoryScope } from "../lib/graph/fold.ts";
import type { ParsedFile, Edge } from "../lib/parser/types.ts";
import { layoutWithScopes } from "../components/map/layout.ts";

const filesOf = (paths: string[]): ParsedFile[] => paths.map(path => ({
  path, module: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".",
  lines: 1, bytes: 1, hash: "hash", fanIn: 0, fanOut: 0, reachedBy: null,
  role: null, exports: [],
}));

test("sparse files stay within arbitrary top-level folders, separate from actual root files", () => {
  const files = filesOf(["entry.ts", "frontend/source/start.ts", "backend/source/main.ts",
    "backend/source/types/a.ts", "backend/source/types/b.ts"]);
  const folded = foldDirectories(files);
  assert.deepEqual(folded.groups.find(g => g.dir === ".")?.files, ["entry.ts"]);
  assert.equal(folded.groupOf.get("backend/source/main.ts"), "backend");
  assert.equal(folded.groupOf.get("frontend/source/start.ts"), "frontend");
});

test("a repository without root source files never invents a root group", () => {
  const folded = foldDirectories(filesOf(["web/nested/start.ts", "jobs/nested/run.ts"]));
  assert(!folded.groups.some(g => g.dir === "."));
  assert.equal(folded.groups.length, 2);
});

test("full directory context is preserved in labels even when leaf names are unique", () => {
  const files = filesOf(["apps/dashboard/views/a.ts", "apps/dashboard/views/b.ts",
    "services/worker/handlers/a.ts", "services/worker/handlers/b.ts"]);
  const view = buildView(files, [], foldDirectories(files), new Map());
  assert.equal(view.objects.find(o => o.dir === "apps/dashboard/views")?.label, "apps/dashboard/views");
  assert.equal(view.objects.find(o => o.dir === "services/worker/handlers")?.label, "services/worker/handlers");
});

test("many top-level directories terminate without being merged into root", () => {
  const files = filesOf(Array.from({ length: 33 }, (_, i) => `package-${i}/src/main.ts`));
  const folded = foldDirectories(files);
  assert.equal(folded.groups.length, 33);
  for (const file of files) assert.equal(folded.groupOf.get(file.path), file.path.split("/")[0]);
});

test("empty and flat repositories preserve membership and never mutate input", () => {
  assert.deepEqual(foldDirectories([]).groups, []);
  const files = filesOf(["index.ts", "helper.ts"]);
  const before = JSON.stringify(files);
  const folded = foldDirectories(files);
  assert.deepEqual(folded.groups, [{ dir: ".", files: ["helper.ts", "index.ts"] }]);
  assert.equal(folded.groupOf.size, 2);
  assert.equal(JSON.stringify(files), before);
});

const nonOverlapping = (a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }) =>
  a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

test("containment scopes enclose every group, remain disjoint and add no dependency endpoints", () => {
  const files = filesOf(["entry.ts", "apps/dashboard/views/a.ts", "apps/dashboard/views/b.ts",
    "services/worker/handlers/a.ts", "services/worker/handlers/b.ts"]);
  const edges: Edge[] = [[files[0].path, files[1].path], [files[1].path, files[3].path]].map(([source, target]) => ({
    source, target, kind: "import", typeOnly: false, specifier: target, line: 1,
  }));
  const folded = foldDirectories(files);
  for (const open of [new Map<string, number>(), new Map([[groupId("apps/dashboard/views"), 0]]),
    new Map([[groupId("apps/dashboard/views"), 0], [groupId("services/worker/handlers"), 0]])]) {
    const view = buildView(files, edges, folded, open);
    const before = JSON.stringify(view.objects);
    const result = layoutWithScopes(view.objects, view.edges);
    assert.equal(result.scopes.size, 3);
    assert.equal(result.boxes.size, view.objects.length);
    assert.equal(view.endpointOf.size, files.length);
    assert.equal(view.objects.reduce((sum, o) => sum + o.fileCount, 0), files.length);
    for (const object of view.objects) {
      const box = result.boxes.get(object.id)!;
      const scope = result.scopes.get(directoryScope(object.dir))!;
      assert(box.x >= scope.x && box.y >= scope.y + 48);
      assert(box.x + box.width <= scope.x + scope.width);
      assert(box.y + box.height <= scope.y + scope.height);
    }
    const containers = [...result.scopes.values()];
    for (const [i, a] of containers.entries()) for (const b of containers.slice(i + 1)) assert(nonOverlapping(a, b));
    for (const edge of view.edges) {
      assert(view.objects.some(o => o.id === edge.source));
      assert(view.objects.some(o => o.id === edge.target));
      assert(!containers.some(s => s.id === edge.source || s.id === edge.target));
    }
    assert.equal(view.edges.reduce((sum, e) => sum + e.count, 0), edges.length);
    assert.equal(JSON.stringify(view.objects), before);
    assert.deepEqual(layoutWithScopes(view.objects, view.edges), result);
  }
});

test("duplicate leaf directories retain full paths and one membership per file", () => {
  const files = filesOf(["one/src/shared/a.ts", "one/src/shared/b.ts", "two/src/shared/a.ts", "two/src/shared/b.ts"]);
  const view = buildView(files, [], foldDirectories(files), new Map());
  assert.deepEqual(view.objects.map(o => o.label), ["one/src/shared", "two/src/shared"]);
  assert.equal(new Set([...view.endpointOf.keys()]).size, files.length);
});

test("wide and single-scope layouts stay bounded by actual groups and preserve every directory", () => {
  for (const paths of [Array.from({ length: 33 }, (_, i) => `area-${i}/main.ts`),
    ["source/views/a.ts", "source/views/b.ts", "source/state/a.ts", "source/state/b.ts"]]) {
    const files = filesOf(paths);
    const view = buildView(files, [], foldDirectories(files), new Map());
    const result = layoutWithScopes(view.objects, view.edges);
    assert.equal(result.boxes.size, view.objects.length);
    assert.equal(result.scopes.size, new Set(files.map(f => directoryScope(f.module))).size);
    const boxes = [...result.boxes.values()];
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) assert(nonOverlapping(a, b));
  }
  assert.equal(layoutWithScopes([], []).scopes.size, 0);
});
