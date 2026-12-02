import type { Edge, ParsedFile } from "../parser/types.ts";
import type { Folding } from "./fold.ts";
import type { Selection } from "./highlight.ts";
import { adjacency } from "./reach.ts";
import { buildView, groupId, type MapView } from "./view.ts";

export type MapDirection = "dependencies" | "dependents" | "both";
export type FocusedView = MapView & { relations: readonly Edge[]; relatedEdges: ReadonlySet<string> };

export function focusedView(files: readonly ParsedFile[], edges: readonly Edge[], folding: Folding,
  open: ReadonlyMap<string, number>, selection: Selection, direction: MapDirection, depth: 1 | 2): FocusedView {
  const complete = buildView(files, edges, folding, open);
  const seeds = selection?.kind === "file"
    ? files.filter(f => f.path === selection.path).map(f => f.path)
    : folding.groups.filter(g => selection?.kind === "group" && groupId(g.dir) === selection.id).flatMap(g => g.files);
  if (!seeds.length) {
    return { ...complete, relations: [], relatedEdges: new Set() };
  }

  // Traverse actual file relationships BEFORE projection. A folded folder or
  // overflow handle can represent unrelated files; it must not add their edges.
  const graph = adjacency(edges);
  const distance = new Map(seeds.map(path => [path, 0]));
  let frontier = seeds;
  for (let step = 1; step <= depth; step++) {
    const next: string[] = [];
    for (const path of frontier) {
      const neighbours = [
        ...(direction !== "dependents" ? graph.imports.get(path) ?? [] : []),
        ...(direction !== "dependencies" ? graph.importedBy.get(path) ?? [] : []),
      ];
      for (const other of neighbours) {
        if (distance.has(other)) continue;
        distance.set(other, step); next.push(other);
      }
    }
    frontier = next;
  }
  const admitted = edges.filter(e => {
    const from = distance.get(e.source), to = distance.get(e.target);
    return from !== undefined && to !== undefined && (
      (direction !== "dependents" && from < depth)
      || (direction !== "dependencies" && to < depth));
  });
  const projected = buildView(files, admitted, folding, open);
  return {
    // Selection emphasizes relationships, never filters the graph. Open groups
    // remain additive so the user can explore another branch without losing context.
    ...complete,
    relations: admitted,
    relatedEdges: new Set(projected.edges.map(e => e.id)),
  };
}
