"""Tier 1.4 runtime additions: run events, memory, model policy, git, refusals."""

from __future__ import annotations

import json
import logging
import os
import subprocess
from typing import Any, Dict, List

import httpx
import pytest
from fake_mc import FakeMC

from fmc_agent.client import ApiError, MissionControlClient
from fmc_agent.config import HandlerConfig, ModelConfig, load_agent_config
from fmc_agent.handlers import HandlerError, HandlerResult, HttpModelHandler
from fmc_agent.runtime import AgentRuntime


class ExtensionFake:
    """httpx transport combining FakeMC core routes with optional W1/W8/W9 routes."""

    def __init__(self) -> None:
        self.fake = FakeMC()
        self.requests: List[Dict[str, Any]] = []
        self.run_events: List[Dict[str, Any]] = []
        self.refusals: List[Dict[str, Any]] = []
        self.git_reports: List[Dict[str, Any]] = []
        self.run_event_status = 201
        self.git_status = 200
        self.memory_status = 200
        self.policy_status = 200
        self.memory_text = "DECISIONS\nUse small PRs"
        self.policy: Dict[str, Any] = {
            "provider": "openai_compatible",
            "model": "policy-model",
            "source": "project_default",
            "role": "worker",
        }
        self.scope_errors: Dict[str, tuple[int, str]] = {}

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handle)

    def handle(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        method = request.method
        body = json.loads(request.content) if request.content else None
        self.requests.append({"method": method, "path": path, "params": dict(request.url.params), "body": body})

        if path in self.scope_errors and method == "GET":
            status, detail = self.scope_errors[path]
            return httpx.Response(status, json={"detail": detail})

        if path.startswith("/api/mc/tasks/") and path.endswith("/run-events"):
            if request.headers.get("authorization") != f"Bearer {self.fake.token}":
                return httpx.Response(401, json={"detail": "invalid token"})
            if self.run_event_status >= 400:
                return httpx.Response(self.run_event_status, json={"detail": "run events unavailable"})
            record = {"task_id": path.split("/")[4], **(body or {})}
            self.run_events.append(record)
            return httpx.Response(201, json={"id": f"re-{len(self.run_events)}", **record})

        if path == "/api/mc/memory/context" and method == "GET":
            if self.memory_status >= 400:
                return httpx.Response(self.memory_status, json={"detail": "memory unavailable"})
            return httpx.Response(200, json={"context_text": self.memory_text, "items": [], "count": 1 if self.memory_text else 0})

        if path.startswith("/api/mc/projects/") and path.endswith("/model-policy/effective"):
            if self.policy_status >= 400:
                return httpx.Response(self.policy_status, json={"detail": "policy unavailable"})
            return httpx.Response(200, json=self.policy)

        if path == "/api/mc/refusals" and method == "POST":
            self.refusals.append(dict(body or {}))
            return httpx.Response(201, json={"id": f"ref-{len(self.refusals)}", **(body or {})})

        if path == "/api/mc/git/report" and method == "POST":
            self.git_reports.append(dict(body or {}))
            if self.git_status >= 400:
                return httpx.Response(self.git_status, json={"detail": "Git binding not configured"})
            return httpx.Response(200, json={"project_id": (body or {}).get("project_id"), **(body or {})})

        return self.fake.handler(request)

    def make_client(self) -> MissionControlClient:
        return MissionControlClient(
            api_url="http://mc.test",
            token=self.fake.token,
            retries=0,
            transport=self.transport(),
            sleep=lambda s: None,
        )

    def run_events_for(self, task_id: str) -> List[Dict[str, Any]]:
        return [event for event in self.run_events if event["task_id"] == task_id]


def make_runtime(config, ext: ExtensionFake, handler=None) -> AgentRuntime:
    return AgentRuntime(config, client=ext.make_client(), handler=handler)


class CaptureHandler:
    def __init__(self, result=None, error=None) -> None:
        self.result = result or HandlerResult(text="Task completed nicely")
        self.error = error
        self.messages: List[Dict[str, Any]] = []
        self.tasks: List[Dict[str, Any]] = []

    def handle_message(self, message, config):
        self.messages.append(message)
        if self.error:
            raise self.error
        return self.result

    def handle_task(self, task, config):
        self.tasks.append(task)
        if self.error:
            raise self.error
        return self.result


def test_client_new_methods_use_contract_paths_and_payloads():
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"ok": True, "context_text": ""})

    client = MissionControlClient("http://mc.test", token="fmc_t", transport=httpx.MockTransport(handler))
    client.post_run_event("task/1", {"event_type": "started"})
    client.list_run_events("task/1", {"limit": 5})
    client.get_memory_context("proj 1")
    client.get_effective_model_policy("proj 1", role="worker", agent_id="agent-1")
    client.post_refusal({"action": "poll_tasks", "reason": "scope_denied"})
    client.report_git("proj 1", {"branch": "main"})

    assert [r.method for r in seen] == ["POST", "GET", "GET", "GET", "POST", "POST"]
    assert str(seen[0].url) == "http://mc.test/api/mc/tasks/task%2F1/run-events"
    assert json.loads(seen[0].content) == {"event_type": "started"}
    assert str(seen[1].url) == "http://mc.test/api/mc/tasks/task%2F1/run-events?limit=5"
    assert seen[2].url.params["project_id"] == "proj 1"
    assert str(seen[3].url) == "http://mc.test/api/mc/projects/proj%201/model-policy/effective?role=worker&agent_id=agent-1"
    assert dict(seen[3].url.params) == {"role": "worker", "agent_id": "agent-1"}
    assert seen[5].url.path == "/api/mc/git/report"
    assert json.loads(seen[5].content) == {"branch": "main", "project_id": "proj 1"}


def test_config_new_flags_env_parsing_and_redacted(monkeypatch):
    env = {
        "FMC_API_URL": "http://mc.test",
        "FMC_RUN_EVENTS_ENABLED": "off",
        "FMC_MEMORY_CONTEXT_ENABLED": "no",
        "FMC_REPORT_GIT": "yes",
        "FMC_HANDLER_TYPE": "noop",
    }
    cfg = load_agent_config(path=None, env=env)
    # Default config path under fake HOME does not exist.
    assert cfg.run_events_enabled is False
    assert cfg.memory_context_enabled is False
    assert cfg.report_git is True
    assert cfg.git_repo_path == os.getcwd()
    assert cfg.handler.type == "noop"
    safe = cfg.redacted()
    assert safe["run_events_enabled"] is False and safe["memory_context_enabled"] is False
    assert safe["report_git"] is True and safe["git_repo_path"] == os.getcwd()

    defaults = load_agent_config(path=None, env={"FMC_API_URL": "http://mc.test"})
    assert defaults.run_events_enabled is True and defaults.memory_context_enabled is True
    assert defaults.report_git is False and defaults.git_repo_path is None

    custom_path = load_agent_config(
        path=None, env={"FMC_REPORT_GIT": "1", "FMC_GIT_REPO_PATH": "/tmp/custom-repo"}
    )
    assert custom_path.git_repo_path == "/tmp/custom-repo"


def test_run_event_lifecycle_completed_with_usage_and_policy_metadata(make_config):
    ext = ExtensionFake()
    task = ext.fake.make_task("Ship feature", task_id="task-ok", project_id="proj-1")
    ext.fake.tasks.append(task)
    handler = CaptureHandler(HandlerResult(text="Implemented and tested", usage={"tokens_in": 15, "tokens_out": 6, "cost_usd": 0.02}))
    runtime = make_runtime(make_config(), ext, handler)

    assert runtime.poll_tasks() == (1, 0)
    events = ext.run_events_for("task-ok")
    assert [event["event_type"] for event in events] == ["started", "progress", "completed"]
    assert events[0]["metadata"]["model"] == "policy-model"
    assert events[0]["metadata"]["provider"] == "openai_compatible"
    assert events[0]["metadata"]["policy_source"] == "project_default"
    assert events[-1]["tokens_in"] == 15 and events[-1]["tokens_out"] == 6
    assert events[-1]["cost_usd"] == 0.02
    assert "Implemented and tested" in events[-1]["body"]
    policy_gets = [r for r in ext.requests if r["path"].endswith("/model-policy/effective")]
    assert len(policy_gets) == 1
    assert policy_gets[0]["params"] == {"role": "worker", "agent_id": "agent-1"}


def test_run_event_handler_error_emits_error_and_failed_task_still_succeeds(make_config, caplog):
    ext = ExtensionFake()
    ext.fake.tasks.append(ext.fake.make_task("Break", task_id="task-err"))
    runtime = make_runtime(make_config(), ext, CaptureHandler(error=HandlerError("model exploded")))

    with caplog.at_level(logging.DEBUG, logger="fmc_agent"):
        assert runtime.poll_tasks() == (1, 0)
    types = [e["event_type"] for e in ext.run_events_for("task-err")]
    assert types[0] == "started" and "error" in types
    error_event = [e for e in ext.run_events_for("task-err") if e["event_type"] == "error"][0]
    assert "model exploded" in error_event["body"]
    assert ext.fake.task_updates[-1][1]["status"] == "failed"


def test_run_events_404_disables_further_run_event_calls_without_breaking_tasks(make_config):
    ext = ExtensionFake()
    ext.run_event_status = 404
    ext.fake.tasks.extend(
        [ext.fake.make_task("One", task_id="t1"), ext.fake.make_task("Two", task_id="t2")]
    )
    runtime = make_runtime(make_config(), ext)

    assert runtime.poll_tasks()[0] == 2
    assert len(ext.run_events) == 0  # 404 responses are never recorded as successes
    attempted = [r for r in ext.requests if r["path"].endswith("/run-events")]
    assert len(attempted) == 1
    assert runtime._run_events_supported is False


def test_run_events_500_is_nonfatal_and_task_completes(make_config):
    ext = ExtensionFake()
    ext.run_event_status = 500
    ext.fake.tasks.append(ext.fake.make_task("Resilient", task_id="t500"))
    runtime = make_runtime(make_config(), ext)
    assert runtime.poll_tasks() == (1, 0)
    assert ext.fake.task_updates[-1][1]["status"] == "done"


def test_memory_context_passed_to_copy_and_cached_for_project(make_config):
    ext = ExtensionFake()
    first = ext.fake.make_message("hello one", project_id="proj-m", created_at="2026-01-01T00:00:00.000Z")
    second = ext.fake.make_message("hello two", project_id="proj-m", created_at="2026-01-01T00:01:00.000Z")
    ext.fake.messages.extend([first, second])
    handler = CaptureHandler(HandlerResult(text="reply"))
    runtime = make_runtime(make_config(), ext, handler)

    assert runtime.poll_messages() == 2
    assert [call["memory_context"] for call in handler.messages] == [ext.memory_text, ext.memory_text]
    assert handler.messages[0]["body"] == "hello one"  # body not rewritten
    assert ext.fake.messages[0].get("memory_context") is None  # original dict untouched
    memory_calls = [r for r in ext.requests if r["path"] == "/api/mc/memory/context"]
    assert len(memory_calls) == 1 and memory_calls[0]["params"]["project_id"] == "proj-m"


def test_memory_context_404_and_api_error_tolerated(make_config):
    ext = ExtensionFake()
    ext.memory_status = 404
    ext.fake.tasks.append(ext.fake.make_task("No memory server", project_id="proj-x"))
    handler = CaptureHandler()
    runtime = make_runtime(make_config(), ext, handler)
    assert runtime.poll_tasks() == (1, 0)
    assert "memory_context" not in handler.tasks[0]

    ext2 = ExtensionFake()
    ext2.memory_status = 500
    ext2.fake.tasks.append(ext2.fake.make_task("Memory down", project_id="proj-y"))
    handler2 = CaptureHandler()
    runtime2 = make_runtime(make_config(), ext2, handler2)
    assert runtime2.poll_tasks() == (1, 0)
    assert handler2.tasks[0]["title"] == "Memory down"


def test_http_model_handler_includes_memory_context_in_prompt(make_config):
    captured = []

    def model_handler(request: httpx.Request) -> httpx.Response:
        captured.append(json.loads(request.content))
        return httpx.Response(200, json={"choices": [{"message": {"content": "ok"}}]})

    handler = HttpModelHandler(
        ModelConfig(base_url="http://model.local/v1", model="m"),
        transport=httpx.MockTransport(model_handler),
    )
    handler.handle_message({"body": "Question", "memory_context": "FACTS\nPython 3.12"}, make_config())
    assert "FACTS\nPython 3.12" in captured[0]["messages"][1]["content"]
    assert "[WORKSPACE MEMORY]" in captured[0]["messages"][1]["content"]
    assert "Question" in captured[0]["messages"][1]["content"]


def test_git_report_runs_git_commands_without_shell_and_tolerates_404(make_config, monkeypatch):
    ext = ExtensionFake()
    ext.git_status = 404
    ext.fake.tasks.append(ext.fake.make_task("In repo", project_id="proj-git"))
    git_calls = []

    def fake_run(argv, **kwargs):
        git_calls.append((argv, kwargs))
        if argv[-2:] == ["--abbrev-ref", "HEAD"] or argv[-2:] == ["rev-parse", "--abbrev-ref"]:
            return subprocess.CompletedProcess(argv, 0, stdout="main\n", stderr="")
        if "HEAD" in argv and "--abbrev-ref" not in argv:
            return subprocess.CompletedProcess(argv, 0, stdout="a" * 40 + "\n", stderr="")
        return subprocess.CompletedProcess(argv, 0, stdout=" M file.py\n", stderr="")

    monkeypatch.setattr("fmc_agent.runtime.subprocess.run", fake_run)
    runtime = make_runtime(make_config(report_git=True, git_repo_path="/repo/path"), ext)

    result = runtime.run_once()
    assert result.tasks_handled == 1
    # First report gets 404 (no binding); dirty state still parsed without crashing.
    assert len(ext.git_reports) == 1
    report = ext.git_reports[0]
    assert report["project_id"] == "proj-git"
    assert report["branch"] == "main"
    assert report["commit_sha"] == "a" * 40
    assert report["dirty"] is True
    assert all(call[0][0] == "git" and call[1].get("timeout") == 5 for call in git_calls)
    assert all(call[1].get("shell", False) is False for call in git_calls)

    runtime.run_once()
    assert len(ext.git_reports) == 1  # ~60s throttle


def test_refusal_reported_once_per_scope_denied_action_and_never_for_401(make_config):
    ext = ExtensionFake()
    ext.scope_errors["/api/mc/messages"] = (403, "Missing required scope: messages:read")
    runtime = make_runtime(make_config(), ext)

    assert runtime.poll_messages() == 0
    assert runtime.poll_messages() == 0
    assert len(ext.refusals) == 1
    refusal = ext.refusals[0]
    assert refusal["action"] == "poll_messages"
    assert refusal["reason"] == "scope_denied"
    assert "messages:read" in refusal["detail"]
    assert ext.fake.token not in refusal["detail"]

    ext.scope_errors["/api/mc/tasks"] = (403, "Missing required scope: tasks:read")
    assert runtime.poll_tasks() == (0, 0)
    ext.scope_errors["/api/mc/directives"] = (403, "Missing required scope: directives:read")
    assert runtime.poll_directives() == 0
    actions = [item["action"] for item in ext.refusals]
    assert actions == ["poll_messages", "poll_tasks", "poll_directives"]

    ext.scope_errors["/api/mc/messages"] = (401, "Invalid or expired token")
    with pytest.raises(ApiError):
        runtime.poll_messages()
    assert len(ext.refusals) == 3  # no refusal posted for 401
