# Architecture

FlightPlan Mission Control Open Source is a standalone local-first application:

- `api/`: FastAPI + SQLAlchemy 2 + SQLite (default) / PostgreSQL (`DATABASE_URL`). Serves `/api/*` on port 4100.
- `web/`: Next.js App Router + TypeScript + Tailwind. Serves the panel on port 3100 and proxies `/api` to the API (or uses `NEXT_PUBLIC_API_URL`).
- `cli/`: `fmc` command-line tool for local setup, agent enrollment/runner, MCP helper and integration checks.
- `agent/`: lightweight local agent runtime package that polls/heartbeats Mission Control, receives tasks/messages, invokes a configured model/command, and reports results.
- `scripts/`, `docker-compose.yml`, `.env.example`: local/Docker packaging.

## Product modes

1. **Local only (default)**: no FlightPlan account or cloud dependency. Local auth, local SQLite, local filesystem/S3-compatible artifact storage, optional local OpenAI-compatible model server, optional local Docker hosting driver.
2. **Connected**: optional FlightPlan account/routing, FlightPlan S3, hosting and agentic hosting. Connected features are additive; the panel remains fully usable when any connector is disabled or unreachable.

## Core domains / parity

- Auth: first-run admin setup, local email/password login, bearer sessions.
- Projects and tasks: create projects, assign agents, task lifecycle, comments/results.
- Agents: local registration, token issue/rotate/revoke, scopes, heartbeat/liveness, model binding, runtime instructions.
- Messages: project/user/agent chat with SSE server push (`GET /api/mc/events/stream`, `GET /api/mc/agents/{id}/events`), optional webhooks, and continuous polling fallback.
- Approvals: request/list/decide human approvals with audit trail.
- Audit and usage: append-only audit events, token/cost usage summaries.
- Settings/MCP: account settings, MCP access page and bearer-protected `/api/mc/mcp` JSON-RPC endpoint.
- Integrations: optional FlightPlan routing, local OpenAI-compatible routing, S3-compatible artifacts, local/FlightPlan hosting, local/FlightPlan agentic hosting.

## Extension modules (Tiers 1–3)

- Extension SQLAlchemy models live in `api/app/models_<domain>.py` and are
  auto-discovered by `database.register_extension_models()` (`pkgutil.iter_modules`
  over `app` for `models_*`) so `Base.metadata` includes every extension table
  declared in `models_*` modules at startup and test setup without editing
  `models.py`. All new tables reference core
  `projects`/`tasks`/`agents`/`users` with `ON DELETE CASCADE` or `SET NULL` so core
  deletions never fail on foreign keys; project deletion also unlinks local artifact blobs.
- Extension routers live in `api/app/routers/` and are registered in `main.py` via
  `EXTENSION_ROUTER_MODULES` **before** `core_router`, using full `/api/mc/...` paths
  with no prefix. Static subpaths (e.g. `/approvals/history`, `/skills/assignments`)
  are declared before sibling `/{param}` routes; an integration audit checks for
  duplicate `(method, path)` registrations and parameter-shadowed static paths.
- `api/app/services_task_hooks.py` provides a tiny in-process hook registry called
  from `core.update_task` after validation but before `db.commit()`. Hooks are
  stateless functions `(db, task) -> None` that never commit on their own; the
  pipelines hook uses this to materialize the next ready `Task` in the same atomic
  transaction. UI surfaces re-fetch on existing `task.updated` SSE events and polling.

## Contracts

Functional contracts and package boundaries are documented in `docs/CONTRACTS.md`. Contributors build against those contracts; do not silently change field names or routes.
