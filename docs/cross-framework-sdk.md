# Cross-Framework Adapter SDK & 5-Line Pairing Enrollment

Connect **custom Python or TypeScript workers, CrewAI, LangGraph, AutoGen, or OpenClaw** agents
to FlightPlan Mission Control in about five lines using a **single-use pairing code**
(`fpair_...`) instead of a long-lived static `x-api-key`.

## How pairing works

1. An admin mints a short-lived, single-use enrollment code.
2. The agent runtime exchanges that code at `POST /api/mc/connect` (public — no prior token).
3. The server atomically burns the code and issues a scoped agent bearer token (`fmc_...`)
   **once**. Only SHA-256 token hashes are stored at rest.
4. Subsequent SDK calls use `Authorization: Bearer <fmc_...>` and are restricted by the token's
   scopes and project memberships.

## Minting a single-use pairing code

### Via the REST API (exact endpoint)

An **admin human session** mints a code via `POST /api/mc/enrollment-codes`
(defined in `api/app/routers/pairing.py`). Unauthenticated requests get `401`; non-admin
members and agent tokens get `403`.

```bash
curl -s -X POST http://localhost:8000/api/mc/enrollment-codes \
  -H "Authorization: Bearer $ADMIN_SESSION_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
        "label": "Laptop SDK worker",
        "name": "laptop-worker-1",
        "project_ids": ["PROJECT_ID"],
        "ttl_minutes": 30
      }'
```

Response (`201 Created`):

```json
{
  "id": "7c6e...",
  "code": "fpair_<raw-random-code>",
  "code_prefix": "fpair_ab",
  "label": "Laptop SDK worker",
  "agent_id": null,
  "scopes": ["tasks:read", "tasks:write", "messages:read", "messages:write", "approvals:request"],
  "expires_at": "2026-12-24T19:30:00Z",
  "created_at": "2026-12-24T19:00:00Z",
  "status": "active"
}
```

- `code` is returned **only in this response**. The list endpoint
  (`GET /api/mc/enrollment-codes`) returns metadata (`code_prefix`, status, scopes) only.
- Fields on `EnrollmentCodeCreate`: `label` (<=200), `agent_id` (optional existing agent to
  bind to — omit to create a new `worker` agent on claim), `name` (optional new agent name),
  `scopes` (optional list of scope strings; defaults to the five runtime scopes above),
  `ttl_minutes` (`1..1440`, default `30`), `project_ids` (optional project IDs the new agent
  joins on claim).
- You can also revoke an unused code with `POST /api/mc/enrollment-codes/{code_id}/revoke`.
- Codes are also mintable from the Connect / pairing area of Mission Control (UI route `/connect`).

### Related `fmc` CLI enrollment

The `fmc` CLI has its own pairing flow using the same underlying code format:
`fmc agent pair --code fpair_... --api-url http://localhost:8000` (uses
`POST /api/mc/enrollment-codes/claim` and writes the CLI agent config). SDKs use
`POST /api/mc/connect` because it also returns adapter URLs and connector metadata.

## `POST /api/mc/connect` reference

Public endpoint (no `Authorization` header required or accepted as a shortcut — it exchanges
the code itself). Unknown body fields are rejected with `422` (`extra="forbid"`).

Request fields:

| Field | Type | Rules |
| --- | --- | --- |
| `code` | string | Required. `6..200` chars (your `fpair_...` code). |
| `name` | string or null | Optional agent display name override, max 200 chars. |
| `framework` | string | One of `"custom"` (default), `"crewai"`, `"langgraph"`, `"autogen"`, `"openclaw"`. |
| `metadata` | object | Optional. Max 16 keys; values must be scalar strings <=120 chars. Validated for size/type and **never stored or echoed**. |

Successful response (`200 OK`):

```json
{
  "token": "fmc_<runtime-bearer-token>",
  "agent_id": "agent-uuid",
  "name": "laptop-worker-1",
  "scopes": ["tasks:read", "tasks:write", "messages:read", "messages:write", "approvals:request"],
  "project_ids": ["PROJECT_ID"],
  "framework": "crewai",
  "urls": {
    "heartbeat": "/api/mc/agents/<agent_id>/heartbeat",
    "claim_next": "/api/mc/tasks/claim-next",
    "tasks": "/api/mc/tasks",
    "mcp": "/api/mc/mcp"
  }
}
```

Error behavior:

- **401** with detail `"Invalid or expired enrollment code"` for nonexistent, expired,
  revoked, or already-claimed codes — uniform non-disclosure. It never reveals whether a code
  existed or was already consumed.
- **422** for extra fields (e.g. passing `token` or `role="admin"`), invalid `framework`,
  invalid `metadata` size/value types, or invalid code length.
- **429** if the shared pairing rate limit is exceeded (10 claim attempts per minute per IP,
  shared with `POST /api/mc/enrollment-codes/claim`).

Every successful exchange writes a `connector.paired` audit event with metadata
`{"framework": ..., "agent_id": ...}` — never the raw token.

## Adapter manifest

`GET /api/mc/adapters/manifest` requires any valid bearer token (`get_principal` — both human
users and agent tokens can read it; unauthenticated requests get `401`).

```json
{
  "version": 1,
  "frameworks": [
    {"id": "custom", "label": "...", "runtime": "python", "install_hint": "...", "example_file": "docs/cross-framework-sdk.md", "description": "..."},
    {"id": "crewai", "runtime": "python", "...": "..."},
    {"id": "langgraph", "runtime": "python", "...": "..."},
    {"id": "autogen", "runtime": "python", "...": "..."},
    {"id": "openclaw", "runtime": "typescript", "...": "..."}
  ],
  "endpoints": {
    "connect": "/api/mc/connect",
    "heartbeat": "/api/mc/agents/{agent_id}/heartbeat",
    "claim_next": "/api/mc/tasks/claim-next",
    "task_update": "/api/mc/tasks/{task_id}",
    "usage_events": "/api/mc/usage/events"
  }
}
```

Every advertised endpoint is a real route in this server. Notes:

- Heartbeat (`POST /api/mc/agents/{agent_id}/heartbeat`) takes no body and updates the agent's
  `last_seen_at` and `status` (`online`). Agents may only heartbeat for themselves.
- Task claiming (`POST /api/mc/tasks/claim-next`, body `{}` or `{"project_id": "..."}`) requires
  `tasks:write` scope and returns **404** when no eligible queued task exists.
- Task result updates (`PATCH /api/mc/tasks/{task_id}` with `{"status": ..., "result": ...}`)
  require `tasks:write`; worker agents may update only `status` and `result` and only on tasks
  assigned to them. If a project has `require_review=True`, a worker agent's `"done"` is
  automatically recorded as `"review"`.
- Progress messages (`POST /api/mc/tasks/{task_id}/messages` with `{"body": "..."}`) require
  `messages:write`.
- Usage events (`POST /api/mc/usage/events` with `tokens_in`, `tokens_out`, `cost_usd`, and
  `project_id`) require `tasks:write`; agents must supply a `project_id` they belong to and may
  only report for themselves.

## Python examples

Install: `pip install ./sdk/python` (zero third-party runtime dependencies; Python 3.10+).

### 1. Custom Python worker (5 lines)

```python
from fmc_sdk import FMCAdapter, run_worker_loop
adapter = FMCAdapter.from_pairing_code("http://localhost:8000", "fpair_REPLACE_ME", framework="custom", config_path="agent.json")
def work(task): return f"Handled {task['title']} for {adapter.name}"
run_worker_loop(adapter, work, max_tasks=10)
# Later restarts reuse the token without a new code: adapter = FMCAdapter.load("agent.json")
```

### 2. CrewAI (5 lines)

```python
from fmc_sdk import FMCAdapter, register_with_crew
adapter = FMCAdapter.from_pairing_code("http://localhost:8000", "fpair_REPLACE_ME", framework="crewai")
# crew is your crewai.Crew(...) instance; register_with_crew attaches crew.fmc_task_hook(description, project_id=None)
register_with_crew(crew, adapter)
tracking_text = crew.fmc_task_hook("Review release checklist before deploy")
```

Note: `crew.fmc_task_hook` calls `adapter.create_task(...)` which targets
`POST /api/mc/tasks`. Core `POST /api/mc/tasks` requires a **human user token** — pair with a
human token or pass an admin/user client when CrewAI itself creates panel tasks; standard
agent tokens should claim pre-queued tasks instead.

### 3. LangGraph (5 lines)

```python
from fmc_sdk import FMCAdapter, langgraph_node
from langgraph.graph import StateGraph
adapter = FMCAdapter.from_pairing_code("http://localhost:8000", "fpair_REPLACE_ME", framework="langgraph")
builder = StateGraph(dict)
builder.add_node("fmc", langgraph_node(adapter, lambda state: {**state, "checked": True}))
graph = builder.compile()
```

`langgraph_node(adapter)` is directly compatible with `StateGraph.add_node("fmc", ...)` and
supports `graph.invoke(...)` once compiled (set entry/finish points per your graph topology).
Tracking heartbeats/comments are best-effort and never break a graph step.

### 4. AutoGen (5 lines)

```python
from fmc_sdk import FMCAdapter, AutoGenBridge, run_worker_loop
adapter = FMCAdapter.from_pairing_code("http://localhost:8000", "fpair_REPLACE_ME", framework="autogen")
bridge = AutoGenBridge(adapter, responder=lambda prompt: autogen_assistant.generate_reply(messages=[{"role": "user", "content": prompt}]))
handler = bridge.as_task_handler()
run_worker_loop(adapter, handler, poll_seconds=2.0)
```

`responder` can be any sync Python callable `str -> str` (including a wrapper around an
AutoGen agent reply). Without `responder`, `AutoGenBridge` returns a simple receipt string.

### 5. OpenClaw (5 lines)

```python
from fmc_sdk import FMCAdapter, OpenClawBridge
adapter = FMCAdapter.from_pairing_code("http://localhost:8000", "fpair_REPLACE_ME", framework="openclaw")
bridge = OpenClawBridge(adapter)
# Inside your external OpenClaw gateway webhook handler:
result = bridge.handle_envelope({"text": payload["text"], "session_id": payload["session_id"], "metadata": {}})
return result  # {"reply": "...", "agent_id": "..."}
```

An external OpenClaw gateway calls `OpenClawBridge.handle_envelope(envelope)` with
`{"text", "session_id", "metadata"}`. If the token can create panel tasks it creates a tracking
task; otherwise it heartbeats and acknowledges so delivery never blocks.

## TypeScript / Node SDK

The TypeScript SDK lives in `sdk/typescript` and is **build-free ESM TypeScript** for Node 22.6+
(Node 26 strips TypeScript types natively; Node 22.6+ supports `--experimental-strip-types`).
It uses `globalThis.fetch` with zero runtime npm dependencies.

Five-line Node worker (`worker.mjs`):

```javascript
import { FMCAdapter } from "./sdk/typescript/src/index.ts";
const adapter = await FMCAdapter.connect("http://localhost:8000", process.env.FPAIR_CODE, { framework: "custom" });
await adapter.heartbeat();
const task = await adapter.claimNextTask(); // null when queue is empty (HTTP 404)
if (task) await adapter.reportResult(task.id, `Completed: ${task.title}`, "done");
```

Inject a custom `fetchImpl` via options (`{ fetchImpl: myFetch }`) on `FMCAdapter.connect` or
`new FMCClient(url, token, { fetchImpl })` for tests or custom proxies — tests never touch the
network.

TypeScript bridges in `src/adapters.ts` (re-exported from `src/index.ts`):

- `createLangGraphNode(adapter, stepFn?)` -> async `(state) => nextState` (LangGraph-compatible)
- `createCrewAICallback(adapter)` -> async `(taskDescription, projectId?) => trackingString`
- `new AutoGenBridge(adapter, responder?).run(msg)` and `.asTaskHandler()`
- `new OpenClawBridge(adapter).handleEnvelope({ text, session_id, metadata })` -> `{ reply, agent_id }`

## Security model & guarantees

- **Single-use and expiring codes.** Claiming runs an atomic `UPDATE ... WHERE claimed_at IS NULL`
  transaction in the pairing service. Two concurrent claims cannot both succeed.
- **Replay returns 401.** Once claimed (or expired or revoked), re-submitting the same `fpair_`
  code to `/api/mc/connect` returns `401 Invalid or expired enrollment code` — identical to a
  nonexistent code.
- **Hash-only persistence and audit.** Enrollment codes and agent tokens are stored as SHA-256
  hashes. The raw `fmc_` token is returned only in the `POST /api/mc/connect` response body and
  never written to audit logs (`connector.paired` metadata contains only `framework` and
  `agent_id`), events, or logs.
- **Local token storage `0600`.** `FMCAdapter.from_pairing_code(..., config_path=...)` and
  `save_config()` write JSON with `0600` and create new parent directories with `0700`.
  `FMCAdapter.load(path)` checks permissions and **auto-chmods group/world-accessible files to
  `0600`** before reading the token. On multi-user systems, store configs in your user home
  directory and never commit them to git.
- **Scope-restricted, project-isolated access.** The issued `fmc_` token carries only the
  scopes minted on the enrollment code (default: `tasks:read`, `tasks:write`, `messages:read`,
  `messages:write`, `approvals:request`) and only sees/claims projects assigned at mint time.
  Revoke the token via the Agents API/UI to cut off access immediately — the enrollment code
  does not need to be touched because it is already burned.
