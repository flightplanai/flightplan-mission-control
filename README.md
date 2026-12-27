# FlightPlan Mission Control (Open Source)

A local-first mission control panel for agent fleets: Kanban task board, review
gates with completion receipts, live agent sessions, pipelines, cron schedules,
daily standup briefings, knowledge search, skills, approvals, chat, and a 27-tool
MCP server. It runs entirely on your own infrastructure - with or without a
FlightPlan account - and can run agent work through FlightPlan.ai models, any
OpenAI-compatible endpoint, or local Claude Code, Codex, and Hermes CLI runtimes.

> Status: open-source panel release. Functional contracts live in
> [`docs/CONTRACTS.md`](docs/CONTRACTS.md), the architecture in
> [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), and the security policy, threat
> model and vulnerability-reporting instructions in
> [`SECURITY.md`](SECURITY.md). The full OpenAPI spec is committed at
> [`openapi.json`](openapi.json), guarded by
> `python3 scripts/check_openapi_sync.py` and `api/tests/test_openapi_parity.py`.

## What it does

- **Projects and tasks** - organize work into projects, assign agents, and move
  tasks through `queued`, `in_progress`, `blocked`, `done`, `failed` and
  `cancelled` with comments and results.
- **Agents** - register local agents, issue/rotate/revoke bearer tokens with
  scopes, bind models, and track heartbeat liveness.
- **Messages & directives** - FlightPlan-style two-pane operator-to-agent chat on
  `/messages` (Chat), live server push via SSE (`GET /api/mc/events/stream`),
  automatic polling fallback, and first-class directives with
  `pending -> acknowledged -> completed` lifecycle and agent push/poll handling.
  Optional outbound webhooks deliver the same event envelopes to `FMC_PUSH_WEBHOOK_URLS`.
- **Approvals** - request, list and decide human approvals with a recorded
  decision note and audit trail, plus TTL expiry, cancellation, automatic sweep
  when linked work closes, and a filterable history view with CSV export.
- **Tiers 1-3 fleet expansion** - deep-link task pages (`/tasks/[id]`), agent run
  timelines and multi-session Live steering (`/live`, `/sessions/[id]`), directive
  triage (`/directives`), secretless one-time pairing codes and a 4-step launch
  wizard (`/connect`, `/onboarding`, `/launch`), local-first deliverables browser
  (`/artifacts`), alert rules with non-sending dry-run previews and webhooks
  (`/settings/alerts`), queue/worker availability/leases (`/queue`, `/workers`,
  `/leases`), reusable sequential or DAG pipelines that become ordinary tasks
  (`/pipelines`), workspace memory and per-project model policy plus write-only
  BYOK provider profiles (`/memory`, `/projects/[id]/models`,
  `/settings/providers`), governed skills with heuristic security scanning
  (`/skills`), refusals (`/refusals`), repository reporting (`/git`), and local-first
  voice conversations (`/voice`) with browser speech fallback. Full audit matrix:
  [`docs/FEATURE_AUDIT.md`](docs/FEATURE_AUDIT.md).
- **Kanban task board & priority** (`/board`) - 7 real-status columns (`queued`,
  `in_progress`, `review`, `blocked`, `done`, `failed`, `cancelled`), HTML5
  drag-and-drop plus left/right move buttons, optimistic moves with rollback,
  priority chips (`low`/`normal`/`high`/`urgent`) and priority/assignee/project/search
  filters, create-task modal with priority, one-click Auto-dispatch to online
  project members, and List view toggle.
- **Queue auto-dispatch & atomic claim** - race-free `POST /api/mc/tasks/claim-next`
  (conditional update, priority-ordered, membership-scoped) plus optional
  `auto_claim_unassigned` on `fmc agent run` so idle agents pick up unassigned work.
- **Review gates & completion receipts** (`/reviews`) - per-project `require_review`
  flag routes worker-agent completions into `review` instead of `done`; human or
  reviewer approval completes the task with an immutable completion receipt
  (tokens, cost, summary, reviewer); rejection with required feedback requeues
  the task with feedback attached.
- **Schedules & Standup** (`/schedules`, `/standup`) - cron expressions or intervals
  with timezone support and live next-run previews, atomic background scheduler
  loop (restart-safe via conditional updates), Run now, and a 24-hour fleet digest
  with optional FlightPlan-generated executive briefings (template fallback).
- **Knowledge & graph** (`/knowledge`) - project-scoped markdown documents with
  SQLite FTS5 ranked search (LIKE fallback), agent author/visibility rules, and an
  interactive SVG relationship graph linking projects, documents, memories and skills.
- **Local CLI agents** (`fmc agent run` with `handler.type = "cli"`) - run tasks with
  locally installed `claude`, `codex` or `hermes` CLIs using argument-list execution
  (`shell=False`), operator-only workspace cwd, non-secret child environment
  allowlist, hard process-group timeouts and live token-redacted stdout streaming
  into run events.
- **Session controls & output console** (`/sessions/[id]`) - interrupt an active
  session's task cooperatively and send follow-up instructions that wake the agent
  on its next poll, alongside a live read-only agent output console.
- **Prompt guard & security posture** (`/security`) - local in-memory heuristic
  scanner for prompt injection, shell pipe execution, secret harvesting and
  exfiltration patterns (nothing stored or sent to an LLM), plus admin-only posture.
- **Fleet Office, System metrics, palette & i18n** - visual project rooms on `/office`,
  host and database metrics on `/system`, a global `⌘K`/`Ctrl+K` command palette,
  and shell language switching (`English`, `Español`, `Deutsch`, `Français`).
- **MCP server (27 tools)** - `/api/mc/mcp` and stdio bridge `fmc mcp serve` let MCP
  clients (Claude Code, Hermes, Codex, Cursor) manage projects, onboard agents via
  single-use pairing codes, create/delegate/claim tasks, handle approvals, post
  messages, read/write scoped memory, use skills and query token/cost stats.
- **Optional external issue import** (`/settings/integrations/issues`) - disabled
  by default on the server (`FMC_ISSUES_SYNC_ENABLED` unset returns 403 for
  everyone); tokens come only from server env, dry-run preview, idempotent import.
- **Audit and usage** - append-only audit events plus token, request and real cost
  summaries by agent and model (handler captures FlightPlan `usage.cost`, LiteLLM
  cost headers, or configured per-million-token pricing).
- **Settings and MCP** - instance settings, an MCP information page and a
  bearer-protected `/api/mc/mcp` JSON-RPC endpoint.
- **Optional integrations** - FlightPlan model routing, local
  OpenAI-compatible/Ollama models, S3-compatible artifacts, and local Docker or
  FlightPlan hosting. All connectors are additive and can be disabled.

## Enterprise governance, blueprints, SDKs and hybrid retrieval

Seven deeper operator and platform capabilities extend the core panel. Each has
its own detailed customer guide:

- **Cross-framework Adapter SDK & one-time enrollment** ([guide](docs/cross-framework-sdk.md))
  - `POST /api/mc/connect` exchanges a single-use `fpair_...` pairing code once for
    a scoped runtime token (replay or bogus code returns 401).
  - Zero-dependency Python SDK in [`sdk/python/`](sdk/python) (`FMCClient`,
    `FMCAdapter`, `run_worker_loop`, and CrewAI / LangGraph / AutoGen / OpenClaw
    bridges that work via duck typing without heavy framework installs).
  - TypeScript SDK in [`sdk/typescript/`](sdk/typescript) (uses `fetch`, runs
    directly on modern Node).
  - Runtime config files saved by the SDK are `chmod 0600` (parent dirs `0700`).
- **Budgets, spend analytics & hard caps** ([guide](docs/budgets-and-caps.md))
  - Daily/monthly USD and token budgets per project or agent (`/budgets`) computed
    from real `usage_events.cost_usd` (14-day spend SVG chart, burn-rate and monthly
    projection).
  - `action_on_exceed = "pause"` blocks new task creation (HTTP 429), task claims
    and Auto-dispatch for that project; `action_on_exceed = "review"` routes new
    tasks into review hold instead of `queued`.
  - SSRF-guarded budget webhook alerts with 1-hour cooldown plus event-bus
    publishing (`budget.exceeded`) into notification channels.
- **Agent Blueprints & reversible Demo Fleet** ([guide](docs/agent-blueprints.md))
  - `/blueprints` gallery deploys one of 6 role-ready blueprints (Release Manager,
    Security Auditor, Research Analyst, QA Reviewer, DevOps On-Call, Knowledge
    Curator) in one click with playbook instructions, scopes, model settings,
    3 starter tasks and optional starter schedule.
  - Demo Fleet one-click seeder creates 2 fictional demo projects, 4 agents, 14
    tasks across Kanban stages (3 review-ready deliverables you can approve
    immediately), 4 FTS-indexed knowledge docs and 3 memories — schedules stay
    disabled so demo costs $0. Repeat seed is a no-op and `Remove demo fleet`
    removes only demo entities (never non-demo work).
- **Sandboxed Issue → PR → CI loop** ([guide](docs/git-workflows.md))
  - `/git-workflows` (opt-in: `FMC_GIT_WORKFLOW_ENABLED=true` and
    `FMC_GIT_WORKSPACE_ROOT=/path/to/repos`; disabled by default -> 403 for
    everyone). Prepares isolated git worktrees under `.mc-worktrees` on task
    branches `mc/task-...` from allowlisted repo folders under the workspace root
    (symlink/path escapes rejected).
  - Executes local `claude`, `codex` or `hermes` CLI with restricted non-secret
    child env, process-group timeouts and redacted output; commits only on the
    task branch and moves the task into `review` (human review gate).
  - Optional draft-only GitHub PR creation requires `FMC_GIT_PUSH_ENABLED=true`
    and server-only `GITHUB_TOKEN`/`GH_TOKEN` (token passed via git config env
    extraheader, never argv); CI check-run status refresh never auto-merges or
    changes human review state.
- **Visual Pipeline DAG builder** ([guide](docs/workflow-dag.md))
  - `/workflow-dag` interactive drag-and-drop SVG node canvas (keyboard arrow
    nudging too) with Auto-layout by topological waves, cycle/missing-dependency
    validation, fan-out/fan-in parallel branches, upstream result conditions
    (`contains`/`not_contains`/`equals` — false conditions cancel and skip
    cleanly without deadlocking fan-in) and `Approval` nodes held in human review.
  - Persists as real `PipelineTemplate` steps and executes through the shared
    pipeline engine (`PipelineRun` / `PipelineRunStep`) with 3s live run polling.
- **Hybrid local retrieval** ([guide](docs/hybrid-retrieval.md))
  - `/retrieval` combines genuine SQLite FTS5 `bm25()` lexical scores with local
    deterministic 256-d feature-hashing vector embeddings (zero downloads, zero
    external API calls) and adjustable hybrid weight.
  - Strict pre-scoring authorization: agents only search non-archived docs and
    project memories of their own member projects (never global memories), and
    non-member `project_id` queries return 404.
- **Notification channels & operator report exports** ([guide](docs/reports-and-notifications.md))
  - `/reports` channels for Slack, Discord, ntfy, generic webhooks and Telegram
    (bot token from server-only env `FMC_TELEGRAM_BOT_TOKEN`, never entered in
    browser or stored in DB). Webhook URLs masked in API responses, SSRF URL
    validation, Slack mention-escaping, dry-run previews vs explicit live test.
  - Operator handoff reports (`GET /api/mc/reports/operator` and `/export` in
    `html`, `json`, `csv` formats, plus Print / Save PDF from UI) with completion
    receipts, real spend by project, approvals and audit highlights — HTML
    escaped (zero script tags) and CSV formula-injection protected.

Feature docs also include customer-facing contracts in
[`docs/CONTRACTS.md`](docs/CONTRACTS.md) and the OpenAPI schema in
[`openapi.json`](openapi.json) (run `python3 scripts/export_openapi.py` and
`python3 scripts/check_openapi_sync.py`).

## Governance and workflow showcase screenshots

| Budgets & hard caps | Blueprints & Demo Fleet |
| --- | --- |
| ![Budgets and spend chart](docs/screenshots/24-budgets.png) | ![Blueprints gallery](docs/screenshots/25-blueprints.png) |
| **`/budgets`** — real spend KPIs, 14-day spend chart and pause/review budgets | **`/blueprints`** — one-click role blueprints and reversible demo fleet |

| Sandboxed Git workflows | Pipeline DAG builder |
| --- | --- |
| ![Git workflows](docs/screenshots/26-git-workflows.png) | ![Workflow DAG builder](docs/screenshots/27-workflow-dag.png) |
| **`/git-workflows`** — isolated worktrees, draft PRs and human review gates | **`/workflow-dag`** — parallel DAG canvas with approval gates and conditions |

| Hybrid local retrieval | Reports & notifications |
| --- | --- |
| ![Hybrid retrieval](docs/screenshots/28-hybrid-search.png) | ![Reports and notifications](docs/screenshots/29-reports-notifications.png) |
| **`/retrieval`** — FTS5 + local vector hybrid scoring with project isolation | **`/reports`** — SSRF-safe notification channels and handoff exports |

## Screenshots

Captured from the live local open-source panel running real workflows backed by
FlightPlan.ai model inference (`TEE/deepseek-v4.1-flash`). High-resolution images live in
[`docs/screenshots/`](docs/screenshots/).

![Open Source Mission Control for FlightPlan.ai hero banner](docs/screenshots/00-showcase-hero-banner.png)

| Live agent sessions | Two-pane operator chat |
| --- | --- |
| ![Live agent sessions with active tasks and run events](docs/screenshots/02-live-sessions.png) | ![Operator and FlightPlan-backed agent chat](docs/screenshots/03-agent-chat.png) |
| **Live view (`/live`)** — online agents, current tasks, run events and token usage with SSE push | **Chat (`/messages`)** — direct operator-agent messaging with real model replies |

| Sequential pipelines | Deliverable artifacts |
| --- | --- |
| ![Completed pipeline run steps](docs/screenshots/05-pipeline-run.png) | ![Artifact preview pane](docs/screenshots/07-artifacts.png) |
| **Pipelines (`/pipelines`)** — one ready step at a time, immutable run snapshots | **Artifacts (`/artifacts`)** — local deliverables with preview and download |

| Alert rules with dry-run | Voice conversations |
| --- | --- |
| ![Alert dry-run preview without sending](docs/screenshots/09-alerts-dry-run.png) | ![Voice conversation transcript](docs/screenshots/11-voice-conversation.png) |
| **Alerts (`/settings/alerts`)** — non-sending dry-run explanations and delivery log | **Voice (`/voice`)** — local browser speech with text fallback and chat reply sync |

| Kanban task board | Review inbox with model deliverables |
| --- | --- |
| ![Kanban board with priority chips and assigned agent tasks](docs/screenshots/04-task-board.png) | ![Review inbox awaiting human approval](docs/screenshots/15-reviews-inbox.png) |
| **Task board (`/board`)** — drag-and-drop Kanban, priority chips and Auto-dispatch | **Reviews (`/reviews`)** — approve with a receipt or reject with retry feedback |

| Completion receipts | Fleet Standup briefing |
| --- | --- |
| ![Completion receipts](docs/screenshots/16-reviews-receipts.png) | ![FlightPlan model standup briefing](docs/screenshots/18-standup-briefing.png) |
| **Receipts** — immutable completion records with real token and cost totals | **Standup (`/standup`)** — 24h KPI digest plus FlightPlan model briefing |

| Schedules | Knowledge relationship graph |
| --- | --- |
| ![Schedules](docs/screenshots/17-schedules.png) | ![Knowledge graph](docs/screenshots/19-knowledge-graph.png) |
| **Schedules (`/schedules`)** — cron/interval rules, preview and run-now | **Knowledge (`/knowledge`)** — FTS5 search and interactive graph |

| Prompt-injection guard | Fleet Office |
| --- | --- |
| ![Security prompt guard](docs/screenshots/20-security-scanner.png) | ![Fleet Office](docs/screenshots/21-fleet-office.png) |
| **Security (`/security`)** — local heuristic risk scoring and findings | **Fleet Office (`/office`)** — agents grouped into project rooms |

| Command palette | System metrics |
| --- | --- |
| ![Command palette](docs/screenshots/23-command-palette.png) | ![System metrics](docs/screenshots/22-system-metrics.png) |
| **`⌘K` palette** — jump to pages, tasks, projects and agents | **System (`/system`)** — host, disk, database and fleet metrics |

More views: [overview](docs/screenshots/01-overview-dashboard.png),
[task run timeline](docs/screenshots/06-task-timeline.png),
[governed skills](docs/screenshots/08-skills-governance.png),
[approvals](docs/screenshots/12-approvals.png), and
[directive triage](docs/screenshots/14-directives-triage.png).

## Product modes

**Local only (default).** No FlightPlan account or cloud dependency is
required. Authentication is local, data is stored in SQLite under
`FMC_DATA_DIR`, artifacts can live on the local filesystem, and an agent can
use a local model server. The panel remains usable when every connector is
disabled or unreachable.

**Connected (optional).** Add a FlightPlan API key for model routing, an
S3-compatible bucket for artifacts, and FlightPlan or local Docker for hosting.
Integrations are configured at runtime in **Settings -> Integrations** (or via
`PATCH /api/mc/integrations/{type}`) and stored in the local database; secrets
are write-only and never returned by the API. See
[Connected mode](#connected-mode-optional).

## Features and parity

| Area | Current |
| --- | --- |
| Auth | First-run admin setup, local email/password login, bearer sessions |
| Projects and tasks | CRUD, agent assignment, task lifecycle, comments/results, fleet-wide task board with manual creation and confirmed deletion of terminal tasks |
| Agents | Registration, tokens (create/rotate/revoke), scopes, liveness, model binding |
| Messages | Two-pane agent/project chat at `/messages`, direct-to-agent routing, live SSE push plus continuous polling |
| Directives | Operator directives with pending/acknowledged/completed lifecycle, agent acknowledgement and execution results, SSE + poll delivery |
| Coordinator | Deterministic fleet briefing, agent workload and explicit task delegation |
| Approvals | Request, list, inspect, approve/reject with note, TTL expiry, cancel, linked-task sweep, decision history and CSV export |
| Task & run detail | Deep-link `/tasks/[id]` page, run-event timelines (`POST/GET /api/mc/tasks/{id}/run-events`), `/live` multi-session steering and `/sessions/[id]` |
| Pairing & launch | One-time secretless enrollment codes (SHA-256 hashed at rest, single-use, rate-limited claim), `/connect`, `/onboarding`, persisted `/launch` wizard, `fmc agent pair` |
| Artifacts | Local-first uploads under `FMC_DATA_DIR/artifacts` (8 MiB cap), text/markdown preview, authenticated download, `/artifacts` browser |
| Alerts | Allowlisted conditions, non-sending dry-run explanations, SSRF-guarded webhooks, cooldown deduplication, delivery log at `/settings/alerts` |
| Queue, roster & leases | `/queue` ready work and workloads, `/workers` availability, `/leases` task and resource mutual-exclusion leases with TTL and reclaim |
| Pipelines | Reusable sequential/DAG templates, frozen run snapshots, task-hook auto-promotion of one ready step at a time, pause/resume/cancel/retry, `/pipelines` |
| Memory, models & BYOK | Workspace/project memory at `/memory` plus bounded agent context block, project role model policy, write-only provider credential profiles at `/settings/providers` |
| Governance | `/skills` heuristic security scanner (reject never ships, warn requires privileged approval), `/refusals` log, `/git` bindings and agent-reported repo state |
| Voice | `/voice` push-to-talk conversation with local browser speech APIs, text fallback, session persistence and real chat reply sync |
| Audit, usage and attention | Append-only events, usage summaries, actionable notifications and global search |
| Settings and MCP | Instance settings, 27 scoped `/api/mc/mcp` JSON-RPC tools (incl. project/agent onboarding via pairing codes), coordinator-only tools and safe workspace export |
| Kanban & priority | 7-column drag-and-drop `/board`, priority chips/filters, Auto-dispatch, atomic `/api/mc/tasks/claim-next` |
| Review & receipts | Per-project `require_review` gate, `/reviews` inbox, feedback requeue and immutable completion receipts |
| Schedules & standup | Cron/interval schedules with timezone preview, atomic background loop, `/standup` digest and FlightPlan briefings |
| Knowledge | `/knowledge` SQLite FTS5 search with strict project visibility and interactive SVG relationship graph |
| Local CLI runtimes | `claude` / `codex` / `hermes` handlers with restricted argv/cwd/env and live redacted stdout run events |
| Security & UX tools | `/security` prompt-injection scanner and posture, `/office` rooms, `/system` metrics, `⌘K` palette, `es`/`de`/`fr` shell switcher |
| Session controls | Interrupt / continue on `/sessions/[id]` plus live read-only agent output console |
| Budgets & caps | Daily/monthly USD & token budgets per project/agent, spend chart, pause/review hard-stop enforcement and alerts |
| Blueprints & demo fleet | 6 one-click role blueprints plus idempotent, removable demo fleet seeding (`/blueprints`) |
| Cross-framework SDKs | One-time `POST /api/mc/connect` enrollment plus Python & TypeScript SDKs for custom, CrewAI, LangGraph, AutoGen and OpenClaw bridges |
| Git PR/CI loop | Opt-in isolated worktree CLI coding runs, branch commits, draft-only PRs and CI status checks behind human review (`/git-workflows`) |
| Pipeline DAG builder | Visual DAG canvas with parallel fan-out/fan-in, conditions and approval gates on the shared pipeline engine (`/workflow-dag`) |
| Hybrid retrieval | SQLite FTS5 `bm25` plus offline 256-d vector cosine hybrid search (`/retrieval`) |
| Reports & notifications | Slack/Discord/ntfy/webhook/Telegram channels with dry-run + event bus, and HTML/JSON/CSV handoff reports (`/reports`) |
| External assistants | `fmc mcp serve` stdio proxy plus ChatGPT Secure MCP Tunnel setup and discovery testing |
| Integrations | `flightplan`, `local_models`, `s3`, `hosting`, `agentic_hosting` |
| Clients | Web panel (Next.js) on port 3100, API on port 4100, `fmc` CLI, `fmc_agent` runtime |

## Architecture

```
web/ (Next.js, :3100)  ->  api/ (FastAPI, :4100)  ->  SQLite or PostgreSQL
                               |                        FMC_DATA_DIR (/data)
                               +-- optional connectors: FlightPlan, S3, local models,
                                   local Docker or FlightPlan hosting
cli/ (fmc)  and  agent/ (fmc_agent) talk to the API with bearer tokens
```

- `api/` - FastAPI + SQLAlchemy 2, SQLite by default, PostgreSQL via `DATABASE_URL`.
- `web/` - Next.js App Router + TypeScript + Tailwind; uses `NEXT_PUBLIC_API_URL`
  (default `http://localhost:4100`).
- `cli/` - `fmc` command-line tool for setup, agent enrollment/run, MCP stdio
  proxy and integration checks.
- `agent/` - `fmc_agent` runtime that heartbeats, polls tasks/messages, invokes
  a configured model/command and reports results.
- `scripts/`, `Dockerfile.*`, `docker-compose.yml` - local and container packaging.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and
[`docs/CONTRACTS.md`](docs/CONTRACTS.md) for details.

## Quick start (Docker, local only)

Requirements: Docker with the Compose v2 plugin (`docker compose`, v2.24 or
newer). Ports 3100 and 4100 must be free on the host.

```bash
cp .env.example .env
docker compose up --build
# or, using make:
make compose-up
```

Then:

1. Open <http://localhost:3100/setup> and create the first admin account.
2. Sign in at <http://localhost:3100>.
3. Check the API directly at <http://localhost:4100/api/health>.

Useful commands:

```bash
./scripts/smoke.sh          # or: make smoke  - checks API health, auth status, auth guard and web shell
docker compose logs -f      # or: make compose-logs
docker compose down         # or: make compose-down  (named data volumes are kept)
docker compose down -v      # stop and delete the data volumes
```

By default ports are published on `127.0.0.1` only (`FMC_BIND`, or the legacy
alias `FMC_BIND_ADDRESS`, in `.env`). Data persists in the named volume
`mc-data` (API data directory, mounted at `/data`; `fmc_data` is retained
read-only at a nested legacy path) and, when enabled, `fmc_pgdata` (PostgreSQL).
The API exposes `GET /api/health` (probes the database; returns 503 when the
database is unreachable) and the API image healthchecks it; the web image
checks `/`. Compose passes only an explicit environment allowlist to `api` and
`web` — never a blanket `.env` `env_file` — so `POSTGRES_PASSWORD` never leaks
into application/web containers. SQLite uses WAL mode and a 5s busy timeout.

## Local development (without Docker)

Requirements: Python 3.12 and Node.js 22 with npm.

```bash
./scripts/dev.sh            # or: make dev
```

`scripts/dev.sh` does not read `.env`; export variables in your shell or rely on
the defaults below.

`scripts/dev.sh`:

- creates a root `.venv` and installs API dependencies from
  `api/requirements.txt` (or `api/pyproject.toml`) when needed;
- installs web dependencies when `web/node_modules` is missing (`npm ci` with a
  lockfile, otherwise `npm install`);
- stores local data in `.dev-data/` (`FMC_DATA_DIR`, SQLite at `mc.sqlite3`);
- runs the API with reload on <http://localhost:4100> and the web panel on
  <http://localhost:3100>.

Override defaults with environment variables: `API_PORT`, `WEB_PORT`,
`FMC_DATA_DIR`, `DATABASE_URL`, `NEXT_PUBLIC_API_URL`, `PYTHON` or
`FMC_SKIP_INSTALL=1` (skip dependency installation).

To run components manually:

```bash
# API
python3 -m venv .venv && .venv/bin/pip install -r api/requirements.txt
cd api && ../.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 4100 --reload

# Web (in another terminal)
cd web && npm ci && NEXT_PUBLIC_API_URL=http://localhost:4100 npm run dev -- --port 3100
```

## Connected mode (optional)

Everything in **Settings -> Integrations** is optional and can be enabled
independently. The panel works offline with none of them configured.

- **FlightPlan** - model routing/inference with a FlightPlan API key and
  default model; base URL defaults to `https://flightplan.ai`.
- **Local models** - an OpenAI-compatible server or Ollama, for example
  `http://host.docker.internal:11434/v1` when the API runs in Docker. From a
  container, `host.docker.internal` reaches the host on Docker Desktop; on
  Linux, point it at an address reachable from the container.
- **S3-compatible artifacts** - `local` (default, under `FMC_DATA_DIR/files`),
  `minio`, `s3_compatible` or `flightplan` driver, with endpoint, region,
  bucket, prefix and credentials.
- **Hosting / agentic hosting** - `local_docker` (requires a usable Docker
  daemon/socket) or `flightplan` with a base URL and token.

Configure each connector in the panel or with the API, then use its **Test**
action (`POST /api/mc/integrations/{type}/test`) to validate connectivity. Test
failures and offline connectors must not take down the rest of the panel.

## Configuration

All runtime configuration is environment-based. Copy `.env.example` to `.env`
for Compose or local use; `.env` is git-ignored and must never contain
production credentials.

| Variable | Default | Description |
| --- | --- | --- |
| `FMC_DATA_DIR` | `./data` (`/data` in Compose) | Data directory for SQLite, files and local artifacts |
| `DATABASE_URL` | unset -> SQLite at `$FMC_DATA_DIR/mc.sqlite3` | SQLAlchemy URL, e.g. `postgresql+psycopg://...` |
| `FMC_CORS_ORIGINS` | `http://localhost:3100,http://127.0.0.1:3100` | Comma-separated browser origins allowed to call the API |
| `FMC_SESSION_TTL_HOURS` | `720` | Local session lifetime in hours |
| `API_PORT` | `4100` | Host port mapped to API container port 4100 |
| `WEB_PORT` | `3100` | Host port mapped to web container port 3100 |
| `FMC_BIND` | `127.0.0.1` | Interface the Compose ports bind to (`FMC_BIND_ADDRESS` is a legacy fallback alias) |
| `FMC_BIND_ADDRESS` | `127.0.0.1` | Legacy alias used when `FMC_BIND` is unset/empty |
| `NEXT_PUBLIC_API_URL` | `http://localhost:4100` | Browser-visible API URL; inlined at web build time |
| `NEXT_PUBLIC_REPO_URL` | unset | Optional public repository base URL used by `/docs/reference` "Further reading" links (targets `<base>/blob/main/<path>`); leave unset to render non-link cards |
| `FMC_API_INTERNAL_URL` | `http://localhost:4100` (`http://api:4100` in Compose) | Target for the web server's `/api/*` rewrite |
| `FMC_PUSH_WEBHOOK_URLS` | empty | Optional comma-separated webhook URLs that receive async `{type,data}` event POSTs (3s timeout, non-blocking) |
| `FMC_AGENT_PUSH_ENABLED` | `true` | Agent runtime subscribes to SSE push to wake its poll loop immediately (set `0`/`false` to disable) |
| `FMC_AGENT_PUSH_RECONNECT_MAX_SECONDS` | `30` | Maximum reconnect backoff for the agent SSE push subscriber |
| `FMC_POLL_INTERVAL` | `3` | Agent periodic poll fallback interval in seconds (still runs even with push enabled) |
| `FMC_RUN_EVENTS_ENABLED` | `true` | Agent runtime reports `started`/`progress`/`completed`/`error` run events to tasks it executes |
| `FMC_MEMORY_CONTEXT_ENABLED` | `true` | Agent runtime prepends bounded workspace/project memory context to model prompts (global context also applies to direct chat) |
| `FMC_REPORT_GIT` / `FMC_GIT_REPO_PATH` | `false` / cwd | When enabled, agent reports branch, commit SHA and dirty state for configured project git bindings |
| `FMC_HANDLER_TYPE` | `FMC_HANDLER` | Alias for selecting the runtime handler type (`echo`, `noop`, `http`, `command`) |
| `POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` | `fmc` / `fmc` / unset (required) | Credentials for the optional `postgres` profile; set a strong `POSTGRES_PASSWORD` in `.env` — there is no default password |

Integration settings (including their secrets) are not read from `.env`; they
are stored in the API database as described above.

### Local authentication

v0.1 uses built-in local email/password authentication only. There is no
external identity provider, SSO or cloud login. On a fresh instance,
`GET /api/auth/status` reports `setup_required: true`; complete
`/setup` to create the first admin, after which `/setup` returns 409 and normal
logins use `/login`. The API issues bearer tokens; the web panel stores the
token in browser `localStorage` under `fmc_token`. Roles are `admin` and
`member`. Admins can list and create accounts via `GET|POST /api/auth/users` or
in **Settings -> Members & access**; signing out calls `POST /api/auth/logout` to
revoke the server session. See [SECURITY.md](SECURITY.md) for the threat model and hardening
checklist.

### PostgreSQL (optional profile)

The default database is SQLite, stored under `FMC_DATA_DIR`. To use the
bundled PostgreSQL 16 service:

```bash
# in .env (replace both password placeholders; URL-encode special characters in DATABASE_URL)
POSTGRES_PASSWORD=choose-a-strong-local-password
DATABASE_URL=postgresql+psycopg://fmc:<url-encoded-password>@postgres:5432/fmc

docker compose --profile postgres up --build
# or: make compose-postgres
```

Notes:

- The API container image includes the `psycopg` driver, so the profile works
  without changing the API image.
- The host password in `DATABASE_URL` must match `POSTGRES_PASSWORD`
  (`POSTGRES_USER`/`POSTGRES_DB` default to `fmc`).
- PostgreSQL is not published to the host; connect with
  `docker compose exec postgres psql -U fmc -d fmc` (or your configured user/db).
- `fmc_pgdata` persists the database. Data is not migrated automatically
  between SQLite and PostgreSQL. `/api/mc/export` returns a partial JSON data
  export (it excludes users, sessions, tokens and integration secrets) and there
  is no API import endpoint — it is not a full backup or migration tool. Use a
  database-level backup/restore (SQLite online backup into a fresh volume, or
  `pg_dump` / `pg_restore` for PostgreSQL) when moving or backing up data.
- When using an external PostgreSQL server, set `DATABASE_URL` accordingly and
  ensure the driver is installed in your API environment.

## Security and limitations

The default stack is intended for local or trusted-network use:

- **No transport security in the Compose stack.** There is no TLS terminator;
  put the web/API behind an HTTPS reverse proxy before exposing it beyond
  loopback. The default bind address is `127.0.0.1`.
- **Local auth is minimal.** No SSO/OIDC, MFA, fine-grained RBAC, or
  multi-tenant isolation; the instance is single-tenant with `admin` and
  `member` roles.
- **Secrets at rest.** Integration secrets and tokens live in the local
  database (SQLite file or PostgreSQL). v0.1 does not encrypt them at rest;
  protect `FMC_DATA_DIR`/volumes with OS permissions, disk encryption and
  restricted backups. Agent tokens are displayed only at creation/rotation.
- **Agents are not sandboxed.** Approvals are a workflow control; the agent
  runtime and any model/command it invokes run with their own permissions.
- **Local Docker hosting and local Git/CLI workflows are host-process features.**
  Enabling the local Docker hosting driver or sandboxed git workflows requires
  host `docker` / `git` / CLI agent binaries that are not bundled in the minimal
  Compose API image; run the API on the host (`make dev`) for those features, and
  treat Docker socket access as host-level privilege.
- **Audit is application-level.** Events are exposed through an append-only API,
  but direct database/volume access can modify stored data.
- **No production credentials or internal URLs ship in this repository.** All
  example values are local defaults.

Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## Development and testing

| Command | What it does |
| --- | --- |
| `make dev` | Run API and web locally with hot reload (`scripts/dev.sh`) |
| `make test` | Run API pytest, web Vitest (`npm test`), CLI pytest and agent pytest (run `make typecheck` separately) |
| `make test-api` / `test-web` / `test-cli` / `test-agent` | Run one suite |
| `make typecheck` | Web typecheck |
| `make build` | Build API and web images with `docker compose build` |
| `make compose-up` / `compose-down` / `compose-logs` | Manage the local stack |
| `make compose-postgres` | Start the stack with the optional PostgreSQL profile |
| `make smoke` | Run `scripts/smoke.sh` against a running stack |
| `make check-yaml` | Validate `docker-compose.yml` and workflow YAML (requires PyYAML) |

Test suites are designed to run offline: external HTTP calls are mocked (for
example with `respx`) and tests use temporary data directories. Do not require
a FlightPlan account, S3 bucket or live model server for tests.

CI (`.github/workflows/ci.yml`) runs separate jobs for:

- **API** - install `api/` dependencies and run `pytest` (skipped if `api/` is
  absent);
- **Web** - `npm ci` (or `npm install`), typecheck, lint if configured, and
  `npm run build` with `NEXT_PUBLIC_API_URL=http://localhost:4100`;
- **CLI and agent** - install each package and run its `pytest` suite;
- **Packaging sanity** - YAML parsing, `docker compose config`, `bash -n` and
  `shellcheck` on `scripts/*.sh`.

Additional end-to-end audit scripts (isolated ports and temporary databases):

```bash
python scripts/verify-all-features.py   # 12 baseline HTTP/SSE checks against disposable uvicorn
python scripts/audit-all-features.py    # 16 live Tiers 1-3 checks with real CLI pairing and AgentRuntime
```

All four test suites run in CI on every push and pull request — check CI runs for
current test totals rather than pinned counts here. `docs/FEATURE_AUDIT.md`
maps the Tiers 1-3 feature areas to their test files and live checks.

Container builds use `Dockerfile.api` (context `.`, Python 3.12 slim, non-root,
`uvicorn app.main:app` on 4100) and `Dockerfile.web` (context `.`, Node 22
multi-stage build, standalone `node server.js` on 3100). BuildKit uses the
Dockerfile-specific `.dockerignore` files, with root `.dockerignore` as a safe
fallback; both exclude nested `.env` files, keys and local artifacts.

## MCP clients and the 27-tool toolset

Run the stdio bridge for MCP clients (`fmc mcp serve` forwards JSON-RPC to
`POST /api/mc/mcp`):

```json
{
  "mcpServers": {
    "flightplan-mission-control": {
      "command": "fmc",
      "args": ["mcp", "serve", "--api-url", "http://127.0.0.1:4100"],
      "env": {
        "FMC_API_URL": "http://127.0.0.1:4100",
        "FMC_AGENT_TOKEN": "PASTE_AGENT_TOKEN"
      }
    }
  }
}
```

For an operator-assistant MCP client that should also create projects for other
agents and mint onboarding codes, run `fmc login` once so a user session is
stored in `~/.config/fmc/config.json` and omit `FMC_AGENT_TOKEN` from `env` (the
user session token is used). Permission rules:
- **Agent tokens** call tools matching their scopes. Coordinators/managers with
  `tasks:write` can create projects (self-attached). Agents with `tasks:write`
  can `claim_next_task` from member projects; memory reads/writes via MCP are
  limited to project memories of projects they belong to (global memory writes
  and cross-project access are denied). `add_task_comment` requires `messages:write`.
- **Admin human users** additionally get `create_agent` (returns safe metadata,
  never a long-lived token) and `create_enrollment_code` (returns a short-lived
  single-use `fpair_...` code once). Hand that code to a new machine to run
  `fmc agent pair`, which exchanges it once for a scoped runtime token.

The 27 tools: `list_projects`, `create_project`, `list_tasks`, `get_task`,
`create_task`, `update_task`, `delegate_task`, `coordinator_overview`,
`coordinator_delegate`, `get_overview`, `list_agents`, `create_agent`,
`create_enrollment_code`, `report_heartbeat`, `claim_next_task`, `list_messages`,
`post_message`, `list_comments`, `add_task_comment`, `request_approval`,
`read_memory`, `write_memory`, `list_skills`, `get_skill`, `search_knowledge`,
`get_token_stats`, `get_costs`.

## Local Claude Code, Codex and Hermes CLI agents

To run an `fmc` worker through a locally installed coding CLI instead of an HTTP
model endpoint, set `handler.type` to `cli`:

```bash
FMC_HANDLER_TYPE=cli \
FMC_CLI_TOOL=claude \
FMC_CLI_WORKSPACE_ROOT=/path/to/project \
FMC_CLI_TIMEOUT=600 \
fmc agent run --config /path/to/agent.json
```

- `FMC_CLI_TOOL` accepts only `claude` (`-p`), `codex` (`exec --skip-git-repo-check`)
  or `hermes` (`-z`, no `--yolo` forced). Prompts are passed as one argv item
  (`shell=False`), cwd is fixed by the operator's config, and control/API secrets
  in the parent environment are not passed to the child.
- Stdout lines stream live as `'output'` run events (token patterns redacted)
  into `/sessions/[id]` and `/tasks/[id]`; `FMC_AUTO_CLAIM_UNASSIGNED=true` lets
  an idle worker claim unassigned queued tasks from its projects by priority.

## Turnkey Docker stack, OpenAPI and TUI

```bash
cp .env.example .env
docker compose up -d --build
# Web: http://127.0.0.1:3100   API: http://127.0.0.1:4100
```

Compose binds to `127.0.0.1` by default (`FMC_BIND` overrides), persists data in
the `mc-data` volume and supports an optional `--profile postgres` profile. See
[`docs/docker-quickstart.md`](docs/docker-quickstart.md) and `make docker-up` /
`make test`. Terminal dashboard: `fmc tui` (or `fmc tui --once` for a plain
snapshot). Regenerate or verify the REST schema with
`python3 scripts/export_openapi.py` and `python3 scripts/check_openapi_sync.py`.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and
[`docs/CONTRACTS.md`](docs/CONTRACTS.md) before opening a pull request, follow
the [Code of Conduct](CODE_OF_CONDUCT.md), and report security issues privately
per [SECURITY.md](SECURITY.md).

## License

MIT - see [LICENSE](LICENSE).
