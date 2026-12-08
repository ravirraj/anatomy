# Graph hierarchy clarification

Approved 2026-12-08. Existing dependency-map expansion and the full connected
overview remain; no directory names or repository-specific exceptions.

## Behavior

- A nested file may fold into an ancestor within its top-level folder, but
  never into the repository root. The root group contains actual root files.
- Top-level directories remain distinct even if there are more than 24.
  The overview's group target is soft where preserving these boundaries needs
  more groups. Every admitted file belongs to exactly one group.
- Cards show repository-relative folder paths. Dashed top-level boundary
  boxes show containment; dependency arrows still represent real imports only.
- All groups remain visible on the canvas. Expansion stays additive, retains
  other open groups and preserves manual zoom. No hierarchy edges are invented.

## Acceptance and verification

Exercise root-only, sparse nested, duplicate folder names and many-root repos;
check exact membership, root honesty, boundary containment, non-overlapping
layout and retained dependency endpoints before/after expansion. Demonstrate
new membership/label regressions fail against the old implementation.

Replay the current stored analysis read-only to verify generic behavior on real
paths. Run focused graph tests, full tests, typecheck, lint and production build.
Record pre-existing fixture line-ending failures without changing snapshots.
The user reviews the rendered graph in the browser; no model request, schema
change, database write, push or merge is part of this subphase.

Planning policy: compact; context depth dependency; verification depth impact;
delegation none. Scope: graph folding, labels, containment layout/rendering,
graph tests and related project documentation.
