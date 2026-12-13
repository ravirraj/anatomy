# Stage R3 — model profiles and evidence budgets

2026-12-13. Production R1 retrieval now supports an explicit, bounded unnumbered
evidence-package target. Unknown-model fallback and the unconfigured envelope are
preserved. Packaging is charged once. No ranking change or R2 selector adoption.
**Commit-readiness: ready for explicit user review/approval, with passing local
verification. Nothing is staged, committed or pushed.** No generated-answer quality
improvement or authenticated application acceptance is established by this stage.

## Baseline and scope

Verified branch `feat/hybrid-graph-rag`, HEAD `0992285`, committed R2; initial tree
clean with ordinary Git ignore rules. Earlier project-state statements describing
R2 as uncommitted are historical. Read project instructions and the
[R0 audit](STAGER0_CONTEXT_BUDGET_AUDIT.md), [R1 refactor](STAGER1_ARCHITECTURE_REFACTOR.md),
[R2 experiment](STAGER2_RETRIEVAL_SIMPLIFICATION.md) and [Stage 3D](STAGE3D_EVALUATION.md).
Gravitas policy: deep / dependency / impact / no delegation. The CLI is not
installed; stored contract/decision records and executed project/runtime validators
provide the evidence. No claim of running the Gravitas CLI.

The [external R3 evidence directory](C:/Users/thorfinn/.codex/visualizations/2026/12/12/01a2694e-1c33-77c2-aca8-e3aa2204fd9b/stager3)
contains the baseline archive, contract, failed-before regressions, frozen captures,
measurements, validation logs, final inventory and complete review patch. No secrets
or provider authorization headers are included. Actual `.env.local` and unrelated
`.claude/settings.local.json` were not modified.

## Configuration contract

Reuse `AI_BASE_URL`, `AI_MODEL_*`, `AI_CONTEXT_WINDOW_TOKENS` and
`AI_MAX_OUTPUT_TOKENS`. The only new configuration key is
`AI_EVIDENCE_TARGET_TOKENS`. No model aliases are migrated or inferred from name
substrings. Model identifiers remain operator-selected; model/provider changes
require restarting the process, as the existing client/model selection is static.

| Quantity | Meaning / source |
| --- | --- |
| Provider context capacity | Existing exact model + trusted-host table, otherwise unknown |
| Provider maximum supported input | Unknown as a separate limit; not inferred from context minus output |
| Provider maximum supported output | Existing table for exact trusted model/provider, otherwise unknown |
| Configured context window | Explicit operator assertion, or existing trusted profile/fallback |
| Configured output allocation | `AI_MAX_OUTPUT_TOKENS`, or existing profile/default reserve |
| Operational input | Explicit/trusted profile: context minus output minus safety |
| Safety headroom | Explicit/trusted profile: max(100, floor(context × .15)) |
| Evidence target | Optional unnumbered package estimate, independent of context capacity |

`providerModelLimits` exposes the known capacity/output separately from the
resolved operational profile; unknown returns null, and separate supported input
is null. Explicit operator settings do not manufacture verified provider limits.
No provider-specific table entries were added; existing documented limits remain.
Explicit settings exceeding a trusted known model's context/output limits fail.
For unknown hosted/local deployments the operator must check actual deployment
limits. The application cannot independently verify an arbitrary compatible API.

Blank values mean absent. Nonblank values must be positive decimal safe integers:
context ≤ 2,097,152; output ≤ 131,072; evidence target ≤ 131,072. These ceilings are
application guardrails, not provider capacity claims. Explicit output plus safety
must leave at least 1,000 prompt tokens. Invalid, nonfinite, fractional, negative,
inconsistent and excessive values throw an understandable configuration error at
profile/budget resolution, before cache use or dispatch. This is not a new startup
configuration service. Existing partial overrides remain supported: output-only
uses 8,192 context; context-only derives min(1,500, floor(context × .25)) output.
Set both explicitly for deployment clarity.

Unknown/unconfigured fallback remains exactly **8,192 context / 4,500 operational
input / 1,500 output / 2,192 safety / 13,500 input characters**. Setting an evidence
target alone never lifts these limits. The existing once-per-process fallback
notice remains. Explicit 32,768/1,500 resolves to 4,915 safety, 26,353 operational
input and 79,059 input characters; this is an example, not a universal default.

## Effective allocation and ownership

`resolveQuestionEvidenceBudget` supplies the same resolved envelope to lexical and
hybrid retrieval, including the coverage loop. Let C/T be the character/token
intersection returned by `computeEvidenceLimits` before service reserves:

1. Reserve the unchanged system prompt, question and 1,500 framing characters /
   500 estimated framing tokens against the resolved operational profile.
2. C is min(remaining input characters, remaining input tokens × 3, 28,000).
   T is min(remaining input tokens, ceil(C / 3)).
3. With the new key absent, keep floor(C × .8) and floor(T × .75), exactly as before.
4. With target E present, adjust remaining tokens to estimate the question at code
   density, matching the final user-message estimator. Effective tokens are
   max(0, min(E, T, adjusted remaining input tokens)); effective characters are
   min(C, effective tokens × 3).
5. Selection and focused passes enforce both caps and the unchanged 16-file /
   two-windows-per-file limits. Existing whole-window compaction/rescue remains.

The configured target includes the **unnumbered complete evidence package**:
source headers, full SHA-256 hashes, inter-window separators, packaging blocks
and line-1 API appendices. It is neither raw-code usage nor whole-prompt usage.
The package ledger has approximate token header costs and conservative character
costs. The configured token-to-character intersection additionally bounds the
rendered unnumbered package at code density. Raw source character counts remain
separate. `ceil(chars/3)` for code and `ceil(chars/3.5)` for prose are application
heuristics, not exact provider tokenizer counts or mathematical token upper bounds.

Physical line prefixes and their extra system instruction are presentation
overhead outside that unnumbered target. Coverage/answer instructions and wrappers
also belong to the final prompt, not the evidence target. The unchanged task layer
checks **actual numbered system/user strings** before choosing numbered formatting;
if they do not fit it retains the complete unnumbered input. It then asserts the
actual final system/user character, operational-token and context-load invariants
before generation. The provider dispatcher asserts again. Output and safety are
each reserved once. Actual completion cap remains min(profile output, task target),
where Q&A's task target is 3,500. A larger profile reserve can be conservative.

Thus the configured path replaces percentage shrinkage with an explicitly bounded
package and the existing actual-payload guard; it does not remove dispatch safety.
Tiny profiles/huge questions reduce evidence to zero, preserving insufficient-
evidence behavior. An oversized full prompt fails closed without dispatch, source
string truncation or malformed wrappers. No file/window cap was increased.

### Packaging correction

Before: `computeEvidenceLimits` deducted packaging from the available package,
then the selector/coverage ledger charged it again. After: prompt reservations
exclude packaging; the package ledger owns its single charge. The obsolete third
argument remains accepted for compatibility but makes no reservation. Nonempty
packaging therefore leaves prompt overhead identical to the no-packaging case,
while occupying its actual place in the package. Focused merging shares that
same package cap, including the base packaging exactly once.

When metadata cannot fit the profile allowance, retain only a complete prefix of
packaging blocks, including authority/limitations footers. If the first block
cannot fit, omit it all. No partial manifest block can grant extra citation
authority. This is the documented accounting/structure correction to legacy
behavior; ranking/order/graph policy and source coordinates are unchanged.

## Cache handling

Generation-cache identities now include effective provider endpoint and resolved
model profile for every task; Q&A additionally includes effective evidence caps.
Early-answer identities include the same effective Q&A caps plus their existing
profile, model, account, prompt, source and publication identity. Exact rendered
system/user messages remain part of generation keys. The retrieval version moves
to `stage-r3-package-1` because packaging policy changed; generation keys also have
a necessary one-time namespace change to include previously missing profile data.

Whitespace/leading zero spelling does not invalidate compatible keys, nor do two
targets clamped to the same effective caps. Target changes do not affect indexed
factual-answer identities or non-Q&A task keys. Existing semantic-request early
and generation-cache bypass is unchanged. No persistent cache system was added.
Tests exercise actual generation cache hits/misses, both cache-key layers and
deterministic factual answers with zero generation calls.

## Supported examples

These are operator examples; no actual local configuration was edited. Credentials
remain outside documentation. See [.env.example](../.env.example).

### A. Conservative default

Leave `AI_CONTEXT_WINDOW_TOKENS`, `AI_MAX_OUTPUT_TOKENS` and
`AI_EVIDENCE_TARGET_TOKENS` unset. Exact trusted model profiles use existing limits;
all other model/endpoint combinations retain the conservative fallback. No new
target is enabled automatically.

### B. Explicit compatible hosted model

After checking that the selected model/deployment supports at least this capacity:

```dotenv
AI_BASE_URL=https://your-compatible-provider.example/v1
AI_MODEL_QUESTION=your-verified-model-id
AI_CONTEXT_WINDOW_TOKENS=32768
AI_MAX_OUTPUT_TOKENS=1500
AI_EVIDENCE_TARGET_TOKENS=2048
EMBEDDING_QUERY_ENABLED=false
```

For ordinary short questions this permits up to 6,144 unnumbered package characters
and 2,048 ledger tokens, with the final numbered payload checked separately.
Large context values still do not increase this requested evidence target.

### C. Small-context local model

```dotenv
AI_BASE_URL=http://localhost:1234/v1
AI_MODEL_QUESTION=your-local-model-id
AI_CONTEXT_WINDOW_TOKENS=6144
AI_MAX_OUTPUT_TOKENS=512
AI_EVIDENCE_TARGET_TOKENS=2048
EMBEDDING_QUERY_ENABLED=false
```

This resolves to 4,711 operational input tokens / 14,133 characters. For the frozen
207-character language question the package is reduced to at most 3,974 characters /
1,325 ledger tokens; actual presentation still faces final preflight. A valid
2,048-context/256-output profile cannot fit the current Q&A system prompt and gets
zero evidence. A smaller output reserve is not a guarantee of useful answers.

`EMBEDDING_QUERY_ENABLED=false` disables semantic query retrieval; leaving it unset
also keeps the default disabled. Indexing/model readiness never enables it.
Semantic retrieval remains experimental. R1 is production selection; R2 remains
offline and unregistered. No embedding model/vector space/provider ownership changed.

## Frozen payload validation

Only the five existing unique Stage 3D questions, lexical/hybrid pairs, were reused:
10 unconfigured and 10 explicit-2048 observations. Cached candidates/vectors and
original corpus snapshots were reused, without inference or external API calls.
The external capture adapter instruments observation/mock transport only; production
allocation is driven by the new environment contract, with no budget loader override.

Unconfigured observations equal R1 captures exactly, including ordered evidence,
traces, coverage, prompts, activity and operation counts; actual messages also equal
Stage 3D. All 10 explicit 2048 payloads equal the corresponding R0 2048 experiment
byte-for-byte. These cases have no packaging, so the documented correction is
covered separately by the nonempty-packaging regression. All final prompt checks,
window coordinates and controlled citation verification pass. The production
source/publication checks run against mocked auth/DB transport; this is not live
authenticated or PostgreSQL acceptance. Existing security/publication regressions
also pass in the full suite. Zero external generation/embedding/network attempts.

| Across ten prompts | Unconfigured | Explicit 32768 / 1500 / 2048 |
| --- | ---: | ---: |
| Selected package ledger tokens | 491–842 | 1,085–2,003 |
| Selected package ledger characters | 1,586–2,668 | 3,484–6,140 |
| Raw source characters | 1,151–2,420 | 2,826–5,558 |
| Source windows | 2–3 | 2–12 |
| Actual final system + user characters | 11,478–12,922 | 13,727–17,106 |
| Actual final prompt estimated tokens | 3,416–3,898 | 4,166–5,292 |

Every prompt fits its resolved input, output and safety contract. This is payload
and budget validation, not generated-answer evaluation, a new question set, or a
budget sweep. R0/R2/3D quality limitations remain: more evidence does not establish
complete Anatomy coverage, and hybrid quality is not promoted.

## Verification and stop condition

- Red-before: both new regressions fail on R2 (duplicate packaging reservation and
  profile-blind generation key); `red.log` records the actual failures.
- Focused: 11 TypeScript tests pass, including unknown/trusted/explicit hosted/local
  profiles, invalid/excessive values, target intersections, tiny contexts, oversized
  questions, nonempty/large packaging, many windows, huge API appendix, numbered
  fallback/final refusal, effective cache identities/hits and deterministic facts.
- Typecheck: pass. Lint: zero errors, 53 existing warnings.
- Full tests: all 62 command groups pass (61 prior groups plus the new tests).
- Budgets: all prior 330 checks plus the 11 new tests pass.
- Production build: pass, three existing filesystem-tracing warnings.
- Artifact isolation: 13 traces, zero optional model/runtime, benchmark or shared
  evaluation helper leaks. Parser packaging: 10 page/route traces, 21 required
  files, nine grammars, relocated execution and missing-asset failure pass.
- Frozen comparisons: 10 exact legacy and 10 exact R0-2048 payloads; no external
  calls. Git whitespace/configuration, source-scope and review-patch checks pass.
- No SQL boundary changed, so no live SQL verification was required or performed.

Remaining limitations include heuristic token estimation, unchanged large system
instructions, incomplete evidence coverage, experimental semantic quality and
operator responsibility for deployment capacity. Unsafe RPC casts and fallback-note
stream alignment remain separate work. No new dependencies, UI/public API, schema,
parser, grammar, model migration, prompts, embedding infrastructure or source access
authority changes. **Stop after R3. Next: authenticated application testing with
actual developer questions.** No new evaluation sweep or automatic commit/push.
