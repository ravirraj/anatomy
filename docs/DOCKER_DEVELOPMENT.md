# Docker development

Use Docker Desktop in Linux-container mode on Windows or macOS, or Docker
Engine with the Compose plugin on Linux. Git and Docker are the only local
installations. The first build downloads Node, pnpm, application dependencies,
and the Supabase CLI and service images.

Windows Docker Desktop is the verified host setup for the container and
backend checks below. Linux and macOS host setups remain unverified.
For the native Node.js and Supabase CLI setup, follow the
[Local MVP runbook](LOCAL_MVP_V1.md). Both setups use separate configuration
and database state.

1. Copy `.env.docker.example` to `.env.docker.local` with your editor,
   `cp .env.docker.example .env.docker.local`, or PowerShell
   `Copy-Item .env.docker.example .env.docker.local`.
2. Set `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` from the same
   Clerk development instance. Enable Organizations and the Supabase
   integration, which adds the authenticated role to session tokens. The
   setup derives the Clerk issuer from the publishable key. See the
   [Clerk integration instructions](https://supabase.com/docs/guides/auth/third-party/clerk).
3. Set `AI_API_KEY` using Google AI Studio. The endpoint and the three Gemini
   models are set in the example and can be overridden there. The key stays
   in the app process and is excluded from the Docker build context.

With Node/pnpm available, use the migration-first daily startup command:

```sh
pnpm dev:docker
```

It stops the app, rebuilds source snapshots, runs the existing bootstrap to
completion, then starts the app and waits for health. Every invocation checks
pending migrations, including after a pull. Compose options such as
`pnpm dev:docker -p anatomy-my-checkout` select the same isolated project for
all steps. Set port overrides consistently when using a custom project.

For Docker-only hosts (no Node/pnpm installed), the equivalent is:

```sh
docker compose --env-file .env.docker.local stop anatomy
docker compose --env-file .env.docker.local build
docker compose --env-file .env.docker.local run --rm --no-deps bootstrap
# Continue only if bootstrap exits successfully:
docker compose --env-file .env.docker.local up --no-deps --force-recreate --wait -d anatomy
docker compose --env-file .env.docker.local ps -a
```

Bootstrap exits successfully after Supabase starts, migrations are up to
date, the Data API responds, and the validator authenticates with the expected
privileges. The app then starts and becomes healthy. Open
[http://localhost:3000](http://localhost:3000), sign in, choose an organization,
and submit `github.com/sindresorhus/p-limit`. When its dashboard loads,
ask how the concurrency limit is enforced and open a cited source line.

## Services and local credentials

The bootstrap container uses the host Docker socket to run the pinned
Supabase CLI against its own project on the Compose network. Run this only
from a trusted checkout. Docker socket access gives the bootstrap container
control over the local Docker engine. If your Docker context uses a different
Unix socket, use a Compose override to mount that socket at
`/var/run/docker.sock`. The app container has no socket access.

Supabase uses its standard local development API keys and Postgres credentials.
Keep its published ports on loopback. Defaults are `55421` for the browser-facing
Supabase gateway and `55422` for Postgres. Inside Compose, the app uses the
Supabase gateway container name. The validator uses a private loopback
relay to the database over the Compose bridge, with its own restricted
Postgres login. Compose keeps external credentials outside the image.
Avoid printing resolved Compose configuration when the env file is loaded.

The CLI-managed database data volume and the Compose runtime credential volume
persist across stops. The rendered Supabase configuration lives inside the
bootstrap container. The checkout's `supabase/config.toml` and any existing
`cartograph` database are independent. Use a unique `COMPOSE_PROJECT_NAME`
and different free ports for additional isolated checkouts. On a Docker
installation shared with untrusted users, use a dedicated Docker engine for
this development stack.

## Daily commands

```sh
docker compose --env-file .env.docker.local logs -f anatomy
docker compose --env-file .env.docker.local logs bootstrap
docker compose --env-file .env.docker.local ps -a
docker compose --env-file .env.docker.local stop anatomy
docker compose --env-file .env.docker.local run --rm --no-deps bootstrap stop
```

Run `pnpm dev:docker` again after a stop or pull. It applies pending migrations
through the Supabase CLI and checks the existing validator login. Source
snapshots are rebuilt before checking. A raw `docker compose restart anatomy`
or Docker Desktop start button does not run bootstrap; use the documented
startup command. Migration failure leaves the app stopped. Correct the error
and rerun startup. Avoid `down -v` and any Supabase reset. Run only one startup
operation per development database at a time.
See [startup migration verification](DEV_STARTUP_MIGRATIONS.md).

Run application gates in disposable Compose containers. The production
build uses the runtime environment so no Clerk, Gemini, or validator secret
needs to become a Docker build argument.

```sh
docker compose --env-file .env.docker.local run --rm --no-deps anatomy pnpm test
docker compose --env-file .env.docker.local run --rm --no-deps anatomy pnpm test:budget
docker compose --env-file .env.docker.local run --rm --no-deps anatomy pnpm typecheck
docker compose --env-file .env.docker.local run --rm --no-deps anatomy pnpm lint
docker compose --env-file .env.docker.local run --rm --no-deps anatomy pnpm build
```

## Backup and restore

Stop Anatomy and wait for any active work before backing up. Keep Supabase
running for the backup. Commands below use the default project name; replace
it when using a custom Compose project.

```sh
docker exec supabase_db_supabase-anatomy-docker pg_dump -U postgres -d postgres -Fc -f /tmp/anatomy.dump
docker exec supabase_db_supabase-anatomy-docker pg_restore --list /tmp/anatomy.dump
docker cp supabase_db_supabase-anatomy-docker:/tmp/anatomy.dump ./anatomy.dump
```

Store the dump privately outside the checkout. Rehearse in an isolated
Compose project with the same Supabase Postgres version. Stop its Anatomy
app and use a new scratch database. In this example, replace
`<scratch-container>` with that project's database container name and use
a fresh target database name if `anatomy_restore_check` is already taken.

```sh
docker cp ./anatomy.dump <scratch-container>:/tmp/anatomy.dump
docker exec <scratch-container> createdb -U postgres -T template0 anatomy_restore_check
docker exec <scratch-container> sh -ec 'pg_restore --list /tmp/anatomy.dump >/tmp/anatomy-restore.list; grep -v "EVENT TRIGGER - ensure_rls postgres$" /tmp/anatomy-restore.list >/tmp/anatomy-restore-main.list; grep "EVENT TRIGGER - ensure_rls postgres$" /tmp/anatomy-restore.list >/tmp/anatomy-restore-rls.list'
docker exec <scratch-container> pg_restore -U supabase_admin --exit-on-error --single-transaction -d anatomy_restore_check -L /tmp/anatomy-restore-main.list /tmp/anatomy.dump
docker exec <scratch-container> pg_restore -U postgres --exit-on-error --single-transaction -d anatomy_restore_check -L /tmp/anatomy-restore-rls.list /tmp/anatomy.dump
docker exec <scratch-container> psql -X -U postgres -d anatomy_restore_check -Atc "select count(*) from supabase_migrations.schema_migrations; select evtowner::regrole from pg_event_trigger where evtname='ensure_rls';"
```

Stop on any failure. The separate event-trigger restore preserves the
original `postgres` owner. Compare migration counts, publication records,
and tenant access with the source before planning a full recovery.
The validator login is scoped to the Docker stack and its password is in
the runtime volume. Preserve that volume with a full stack backup.

For data from the existing CLI-managed `cartograph` database, take and
validate a backup first using the [Local MVP runbook](LOCAL_MVP_V1.md).
Rehearse a restore on a separate matching Supabase stack, apply the pending
migrations there, and check tenant access and serving publications before
importing any data. Keep the source database and backup during the rehearsal.

## Troubleshooting

- **`/usr/bin/env: 'node\r': No such file or directory`.** The Linux Docker
  wrapper was copied with Windows CRLF line endings. Git now pins that wrapper
  to LF and the bootstrap image normalizes it during build. After pulling this
  fix, rerun `pnpm dev:docker` (or the Docker-only build/start sequence above).
  No database reset or volume deletion is needed.
- **Bootstrap failed.** Check `logs bootstrap`, available Docker disk
  space, and port conflicts. The first start may take several minutes.
- **Clerk login or Supabase access fails.** Confirm the two Clerk keys are
  from the same development instance and the Clerk Supabase integration is
  enabled. Sign out and back in after changing the session-token claims.
  Stop Anatomy and its isolated Supabase project before switching Clerk
  instances, then run startup again.
- **No live progress.** Check that the browser can reach
  `http://localhost:55421` and establish the Realtime websocket. Compose
  logs for Anatomy and Docker logs for the project-specific Supabase
  containers show failures.
- **Gemini answers fail.** Check the configured key, model availability and
  quota. Keep the key out of screenshots, logs, and shell history.
- **Answer cut off by the completion-token limit.** The app refuses truncated
  answers instead of serving or caching them. Its error now reports the actual
  requested cap, which can be lower than the 3,500-token Q&A task target:
  unverified models default to 1,500 output tokens. Docker forwards optional
  `AI_CONTEXT_WINDOW_TOKENS` and `AI_MAX_OUTPUT_TOKENS` from the env file; leave
  them blank unless verified for your authorized provider/model. Invalid values
  still fail validation, and raising the profile ceiling does not raise the task
  cap. Q&A defaults to concise answers; explicitly requesting extensive detail
  can still exceed the configured limit. Provider reasoning may also consume
  generation budget, so visible answer length alone does not establish usage.
- **An analysis exceeds its budget.** Use the small JS/TS repository above.
  The [Local MVP runbook](LOCAL_MVP_V1.md) records the larger-repository limits.

## Verification on Windows Docker Desktop

The isolated `anatomy-docker-fresh` project was built from a source image
without host Node modules and started with a blank database. Both published
Supabase ports were bound to loopback. Anatomy was healthy and `/sign-in`
returned HTTP 200. All 28 migrations were applied through
`20261122031157`. A real GitHub analysis of `p-limit` completed in 8.3 s.
The separate validator attested and sealed both the initial publication and
the 7.5 s replacement. A failed GitHub fetch between the two runs preserved
the first serving publication.

The live answer generator used the same public revision's `index.js`
from inside the application image. Gemini returned an uncached response in
33.4 s with implementation citations. In a separate authenticated Windows
browser run, Clerk sign-in, repository submission, and dashboard load
succeeded. The first live Gemini Q&A request completed in 7.45 s and cited
`index.js:21`. The user confirmed the citation click, and the server logged
the request for that pinned source line. The browser-triggered re-run
produced a second independently attested, sealed publication and switched
the serving pointer to it. The user saw no progress feedback during this
replacement run. Reload the dashboard after a re-run if it still shows the
previous result. Linux and macOS host runs remain unverified.

The containerized commands above passed `test`, `test:budget`,
`typecheck`, `lint` (0 errors, 56 existing warnings), and `build`.
The full suite first exposed fixture snapshots with hard-coded Windows
paths. The fixture comparison now normalizes paths inside the fixture
checkout. ParseResult serialization is unaffected.

A complete stop and second startup preserved 28 migration records, both
attestations, and the active replacement publication. A custom-format
backup restored into a scratch database with both attestations, all 28
migration records, and the RLS event trigger owned by `postgres`.
