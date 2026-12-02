# Anatomy Local MVP v1

> **Historical checkpoint & native runbook:** Accepted November 22, 2026 for
> the verified small-repository workflow (`sindresorhus/p-limit`). Subsequent
> Phase 7 work added bounded metadata fragmentation and large-repository
> support for pinned `ravirraj/answerLoops`; see
> [LARGE_REPOSITORY_VALIDATION.md](LARGE_REPOSITORY_VALIDATION.md) for current
> large-repository measurements and [DOCKER_DEVELOPMENT.md](DOCKER_DEVELOPMENT.md)
> for the primary Docker workflow.

This checkpoint applies to branch `phase6-language-adapters`, based on
`be7ef0309db7ec83ab5f34b77f0ef21acb0c16f4`.

## Supported scope

- Sign in through Clerk, select a Clerk organization, and submit a small public
  GitHub JavaScript or TypeScript repository by URL.
- Resolve the repository to a Git revision, parse it into the ParseResult v7
  map and supported SemanticFacts v1, then stage, freeze, independently
  validate, attest and atomically seal the publication.
- Open the map, ask a repository question using the configured live model,
  and open a verified, highlighted source range from the serving publication.
  Earlier analyses without SemanticFacts use their existing compatibility path.
- Rerun an analysis and recover from a failed submission. A completed result
  remains available during replacement. Reload the dashboard after a rerun
  if it still displays the previous publication.

The real-browser acceptance fixture was
`https://github.com/sindresorhus/p-limit`. Its fresh Gemini answers cited
`index.js:21` and `test.js:25–26`, and both excerpts highlighted the exact
source. A missing GitHub repository failed visibly during fetch. See the
[Batch 5 evidence](PROJECT_STATE.md).

### Limits

- Small means the analysis fits the current producer, writer and read-back
  budgets. There is no guaranteed cutoff by file count. Private repositories
  and production deployment are outside this acceptance.
- The MVP admits JavaScript and TypeScript. The vendored Tree-sitter grammars
  are parser infrastructure. They do not add production language support.
  JS/TS SemanticFacts cover supported declarations and resolved internal
  imports. Calls, references and type relationships have known coverage gaps.
- `answerLoops` exceeded the 500,000-node SemanticFacts guard (796,821
  measured nodes). Its base-only plan also tried to write a 17,426,955-byte
  metadata operation against the 524,288-byte per-transaction limit.
  Both failures remain in place. [Measured limits](PROJECT_STATE.md)
- Live-model answers depend on provider availability and may give imprecise
  citations. Citation verification checks publication, hash, path and served
  line ranges. It does not establish that every claim follows from the
  cited text. Managed Q&A also reconstructs a bounded validated envelope.
- The slow-Q&A check reproduced token expiry against live Clerk and local
  PostgREST and verified renewed access. Delay and publication turnover are
  covered by automated tests. The two accepted browser asks were ordinary
  live requests.

## Start a fresh local development session

Use PowerShell from the repository root. The accepted run used Node
24.21.0, pnpm 10.32.1, Docker Desktop with Linux containers, and Supabase CLI
2.121.0. Put `supabase`, `docker`, `node`, and `pnpm` on the session PATH.
This runbook uses the repository's default local Supabase project and ports.

1. Install the pinned dependencies and create a local environment file only
   if one does not exist.

   ```powershell
   pnpm install --frozen-lockfile
   if (-not (Test-Path -LiteralPath .env.local)) {
     Copy-Item -LiteralPath .env.example -Destination .env.local
   }
   notepad .env.local
   ```

   Set the Clerk publishable and secret keys, the four sign-in/sign-up
   route values from the example, and the provider key and model settings.
   The verified model used Google’s OpenAI-compatible endpoint
   `https://generativelanguage.googleapis.com/v1beta/openai/` with
   `AI_MODEL_QUESTION=gemini-3.5-flash` and `AI_API_KEY`.
   Enable Clerk organizations and the Supabase integration. The Clerk
   development domain must match the enabled Clerk provider in
   `supabase/config.toml`, and the selected organization session token must
   carry `role: "authenticated"` and the configured `org_name` claim.
   See [Clerk configuration](development.md#31-clerk).

2. Start Supabase and apply pending local migrations. A blank database needs
   all **28** migrations in `supabase/migrations`, through
   `20261122031157_managed_ingestion.sql`. The nine Phase 6 migrations start
   at `20261115000000_semantic_schema.sql`. An existing local database needs
   only its pending migrations. Inspect the list before applying them.

   ```powershell
   supabase start
   supabase migration list --local
   supabase migration up --local
   supabase migration list --local
   ```

   Do not reset a database with data you want to keep. For this runbook use
   loopback API port 54321 and PostgreSQL port 54322. In the default stack,
   reach the database administrator console with:

   ```powershell
   docker exec -it supabase_db_cartograph psql -X -U postgres -d postgres
   ```

3. On first setup, provision the validator login in that console. The
   migrations supply the NOLOGIN authority `anatomy_publication_validator`.
   Use a new private password when prompted.

   ```sql
   CREATE ROLE anatomy_publication_validator_login
     LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
   GRANT anatomy_publication_validator TO anatomy_publication_validator_login;
   ```

   ```text
   \password anatomy_publication_validator_login
   \q
   ```

   If the login exists, use its configured password and verify it inherits
   only `anatomy_publication_validator`. The validator checks its identity
   at connection time. Use direct PostgreSQL, with a bare DSN containing no
   query string. Non-loopback setups require verified TLS and can supply
   `ANATOMY_PUBLICATION_VALIDATOR_DATABASE_CA`. The separate annotation
   writer is optional for this repository Q&A workflow.

4. Set local API and validator credentials in the PowerShell process so
   any other Supabase URL in `.env.local` is overridden. Enter the password
   you configured in step 3.

   ```powershell
   $localStatus = supabase status -o json | Out-String
   if ($LASTEXITCODE -ne 0 -or $localStatus.IndexOf('{') -lt 0) {
     throw 'Local Supabase status unavailable'
   }
   $local = $localStatus.Substring($localStatus.IndexOf('{')) | ConvertFrom-Json
   if ($local.API_URL -ne 'http://127.0.0.1:54321') {
     throw 'Unexpected local Supabase endpoint'
   }
   $env:NEXT_PUBLIC_SUPABASE_URL = $local.API_URL
   $env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = $local.PUBLISHABLE_KEY ?? $local.ANON_KEY
   $env:SUPABASE_SECRET_KEY = $local.SECRET_KEY ?? $local.SERVICE_ROLE_KEY
   if (-not $env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY -or -not $env:SUPABASE_SECRET_KEY) {
     throw 'Local Supabase keys are missing'
   }
   $validatorPassword = Read-Host 'Local publication validator password' -MaskInput
   $encoded = [Uri]::EscapeDataString($validatorPassword)
   $env:ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL = "postgresql://anatomy_publication_validator_login:${encoded}@127.0.0.1:54322/postgres"
   Remove-Variable validatorPassword, encoded, local, localStatus
   pnpm dev --hostname localhost --port 3000
   ```

   `pnpm dev` now checks the configured local API against this checkout's
   Supabase CLI project, applies pending migrations with `migration up --local`,
   then starts Next.js. Keep the CLI installed and run `supabase start` first.
   Missing/offline/mismatched services or migration errors stop local startup.
   Hosted APIs retain the app flow but skip automatic migrations; hosted changes
   remain explicit. No reset, history repair or seeds are run. See
   [startup migration verification](DEV_STARTUP_MIGRATIONS.md).

5. Open `http://localhost:3000`, sign in, select an organization and enter
   `github.com/sindresorhus/p-limit`. Click **Analyse**, then open **Ask
   Repository (Q&A)**. Ask where `resumeNext` checks the concurrency limit.
   Click its line citation and confirm the highlighted implementation.
   **Re-run** creates a new publication. Reload the map if it still shows
   the previous one.

## Release contents and suggested commit order

### Upgrade the existing local cartograph database

Use the existing Supabase project at ports 54321 and 54322. Stop Anatomy
and wait for any running analysis to finish so the backup and migration run
without concurrent app writes. Keep Supabase running.

```powershell
supabase status
supabase migration list --local
docker exec supabase_db_cartograph psql -X -U postgres -d postgres -Atc "select count(*), max(version) from supabase_migrations.schema_migrations"
```

Expect `19|20261109000000` for the base described in this checkpoint.
If another migration history appears, reconcile it before applying changes.
Create and inspect a custom-format database backup outside the repository.

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$containerBackup = "/tmp/cartograph-before-phase6-$stamp.dump"
$backup = Join-Path $env:USERPROFILE "cartograph-before-phase6-$stamp.dump"
docker exec supabase_db_cartograph pg_dump -U postgres -d postgres -Fc -f $containerBackup
if ($LASTEXITCODE -ne 0) { throw 'Database backup failed' }
docker exec supabase_db_cartograph pg_restore --list $containerBackup
if ($LASTEXITCODE -ne 0) { throw 'Backup archive check failed' }
docker cp "supabase_db_cartograph:${containerBackup}" $backup
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $backup)) { throw 'Backup copy failed' }
supabase migration up --local
if ($LASTEXITCODE -ne 0) { throw 'Migration stopped. Inspect the failure before retrying.' }
supabase migration list --local
docker exec supabase_db_cartograph psql -X -U postgres -d postgres -Atc "select count(*), max(version) from supabase_migrations.schema_migrations"
```

Expect `28|20261122031157`. Keep the backup private. If you need to
inspect a restore, use a separate disposable database.

Provision the dedicated login and configure the loopback connection as in
steps 3–4 above. Before starting the app, verify the role:

```powershell
docker exec supabase_db_cartograph psql -X -U postgres -d postgres -Atc "select rolcanlogin, rolsuper, rolbypassrls, pg_has_role(rolname, 'anatomy_publication_validator', 'USAGE'), has_function_privilege(rolname, 'public.seal_publication(text,uuid,uuid,bigint,uuid,uuid)', 'EXECUTE'), has_function_privilege(rolname, 'public.claim_managed_ingestion(uuid)', 'EXECUTE') from pg_roles where rolname = 'anatomy_publication_validator_login'"
```

Expect `t|f|f|t|t|f`. Start the app and verify a small repository can
seal and answer a question. This upgrade uses the existing project and its
data volumes.

### Commit boundaries

Use the following read-only commands to enumerate every changed path,
including the existing Phase 6 foundation commit. Review the staged
manifest again after staging is explicitly approved.

```powershell
git log --oneline f14bb71..HEAD
git diff --name-status f14bb71..HEAD
git diff --name-status
git ls-files --others --exclude-standard
git diff --cached --name-status
```

1. **Parser foundation and compatibility.** Keep existing `be7ef03` intact.
   Stage the subsequent language-dispatch, Tree-sitter assets and packaging,
   symbol compatibility, and their tests together.
2. **Semantic publication lifecycle.** Stage the SemanticFacts producer,
   codecs, writer, validation, attestation, caller-authorized reads, the
   schema and lifecycle migrations, DB types and their tests together.
3. **Managed production ingestion.** Stage the run lease, production
   validator, final managed-ingestion migration, configuration and ingress
   tests with their matching generated DB type changes.
4. **Pinned Q&A and local MVP stabilization.** Stage scoped retrieval,
   publication-aware caching, cited source excerpts, request-token renewal,
   progress recovery, verification and the release documentation. Shared
   files such as `package.json`, `next.config.ts` and database types need
   per-boundary hunk review. Combine adjacent batches if a proposed boundary
   cannot build and test independently.

Leave `.claude/settings.local.json`, `.env.local`, validator passwords,
Supabase local metadata and volumes, disposable reports or logs, `.next`,
`node_modules`, generated Next types and TypeScript build state out of any
future commit. The lockfile, checked-in Supabase type contract and writer
catalog, and nine pinned WASM grammar assets with their license and integrity
metadata are intentional release inputs.

## Final checkpoint

- HEAD remained `be7ef03`. The path inventory covered 18 paths in the
  committed Phase 6 foundation, 35 modified tracked paths and 91 untracked
  files, or 134 distinct paths. The index was empty. The local Claude
  settings file is the explicit untracked exclusion.
- The secret scan compared configured local values and common credential
  patterns without printing values. The only credential-pattern matches
  were the fixed loopback database assertions in the disposable test
  harnesses. Keep the local artifacts above out of any future staging action.
- The disposable MVP database had 28 applied migrations and the correct
  validator login. It could execute seal and could not claim ingestion.
  The default `cartograph` database had 19 migrations, last
  `20261109000000`, and no validator login. Apply the nine pending migrations
  locally and provision the login before using that stack for ingestion.
  The checkpoint applied no migrations and changed no database data.
- The final full test suite, typecheck, production build and budget suite
  exited zero. Lint reported zero errors and 56 existing warnings. The
  documentation links and `git diff --check` passed.
