<div align="center">

# Anatomy

**Turn any public TypeScript or JavaScript repository into an interactive dependency map.**

Paste a repository URL. Anatomy parses the source for real, folds it into
folders, draws the imports as edges, and answers questions about the structure —
without ever guessing that two files are connected.

</div>

---

## Docker quick start

Install Git and Docker with Compose, then clone the repository and copy
`.env.docker.example` to `.env.docker.local`. Fill in your Clerk development
keys and Gemini API key. Enable Organizations and the Supabase integration
in your Clerk instance. From the checkout, run:

```sh
docker compose --env-file .env.docker.local up --build -d
```

Open [Anatomy](http://localhost:3000), sign in, choose an organization, and
submit `github.com/sindresorhus/p-limit`. See the [Docker development guide](docs/DOCKER_DEVELOPMENT.md)
for status, upgrades, troubleshooting, and backups.

For daily migration-first startup with Node/pnpm installed, use `pnpm dev:docker`.
It rebuilds, applies pending migrations through the existing bootstrap, and
starts the app only after bootstrap succeeds. Docker-only equivalents are in
the guide. Plain container restart does not run the migration check.

## Without Docker: local app with hosted Supabase

This setup runs Next.js directly on your computer and uses Supabase Cloud for
Postgres, the Data API and Realtime. Docker is not needed for daily app startup.
Repository fetching, parsing and independent validation still run on your
computer: this reduces local backend overhead, but does not establish an 8 GB
memory guarantee. Start with small repositories and one analysis at a time.

**Verification status:** these instructions follow the current code, but the
complete hosted workflow has not been verified. Check the database connection
requirement below before setting up accounts or applying migrations.

### 1. Check requirements and database connectivity

Install Git, Node.js 24 (the Docker setup pins 24.21.0), and pnpm 10.32.1.
Use a terminal to confirm `git --version`, `node --version` and `pnpm --version`.
You also need internet access, a Supabase development project, a Clerk
development application and an AI provider key for AI features.

The independent publication validator needs a **direct PostgreSQL connection**
to Supabase Cloud, not just the HTTPS project URL. Supabase's direct endpoint
normally requires IPv6; its paid IPv4 add-on is another option. Copy the direct
host from the project's **Connect** dialog. On Windows, check it with:

```powershell
Test-NetConnection db.YOUR_PROJECT_REF.supabase.co -Port 5432
```

Replace the placeholder with your actual direct host. If `TcpTestSucceeded` is
false, resolve network reachability before continuing. A successful TCP check
does not yet verify credentials or TLS.

**IPv4-only limitation:** Supabase offers an IPv4-compatible session pooler,
but this checkout's validator accepts only the exact username
`anatomy_publication_validator_login`. It currently rejects the pooler's
`anatomy_publication_validator_login.PROJECT_REF` username. Do not substitute
the pooler URL and assume analysis will work; supporting that path requires a
separate code change. See [Supabase connection options](https://supabase.com/docs/guides/database/connecting-to-postgres).

### 2. Clone and install

The commands below use PowerShell on Windows. Select the same Git branch your
team is developing before installing dependencies or applying migrations.

```powershell
git clone https://github.com/ravirraj/anatomy.git
cd anatomy
git branch --show-current
pnpm install --frozen-lockfile
Copy-Item .env.example .env.local
```

For an existing checkout, keep your existing `.env.local` instead of overwriting
it. It is gitignored; never commit credentials.

### 3. Create the hosted development database and apply migrations

Create a **separate development project** in the
[Supabase dashboard](https://supabase.com/dashboard). Save its database password
privately. Use PostgreSQL 17, matching `supabase/config.toml`. From its API
settings, copy the project URL, publishable key and
server-only secret key. Use values from this same project throughout setup.

Use the Supabase CLI version pinned by this repo's Docker setup. The following
commands download/run the CLI without adding a project dependency or starting
local containers. Inspect its help, log in, and link **the new development
project**, replacing `YOUR_DEV_PROJECT_REF`:

```powershell
pnpm dlx supabase@2.121.0 --help
pnpm dlx supabase@2.121.0 link --help
pnpm dlx supabase@2.121.0 db push --help
pnpm dlx supabase@2.121.0 login
pnpm dlx supabase@2.121.0 link --project-ref YOUR_DEV_PROJECT_REF
pnpm dlx supabase@2.121.0 db push --dry-run
```

Check the linked project and preview, then apply and inspect migration history:

```powershell
pnpm dlx supabase@2.121.0 db push
pnpm dlx supabase@2.121.0 migration list
```

This applies the migrations from **your checked-out branch**, in order. Do not
use a historical migration count as the target. If a migration fails, stop and
investigate its error; do not reset the database, repair history or skip the
migration to get past it. The hosted migration sequence remains unverified.
See the [CLI migration reference](https://supabase.com/docs/reference/cli/supabase-db-push).

### 4. Configure Clerk authentication and organizations

Create or use a team-approved **Clerk development application**. Copy its
publishable and secret keys from the same application, enable Organizations
and at least one sign-in method, and add this custom session-token claim:

```json
{ "org_name": "{{org.name}}" }
```

Activate [Clerk's Connect with Supabase setup](https://dashboard.clerk.com/setup/supabase).
In the hosted Supabase project, add **Clerk** under Authentication's
**Third-Party Auth** providers using that Clerk instance's domain. The Clerk
session must include `role: "authenticated"` and the active organization.
Merge the `org_name` claim with existing token settings instead of replacing
other required claims. Sign out and back in after changing token settings.

Use the current [Clerk third-party authentication integration](https://supabase.com/docs/guides/auth/third-party/clerk),
not the deprecated Supabase JWT-template integration. Editing local
`supabase/config.toml` alone does not configure the hosted project's provider.

### 5. Provision the dedicated database logins

After migrations succeed, open **SQL Editor in the development project** as
the database administrator. On a fresh project, run the following after
replacing both password placeholders with different strong private passwords.
If a role already exists, verify its configuration and use its existing
credentials instead of dropping it. Keep this password-bearing SQL private.

```sql
CREATE ROLE anatomy_publication_validator_login
  LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION
  PASSWORD 'REPLACE_WITH_PRIVATE_VALIDATOR_PASSWORD';
GRANT anatomy_publication_validator TO anatomy_publication_validator_login;

CREATE ROLE anatomy_annotation_writer_login
  LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION
  PASSWORD 'REPLACE_WITH_DIFFERENT_PRIVATE_ANNOTATION_PASSWORD';
GRANT anatomy_annotation_writer TO anatomy_annotation_writer_login;
```

Migrations create the authority roles granted above. The validator login is
required for independently validating and sealing repository analyses; the
annotation writer supports persisted AI file classifications. Each login must
inherit only its corresponding authority. Do not grant either administrator
privileges or use the administrator's database URL as an application login.

### 6. Fill in `.env.local`

Keep the route settings copied from `.env.example`, then fill these values in
your editor. Replace placeholders; URL-encode special characters in database
passwords before inserting them into connection URLs.

```dotenv
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=YOUR_CLERK_DEVELOPMENT_PUBLISHABLE_KEY
CLERK_SECRET_KEY=YOUR_CLERK_DEVELOPMENT_SECRET_KEY

NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_KEY
SUPABASE_SECRET_KEY=YOUR_SUPABASE_SERVER_SECRET_KEY

ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL=postgresql://anatomy_publication_validator_login:URL_ENCODED_VALIDATOR_PASSWORD@db.YOUR_PROJECT_REF.supabase.co:5432/postgres
ANATOMY_ANNOTATION_DATABASE_URL=postgresql://anatomy_annotation_writer_login:URL_ENCODED_ANNOTATION_PASSWORD@db.YOUR_PROJECT_REF.supabase.co:5432/postgres

LANGSMITH_TRACING=false
```

Both database transports enforce verified TLS for remote hosts. Their URLs
must have **no query string**, including no `?sslmode=require`. If the endpoint
needs a CA outside Node's default trust store, supply the certificate's PEM
text through `ANATOMY_PUBLICATION_VALIDATOR_DATABASE_CA` and
`ANATOMY_ANNOTATION_DATABASE_CA` as appropriate; do not disable verification.

For AI, use the team's working provider configuration: copy its `AI_BASE_URL`,
`AI_API_KEY`, `AI_MODEL_EXPLAIN`, `AI_MODEL_CLASSIFY` and `AI_MODEL_QUESTION`
values into `.env.local`, or configure `OPENAI_API_KEY` for the default provider.
Use your own authorized key. Consult [`.env.example`](.env.example) for optional
custom model limits. Never give secret keys a `NEXT_PUBLIC_` prefix.

Remove any Docker-only `ANATOMY_SUPABASE_INTERNAL_URL` override from your host
environment: it must not send server requests to an old local container.
Likewise, remove old shell overrides that would replace the hosted values in
`.env.local`. This workflow reads `.env.local`, not `.env.docker.local`.

### 7. Start and verify the full workflow

```powershell
pnpm dev
```

For a hosted API, startup reports **Hosted Supabase configured: automatic
migrations skipped**. Open <http://localhost:3000>, sign in, select/create an
organization and analyse `github.com/sindresorhus/p-limit`. Confirm analysis
finishes, the map loads, a repository question returns an answer, and a source
citation opens the highlighted lines. Also try a file explanation/classification
to exercise the optional annotation connection. A working sign-in page alone
does not verify the validator or the full hosted workflow.

If analysis cannot finish, check the direct database connection, restricted
validator login and TLS configuration. If authenticated reads fail, check
Clerk's third-party provider and organization/role claims. AI failures require
checking the selected provider's key, model access and quota.

For daily work, use `pnpm dev` and stop it with **Ctrl+C**. After pulling schema
changes, coordinate with the team and preview/apply pending hosted migrations
explicitly using step 3. Do not run `supabase start` or `pnpm dev:docker` for
this setup. Database integration suites documented as local/disposable checks
are not a command to run against a shared hosted development database.

## The problem

Codebases routinely contain code nobody on the team has read. An agent wrote it,
someone confirmed it worked, it shipped. It works — and it accumulates structure
nobody chose. Files that import through three layers of re-exports. A utility
forty files depend on. A module nothing has referenced in months.

The questions that follow are structural. *What is this file? What depends on
it? What breaks if I change it?* Answering them today means reading imports one
file at a time and holding the results in your head, which stops working around
thirty files and stops being attempted at all somewhere past a hundred.

## The rule everything rests on

> **Every box and every line on the canvas comes from really parsing the code.**

The AI may explain and label. It may never decide that two files are connected,
and it may never walk the graph when arithmetic can do it instead.

A dependency graph that is ninety percent right is worse than no graph, because
there is no way to tell which ten percent is wrong. The moment a model is
allowed to guess at an edge, every edge becomes a *maybe*, and the product
becomes a nice-looking picture.

## Who it is for

A developer opening a codebase they didn't write — most often one they built
themselves with an agent, across many sessions, and can no longer hold in their
head. They can read code fine. What they can't see is its shape.

Teams that ship this way inherit the same structure in every repository they
touch. An analysis belongs to an organization rather than to whoever happened
to run it.

## What it does

| | |
|---|---|
| **Real AST parsing** | `ts-morph` reads source files and turns imports, re-exports, dynamic `import()` and `require()` calls into edges. Nothing is inferred from naming conventions alone. |
| **Honest coverage** | Every skipped file is reported with a reason and a count. A file that couldn't be parsed is never quietly dropped. |
| **Interactive canvas** | Folders fold into boxes, boxes expand into files, and the layout is computed with dagre. Select anything to see its real neighbours. |
| **Blast radius** | Pure arithmetic over the edge list: what breaks two levels out if this file changes. |
| **Route table** | Recovered from syntax only, and withheld with a stated reason when it cannot be recovered exactly. |
| **Grounded explanations** | A file is explained from its actual imports and importers. Every path mentioned in the prose becomes a link that moves the map. |
| **Live progress** | Parsing a real repository is not instant, so the pipeline reports stages as it goes, over a private realtime channel. |
| **Multi-tenant by policy** | Rows belong to an organization and row-level security reads the organization off the Clerk token. Signing in from another organization means the first one's rows are absent from the query, not filtered out by the interface. |
| **Traced and cached AI** | Every model call is traced, and the cache read happens *inside* the traced call — so a cache hit appears as a recorded run containing no model call. |

See [docs/features.md](docs/features.md) for the full catalogue, including what
is **not** implemented.

## Workflow

1. **Sign in** with GitHub, Google or email.
2. **Paste a repository URL** — `github.com/owner/name` is enough.
3. **Watch it map.** The pipeline fetches the archive at a fixed commit, walks
   it, parses the imports, and stores the result. Progress appears as it goes.
4. **Read the shape.** Folders are boxes; open one and it becomes its files.
   Click a file to see what it imports, what imports it, and what breaks two
   levels out.
5. **Ask for an explanation.** The model is handed that file's source and its
   real neighbours — and nothing else.

## Architecture

```mermaid
flowchart TB
  subgraph browser["Browser"]
    UI["Map canvas<br/>React Flow + dagre"]
    PANE["Detail pane"]
  end

  subgraph next["Next.js 16 (App Router)"]
    PAGE["Route handlers + server actions"]
  end

  subgraph clerk["Clerk"]
    SESSION["Session token<br/>org claim + role claim"]
  end

  subgraph supabase["Supabase"]
    RLS["PostgREST<br/>row-level security"]
    PG[("Postgres<br/>analyses, files,<br/>edges, routes, roles,<br/>ai_cache")]
    RT["Realtime<br/>private channel"]
  end

  subgraph pipeline["Pipeline (background, server-side)"]
    FETCH["fetch<br/>tarball at a fixed sha"]
    SELECT["select<br/>walk the tree"]
    PARSE["parse<br/>ts-morph + resolver"]
    STORE["store<br/>files, edges, routes"]
  end

  AI["Model provider<br/>any OpenAI-compatible endpoint"]

  UI --> PAGE
  PANE --> PAGE
  PAGE --> SESSION
  SESSION --> RLS
  RLS --> PG
  PAGE --> FETCH
  FETCH --> SELECT --> PARSE --> STORE
  STORE --> PG
  PG --> RT --> UI
  PAGE --> AI
  AI -.->|"traced"| PANE
```

The parser runs standalone and imports nothing from Next.js, React or the
database client. Path in, data out. That is what lets `pnpm parse` work from a
plain terminal, and it is why adding a framework never touches parsing code.

Full detail in [docs/architecture.md](docs/architecture.md).

## Technology stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16.4.6 (App Router, Turbopack), React 19.2.8, TypeScript 5.9.3 (strict) |
| Parsing | ts-morph 28 over the TypeScript compiler API; web-tree-sitter 0.27.2 foundation |
| Canvas | @xyflow/react 12.12 with dagre 3.1 for layout |
| Identity | Clerk 7.9 — sign-in, organizations, JWT session tokens |
| Database | Supabase (Postgres + PostgREST + Realtime) with RLS on every table; `pg` 8.23 for isolated validator/annotation connections |
| AI | OpenAI SDK 7.23 against any OpenAI-compatible endpoint (Gemini by default in Docker), traced with LangSmith 0.10 |
| Archive | tar 8.0.5, streamed from `codeload.github.com` |
| Styling | Tailwind CSS 4.3 |
| Tooling | pnpm 10, ESLint 9 |

## Requirements

- **Node.js 22.18 or newer** (developed and tested on 24.21.0). The `scripts/`
  entry points run TypeScript directly, which needs Node's native type
  stripping.
- **pnpm 10** — the version is pinned in `package.json` via `packageManager`.
- A **Clerk application**, a **Supabase project**, and a **model provider
  key**. The model provider is optional for everything except the Explain
  button.

## Getting started

```bash
git clone https://github.com/ravirraj/anatomy.git
cd anatomy
pnpm install
cp .env.example .env.local     # then fill it in
```

### Environment

```bash
# CLERK
NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in
NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up
NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=/
NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=/
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=
CLERK_SECRET_KEY=

# SUPABASE
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
SUPABASE_SECRET_KEY=

# LANGSMITH (optional - tracing is off without it, and says so)
LANGSMITH_TRACING=true
LANGSMITH_API_KEY=
LANGSMITH_PROJECT=anatomy
LANGSMITH_ENDPOINT=https://api.smith.langchain.com

# Model provider - OpenAI by default, or any OpenAI-compatible endpoint
OPENAI_API_KEY=
# AI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/
# AI_API_KEY=
# AI_MODEL_EXPLAIN=
# AI_MODEL_CLASSIFY=
```

See [`.env.example`](.env.example) for the authoritative list, and
[docs/development.md](docs/development.md) for how to obtain each value.

Two Clerk-side steps are easy to miss and both break the app visibly:

- **Enable Organizations.** Without it the API returns
  `organization_not_enabled` and the app cannot create the team a first
  sign-in needs.
- **Add `{"org_name": "{{org.name}}"}` to the session token.** The dashboard
  reads that claim and throws `Session token has no org_name claim` without it.

### Database

Apply the migrations in `supabase/migrations/` in filename order. They create
every table, enable row-level security on all of them, and create the policies
that read the organization claim off the Clerk token.

```bash
pnpm dlx supabase login
pnpm dlx supabase link --project-ref <your-project-ref>
pnpm dlx supabase db push
```

`supabase db push` applies each migration as a unit and records it, so it is
re-runnable and will not double-apply. To apply them by hand instead, paste
them into the Supabase SQL editor in the same order.

### Run it

```bash
pnpm dev
```

Open <http://localhost:3000>, sign in, and paste a repository URL.

## Commands

| Command | What it does |
|---|---|
| `pnpm dev` | Check/apply matching local Supabase migrations, then start the development server. |
| `pnpm dev:docker` | Rebuild and run Docker bootstrap migrations/readiness checks before starting the app. |
| `pnpm build` | Production build. |
| `pnpm typecheck` | Run `next typegen && tsc --noEmit`. |
| `pnpm lint` | ESLint over the project. |
| `pnpm test` | Run all unit and integration test scripts. |
| `pnpm test:db` | Run database RLS, content, and packaging integration tests (requires running local Supabase). |
| `pnpm test:budget` | Run prompt, retrieval, task, and edge-case budget tests. |
| `pnpm test:qa-all` | Run deterministic golden QA retrieval and metric checks. |
| `pnpm test:tree-sitter-package` | Verify Tree-sitter WASM asset packaging. |
| `pnpm accuracy` | Verify parser precision/recall/F1 against 14 fixtures. |
| `pnpm check-links` | Checks every relative link and anchor in the documentation. |
| `pnpm parse <dir>` | Parse a directory and print what was found. No API keys needed. |
| `pnpm map-counts` | How many nodes the map would draw, for a stored result. |
| `pnpm insights` | Cycles and other structural findings. |
| `pnpm analyze <url> --org <id>` | Run the pipeline from a plain script. |

`pnpm parse` is the clearest statement of what the project is: the parser takes
a path and returns files, edges and a coverage report, with nothing else
running.

```
$ pnpm parse .
Projects  . (Next.js)
Files     found 86  parsed 84  skipped 2
Folders   19 distinct modules
Edges     191 after removing duplicates (55 type-only)
```

## Testing

There is no external test runner framework; suites use Node's built-in `node:test`
and standalone TypeScript scripts that assert on real behaviour and exit non-zero
on failure.

```bash
pnpm test
pnpm test:budget
pnpm typecheck
pnpm lint
pnpm check-links
```

For database-backed RLS, content, and publication checks against a running local
Supabase instance:

```bash
pnpm test:db
```

The link checker walks every markdown file and resolves every relative link
and anchor, so a moved file or a renamed heading fails rather than quietly
breaking a page.

## Supported languages and frameworks

**Languages: TypeScript and JavaScript only.** The parser is built on ts-morph,
the TypeScript compiler API. A repository written in Python, Go, Java or Rust
contributes zero files — those files are not "skipped", they are never
considered. This is a deliberate boundary, not an oversight: getting one
language genuinely right is the whole proposition. See
[docs/features.md](docs/features.md#not-currently-supported) and
[TODO.md](TODO.md#4-multi-language-and-framework-support).

**Frameworks recognised**, by dependency in the project's `package.json`:

| Framework | Detected by | Routes recovered |
|---|---|---|
| Next.js | `next` | App Router route handlers (`app/**/route.ts`) |
| NestJS | `@nestjs/core` | Controller and method decorators |
| Express | `express` | Never — see below |
| Docusaurus | `@docusaurus/core` | None (a static host answers the path) |
| React | `react` | None |
| *fallback* | always | None |

Express routes are **always withheld**, with the reason stated: Express
composes each route at runtime from the routers and paths it is mounted on, so
there is no single place in the source that says what the URL is. Similarly,
Next.js routes are withheld when `next.config` sets a computed `basePath` or
`pageExtensions`. The route table shows nothing rather than something wrong.

Two cases are omitted rather than withheld, because there is a route but no
method to state: a Next.js **Pages Router** page has no method written
anywhere, and a `pages/api/**` handler picks its method at runtime. The route
table lists App Router route handlers and NestJS controller methods.

## Packaging, configuration and entry points

Beyond the code graph, the parser reads what a repository **declares about
itself**. All three are extracted from the same walk, stored in the same
analysis, and served to retrieval alongside code windows.

**Manifests and dependencies.** Six formats are read: `package.json`,
`pnpm-workspace.yaml`, `Cargo.toml`, `go.mod`, `requirements.txt` and
`pyproject.toml` (PEP 621 and Poetry groups). Each dependency records its name,
its version or constraint exactly as written, its kind (`runtime`, `dev`,
`optional`, `peer`, `build`, `indirect`), the manifest that declares it, and the
workspace package it belongs to.

A dependency row is a **declaration**, never an installation. Nothing is read
from a lockfile or an installed tree, and the schema has no column that could
express "installed". The one usage signal is `importedBy`: how many indexed
files import that package by bare specifier, counted per workspace package so a
monorepo's two packages never borrow each other's imports. A zero means no
indexed file imports it, which is not the same as unused — a CLI, a config file
or a skipped file may still use it.

**Configuration references.** `process.env.X`, `process.env["X"]`,
`import.meta.env.X`, config object declarations, and the keys declared in
`.env.example` / `.env.sample` / `.env.template`. Each records its file, line
and provenance.

**No configuration value is ever stored.** The scanner is value-blind by
construction and the table has no column a value could go into. A test asserts
that every value in a fixture's `.env.example` is absent from the entire parse
output.

**Entry points.** Declared entries come from `package.json` `main`, `module`,
`exports` and `bin`, `Cargo.toml` `[lib]` and `[[bin]]`, and `pyproject.toml`
`[project.scripts]`. Inferred entries come from structural conventions:
framework routes, `index`/`main` files at a package root, Go `package main`,
Cargo's `src/main.rs` and `src/lib.rs`, and Python `__main__.py`.

The two are **never merged**. An entry that does not resolve is kept and marked
with why: `not-indexed` (the file exists but is not code this parser reads — a
`.rs` or `.py` file) or `not-found` (nothing is at that path). Re-export chains
are followed from each entry, so what a package actually exposes is visible
beyond its entry file.

Retrieval includes these facts only when a question touches packaging,
configuration or startup vocabulary, and the blocks state their own limits, so
an answer cannot upgrade a declaration into a usage claim.

## Security and privacy

- **Identity** is Clerk's. The application never asks the identity provider a
  question at runtime; it reads claims off the session token.
- **Authorization** is a Postgres policy, not application code. If a query needs
  a `where` clause to return the right rows, the policy is wrong.
- **Row-level security is on for every table**, enforced by a database event
  trigger, so a table created in `public` cannot silently be left unprotected.
- **Only public repositories are analysed**, and no GitHub token is stored or
  used — the pipeline is entirely unauthenticated.
- **Source code is sent to the model provider** when you ask for an explanation.
  That is the one place repository content leaves the system, and it is opt-in
  per click.
- **Answers are cached** in the `ai_cache` table, scoped to the organization.
  Traces go to LangSmith only if you configure a key.

Read [docs/security.md](docs/security.md) for the full picture, the known
limitations, and a verification checklist.

## Current status and known limits

Anatomy is a working application with verified Dockerized development,
managed repository publication (independent physical read-back, attestation, and
atomic sealing), symbol extraction and search, call-edge resolution,
deterministic large-repository retrieval, Gemini Q&A with hash-bound source
citations, and multi-tenant RLS isolation.

Known boundaries and limitations (tracked in [TODO.md](TODO.md) and
[docs/LARGE_REPOSITORY_VALIDATION.md](docs/LARGE_REPOSITORY_VALIDATION.md)):

- **TypeScript and JavaScript only.** Vendored Tree-sitter WASM grammars are
  packaged as parser foundation; non-JS/TS language adapters are not yet
  registered.
- **Verified repository envelope.** Tested up to pinned `ravirraj/answerLoops`
  (1,204 admitted JS/TS files, 100 MB archive cap, partial SemanticFacts
  coverage of 301/1,204 units). Arbitrary larger repositories or monorepos are
  not yet established.
- **Cold-load latency on large repositories.** Optimized baselines on
  `answerLoops` are ~16.9 s for cold serving load, ~31.5 s for cold Q&A
  preparation, and ~11.1 s for validator read-back/attestation/sealing (warm
  dashboard loads ~4 s).
- **Host platform.** Windows Docker Desktop is verified; native CLI startup
  and Linux/macOS host setups remain unverified.
- **No public deployment.** There is no hosted instance yet.
- **Unlicensed.** A `LICENSE` file is to be added.

## Documentation

| Document | What is in it |
|---|---|
| [docs/README.md](docs/README.md) | Index of all documentation. |
| [docs/DOCKER_DEVELOPMENT.md](docs/DOCKER_DEVELOPMENT.md) | Docker Compose quick start, bootstrap, and troubleshooting. |
| [docs/DEV_STARTUP_MIGRATIONS.md](docs/DEV_STARTUP_MIGRATIONS.md) | Migration-first native and Docker development startup. |
| [docs/architecture.md](docs/architecture.md) | Components, data flow, the parser, the graph engine, managed publication, AI lifecycle. |
| [docs/features.md](docs/features.md) | Feature catalogue: what works, what is partial, what is planned. |
| [docs/development.md](docs/development.md) | Native setup, commands, troubleshooting, how to extend each subsystem. |
| [docs/ai-system.md](docs/ai-system.md) | Deterministic retrieval, packaging, and Q&A architecture. |
| [docs/security.md](docs/security.md) | Trust boundaries, data flow, known limitations, checklist. |
| [docs/LARGE_REPOSITORY_VALIDATION.md](docs/LARGE_REPOSITORY_VALIDATION.md) | Pinned `answerLoops` capacity, latency, and verification evidence. |
| [docs/FINAL_MAINTAINABILITY_REVIEW.md](docs/FINAL_MAINTAINABILITY_REVIEW.md) | Pre-integration maintainability review, extensibility assessment, and regression results. |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Technical decisions ledger (D1–D17) and open questions. |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Public-facing roadmap. |
| [docs/PROJECT_STATE.md](docs/PROJECT_STATE.md) | Current verified repository state and checkpoints. |
| [docs/project-doc.md](docs/project-doc.md) | The product decisions behind the build, with the reasoning. |
| [docs/specs/](docs/specs/) | One specification per phase, written before the phase. |
| [TODO.md](TODO.md) | The authoritative task list. |
| [CONTRIBUTING.md](CONTRIBUTING.md) | How to contribute. |
| [CHANGELOG.md](CHANGELOG.md) | Release history. |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). The project is written spec-first: a
phase gets a specification in `docs/specs/` before it is built.

## License

To be added. Until then the repository is not licensed for reuse.
