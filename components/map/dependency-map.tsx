"use client";

import {
  ReactFlow,
  ReactFlowProvider,
  Controls,
  MarkerType,
  getViewportForBounds,
  useReactFlow,
  useStore,
  type Edge as FlowEdge,
  type NodeTypes,
} from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import { useEffect, useMemo, useState, useRef } from "react";
import { EMPTY_OVERLAY, type QAOverlay } from "@/lib/qa/progress";
import { projectQAOverlay } from "@/lib/graph/qa-overlay";
import { directoryScope, type Folding } from "@/lib/graph/fold";
import {
  categoryFocus,
  endpointKey,
  highlight as highlightFor,
  hoverEndpoint,
  type Selection,
} from "@/lib/graph/highlight";
import { focusedView, type MapDirection } from "@/lib/graph/focus";
import { UNCLASSIFIED, type ModelRole } from "@/lib/roles";
import type { Edge, ParsedFile } from "@/lib/parser/types";
import { layoutWithScopes, type Box } from "./layout";
import {
  FoldedNodeView,
  MapActions,
  MapSelection,
  MapQA,
  PanelNodeView,
  FolderBoundaryNodeView,
  type FoldedNode,
  type PanelNode,
  type FolderBoundaryNode,
} from "./nodes";

const nodeTypes: NodeTypes = { folded: FoldedNodeView, panel: PanelNodeView, "folder-boundary": FolderBoundaryNodeView };
const FIT_PADDING = 0.06;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 2;
/** Initial fit may enlarge a small graph a little, never to poster size. */
const INITIAL_MAX_ZOOM = 1.25;
const INITIAL_READABLE_ZOOM = 1;

/** What the map draws and what it reports back. State lives with the caller, so the detail pane can drive the same selection. */
export type MapControl = {
  qaActivity?: QAOverlay;
  files: ParsedFile[];
  edges: Edge[];
  /** Roles the model gave files convention left unclassified, for the category focus. */
  modelRoles: ReadonlyMap<string, ModelRole>;
  folding: Folding;
  /** Open groups and how far each has been scrolled. */
  open: ReadonlyMap<string, number>;
  selection: Selection;
  /** Whatever the pointer is over, here or in the pane. */
  hover: Selection;
  /** Changes whenever an open should refit the view to the new layout. */
  refit: number;
  /** The rail category (a role, or unclassified) left bright, or null for all of them. */
  category: string | null;
  onOpen: (id: string) => void;
  onClose: (id: string) => void;
  onSelectFile: (path: string) => void;
  onScroll: (id: string, offset: number) => void;
  onHover: (hover: Selection) => void;
  onDeselect: () => void;
};

export function DependencyMap(props: MapControl) {
  return (
    <ReactFlowProvider>
      <MapCanvas {...props} />
    </ReactFlowProvider>
  );
}

function MapCanvas({
  qaActivity = EMPTY_OVERLAY,
  files,
  edges,
  modelRoles,
  folding,
  open,
  selection,
  hover,
  refit,
  category,
  onOpen,
  onClose,
  onSelectFile,
  onScroll,
  onHover,
  onDeselect,
}: MapControl) {
  const [direction, setDirection] = useState<MapDirection>("both");
  const [expandedSelection, setExpandedSelection] = useState<string | null>(null);
  const selectionKey = selection?.kind === "file" ? `file:${selection.path}` : selection?.kind === "group" ? selection.id : null;
  const depth = selectionKey !== null && expandedSelection === selectionKey ? 2 : 1;
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const view = useMemo(() => focusedView(files, edges, folding, open, selection, direction, depth), [files, edges, folding, open, selection, direction, depth]);
  const qa = useMemo(() => projectQAOverlay(view, edges, qaActivity), [view, edges, qaActivity]);
  const { boxes, scopes } = useMemo(() => layoutWithScopes(view.objects, view.edges), [view]);
  const lit = useMemo(() => highlightFor({ ...view, edges: view.edges.filter(e => view.relatedEdges.has(e.id)) }, view.relations, selection), [view, selection]);
  const hovered = useMemo(() => hoverEndpoint(view, hover), [view, hover]);
  const railKeys = useMemo(
    () => new Map(files.map((f) => [f.path, f.role ?? modelRoles.get(f.path) ?? UNCLASSIFIED])),
    [files, modelRoles],
  );
  const focus = useMemo(() => categoryFocus(view, category, railKeys), [view, category, railKeys]);

  const nodes = useMemo(
    () => [
      ...[...scopes.values()].map((scope): FolderBoundaryNode => ({
        id: scope.id, type: "folder-boundary", position: { x: scope.x, y: scope.y },
        width: scope.width, height: scope.height, data: { dir: scope.dir, label: scope.label },
        selectable: false, draggable: false, connectable: false,
      })),
      ...view.objects.map((o): FoldedNode | PanelNode => {
        const box = boxes.get(o.id);
        if (!box) throw new Error(`No layout box for ${o.id}`);
        const scope = scopes.get(directoryScope(o.dir))!;
        const base = { id: o.id, parentId: scope.id,
          className: qa.counts.has(o.id) ? "qa-evidence-node" : undefined,
          position: { x: box.x - scope.x, y: box.y - scope.y }, width: box.width, height: box.height };
        return o.kind === "folded" ? { ...base, type: "folded", data: o } : { ...base, type: "panel", data: o };
      }),
    ],
    [view, boxes, scopes, qa],
  );

  const flowEdges = useMemo(
    () => {
      const dim: FlowEdge[] = [];
      const bright: FlowEdge[] = [];
      for (const e of view.edges) {
        // Direction only gets colour once there's a selection for it to be
        // relative to: green flows into it, amber flows out of it.
        const related = view.relatedEdges.has(e.id);
        const stroke = qa.traversed.has(e.id) ? "var(--accent)" : lit?.incoming.has(e.id) ? "var(--incoming)" : lit?.outgoing.has(e.id) ? "var(--outgoing)" : undefined;
        // Under a category, a line stays bright only when both of its ends do.
        const outOfFocus =
          focus !== null &&
          !(focus.endpoints.has(endpointKey(e.source, e.sourceHandle)) && focus.endpoints.has(endpointKey(e.target, e.targetHandle)));
        (stroke ? bright : dim).push({
          id: e.id,
          className: qa.pending && qa.traversed.has(e.id) ? "qa-traversing" : undefined,
          source: e.source,
          sourceHandle: e.sourceHandle,
          target: e.target,
          targetHandle: e.targetHandle,
          markerEnd: { type: MarkerType.ArrowClosed, color: stroke ?? "var(--fg-muted)", width: 12, height: 12 },
          style: {
            // Thickness says how many imports one line stands for, gently.
            strokeWidth: Math.min(2.5, 0.75 + Math.log2(e.count) / 3),
            stroke,
            opacity: qa.traversed.has(e.id) ? 1 : outOfFocus || (selection && !related) ? 0.15 : 0.65,
          },
        });
      }
      // Bright edges are drawn last so they cross over the dim ones. Order,
      // not zIndex: a raised edge would also draw over the nodes.
      return [...dim, ...bright];
    },
    [view, lit, focus, selection, qa],
  );

  // All nodes remain on the canvas; readability takes precedence over fitting
  // a large repository into one screen. Fit View remains an explicit control.
  const { setViewport, getZoom } = useReactFlow();
  const fitted = useRef(false);
  const lastRefit = useRef(refit);
  const { x: boundsX, y: boundsY, width: boundsWidth, height: boundsHeight } = scopes.size ? boundsOf(scopes) : { x: 0, y: 0, width: 0, height: 0 };
  const selectedId = selection?.kind === "group" ? selection.id : selection?.kind === "file" ? view.endpointOf.get(selection.path)?.object : undefined;
  const hub = view.objects.reduce<(typeof view.objects)[number] | undefined>((best, object) =>
    !best || object.fanIn + object.fanOut > best.fanIn + best.fanOut ? object : best, undefined);
  const anchor = boxes.get(selectedId ?? hub?.id ?? "");
  const anchorX = anchor ? anchor.x + anchor.width / 2 : boundsX + boundsWidth / 2;
  const anchorY = anchor ? anchor.y + anchor.height / 2 : boundsY + boundsHeight / 2;
  useEffect(() => {
    if (!width || !height || !boundsWidth || !boundsHeight) return;
    const first = !fitted.current;
    if (!first && lastRefit.current === refit) return;
    lastRefit.current = refit;
    fitted.current = true;
    const viewport = first
      ? getViewportForBounds({ x: boundsX, y: boundsY, width: boundsWidth, height: boundsHeight }, width, height, INITIAL_READABLE_ZOOM, INITIAL_MAX_ZOOM, FIT_PADDING)
      : { x: 0, y: 0, zoom: getZoom() };
    if (!first || boundsWidth > width || boundsHeight > height) {
      viewport.x = width / 2 - anchorX * viewport.zoom;
      viewport.y = height / 2 - anchorY * viewport.zoom;
    }
    void setViewport(viewport);
  }, [refit, boundsX, boundsY, boundsWidth, boundsHeight, anchorX, anchorY, width, height, getZoom, setViewport]);

  const actions = useMemo(
    () => ({ close: onClose, selectFile: onSelectFile, scroll: onScroll, hover: onHover }),
    [onClose, onSelectFile, onScroll, onHover],
  );
  const selectionValue = useMemo(
    () => ({ selection, highlight: null, hovered, focus, category }),
    [selection, hovered, focus, category],
  );

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-2 text-[11px]">
        <button type="button" onClick={() => { setExpandedSelection(null); onDeselect(); }} className="text-fg underline underline-offset-4">Overview</button>
        <div role="group" aria-label="Dependency direction" className="flex gap-1">
          {([['dependencies', 'Imports'], ['dependents', 'Imported by'], ['both', 'Both']] as const).map(([value, label]) => (
            <button key={value} type="button" disabled={!selection} aria-pressed={direction === value} onClick={() => setDirection(value)}
              className={`rounded border px-2 py-1 disabled:opacity-40 ${direction === value ? 'border-accent text-fg' : 'border-line text-fg-muted'}`}>{label}</button>
          ))}
        </div>
        {selection && <button type="button" aria-pressed={depth === 2} onClick={() => setExpandedSelection(depth === 1 ? selectionKey : null)} className="text-fg underline underline-offset-4">{depth === 1 ? 'Expand to 2 hops' : 'Direct only'}</button>}
        <span role="status" className="basis-full text-fg-muted">{view.objects.length} folders · {view.edges.length} connections{selection ? ` · ${view.relations.length} related file relationships (${depth === 1 ? 'direct' : 'up to 2 hops'})` : ' · click a folder to expand'} · drag to pan</span>
        <span className="text-fg-muted">Dashed boxes: folder boundaries · arrows: imports</span>
      </div>
      <div className="relative min-h-0 flex-1">
    <MapActions.Provider value={actions}>
      <MapQA.Provider value={qa}>
        <MapSelection.Provider value={selectionValue}>
        <ReactFlow
          nodes={nodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          minZoom={MIN_ZOOM}
          maxZoom={MAX_ZOOM}
          // Folded nodes open here. Panels handle their own header and row
          // clicks, which bubble up to this too and are ignored.
          onNodeClick={(_, node) => {
            if (node.type === "folded") onOpen(node.id);
          }}
          onPaneClick={onDeselect}
        ><Controls showInteractive={false} /></ReactFlow>
      </MapSelection.Provider>
        </MapQA.Provider>
    </MapActions.Provider>
      </div>
    </div>
  );
}

function boundsOf(boxes: ReadonlyMap<string, Box>): Box {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes.values()) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
