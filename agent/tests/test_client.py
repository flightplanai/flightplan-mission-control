import json

import httpx
import pytest

from fmc_agent.client import ApiConnectionError, ApiError, MissionControlClient


def _record(responder, recorded):
    def handler(request):
        recorded.append(request)
        return responder(request)

    return handler


def test_auth_header_and_base_url_normalized():
    recorded = []
    client = MissionControlClient(
        "http://mc.test/",
        token="fmc_client_token_abcd",
        transport=httpx.MockTransport(_record(lambda r: httpx.Response(200, json={"ok": True}), recorded)),
    )
    try:
        assert client.health() == {"ok": True}
        request = recorded[0]
        assert str(request.url) == "http://mc.test/api/health"
        assert request.headers["authorization"] == "Bearer fmc_client_token_abcd"
        assert request.headers["accept"] == "application/json"
        assert request.headers["user-agent"].startswith("fmc-agent/")
        assert request.method == "GET"
    finally:
        client.close()


def test_no_auth_header_without_token():
    recorded = []
    client = MissionControlClient(
        "http://mc.test",
        transport=httpx.MockTransport(_record(lambda r: httpx.Response(200, json={}), recorded)),
    )
    try:
        client.health()
        assert "authorization" not in recorded[0].headers
    finally:
        client.close()


def test_invalid_api_url_rejected():
    with pytest.raises(ValueError, match="http://"):
        MissionControlClient("mc.test")


def test_get_retries_transient_errors_with_exponential_backoff():
    recorded = []
    sleeps = []

    def responder(request):
        if len(recorded) < 3:
            return httpx.Response(503, json={"detail": "starting up"})
        return httpx.Response(200, json={"items": [], "total": 0})

    client = MissionControlClient(
        "http://mc.test",
        token="tok",
        transport=httpx.MockTransport(_record(responder, recorded)),
        retry_backoff=0.25,
        sleep=sleeps.append,
    )
    try:
        assert client.list_tasks() == {"items": [], "total": 0}
        assert len(recorded) == 3
        assert sleeps == [0.25, 0.5]
    finally:
        client.close()


def test_post_is_not_retried_by_default_on_503():
    recorded = []

    def responder(request):
        return httpx.Response(503, json={"detail": "starting up"})

    client = MissionControlClient(
        "http://mc.test",
        token="tok",
        transport=httpx.MockTransport(_record(responder, recorded)),
        sleep=lambda s: None,
    )
    try:
        with pytest.raises(ApiError) as info:
            client.post_message({"body": "hello"})
        error = info.value
        assert error.status == 503
        assert error.detail == "starting up"
        assert error.method == "POST"
        assert error.path == "/api/mc/messages"
        assert "POST /api/mc/messages failed with HTTP 503: starting up" in str(error)
        assert error.is_auth is False
        assert len(recorded) == 1
    finally:
        client.close()


def test_explicit_retries_apply_to_writes():
    recorded = []
    sleeps = []

    def responder(request):
        if len(recorded) == 1:
            return httpx.Response(502, text="bad gateway")
        if len(recorded) == 2:
            return httpx.Response(500, json={"detail": "boom"})
        return httpx.Response(201, json={"id": "msg-1"})

    client = MissionControlClient(
        "http://mc.test",
        token="tok",
        transport=httpx.MockTransport(_record(responder, recorded)),
        retries=2,
        retry_backoff=0.1,
        sleep=sleeps.append,
    )
    try:
        assert client.post_message({"body": "hello"}) == {"id": "msg-1"}
        assert len(recorded) == 3
        assert sleeps == [0.1, 0.2]
    finally:
        client.close()


def test_client_error_not_retried_and_fastapi_detail_list_parsed():
    recorded = []

    def responder(request):
        return httpx.Response(
            422, json={"detail": [{"loc": ["body", "name"], "msg": "field required", "type": "missing"}]}
        )

    client = MissionControlClient(
        "http://mc.test", token="tok", transport=httpx.MockTransport(_record(responder, recorded)), sleep=lambda s: None
    )
    try:
        with pytest.raises(ApiError) as info:
            client.create_agent({})
        assert info.value.status == 422
        assert info.value.detail == "field required"
        assert len(recorded) == 1
    finally:
        client.close()


def test_connection_error_retries_and_reports_url():
    recorded = []
    sleeps = []

    def responder(request):
        raise httpx.ConnectError("connection refused", request=request)

    client = MissionControlClient(
        "http://mc.test",
        token="tok",
        transport=httpx.MockTransport(_record(responder, recorded)),
        retry_backoff=0.5,
        sleep=sleeps.append,
    )
    try:
        with pytest.raises(ApiConnectionError) as info:
            client.list_tasks()
        message = str(info.value)
        assert "cannot reach Mission Control API at http://mc.test (GET /api/mc/tasks): ConnectError" in message
        assert info.value.status is None
        assert info.value.timed_out is False
        assert len(recorded) == 3  # 1 attempt + 2 GET retries
        assert sleeps == [0.5, 1.0]
    finally:
        client.close()


def test_timeout_raises_connection_error():
    recorded = []

    def responder(request):
        raise httpx.ReadTimeout("timed out", request=request)

    client = MissionControlClient(
        "http://mc.test",
        token="tok",
        timeout=2.0,
        retries=0,
        transport=httpx.MockTransport(_record(responder, recorded)),
    )
    try:
        with pytest.raises(ApiConnectionError) as info:
            client.list_messages({"agent_id": "a"})
        assert "request timed out after 2s: GET /api/mc/messages" in str(info.value)
        assert info.value.timed_out is True
        assert len(recorded) == 1
    finally:
        client.close()


def test_204_and_empty_body_return_none():
    recorded = []
    client = MissionControlClient(
        "http://mc.test",
        token="tok",
        transport=httpx.MockTransport(_record(lambda r: httpx.Response(204), recorded)),
    )
    try:
        assert client.delete_agent("agent-1") is None
        assert recorded[0].method == "DELETE"
        assert str(recorded[0].url) == "http://mc.test/api/mc/agents/agent-1"
    finally:
        client.close()


def test_invalid_json_response_raises_api_error():
    recorded = []
    client = MissionControlClient(
        "http://mc.test",
        token="tok",
        transport=httpx.MockTransport(_record(lambda r: httpx.Response(200, text="<html>oops</html>"), recorded)),
    )
    try:
        with pytest.raises(ApiError) as info:
            client.health()
        assert info.value.status == 200
        assert info.value.detail == "invalid JSON response"
        assert "returned invalid JSON" in str(info.value)
    finally:
        client.close()


def test_params_forwarded_and_ids_quoted():
    recorded = []
    client = MissionControlClient(
        "http://mc.test",
        token="tok",
        transport=httpx.MockTransport(_record(lambda r: httpx.Response(200, json={}), recorded)),
    )
    try:
        client.list_messages({"agent_id": "agent-1", "after": "2026-01-01T00:00:00.000Z", "limit": 5})
        params = recorded[-1].url.params
        assert params["agent_id"] == "agent-1"
        assert params["after"] == "2026-01-01T00:00:00.000Z"
        assert params["limit"] == "5"

        client.update_task("task/1", {"status": "done", "result": "ok"})
        assert recorded[-1].url.raw_path == b"/api/mc/tasks/task%2F1"
        assert recorded[-1].method == "PATCH"
        assert json.loads(recorded[-1].content) == {"status": "done", "result": "ok"}

        client.get_agent("a b")
        assert recorded[-1].url.raw_path == b"/api/mc/agents/a%20b"
    finally:
        client.close()


def test_endpoint_paths_and_payloads():
    recorded = []
    client = MissionControlClient(
        "http://mc.test",
        token="tok",
        transport=httpx.MockTransport(_record(lambda r: httpx.Response(200, json={"ok": True}), recorded)),
    )
    try:
        client.heartbeat("agent-1")
        assert recorded[-1].method == "POST"
        assert recorded[-1].url.path == "/api/mc/agents/agent-1/heartbeat"
        assert json.loads(recorded[-1].content) == {"status": "online"}

        client.heartbeat("agent-1", {"status": "busy"})
        assert json.loads(recorded[-1].content) == {"status": "busy"}

        client.create_agent_token("agent-1", {"label": "cli", "scopes": ["tasks:write"]})
        assert recorded[-1].url.path == "/api/mc/agents/agent-1/tokens"
        assert json.loads(recorded[-1].content) == {"label": "cli", "scopes": ["tasks:write"]}

        client.mcp({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        assert recorded[-1].url.path == "/api/mc/mcp"
        assert json.loads(recorded[-1].content) == {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}

        client.test_integration("local_models")
        assert recorded[-1].method == "POST"
        assert recorded[-1].url.path == "/api/mc/integrations/local_models/test"
        assert recorded[-1].content == b""

        client.post_task_message("task-1", "done")
        assert recorded[-1].url.path == "/api/mc/tasks/task-1/messages"
        assert json.loads(recorded[-1].content) == {"body": "done"}

        client.create_approval({"title": "t", "description": "d", "requested_by": "agent-1"})
        assert recorded[-1].url.path == "/api/mc/approvals"
        assert json.loads(recorded[-1].content)["title"] == "t"

        client.post_usage(
            {
                "agent_id": "agent-1",
                "model_provider": "flightplan",
                "model_id": "model-7",
                "tokens_in": 10,
                "tokens_out": 5,
                "total_tokens": 15,
            }
        )
        assert recorded[-1].url.path == "/api/mc/usage/events"
        assert json.loads(recorded[-1].content) == {
            "agent_id": "agent-1",
            "model_provider": "flightplan",
            "model_id": "model-7",
            "tokens_in": 10,
            "tokens_out": 5,
            "total_tokens": 15,
        }

        client.login("a@b.c", "pw")
        assert recorded[-1].url.path == "/api/auth/login"
        assert json.loads(recorded[-1].content) == {"email": "a@b.c", "password": "pw"}
    finally:
        client.close()


def test_auth_error_flags():
    recorded = []
    client = MissionControlClient(
        "http://mc.test",
        token="bad",
        transport=httpx.MockTransport(
            _record(lambda r: httpx.Response(401, json={"detail": "invalid token"}), recorded)
        ),
    )
    try:
        with pytest.raises(ApiError) as info:
            client.list_tasks()
        assert info.value.is_auth is True
        assert info.value.status == 401
        assert len(recorded) == 1
    finally:
        client.close()
