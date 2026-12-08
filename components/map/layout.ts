import dagre from "@dagrejs/dagre";
import type { MapEdge, MapObject } from "../../lib/graph/view.ts";
import { directoryScope } from "../../lib/graph/fold.ts";

// Sizes are fixed px, not rem: dagre lays out in the same units React Flow
// draws in, and the zoom does the scaling. The node components read these
// constants so the box drawn is the box laid out.
export const CHAR_WIDTH = 8.4; // Geist Mono advance at 14px
export const PAD_X = 12;
export const FOLDED_MIN_HEIGHT = 80;
export const FOLDED_MIN_WIDTH = 220;
export const PANEL_HEADER_HEIGHT = 52;
export const ROW_HEIGHT = 28;
const ROW_NUMBERS_WIDTH = 104; // swatch, gaps and the larger fan counts
const PANEL_MIN_WIDTH = 260;
const PANEL_MAX_WIDTH = 520;

export type Box = { x: number; y: number; width: number; height: number };
export type FolderScope = Box & { id: string; dir: string; label: string };
const SCOPE_PADDING = 24;
const SCOPE_HEADER = 48;

export function scopeId(dir: string): string { return `scope:${dir}`; }

// Consistent card heights keep the overview scannable. Fan counts remain
// explicit text rather than stretching heavily connected folders.
export function sizeOf(o: MapObject): { width: number; height: number } {
  const labelWidth = o.label.length * CHAR_WIDTH + 2 * PAD_X;
  if (o.kind === "folded") {
    return {
      width: Math.ceil(Math.max(FOLDED_MIN_WIDTH, labelWidth)),
      height: FOLDED_MIN_HEIGHT,
    };
  }
  const widest = Math.max(labelWidth, o.rowChars * CHAR_WIDTH + 2 * PAD_X + ROW_NUMBERS_WIDTH);
  // A scrolling panel always keeps its above and below rows, so its height is
  // the same at every offset and scrolling never moves the layout.
  const rowCount = o.rows.length + (o.scrolls ? 2 : 0);
  return {
    width: Math.ceil(Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, widest))),
    height: PANEL_HEADER_HEIGHT + rowCount * ROW_HEIGHT,
  };
}

// Deterministic: objects and edges arrive sorted, and dagre has no randomness,
// so the same data and the same open set give the same picture.
export function layout(objects: readonly MapObject[], edges: readonly MapEdge[]): Map<string, Box> {
  return layoutWithScopes(objects, edges).boxes;
}

/** Containment is separate from dependency edges: scopes have no handles. */
export function layoutWithScopes(objects: readonly MapObject[], edges: readonly MapEdge[]): {
  boxes: Map<string, Box>; scopes: Map<string, FolderScope>;
} {
  const members = new Map<string, MapObject[]>();
  const scopeOfObject = new Map<string, string>();
  for (const object of objects) {
    const dir = directoryScope(object.dir);
    const group = members.get(dir) ?? [];
    group.push(object); members.set(dir, group);
    scopeOfObject.set(object.id, dir);
  }
  const localBoxes = new Map<string, Map<string, Box>>();
  const sizes: { id: string; width: number; height: number }[] = [];
  const internalEdges = new Map<string, MapEdge[]>();
  const scopeEdges: { source: string; target: string }[] = [];
  for (const edge of edges) {
    const source = scopeOfObject.get(edge.source), target = scopeOfObject.get(edge.target);
    if (source === undefined || target === undefined) continue;
    if (source === target) {
      const internal = internalEdges.get(source) ?? [];
      internal.push(edge); internalEdges.set(source, internal);
    } else scopeEdges.push({ source, target });
  }
  for (const [dir, group] of [...members].sort(([a], [b]) => a.localeCompare(b))) {
    const local = arrange(group.map(o => ({ id: o.id, ...sizeOf(o) })), internalEdges.get(dir) ?? []);
    const minX = Math.min(...[...local.values()].map(b => b.x));
    const minY = Math.min(...[...local.values()].map(b => b.y));
    let width = 0, height = 0;
    for (const [id, box] of local) {
      const shifted = { ...box, x: box.x - minX + SCOPE_PADDING, y: box.y - minY + SCOPE_HEADER };
      local.set(id, shifted);
      width = Math.max(width, shifted.x + shifted.width + SCOPE_PADDING);
      height = Math.max(height, shifted.y + shifted.height + SCOPE_PADDING);
    }
    localBoxes.set(dir, local);
    sizes.push({ id: dir, width: Math.max(width, dir.length * CHAR_WIDTH + 2 * SCOPE_PADDING), height });
  }
  // Cross-folder imports constrain placement only; they are still drawn
  // between their original group/file endpoints, never between scopes.
  const outer = arrange(sizes, scopeEdges, 64, 96);
  const boxes = new Map<string, Box>();
  const scopes = new Map<string, FolderScope>();
  for (const [dir, box] of outer) {
    scopes.set(dir, { ...box, id: scopeId(dir), dir, label: dir === "." ? "Root files" : dir });
    for (const [id, local] of localBoxes.get(dir) ?? []) {
      boxes.set(id, { ...local, x: local.x + box.x, y: local.y + box.y });
    }
  }
  return { boxes, scopes };
}

function arrange(nodes: readonly { id: string; width: number; height: number }[],
  edges: readonly { source: string; target: string }[], nodesep = 16, ranksep = 72): Map<string, Box> {
  if (!nodes.length) return new Map();
  const g = new dagre.graphlib.Graph<{ rankdir: "LR"; nodesep: number; ranksep: number }, { width: number; height: number; x?: number; y?: number }, object>();
  g.setGraph({ rankdir: "LR", nodesep, ranksep });
  g.setDefaultEdgeLabel(() => ({}));
  for (const node of nodes) g.setNode(node.id, { width: node.width, height: node.height });
  // Several row-level lines between the same two objects are one constraint
  // for layout purposes.
  const seen = new Set<string>();
  for (const e of edges) {
    const key = `${e.source}>${e.target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    g.setEdge(e.source, e.target);
  }
  dagre.layout(g);

  const boxes = new Map<string, Box>();
  for (const o of nodes) {
    const n = g.node(o.id);
    if (n.x === undefined || n.y === undefined) throw new Error(`Layout gave ${o.id} no position`);
    // dagre positions centres; React Flow positions top-left corners.
    boxes.set(o.id, { x: n.x - n.width / 2, y: n.y - n.height / 2, width: n.width, height: n.height });
  }
  return boxes;
}
