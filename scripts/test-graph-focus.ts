import assert from "node:assert/strict";
import { test } from "node:test";
import { focusedView } from "../lib/graph/focus.ts";
import { groupId, buildView } from "../lib/graph/view.ts";
import type { ParsedFile, Edge } from "../lib/parser/types.ts";
import type { Folding } from "../lib/graph/fold.ts";
import { layout } from "../components/map/layout.ts";

const files: ParsedFile[] = ["a/main.ts", "a/unrelated.ts", "b/main.ts", "c/main.ts", "d/main.ts", "e/isolated.ts"].map(path => ({
  path, module: path.split("/")[0], lines: 10, bytes: 100, hash: "hash", fanIn: 0, fanOut: 0,
  reachedBy: null, role: null, exports: [],
}));
const edges: Edge[] = [["a/main.ts", "b/main.ts"], ["b/main.ts", "c/main.ts"],
  ["d/main.ts", "a/main.ts"], ["a/unrelated.ts", "c/main.ts"]].map(([source, target]) => ({
  source, target, kind: "import", typeOnly: false, specifier: target, line: 1,
}));
const folding: Folding = {
  threshold: 2,
  groups: ["a", "b", "c", "d", "e"].map(dir => ({ dir, files: files.filter(f => f.module === dir).map(f => f.path) })),
  groupOf: new Map(files.map(f => [f.path, f.module])),
};
const open = new Map([[groupId("a"), 0]]);
const selected = { kind: "file", path: "a/main.ts" } as const;
const view = (direction: "dependencies" | "dependents" | "both", depth: 1 | 2 = 1) => focusedView(files, edges, folding, open, selected, direction, depth);
const dirs = (v: ReturnType<typeof view>) => v.objects.map(o => o.dir).sort();

test("overview preserves every folder/count and shows real connected relationships", () => {
  const v = focusedView(files, edges, folding, new Map(), null, "both", 1);
  assert.equal(v.edges.length, 4);
  assert(v.edges.every(e => buildView(files, edges, folding, new Map()).edges.some(original => original.id === e.id)));
  assert.equal(v.objects.reduce((n, o) => n + o.fileCount, 0), files.length);
});
test("file selection emphasizes direct imports without hiding any context", () => {
  assert.deepEqual(dirs(view("dependencies")), ["a", "b", "c", "d", "e"]);
  assert.equal(view("dependencies").edges.length, 4);
  assert.deepEqual(view("dependencies").relations.map(e => e.target), ["b/main.ts"]);
  assert.equal(view("dependencies").objects.find(o => o.dir === "a")?.fileCount, 2);
});
test("imported-by and both preserve edge direction", () => {
  assert.deepEqual(dirs(view("dependents")), ["a", "b", "c", "d", "e"]);
  assert.equal(view("dependents").relations[0].source, "d/main.ts");
  assert.deepEqual(dirs(view("both")), ["a", "b", "c", "d", "e"]);
  assert.equal(view("both").relations.length, 2);
});
test("explicit expansion adds a second hop without unrelated edges", () => {
  assert.deepEqual(dirs(view("dependencies", 2)), ["a", "b", "c", "d", "e"]);
  assert.equal(view("dependencies", 2).relations.length, 2);
  assert.equal(view("dependencies", 2).edges.length, 4);
});
test("folder selection seeds all owned files", () => {
  const v = focusedView(files, edges, folding, open, { kind: "group", id: groupId("a") }, "dependencies", 1);
  assert.deepEqual(dirs(v), ["a", "b", "c", "d", "e"]);
  assert.equal(v.relations.length, 2);
});
test("isolated files stay visible with no relationships", () => {
  const v = focusedView(files, edges, folding, new Map(), { kind: "file", path: "e/isolated.ts" }, "both", 2);
  assert.deepEqual(dirs(v), ["a", "b", "c", "d", "e"]); assert.equal(v.relations.length, 0);
  assert.equal(v.edges.length, 4);
});
test("stale selection recovers to overview and no data is mutated", () => {
  const before = JSON.stringify({ files, edges, groups: folding.groups });
  const v = focusedView(files, edges, folding, open, { kind: "file", path: "gone.ts" }, "both", 1);
  assert.equal(v.objects.length, 5); assert.equal(v.edges.length, 4);
  assert.equal(JSON.stringify({ files, edges, groups: folding.groups }), before);
});
test("every displayed relationship has an original projected edge", () => {
  const original = new Set(buildView(files, edges, folding, open).edges.map(e => e.id));
  for (const e of view("both", 2).edges) assert(original.has(e.id));
  assert.deepEqual(view("both", 2), view("both", 2));
});

test("collapsed endpoints do not leak unrelated imports into file focus", () => {
  const v = focusedView(files, edges, folding, new Map(), selected, "dependencies", 1);
  assert.deepEqual(dirs(v), ["a", "b", "c", "d", "e"]);
  assert.equal(v.relations.length, 1);
  assert.equal(v.relatedEdges.size, 1);
});
test("deselecting keeps previously opened panels and all their files", () => {
  const v = focusedView(files, edges, folding, open, null, "both", 1);
  assert.equal(v.objects.find(o => o.dir === "a")?.kind, "panel");
  assert.equal(v.endpointOf.size, files.length);
});
test("connected graph layout keeps nodes readable and non-overlapping", () => {
  const overview = focusedView(files, edges, folding, open, null, "both", 1);
    const boxes = [...layout(overview.objects, overview.edges).values()];
    assert.equal(boxes.length, overview.objects.length);
    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i]; assert(a.width >= 180 && a.height >= 64);
      for (const b of boxes.slice(i + 1)) {
        assert(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
      }
    }
});

test("progressive expansion opens only requested groups and never removes other nodes", () => {
  const first = focusedView(files, edges, folding, open, { kind: "group", id: groupId("a") }, "both", 1);
  const bothOpen = new Map(open).set(groupId("b"), 0);
  const second = focusedView(files, edges, folding, bothOpen, { kind: "group", id: groupId("b") }, "both", 1);
  assert.deepEqual(second.objects.map(o => o.id), first.objects.map(o => o.id));
  assert.equal(second.objects.filter(o => o.kind === "panel").length, 2);
  assert.equal(second.objects.find(o => o.dir === "e")?.kind, "folded");
  const closed = focusedView(files, edges, folding, new Map([[groupId("b"),0]]), null, "both", 1);
  assert.equal(closed.objects.find(o => o.dir === "b")?.kind, "panel");
  assert.equal(closed.objects.find(o => o.dir === "a")?.kind, "folded");
  assert.equal(closed.objects.length, 5); assert.equal(closed.endpointOf.size, files.length);
});
