# Stage 3C.2 — occurrence allocation experiment

Approved 2026-12-12 from committed Stage 3C.1 `2cb33b6`.
Policy: deep planning / dependency context / impact verification / no delegation.
Reasons: shared source/serving/coverage contracts and an explicit quality stop rule.

Diagnose the saved failed distinct-occurrence experiment before changing policy.
Use a small separate development set and at most three justified alternatives:
independent verified occurrences, channel interleaving, and direct-first allocation.
Retain current k=10 RRF as control; no sweep or label-based ranking. Retain the
committed production policy if no alternative improves quality defensibly without
material exposed regression, cost/coordinate violations or unnecessary DB overhead.

Reuse compatible document vectors and top-40 ranks. Measure initial and final-loop
spans, complete coverage, files/precision, survival/redundancy, exact evidence costs,
DB/model calls and latency. Freeze before acceptance; old 22/70/24 are exposed.
External independently authored acceptance stays pending unless supplied. Provide
an offline unfamiliar-question input path without adding serving templates.

No new infrastructure, dependencies, schema, parser, model, planner, persistent
answer cache or ownership changes. Preserve disabled behavior and every security,
publication, source/citation, budget and cancellation/resource contract. All final
gates and small actual SQL/FP32 acceptance are required. Preserve local settings.
Produce STAGE3C2_IMPLEMENTATION.md and state/roadmap/decision/architecture handoff.
No commit or push.
