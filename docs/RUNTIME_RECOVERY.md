# Authenticated application runtime recovery

## Follow-up — provider path verified with approved question model

2026-12-13, committed baseline `76d1721`, initially clean. The blocked-state report
below is historical. **The provider transport is now verified and the running app
uses the separately approved `gemini-3.5-flash-lite` question model. Ready for one
user-run authenticated Q&A attempt; no full-Q&A success or quality acceptance is
claimed. Stage 4 has not started.**

Kept this investigation to four individually approved generation requests. Each
used fixed `Reply OK` input, a 32-token output cap, the existing 45-second deadline,
one attempt and no retries. No repository source was transmitted. The two probes
from the earlier investigation are separate historical observations.

| Diagnostic in this follow-up | Headers | First token | Total / outcome |
| --- | ---: | ---: | --- |
| Windows native, configured `gemini-3.5-flash`, nonstreaming | None | Not streaming | 45,004 ms; deadline |
| Windows native, `gemini-3.5-flash-lite`, nonstreaming | 813 ms | Not streaming | 815 ms; HTTP 200, STOP, `OK` |
| Docker native, Flash Lite, nonstreaming | 1,336 ms | Not streaming | 1,337 ms; HTTP 200, STOP, `OK` |
| Docker existing AI client, Flash Lite, OpenAI-compatible streaming | 902 ms | 914 ms | 922 ms; HTTP 200, stop, `OK` |

The Windows configured-model request connected TCP in 78 ms, verified TLS in
128 ms and locally flushed at 129 ms, then received no headers. Together with the
previous Docker compatible SDK/raw-HTTPS failures, this reproduces the stall without
Docker or the compatibility endpoint as necessary causes. A read-only Windows
model list succeeded in 317 ms and listed both question-model candidates with
`generateContent` support. Successful Flash Lite controls demonstrate working
Windows and Docker native paths and Anatomy’s existing compatible streaming client.
No further generation requests were made after these controls.

**Isolation limit:** failure is associated with the original Flash model/project
generation path in these observations. Model identity/existence and metadata access
do not establish generation availability. No HTTP quota/access error arrived from
the stalled request, so the exact internal provider cause remains unconfirmed.
Do not label a general Docker networking, SDK, retrieval or prompt failure from it.

### Project access and quota evidence

No local Cloud SDK login, OAuth/ADC credential or project ID was available to query
Cloud quota APIs. The user inspected AI Studio for the key's **Default Gemini
Project**, confirmed **Free tier**, and supplied this snapshot:

| Model | 28-day peak RPM / limit | Peak TPM / limit | Peak RPD / limit |
| --- | ---: | ---: | ---: |
| Gemini 3.6 Flash | 7 / 5 | 33.57K / 250K | 18 / 20 |
| Gemini 3.5 Flash Lite | 17 / 15 | 52.64K / 250K | 71 / 500 |

AI Studio displayed a reached-rate-limit warning. These are **28-day peak** figures,
not live remaining-quota counters. They establish prior RPM-limit pressure but do
not prove that the particular hanging request was quota-rejected. No billing
upgrade or quota modification was performed. Google documents project-scoped
limits and the authenticated active-limit view in its
[rate-limit guide](https://aistudio.google.com/docs/rate-limits).

Google's [deprecation notes](https://aistudio.google.com/docs/deprecations#gemini-3-models)
say `gemini-3.5-flash` routes to `gemini-3.6-flash`; the old API identifier is not
described as shut down. That explains the differing UI label without establishing
the timeout cause. Flash Lite is listed by the actual key, has generation support,
and [current pricing](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite)
documents free-tier text input/output. Public eligibility is not a guarantee of
remaining project quota or equivalent answer quality.

### Approved change and running state

After both Docker controls succeeded, the user separately approved changing **only
`AI_MODEL_QUESTION`** in `.env.local` and `.env.docker.local` to
`gemini-3.5-flash-lite`, followed by app-only recreation. Every other environment
line was preserved, including credentials. No extra generation request was included
in that configuration approval. Production source, Compose defaults, prompts,
retrieval, embedding settings, model deadlines and sampling behavior are unchanged.

Actual Next process after recreation:

| Setting | Value |
| --- | --- |
| Question model | `gemini-3.5-flash-lite` |
| Explain model, unchanged | `gemini-3.5-flash` |
| Classify model, unchanged | `gemini-3.5-flash-lite` |
| Provider | Existing Gemini OpenAI-compatible endpoint |
| Context / output / evidence | 32,768 / 1,500 / 2,048 |
| Semantic queries / fallback | false / false |
| Operational input / safety | 26,353 / 4,915 tokens |
| Evidence envelope | 6,144 characters / 2,048 ledger tokens |

Only the app was recreated; data services and runtime volume are preserved. The
container is healthy. Generation was not repeated after applying the configuration;
the prior approved Docker request already verified this selected model through the
existing client. Full application prompt size, citations and answer quality still
need the user's authenticated Q&A test. Explain retains its earlier model and is
not covered by this question-model recovery.

After the approved environment change, full 62-command tests, typecheck, lint
(zero errors / 53 existing warnings), budget checks, production build, artifact
isolation, documentation links and whitespace checks passed. Production-code and
unrelated-environment integrity checks passed; six data-service IDs were preserved.

Probe manifests, secret-free timing records, quota snapshot, environment-change
integrity and runtime readback are in the
[small external evidence directory](C:/Users/thorfinn/.codex/visualizations/2026/12/12/01a2694e-1c33-77c2-aca8-e3aa2204fd9b/provider-path-host).
No new framework, benchmark, dependency or architecture change. No production code
or deadline change, no automatic model migration and no commit/push. Stop provider
probes here; next is one authenticated Q&A attempt using the selected free-tier
question model. Stage 4 remains stopped.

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
