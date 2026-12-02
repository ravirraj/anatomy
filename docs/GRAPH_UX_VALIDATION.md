# Graph usability — full-context progressive expansion

Current user clarification (2026-12-02): restore the original full dependency
map. Do not replace it with a card grid or a reduced spanning tree. Clicking
one node must not remove any other node. Expansion is additive and local.

Policy: planning `compact`, context `dependency`, verification `impact`,
delegation `none`; reasons: shared pure graph projection, existing UI selection.

## Current behavior

- Existing React Flow + dagre map shows every folded group and every projected
  parser connection initially (answerLoops: 24 groups / 155 projected edges).
- Clicking a folded group opens only that group using the existing `open` map.
  Other groups stay visible; previously opened groups stay open.
- Selecting a file or changing Imports / Imported by / Both emphasizes genuine
  direct/second-hop relationships. It does not filter out nodes or edges.
- Graph geometry uses the complete view. The later readability clarification
  replaces automatic full-map fitting: initial zoom is at least 1, centred on
  the selected group or highest-connectivity group. Opening a group preserves
  current zoom and pans to it. Selecting a file does not reset the viewport.
  Other groups remain on the canvas and can require panning; Fit View is explicit.
- Closing a group closes only that group. Deselecting preserves open panels.
- Full file counts, search/source reveal, the publication pin and durable
  analysis data remain unchanged. Within-folder links retain the existing
  detail-list representation rather than invented self-loops.

The disconnected grid and maximum-weight spanning-forest overview were rejected
by the user and have been removed. They are historical experiments, not current
accepted behavior. Hide-tests and resizable/collapsible detail panels are deferred.

## Changed graph files

`lib/graph/focus.ts`, `components/map/dependency-map.tsx`,
`components/map/layout.ts`, `components/map/nodes.tsx`,
`scripts/test-graph-focus.ts`, existing `package.json` graph-test wiring.
Tracked project documentation is maintained without replacing earlier Phase 7 work.

## Executable evidence

The clarified regression against the previous filtering implementation failed
10 of 12 checks (2 passed): `%TEMP%/anatomy-progressive-graph-before.log`.
After correction, all 12 pass. They cover complete overview edges/counts,
file/group direction, second-hop emphasis, isolated files, stale selection,
provenance, endpoint collision isolation, retained open panels and local folding.

Real authenticated Windows Docker browser on port 3001:

- All 24 node IDs present and all 24 initially inside the viewport.
- Opened `app`, then `lib/actions`: same 24 node IDs, both panels open,
  every node still inside the viewport. Projected edge counts grow as folder
  endpoints become individual file rows (155 -> 202 -> 273), without invented imports.
- Folded `app`: `lib/actions` stayed open and all 24 nodes remained. Reopened
  `app` successfully. No filter hid unrelated groups.
- Screenshot: `%TEMP%/anatomy-progressive-all-nodes.jpg`.
- The dev container received only the two graph source files as a hot update,
  retaining its warm server. The matching Docker image also builds successfully.
  No Docker configuration or backend validation was changed for this clarification.

The full-fit browser measurements above are historical evidence for retained
nodes, superseded for camera behavior by the sizing pass below. The map does
not display all 1,204 individual files simultaneously.

## Node readability clarification — 2026-12-02

The user clarified that actual cards/text were too small, beyond camera zoom.
Folded cards now have a 220 x 80 minimum, labels/file rows use 14px text,
metadata uses 12px, expanded rows are 28px tall and headers 52px tall.
Layout and rendered dimensions share the same constants. No graph data changes.

Authenticated Windows Docker browser evidence: all 24 node IDs retained;
initial scale 1, folded dimensions 220 x 80 and computed label size 14px.
Opened `lib`, manually zoomed to 1.2, folded/reopened: scale remained 1.2 and
all 24 IDs remained. Screenshot: `%TEMP%/anatomy-readable-node-size.jpg`.
Only the three graph UI files were hot-copied into the existing test container;
matching Docker image build passed without restarting services.

After code changes: `pnpm test`, `pnpm typecheck`, `pnpm lint` all exit 0;
lint retains 56 warnings / 0 errors. `pnpm build` passed with three existing
filesystem-tracing warnings. Focused graph suite: 12/12 pass.
Logs: `%TEMP%/anatomy-node-size-{test,types,lint,build,docker}.log`.
The first refreshed read failed with an access error; a second reload completed
in 92 seconds server-side. Cold-read latency remains unresolved and is separate
from this UI sizing pass. No authorization checks were changed.

Final combined gates and p-limit browser regression are recorded in
[DASHBOARD_LOAD_VALIDATION.md](DASHBOARD_LOAD_VALIDATION.md). The initial
serving-read failures and slow cold loads belong to that separate stabilization
work; they are not hidden by graph tests. No commit, push, merge or deployment.
