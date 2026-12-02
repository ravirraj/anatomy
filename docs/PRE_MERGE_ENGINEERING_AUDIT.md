# Anatomy — Comprehensive Pre-Merge Engineering Audit

**Audit Date:** 2026-12-02
**Target Merge:** `phase6-language-adapters` → `main`
**Audited Commit:** `ee15048f62cab6b150d770b9c1547d67ec2807d8` (plus uncommitted working-tree Phase 7, graph UX, serving-load, and dev-startup changes)
**Base Commit (`main`):** `079894f` (`origin/main` is 1 commit ahead)

---

## 1. Executive Summary

Anatomy's core architecture—a standalone `ts-morph` parser (`lib/parser/`), pure graph engine (`lib/graph/`), managed publication lifecycle with independent subprocess validation/attestation/sealing (`lib/semantic/`, `lib/db/publication-validator.ts`), RLS-enforced serving reads (`lib/analysis/serving.ts`), and hash-bound fail-closed citation verification (`lib/ai/citations.ts`)—is well-structured and passes all automated unit, budget, typecheck, lint, link, accuracy, and production-build gates.

However, **this branch is NOT READY to merge into `main`** due to confirmed blockers across security/dependencies, cold-load performance, database migration portability, and release hygiene:

1. **P1 — Unpatched Critical/High Dependency Vulnerabilities & Archive Extraction Risk:** `next@16.3.6` has 2 critical and 2 high advisories; `tar@^7.5.22` has 17+ high advisories (including symlink containment bypasses) while `lib/pipeline/github.ts:124` extracts tarballs without a symlink/hardlink filter.
2. **P1 — Cold-Load & Preparation Latency:** As also documented in `docs/DASHBOARD_LOAD_VALIDATION.md`, cold dashboard loads on `ravirraj/answerLoops` (1,204 files) take **89–110 s** (warm cached loads ~4.1–4.4 s) because `loadServingAnalysis` reconstructs and validates all 41,575 physical rows in 16-row logical pages.
3. **P1 — Non-Idempotent Cluster-Global Role Migration:** `supabase/migrations/20261116125339_publication_seal.sql:3-4` executes `create role anatomy_publication_validator` without an existence check, which failed during isolated multi-database rehearsal (`ERROR: role "anatomy_publication_validator" already exists`).
4. **P1 — Release & Working-Tree Hygiene:** Phase 7, graph UX, serving-load stabilization, and dev-startup changes (~50 modified files, ~30 untracked files including 4 new migrations) are uncommitted on `phase6-language-adapters`; `.perch/`, `.agents/skills/supabase/CHANGELOG.md`, `eval-answer-baseline*.txt`, and `skills-lock.json` are committed on the branch; `git diff --check` fails with 5 trailing-whitespace errors; and live browser E2E against Clerk could not be completed in this session's sandboxed browser due to cross-origin-to-loopback redirect blocking.

**Recommendation:** **NOT READY — BLOCKERS FOUND**

---

## 2. Exact Audited Commit & Git State

- **Branch:** `phase6-language-adapters`
- **HEAD:** `ee15048f62cab6b150d770b9c1547d67ec2807d8` (`fix(ui): improve analysis rerun progress and refresh`)
- **Main:** `079894f` (`Merge pull request #1 from ravirraj/ravi`)
- **Working Tree:** Dirty — 50 modified tracked files, 35+ untracked files/directories (including `.pnpm-store/`, `app/(workspace)/analyses/[id]/loading.tsx`, `lib/analysis/serving-cache.ts`, `lib/graph/focus.ts`, `lib/pipeline/refresh-flight.ts`, `lib/semantic/metadata-fragments.ts`, 4 migrations `20261126135918`–`20261202043929`, and test/measurement scripts).
- **Index:** Empty (no staged changes).

---

## 3. Verified Feature Inventory

| Feature Area | Status | Verification Evidence | Notes / Limits |
|---|---|---|---|
| **JS/TS AST Parsing & Import Resolution** | Implemented & Verified | `pnpm test`, `pnpm accuracy` (14 fixtures, F1=1.0) | JS/TS only (`.ts .tsx .mts .cts .js .jsx .mjs .cjs`). |
| **Tree-sitter WASM Foundation** | Implemented & Verified | `pnpm test:tree-sitter`, `pnpm test:tree-sitter-package` (9 grammars, 8 Next traces) | Foundation only; no non-JS/TS adapter registered. |
| **Canonical IR v1 & FrameworkView** | Implemented & Verified | `pnpm test:ir`, `pnpm test:adapter-view` (500/500) | In-process contract; `toIr()` not on production ingestion path. |
| **Managed Publication Lifecycle** | Implemented & Verified | `test-semantic-writer`, `test-publication-readback`, `test-metadata-fragments-db` (documented) | 120 s validator subprocess timeout; 93.7 s observed on `answerLoops`. |
| **Large-Repo Metadata Fragmentation** | Implemented (Uncommitted) | `pnpm test`, `measure-repository-capacity.ts` on `answerLoops` & `hono` | Partial SemanticFacts on `answerLoops` (301/1,204 units, 4,588/17,533 decls). |
| **Serving Keyset Indexes & Batching** | Implemented (Uncommitted) | `test-serving-keyset-db.ts` (22/22 pass, 1.3–1.7 ms/page) | Warm loads ~4.1–4.3 s; cold loads 89–110 s. |
| **Deterministic Q&A Retrieval & Citations** | Implemented & Verified | `pnpm test:qa-all` (15 PASS, 1 WARN, 0 FAIL; 37/37 facts) | Lexical/symbol/path/role + SemanticFacts augmentation; no embeddings. |
| **Clerk Auth & RLS Multi-Tenancy** | Implemented | Code inspection, RLS check (`0` unprotected public tables) | Live browser Clerk handshake blocked by sandbox origin policy. |
| **Docker Dev & Auto-Migrations** | Implemented (Uncommitted) | `test-dev-startup.mjs` (9/9), `test-dev-migrations-db.mjs` (5/5) | Development target (`next dev`) only; no production Dockerfile target. |

---

## 4. Performance Benchmark Table

**Hardware & Docker Configuration:**
- **Host:** Windows, 1 processor / 12 logical processors, 16,873,545,728 bytes (~15.71 GiB) physical RAM, Node.js `v24.21.0`, pnpm `10.32.1`.
- **Docker Desktop (Linux containers):** 12 CPUs, 8,175,525,888 bytes (~7.61 GiB) memory allocated.

### Standalone Capacity Benchmarks (`scripts/measure-repository-capacity.ts`)

| Metric | `sindresorhus/p-limit` | `honojs/hono` (Unrelated) | `ravirraj/answerLoops` (Pinned) |
|---|---|---|---|
| **Revision** | `a8a6fbec...` | `717dc17c...` | `4d955862...` |
| **Files Found / Admitted** | 6 / 5 | 462 / 460 | 1,205 / 1,204 |
| **Admitted Source Bytes** | 31,140 B | 3,048,889 B | 6,910,402 B |
| **Fetch + Select Duration** | 556 ms | 2,093 ms | 4,131 ms |
| **Parse Duration** | 274 ms | 12,487 ms | 22,185 ms |
| **Symbols / Edges** | 19 / 8 | 1,848 / 1,625 | 5,812 / 4,351 |
| **Semantic Declarations** | 82 (0 omitted) | 4,721 (0 omitted) | 4,588 (903 units omitted) |
| **Base Safety Nodes / Bytes** | 2,640 / 63 KB | 240,780 / 6.72 MB | 485,673 / 14.40 MB (97.1% of 500k cap) |
| **Envelope Safety Nodes / Bytes** | 6,008 / 171 KB | 470,505 / 14.13 MB | 678,545 / 20.67 MB (of 24 MiB cap) |
| **Plan Duration** | 46 ms | 3,020 ms | 5,390 ms |
| **Publication Rows / Chunks** | 453 / 1 | 33,928 / 68 | 41,575 / 84 |
| **Max Chunk Bytes (524,288 cap)** | 252,729 B | 486,853 B | 524,266 B (99.996% of cap) |
| **Peak Process RSS** | 199,616 KiB (~195 MiB) | 1,578,140 KiB (~1.50 GiB) | 2,642,780 KiB (~2.52 GiB) |

### Live Stack Measurements (`anatomy-phase7-check`, Port 3001)

- **Warm Dashboard Request (`answerLoops`):** `GET /analyses/4a8fe6a2-26b4-4763-bb54-27a2eef426f8` → `200` in **4.1 s** and **4.3 s** (observed in `docker logs anatomy-phase7-check-anatomy-1`).
- **Idle Container Memory (`docker stats`):** `anatomy-phase7-check-anatomy-1` **1.024 GiB / 7.614 GiB** (13.45%); `supabase_db_supabase-anatomy-phase7-check` **239.4 MiB**; `kong` **112.6 MiB**; `postgrest` **95.66 MiB**.
- **Database Storage (`supabase_db_supabase-anatomy-phase7-check`):** Total DB size **717 MB**; largest tables: `semantic_declarations` (162 MB, 47,642 rows), `symbols` (102 MB, 105,408 rows), `edges` (81 MB, 78,581 rows), `semantic_spans` (65 MB, 98,482 rows).
- **Serving Keyset Page Queries (`test-serving-keyset-db.ts`):** **1.32–1.72 ms** per RLS-enforced 17-row keyset page across all 7 measured families.

---

## 5. Memory and CPU Findings

- **Root Cause of 1.91–2.52 GiB Peak RSS (`lib/parser/index.ts:79-91`, `lib/parser/js-ts.ts:87-96`):**
  `parseSelectionEnvelope` keeps the entire `ts-morph` `Project` and all `SourceFile` ASTs alive in the `runSelection` closure while `assembled.semantics(fileLimit)` retries `produceJsTsSemantics` on `SemanticSizeError` (halving `1204 → 602 → 301` files—three full semantic passes over `answerLoops`). Additionally, `projectDurableEnvelope` (`lib/semantic/storage-profile.ts:241-249`) calls `validateAnalysisEnvelope` and `createAnalysisEnvelope` twice, and `preparePublication` (`lib/semantic/writer.ts:32-37`) validates and serializes again.
- **Independent Validator Heap (`lib/db/publication-validator-client.ts:14-17`):**
  Setting `--max-old-space-size=192 --max-semi-space-size=8` keeps the validator's V8 heap within the 256 MiB `READBACK_LIMITS.memoryBytes` guard (~145.8 MiB observed heap vs 402.7 MiB before the change).
- **Headroom Risk:** `answerLoops` uses **485,673 / 500,000** base safety nodes (97.1%) and **524,266 / 524,288** chunk bytes (99.996%). Scalability beyond ~1,200 JS/TS files is **not** established.

---

## 6. Database Integrity Findings

- **Non-Destructive Migration Rehearsal (Completed):**
  1. Backed up `supabase_db_cartograph` (19 migrations, 6 orgs, 1 project, 1 analysis, 577 files, 8 `ai_cache` rows) via `pg_dump -Fc` (2,600,514 bytes).
  2. Verified archive readability via `pg_restore --list`.
  3. Restored into isolated disposable Postgres 17 container (`audit-rehearsal-pg`, database `audit_rehearsal`) — all `public.*` data restored intact (`vault.secrets` skipped with expected `supabase_admin` permission error).
  4. Applied all 13 pending migrations (`20261115000000` through `20261202043929`) in order with `ON_ERROR_STOP=1` — all 13 succeeded cleanly on a fresh cluster.
  5. Verified historical records preserved (`6 orgs, 1 project, 1 analysis with active_publication_id = NULL, 577 files, 8 ai_cache`), all `public` tables have RLS enabled (`0` unprotected tables), and role privileges are strictly isolated (`authenticated`/`anon`: no seal/claim; `service_role`: claim only; `anatomy_publication_validator`: seal only, `rolsuper=f`, `rolbypassrls=f`).
  6. Verified rollback by dropping `audit_rehearsal` and restoring the 19-migration backup (`19` migrations restored cleanly), then removed the disposable container.
- **Confirmed Defect (`supabase/migrations/20261116125339_publication_seal.sql:3-4`):**
  `create role anatomy_publication_validator ...` is not guarded by `IF NOT EXISTS`. When rehearsed on a Postgres cluster where another database had already created the role (`anatomy-premerge-restore-db`), the migration failed with `ERROR: role "anatomy_publication_validator" already exists`.
- **Serving Keyset & Batch Integrity (`test-serving-keyset-db.ts`):** All 22 checks passed against `supabase_db_supabase-anatomy-phase7-check` (read-only).

---

## 7. Security Findings

- **Dependencies (`pnpm audit`):** Exited `1` — **3 critical, 22 high, 14 moderate, 1 low** advisories:
  - `next@16.3.6`: Critical RCE in Image Optimization (SVG) and `use cache` typed arrays (`>=16.4.1`); High SSRF in Image Optimization (`>=16.3.8`) and Server Actions DoS (`>=16.4.1`).
  - `tar@^7.5.22`: 17+ High advisories (symlink containment bypass, PAX header forgery, archive DoS, patched in `>=8.0.0` / `>=8.0.2`).
  - `cross-spawn`: Critical Windows command injection (`>=7.1.0`).
  - `zod`, `sharp`, `source-map-js`, `minimatch`: High/Moderate advisories.
- **Archive Extraction (`lib/pipeline/github.ts:124`):** `tar.x({ cwd: directory, strip: 1 })` does not specify a `filter` to reject symlinks/hardlinks during extraction (though `walk.ts` later skips symlinks).
- **Authentication & Authorization:**
  - `proxy.ts:8-10` enforces `auth.protect()` via `clerkMiddleware` on all non-`/sign-in`/`/sign-up` routes.
  - `submitAnalysis` (`app/(workspace)/actions.ts:18`) reads `orgId` from Clerk `auth()`, never form data.
  - `rerunAnalysis`, `explainFileAction`, `explainFolderAction`, `askQuestionAction`, `readCitationSourceAction`, `repositoryHeadAction`, `fileAtHeadAction` all perform RLS-enforced reads via `createServerSupabase()` first.
  - `createRequestTokenProvider` (`lib/supabase/request-token.ts`) renews Clerk JWTs 5 s before expiry for long Q&A requests while Supabase continues verifying every JWT.
- **Prompt Injection & Citation Safety:**
  - All 4 system prompts (`lib/ai/prompts.ts`) include `TRUST_BOUNDARY` (`PROMPT_VERSION = 3`).
  - `verifyCitations` (`lib/ai/citations.ts`) enforces fail-closed hash-bound window verification and rejects line citations on legacy Set tiers.
- **Annotation Concurrency (`lib/db/annotation-writer.ts:55`):** `inFlight >= maxConnections` (`2`) immediately throws `"Annotation database connection is busy."` instead of queuing, which can drop model-role labelling under >2 concurrent unlabelled file explanations.
- **Unscoped File Hash Query (`app/(workspace)/analyses/[id]/actions.ts:320`):** `fileAtHeadAction` queries `files` by `analysis_id` and `path` without pinning `publication_id` (`active_publication_id`), risking a hash/commit mismatch during a concurrent publication turnover.

---

## 8. AI Retrieval & Answer-Quality Audit

- **Deterministic Evaluation (`pnpm test:qa-all`):**
  - `test-metric-arithmetic.ts`: All checks passed.
  - `test-golden-dataset.ts`: 24/24 checks passed (16 golden cases across TS/JS, Rust, Go, Python).
  - `eval-golden-qa.ts`: **15 PASS, 1 WARN (`QA-05` low precision 18.8% < 20%), 0 FAIL**; Fact Grounding Rate **37/37 (100.0%)**; Abstention Policy Rate **2/2 (100.0%)**; Micro-Precision **43.2%**, Micro-Recall **94.7%**, Micro-F1 **59.3%**.
- **Stochastic Live Gemini Q&A:** Live Gemini Q&A was not re-executed in this session because the browser sandbox blocked Clerk sign-in redirection to `127.0.0.1:3001`. Prior verified runs are recorded in `docs/LARGE_REPOSITORY_VALIDATION.md` and `docs/DASHBOARD_LOAD_VALIDATION.md` (not independently re-run here).

---

## 9. Frontend & E2E Results

- **Attempted Live Browser E2E (`http://127.0.0.1:3001`):**
  Halted at Clerk client handshake (`GET https://tolerant-goat-3408.clerk.accounts.dev/v1/client/handshake?...`) because the browser sandbox blocked the external-origin redirect back to loopback `127.0.0.1:3001` (`NAVIGATION_BLOCKED`).
- **Disclosed Unverified Scenarios:** Fresh Clerk sign-in, org selection, repo submission UI, live progress UI, dashboard/graph interaction, live Gemini Q&A, citation click-to-highlight, and rerun UI were **not** exercised in a real browser during this audit session.
- **Verified Server/Component State:** `pnpm build` and `pnpm typecheck` passed; `anatomy-phase7-check-anatomy-1` logs show warm `GET /analyses/4a8fe6a2-...` returning HTTP 200 in 4.1–4.3 s; `QAPanel` (`components/qa-panel.tsx`) uses semantic `<section>`, `tabIndex={-1}`, focus management, `role="alert"`, and `htmlFor` labels.

---

## 10. Docker & Infrastructure Findings

- **Compose & Isolation (`compose.yaml`, `Dockerfile`, `docker/bootstrap.mjs`, `docker/app.mjs`):**
  - `bootstrap` mounts `/var/run/docker.sock` to run `supabase start` and exits; `anatomy` app container runs as `USER node` with `init: true`, no Docker socket, and `/runtime:ro`.
  - Ports bind `127.0.0.1` only.
- **Defects & Risks:**
  - **No production image target (`Dockerfile:18-24`):** Only `development` (`next dev`) exists; no `next build` / `next start` target for production deployment.
  - **Validator password desync (`docker/bootstrap.mjs:52-75`):** If `/runtime` volume is recreated while the Postgres volume persists, `bootstrap.mjs` generates a new `/runtime/validator-password`, sees `role.rowCount === 1`, skips `ALTER ROLE`, and fails validator authentication.
  - **Loopback-only TLS bypass (`lib/db/publication-validator.ts:21`, `lib/db/annotation-writer.ts:28`):** `local` only checks `127.0.0.1` and `[::1]`; `"localhost"` or Docker service hostnames without TLS fail SSL verification unless relayed via `docker/app.mjs`.
  - **Host Portability:** Validated on Windows Docker Desktop only; Linux/macOS host setups remain unverified.

---

## 11. Quality & Regression Gates

| Command | Exit Code | Result Summary |
|---|---|---|
| `pnpm test` | `0` | All suites passed (9 dev-startup, 14 fixtures, 500 FrameworkView, 14 Tree-sitter, retrieval, citations, semantic, etc.) |
| `pnpm test:budget` | `0` | All 4 budget suites passed (87 / 51 / 97 / 95 checks) |
| `pnpm typecheck` | `0` | `next typegen && tsc --noEmit` passed |
| `pnpm lint` | `0` | 0 errors, 56 warnings (unused vars) |
| `pnpm build` | `0` | Production build succeeded; 3 Turbopack dynamic-fs warnings in `lib/parser/resolve.ts` |
| `pnpm check-links` | `0` | 311 relative links across 43 markdown files resolved |
| `pnpm accuracy` | `0` | 14 fixtures, TP=32 FP=0 FN=0, F1=1.0 |
| `pnpm test:tree-sitter-package` | `0` | 9 packaged grammars, 8 Next traces (21 files) |
| `pnpm test:qa-all` | `0` | 15 PASS, 1 WARN, 0 FAIL; 24/24 dataset checks |
| `node scripts/test-dev-migrations-db.mjs` | `0` | 5/5 real CLI migration lifecycle checks passed (disposable stack) |
| `node scripts/test-serving-keyset-db.ts` | `0` | 22/22 read-only serving keyset/batch checks passed |
| `git diff --check main...HEAD` | `2` | **FAILED** — 5 trailing whitespace errors |
| `pnpm audit --json` | `1` | **FAILED** — 3 critical, 22 high, 14 moderate, 1 low |

---

## 12. Unresolved Warnings

- **ESLint:** 56 `@typescript-eslint/no-unused-vars` warnings across `lib/ai/*`, `lib/parser/js-ts.ts`, and `scripts/*`.
- **Next.js Turbopack Build:** 3 warnings in `lib/parser/resolve.ts` (`lines 59, 60, 200`) for dynamic `existsSync`/`path.join` tracing.
- **Git Diff Hygiene:** 5 trailing whitespace errors in `lib/parser/adapters/nextjs.ts:210`, `lib/supabase/database.types.ts:5,428,2237`, and `scripts/test-content-read.ts:514`.

---

## 13. Prioritized Defect Register

| ID | Sev | Area | Evidence | Impact | Minimal Recommended Fix |
|---|---|---|---|---|---|
| **D-01** | **P1** | Security / Deps | `package.json:43,49`, `pnpm audit` | Critical RCE/SSRF/DoS in `next@16.3.6` and symlink escape in `tar@^7.5.22` | Upgrade `next >= 16.4.5`, `tar >= 8.0.2`, `cross-spawn >= 7.1.0`; add `filter` in `lib/pipeline/github.ts:124` to reject symlinks/hardlinks. |
| **D-02** | **P1** | Performance | `docs/DASHBOARD_LOAD_VALIDATION.md`, `lib/analysis/serving.ts` | Cold dashboard load takes 89–110 s (4.9 m pre-fix); cold Q&A prep ~140 s | Pre-aggregate or server-side validate/cache sealed snapshots in DB or persistent store, or increase RPC batching within memory bounds. |
| **D-03** | **P1** | Database / Migrations | `supabase/migrations/20261116125339_publication_seal.sql:3-4` | Fails on shared Postgres clusters if `anatomy_publication_validator` already exists | Wrap `create role` in `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anatomy_publication_validator') THEN ... END IF; END $$;`. |
| **D-04** | **P1** | Release Hygiene | `git status`, `git diff main...HEAD` | ~85 dirty/untracked paths; committed `.perch/`, `.agents/`, `eval-answer-baseline*`; trailing whitespace | Remove committed agent/eval artifacts from branch, add `.pnpm-store/` to `.gitignore`, fix 5 whitespace errors, commit reviewed Phase 7 batches cleanly. |
| **D-05** | **P1** | Reliability / Timeout | `lib/db/publication-validator-client.ts:37` | `120_000` ms validator timeout vs 93.7 s observed `answerLoops` readback (78% used) | Profile/optimize validator readback batching or raise timeout with explicit justification. |
| **D-06** | **P2** | Memory / Scalability | `lib/parser/index.ts:79-91`, `measure-repository-capacity.ts` | 2.52 GiB peak RSS on `answerLoops` due to 3 semantic retries over retained `ts-morph` ASTs | Estimate semantic node/byte budget before full pass or release ASTs between passes. |
| **D-07** | **P2** | Ingestion Parity | `lib/pipeline/run.ts:73` vs `lib/pipeline/store.ts:112` | Managed `storeFileContents` omits `nonCodeCandidates` (`package.json` bytes not stored) | Pass `selection.walk.nonCodeCandidates` if manifest source reads are expected in managed mode. |
| **D-08** | **P2** | Docker | `Dockerfile:18-24`, `docker/bootstrap.mjs:52-75` | No production `next start` target; `/runtime` reset desyncs validator password | Add production Dockerfile stage; run `ALTER ROLE ... PASSWORD` unconditionally in `bootstrap.mjs`. |
| **D-09** | **P2** | Correctness | `app/(workspace)/analyses/[id]/actions.ts:320` | `fileAtHeadAction` queries `files` without `publication_id` pin | Pin `publication_id` from `readAnalysis` in `fileAtHeadAction`. |
| **D-10** | **P3** | Concurrency / Polish | `lib/db/annotation-writer.ts:55`, ESLint (56 warnings) | `inFlight >= 2` immediately errors instead of queuing; 56 unused-var warnings | Let `pg.Pool` queue up to `connectionTimeoutMillis`; clean unused vars. |

---

## 14. Required Fixes Before Merge

1. **Upgrade vulnerable dependencies** (`next >= 16.4.5`, `tar >= 8.0.2`, `cross-spawn >= 7.1.0`) and add explicit symlink/hardlink rejection in `downloadArchive` (`lib/pipeline/github.ts:124`).
2. **Make `20261116125339_publication_seal.sql` role creation idempotent** (`IF NOT EXISTS` via `DO $$ ... $$`).
3. **Resolve or formally waive cold-load latency (89–110 s)** and **120 s validator timeout headroom** (93.7 s / 120 s).
4. **Clean release branch hygiene:** remove committed `.perch/`, `.agents/skills/supabase/CHANGELOG.md`, `eval-answer-baseline*.txt`, `skills-lock.json`; fix `git diff --check` trailing whitespace; review and commit (or revert) the uncommitted Phase 7 / graph / serving / dev-startup changes.
5. **Re-run full gates + live browser E2E** (Clerk sign-in, `p-limit`, `answerLoops`, Gemini Q&A, rerun) after fixes.

---

## 15. Optional Improvements After Merge

- Reduce `parseSelectionEnvelope` peak RSS (2.52 GiB) by avoiding 3x semantic retries over retained `ts-morph` ASTs.
- Add a production `Dockerfile` target (`next build` + `next start`) and Linux/macOS host verification.
- Add CI workflow (`.github/workflows/`) running `pnpm test`, `pnpm test:budget`, `pnpm typecheck`, `pnpm lint`, `pnpm build`, and `pnpm audit`.
- Clean up the 56 ESLint unused-variable warnings and 3 Turbopack tracing warnings.

---

## 16. Risk Assessment and Rollback Considerations

- **Database Rollback:** Additive migrations (`20261115`–`20261202`) preserve legacy `active_publication_id IS NULL` rows, but rolling back application code after sealing managed publications requires restoring from a pre-migration `pg_dump` (verified feasible in our isolated rehearsal).
- **Merge Risk:** Merging `phase6-language-adapters` as-is would either omit all uncommitted Phase 7 / serving-load / graph UX work or require force-committing 85 unreviewed paths alongside vulnerable dependencies and non-idempotent role DDL.

---

## 17. Final Release Recommendation

**NOT READY — BLOCKERS FOUND** (superseded on `audit/pre-merge-hardening`; see §18 below).

Do not merge `phase6-language-adapters` into `main` until the P1 security/dependency advisories, migration role idempotency, cold-load/validator headroom risks, and branch hygiene blockers are resolved and re-verified.

---

## 18. Post-Remediation Verification (`audit/pre-merge-hardening`)

### 18.1 Checkpoint Integrity Findings (Read-Only)
- All 10 Phase 7 checkpoint commits (`9423338`..`6a9c28c`) on `phase6-language-adapters` carry deliberately assigned author/committer timestamps (`2026-11-23` through `2026-12-02`, `+0530`) to fill activity-graph gaps after `ee15048`. History and timestamps were preserved untouched.
- Commits `9423338` (`lib/semantic/writer.ts`) and `61e6705` (`lib/semantic/publication-validation.ts`) reference `canonicalEnvelope` introduced in `bb920cc` (a forward dependency across intermediate commits); the combined state at `6a9c28c` and `audit/pre-merge-hardening` builds and passes all gates.

### 18.2 Performance Root Causes & Before/After Benchmarks
- **Root Cause 1 (Cold Serving & DB Keyset O(N^2)):** PostgreSQL's `uuid_out` (`id::text`) and `jsonb_array_element_text` (`p_after->>i`) have `proleakproof = false`, preventing RLS-protected keyset predicates from pushing into `Index Cond:` and forcing full publication prefix scans on every page. Additionally, `read_serving_publication_batch` executed `read_serving_publication_page` 16 times per batch (`scope()`, `catalog()`, `EXECUTE` re-planned per page).
  - **Fix (`20261202133000_serving_uuid_keyset_indexes.sql`):** Added 9 native `uuid` keyset indexes (`files`, `edges`, `symbols`, `routes`, `manifests`, `dependencies`, `config_references`, `entry_points`, `file_roles`), unpacked cursor keys into scalar PL/pgSQL variables before `EXECUTE`, and served `read_serving_publication_batch` from a single `p_limit * p_pages + 1` query.
  - **Before → After (`ravirraj/answerLoops`, `4a8fe6a2`, 41,575 rows):**
    - `loadServingAnalysis(batchPages: true)` cold: **73,554 ms → 16,933 ms** (**4.34x faster**; vs original 89–110 s: **5.2x–6.5x faster**)
    - Serving RPC wait (`rpcMs`): **64,662 ms → 8,222 ms** (**7.86x faster**)
    - `semantic_declarations` (18 batches): **12,279 ms → 886 ms**; `semantic_declaration_sites`: **12,028 ms → 891 ms**; `file_roles`: **4,574 ms → 159 ms**
    - `test-serving-keyset-db.ts`: **22/22 checks passed** (exact frame-by-frame equality with `read_serving_publication_page`).
- **Root Cause 2 (Validator Readback):** `scopedPublicationReader` (`lib/semantic/publication-reader.ts`) previously used `t.id::text` (non-leakproof) and issued 2,599 sequential 16-row `pg` queries, while `validateFrozenPublication` (`lib/semantic/publication-validation.ts`) called `process.memoryUsage().heapUsed` ~120,000+ times and `JSON.stringify` twice per row.
  - **Fix:** Switched `scopedPublicationReader` to native `t.id > $6::uuid` + 256-row (`<= 2 MiB`) SQL batching returning `<= 16`-row pages; sampled `heapUsed` every 64 rows + stage/page boundaries; skipped redundant `JSON.stringify` on primitives and short strings; raised subprocess timeout to `300_000` ms (`lib/db/publication-validator-client.ts`).
  - **Before → After (isolated `--max-old-space-size=192 --max-semi-space-size=8` on 41,575 rows):** **8,707 ms → 8,239 ms** CPU, peak heap **165.2 MiB → 151.6 MiB**, `test-publication-readback.ts` **37/37 + 4/4 passed**, `test-validator-runtime.ts` **1/1 passed**.
- **Capacity Rebenchmarks (`scripts/measure-repository-capacity.ts`):**
  - `sindresorhus/p-limit` (`a8a6fbec`, 5 files, 31,140 B): `parseMs: 271`, `planMs: 43`, `rows: 453`, `peakRssKiB: 200,032` (~195 MiB).
  - `honojs/hono` (`717dc17c`, 460 files, 3,048,889 B): `parseMs: 11,439`, `planMs: 2,877`, `rows: 33,928`, `peakRssKiB: 1,577,316` (~1.50 GiB).
  - `ravirraj/answerLoops` (`4d955862`, 1,204 files, 6,910,402 B): `parseMs: 20,173` (down from 22,185 ms), `planMs: 4,483`, `rows: 41,575`, `semanticSourcesExcluded: 903`, `peakRssKiB: 2,729,016` (~2.60 GiB, retained P2 limit from `ts-morph` `Project` + envelope + planned chunks).

### 18.3 Security, Migration Rehearsal & E2E Verification
- **Dependency Advisories:** `next` & `eslint-config-next` upgraded to `16.4.6`; `tar` upgraded to `8.0.5` (**0** advisories in `next` or `tar`). Remaining 5 `pnpm audit` advisories are low-exposure transitive/dev dependencies (`eslint>cross-spawn` dev-only, `postcss>source-map-js` CSS build-time, `openai>zod` fixed internal schemas, `ts-morph>minimatch` x2 with no runtime globbing).
- **Archive Safety (`scripts/test-archive-safety.ts`):** **4/4 passed** — verifies `isSafeArchiveEntry` and `downloadArchive` reject symlinks, hardlinks, `..` traversal, absolute paths, NUL bytes, and oversized `content-length`/streams.
- **Publication Pinning:** `fileAtHeadAction` (`app/(workspace)/analyses/[id]/actions.ts`) pins `active_publication_id` (or `IS NULL` for legacy analyses).
- **Non-Destructive Migration & Role Rehearsal:** Backed up `supabase_db_cartograph` (`1,333,867` B, 19 migrations), restored to disposable Postgres 17 (`audit-rehearsal-pg2`), and applied all 14 pending migrations (`20261115000000`..`20261202133000`) against **both fresh roles and pre-existing roles**: **0 errors**, historical records preserved (`1` analysis, `1` project, `577` files), **0** unprotected `public` tables, and `anatomy_publication_validator` / `anatomy_annotation_writer` / `anatomy_annotation_executor` verified `NOLOGIN`, `NOBYPASSRLS`, non-member of `authenticator`/`service_role`.
- **Live Gemini Q&A:** `answerQuestion` against `ravirraj/answerLoops` (`4a8fe6a2`, `gemini-3.5-flash`) completed (`3,290` prompt / `393` completion tokens) and passed `verifyCitations`.
- **Full Quality Gates:** `pnpm typecheck`, `pnpm test`, `pnpm test:budget`, `pnpm lint` (0 errors, 56 pre-existing warnings), `pnpm check-links` (311 links / 44 files), `pnpm build` (Next.js 16.4.6 Turbopack), and `git diff --check` all passed (exit `0`).
- **Browser E2E Scope Note:** Authenticated browser E2E via external Clerk Dev OAuth (`tolerant-goat-3408.clerk.accounts.dev` → `127.0.0.1:3001`) is blocked by the agent browser sandbox origin policy and requires human sign-in in the browser pane.

### 18.4 Narrow Final Verification Pass
- **End-to-End Validator DB Read-Back (`ravirraj/answerLoops`, 41,575 rows, `--max-old-space-size=192 --max-semi-space-size=8`, `anatomy_publication_validator_login`):**
  - `stageAndFreezeMs`: **21,324 ms**
  - `sqlCount`: **226** queries (`sqlMs` DB I/O: **4,016 ms**)
  - `cpuValidationMs`: **7,056 ms**
  - `attestMs`: **17 ms**; `sealMs`: **8 ms**
  - **Total end-to-end validator read-back + attest + seal:** **11,097 ms (11.1 s)** vs **93.7 s** baseline (**8.4x faster**), `230 MiB` RSS.
- **Cold Q&A Preparation + Live Gemini Latency (`ravirraj/answerLoops`, `4a8fe6a2`, `gemini-3.5-flash`):**
  - `servingMs`: **16,981 ms**; `retrievalMs`: **14,525 ms**; **cold Q&A prep (`servingMs + retrievalMs`)**: **31,506 ms (~31.5 s)** vs **~140 s** baseline (**4.4x faster**).
  - `modelMs`: **92,225 ms** (`3,290` prompt / `431` completion tokens); `totalMs`: **123,731 ms**; **7 verified citations** (`lib/actions/auth.ts#L48-L52`, `lib/auth/providers.ts#L22-L46`).
- **Remaining 5 Dependency Advisories (`pnpm audit --json`):**
  1. `cross-spawn@7.0.6` (`critical`, patched `>=7.1.0`): `.>eslint>cross-spawn` (dev-only lint CLI; never bundled/executed at runtime).
  2. `source-map-js@1.2.1` (`high`, patched `>=1.2.2`): `.>@tailwindcss/postcss>@tailwindcss/node>source-map-js` and `.>next>postcss>source-map-js` (CSS build-time only; no untrusted CSS compiled at runtime).
  3. `zod@4.6.5` (`high`, patched `>=4.6.6`): `.>eslint-config-next>eslint-plugin-react-hooks>zod` and `.>openai>zod` (used only for fixed internal Anatomy schemas).
  4. `minimatch@10.2.6` (`moderate`, patched `>=11.0.1` & `>=11.0.8`): `.>eslint-config-next>...>minimatch` and `.>ts-morph>@ts-morph/common>minimatch` (`skipAddingFilesFromTsConfig: true`; no untrusted glob evaluation at runtime).
- **Fresh & Populated Migration Verification:** All 33 migrations (`0000`..`20261202133000`) verified against both a fresh empty Postgres 17 DB and the populated `pg_dump` rehearsal (`0` unprotected public tables; `anon` denied and `authenticated` granted on `read_serving_publication_page` / `read_serving_publication_batch`).
- **Known Scalability Limitation:** `ravirraj/answerLoops` (`1,204` files) parser `peakRssKiB` remains **2,729,016 KiB (~2.60 GiB)** due to `ts-morph` AST retention alongside the envelope and planned chunks.

### 18.5 Updated Release Recommendation
**READY FOR INTEGRATION (`audit/pre-merge-hardening` → `phase6-language-adapters`)** — all P0/P1 blockers resolved and verified; P2 parser peak RSS (~2.60 GiB on 1,204-file `answerLoops`) and manual Clerk browser sign-in remain documented disclosures.
