# Development startup migrations

Approved 2026-12-02: check/apply pending migrations when starting the local
development environment. Reuse the Supabase CLI and Docker bootstrap; no new
migration engine, schema changes or application publication changes.

Policy: planning `compact`, context `dependency`, verification `impact`,
delegation `none`; reasons: development entrypoints, migration ordering and
local target safety. Scope: startup scripts, Docker command, tests and runbooks.

## Commands and guarantees

- Native: `supabase start`, then `pnpm dev --hostname localhost --port 3000`.
  Installed Next's environment loader retains `.env*` precedence. Local API
  origin must match the CLI's project before `migration up --local --yes` runs.
  Missing CLI, disconnected DB, bad status, mismatch or migration failure blocks
  Next startup. CLI status/credential output is captured rather than printed.
- Docker: `pnpm dev:docker` (optional Compose flags, e.g. `-p my-project`).
  Stop app -> build -> one-shot existing bootstrap -> app start/health.
  Bootstrap already starts isolated Supabase, migrates, verifies REST readiness
  and verifies the restricted validator. A failed step stops the sequence.
  The app gets no Docker socket or database migration credentials.
- Docker-only host commands remain in [DOCKER_DEVELOPMENT.md](DOCKER_DEVELOPMENT.md).
  Plain container restart/start bypasses bootstrap; use the documented startup
  command for automatic migrations. New files after startup are checked at the
  next startup, not by a background watcher.
- Hosted databases are never automatically migrated; hosted native development
  still starts with an explicit skip notice. Production build/start are unchanged.
- CLI migration history determines pending/order and per-migration transactions.
  No reset, seed, linked-project write, include-all, history repair or data removal
  is added. Applied migrations are not rewritten. Earlier successful migrations
  remain if a later one fails. Correct the failed migration and restart.
- Run one startup/migration operation per development database at a time.
  This does not add a distributed startup lock. Back up valuable local data
  before running newly pulled migrations: automatic application cannot make an
  arbitrary migration's SQL non-destructive.

CLI behavior reference: [Apply pending migrations](https://supabase.com/docs/reference/cli/supabase-migration-up).
Pinned Docker CLI 2.121.0 flags were verified with `--help`; no CLI upgrade.

## Verification

Focused startup tests: 9/9 pass. Before entrypoint wiring, 7/8 pass and the
entrypoint regression fails (`%TEMP%/anatomy-dev-startup-before.log`). Checks
cover each-start execution, target mismatch, unavailable services, failure and
retry, credential-output isolation, hosted skip, production rejection and
Docker ordering/failure gating. The added ninth check rejects a different
backend API override before any migration. Included in `pnpm test`.

Real CLI/Postgres lifecycle: `scripts/test-dev-migrations-db.mjs`, opt-in with
`ANATOMY_TEST_DATABASE_CONTAINER=supabase_db_supabase-anatomy-phase7-check`.
Five checks pass: fresh apply, new pending migration with preserved sentinel,
repeat no-op, failed migration schema/history rollback, corrected retry.
Creates and removes only its own new database in the disposable stack; existing
project database contents are not changed. Local test transport uses the
existing non-TLS bridge; the first run correctly rejected the TLS default.

Real `pnpm dev:docker -p anatomy-phase7-check` exits 0: migrations, REST readiness,
restricted validator authentication and app health pass. Ports 55531/55532/3001
were set explicitly, retaining the existing isolated project's volumes. Log:
`%TEMP%/anatomy-auto-migrate-docker.log`. Full `pnpm test`, `pnpm typecheck`,
`pnpm lint` and `pnpm build` exit 0. Lint has 0 errors/56 existing warnings;
build has the three existing filesystem tracing warnings. Logs:
`%TEMP%/anatomy-auto-migrate-{test,types,lint,build}.log`.
Windows is the tested host; Linux/macOS remain unverified.
Native host has no Supabase CLI installed in this session, so native process
startup with a real local CLI is not claimed; its target/failure logic is tested,
and the migration operation is exercised with the pinned real CLI above.
Actual native entrypoint exits 1 with the expected missing-CLI message before
Next starts (`%TEMP%/anatomy-auto-migrate-native.log`).

Final repeat of the Docker command also exits 0 and reaches healthy without
reapplying existing migrations. Real DB lifecycle output is retained in
`%TEMP%/anatomy-auto-migrate-db.log`. Documentation checker: 311 relative links
across 43 Markdown files pass; `git diff --check` passes. Budget suites were not
rerun because no analysis/retrieval/publication budgets changed.

Files for this task: `scripts/dev.mjs`, `scripts/dev-docker.mjs`,
`scripts/dev-startup.mjs`, `scripts/test-dev-startup.mjs`,
`scripts/test-dev-migrations-db.mjs`, `package.json`, `Dockerfile`, `README.md`,
this report, Docker/native runbooks and the required project-state,
roadmap, decisions, architecture, feature/task documents. No dependencies added
or lockfile changes. Existing uncommitted Phase 7/graph work is retained.
Branch remains `phase6-language-adapters` at `ee15048`; index empty, 85 dirty
paths (75 before this task). No local environment/credential files changed.

VERDICT: PASS — scoped Windows Docker startup and automated migration behavior;
native successful CLI startup and Linux/macOS host behavior remain unverified.

No commit, push, reset, clean, merge or deployment authorized/performed.
