# Anatomy — Final Maintainability Review

- **Review Date:** 2026-12-02
- **Branch Reviewed:** `audit/pre-merge-hardening` (starting at `cd13bbe`)
- **Target Local Integration:** `audit/pre-merge-hardening` → `phase6-language-adapters` (`6a9c28c`, merge-base `6a9c28c`, 0 commits ahead on target)

---

## 1. Executive Summary

Anatomy's core architecture is well-separated, strongly typed (`tsc --noEmit` strict, zero `any`), and enforces its critical invariants at clear subsystem boundaries: a standalone `ts-morph` + Tree-sitter foundation parser (`lib/parser/`), a pure graph engine (`lib/graph/`), a managed publication lifecycle with independent subprocess validation, attestation, and atomic sealing (`lib/semantic/`, `lib/db/publication-validator.ts`), RLS-enforced serving reconstruction with bounded process-local caching (`lib/analysis/serving.ts`, `lib/analysis/serving-cache.ts`), and hash-bound fail-closed citation verification (`lib/ai/citations.ts`).

This review identified and fixed three small, concrete P2 maintainability/efficiency issues without altering public contracts, ParseResult v7 compatibility, publication invariants, or database schemas. Larger architectural items (cold-load latency, parser/semantic retry memory, retrieval module size) are intentionally deferred rather than overengineered pre-merge.

---

## 2. Current Architecture Assessment

| Subsystem | Boundary & Ownership | Maintainability Assessment |
|---|---|---|
| **GitHub Fetch & Archive (`lib/pipeline/github.ts`)** | Isolated HTTP + `tar` stream extraction; no DB/Next imports | Clean. Rejects symlinks/hardlinks (`isSafeArchiveEntry`), enforces byte/timeout caps. |
| **Discovery & Ingestion (`lib/parser/walk.ts`, `lib/pipeline/`)** | `walkRepository` + `submitRepository` + `continueRun` | Clear stage separation (`fetch` → `select` → `parse` → `store`) with DB lease fencing (`claim_managed_ingestion`). |
| **Parsing (`lib/parser/dispatch.ts`, `js-ts.ts`, `tree-sitter/`)** | Language-stage dispatch hides `ts-morph` ASTs; Tree-sitter WASM packaged | Good seam (`LanguageStage`); JS/TS `SemanticFacts` retries on `SemanticSizeError` retain AST memory. |
| **SemanticFacts & Budgeting (`lib/parser/semantic-js-ts.ts`, `lib/semantic/safety.ts`)** | Opt-in producer with `500,000` node / `24 MiB` safety caps | Sound fail-closed budgeting; early abort added in `64267d3`. |
| **Content-Addressed Storage (`lib/content/`)** | SHA-256 `(organization_id, hash)` store + lazy commit-pinned backfill | Clean separation; no Next/Clerk imports in `store.ts`/`read.ts`. |
| **Managed Publication (`lib/semantic/writer.ts`, `storage-profile.ts`, `metadata-fragments.ts`)** | Bounded 64 KiB metadata frames + chunked staging RPCs | Reliable; `projectDurableEnvelope` + `writer` perform redundant envelope validations. |
| **Independent Validation & Seal (`lib/semantic/publication-validation.ts`, `lib/db/publication-validator*.ts`)** | Dedicated non-superuser/non-RLS-bypassing role in bounded V8 subprocess (`192 MiB` old space) | Strong security & integrity boundary; 300s timeout accommodates large repos. |
| **DB Permissions, Migrations & RLS (`supabase/migrations/`)** | 33 migrations; idempotent role creation (`bf52e74`); RLS on all public tables | Clean; `20261202133000_serving_uuid_keyset_indexes.sql` adds leakproof UUID keyset batching. |
| **Serving & Caching (`lib/analysis/serving.ts`, `serving-cache.ts`)** | Pointer resolution + physical read-back validation + V8-serialized `ValidatedServingCache` | Warm loads ~4s; previously measured optimized cold serving load ~16.9 s (down from 89–110 s historical baseline). |
| **Retrieval & Packaging (`lib/ai/retrieval.ts`, `retrieval-loop.ts`, `coverage.ts`, `planner.ts`, `concepts/`)** | Deterministic lexical/symbol/path/role retrieval + bounded iterative loop | Correctness is high (100% fact grounding on golden eval), but `retrieval.ts` (2,704 lines) is dense. |
| **AI Client & Citations (`lib/ai/client.ts`, `tasks.ts`, `citations.ts`, `prompts.ts`)** | Single LangSmith-wrapped OpenAI client; `TRUST_BOUNDARY`; hash-bound fail-closed citations | Well-isolated; model/provider swap is localized to `client.ts` and `budget.ts`. |
| **Frontend Graph & Progress (`components/`, `lib/graph/`)** | Pure graph transforms (`fold.ts`, `focus.ts`, `view.ts`) + React Flow + `detail-pane.tsx` | Clean separation between pure graph math and UI components. |
| **Docker & Dev Startup (`scripts/dev.mjs`, `dev-docker.mjs`, `dev-startup.mjs`)** | Migration-first native and Docker startup | Well-tested (`9/9` in `test-dev-startup.mjs`). |
| **Test Infrastructure (`package.json`, `scripts/test-*.ts`)** | Node native test runner + standalone TS scripts + budget + QA eval + accuracy | Comprehensive deterministic coverage; DB/E2E suites require live local Docker/Supabase. |

---

## 3. Findings by Severity

- **P0 (Security / Data-Integrity Emergency):** None found on `audit/pre-merge-hardening` (prior P1 security/migration issues—`next`/`tar` CVEs, archive symlink filtering, `fileAtHeadAction` publication pinning, idempotent validator/annotation role creation—were already remediated in `874e52b`, `bf52e74`, and `a51c7fe`).
- **P1 (Major Correctness or Maintainability Blocker):**
  1. *Deferred:* Further cold-load & Q&A preparation latency reductions beyond the previously measured `audit/pre-merge-hardening` optimizations on `answerLoops` (cold serving load ~16.9 s vs 89–110 s historical baseline; cold Q&A preparation ~31.5 s vs ~140 s historical baseline; validator read-back + attestation + sealing ~11.1 s vs 93.7 s historical baseline, per [PRE_MERGE_ENGINEERING_AUDIT.md](PRE_MERGE_ENGINEERING_AUDIT.md) §18.2–18.4).
  2. *Deferred:* `parseSelectionEnvelope` closure retaining `ts-morph` `Project` across `SemanticSizeError` retries (`lib/parser/index.ts:79-91`).
- **P2 (Concrete Maintainability / Efficiency Improvements):**
  1. *Fixed:* Duplicated publication-scoping helper `withinPublication` in `lib/analysis/context.ts:191-197` vs `withinQuestionPublication` in `lib/analysis/question-publication.ts:43-50`.
  2. *Fixed:* Quadratic $O(N \times E)$ `files.find(...)` inside `for (const e of edges)` in `loadFolderInput` (`lib/analysis/context.ts:152-172`).
  3. *Fixed:* `tooLarge` in `lib/pipeline/github.ts:176-178` hardcoded `MAX_ARCHIVE_BYTES` instead of using the effective `maxBytes` option.
  4. *Deferred:* `lib/ai/retrieval.ts` (2,704 lines) and `lib/ai/retrieval-loop.ts` (1,122 lines) high module size; `projectDurableEnvelope` redundant validation passes (`lib/semantic/storage-profile.ts:241-249`); `annotation-writer.ts:55` fail-fast concurrency cap (intentionally enforced by `test-annotation-writer-transport.ts`).
- **P3 (Cosmetic / Low-Priority):**
  - *Deferred:* Minor `@typescript-eslint/no-unused-vars` warnings (e.g., `pkgChars`/`pkgTokens` in `retrieval.ts` and `retrieval-loop.ts`, `enclosingSymbol` in `js-ts.ts`) and 5 dev-dependency-only `pnpm audit` advisories (`eslint`, `@tailwindcss/postcss`, `eslint-config-next`).

---

## 4. Confirmed Defects Fixed

1. **Deduplicated publication-scoping query helper (`lib/analysis/context.ts`, `lib/analysis/question-publication.ts`):**
   Widened `withinQuestionPublication`'s `pin` parameter type to `{ organizationId: string; publicationId: string | null }` and replaced the duplicate private `withinPublication` helper in `lib/analysis/context.ts` with `withinQuestionPublication`.
2. **Eliminated $O(N \times E)$ scan in `loadFolderInput` (`lib/analysis/context.ts`):**
   Replaced per-edge `files.find((f) => f.id === id)` calls in `loadFolderInput` with a precomputed `quarantinedIds` `Set<string>`, reducing edge filtering from $O(N \times E)$ to $O(N + E)$.
3. **Accurate `tooLarge` error message for custom `maxArchiveBytes` (`lib/pipeline/github.ts`, `scripts/test-archive-safety.ts`):**
   Passed `maxBytes` into `tooLarge(owner, name, maxBytes)` so custom `maxArchiveBytes` overrides report the actual limit instead of `100 MB`, and tightened the assertion in `scripts/test-archive-safety.ts`.

---

## 5. Improvements Intentionally Deferred

- **Cold-load latency optimization:** Requires architectural changes to how frozen publications are validated/cached across cold starts without weakening independent validation or RLS.
- **Parser/SemanticFacts AST memory release & single-pass validation:** Requires restructuring `runSelection` / `projectDurableEnvelope` ownership boundaries.
- **Splitting `lib/ai/retrieval.ts` (2,704 lines):** Deferred to avoid unnecessary churn in the deterministic retrieval hot path prior to integration.
- **Annotation writer queuing (`lib/db/annotation-writer.ts`):** Currently tested to fail fast at `maxConnections = 2`; changing to queued waiting requires a deliberate concurrency/timeout decision.
- **Dev-dependency major upgrades (`eslint`, `@tailwindcss/postcss`):** Only devDependencies are affected by the 5 remaining `pnpm audit` advisories; production dependencies have 0 advisories.

---

## 6. Future Extensibility Assessment

1. **Python / Go / Rust language adapters:**
   - *Reusable:* `LANGUAGE_REGISTRY` (`lib/ir/languages.ts`), `LanguageStage` dispatch (`lib/parser/dispatch.ts`), Tree-sitter WASM assets (`lib/parser/tree-sitter/`), `SemanticFactsV1` (`lib/semantic/`), and `ParseResult` v7 + graph/retrieval/AI engines.
   - *Needs future work:* Implementing per-language `LanguageStage` modules (using the Tree-sitter WASM foundation) and language-specific module/import resolvers; `lib/ir/languages.ts` already declares Python, Go, and Rust with `adapter: null`.
2. **Alternative AI model provider:**
   - *Reusable:* `lib/ai/client.ts` (single wrapped client, `resolveBaseUrl`, `MODELS`), `lib/ai/budget.ts` (`resolveModelProfile`, fallback profiles), and `cacheKey` (includes model name).
   - *Needs future work:* Non-OpenAI-compatible SDKs (e.g., native Anthropic/Gemini SDKs) would require a thin adapter interface inside `lib/ai/client.ts` + `lib/ai/tasks.ts` while preserving LangSmith tracing.
3. **Incremental analysis of changed files:**
   - *Reusable:* Content-addressed `file_contents` (`(organization_id, hash)`) and `files.hash`.
   - *Needs future work:* `parseSelection`, `semanticWriter`, and `validateFrozenPublication` currently assume a whole-snapshot `ParseResult` and full physical read-back; incremental analysis would need per-file parse caching keyed on `(hash, tsconfig/resolver inputs)` before assembling the snapshot.
4. **Multi-repository analysis:**
   - *Needs future work:* `projects` → `analyses` is 1:1 (`analyses_project_id_key`), and `ParseResult`/`SemanticFacts` assume a single `root` and `repositoryKey`. Multi-repo would require a workspace/collection entity above `analyses` or cross-analysis graph federation.
5. **Additional code graph relationships:**
   - *Reusable:* `EDGE_KINDS` (`lib/parser/types.ts`), `SemanticRelation` (`lib/semantic/types.ts`), and `lib/graph/` pure functions.
   - *Needs future work:* Extending `EDGE_KINDS` and the `insert_edges` / `edge_kind` DB enum via additive migration.
6. **Background analysis workers:**
   - *Reusable:* `claim_managed_ingestion`, `begin_managed_ingestion`, `end_managed_ingestion`, and `continueRun(db, claimed)` (`lib/pipeline/run.ts`) are already decoupled from Next.js `after()`.
   - *Needs future work:* Moving `continueRun` invocation from `after()` (`app/(workspace)/actions.ts`) to a queue consumer.
7. **More complex source citation formats:**
   - *Reusable:* `lib/ai/citations.ts` (`extractCitations`, `verifyCitations`) and `loadCitationSource`.
   - *Needs future work:* Extending `LINE_SUFFIX` and `ParsedCitation` for column/AST-symbol spans if needed.

---

## 7. Exact Files Changed

- [`lib/analysis/context.ts`](../lib/analysis/context.ts) — Removed duplicate `withinPublication`; reused `withinQuestionPublication`; replaced $O(N \times E)$ `files.find` in `loadFolderInput` with `quarantinedIds` `Set`.
- [`lib/analysis/question-publication.ts`](../lib/analysis/question-publication.ts) — Widened `withinQuestionPublication` `pin` parameter to `{ organizationId: string; publicationId: string | null }`.
- [`lib/pipeline/github.ts`](../lib/pipeline/github.ts) — Passed `maxBytes` into `tooLarge(owner, name, maxBytes)`.
- [`scripts/test-archive-safety.ts`](../scripts/test-archive-safety.ts) — Tightened oversized-archive error message assertion.
- [`docs/FINAL_MAINTAINABILITY_REVIEW.md`](FINAL_MAINTAINABILITY_REVIEW.md) — Added this maintainability review.

---

## 8. Regression Results

All automated non-Docker suites passed after the final code edit:

- `pnpm test`: **PASS** (exit 0; includes `test-dev-startup`, `test-archive-safety` 4/4, `test-fixtures` 14/14, `test-serving-analysis-loader`, `test-storage-codec` 41/41, `test-publication-readback`, `test-publication-qa`, `test-ci4-integrated`, `test-qa-diff`, `test-qa-retrieval`, `test-ir`, `test-language-admission`, `test-semantic-js-ts-producer`, `test-adapter-view`, `verify-tree-sitter-assets`, `test-tree-sitter`, and all remaining unit/integration tests).
- `pnpm test:budget`: **PASS** (exit 0; prompt, retrieval, task, and 95/95 edge-case budget checks).
- `pnpm typecheck`: **PASS** (exit 0; `next typegen && tsc --noEmit`).
- `pnpm lint`: **PASS** (exit 0; 0 errors, existing warnings only).
- `pnpm build`: **PASS** (exit 0; production `next build`).
- `pnpm test:tree-sitter-package`: **PASS** (exit 0).
- `pnpm test:annotation-transport`: **PASS** (exit 0).
- `pnpm test:qa-all`: **PASS** (exit 0; 15 PASS, 1 diagnostic WARN `QA-05`, 0 FAIL; 37/37 fact grounding, 2/2 abstention).
- `pnpm accuracy`: **PASS** (exit 0; 14 fixtures, TP 32, FP 0, FN 0, F1 = 1.0).
- `pnpm check-links`: **PASS** (exit 0; 311 relative links across 44 markdown files).
- `node --test scripts/test-validator-runtime.ts`: **PASS** (exit 0; 1/1).
- `git diff --check`: **PASS** (exit 0).
- `pnpm audit`: Exited 1 with 5 **dev-dependency-only** advisories (`eslint` -> `cross-spawn`, `@tailwindcss/postcss` -> `source-map-js`, `eslint-config-next` -> `minimatch`); 0 production dependency advisories.

**Environment disclosure (not re-run in this session):** Docker Desktop daemon was not running in this environment (`npipe:////./pipe/dockerDesktopLinuxEngine` unavailable), so `pnpm test:db`, live Docker startup, `sindresorhus/p-limit` / `ravirraj/answerLoops` live DB/workflow runs, and live signed-in browser E2E testing could not be executed in this session. Prior verified Docker/DB/browser evidence is recorded in [PRE_MERGE_ENGINEERING_AUDIT.md](PRE_MERGE_ENGINEERING_AUDIT.md) and [LARGE_REPOSITORY_VALIDATION.md](LARGE_REPOSITORY_VALIDATION.md).

---

## 9. Remaining Risks

1. **Cold-load and Q&A preparation latency** on large repositories (`answerLoops`): previously measured optimized baselines on `audit/pre-merge-hardening` are ~16.9 s cold serving load, ~31.5 s cold Q&A preparation, and ~11.1 s validator read-back + attestation + sealing (improved from 89–110 s, ~140 s, and 93.7 s historical baselines, respectively).
2. **Base safety node headroom (97.1% of 500,000 cap)** on `answerLoops`; repositories larger than ~1,204 JS/TS files are not established.
3. **Live Docker DB/browser E2E** was not re-run at the time of the initial review (though no DB, SQL, or UI files were modified by these P2 edits).

---

## 10. Final Integration Recommendation

**READY FOR LOCAL INTEGRATION (`audit/pre-merge-hardening` → `phase6-language-adapters`).**

All automated unit, budget, typecheck, lint, build, packaging, QA, accuracy, and link gates pass after the final edit. Before opening a future PR into `ravi` or `main`, run `pnpm test:db` and smoke-test `p-limit` / `answerLoops` against a running Docker/Supabase stack.
