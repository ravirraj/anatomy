# Authenticated application runtime recovery

2026-12-13. Baseline `5625cae` on `feat/hybrid-graph-rag`, initially clean.
**Runtime configuration and development-origin fixes are verified. Provider-backed
Q&A remains blocked by a reproduced generation-response stall. Stage 4 has not
started.** A healthy container does not establish provider readiness.

## Configuration failure and fix

The actual Next process initially had empty `AI_CONTEXT_WINDOW_TOKENS` /
`AI_MAX_OUTPUT_TOKENS` and absent `AI_EVIDENCE_TARGET_TOKENS` /
`EMBEDDING_QUERY_ENABLED`. Relevant source hashes matched committed R3; stale budget
implementation was not the cause.

`pnpm dev:docker` explicitly selects `docker compose --env-file .env.docker.local`.
The four requested settings existed only in separate host `.env.local`. The Docker
file lacked them, `.dockerignore` excludes environment files from the image, and
the running image contained only `.env.example`. Compose passed blank context/output
defaults and omitted evidence-target and semantic-query service entries altogether.

An interpolation env-file is not blanket service environment injection: keys also
need service declarations. Host shell values can override interpolation-file values;
all four were absent in the inspected shell. Next checks process environment before
its environment files. `/runtime/app.json` supplies database-related settings, not AI
budgets. Docker's explicit env-file does not fall back to host `.env.local`.

Minimal fixes: pass target/semantic keys through Compose; update only the four
non-secret entries in ignored `.env.docker.local`; permit literal 127.0.0.1 for
Next development assets. All other nonblank private-env lines, including credentials,
remain equal. Host `.env.local` and unrelated local settings remain unchanged.

Actually executed:

```powershell
docker compose --env-file .env.docker.local build anatomy
docker compose --env-file .env.docker.local up --no-deps --force-recreate --wait -d anatomy
```

A restart retains old container environment; environment changes need recreation.
This image copies source rather than bind-mounting it, so changed source/config
also needs rebuilding. Only the app was recreated: all six running data-service
container IDs and the existing read-only runtime volume were preserved. No `down`,
volume deletion, database reset, bootstrap/migration execution or auth bypass.

176 inspected application/source text files in the container match unchanged
committed R3 code. Compose and Next config carry the documented changes. `.git` is
excluded from the image; revision evidence is source hashes, not an embedded label.

## Effective runtime

Read from `/proc/<next-server-pid>/environ` after recreation and resolved through the
budget implementation inside that container:

| Setting | Effective value |
| --- | --- |
| Provider | `https://generativelanguage.googleapis.com/v1beta/openai/` |
| Question model | `gemini-3.5-flash` |
| Context / output / evidence target | 32,768 / 1,500 / 2,048 |
| Semantic queries | `false` |
| Fallback | `false` |
| Operational input / safety tokens | 26,353 / 4,915 |
| Input character ceiling | 79,059 |
| Short-question package cap | 6,144 characters / 2,048 ledger tokens |

Provider credential is present and equals the host key, without exposing either.
A read-only authenticated model GET returned HTTP 200 in 536 ms for the configured
identifier, reporting input/output limits 1,048,576 / 65,536. This confirms metadata
access/model existence and accommodates the conservative R3 profile; it does not
establish generation quota/responsiveness. No automatic profile-table update.

## Deadline and failure boundary

Original metrics: evidence available, one retrieval pass, one provider attempt,
failure at provider after 46,128 ms total. `generationMs: 0` is a success-only metric
left unset by an exception, not evidence of zero provider wait.

Existing lifecycle remains unchanged: authenticated NDJSON transport supplies
disconnect cancellation; service forwards it and `onDelta`; interactive generation
combines caller signal with `AbortSignal.timeout(45_000)` using `AbortSignal.any`.
`maxRetries: 0` overrides SDK retry defaults. `onDelta` selects `stream: true`.
The deadline covers request acquisition and stream consumption; iteration checks
cancellation, then finally aborts the response controller. Citation/publication
checks follow successful completion. The nonstreaming outer retry loop retries
selected HTTP statuses only for noninteractive tasks, never Q&A. The SDK passes the
signal to fetch; its separate longer default request timeout did not set this
45-second boundary. No timeout, retry, model, prompt or sampling change.

Credential-free checks ran first. Docker DNS resolved IPv4/IPv6 through 127.0.0.11;
TCP and certificate-verified TLS 1.3 worked. Initial HTTPS headers arrived in 2,070 ms,
native fetch in 4,387 ms. Later HEAD on the generation path returned 404 in 376 ms;
unauthenticated native model-list GET returned 403/PERMISSION_DENIED in 405 ms.
A GET/HEAD 404 does not test POST generation or prove that its endpoint is wrong.
No proxy environment was present inside the container.

The user separately authorized one SDK probe and, after its failure, one raw HTTPS
control. Both used the configured model/endpoint, fixed `Reply OK` input,
`reasoning_effort: low`, 32-token output cap, streaming, 45-second deadline, no retries.
No repository content, developer question or embedding request was transmitted.

| Measurement | SDK path | Raw HTTPS control |
| --- | ---: | ---: |
| Attempts | 1 | 1 |
| DNS / TCP / verified TLS | Not separately instrumented | 126 / 227 / 334 ms |
| Request locally flushed | Not separately instrumented | 335 ms |
| HTTP headers | None before deadline | None before deadline |
| First stream event/token | None | None |
| Total | 45,005 ms | 45,004 ms |
| Termination | Error with TimeoutError cause | AbortError / ABORT_ERR, TimeoutError cause |

Raw HTTPS bypasses SDK, LangSmith, retrieval, prompt packing and stream parsing.
It reproduces the same pre-response stall after verified TLS and local request
flush. Those application layers are not necessary causes. The remaining cause
could involve provider generation handling, project generation access/quota,
compatibility handling or a POST-affecting intermediary. No HTTP status/error body
arrived to identify it. An outage, invalid model/key, token-budget rejection or slow
reasoning must not be asserted from this evidence.

Endpoint, bearer authentication and streaming shape agree with
[Google's compatibility documentation](https://aistudio.google.com/docs/openai).
Model metadata is a separate [read-only GET](https://aistudio.google.com/api-reference/models/get-model).
The public status page supplied no usable incident data to this inspection; no
operational/outage claim follows from it.

## Sign-in repetition and development origin

Compose explicitly fetches `/sign-in` every ten seconds with Node, redirects
disabled. Successful container health history and regular GET timestamps match
that cadence. This explains the background pattern, not an authentication-loop
diagnosis. Individual browser requests may coexist. Healthcheck stays intact and
tests HTTP availability rather than provider readiness.

Separately, retained Next logs blocked 127.0.0.1 at `/_next/hmr`. Installed Next docs
already permit localhost and prescribe hostname entries for other development
origins. Added only `allowedDevOrigins: ["127.0.0.1"]`, without wildcard or auth/API
origin changes. Real dev asset requests:

| Origin | Before | After |
| --- | ---: | ---: |
| `http://localhost:3000` | 200 | 200 |
| `http://127.0.0.1:3000` | 403 | 200 |
| `http://untrusted.example` | Not measured | 403 |

Use a consistent browser origin for Clerk cookies/session state. This dev-asset
allowance neither merges localhost/127 cookies nor weakens Q&A's exact Origin/Host
validation or authentication checks.

## Verification and next task

Gravitas compact / dependency / impact / no delegation. Contract, decisions, runtime
inventory, two bounded probe records, data-container comparison, logs and review
patch are in the [external recovery directory](C:/Users/thorfinn/.codex/visualizations/2026/12/12/01a2694e-1c33-77c2-aca8-e3aa2204fd9b/runtime-recovery).
Before/after runtime checks demonstrate failure on the old configuration and
recovery. No implementation-mirroring unit test was added.

Full 62-command tests, typecheck, lint (0 errors / 53 existing warnings), budgets
(330 prior checks + 11 R3 tests), build (3 existing tracing warnings), artifact
isolation, parser packaging, Git whitespace and documentation links pass. No SQL
boundary changed; no live SQL check or database write. No commit or push.

**Environment, application HTTP and dev assets are ready. End-to-end Q&A is not
ready while generation still returns no headers within 45 seconds.** Preserve
model/deadline and pause full p-limit retries. Next is provider-path recovery:
inspect the configured Google project's generation access/quota and compatibility
endpoint/service condition, then agree on further bounded controls before another
generation request. Both explicit generation approvals are consumed; no additional
call or model switch is implied. Stage 4 remains stopped.
