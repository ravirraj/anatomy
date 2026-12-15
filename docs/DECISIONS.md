# Decisions ledger

ScopedAnalysisReader Phase 4 test migration & cleanup (2026-12-15):
- Remove `ensureScopedAnalysisReader`/`isScopedAnalysisReader` and consumer `db`/optional `readerArg` parameters from `selectEvidence`, `loadPackagingEvidence`, and `buildConceptIndexForAnalysis`; all retrieval consumers now accept `ScopedAnalysisReader` directly.
- Retain `buildSupabaseScopedAnalysisReader` legacy-unmanaged support inside `createRetrievalSource` only when `backfillDeps.publication` is omitted by legacy unit tests; malformed managed `publication` pointers still fail closed via `assertValidScopedPublication`.

ScopedAnalysisReader Phase 3 consumer migration (2026-12-15):
- Centralize all retrieval consumer reads (`retrieval-discovery.ts`, `retrieval-expansion.ts`, `retrieval-evidence.ts`, `packaging.ts`, `concepts/loader.ts`, `retrieval-loop.ts`, `retrieval.ts`) behind one request-scoped `ScopedAnalysisReader` (`lib/ai/retrieval-source.ts`).
- Keep `ensureScopedAnalysisReader` and optional `readerArg` parameters as temporary Phase 3 compatibility seams for unmigrated unit-test mocks; production `createRetrievalSource` always constructs `ScopedAnalysisReader` directly.
- Propagate `listSymbols` / `listRoutes` query errors rather than swallowing them into `[]` inside `ScopedAnalysisReader` so `buildConceptIndexForAnalysis` fails closed and `snapshot` evicts transient failures, while `discoverSymbolSeeds` / `discoverRouteSeeds` preserve lexical fallback on `.catch(() => [])`.

Hybrid CodeRankEmbed integration & adaptive expansion (2026-12-14):
- Keep CodeRankEmbed weights and Linux inference runtime outside the default Docker image via a dedicated `embedding_runtime_node_modules` volume and bind-mounted `.cache/anatomy-embeddings` (`single-host-shared-lock`).
- Allow `20s`/`25s` local query embedding/discovery timeouts in `lib/embeddings/query.ts` to accommodate ~13–15s Docker ONNX cold start while keeping `4s`/`5s` for API mode.
- Expand served primary implementation windows outward (`sLine--`/`eLine++`) in `selectEvidence` when `1..totalLines` exceeds the `2048`-token envelope alongside packaging, preserving fused ranking and `semanticCore` invariants; bump `RETRIEVAL_VERSION` to `verified-executable-evidence-4`.

Q&A quality and performance recovery (2026-12-13):
- Retain complete executable declarations (<= 160 lines, <= 4800 chars) and query-scored subregions for larger declarations via `resolveQuestionOwnerRegion` (`lib/ai/retrieval-owner.ts`), keeping `resolveExecutableOwner` for existing unit contract.
- Penalize benchmark/example/fixture files in `supportFilePenalty` (`lib/ai/retrieval-windows.ts`) and skip support-file neighbors in `expandCandidates` unless the query explicitly asks for tests/benchmarks.
- Expand fragmented or declaration/semantic-matched primary implementation files (<= 220 lines) to complete source when they fit the rendered evidence envelope (`lib/ai/retrieval-evidence.ts`), evicting lower-priority support windows if needed.
- Never place test/support-only lexical hits into `coverage.verified` (`lib/analysis/qa-request.ts`); bump `PROMPT_VERSION` to `6` and `RETRIEVAL_VERSION` to `verified-executable-evidence-3`.
- Reuse `analyses`, `entry_points`, and `edges` via `readMetadata`, run symbol/route discovery concurrently, and skip redundant `loadPackagingEvidence` on iterative passes.

Real evidence recovery (2026-12-13): use existing indexed parameter ownership plus
verified physical source to retain a bounded implementation prefix (80 lines/2400
characters, complete child boundary where possible). Ambiguity falls back; no
parser/IR/schema/index or R2-policy adoption. Soft breadth cannot demote a stronger
verified owner core behind weaker support. Reserve actual enriched appendices before
admission and share numbered source/header/package costs across the existing caps;
evict by retained priority. Bump the existing retrieval cache identity for this packing
change so the old insufficient answer cannot mask it; no data deletion. Optional appendices may be omitted atomically while a
verified core survives, and that choice persists through symbol reload. Coverage
remains vocabulary-based; do not claim behavioral proof. Its synthesis mapping
requires separate review under section F. [Evidence and tradeoffs](RETRIEVAL_EVIDENCE_RECOVERY.md).

Provider follow-up (2026-12-13): after a configured-model Windows native timeout,
four bounded, individually approved controls establish Flash Lite generation on
host/Docker/native/compatible paths. User separately approved only the local Q&A
model change to gemini-3.5-flash-lite. Keep other task models, R3 budgets, provider
ownership and deadline unchanged. Peak quota warnings do not prove a timeout cause;
successful controls do not establish full-answer quality. Stop probes; authenticated
Q&A is next, without starting Stage 4. [Evidence and scope](RUNTIME_RECOVERY.md).

Runtime recovery (2026-12-13): keep Docker's dedicated `.env.docker.local` explicit;
wire optional R3 target/semantic keys through Compose instead of loading host secrets
into images or adding another configuration system. Recreate only the app for this
recovery; preserve data/runtime volumes. Permit literal 127.0.0.1 only for Next dev
assets; retain auth/API-origin checks. Do not extend the deadline or switch model to
mask the reproduced pre-response stall. Exact provider/intermediary cause is open.
[Runtime evidence](RUNTIME_RECOVERY.md).

Stage R3 (2026-12-13): retain one explicit context/output mechanism and add only
`AI_EVIDENCE_TARGET_TOKENS` for the complete unnumbered package. Separate known
provider capacity from operator assertions and operational reserves; unknown
supported input/output remains unknown. Preserve fallback and absent-target service
reserves. Configured targets use bounded intersections plus actual final prompt
preflight; numbering falls back intact when necessary. Packaging belongs to the
package ledger once, with complete metadata blocks. Version packaging cache policy
and key generation by effective profile/provider/caps, canonicalizing equivalent
configuration. No profile aliases, automatic model migration or R2 adoption.
[Contract, accounting and verification](STAGER3_MODEL_BUDGET_IMPLEMENTATION.md).

Stage R2 (2026-12-13): keep occurrence identity separate from presentation. The
offline primary groups verified declaration context before applying slot/cost caps,
uses one marginal utility/rendered-cost decision and an add-only focused merge.
Do not register it in production: mixed final evidence includes current p-limit
and lexical regressions despite control gains. Retain R1 defaults and the frozen
experiment, with independent acceptance pending. No alternative or tuning sweep.

Original byte spans require original verified content, not normalized line-window
text. Add a source-boundary operation using existing authority checks on every
call, without persistent caching or changes to ordinary window access. A static
call fact does not establish a stored edge row: preserve its own provenance and
explicitly disclose the post-freeze correction of that unselected branch. No RPC,
stream, model/profile or default budget correction is bundled into this stage.
[R2 measurements and limitations](STAGER2_RETRIEVAL_SIMPLIFICATION.md).

Stage R1 (2026-12-13): keep one production retrieval entry point, but separate
query vocabulary/contracts, scoped source access, discovery, expansion, evidence
allocation/enrichment and coverage policy/merge by responsibility. Allocation's
mutable transaction state remains private; do not introduce a giant shared request
context. Preserve lexical/semantic core distinctions, score/fusion ranks and every
existing ordering/threshold/cap. Keep public compatibility exports and one early
cache singleton. Centralize request cache-mode policy without changing identity.

Require exact stable before/after captures and unchanged algorithm AST evidence.
New policy freezes must include extracted modules. Exclude confirmed offline
harness leaks from deployment traces with red/green checks. Preserve the confirmed
final-only fallback note and existing shallow RPC acceptance until separately
approved correctness fixes; no covert validation or streaming changes.
[R1 evidence and remaining debt](STAGER1_ARCHITECTURE_REFACTOR.md).

Stage R0 (2026-12-13): preserve production limits and unknown-model safety.
One offline budget comparison identifies fallback plus long instructions and
framing/numbering margins; conditional packaging double reservation is inactive
in the tested corpus. Additional context recovers some spans, but no complete
Anatomy proof set at 8192. Stop after this comparison. Recommend only a separately
approved explicit validated profile and approximately-2048 package target with
exact final prompt checks; do not infer hosted/local capacity from model names,
adopt large defaults, retune selection or claim generated-answer improvement.
[Measured evidence and provider-documentation limits](STAGER0_CONTEXT_BUDGET_AUDIT.md).

Stage 3D (2026-12-12): freeze production selection, prompts, grammar, budgets,
model configuration and source identities for evaluation; do not optimize against
the exploratory answers. Distinguish actual generation from mocked authorization/
DB/cached-vector transport. User-authorized free-tier sample is capped at twelve
requests and exhausted. Keep hybrid experimental: more filename evidence does not
establish better answers, and valid line citations do not prove claim entailment.
Apply material-unsupported-claim veto separately from the 4/3/2/1 score. Independent
human/authenticated app acceptance remains pending. Stage 4 needs both essential
evidence and source-role/control-flow reasoning, under a new evaluation revision.
[Evidence and limitations](STAGE3D_EVALUATION.md).

Stage 3C.2 (2026-12-12): retain committed `2cb33b6` production selection after
three bounded alternatives fail consistent quality acceptance. Exact occurrence
identity alone passes a component invariant but loses useful context and exhausts
file slots before relevant spans; direct-first cost gains do not excuse the
exposed-24 regression. No additional packing heuristic or RRF sweep. Keep all
security/source/publication checks and caps. Offline diagnostics distinguish
source overlap, complete coverage, relevant labeled-fragment survival and cost;
supplied-question preparation/evaluation checks frozen hashes. Independent
externally authored acceptance stays pending. [Evidence](STAGE3C2_IMPLEMENTATION.md).

Stage 3C.1 (2026-12-12): supersede the Stage 3C k=60 score projection with
development-selected equal RRF k=10, explicit fusion rank and syntax-aware exact
anchors. Keep verified semantic cores separate from symbol-core unions and allocate
them before context. Preserve lexical fallback when the semantic channel is empty.
Rejected development alternatives include breadth bypass, distinct-occurrence
fusion and balanced padding. Freeze ranking before fresh scoring; no tuning from
exposed regressions. The subsequent real-runtime envelope-accounting correction
is disclosed separately from the original full-source hash freeze. Packaging and
enriched appendices share the existing cap, and offline labels/helpers are excluded
from app traces after a confirmed leak. Feature remains disabled by default; provider
ownership/cache/security contracts remain. Partial recovery does not authorize broad
quality promotion. [Evidence, regression and limits](STAGE3C1_IMPLEMENTATION.md).

Stage 3C (2026-12-12): user-authorized optional semantic candidates supersede D1's
blanket prohibition only behind explicit default-disabled activation. Keep one
existing Q&A/planner/retrieval/graph/citation path. Freeze equal RRF k=60 and protect
exact anchors; no held-out tuning or repository-specific rules. Bypass enabled
general answer caches so transient lexical fallback cannot suppress later hybrid
retrieval; preserve factual caches. Keep discovery extents separate from citations.

Use an explicit bounded process query owner, native crash containment and idle/
explicit close. Accepted local app/worker processes share one absolute exclusive
lock; contention falls back and crash residue needs verified manual cleanup.
This is not multi-host/serverless acceptance or a priority scheduler. Load optional
native configuration from an operator-supplied external module to preserve ordinary
traces. Recheck project/provider permission before remote transmission; interactive
HTTP adapters do not retry. Keep the feature disabled and do not promote quality
after the observed Anatomy span failure. [Report](STAGE3C_IMPLEMENTATION.md).

Stage 3B (2026-12-12): use variable-dimension pgvector with exact cosine in the
existing PostgreSQL instance, private normalized tables and full model/input/
preparation identity. Reuse is restricted to one organization/project. Attach
indexes/jobs to the existing sealed publication; do not create another publication
lifecycle. An explicit one-job executor uses existing providers, a database-wide
advisory resource lock, lease fencing, exact file manifests and short transactions.
No inference runs in Next requests or DB transactions. Remote processing needs
operator permission for each project as well as provider configuration.

The trusted worker role has global source SELECT but no table DML; narrow definer
functions enforce writes, and authenticated candidate/status functions enforce
caller/current-publication/source eligibility. Seven-day historical/inactive job
retention and one-day unreferenced-vector grace use bounded explicit maintenance.
Baseline attestation FKs blocked sealed owner deletion: cascade the receipt owner
and defer its historical prior-reference check until the cascade finishes.

Keep configuration/identity reading separate from inference backend construction.
The enqueue import initially traced optional model assets into ordinary pages;
shared metadata-only settings and a trace regression address that confirmed issue.
No production retrieval or query scheduling is introduced. [Report](STAGE3B_IMPLEMENTATION.md).

Stage 3A.3 (2026-12-11): keep exact authoritative chunks and raw document input.
Adopt bounded length scheduling for offline indexing; conservative grouping is
experimental because its unit savings are small. Keep two threads/batch two
balanced, with a measured four-thread/batch-two offline option. Reject dynamic
INT8 for reference/batch instability; no silent model replacement. GPU remains
an explicit benchmark until full retrieval/lifecycle acceptance. Input reuse
is pure and supplied-vector-only; no persistent cache or production retrieval
is introduced. Existing semantic size-budget coverage changes must be included
in future indexing completeness/invalidation. [Evidence](STAGE3A3_IMPLEMENTATION.md).

Stage 3A.2 decision (2026-12-11): user approved official CodeRankEmbed FP32 over
the blocked community INT8 conversion. Use reviewed, hash-pinned source and
safetensors with strict loading; export final hidden-state CLS with no extra
normalization. Query instruction/raw-document and complete model-space identity
remain explicit. A child **process**, rather than a thread, contains native
cancellation faults observed on Windows. Measured memory/throughput favors two
CPU threads/batch two (max four). Keep the 1,024-token operational cap and reject
oversized input. Native dependencies and model setup are opt-in, separate from
the root app install. An unpublished graph requires verified local import;
do not advertise a download URL or silently switch providers/models. Production
lexical/graph retrieval and D1/D2 contracts remain unchanged.
[Measured rationale and remaining acceptance](STAGE3A2_IMPLEMENTATION.md).

Stage 3A decision (2026-12-10): D1's production lexical/graph retrieval remains
unchanged. Optional chunk/embedding foundations exist outside ingestion/Q&A only;
semantic retrieval itself still requires a future stage. Exact raw-byte source
and tenant/publication occurrence identity remain separate from reusable input
and complete model/vector-space identity. No persistent reuse is implemented.
Remote processing requires explicit configuration/authorization and a separate
embedding key. Local model activation requires reviewed pinned artifacts plus
numerical/tokenizer/export validation, not just matching download hashes.
Community mean/L2 versus upstream CLS blocks CodeRankEmbed INT8 activation;
no runtime install, replacement model or speculative local inference is added.
[Evidence and remaining acceptance](STAGE3A_IMPLEMENTATION.md).

Stage 2B clarification (2026-12-10): deterministic recognition is never a
repository-relevance gate. Insufficient retrieval is not evidence of unrelatedness,
and read/provider failures are not no-evidence answers. Early model reuse for a
recognized lookup requires a stable publication-bound fallback reason; transient
failures remain retryable. Final caller checks and canonical-name/source anchors
protect completion without another parser. Global completeness guards stay until
a scoped proof exists. No broad incomplete-answer note follows a failed shortcut.
See [hardening evidence](QA_STAGE2B_HARDENING.md).

Q&A Stage 2 decision (2026-12-10): extend the existing planner with exact,
whole-question forms and resolve only authoritative indexed facts with verified
source. No competing retrieval/planner pipeline or routing model is introduced.
Unsupported lockfile-resolved versions, ambiguity, partial indexes and source
contradictions fall back. Indexed/model sources and answer algorithm versions
participate in cache identity. No generic budget reduction is justified by the
finite evaluation, so ordinary and investigative retrieval stay unchanged.
See [routing evidence](QA_STAGE2_ROUTING.md). D1/D2 remain in force.

Stage 1B cache decision (2026-12-10): supersedes the request-only metadata
restriction below only for managed concept indexes behind fresh authenticated
serving inputs and files/roles. Caller, tenant, sealed freeze identity and
current annotation/input digests gate bounded reuse; publication ID alone is
insufficient. Legacy metadata stays request-local. Early answers have the same
gates plus exact question/configuration identity and final citation/evidence
revalidation. Exact question identity replaces the old evidence-cache casing
fold. D1 deterministic retrieval and D2 fail-closed citations are preserved.
See [Stage 1B evidence](QA_STAGE1B_PERFORMANCE.md).

Stage 1 review clarification (2026-12-10): retrieval metadata reuse is local
to one coverage-loop invocation and its caller-authorized client/analysis/pin.
Failures must never be retained as successful empty metadata. The 45-second
deadline and disabled provider retries apply only to Q&A generation, with caller
cancellation preserved; D1/D2 retrieval and citation guarantees are unchanged.
Fixture portability is enforced at Git checkout, preserving raw-byte integrity
checks and expected results. See [review evidence](STAGE1_QA_REVIEW.md).

The important technical decisions behind Anatomy, with reasons, trade-offs,
and the alternatives that were rejected. Deep background lives in
[project-doc.md](project-doc.md) and [architecture/decisions/](architecture/decisions/);
this ledger is the index an agent reads to avoid silently reopening a
settled question.

Statuses: **Adopted** (in force, evidenced), **Pending** (unresolved — an
agent must not decide these alone), **Historical** (superseded by an adopted
decision).

Recording 2026-11-04; evidence pointers verified against the repository on
that date. Updated 2026-11-06 (Phase 1D closure): D8 (glue-term breadth cap)
and D9 (explicit-anchor stop) added. Updated later on 2026-11-06: P5 and the
1C/1D status rows corrected to the verified committed-and-pushed state
(`7262316`, `e78ee56` at `origin/ravi`). Updated 2026-11-09 (F7 closure):
D7 rewritten from "cache-never-evicted" to the implemented bounded-retention
policy (90-day eligibility, 25,000-row org pruning target, service-role
pruning once per successful analysis completion). Updated 2026-11-09
(F5 closure): D10 added — the `contextText` bare-path rescue removed from
citation verification. Updated 2026-11-09 (F8 closure): D11 added — the
explain tasks' legacy Set tier verifies whole-file paths only and rejects
line-bound citations. Updated 2026-11-14 (Phase 5 closure): D12 (canonical
IR as in-process normalization contract; existing tables are the persistence
source of truth) and D13 (one shared retrieval/graph/QA engine; registry
admission is the Phase 6 prerequisite) added from the 5.4/5.5 audits;
pending P8 (adapter-to-persistence seam) and P9 (parsing technology for
non-JS/TS adapters) opened. Updated 2026-11-15 (Phase 6 hardening): D13's
admission-gate status recorded — the registry-derived predicate now feeds
all three gates (implemented, uncommitted).

---

## Adopted

### D1. Default retrieval is lexical/graph; optional Stage 3C semantic candidates
- **Code:** `lib/ai/retrieval.ts`, `lib/ai/planner.ts`, `lib/ai/coverage.ts`,
  `lib/ai/retrieval-loop.ts`.
- **Reason:** the retrieval path must be reproducible, inspectable and
  cheap; the model only ever writes prose over evidence already selected by
  deterministic code.
- **Trade-off / original rejected alternative:** no semantic/embedding retrieval —
  recorded in [coverage-audit.md](coverage-audit.md) §6: phase 3 of that plan
  stays lexical/symbol/path/role. Cost: recall is bounded by vocabulary
  matching (e.g. the `authorize`/`authorization` prefix leak).
  Stage 3C above supersedes the absolute embedding prohibition. Disabled mode
  remains the original path; no LLM planner or semantic answerability gate is added.

### D2. Every citation is hash-bound and fail-closed
- **Code:** `lib/ai/citations.ts`; enforced in `lib/ai/tasks.ts`
  (`answerQuestion` verifies on cache hit and before cache write).
- **Reason:** the product's core promise — answers cite lines that exist in
  the analysed commit. A `CitationError` blocks serving and caching.
- **Trade-off:** strictness occasionally rejects defensible phrasings; that
  is preferred over the risk of showing invented evidence. Never weaken this
  check.

### D3. Convention owns roles; the model may only label non-routable leftovers
- **Code:** `lib/roles.ts` (`ROLES`, `MODEL_ROLES` — 7 model roles, none
  routable); enforced at storage time (`source = 'model'` never overwrites).
- **Reason:** roles decide routable surfaces and entry points; a model must
  never decide structure.
- **Rejected alternative:** letting the model classify all roles
  ([TODO.md](../TODO.md) §3.1 records the decision trail).

### D4. Source content is stored content-addressed in Postgres
- **Design:** [ADR-0001](architecture/decisions/0001-source-content-storage.md)
  and [file-content-storage.md](architecture/file-content-storage.md);
  implementation notes in
  [content-pipeline-integration.md](architecture/content-pipeline-integration.md)
  (ADR Phase 2 implemented on `ravi`).
- **Reason:** the answer path must not borrow source back from GitHub.
- **Trade-off:** payload rows ≤ 1 MB in Postgres; large-file/object-storage
  handling remains a pending question (P2 below).

### D5. The coverage loop is append-only, with atomic bounded replacement
- **Code:** `lib/ai/retrieval-loop.ts`; introduced in the coverage-driven
  plan, rebuilt atomically in Phase 1B (commit `c1ac975`).
- **Reason:** iterative passes must never duplicate evidence, pad with weak
  windows, or displace stronger direct evidence; every package reports its
  served character cost.
- **Trade-off:** replacement needs explicit margins and protections, which
  makes the merge code subtle — the extensive §2/§4/§5 assertions in
  `scripts/test-retrieval-loop.ts` are the price of that subtlety.

### D6. Retrieval must match the parser's role taxonomy, legacy values included
- **Code (Phase 1C, committed at `7262316`):** `ROLE_HINTS` one conservative
  entry per producible role; `FRONTEND_ROLES` decay; entry seeding recognises
  modern routable roles; `CATEGORY_AFFILIATION` and `CATEGORY_QUERY_WORDS`
  aligned, adaptive categories are raw role ids.
- **Reason:** missed role hints silently starve whole architectural layers
  (repositories, endpoints, guards) out of the evidence package.
- **Trade-off:** every hint is a recall/precision bet; words kept
  conservative, one hint per role to avoid double seeding; legacy role
  values (`route`, `frontend`, `cli`, legacy `store`) kept for stored
  analyses under the old taxonomy.
- **Deferred:** F5 planner `guards` category — planner semantics out of that
  subphase's scope.

### D7. One AI client, pinned models, bounded answer retention (F7)
- **Code:** `lib/ai/client.ts` (single wrapped client), pinned profiles in
  `lib/ai/budget.ts`. Retention (F7, approved 2026-11-09): every `ai_cache`
  row carries `expires_at` (default `now() + 90 days`), pruning lives in
  `prune_ai_cache` (`supabase/migrations/20261109000000_ai_cache_retention.sql`),
  is invoked through `garbageCollectExpiredAnswers` (`lib/content/gc.ts`) and
  wired into the analysis lifecycle via `pruneRetiredAnswers`
  (`lib/pipeline/run.ts`). Full lifecycle: [architecture.md](architecture.md)
  §11.6. Supersedes the earlier "cache never evicted (until challenged)"
  stance — this is the challenge.
- **Retention policy:** 90-day expiration eligibility, a 25,000-row
  per-organization pruning target, 500-row deletion batches, a 5,000-row
  maximum per invocation, and service-role-only pruning.
- **What retention is not:** `expires_at` is *cleanup eligibility*, never
  answer validity. An expired row is storage to reclaim; an unexpired row is
  not evidence of correctness. Verification remains mandatory on every hit
  — a cached answer is never served without re-verifying its citations
  against the current evidence (D2), so retention changes nothing about what
  a cache hit can claim.
- **The cap is a pruning target, not a hard bound:** ordinary cache inserts
  never take the prune lock and are never rejected for exceeding the cap;
  an organization pushed past 25,000 rows converges on the next pruning
  invocation. Verified live against the local database (an insert completed
  in 85 ms while a prune lock was held for 6 s).
- **No scheduler:** pruning happens exactly once per successful analysis
  completion (inside `after()` in the app, awaited in the CLI), bounded by
  the deletion budget; there are no background workers and no retries
  between completions — an organization over budget is trimmed further by
  subsequent completions.
- **Deployment status:** migration applied and catalog-verified against the
  **local** Supabase only; the linked remote project has not received it
  yet.
- **Trade-off:** eviction can cost one regeneration (the cache is a
  performance layer, never a correctness one); rows rendered stale by
  `PROMPT_VERSION`/model changes still occupy storage for up to 90 days
  because their keys can never match again — accepted, bounded waste.

### D8. Glue terms are dropped from concept clustering once the repository is
big enough to distinguish noise from a real concept (Phase 1D, V7a)
- **Code:** `lib/ai/concepts/discovery.ts` — `MAX_TERM_FILE_FRACTION = 0.4`
  with a `GLUE_TERM_MIN_FILES = 4` small-repository floor, applied as a
  pre-clustering Step 2b in `buildConceptIndex`.
- **Reason:** a term spread over more than 40% of the indexed files co-occurs
  with almost everything and unions unrelated domains into one
  franken-cluster whose category list spans many roles (audit §7.1). In the
  `two-framework-monorepo` fixture the structural term `packages` produced a
  repo-wide concept that pulled controller/service files into answer packages
  for manifest questions (QA-07's loop-mode precision dilution).
- **Trade-off / rejected alternative:** isolating glue terms instead of
  dropping them was rejected — an isolated glue term still owns a concept
  row and still matches question tokens, so QA-07's noise survived. Drop
  also removes the term from `termToConcepts`, which is the intended effect.
  Demonstrated pre/post-fix: pre-fix the clustering union produced a single
  `packages` concept swallowing `data`/`auth`/`billing`/`web`, with the real
  domains invisible as separate concepts; post-fix each domain forms exactly.
- **Floor:** below 4 files a whole-span term is likely the repository's one
  real domain concept ("telemetry" spanning its only three files), so the
  cap does not apply; regression-tested in `scripts/test-concepts.ts` §6 and
  `scripts/test-retrieval-loop.ts` §14.

### D9. An explicitly-named file is the question's scope: no speculative
coverage-loop drills once it is served (Phase 1D, V10)
- **Code:** `lib/ai/retrieval-loop.ts` — when pass 0 already served a window
  whose reason starts with `file explicitly named in query`, the loop stops
  with `stoppedBecause: "explicit-anchor"`; leftover missing categories stay
  honestly unknown in the coverage block and nothing new enters the package.
- **Reason:** even after D8 the golden QA-07 case still degraded (10.3%
  loop-mode precision vs the frozen single-pass baseline 44.4%): the loop's
  self-named oov token (`package`) and adaptive glossary category pairs
  pulled monorepo source files into a manifest question. A question that
  names its file outright carries its own scope; every speculative drill
  only matches broad path or glossary noise.
- **Trade-off / rejected alternatives:** suppressing only self-named pairs
  left adaptive drills adding the same monorepo files (10.3%, still worse
  than the approved 11.8% WARN floor); extending the stop rule to all pairs
  restored the frozen baseline exactly (14 PASS / 1 WARN). A rule keyed on
  missing-category type instead of the anchor was rejected as over-clever
  and un-auditable. This supersedes the earlier approved QA-07 WARN
  trade-off (see PROJECT_STATE §Phase 1D): QA-07 is PASS again in both
  modes, and the rule is strictly narrower than "never drill".

### D10. Only served evidence grounds a bare citation — textual mention is never evidence (Phase 2, F5)
- **Code (2026-11-09):** `lib/ai/citations.ts` — the bare-path branch of
  `verifyCitations` no longer accepts a citation because its path string
  appears verbatim anywhere in `contextText`; the `CitationOptions.contextText`
  option and the `verifyCitationsEvidence` text-forwarding parameter were
  removed. A bare path is grounded only by (a) membership in the structured
  served-evidence map (`allowedEvidence`) or (b) the manifest gate
  (`isManifestFileGrounded`: tracked, `stored`, `rendered`, current analysis —
  expanded nowhere).
- **Reason:** the audit (phase-2-audit.md F5, confirmed by an end-to-end
  reproduction at `3e6c7ff`) showed the rescue accepted citations to a real
  but unretrieved file whose name appeared as a string literal or comment in
  served text — even to a *nonexistent* planned-path mention. A mention can
  be committed by any repository text; only retrieval membership proves the
  file's content was served. This is D2's fail-closed rule applied without
  exception: quoting evidence text is not serving the file.
- **Trade-off (deliberately accepted, not silent):** downstream config names
  that live outside the parser's tracked manifest universe (e.g.
  `lithos.json` quoted inside served source) are no longer citable in
  code-span/path form; the mention remains discussable in ordinary prose
  (which is not a citation shape). Supporting such names citably would
  require the parser to track and render them as manifest evidence — a
  separate, unscheduled scope. Cached answers that passed only through the
  rescue self-heal: hit-path verification now rejects, the entry is deleted
  and regenerated once, before serving.
- **Regression coverage:** `scripts/test-citations.ts` ("F5 (Phase 2)"
  section — comment/string-literal/markdown/prose/packaging-shape mentions and
  nonexistent mentions rejected, window bounds unchanged),
  `scripts/test-citation-context-integration.ts` (prompt still embeds
  `contextText` verbatim as *generation* input, while verification consults
  only structure; cache invalidation of rescue-shaped entries),
  `scripts/test-qa.ts` (answer-seam: refusal + no caching, single
  regeneration, citations leaking no unserved path).

### D11. Explain tasks verify whole-file paths; line-bound citations are not verifiable there (Phase 2, F8)

- **Code (2026-11-09):** `lib/ai/citations.ts` — inside
  `verifyCitations`'s line-bound branch, after path matching, the legacy Set
  tier (`isLegacySet`: a plain `Set` with no options — `explainFile` and
  `explainFolder`) rejects every line-cited token (`path#L10-L25`, `path:2-2`,
  single-line `path#L10`) with an `Unverifiable line citation` failure detail,
  instead of silently skipping the evidence-map range checks
  (`start ≥ 1`, `start ≤ end`, `end ≤ lines`, window containment) that only a
  `Map` of `FileEvidence` can run. `lib/ai/tasks.ts`'s `verifyCitationsBody`
  now throws the `CitationError` with its details, so explain refusals reach
  the UI explainable.
- **Two-tier contract (why bare naming is safe, line claims are not):** a
  bare path citation in an explain task names a file whose path and structural
  metadata (role, exports, import/importer edges, folder membership, boundary
  endpoints) were explicitly supplied by parser-resolved input, and the
  prompts sanction exactly those names (`HONESTY`: every repository path in
  full, in backticks; no line references are ever requested). A line-bound
  citation claims specific source evidence, and explain tasks never serve
  line-addressable evidence: the file source is sent unnumbered (and capped at
  `MAX_SOURCE_CHARS`), and the folder message carries no source at all. Any
  line number in an explanation is therefore founded on nothing. Pre-fix, the
  legacy branch accepted those tokens unchecked — verified reproduction: an
  answer citing `path#L1-L9999`, an inverted `#L40-L1`, a zero-start
  `#L0-L1` or a beyond-EOF `#L777` passed verification, was written to the
  cache and re-served on every hit. Now such an answer is refused at write
  time, and a previously poisoned entry fails closed on its next hit.
- **Q&A unchanged:** the Map tier keeps all of its bounds, file-length and
  union-window checks verbatim; `isLegacySet` still governs directory-span
  candidate extraction; the manifest gate is untouched.
- **Trade-off (deliberate):** cached explanations containing line citations —
  rare, since prompts never request that shape — now refuse on their next hit
  and are not healed by the task (explain tasks have no delete-and-regenerate
  seam; F7 retention bounds the pollution window). Explanations gain no line
  precision from this change; the whole-path contract stands unweakened.
- **Regression coverage:** `scripts/test-citations.ts` ("F8 (Phase 2)"
  section: bare target/neighbour/folder-member and directory-span acceptance
  preserved, five line-citation shapes rejected, foreign paths unchanged,
  single-line Map-tier bounds regression) and a rewritten legacy-line case
  asserting the previously accepted `#L10-L25` token now rejects;
  `scripts/test-citation-context-integration.ts` ("Phase 2, F8" block: fresh
  line-cited explanation refused before caching via the intercepted
  OpenAI-compatible transport, whole-path fresh control served and cached,
  poisoned explain-file and explain-folder hits refused with the detail and
  no healing, whole-path cached control serving unchanged).

### D12. The canonical IR is an in-process normalization contract; existing database tables are the persistence source of truth (Phase 5, 5.4 audit)

- **Code (2026-11-14):** `lib/ir/` (`IR_VERSION` 1 — `types.ts`, the
  round-trip contract in `contract.ts`, projection in `convert.ts`,
  registry in `languages.ts`). The IR is consumed in-process; it is **not**
  a second storage format. The production ingestion path persists the
  parser's `ParseResult` (schema v7) through `storeResult`
  (`lib/pipeline/store.ts`); `toIr()` is currently called nowhere in
  production.
- **Decision (from the 5.4 read-only audit, adopted at Phase 5 closure):**
  no persistence-interface abstraction (Option C — rejected as indirection
  with no demonstrated need), and no IR→storage projection layer now
  (Option B — deferred to the first Phase 6 adapter batch, where a real
  consumer justifies it). Language-native semantics belong in
  `IrSymbol.extensions` and additive `DECLARATION_KINDS`/`RELATIONSHIP_KINDS`
  entries, never in new tables or new engines.
- **Why:** the audit traced the actual persistence path and found the
  existing tables + `storeResult` already carry everything retrieval,
  packaging, citations and the map consume. Introducing a second persistence
  path before a second language exists would be speculative structure —
  the same failure mode the project records against elsewhere.
- **Consequences for Phase 6:** schema changes are conditional on actual
  adapter requirements (the two traced candidates: the `symbols.kind` CHECK
  in `20261025000000_symbols.sql:12` and the conditional
  `manifests.ecosystem` CHECK in `20261103000000_repo_metadata.sql:29-31`).
  A Python adapter mapping onto the existing kind vocabulary needs **no**
  migration. The seam question itself is pending (P8).

### D13. One shared retrieval, graph and Q&A engine for all languages; registry-aware admission is the Phase 6 prerequisite (Phase 5, 5.5 audit)

- **Code (2026-11-14, audited):** `lib/ai/retrieval.ts`,
  `lib/ai/retrieval-loop.ts`, `lib/ai/coverage.ts`, `lib/ai/packaging.ts`,
  `lib/ai/citations.ts`, `lib/ai/concepts/`, `lib/graph/*`.
- **Decision (from the 5.5 read-only audit, adopted at Phase 5 closure):**
  the existing engines stay the only engines. Symbol matching scores on
  names, identifier subtokens and dotted qualification — never on the
  nine-value TS `kind` vocabulary (display only), so unknown declaration
  kinds participate without misclassification. Graph expansion is driven by
  the stored `edges` table and is edge-kind-agnostic beyond call/import
  scoring. Coverage, packaging vocabulary (cargo/golang/python/pip/poetry
  already present), citation extensions (py/go/rs/java/c/cpp already in
  `CODE_EXTENSIONS`) and budget estimation are language-neutral.
  `lib/graph/*` is the browser map's in-memory projection over
  `ParsedFile`/`Edge` — not a traversal engine — so there is exactly one
  graph engine. No per-language retrieval engine, second graph, or
  per-language prompt is built; language-specific semantics live in
  adapters, and relationships that cannot be resolved honestly stay
  unresolved rather than flattened into misleading common edges.
- **Why:** the audit traced the full pipeline stage by stage and found the
  only JS/TS coupling is (a) three hardcoded extension gates and (b) a
  JS-only *derived-hint* tier (Stage 3.5 / `RESOLVE_EXTENSIONS`) that
  degrades gracefully to nothing for other languages. Fixing (a) with one
  registry-aware predicate unlocks every language at once; (b) is honest by
  construction.
- **The three admission gates (verified Phase 6 prerequisites, unchanged by
  the audit):** `lib/parser/walk.ts` (`CODE_EXTENSIONS` / `isCodeFile`),
  `lib/analysis/load.ts:98` (parsed-file reconstruction feeding
  `validateParseResult`), and `lib/ai/retrieval.ts` Stage 1 (line 967).
  Until they are registry-aware, only manifests of other languages are
  stored — and manifests-only is exactly what the golden dataset's
  capability matrix (QA-09/QA-15/QA-16) measures today.
- **Implementation status (2026-11-15, verified but uncommitted):** the
  audit's prediction held — one registry-aware predicate unlocked all three
  gates at once. `isCodeFile` is now derived from the registry's supported
  set, and `load.ts:98` and retrieval Stage 1 read that same predicate;
  the remaining hand-maintained extension lists (walker declarable set,
  citation path classification and resolution suffixes, retrieval specifier
  candidates, Express mount resolution) were likewise derived from the
  registry with historical precedence preserved. Registry admission remains
  support-only: recognised-but-unsupported languages stay declarable and
  honest ("not indexed"), never parsed.

### D14. Tree-sitter WASM foundation for future language adapters (P9)

- **Status:** adopted by explicit Batch 3 user approval, 2026-11-15;
  implementation verified and uncommitted. P8 remains unresolved.
- **Code:** `lib/parser/tree-sitter/`, `next.config.ts`, `pnpm-lock.yaml`.
- **Selection:** exact `web-tree-sitter@0.27.2`, lockfile SHA-512 integrity,
  nine P9.1 official release WASM artifacts with manifest SHA-256, ABI and
  MIT provenance. Rust uses the reviewed official ABI-15 asset. No native
  bindings, floating versions, fallback grammars or automatic substitutions.
- **Boundary:** explicit asynchronous `prepare`, synchronous parsing under
  exclusive analysis ownership, borrowed read-only syntax, facts extracted
  before tree deletion. Dispatch still receives neutral facts, never a
  runtime parser/tree. Existing JS/TS stays on ts-morph.
- **Trade-offs:** module-lifetime bounded caches and cooperative deadlines;
  parser/tree release is not proof of allocator/RSS reclamation. A future
  worker host must enforce one parsing worker per process and choose its
  watchdog policy. No global 512 MiB cap is adopted. Relocated source-worker
  packaging is verified on Node 24; lower Node versions are not validated.
- **Scope:** foundation only; no new admitted languages, adapter semantics,
  persistence model, schema/version change, IR-first ingestion or deployment.
  Native bindings avoid some WASM overhead but add native packaging and
  Windows toolchain maintenance; they were not selected for this batch.
- **Evidence:** [PROJECT_STATE.md](PROJECT_STATE.md) §3 Batch 3.

### D15. Semantic persistence architecture and pure storage profile

- **Approval:** Batch 4B.4 architecture explicitly approved by the Batch
  4B.5.1 request. This supersedes D12's restriction on dedicated semantic
  tables for the approved rich semantic model; D12's in-process IR and D13's
  shared graph/retrieval/Q&A direction remain intact.
- **Design:** normalized SemanticFactsV1 records scoped by organization,
  analysis and publication; deterministic semantic IDs remain unchanged.
  Existing files/symbols/edges remain compatibility records. Fenced chunk
  writes, freeze/read-back validation and one atomic seal are future database
  work, not implemented by the pure codec.
- **MVP availability:** keep one analysis per repository. Replacement can
  make the old result unavailable. Existing compatibility uniqueness does not
  support concurrent staged versions; later schema/guards must enforce the
  single-replacement-set strategy explicitly. **Superseded by the explicit
  4B.5.2 amendment:** multiple publication attempts may coexist. Keep one
  analysis per project and expose only its active sealed publication. A checked
  non-null publication key (reserved zero UUID for legacy NULL) supports
  uniqueness and null-safe composite child ownership. File roles derive scope
  from their sole file parent rather than duplicating publication ownership.
- **4B.5.1 implementation:** canonical J string tokens and M metadata text,
  explicit optional presence and approved numeric signed-zero restoration.
  Operational counters reject -0. A compatibility supplement retains lost
  fields/layout (including original dependency projects) without duplicating
  the full ParseResult. Transient candidates
  require rejection or explicit projection with an exclusion report.
- **Boundary:** storage-profile records are pure value round-trip proofs and
  a relational mapping specification, not SQL/RPC payloads. No migration,
  generated DB type, writer, loader, parser, language adapter or version change.
- **Evidence:** PROJECT_STATE Batch 4B.5.1 checkpoint; 41 codec checks and 33
  profile checks, with existing fixture and contract regressions.
- **4B.5.2:** additive migrations and 79 isolated database checks implement the
  physical foundation, not publication orchestration. Existing path uniqueness
  becomes separate NULL-legacy and managed indexes; typed composite FKs use
  the checked publication key. Parent-only file roles retain their existing
  key. No historical UPDATE/backfill is used. New scalar residuals and coverage
  marker metadata preserve codec information without duplicating ParseResult;
  path/position guards mirror the TypeScript contract, including its exact
  Unicode treatment. All ordinary managed reads require active/sealed scope.
- **Boundary:** self cycles reject locally; longer owner/container cycles,
  graph completeness, canonical encodings and evidence correctness remain
  validation/sealing invariants. The 4B.5.2 service-role DML grants alone were
  not worker fencing; 4B.5.3 adds the explicit RPC/guard layer below.
- **4B.5.3:** approved RPC/write-protection migration plus bigint compatibility
  measurements and publication-scoped projects/coverage text. Analysis locks
  fence claims, bounded chunk transactions and terminal failure/cancellation.
  A dependency-ordered multi-table stream uses the existing files receipt
  namespace; per-collection counts are separate. Identical retries are safe;
  conflicting retries fail. Service direct DML is revoked for normalized and
  control records; compatibility guards protect managed analyses.
- **Boundary:** inserted rows remain staging. No production semantic producer,
  freeze/read-back validation, seal, completion or semantic loading is added.
  Transport/planner bounds are provisional safety limits, not capacity claims.
- **4B.5.4B:** Option B reserves the active pointer for serving and uses a private
  candidate pointer for writes. Request UUIDs make creation recoverable.
  Completed legacy or sealed results remain readable while candidates run.
  Freeze compares the installed ordered descriptors and counts for all 43
  physical tables before recording an immutable commitment.
- **4B.5.4C:** bounded physical reconstruction reuses the writer catalog,
  codecs and validation contract. Every table is compared after relowering.
  Frozen verification uses the writer’s ordered canonical envelope digest
  and descriptor list. Optional trusted revision-bound bytes strengthen
  coordinate checks when available.
- **4B.5.4D:** an independently provisioned PostgreSQL login inherits the
  dedicated validator role. The writer and PostgREST authenticator have no
  membership. SQL verifies immutable attestation evidence and the actual
  receipt sequence before atomically completing the analysis and switching
  serving. Sealed publications remain available until cutover commits.
- **4B.5.5A and 4B.5.5B.1:** model classifications belong in a separate
  publication-scoped application table. The Node PostgreSQL connection uses
  an isolated credential with a server-only fixed probe. The production
  connection endpoint and credential provisioning remain rollout decisions.
- **4B.5.5B:** model roles use an exact file/publication foreign key and
  serving-member reads. The dedicated writer can execute one insert-once
  operation owned by a separate non-login executor. It locks the analysis
  before checking the serving publication and returns the committed winner.
- **4B.5.5C.1:** bounded serving reads use authenticated SECURITY INVOKER
  RPCs under existing RLS. PostgreSQL returns the original commitment
  preimage and deterministic catalog-scoped keyset pages.
- **4B.5.5C:** the application loader uses caller-authorized serving reads,
  the existing publication validator and the v7 compatibility projection.
  Model roles remain a separate application projection. A final serving
  recheck gates the combined result. A null pointer selects the legacy path.
- **4B.5.5D:** explanations use exact serving file annotations and the same
  classification workflow. The dedicated writer's stored winner supplies
  the explanation role. Serving rechecks reject stale work and historical
  analyses retain their legacy role path.
- **Next approval:** end-to-end producer and rollout work.

### D16. Large compatibility metadata remains in the managed publication

- **Scope:** approved Phase 7 Batch 7A, implemented uncommitted.
- **Decision:** use publication-owned 64 KiB decoded Brotli frames with exact
  ordinals, bounded output, total byte count and SHA-256 commitment. Reconstruct
  the original durable v7 before validation. Large property-order layouts use
  a dictionary plus exact path overrides; legacy headers replan unchanged.
- **Security:** the existing writer, freeze fence, independent validator,
  attestation and atomic seal remain authoritative. Oversized display coverage
  uses a summary bound to the full coverage digest; full coverage stays durable.
  Read-back commits every normalized physical row to its canonical SHA-256
  digest before releasing row graphs and replanning. Every replanned row must
  match, as must the complete envelope and plan. Resource caps are unchanged.
- **Process accounting:** retained publication graphs and indexes are charged
  in both serving and independent validation. The absolute 256 MiB process
  heap guard is enabled by the dedicated validator entry point. A shared
  Next.js process cannot attribute unrelated framework/GC heap to one read;
  doing so rejected a 41–49 MB publication reservation on a 472–525 MB
  framework heap. Its per-publication budgets still apply. Role reads use a
  file-id-parameterized lateral lookup after a real EXPLAIN reproduced a
  5.8-second page; the same RLS policies remain in force.
- **Dedicated runtime (2026-11-29):** a real browser replacement failed closed
  at 402,651,320 observed heap bytes while estimated retained memory remained
  230,414,134 bytes. Node's host-sized default heap limit was 2,348,810,240
  bytes, far above the existing 268,435,456-byte validator cap. The child now
  uses 192 MiB old space and 8 MiB semi-space, derived from that unchanged cap,
  so collection happens within the budget. The absolute guard, admission
  reservations and 120-second deadline remain enabled. This is stricter process
  sizing, not a raised validation limit. See the
  [Node CLI memory options](https://nodejs.org/api/cli.html#--max-old-space-sizesize-in-mib).
  Runtime allocation/retention and real DB lifecycle regressions pass. Pinned
  backend attempt 11 independently sealed with 147,407,088 observed heap bytes
  and 92,720 ms read-back. Final browser attempt 6 also sealed and automatically
  refreshed; new-publication Gemini Q&A and source citations pass.
- **Evidence:** pinned backend ingestion completed in 176.35 seconds; final
  browser read-back took 93.70 seconds with 145,819,944 observed heap bytes.
  Fragment corruption, retry, rollback and real failed-replacement recovery
  pass. The measured target is verified; broader size support is not claimed.

### D17. Envelope components have independent structural admission budgets

- **Scope:** approved Phase 7 Batch 7B; verified on the pinned target.
- **Measurement:** answerLoops base uses 485,673 safety nodes. Full facts use
  796,821; counting both against one 500,000-node allowance retained only one
  file and 24 declarations. Envelope overhead itself is six nodes when absent.
- **Decision:** keep the 500,000-node cap for each existing component, with
  the same shared 24 MiB byte and 64-level depth limits. This changes the
  aggregate node-work bound to at most 1,000,003, explicitly, rather than
  silently raising the generic JSON or standalone SemanticFacts limits.
  Specialized envelope serialization keeps identical canonical bytes and
  digests. The preliminary JSON scanner is bounded by that aggregate, then
  each component is admitted separately. Physical publication caps still apply.
- **Alternatives evaluated:** dropping v7 coverage loses exact compatibility;
  changing SemanticFacts to opaque compressed strings changes the public v1
  contract; increasing every generic JSON cap broadens unrelated attack
  surfaces. Component accounting avoids these changes and retains deterministic
  whole-file selection and full small-repository output.
- **Status:** focused tests verify unchanged canonical bytes, round trips,
  component and shared byte rejections, and executable-value rejection.
  Pinned managed publication passes with 301/1,204 selected file units and
  4,588/17,533 declarations (279 files have declaration sites); 903 units and
  12,945 declarations are omitted. Separate actual browser/model acceptance
  also passes on the pinned target; backend sealing alone never establishes it.

Graph clarification (2026-12-02): the user rejected both the grid and reduced
spanning-tree/focused view. Restore the complete original projected graph.
Expansion uses the existing additive `open` map; selecting a branch only
emphasizes relationships and never removes other nodes or open panels.
The later sizing clarification replaces automatic full fit: larger cards and
14px labels, initial zoom at least 1, preserved zoom when opening groups.
All nodes remain in the graph; offscreen groups require panning. Fit View stays
an explicit overview control.
This replaces the earlier overview decision. No invented edges or new graph engine.
Evidence and remaining verification: [GRAPH_UX_VALIDATION.md](GRAPH_UX_VALIDATION.md).

Serving stabilization (2026-12-02): measured keyset indexes and correlated-scope
statistics retain existing SQL/RLS. Transport batching wraps the unchanged
16-row RPC with a smaller 512 KiB aggregate cap; queued memory shares existing
validation limits. A legal oversized page falls back individually, then batching
resumes. Dashboard/Q&A may reuse only previously physically validated immutable
DTOs, keyed by the full authenticated snapshot, with fresh access/annotations
and final serving fences on every response. Source/citation verification remains
live. Cache limits and unresolved cold-read latency are explicit in
[DASHBOARD_LOAD_VALIDATION.md](DASHBOARD_LOAD_VALIDATION.md).

Development startup clarification (2026-12-02): automatically apply pending
local migrations through the existing Supabase CLI before launching the dev
app. Validate native local API identity; never target a linked/hosted database
automatically. Docker startup runs the existing bootstrap each invocation,
with the app stopped during migrations and no Docker socket added to the app.
Hosted development still starts without automatic migration. No reset/repair.
See [DEV_STARTUP_MIGRATIONS.md](DEV_STARTUP_MIGRATIONS.md).

### D18. Live Q&A exposes bounded activity and provisional text; verification remains final

Adopted 2026-12-08, user-approved full feature on `feature/qa-live-progress`.
A POST/NDJSON route reuses the question service and ordinary authenticated RLS
clients. One request carries real retrieval activity, content deltas and a final
result; no polling jobs, new persistence or dependencies. Drafts are plain text,
labelled pending verification, and never activate citation links. The same
publication/evidence checks gate final results and cache writes. Missing stream
termination, truncation, invalid citations and cancellation refuse the draft.
Cache hits return directly. Indexed expansion events animate only exact real
edges after projection; independently retrieved nodes do not imply a traversal.
Bound request/frame/queue/draft sizes; respect reduced-motion preferences.
See [spec](specs/qa-live-progress.md). Browser acceptance remains pending.

## Pending (unresolved — do not decide unilaterally)

Graph hierarchy clarification (2026-12-08, explicitly approved): preserve real
top-level directory boundaries generically, without hardcoding names. Sparse
files may fold within a boundary but never into a fictitious repository-root
group. The 24-group target yields to the minimum number of real boundaries.
Show full folder paths and dashed containment wrappers; wrappers have no import
handles and introduce no graph edges. Existing full-context expansion/emphasis
and manual-zoom behavior remain. This supersedes only the earlier root-folding
and abbreviated folder-label policy, not the rejection of filtered/tree views.
Specification: [graph-hierarchy.md](specs/graph-hierarchy.md).

| # | Decision | Where it is discussed |
|---|---|---|
| P1 | **Test framework adoption** — the suites are plain scripts with no runner. | [TODO.md](../TODO.md) §2.1 (needs verification) |
| P2 | **Non-literal import specifiers** — how computed/template specifiers are classified. | [TODO.md](../TODO.md) §2.3 |
| P3 | **Licence** — the repository is not licensed for reuse yet. | [TODO.md](../TODO.md) §2.9 |
| P4 | **Object storage swap** for content payloads (and large-file handling). | [file-content-storage.md](architecture/file-content-storage.md), ADR-0001 |
| P5 | **Phase 1D scope and follow-on answer-quality questions** — Phase 1D is implemented and verified 2026-11-06 (batches B, E, C, A, D, G, F), committed and pushed (`e78ee56` at `origin/ravi`; approval for that commit/push was recorded at closure). Open follow-ups: whether to schedule a fresh full answer-quality run (the scorer's fact gaps were fixed after the first baseline run), and a QA-07 retry to replace its final state (the original run's FAIL was pure provider 429 quota exhaustion). | [PROJECT_STATE.md](PROJECT_STATE.md), [phase-1d-qa-audit.md](phase-1d-qa-audit.md) |
| P6 | **Where the pipeline runs** for large repositories. | [architecture.md](architecture.md) §10.3 |
| P7 | **Prompt-injection defence design** for retrieved repository content. | [ROADMAP.md](ROADMAP.md) Phase 2 |
| P8 | **Adapter-to-persistence seam integration** — architecture approved as D15. Producer Batch 3 integrates JS/TS SemanticFacts into managed production ingestion. Batch 4 uses the same serving identity across retrieval, citations and answer caching, and feeds validated declaration locations to the existing retrieval engine. IR stays outside ingestion. | [PROJECT_STATE.md](PROJECT_STATE.md), [architecture.md](architecture.md) |

## Historical (context for earlier work)

Q&A output budgets (2026-12-08): retain the conservative unknown-model ceiling
and reject/cache no truncated completion. Forward existing explicit budget
overrides into Docker without inventing model capabilities or changing private
configuration. Prompt v5 prefers concise answers; errors report the effective
cap instead of leaving the 3,500-token task target open to interpretation.
No automatic retry or larger default generation allowance was introduced.

Q&A metadata guidance (2026-12-08): packaging must distinguish a parsed manifest
declaration from an authorized filename citation. Rendering reuses the existing
stored/rendered/same-analysis manifest gate; prompt v4 tells generation to omit
metadata-only paths unless source evidence was retrieved. F5 remains unchanged:
textual presence alone never authorizes a citation. No verifier relaxation,
automatic retry or source-storage redesign is part of this correction.

- **Deterministic planning without an extra LLM call** — the planner uses
  `extractQueryTokens`, `tokenVariants` and onboarding patterns only
  ([coverage-audit.md](coverage-audit.md) §6.5).
- **No new ingestion or schema for derived relationships** — Phase 4 of the
  coverage-driven plan derives call-like relationships at query time from
  retrieved windows; nothing is ever presented as an indexed edge
  ([coverage-audit.md](coverage-audit.md) §4).
- **Entry-point fallback scoring demoted** (30 vs the old 85) so bootstrap
  files cannot outrank real concept matches — recorded in
  [TODO.md](../TODO.md) §3.1.
- **Tree-sitter is a candidate, not a selection** — Phase 5 completed
  without adopting a new parsing technology (the JS/TS parser remains
  ts-morph-based); the technology decision for other languages belongs to
  Phase 6 scoping (subsequently adopted in D14).
