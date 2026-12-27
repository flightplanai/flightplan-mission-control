"""Unit tests for the zero-dependency FlightPlan Python SDK (fake transport only)."""

from __future__ import annotations

import io
import json
import os
import stat
import threading
import time
import urllib.error
from types import SimpleNamespace

import pytest

from fmc_sdk import (
    AutoGenBridge,
    FMCAdapter,
    FMCApiError,
    FMCClient,
    OpenClawBridge,
    crewai_task_hook,
    langgraph_node,
    register_with_crew,
    run_worker_loop,
)


class FakeTransportClient(FMCClient):
    def __init__(self, server_url: str = "http://panel.local:8000/", token: str | None = None):
        super().__init__(server_url, token=token)
        self.calls: list[tuple[str, str, dict | None, str | None]] = []
        self.queue: dict[tuple[str, str], object] = {}

    def _transport(self, method, url, payload=None, token=None, timeout=15):
        self.calls.append((method, url, payload, token))
        key = (method, url)
        outcome = self.queue.get(key)
        if isinstance(outcome, Exception):
            raise outcome
        if callable(outcome):
            return outcome(method, url, payload)
        return outcome if outcome is not None else {}


def test_from_pairing_code_writes_0600_config_and_never_prints_token(tmp_path, capsys, monkeypatch):
    import fmc_sdk.client as client_mod

    fake_client = FakeTransportClient()
    fake_client.queue[("POST", "http://panel.local:8000/api/mc/connect")] = {
        "token": "fmc_super_secret_runtime_token",
        "agent_id": "agent-123",
        "name": "Paired Worker",
        "scopes": ["tasks:read", "tasks:write"],
        "project_ids": ["proj-1"],
        "framework": "crewai",
        "urls": {"heartbeat": "/api/mc/agents/agent-123/heartbeat", "claim_next": "/api/mc/tasks/claim-next", "tasks": "/api/mc/tasks", "mcp": "/api/mc/mcp"},
    }

    def _factory(server_url, token=None):
        fake_client.server_url = server_url.rstrip("/")
        fake_client.token = token
        return fake_client

    monkeypatch.setattr(client_mod, "FMCClient", _factory)
    config_path = tmp_path / "nested" / "agent" / "config.json"
    adapter = FMCAdapter.from_pairing_code(
        "http://panel.local:8000/",
        "fpair_one_time_code_123",
        framework="crewai",
        name="Paired Worker",
        config_path=str(config_path),
    )

    assert adapter.agent_id == "agent-123"
    assert adapter.client.token == "fmc_super_secret_runtime_token"
    assert adapter.client.server_url == "http://panel.local:8000"
    assert adapter.project_ids == ["proj-1"]

    saved = json.loads(config_path.read_text(encoding="utf-8"))
    assert set(saved) == {"server_url", "token", "agent_id", "name", "framework", "urls"}
    assert saved["token"] == "fmc_super_secret_runtime_token"
    assert stat.S_IMODE(config_path.stat().st_mode) == 0o600
    assert stat.S_IMODE((tmp_path / "nested").stat().st_mode) == 0o700
    assert stat.S_IMODE(config_path.parent.stat().st_mode) == 0o700

    out = capsys.readouterr()
    assert "fmc_super_secret_runtime_token" not in out.out
    assert "fmc_super_secret_runtime_token" not in out.err

    # Existing world-readable file is tightened to 0600 on save too.
    os.chmod(config_path, 0o644)
    adapter.save_config(str(config_path))
    assert stat.S_IMODE(config_path.stat().st_mode) == 0o600
    method, url, payload, token_arg = fake_client.calls[0]
    assert (method, url) == ("POST", "http://panel.local:8000/api/mc/connect")
    assert token_arg is None  # public connect call carries no prior bearer token


def test_load_auto_chmods_insecure_permissions(tmp_path):
    config_path = tmp_path / "config.json"
    config_path.write_text(
        json.dumps(
            {
                "server_url": "http://localhost:9000",
                "token": "fmc_saved_token",
                "agent_id": "agent-9",
                "name": "Saved",
                "framework": "langgraph",
                "urls": {"tasks": "/api/mc/tasks"},
            }
        ),
        encoding="utf-8",
    )
    os.chmod(config_path, 0o644)
    adapter = FMCAdapter.load(str(config_path))
    assert stat.S_IMODE(config_path.stat().st_mode) == 0o600
    assert adapter.client.token == "fmc_saved_token"
    assert adapter.client.server_url == "http://localhost:9000"
    assert adapter.agent_id == "agent-9"
    assert adapter.framework == "langgraph"


def _make_adapter() -> tuple[FMCAdapter, FakeTransportClient]:
    transport_client = FakeTransportClient("http://panel.local:8000", token="fmc_tok")
    adapter = FMCAdapter(
        transport_client,
        agent_id="ag-1",
        name="Worker",
        project_ids=["p-1"],
        urls={"heartbeat": "/api/mc/agents/ag-1/heartbeat"},
    )
    # Route client.request calls through the fake _transport via the real request().
    return adapter, transport_client


def test_heartbeat_claim_and_report_payloads():
    adapter, client = _make_adapter()
    client.queue[("POST", "http://panel.local:8000/api/mc/agents/ag-1/heartbeat")] = {"id": "ag-1", "status": "online"}
    assert adapter.heartbeat(metadata={"ignored": True}) == {"id": "ag-1", "status": "online"}

    claim_url = "http://panel.local:8000/api/mc/tasks/claim-next"
    client.queue[("POST", claim_url)] = FMCApiError(404, "No eligible queued task available")
    assert adapter.claim_next_task() is None
    assert client.calls[-1][2] == {}

    client.queue[("POST", claim_url)] = {"id": "t-1", "title": "Task 1", "status": "in_progress"}
    assert adapter.claim_next_task(project_id="p-1") == {"id": "t-1", "title": "Task 1", "status": "in_progress"}
    assert client.calls[-1][2] == {"project_id": "p-1"}

    # Non-404 errors propagate.
    client.queue[("POST", claim_url)] = FMCApiError(403, "Missing scope")
    with pytest.raises(FMCApiError):
        adapter.claim_next_task()

    task_url = "http://panel.local:8000/api/mc/tasks/t-1"
    client.queue[("PATCH", task_url)] = {"id": "t-1", "status": "done", "result": "all good"}
    res = adapter.report_result("t-1", "all good")
    assert res["status"] == "done"
    assert client.calls[-1] == ("PATCH", task_url, {"status": "done", "result": "all good"}, "fmc_tok")

    adapter.report_result("t-1", "Error: boom", status="failed")
    assert client.calls[-1][2] == {"status": "failed", "result": "Error: boom"}

    msg_url = "http://panel.local:8000/api/mc/tasks/t-1/messages"
    client.queue[("POST", msg_url)] = {"id": "m-1", "body": "halfway"}
    adapter.report_progress("t-1", "halfway")
    assert client.calls[-1] == ("POST", msg_url, {"body": "halfway"}, "fmc_tok")

    create_url = "http://panel.local:8000/api/mc/tasks"
    client.queue[("POST", create_url)] = {"id": "t-2"}
    adapter.create_task("New", "Desc", priority="high")
    assert client.calls[-1][2] == {"title": "New", "description": "Desc", "priority": "high", "project_id": "p-1"}


def test_real_urllib_transport_handles_json_errors_without_leaking_token(monkeypatch):
    client = FMCClient("http://example.invalid", token="fmc_never_leak_me")

    class _FakeResponse:
        status = 200

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self):
            return b'{"ok": true}'

    monkeypatch.setattr("urllib.request.urlopen", lambda req, timeout=15: _FakeResponse())
    assert client.request("GET", "/api/mc/tasks") == {"ok": True}

    def _raise_http(req, timeout=15):
        assert req.get_header("Authorization") == "Bearer fmc_never_leak_me"
        raise urllib.error.HTTPError(
            req.full_url, 401, "Unauthorized", hdrs=None, fp=io.BytesIO(b'{"detail": "Invalid or expired token"}')
        )

    monkeypatch.setattr("urllib.request.urlopen", _raise_http)
    with pytest.raises(FMCApiError) as exc_info:
        client.request("GET", "/api/mc/tasks")
    assert exc_info.value.status_code == 401
    assert exc_info.value.detail == "Invalid or expired token"
    assert "fmc_never_leak_me" not in str(exc_info.value)

    monkeypatch.setattr("urllib.request.urlopen", lambda req, timeout=15: (_ for _ in ()).throw(urllib.error.URLError("down")))
    with pytest.raises(FMCApiError) as exc_conn:
        client.request("GET", "/api/mc/tasks")
    assert exc_conn.value.status_code == 0


class FakeLoopAdapter:
    def __init__(self, tasks):
        self.agent_id = "fake-agent"
        self.tasks = list(tasks)
        self.heartbeats = 0
        self.results = []
        self.progress = []

    def heartbeat(self, metadata=None):
        self.heartbeats += 1
        return {"status": "online"}

    def claim_next_task(self, project_id=None):
        if self.tasks:
            return self.tasks.pop(0)
        return None

    def report_result(self, task_id, result, status="done"):
        self.results.append((task_id, result, status))
        return {"id": task_id, "status": status, "result": result}

    def report_progress(self, task_id, message):
        self.progress.append((task_id, message))
        return {"body": message}

    def create_task(self, title, description="", project_id=None, priority="normal"):
        return {"id": "created-1", "title": title, "status": "queued"}


def test_run_worker_loop_done_failed_and_stop_event():
    fake = FakeLoopAdapter([{"id": "a"}, {"id": "b"}])

    def handler(task):
        if task["id"] == "b":
            raise ValueError("bad input")
        return "finished " + task["id"]

    count = run_worker_loop(fake, handler, max_tasks=2, poll_seconds=0.01)
    assert count == 2
    assert ("a", "finished a", "done") in fake.results
    assert ("b", "Error: bad input", "failed") in fake.results
    assert fake.heartbeats >= 2

    # Idle worker exits promptly via stop_event.wait() interruption.
    idle = FakeLoopAdapter([])
    stop = threading.Event()
    timer = threading.Timer(0.05, stop.set)
    timer.start()
    start = time.monotonic()
    processed = run_worker_loop(idle, lambda t: "never", poll_seconds=30.0, stop_event=stop)
    elapsed = time.monotonic() - start
    timer.cancel()
    assert processed == 0
    assert elapsed < 2.0

    assert run_worker_loop(idle, lambda t: "x", max_tasks=0) == 0


def test_all_four_framework_bridges_with_fakes():
    fake = FakeLoopAdapter([])

    # CrewAI hook + register_with_crew
    crew = SimpleNamespace()
    returned_crew = register_with_crew(crew, fake)
    assert returned_crew is crew
    assert crew.fmc_adapter is fake
    msg = crew.fmc_task_hook("Summarize quarterly numbers\nDetails here", "p-1")
    assert "created-1" in msg
    assert "Summarize quarterly numbers" in msg

    # LangGraph node (with step_fn and default echo, and non-fatal tracking errors)
    node = langgraph_node(fake, lambda state: {"answer": state["q"] + 1})
    out = node({"q": 41, "task_id": "t-77"})
    assert out == {"answer": 42}
    assert fake.heartbeats >= 1
    assert len(fake.progress) == 1 and fake.progress[0][0] == "t-77"
    echo_node = langgraph_node(fake)
    assert echo_node({"x": 1}) == {"x": 1}

    class BrokenTracker(FakeLoopAdapter):
        def heartbeat(self, metadata=None):
            raise RuntimeError("panel offline")

    assert langgraph_node(BrokenTracker([]))({"k": "v"}) == {"k": "v"}

    # AutoGen bridge as task handler in worker loop
    auto = AutoGenBridge(fake, responder=lambda prompt: f"AUTO: {prompt}")
    assert auto.run("ping") == "AUTO: ping"
    auto_default = AutoGenBridge(fake)
    assert "received:" in auto_default.run("hello")

    auto_tasks = FakeLoopAdapter([{"id": "t9", "title": "Greet", "description": "politely"}])
    processed = run_worker_loop(auto_tasks, auto.as_task_handler(), max_tasks=1)
    assert processed == 1
    assert auto_tasks.results[0] == ("t9", "AUTO: Greet\npolitely", "done")

    # OpenClaw bridge envelope handling (success and 403 fallback)
    oc = OpenClawBridge(fake)
    reply = oc.handle_envelope({"text": "Hello from gateway", "session_id": "s-1", "metadata": {"project_id": "p-1"}})
    assert reply["agent_id"] == "fake-agent"
    assert set(reply) == {"reply", "agent_id"}
    assert "created-1" in reply["reply"]

    class AgentTokenAdapter(FakeLoopAdapter):
        agent_id = "ag-oc"

        def create_task(self, *args, **kwargs):
            raise FMCApiError(403, "Human user required")

    agent_oc = AgentTokenAdapter([])
    agent_oc.agent_id = "ag-oc"
    fallback = OpenClawBridge(agent_oc).handle_envelope({"text": "hi", "session_id": "s-2", "metadata": {}})
    assert fallback["agent_id"] == "ag-oc"
    assert set(fallback) == {"reply", "agent_id"}
