"""Regression tests for runtime secret scrubbing, task-claim retry, and config role."""

from __future__ import annotations

from typing import Any, cast

from fmc_agent.client import MissionControlClient
from fmc_agent.handlers import BaseHandler

from fmc_agent.client import ApiError
from fmc_agent.config import AgentConfig, ModelConfig, load_agent_config
from fmc_agent.handlers import HandlerResult
from fmc_agent.runtime import AgentRuntime


def test_run_event_scrubs_model_api_key_and_tokens(monkeypatch):
    cfg = AgentConfig(name="s")
    cfg.token = "fmc_agenttoken123456789"
    cfg.model = ModelConfig(provider="openai", base_url="http://m/v1", model="m1", api_key="sk-modsecret9876543210")

    captured = []

    class FakeClient:
        def post_run_event(self, task_id, payload):
            captured.append(payload)
            return {"id": "ev1"}

    rt = AgentRuntime(cfg, client=cast(MissionControlClient, FakeClient()))
    raw_body = "Model key sk-modsecret9876543210 and fmc_anothertoken999 and Bearer abcdefghijk in output"
    rt._post_run_event_safe("t1", "progress", body=raw_body)
    assert captured, "run event was not posted"
    body = captured[0]["body"]
    assert "sk-modsecret9876543210" not in body
    assert "fmc_anothertoken999" not in body
    assert "abcdefghijk" not in body
    assert rt.config.token not in body


def test_transient_claim_failure_does_not_poison_handled_ids():
    cfg = AgentConfig(name="c", token="fmc_t")
    task = {"id": "task-claim-1", "title": "Retry me", "status": "queued", "assignee_agent_id": "agent-1"}

    class Client:
        def __init__(self):
            self.claims = 0

        def list_tasks(self, params):
            return {"items": [task]}

        def update_task(self, task_id, data):
            if data.get("status") == "in_progress":
                self.claims += 1
            if self.claims == 1:
                raise ApiError("temporary server error", status=503)
            task["status"] = data["status"]
            return task

        def request_json(self, method, path, **kw):
            return {}

        def post_task_message(self, task_id, body):
            return {}

    class H:
        def __init__(self):
            self.ran = 0

        def handle_task(self, t, c):
            self.ran += 1
            return HandlerResult(text="done")

    client = Client()
    handler = H()
    rt = AgentRuntime(cfg, client=cast(MissionControlClient, client), handler=cast(BaseHandler, handler))
    rt.agent_id = "agent-1"
    rt._ensure_identity = lambda: None
    rt._post_run_event_safe = lambda *a, **k: True

    rt.poll_tasks()
    assert client.claims == 1 and handler.ran == 0
    task["status"] = "queued"
    rt.poll_tasks()
    assert client.claims == 2 and handler.ran == 1, "task was skipped forever after transient claim failure"


def test_task_specific_404_run_event_does_not_disable_feature():
    cfg = AgentConfig(name="r", token="fmc_t")
    calls = []

    class Client:
        def post_run_event(self, task_id, payload):
            calls.append(task_id)
            if task_id == "deleted-task":
                raise ApiError("task gone", status=404, detail="Task not found")
            return {"id": "ok"}

    rt = AgentRuntime(cfg, client=cast(MissionControlClient, Client()))
    assert rt._post_run_event_safe("deleted-task", "progress", body="x") is False
    assert rt._run_events_supported is True, "task-specific 404 globally disabled run events"
    assert rt._post_run_event_safe("healthy-task", "progress", body="y") is True


def test_config_role_loaded_and_used_in_policy_metadata():
    cfg = load_agent_config(path=None, env={}, overrides={"role": "reviewer", "api_url": "http://mc", "token": "tok"})
    assert cfg.role == "reviewer"
    assert cfg.redacted()["role"] == "reviewer"

    seen = {}
    class C:
        def get_effective_model_policy(self, project_id, role=None, agent_id=None):
            seen["role"] = role
            return {"provider": "p", "model": "m", "source": "role_override"}

    rt = AgentRuntime(cfg, client=cast(MissionControlClient, C()))
    meta = rt._policy_metadata("proj-1")
    assert seen["role"] == "reviewer" and meta.get("model") == "m"
