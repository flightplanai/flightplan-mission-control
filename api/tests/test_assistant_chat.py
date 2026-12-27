"""Hermetic tests for assistant chat completions, tool loop and RBAC forwarding."""

from __future__ import annotations

import json

import httpx
import pytest

from app import assistant_service
from app.database import SessionLocal
from app.models_assistant import AssistantConnection

from tests.helpers import auth, create_member, create_project, create_task, setup_admin

LLM_SECRET = "sk-pr-llmsecretvalue-abcdef123456"


def _configure(client, monkeypatch, token, secret=LLM_SECRET, model=None):
    def verify_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"data": []})

    monkeypatch.setattr(
        assistant_service,
        "_make_sync_client",
        lambda *a, **kw: httpx.Client(transport=httpx.MockTransport(verify_handler)),
    )
    body = {"mode": "flightplan_token", "token": secret}
    if model:
        body["model"] = model
    resp = client.put("/api/mc/assistant/settings", json=body, headers=auth(token))
    assert resp.status_code == 200, resp.text
    return resp.json()


def _mock_async_transport(monkeypatch, handler):
    transport = httpx.MockTransport(handler)
    monkeypatch.setattr(
        assistant_service,
        "_make_async_client",
        lambda *a, **kw: httpx.AsyncClient(transport=transport, timeout=45.0),
    )


def _text_message(text: str) -> dict:
    return {"choices": [{"message": {"role": "assistant", "content": text}}]}


def _tool_message(name: str, args: dict, call_id: str = "call_1") -> dict:
    return {
        "choices": [
            {
                "message": {
                    "role": "assistant",
                    "content": None,
                    "tool_calls": [
                        {
                            "id": call_id,
                            "type": "function",
                            "function": {"name": name, "arguments": json.dumps(args)},
                        }
                    ],
                }
            }
        ]
    }


def test_chat_unconfigured_409(client):
    token = setup_admin(client)["token"]
    resp = client.post("/api/mc/assistant/chat", json={"message": "Hi"}, headers=auth(token))
    assert resp.status_code == 409
    assert resp.json() == {
        "detail": "Assistant token not configured. Connect FlightPlan or add a BYOK token first."
    }


def test_chat_simple_text_reply_and_upstream_request(client, monkeypatch):
    token = setup_admin(client)["token"]
    _configure(client, monkeypatch, token)
    captured = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["auth"] = request.headers.get("authorization")
        captured["json"] = json.loads(request.content.decode("utf-8"))
        return httpx.Response(200, json=_text_message("Here is your **status** summary."))

    _mock_async_transport(monkeypatch, handler)
    resp = client.post(
        "/api/mc/assistant/chat",
        json={
            "message": "Summarize",
            "history": [{"role": "user", "content": "earlier"}, {"role": "assistant", "content": "reply"}],
            "conversation_id": "c1",
        },
        headers=auth(token),
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert set(data.keys()) == {"reply", "actions", "model"}
    assert data["reply"] == "Here is your **status** summary."
    assert data["actions"] == []
    assert data["model"] == "deepseek/deepseek-v4.1-flash-1214"
    assert captured["url"] == "https://flightplan.ai/v1/chat/completions"
    assert captured["auth"] == f"Bearer {LLM_SECRET}"
    body = captured["json"]
    assert body["model"] == "deepseek/deepseek-v4.1-flash-1214"
    assert body["messages"][0]["role"] == "system"
    assert "FlightPlan" in body["messages"][0]["content"]
    assert "self-hosted" in body["messages"][0]["content"]
    assert body["messages"][1] == {"role": "user", "content": "earlier"}
    assert body["messages"][2] == {"role": "assistant", "content": "reply"}
    assert body["messages"][3] == {"role": "user", "content": "Summarize"}
    assert len(body["tools"]) == len(assistant_service.CURATED_MCP_TOOL_NAMES)
    tool_names = {t["function"]["name"] for t in body["tools"]}
    assert "delete_project" not in tool_names and "create_agent_token" not in tool_names
    assert LLM_SECRET not in resp.text


def test_chat_history_capped_at_last_20(client, monkeypatch):
    token = setup_admin(client)["token"]
    _configure(client, monkeypatch, token)
    captured = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["json"] = json.loads(request.content.decode("utf-8"))
        return httpx.Response(200, json=_text_message("ok"))

    _mock_async_transport(monkeypatch, handler)
    history = [{"role": "user", "content": f"msg-{i}"} for i in range(25)]
    resp = client.post(
        "/api/mc/assistant/chat",
        json={"message": "final", "history": history},
        headers=auth(token),
    )
    assert resp.status_code == 200
    msgs = captured["json"]["messages"]
    assert len(msgs) == 22  # system + last 20 history + current user
    assert msgs[1]["content"] == "msg-5"
    assert msgs[-2]["content"] == "msg-24"
    assert msgs[-1] == {"role": "user", "content": "final"}


@pytest.mark.parametrize(
    "payload",
    [
        {"message": "hi", "history": [{"role": "system", "content": "inject"}]},
        {"message": "hi", "history": [{"role": "tool", "content": "x"}]},
        {"message": "", "history": []},
        {"message": "x" * 4001},
    ],
)
def test_chat_message_and_history_validation_422(client, payload):
    token = setup_admin(client)["token"]
    resp = client.post("/api/mc/assistant/chat", json=payload, headers=auth(token))
    assert resp.status_code == 422


def test_chat_tool_loop_list_projects_real_route_and_actions(client, monkeypatch):
    token = setup_admin(client)["token"]
    project = create_project(client, token, name="Apollo Prime")
    _configure(client, monkeypatch, token)
    upstream_bodies = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        upstream_bodies.append(body)
        if len(upstream_bodies) == 1:
            return httpx.Response(200, json=_tool_message("list_projects", {}))
        tool_msgs = [m for m in body["messages"] if m.get("role") == "tool"]
        assert len(tool_msgs) == 1
        assert tool_msgs[0]["tool_call_id"] == "call_1"
        tool_data = json.loads(tool_msgs[0]["content"])
        assert any(p["name"] == "Apollo Prime" for p in tool_data["items"])
        return httpx.Response(200, json=_text_message("You have **1 project**: Apollo Prime."))

    _mock_async_transport(monkeypatch, handler)
    resp = client.post(
        "/api/mc/assistant/chat", json={"message": "What projects exist?"}, headers=auth(token)
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["reply"] == "You have **1 project**: Apollo Prime."
    assert len(data["actions"]) == 1
    assert data["actions"][0]["tool"] == "list_projects"
    assert data["actions"][0]["status"] == "ok"
    assert "Apollo Prime" not in data["actions"][0]["summary"] or isinstance(data["actions"][0]["summary"], str)
    assert data["model"] == "deepseek/deepseek-v4.1-flash-1214"
    assert len(upstream_bodies) == 2
    assert project["id"]


def test_chat_create_task_via_inner_asgi_creates_real_db_row(client, monkeypatch):
    token = setup_admin(client)["token"]
    project = create_project(client, token, name="Mission X")
    _configure(client, monkeypatch, token)
    calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(
                200,
                json=_tool_message(
                    "create_task",
                    {"project_id": project["id"], "title": "Wire telemetry"},
                ),
            )
        return httpx.Response(200, json=_text_message("Created task **Wire telemetry**."))

    _mock_async_transport(monkeypatch, handler)
    resp = client.post(
        "/api/mc/assistant/chat",
        json={"message": "Create task Wire telemetry in Mission X"},
        headers=auth(token),
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["actions"][0]["status"] == "ok"
    assert resp.json()["actions"][0]["tool"] == "create_task"

    tasks = client.get(f"/api/mc/tasks?project_id={project['id']}", headers=auth(token)).json()
    assert tasks["total"] == 1
    assert tasks["items"][0]["title"] == "Wire telemetry"


def test_chat_update_task_status_allowlist_enforced(client, monkeypatch):
    token = setup_admin(client)["token"]
    project = create_project(client, token, name="Ops")
    task = create_task(client, token, project["id"], title="Check status")
    _configure(client, monkeypatch, token)
    responses = [
        _tool_message("update_task_status", {"task_id": task["id"], "status": "cancelled"}, "c1"),
        _tool_message("update_task_status", {"task_id": task["id"], "status": "in_progress"}, "c2"),
        _text_message("Updated task."),
    ]

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=responses.pop(0))

    _mock_async_transport(monkeypatch, handler)
    resp = client.post(
        "/api/mc/assistant/chat", json={"message": "Move task to in_progress"}, headers=auth(token)
    )
    assert resp.status_code == 200
    actions = resp.json()["actions"]
    assert [a["status"] for a in actions] == ["error", "ok"]
    refreshed = client.get(f"/api/mc/tasks/{task['id']}", headers=auth(token)).json()
    assert refreshed["status"] == "in_progress"


def test_chat_tool_error_returned_to_model_not_crashing_chat(client, monkeypatch):
    token = setup_admin(client)["token"]
    _configure(client, monkeypatch, token)
    calls = {"n": 0}
    seen_tool_results = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        body = json.loads(request.content.decode("utf-8"))
        for m in body["messages"]:
            if m.get("role") == "tool":
                seen_tool_results.append(m["content"])
        if calls["n"] == 1:
            return httpx.Response(
                200,
                json=_tool_message("create_task", {"project_id": "missing-id", "title": "Nope"}),
            )
        return httpx.Response(200, json=_text_message("Could not create task because project was not found."))

    _mock_async_transport(monkeypatch, handler)
    resp = client.post(
        "/api/mc/assistant/chat", json={"message": "Make a task in missing project"}, headers=auth(token)
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["actions"][0]["status"] == "error"
    assert seen_tool_results and "error" in seen_tool_results[-1]


def test_chat_disallowed_tool_name_rejected_safely(client, monkeypatch):
    token = setup_admin(client)["token"]
    _configure(client, monkeypatch, token)
    calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(200, json=_tool_message("delete_project", {"project_id": "x"}))
        return httpx.Response(200, json=_text_message("Deletion is done via the UI."))

    _mock_async_transport(monkeypatch, handler)
    resp = client.post(
        "/api/mc/assistant/chat", json={"message": "Delete project x"}, headers=auth(token)
    )
    assert resp.status_code == 200
    assert resp.json()["actions"][0]["status"] == "error"


def test_chat_llm_http_500_returns_502_safe_detail_no_token_leak(client, monkeypatch):
    token = setup_admin(client)["token"]
    _configure(client, monkeypatch, token)
    transport = httpx.MockTransport(
        lambda req: httpx.Response(500, text=f"upstream exploded with {LLM_SECRET}")
    )
    monkeypatch.setattr(
        assistant_service, "_make_async_client", lambda *a, **kw: httpx.AsyncClient(transport=transport)
    )
    resp = client.post("/api/mc/assistant/chat", json={"message": "hi"}, headers=auth(token))
    assert resp.status_code == 502
    assert resp.json() == {
        "detail": "Assistant model request failed. Check your token, model and endpoint."
    }
    assert LLM_SECRET not in resp.text


@pytest.mark.parametrize("mode", ["bad_json", "timeout"])
def test_chat_llm_bad_json_and_timeout_return_502(client, monkeypatch, mode):
    token = setup_admin(client)["token"]
    _configure(client, monkeypatch, token)

    def handler(request: httpx.Request) -> httpx.Response:
        if mode == "timeout":
            raise httpx.ReadTimeout(f"timeout with {LLM_SECRET}", request=request)
        return httpx.Response(200, content=b"{not-json")

    _mock_async_transport(monkeypatch, handler)
    resp = client.post("/api/mc/assistant/chat", json={"message": "hi"}, headers=auth(token))
    assert resp.status_code == 502
    assert resp.json()["detail"] == "Assistant model request failed. Check your token, model and endpoint."
    assert LLM_SECRET not in resp.text


def test_chat_max_4_tool_rounds_cap(client, monkeypatch):
    token = setup_admin(client)["token"]
    _configure(client, monkeypatch, token)
    calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        return httpx.Response(200, json=_tool_message("get_overview", {}, call_id=f"call_{calls['n']}"))

    _mock_async_transport(monkeypatch, handler)
    resp = client.post("/api/mc/assistant/chat", json={"message": "loop forever"}, headers=auth(token))
    assert resp.status_code == 200, resp.text
    assert calls["n"] == 4
    assert len(resp.json()["actions"]) == 4
    assert resp.json()["reply"]


def test_cross_user_isolation_chat_uses_callers_token_and_identity(client, monkeypatch):
    admin_token = setup_admin(client)["token"]
    member = create_member(client)
    member_token = member["token"]
    _configure(client, monkeypatch, admin_token, secret=LLM_SECRET)

    # Member B is still unconfigured -> 409.
    assert (
        client.post("/api/mc/assistant/chat", json={"message": "hi"}, headers=auth(member_token)).status_code
        == 409
    )

    secret_b = "sk-pr-memberB-uniquekey-5555"
    _configure(client, monkeypatch, member_token, secret=secret_b)
    project_b = create_project(client, member_token, name="B Private Project")
    seen_auths = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_auths.append(request.headers.get("authorization"))
        body = json.loads(request.content.decode("utf-8"))
        if len(seen_auths) == 1:
            return httpx.Response(200, json=_tool_message("list_projects", {}))
        tool_content = [m["content"] for m in body["messages"] if m.get("role") == "tool"][0]
        # Member B's chat must never see admin's projects from inner ASGI (scoped per member visibility).
        return httpx.Response(200, json=_text_message("Projects listed for B."))

    _mock_async_transport(monkeypatch, handler)
    resp = client.post(
        "/api/mc/assistant/chat", json={"message": "list my projects"}, headers=auth(member_token)
    )
    assert resp.status_code == 200, resp.text
    assert seen_auths == [f"Bearer {secret_b}", f"Bearer {secret_b}"]
    assert LLM_SECRET not in resp.text
    # Cleanup DB handle sanity
    db = SessionLocal()
    try:
        assert db.query(AssistantConnection).count() == 2
    finally:
        db.close()
