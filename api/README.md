# FlightPlan Mission Control — Core API

FastAPI + SQLAlchemy 2 + Pydantic v2 backend for FlightPlan Mission Control.
Local-first: SQLite by default, PostgreSQL via `DATABASE_URL`. Implements the
`/api/auth/*` and `/api/mc/*` core contracts from `docs/CONTRACTS.md`
(projects, agents + tokens, tasks, chat/messages, approvals, audit, usage,
settings, MCP JSON-RPC).

## Run locally

```bash
cd api
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --port 4100
```

Then open the web UI (default `http://localhost:3100`) and complete the
first-run admin setup. API docs are at `http://localhost:4100/docs`.

Environment variables (see `.env.example`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `FMC_DATA_DIR` | `./data` | Data directory; SQLite file is `<dir>/mc.sqlite3` |
| `DATABASE_URL` | unset | Overrides SQLite, e.g. `postgresql+psycopg://...` |
| `FMC_CORS_ORIGINS` | `http://localhost:3100,http://127.0.0.1:3100` | Allowed browser origins |
| `FMC_SESSION_TTL_HOURS` | `720` | Human session lifetime |
| `FMC_PUSH_WEBHOOK_URLS` | `` (empty) | Comma-separated outbound webhook URLs; new message/directive events are POSTed `{"type", "data"}` asynchronously (3s timeout, failures logged without bodies/query strings) |

PostgreSQL requires `pip install ".[postgres]"` (or `psycopg[binary]`).

## Tests

```bash
cd api
.venv/bin/pip install pytest httpx   # already in requirements.txt
.venv/bin/pytest
```

Tests run fully offline against a temporary SQLite file.

## Push notifications and directives

- `GET /api/mc/events/stream` (operator session bearer, `messages:read` scope):
  Server-Sent Events (`text/event-stream`) stream. Sends `: connected` on open,
  `: ping` keepalives (~15s), and frames of the form `event: <type>` followed by
  `data: {"type": "<type>", "data": {...}}`. Event types: `message.created`
  (all new messages, `MessageOut` JSON), `directive.created` /
  `directive.updated` (`DirectiveOut` JSON) and `task.updated`
  (`{id, title, status, agent_id}`).
- `GET /api/mc/agents/{agent_id}/events`: per-agent SSE stream. Accepts an
  operator session or that agent's own bearer token (other agents get 403).
  Carries inbound `message.created` for the agent (not its own replies),
  targeted `directive.created` and matching `task.updated` events.
- Polling endpoints (`GET /api/mc/messages`, etc.) continue to work unchanged;
  SSE is an additional low-latency notification channel, not a replacement.
- Slow SSE subscribers have bounded queues (100 events); overflow drops events
  only for that subscriber and never blocks HTTP handlers. Events are published
  after `db.commit()`. Database startup (`init_db()` / `create_all`) creates the
  `directives` table without altering existing tables.
- Directives (`/api/mc/directives`):
  - `POST /api/mc/directives` body `{"agent_id", "body" (1..8000 trimmed), "project_id"?}`
    -> `201` with `status="pending"` and `created_by` from principal. Requires
    `messages:write` (operator session or agent token with that scope); missing
    `agent_id`/`project_id` -> 404.
  - `GET /api/mc/directives?agent_id=&status=&limit=100&offset=0` -> `{"items", "total"}`
    ordered by `created_at` then `id`. Agent principals only ever see their own
    directives regardless of `agent_id` filter.
  - `POST /api/mc/directives/{id}/ack` and `POST /api/mc/directives/{id}/complete`
    (optional body `{"result": ""}`): operator or target agent only (403
    cross-agent); both idempotent (`pending -> acknowledged -> completed`).
  - Directive JSON keys: `id, agent_id, project_id, body, status, created_by,
    created_at, acknowledged_at, completed_at, result`. Lifecycle transitions
    write `directive.created` / `directive.acknowledged` / `directive.completed`
    audit events and appear in OpenAPI.

## Security notes

- Passwords: PBKDF2-HMAC-SHA256 (600,000 iterations, random salt, stdlib only).
  Hashes are stored; plaintext passwords are never persisted or returned.
- Human sessions and agent tokens (`fmc_...`) are random 256-bit tokens stored
  only as SHA-256 hashes with `last_four` metadata for display. Session tokens
  expire; agent tokens can be rotated or revoked.
- Raw agent tokens are returned once at creation/rotation and are never
  retrievable afterwards or written to audit metadata.
- Agent tokens authenticate `/api/mc/mcp`, MCP tools, message posting, task
  updates and usage reporting. Admin-only actions (agent management, token
  management, project deletion, settings changes) require a human admin
  session.
- Audit records are append-only through the API (no update/delete endpoints).
- SQLite files are local files; protect `FMC_DATA_DIR` with filesystem
  permissions. Integration secrets (owned by the optional integrations module)
  are not handled by the core API.

## Notes / scope

- There is no per-user read state for chat yet; `overview.unread_messages`
  counts messages authored by agents or the system.
- Messages and directives support both polling and push: polling remains
  available on `GET /api/mc/messages?after=...`, while SSE streams and optional
  outbound webhooks deliver near-real-time notifications.
- Approval `requested_by` / `decided_by` fields store display names (user
  name/email or agent name); audit events carry stable actor ids.
- `api/app/main.py` mounts the core routers and conditionally includes
  `api.app.integrations.router.router` when that module exists.
