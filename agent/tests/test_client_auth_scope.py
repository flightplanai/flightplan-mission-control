"""Regression tests: 403 scope errors must not be treated as auth token failure."""

from __future__ import annotations

from typing import Any, cast

from fmc_agent.client import ApiError, MissionControlClient
from fmc_agent.config import AgentConfig
from fmc_agent.runtime import AgentRuntime


class _RaisingClient:
    def __init__(self, exc: Exception):
        self._exc = exc

    def request_json(self, *args, **kwargs):
        raise self._exc

    def heartbeat(self, *args, **kwargs):
        raise self._exc

    def close(self):
        return None


def test_api_error_is_auth_only_for_401():
    assert ApiError("unauthorized", status=401).is_auth is True
    assert ApiError("forbidden", status=403, detail="Missing required scope: tasks:write").is_auth is False
    assert ApiError("invalid agent token", status=403).is_auth is True
    assert ApiError("Agent is disabled", status=403).is_auth is True
    assert ApiError("server", status=500).is_auth is False


def test_runtime_continues_backoff_on_403_scope_denial():
    cfg = AgentConfig(api_url="http://127.0.0.1:1", token="fmc_test", agent_id="ag-1", push_enabled=False)
    client = _RaisingClient(ApiError("forbidden", status=403, detail="Missing required scope: tasks:read"))
    rt = AgentRuntime(cfg, client=cast(MissionControlClient, cast(Any, client)), sleep=lambda _s: None)
    rt._start_push = lambda: None
    rt._stop_push = lambda: None
    # Scope 403 is not an auth failure: runtime backs off and finishes max_cycles cleanly.
    assert rt.run(max_cycles=2) == 0


def test_runtime_stops_when_agent_disabled():
    cfg = AgentConfig(api_url="http://127.0.0.1:1", token="fmc_test", agent_id="ag-1", push_enabled=False)
    client = _RaisingClient(ApiError("forbidden", status=403, detail="Agent is disabled"))
    rt = AgentRuntime(cfg, client=cast(MissionControlClient, cast(Any, client)), sleep=lambda _s: None)
    rt._start_push = lambda: None
    rt._stop_push = lambda: None
    assert rt.run(max_cycles=2) == 2
