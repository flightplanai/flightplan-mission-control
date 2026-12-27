# Agent Runtime and CLI

This document describes the local agent runtime (`agent/`, package
`fmc_agent`, command `fmc-agent`) and the Mission Control command-line tool
(`cli/`, package `fmc_cli`, command `fmc`). Both are plain Python 3.9+
packages that talk only to the REST/MCP contracts in `docs/CONTRACTS.md`; they
do not depend on the frontend and need no FlightPlan account.

```
agent/  fmc_agent   config · store · log · client · handlers · runtime · cli
cli/    fmc_cli     config · enroll · mcp_proxy · main   (depends on fmc_agent)
scripts/            install-agent.sh · agent-demo.sh · fmc_mock_server.py
```

## Install

From the repository root (source-only packages; never install the unclaimed
PyPI names `fmc-agent` or `fmc-cli` from a registry):

```bash
python -m pip install --index-url https://pypi.org/simple -e ./agent -e ./cli
# or into an isolated venv (~/.local/share/fmc/venv):
scripts/install-agent.sh
```

The runtime is also suitable for container sidecars; it needs only outbound
HTTP to `FMC_API_URL`.

## Quick start

```bash
export FMC_API_URL=http://localhost:4100

fmc init                                   # writes ~/.config/fmc/config.json (0600)
fmc login --email admin@example.com        # stores the user token (0600)
fmc agent enroll --name worker-1 --role builder
#   -> POST /api/mc/agents, POST /api/mc/agents/{id}/tokens
#   -> writes ~/.config/fmc/agent.json (0600) with agent_id + agent_token
fmc agent run                              # heartbeat + poll loop (Ctrl-C to stop)
```

Shorter version without the CLI config: `fmc agent enroll` output can be fed
directly to `fmc-agent run --config ~/.config/fmc/agent.json`. A single cycle
(`--once`) is handy for smoke tests and cron-like usage.

To try everything offline against a throwaway mock API:

```bash
scripts/agent-demo.sh
```

The demo starts `scripts/fmc_mock_server.py`, runs init → login → enroll →
`agent run --once` → integration test → MCP proxy, and prints the resulting
state and file permissions.

## `fmc` CLI reference

| Command | Summary |
| --- | --- |
| `fmc init [--api-url URL] [--config PATH] [--token T] [--force]` | Write the CLI config (0600). Refuses to overwrite an existing file unless `--force`; `--force` keeps an existing token unless `--token` is given. |
| `fmc login [--email E] [--password P] [--api-url URL] [--config PATH]` | `POST /api/auth/login`; stores `token`, `email`, `api_url` in the CLI config (0600). Prompts for missing fields on a TTY; otherwise requires flags or `FMC_EMAIL`/`FMC_PASSWORD`. |
| `fmc agent enroll …` | Create/reuse an agent, mint an agent token, write the agent config (0600). See flags below. |
| `fmc agent run [--config PATH] [--handler H] [--once] [--log-level L] [--api-url URL] [--token T] [--name N]` | Run the `fmc_agent` runtime. `--config` is the **agent** config. |
| `fmc mcp serve [--api-url URL] [--token T] [--config PATH] [--timeout S]` | stdio MCP proxy to `POST /api/mc/mcp`. |
| `fmc integration test <type> [--json]` | `POST /api/mc/integrations/{type}/test`; types: `flightplan`, `local_models`, `s3`, `hosting`, `agentic_hosting`. |

`fmc agent enroll` flags: `--name` (required for a new agent), `--role`,
`--description`, `--project-id` (repeatable), `--agent-id` (token for an
existing agent), `--scopes a,b`, `--label` (token label, default `fmc-cli`),
`--handler echo|noop|http`, `--model-base-url`, `--model-id`,
`--model-provider`, `--model-api-key`, `--output PATH` (agent config path,
default `~/.config/fmc/agent.json`), `--api-url`, `--token` (admin/user
token), `--config PATH` (CLI config), `--json`.

Exit codes shared by all commands: `0` success, `1` operation/API failure,
`2` configuration or usage error, `130` interrupted. Errors go to stderr as
`error: …`.

### Files and permissions

| Path | Mode | Purpose |
| --- | --- | --- |
| `~/.config/fmc/config.json` | 0600 | CLI session: `api_url`, `token`, `email`, optional `agent_config` |
| `~/.config/fmc/agent.json` | 0600 | Agent runtime config incl. agent token |

Writes go through `fmc_agent.store.write_private_json`: a `0600` temp file in
the same directory, `fsync`, atomic `os.replace`, then `chmod 0600` again.
Newly created config directories are `0700`. Permissions are enforced even
under a permissive umask (`umask 000` still yields 0600). `FMC_CONFIG` and
`--config` relocate the CLI config; `FMC_AGENT_CONFIG`/`--output` relocate the
agent config.

## Agent configuration

Resolution order (later wins): built-in defaults → agent config JSON file →
environment variables → CLI overrides. The file is read from `--config` (must
exist), else `FMC_AGENT_CONFIG` (must exist), else
`~/.config/fmc/agent.json` if present; environment variables alone are enough
to run.

Example `agent.json` (written by `fmc agent enroll`, editable):

```json
{
  "api_url": "http://localhost:4100",
  "agent_id": "6f1c…",
  "agent_name": "worker-1",
  "token": "fmc_…",
  "token_last_four": "a1b2",
  "role": "builder",
  "enrolled_at": "2026-01-01T00:00:00.000Z",
  "handler": {"type": "echo"},
  "model": {
    "provider": "openai_compatible",
    "base_url": "http://localhost:11434/v1",
    "model": "llama3",
    "api_key": ""
  }
}
```

Optional keys: `heartbeat_interval` (15s), `poll_interval` (3s),
`request_timeout` (10s), `retries` (2, for idempotent GETs), `retry_backoff`
(0.5s), `max_backoff` (30s), `process_backlog` (false), `message_page_limit`
(50), `task_page_limit` (50), `max_tasks_per_cycle` (5),
`require_approval_for_tasks` (false), `log_level` (`INFO`), `scopes` (list).
Handler keys: `type`, `command` (argv string or list, `command` handler only),
`timeout` (30s), `cwd`, `noop_reply` (`Acknowledged.`). Model keys: `provider`
(`openai_compatible` or `flightplan`), `base_url`, `api_key`, `model` (also
accepted as `id`/`name`), `timeout` (60s), `temperature`, `system_prompt`.
Flat `model_*` keys (`model_base_url`, `model_id`, `model_api_key`,
`model_provider`, `model_timeout`) and top-level `system_prompt` are accepted
too. `handler` may be a string (`"echo"`); `"model"` is an alias for `"http"`.

| Env var | Config key | Default |
| --- | --- | --- |
| `FMC_API_URL` | `api_url` | `http://localhost:4100` |
| `FMC_AGENT_TOKEN` | `token` | – |
| `FMC_AGENT_ID` | `agent_id` | discovered via `/api/mc/agents/me` if missing |
| `FMC_AGENT_NAME` | `agent_name` | `agent-<hostname>` (log label) |
| `FMC_AGENT_CONFIG` | – | `~/.config/fmc/agent.json` |
| `FMC_HEARTBEAT_INTERVAL` | `heartbeat_interval` | `15` |
| `FMC_POLL_INTERVAL` | `poll_interval` | `3` |
| `FMC_REQUEST_TIMEOUT` | `request_timeout` | `10` |
| `FMC_RETRIES` | `retries` | `2` |
| `FMC_RETRY_BACKOFF` / `FMC_MAX_BACKOFF` | `retry_backoff` / `max_backoff` | `0.5` / `30` |
| `FMC_PROCESS_BACKLOG` | `process_backlog` | `false` |
| `FMC_REQUIRE_APPROVAL` | `require_approval_for_tasks` | `false` |
| `FMC_LOG_LEVEL` | `log_level` | `INFO` |
| `FMC_MESSAGE_PAGE_LIMIT` / `FMC_TASK_PAGE_LIMIT` / `FMC_MAX_TASKS_PER_CYCLE` | page limits | `50` / `50` / `5` |
| `FMC_HANDLER` | `handler.type` | `echo` |
| `FMC_COMMAND` | `handler.command` | – (implies `command` handler if no type set) |
| `FMC_NOOP_REPLY` | `handler.noop_reply` | `Acknowledged.` |
| `FMC_HANDLER_TIMEOUT` | `handler.timeout` | `30` |
| `FMC_MODEL_PROVIDER` / `FMC_MODEL_BASE_URL` / `FMC_MODEL_API_KEY` / `FMC_MODEL_ID` / `FMC_MODEL_TIMEOUT` / `FMC_SYSTEM_PROMPT` | `model.*` | – |

Invalid values raise `ConfigError` with an actionable message and exit code
`2`. `fmc-agent check [--config PATH] [--ping]` validates the effective config
and prints a redacted JSON summary (`--ping` also calls `GET /api/health`).

## Handlers

| Type | Chat reply | Task result |
| --- | --- | --- |
| `echo` (default) | `Echo: <body>` | `Echo: <title>` (+ blank line + description) |
| `noop` | `noop_reply` (`Acknowledged.`) | `ok` |
| `http` | OpenAI-compatible `/chat/completions` | same, with a task prompt |
| `command` | configured argv, JSON on stdin | same |

### `http` (OpenAI-compatible model, local or FlightPlan)

- URL: `model.base_url` with `/chat/completions` appended (or used as-is when
  it already ends with `/chat/completions`). Give the base including `/v1`,
  e.g. `http://localhost:11434/v1` or the FlightPlan-compatible routing base.
- Headers: `Authorization: Bearer <model.api_key>` when a key is set.
- Body: `{"model", "messages": [system, user], "stream": false}` (+
  `temperature` when configured). Timeout is `model.timeout` (default 60s).
- Parses `choices[0].message.content` (string or list of text parts) and
  `usage.prompt_tokens`/`completion_tokens` (also accepts
  `input_tokens`/`output_tokens`).
- Errors (timeout, non-2xx, invalid JSON, no choices/text) become
  `HandlerError` with a short message; the model key never appears in errors.

### `command` (shell-free)

```json
{"handler": {"type": "command", "command": ["/usr/local/bin/my-handler", "--flag"], "timeout": 30}}
```

- Executed with `subprocess.run(argv, shell=False, timeout=…)`. Configured as
  an argv list; JSON stays on stdin so message text is never interpolated
  into a command line (no shell injection). `cwd` is optional.
- Stdin payload: `{"type": "message"|"task", "message"|"task": {…}, "agent": {"id", "name"}}`.
- `FMC_AGENT_TOKEN`, `FMC_TOKEN`, `FMC_MODEL_API_KEY`, `FMC_PASSWORD` are
  removed from the child environment; `FMC_AGENT_HANDLER=command` is added.
- Stdout: plain text becomes the reply/result. A JSON object may provide
  `text`/`reply`/`result`, `approval: {"title", "description"}` and
  `usage: {"tokens_in", "tokens_out"}`. A non-zero exit, timeout, missing
  binary or empty output raises `HandlerError`.

## Runtime behaviour

```
run_once():
  ensure identity (agent_id from config, else GET /api/mc/agents/me)
  heartbeat   POST /api/mc/agents/{id}/heartbeat {"status": "online"}
  messages    GET  /api/mc/messages?agent_id=&limit=&after=   -> reply via POST /api/mc/messages
  tasks       GET  /api/mc/tasks?assignee_agent_id=&status=queued&limit=
              PATCH /api/mc/tasks/{id} {"status": "in_progress"}
              handler -> PATCH {"status": done|failed|blocked, "result": text}
                      -> POST /api/mc/tasks/{id}/messages {"body": "Result: …"}
```

- **Heartbeats** run once per cycle. If the route answers 404/405, the runtime
  logs one warning and continues polling (fallback `GET /api/mc/agents/{id}`).
  401/403 stop the runtime with exit code `2`.
- **Chat**: only user/sender messages with non-empty bodies are answered;
  messages from agents (including the agent's own replies) and `system`
  messages are skipped. Replies carry `project_id`/`task_id` from the source
  message, or `agent_id` when the message has neither. A cursor (`after`) is
  initialised to "now" so pre-existing chat history is not answered unless
  `process_backlog` is true; after each poll the cursor is rewound 1 ms and
  combined with an in-memory id set (last 2000 ids) so messages sharing a
  timestamp are neither missed nor answered twice.
- **Tasks**: only tasks whose `assignee_agent_id` equals this agent and whose
  `status` is `queued` are picked (filtered server-side via query params and
  again client-side). Each task is claimed with `in_progress`, executed once
  per process, and finished as `done`, `failed` (handler errors, reported as
  `Agent error: <message>` without stack traces or secrets) or `blocked`
  (approval requested). A comment with the result/error/status is posted to
  the task thread; comment failures are logged and do not change the result.
  At most `max_tasks_per_cycle` tasks run per cycle.
- **Approvals**: created with `POST /api/mc/approvals`
  `{title, description, requested_by: agent_id, project_id?, task_id?}` when
  `require_approval_for_tasks` is true (task is not executed; status
  `blocked`) or when a handler returns an `approval` object. `requested_by`
  is the agent id.
- **Usage**: when a handler returns `usage`, a best-effort
  `POST /api/mc/usage/events` records `{agent_id, provider, model, tokens_in,
  tokens_out, total_tokens?, project_id?, task_id?}`; failures are ignored.
- **Backoff and retries**: the client retries idempotent GETs
  (`retries`, default 2) and any request when `retries` is set explicitly, on
  connection errors/timeouts and HTTP 408/425/429/5xx, sleeping
  `retry_backoff * 2^(attempt-1)`. At the loop level any cycle error
  (connection, timeout, 5xx, handler crash) increments a counter and sleeps
  `min(max_backoff, retry_backoff * 2^(errors-1))` (min 0.05s) before the next
  cycle; a successful cycle resets the counter and waits `poll_interval`.
  Write requests (POST/PATCH) are not retried by default to avoid duplicate
  comments or approvals.
- **Graceful shutdown**: `SIGINT`/`SIGTERM` set a stop event; the loop finishes
  the current cycle, stops waiting immediately, closes the HTTP client, logs
  `agent runtime stopped after N cycle(s)` and exits `0`.
- **Logging**: single `fmc_agent` logger to stderr, format
  `%(asctime)s %(levelname)s %(name)s: %(message)s`. Every record passes
  through `ScrubFormatter`, which masks registered secrets (agent token, model
  key), `fmc_…` token shapes and bearer headers. Config summaries use
  `AgentConfig.redacted()` (`fmc_***1234`, `api_key: "***"`, command argv
  collapsed to `["/path/tool", "...(N args)"]`). Token values are never
  printed by `fmc login`, `fmc agent enroll` or `fmc-agent check`.

### API endpoints used

| Method & path | Used for |
| --- | --- |
| `GET /api/health`, `GET /api/auth/status` | `fmc-agent check --ping`, diagnostics |
| `POST /api/auth/login` | `fmc login` |
| `POST /api/mc/agents`, `GET /api/mc/agents`, `GET /api/mc/agents/{id}` | enroll (create, 409 name lookup, `--agent-id`), heartbeat fallback |
| `POST /api/mc/agents/{id}/tokens` | enroll (mints `fmc_…` token) |
| `GET /api/mc/agents/me` | optional identity discovery when `agent_id` is missing |
| `POST /api/mc/agents/{id}/heartbeat` | runtime heartbeat (`{"status": "online"}`) |
| `GET /api/mc/messages`, `POST /api/mc/messages` | chat polling and replies |
| `GET /api/mc/tasks`, `PATCH /api/mc/tasks/{id}` | task polling, claim, result |
| `POST /api/mc/tasks/{id}/messages` | task result comments |
| `POST /api/mc/approvals` | approval requests |
| `POST /api/mc/usage/events` | optional usage reporting |
| `POST /api/mc/integrations/{type}/test` | `fmc integration test` |
| `POST /api/mc/mcp` | `fmc mcp serve` |

Contract notes (v0.1):

- `docs/CONTRACTS.md` does not name a heartbeat endpoint; the runtime uses
  `POST /api/mc/agents/{id}/heartbeat` and degrades gracefully when it is
  absent (404/405 → polling-only mode, one warning).
- `GET /api/mc/agents/me` is only attempted when no `agent_id` is configured;
  if it is missing the runtime stops with a clear configuration error.
- Task polling sends optional `assignee_agent_id` and `status` query
  parameters; servers that ignore unknown query parameters still work because
  the runtime filters client-side.
- List endpoints may return arrays or `{items,total}`; both are accepted.

## MCP proxy (`fmc mcp serve`)

Reads JSON-RPC 2.0 messages from stdin and writes responses to stdout.

- Framing: newline-delimited JSON (MCP stdio). `Content-Length: N\r\n\r\n`
  framed input is also accepted and responses mirror the framing of the
  request that produced them. Blank lines are ignored.
- Forwarding: any message with an `id` (`initialize`, `tools/list`,
  `tools/call`, `ping`, …) is POSTed verbatim to `/api/mc/mcp` with the bearer
  token. The upstream response is normalised to `{"jsonrpc":"2.0","id":<id>,
  "result"|"error":…}` with the original id; JSON-RPC errors from the server
  are passed through (string errors wrapped as `{code: -32000, message}`).
- Batches: a JSON array is split into individual upstream calls; responses are
  returned as one array (notifications omitted). An empty batch returns
  `-32600`; a batch of only notifications produces no output.
- Notifications: `notifications/*` are consumed locally (never forwarded,
  never answered); other id-less messages are forwarded best-effort.
- Errors: `-32700` parse error (bad JSON, invalid `Content-Length`, truncated
  body), `-32600` invalid request (bad shape, wrong `jsonrpc`), `-32001`
  upstream 401/403, `-32601` upstream 404, `-32602` upstream 400/422, `-32000`
  upstream 429, `-32603` upstream 5xx/connection/timeout/invalid JSON. Input
  errors never terminate the loop; the next message is still processed.
- Stdout carries only JSON-RPC responses; diagnostics never go to stdout.
  EOF returns exit code `0`.

## Testing

```bash
cd agent && pytest      # 107 tests
cd cli   && pytest      # 107 tests
```

All tests are offline:

- `agent/tests`: `httpx.MockTransport` stateful fake API (`fake_mc.py`) for
  runtime/heartbeat/task/message/approval/backoff/auth flows; a local
  `ThreadingHTTPServer` fake for `fmc-agent run --once` and `check --ping`;
  subprocess command-handler tests (including shell metacharacter safety,
  secret stripping, timeouts); config precedence, 0600 permissions under
  `umask 000`, log scrubbing, client retries/error mapping.
- `cli/tests`: `respx` for `login`, `agent enroll`, `integration test` and
  `mcp serve` wiring; argument-parser tables; `httpx.MockTransport` for MCP
  proxy framing (newline + `Content-Length`), batch/notification handling and
  upstream error mapping; config-path precedence and mode checks.

Tests require `pytest` and `respx` (`pip install -e "./agent[dev]"` and
`pip install -e "agent[dev]" -e "cli[dev]"`); both suites also pass on
Python 3.9 and 3.12.

## Demo and mock server

- `scripts/fmc_mock_server.py [--port 4199] [--verbose]` — in-memory mock of
  the contract: demo user token `user-demo-token`, login accepts any
  non-empty password, `POST /api/mc/agents/{id}/tokens` mints an agent token
  and seeds one queued task plus one chat message for that agent, and
  `/api/mc/mcp` implements `initialize`, `tools/list`, `tools/call`
  (`list_projects`, `create_task`, `post_message`, `request_approval`).
  `GET /__state` dumps state without auth. For demos and smoke tests only.
- `scripts/agent-demo.sh` — starts the mock server on a free port, runs the
  full CLI flow against it and prints the final state and file permissions.
  Uses `FMC_BIN` if set, else `fmc` on `PATH`, else a throwaway venv.
- `scripts/install-agent.sh [--prefix DIR]` — installs both packages into
  `~/.local/share/fmc/venv` (or `FMC_VENV`/`--prefix`).

## Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| `error: not logged in: run fmc login first` | No `token` in CLI config, no `--token`, no `FMC_TOKEN`. |
| `Mission Control rejected the agent token (HTTP 401)` | Agent token revoked/wrong. Re-run `fmc agent enroll --agent-id <id>` or update `FMC_AGENT_TOKEN`. |
| `heartbeat endpoint unavailable (HTTP 404)` | API lacks the heartbeat route; the runtime keeps polling chat/tasks. |
| `agent config file not found: …` | Pass `--config` to an existing file, or run `fmc agent enroll` first. |
| `handler 'http' requires model.base_url and model.model` | Supply `--handler http --model-base-url … --model-id …` at enroll time, or add a `model` block to `agent.json`. |
| Agent ignores old chat messages | Expected: `process_backlog` is false. Set `FMC_PROCESS_BACKLOG=true` to answer history. |
| Agent never picks up a task | Task must be `queued` and `assignee_agent_id` must equal the agent id. |
| `fmc mcp serve` prints nothing | Each request needs a unique `id`; `notifications/*` never produce output. Check the request is one JSON object per line. |
| Model replies never arrive | Check `model.timeout` and API reachability; failures are logged and tasks marked `failed`. |

## Deviations and design notes

- Added a `command` handler (argv list, stdin JSON, `shell=False`) in
  addition to echo/noop/http so "configured command" automations work without
  shell injection. `handler.type = "model"` is accepted as an alias for
  `"http"`.
- `fmc_cli` depends on `fmc_agent` (the shared minimal API client,
  `write_private_json`, config loader and `execute_run`); install both
  packages together.
- `fmc agent run --config` refers to the agent config, while `fmc init`,
  `fmc login`, `fmc agent enroll`, `fmc mcp serve` and `fmc integration test`
  take `--config` for the CLI config. Enroll writes the agent config via
  `--output`.
- Heartbeat route, optional `assignee_agent_id`/`status` task query params and
  `requested_by: <agent_id>` in approvals are the runtime's choices where the
  frozen contract is silent.
- `fmc-agent run --token` exists for convenience but flags are visible in
  process listings; prefer `FMC_AGENT_TOKEN` or the 0600 agent config.
