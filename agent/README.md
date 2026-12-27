# fmc-agent — FlightPlan Mission Control local agent runtime

`fmc-agent` turns a local process into a Mission Control agent: it heartbeats,
polls chat messages and assigned tasks, runs a configurable handler (echo/no-op,
OpenAI-compatible HTTP model, or a shell-free command) and reports results,
comments and approval requests back to the API.

No FlightPlan account or cloud service is required; it talks to any Mission
Control API implementing the contracts in `docs/CONTRACTS.md`.

## Install

Install from the local checkout only — `fmc-agent` and `fmc-cli` are not
published on PyPI (do not run `pip install fmc-agent` from a registry):

```bash
python -m pip install ./agent            # from the repository root
# or, with the CLI:
python -m pip install ./agent ./cli
```

## Quick start

```bash
export FMC_API_URL=http://localhost:4100
export FMC_AGENT_TOKEN=fmc_...        # from `fmc agent enroll`
export FMC_AGENT_ID=<uuid>            # stored in the agent config by enroll
fmc-agent run                         # uses ~/.config/fmc/agent.json if present
```

Or with an explicit config file written by `fmc agent enroll`:

```bash
fmc agent enroll --name my-agent --output ~/.config/fmc/agent.json
fmc agent run --config ~/.config/fmc/agent.json
```

When `--scopes` is omitted, enrollment requests `tasks:read`, `tasks:write`,
`messages:read`, and `messages:write`. Explicit `--scopes` values are preserved.
Task creation/delegation still requires an agent role of `coordinator` or
`manager`; approval requests additionally require an explicit
`approvals:request` scope.

Validate the effective configuration (secrets are redacted):

```bash
fmc-agent check --config ~/.config/fmc/agent.json --ping
```

## Configuration reference

Resolution order (later wins): defaults → agent config JSON file → environment
variables → CLI overrides. See `docs/AGENT_RUNTIME.md` for the full reference.

| Env var | Purpose | Default |
| --- | --- | --- |
| `FMC_API_URL` | Mission Control API base URL | `http://localhost:4100` |
| `FMC_AGENT_TOKEN` | Agent bearer token (`fmc_...`) | – |
| `FMC_AGENT_ID` | Agent UUID (stored by enroll) | – |
| `FMC_AGENT_NAME` | Agent name used in logs | `agent-<hostname>` |
| `FMC_AGENT_CONFIG` | Agent config JSON path | `~/.config/fmc/agent.json` |
| `FMC_HEARTBEAT_INTERVAL` | Seconds between heartbeats | `15` |
| `FMC_POLL_INTERVAL` | Seconds between message/task polls | `3` |
| `FMC_REQUEST_TIMEOUT` | HTTP timeout in seconds | `10` |
| `FMC_HANDLER` | `echo`, `noop`, `http`, `command` | `echo` |
| `FMC_MODEL_BASE_URL` / `FMC_MODEL_ID` / `FMC_MODEL_API_KEY` | OpenAI-compatible model endpoint (required for `http`) | – |
| `FMC_MODEL_PROVIDER` | `openai_compatible` or `flightplan` | `openai_compatible` |
| `FMC_MODEL_TIMEOUT` | Model request timeout in seconds | `60` |
| `FMC_COMMAND` | argv string for the `command` handler (no shell) | – |
| `FMC_PROCESS_BACKLOG` | Answer pre-existing chat messages | `false` |
| `FMC_AGENT_PUSH_ENABLED` | Enable background SSE push wake listener (`1/true/yes/on` or `0/false/no/off`) | `true` |
| `FMC_AGENT_PUSH_RECONNECT_MAX_SECONDS` | Max SSE reconnect backoff in seconds (initial 1s, doubling) | `30` |
| `FMC_LOG_LEVEL` | `CRITICAL`…`DEBUG` | `INFO` |

Secrets are scrubbed from logs (`fmc_...`, bearer headers, registered tokens),
and never printed by `fmc-agent check`.

## Handlers

- **echo** (default): replies `Echo: <message body>` to chat, reports
  `Echo: <title>` (+ description) for tasks.
- **noop**: replies with a fixed acknowledgement (`Acknowledged.` / `ok`).
- **http**: POSTs to `<model.base_url>/chat/completions` with
  `Authorization: Bearer <model.api_key>`, `model`, system prompt and content.
  Works with local OpenAI-compatible servers (Ollama, llama.cpp, vLLM) and
  FlightPlan's compatible routing endpoint.
- **command**: runs a configured argv list with `shell=False`; the message or
  task is delivered as JSON on stdin. Stdout may be plain text or a JSON object
  with `text`/`reply`/`result`, optional `approval: {title, description}` and
  optional `usage`. `FMC_AGENT_TOKEN`, `FMC_MODEL_API_KEY`, `FMC_TOKEN` and
  `FMC_PASSWORD` are removed from the child environment.

```json
{
  "handler": {
    "type": "command",
    "command": ["/usr/local/bin/my-agent-handler", "--mode", "summarize"],
    "timeout": 30
  }
}
```

## Behaviour

- Heartbeat: `POST /api/mc/agents/{id}/heartbeat` with `{"status": "online"}`.
  If the route is missing (404/405) the runtime logs once and keeps polling.
- Chat: `GET /api/mc/messages?agent_id=...&after=...`, answers user/system
  messages (never its own or other agents') via `POST /api/mc/messages`.
- Tasks: `GET /api/mc/tasks`, picks tasks assigned to this agent with status
  `queued`, marks `in_progress`, runs the handler, then `PATCH`es the task to
  `done`/`failed`/`blocked` and posts a comment on
  `POST /api/mc/tasks/{id}/messages`.
- Approvals: `POST /api/mc/approvals` when `require_approval_for_tasks` is
  `true` or a handler returns an `approval` object.
- Directives: every poll cycle lists `pending` and `acknowledged` directives
  for this agent (`GET /api/mc/directives?agent_id=...&status=...`). Pending
  directives are acknowledged via `POST /api/mc/directives/{id}/ack` and run
  through the configured message handler with prompt `[DIRECTIVE] <body>`,
  then completed via `POST /api/mc/directives/{id}/complete` with the handler's
  result text (or `"error: ..."` on handler failure, with agent token scrubbed).
  Attempted directive ids are tracked in memory so a directive is never
  re-executed in a loop. Servers without directives (404) are tolerated.
- Push wake (SSE): when `push_enabled` is on (default) the runtime opens a
  background daemon SSE connection to `GET /api/mc/agents/{id}/events` using the
  agent bearer token. Receiving `directive.created`, `message.created` or
  `task.updated` sets an in-memory wake `Event` so the main loop immediately runs
  its normal heartbeat + message + task + directive cycle instead of waiting out
  `poll_interval`. Polling still runs on every `poll_interval` tick even if SSE
  is silent or down; SSE errors/disconnects reconnect with exponential backoff
  (1s -> 2s -> 4s ... capped at `push_reconnect_max_seconds`, default 30s) and
  never crash the main loop. `stop()` wakes and cleanly stops the listener.
- Failures: transient errors (connection, timeout, 429, 5xx) trigger
  exponential backoff (`retry_backoff * 2^(n-1)`, capped at `max_backoff`);
  HTTP 401/403 stops the runtime with exit code `2`.

## Tests

```bash
cd agent && pip install -e ".[dev]" && pytest
```

All tests run offline using `httpx.MockTransport`, `respx` and a local
threaded fake server.

## License

MIT
