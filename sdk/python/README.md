# FlightPlan Mission Control Python SDK (`fmc-sdk`)

Zero-third-party-dependency Python SDK and framework bridges for pairing agents with
FlightPlan Mission Control using single-use pairing codes (`fpair_...`). HTTP transport
uses Python's standard library `urllib.request`.

Requires **Python 3.10+**.

## Install

`fmc-sdk` is distributed from this repository checkout only (it is not published
on public PyPI; do not install a registry package of that name):

```bash
python -m pip install --index-url https://pypi.org/simple ./sdk/python
# or run from a checkout without installing:
PYTHONPATH=./sdk/python python your_worker.py
```

CrewAI, LangGraph, AutoGen and OpenClaw are **not** dependencies of this package — the
bridges use duck typing and plain Python callables.

## 5-line quickstart (custom worker)

```python
from fmc_sdk import FMCAdapter, run_worker_loop
adapter = FMCAdapter.from_pairing_code("http://localhost:8000", "fpair_YOUR_ONE_TIME_CODE", config_path="agent.json")
def handle(task):
    return f"Completed: {task['title']}"
run_worker_loop(adapter, handle, max_tasks=10)
adapter_loaded = FMCAdapter.load("agent.json")  # reuses saved token; auto-chmods file to 0600
```

`from_pairing_code` calls `POST /api/mc/connect` (public, no prior token) and exchanges the
single-use code for an `fmc_...` bearer token returned only once. When `config_path` is
given, it writes `{"server_url", "token", "agent_id", "name", "framework", "urls"}` with
file mode `0600` and creates missing parent directories with `0700`. Loading a config whose
permissions are group/world-accessible automatically tightens the file to `0600`. The
token is never printed or logged by the SDK.

## Core API

- `FMCClient(server_url, token=None, timeout=15)` — `.request(method, path, json_body=None)`
  calls `_transport(method, url, payload=None, token=None, timeout=15)` (easy to monkeypatch
  in tests). Non-2xx responses raise `FMCApiError(status_code, detail)`.
- `FMCAdapter(client, agent_id, name="", project_ids=None, framework="custom", urls=None)`:
  - `FMCAdapter.from_pairing_code(server_url, code, framework="custom", name=None, config_path=None)`
  - `FMCAdapter.load(config_path)`
  - `heartbeat(metadata=None) -> dict` — `POST /api/mc/agents/{agent_id}/heartbeat` (real core
    route takes no body; `metadata` is accepted for compatibility and not transmitted).
  - `claim_next_task(project_id=None) -> dict | None` — `POST /api/mc/tasks/claim-next` with
    `{"project_id": project_id}` when set, else `{}`. Returns `None` on HTTP 404 (empty queue);
    re-raises other `FMCApiError`s.
  - `report_result(task_id, result, status="done") -> dict` — `PATCH /api/mc/tasks/{task_id}`
    with `{"status": status, "result": result}` (`TaskUpdate` accepts both fields; valid statuses
    include `in_progress`, `review`, `done`, `failed`, `blocked`, `cancelled`).
  - `report_progress(task_id, message) -> dict` — `POST /api/mc/tasks/{task_id}/messages` with
    `{"body": message}` (requires `messages:write` scope; included in default pairing scopes).
  - `create_task(title, description="", project_id=None, priority="normal") -> dict` —
    `POST /api/mc/tasks`. **Note:** core task creation is human-user-only, so this works with
    a human session token and returns 403 with a standard agent token. Autonomous workers
    should claim pre-queued tasks via `claim_next_task()`.
  - `report_usage(tokens_in=0, tokens_out=0, cost_usd=0.0, project_id=None, model_provider=None, model_id=None)` —
    `POST /api/mc/usage/events` (requires `tasks:write` scope and a project for agent tokens).

Project `require_review=True` behavior: core Mission Control moves an agent's `done` status
to `review` on `report_result` when the project requires review.

## Worker loop

```python
from fmc_sdk import run_worker_loop
processed = run_worker_loop(adapter, handler, max_tasks=None, poll_seconds=2.0, stop_event=None)
```

Loops `heartbeat()` then `claim_next_task()`. Runs `handler(task)` inside `try/except`:
success reports `report_result(task_id, str(output), status="done")` and any exception
reports `report_result(task_id, f"Error: {exc}", status="failed")`. Returns the count of
processed tasks. Idle waits use `stop_event.wait(poll_seconds)` so setting `stop_event`
interrupts sleeping immediately.

## Framework bridges

### CrewAI

```python
from fmc_sdk import crewai_task_hook, register_with_crew
hook = crewai_task_hook(adapter)
tracking_text = hook("Investigate flaky login test", project_id=None)
register_with_crew(crew, adapter)  # attaches crew.fmc_adapter and crew.fmc_task_hook
```

`register_with_crew` attaches `fmc_adapter` and `fmc_task_hook` attributes onto a duck-typed
crew object and returns it. Remember `create_task` targets human-authenticated `POST /api/mc/tasks`.

### LangGraph

```python
from fmc_sdk import langgraph_node
# In your graph builder:
#   builder.add_node("fmc", langgraph_node(adapter))
#   builder.add_node("fmc", langgraph_node(adapter, my_step_fn))  # optional custom step
node = langgraph_node(adapter, lambda state: {"answer": state["value"] + 1})
result = node({"value": 41, "task_id": "optional-task-id"})
```

Exact LangGraph integration: `builder.add_node("fmc", langgraph_node(adapter))`. The node
signature is `(state: dict) -> dict`; it runs `step_fn(state)` (or returns a shallow copy of
`state`), then sends a heartbeat and, when `state["task_id"]` is present, posts a progress
comment. Tracking failures are swallowed so Mission Control outages never break graph runs.

### AutoGen

```python
from fmc_sdk import AutoGenBridge, run_worker_loop
bridge = AutoGenBridge(adapter, responder=lambda prompt: my_autogen_reply(prompt))
text = bridge.run("Summarize PR #42")
run_worker_loop(adapter, bridge.as_task_handler(), max_tasks=5)
```

Without `responder`, `run(message)` returns a simple acknowledgment string.

### OpenClaw

```python
from fmc_sdk import OpenClawBridge
bridge = OpenClawBridge(adapter)
result = bridge.handle_envelope({"text": "Deploy staging", "session_id": "s-1", "metadata": {}})
# result == {"reply": ..., "agent_id": adapter.agent_id}
```

An external OpenClaw gateway calls `handle_envelope` on each inbound webhook/message envelope.
If the configured token can create tasks, a tracking task is created and its ID is included in
`reply`; otherwise (standard agent token) the bridge heartbeats and acknowledges the message.

## Tests

```bash
cd sdk/python
PYTHONPATH=. /tmp/oss-mc-audit-venv/bin/python -m pytest -o addopts="" -p no:cacheprovider -q tests/test_fmc_sdk.py
```

See `docs/cross-framework-sdk.md` for full security and pairing details.
