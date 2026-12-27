# fmc — FlightPlan Mission Control CLI

`fmc` is the command-line companion for a local FlightPlan Mission Control
install. It covers first-run configuration, login, agent enrollment and
running, an MCP stdio proxy for AI clients, and integration diagnostics.

It depends on the sibling `fmc-agent` package in `../agent` (shared API client,
config loader and runtime). Both packages are source-only and are **not**
published on PyPI — always install both together from the checkout (never
`pip install fmc-agent` or `./cli` alone from a package index):

```bash
python -m pip install ./agent ./cli
# or editable, with public dependencies from PyPI only:
python -m pip install --index-url https://pypi.org/simple -e ./agent -e ./cli
# or use scripts/install-agent.sh to install into an isolated virtualenv
```

Python 3.9+ is required. No network access is needed to install or run tests
beyond fetching the `httpx` dependency.

## Commands

| Command | Purpose |
| --- | --- |
| `fmc init` | Write the CLI config file (`~/.config/fmc/config.json`, mode 0600). |
| `fmc login` | Log in with email/password and store the session token (mode 0600). |
| `fmc agent enroll` | Create/register an agent, mint an agent token and store the agent config (mode 0600). |
| `fmc agent run` | Run the `fmc_agent` runtime loop (heartbeats, chat, tasks). |
| `fmc mcp serve` | stdio JSON-RPC proxy forwarding MCP requests to `POST /api/mc/mcp`. |
| `fmc integration test <type>` | Call `POST /api/mc/integrations/{type}/test` and report the result. |

Global flags: `--version`, `-h/--help`. Each subcommand has its own flags and
`--help` text.

### Files

| File | Mode | Contents |
| --- | --- | --- |
| `~/.config/fmc/config.json` | 0600 | `api_url`, user `token`, `email`, optional `agent_config` path |
| `~/.config/fmc/agent.json` | 0600 | agent runtime config with the agent token (written by `agent enroll`) |

Override the CLI config path with `--config PATH` or `FMC_CONFIG`; override
the agent config path with `--output PATH` (enroll), `--config PATH`
(`agent run`) or `FMC_AGENT_CONFIG`. Directories created for these files are
mode 0700 and writes are atomic.

### Environment variables

| Variable | Used by | Meaning |
| --- | --- | --- |
| `FMC_API_URL` | all | API base URL (default `http://localhost:4100`) |
| `FMC_TOKEN` | login-less commands | User/admin bearer token override |
| `FMC_CONFIG` | all | CLI config path |
| `FMC_AGENT_CONFIG` | `agent enroll/run` | Agent config path |
| `FMC_AGENT_TOKEN`, `FMC_AGENT_ID`, `FMC_AGENT_NAME` | `agent run` | Runtime overrides (see agent README) |
| `FMC_EMAIL`, `FMC_PASSWORD` | `login` | Non-interactive credentials (CI only) |

## Examples

```bash
# 1. Configure and log in
fmc init --api-url http://localhost:4100
fmc login --email admin@example.com            # prompts for password
# or non-interactive:
fmc login --email admin@example.com --password '…'

# 2. Enroll an agent (creates the agent, mints a token, writes ~/.config/fmc/agent.json)
fmc agent enroll --name worker-1 --role builder --project-id <project-uuid>

# 3. Run it (uses ~/.config/fmc/agent.json, or pass --config)
fmc agent run --config ~/.config/fmc/agent.json
fmc agent run --config ~/.config/fmc/agent.json --once   # single cycle, good for smoke tests

# 4. Integration check
fmc integration test local_models
fmc integration test flightplan --json

# 5. MCP proxy for an MCP-capable client (stdio)
fmc mcp serve
```

### `fmc agent enroll`

```
fmc agent enroll --name NAME [--role ROLE] [--description TEXT]
                 [--project-id ID]... [--agent-id UUID] [--scopes a,b]
                 [--label LABEL] [--handler echo|noop|http]
                 [--model-base-url URL] [--model-id ID] [--model-provider P]
                 [--model-api-key KEY] [--output PATH]
                 [--api-url URL] [--token USER_TOKEN] [--config PATH] [--json]
```

- Uses the stored login token (or `--token` / `FMC_TOKEN`) as the
  admin/user bearer token to `POST /api/mc/agents`, then
  `POST /api/mc/agents/{id}/tokens`.
- If an agent with the same name already exists (HTTP 409), the existing agent
  is looked up via `GET /api/mc/agents` and reused; a fresh token is issued.
- `--agent-id` skips agent creation and issues a token for an existing agent.
- `--handler http` requires `--model-base-url` and `--model-id`;
  `--model-api-key` is stored only in the agent config (0600).
- The minted agent token is written to the agent config only — it is never
  printed or logged. Output shows the agent id, config path and permissions.
- The command handler is configured in the agent config file (argv list, no
  shell); enroll only selects `echo`, `noop` or `http`.

### `fmc agent run`

Runs the `fmc_agent` runtime (identical to `fmc-agent run`). Flags:
`--config PATH` (agent config), `--handler`, `--once`, `--log-level`,
`--api-url`, `--token`, `--name`. Exit codes: `0` clean shutdown,
`2` configuration error or rejected token (HTTP 401/403), `1` unexpected error.

### `fmc mcp serve`

Speaks newline-delimited JSON-RPC 2.0 on stdin/stdout (the MCP stdio
transport) and forwards every request with an `id` to `POST /api/mc/mcp` with
`Authorization: Bearer <token>`. `Content-Length` framing is accepted and
mirrored. `initialize`, `tools/list`, `tools/call` and any other request are
forwarded verbatim; responses are normalised to JSON-RPC 2.0 with the original
`id`. `notifications/*` never produce output. Upstream failures become JSON-RPC
errors: `-32001` unauthorized, `-32601` MCP endpoint missing, `-32602` invalid
params (HTTP 400/422), `-32603` upstream/transport failure, `-32700` parse
error, `-32600` invalid request.

```bash
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}' \
              '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | fmc mcp serve
```

`--timeout SECONDS` sets the upstream request timeout (default 30).

### `fmc integration test <type>`

`<type>` is one of `flightplan`, `local_models`, `s3`, `hosting`,
`agentic_hosting`. Calls `POST /api/mc/integrations/{type}/test` with no body
and prints `OK`/`FAILED`, the `message` and optional `details`. Exit code is
`0` when `ok` is true and `1` otherwise. `--json` prints the raw response.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | success |
| 1 | API/operation failure (login rejected, enrollment failed, integration test not ok, not logged in) |
| 2 | invalid configuration or usage (argparse errors, bad config file, rejected agent token in `agent run`) |
| 130 | interrupted |

Errors are printed to stderr as `error: …`; set `FMC_DEBUG=1` for tracebacks.

## Tests

```bash
cd cli && pip install -e "../agent[dev]" -e ".[dev]" && pytest
```

Tests run offline with `respx`, `httpx.MockTransport` and in-memory streams.
`scripts/agent-demo.sh` exercises the whole flow against
`scripts/fmc_mock_server.py` without any external service.

## License

MIT
