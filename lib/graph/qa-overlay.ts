import type { Edge } from "../parser/types.ts";
import type { QAOverlay } from "../qa/progress.ts";
import type { MapView } from "./view.ts";

/** Never infer traversal from two highlighted files: require the exact real edge. */
export function projectQAOverlay(view: MapView, edges: readonly Edge[], activity: QAOverlay) {
  const paths = new Set(activity.paths);
  if (activity.active) paths.add(activity.active);
  const counts = new Map<string, number>();
  for (const path of paths) {
    const endpoint = view.endpointOf.get(path);
    if (endpoint) counts.set(endpoint.object, (counts.get(endpoint.object) ?? 0) + 1);
  }
  const actual = new Set(edges.map(e => JSON.stringify([e.source, e.target])));
  const projected = new Set(view.edges.map(e => e.id));
  const traversed = new Set<string>();
  for (const edge of activity.traversals) {
    if (!actual.has(JSON.stringify([edge.source, edge.target]))) continue;
    const from = view.endpointOf.get(edge.source), to = view.endpointOf.get(edge.target);
    if (!from || !to || from.object === to.object) continue;
    const id = `${from.object}|${from.handle ?? ""}>${to.object}|${to.handle ?? ""}`;
    if (projected.has(id)) traversed.add(id);
  }
  return { paths, counts, traversed, active: activity.active, pending: activity.pending };
}
