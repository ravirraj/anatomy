# Run without Docker

[Back to README](../README.md#getting-started)

Your PC runs the app. Supabase Cloud runs the database and backend services.
Analysis still uses your PC, so start with small repositories.

**Status:** the full hosted setup is not yet verified. The app requires a
reachable **direct database connection**; an IPv4-only network may block setup.

**Joining an existing team?** Ask the maintainer for development access and
`.env.local` values through a private channel. Skip steps 2 and 3 if the team
has already completed them.

## 1. Install and download

Install **Git**, **Node.js 24** and **pnpm 10.32.1**. Open PowerShell:

```powershell
git clone https://github.com/ravirraj/anatomy.git
cd anatomy
```

Switch to your team's development branch, then run:

```powershell
pnpm install --frozen-lockfile
Copy-Item .env.example .env.local
```

If `.env.local` already exists, keep it instead of overwriting it.

## 2. Set up Supabase once

Create a separate **development project** in the
[Supabase dashboard](https://supabase.com/dashboard), using PostgreSQL 17.
Save its database password. Under **Connect**, copy the direct database host
and check it in PowerShell:

```powershell
Test-NetConnection db.YOUR_PROJECT_REF.supabase.co -Port 5432
```

Replace the host with yours. Continue only if `TcpTestSucceeded` is `True`.
Credentials and TLS will also need to work when the app connects.
Then complete **First project setup** below before moving to step 3.

<details>
<summary>Connection failed? Read this first</summary>

Supabase's direct endpoint normally requires IPv6. A paid IPv4 add-on is another
option. Its free IPv4 session pooler is currently incompatible with our
validator's required username; supporting it needs a code change.
See [connection options](https://supabase.com/docs/guides/database/connecting-to-postgres).

</details>

<details>
<summary>First project setup: create the tables and database logins</summary>

From the repo folder, run these with your new development project's reference.
Use `--help` to inspect each command first. The CLI does not start Docker.

```powershell
pnpm dlx supabase@2.121.0 login
pnpm dlx supabase@2.121.0 link --project-ref YOUR_DEV_PROJECT_REF
pnpm dlx supabase@2.121.0 db push --dry-run
```

Check the target project and preview before applying:

```powershell
pnpm dlx supabase@2.121.0 db push
pnpm dlx supabase@2.121.0 migration list
```

If a migration fails, stop and investigate. Do not reset, skip migrations or
repair history to bypass it. Hosted migrations have not yet been verified.

Next, open the development project's **SQL Editor**. On a fresh project, replace
the password placeholders with different private passwords and run:

```sql
CREATE ROLE anatomy_publication_validator_login
  LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION
  PASSWORD 'YOUR_PRIVATE_VALIDATOR_PASSWORD';
GRANT anatomy_publication_validator TO anatomy_publication_validator_login;

CREATE ROLE anatomy_annotation_writer_login
  LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION
  PASSWORD 'YOUR_DIFFERENT_PRIVATE_ANNOTATION_PASSWORD';
GRANT anatomy_annotation_writer TO anatomy_annotation_writer_login;
```

The first login validates analyses; the second saves AI file classifications.
Each must inherit only its corresponding authority. Verify/reuse existing
logins instead of dropping them. Do not grant administrator privileges or use
the administrator's connection URL in the app. Keep this SQL private.

</details>

## 3. Set up Clerk once

In the [Clerk dashboard](https://dashboard.clerk.com), create a **development
application**. Enable Organizations and a sign-in method.

In **Sessions → Customize session token**, add this alongside existing claims:

```json
{ "org_name": "{{org.name}}" }
```

Activate [Connect with Supabase](https://dashboard.clerk.com/setup/supabase).
Then, in Supabase **Authentication → Third-Party Auth**, add **Clerk** using
that Clerk application's domain. Sessions must include `role: "authenticated"`.
Use the current third-party integration, not the deprecated JWT-template setup.

## 4. Fill in `.env.local`

Open the file in your editor. Keep its existing sign-in route settings.

| Values | Where to get them |
|---|---|
| Clerk keys | Clerk → API Keys, from the same development app |
| Supabase URL and keys | Your development project's API settings |
| Direct database host | Supabase → Connect → Direct connection |
| Database login passwords | The two logins created in step 2 |
| AI configuration | Your authorized provider account or the team's configuration |

Fill in the matching entries:

```dotenv
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=YOUR_CLERK_PUBLISHABLE_KEY
CLERK_SECRET_KEY=YOUR_CLERK_SECRET_KEY
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_KEY
SUPABASE_SECRET_KEY=YOUR_SUPABASE_SECRET_KEY

ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL=postgresql://anatomy_publication_validator_login:ENCODED_PASSWORD@db.YOUR_PROJECT_REF.supabase.co:5432/postgres
ANATOMY_ANNOTATION_DATABASE_URL=postgresql://anatomy_annotation_writer_login:ENCODED_PASSWORD@db.YOUR_PROJECT_REF.supabase.co:5432/postgres
LANGSMITH_TRACING=false
```

Replace each `ENCODED_PASSWORD` with that login's URL-encoded password.
Keep `.env.local` private and out of Git. Never prefix secret keys with
`NEXT_PUBLIC_`.

<details>
<summary>AI settings and database connection details</summary>

For a custom AI provider, fill `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL_EXPLAIN`,
`AI_MODEL_CLASSIFY` and `AI_MODEL_QUESTION` with its supported model names.
Alternatively, set `OPENAI_API_KEY` for the default provider. See
[.env.example](../.env.example) for custom model limits and optional settings.

Database URLs must have no query string, including no `?sslmode=require`.
The app verifies TLS automatically. If a custom CA is needed, supply its PEM
text through `ANATOMY_PUBLICATION_VALIDATOR_DATABASE_CA` and
`ANATOMY_ANNOTATION_DATABASE_CA`; do not disable verification.

Remove old Docker-only `ANATOMY_SUPABASE_INTERNAL_URL` settings and shell
environment overrides that replace your hosted values. The app reads
`.env.local`, not `.env.docker.local`.

</details>

## 5. Start the app

```powershell
pnpm dev
```

Open **http://localhost:3000**, sign in and select/create an organization.
Analyse `github.com/sindresorhus/p-limit`. Check that the map loads, a repository
question returns an answer, and its citation opens the source lines. Try a file
explanation/classification too. Sign-in alone does not verify the full setup.

**Every day:** run `pnpm dev`; stop with **Ctrl+C**. No Docker startup needed.
After pulling database changes, coordinate with the maintainer and preview/apply
hosted migrations using step 2; they are not applied automatically.

<details>
<summary>Troubleshooting</summary>

| Problem | Check |
|---|---|
| Analysis cannot finish | Direct database connection, validator login and TLS |
| Login works but data does not load | Clerk provider, active organization and token claims; sign out and back in after claim changes |
| AI answers fail | Provider key, model access and quota |
| PC still lags | Small repositories, one analysis at a time; parsing still runs locally |

Do not run local/disposable database integration suites against a shared hosted
project. Do not run `supabase start` or `pnpm dev:docker` for this workflow.

</details>
