"""Tests for onboard MCP tool integration and live model-list loader."""

from __future__ import annotations
import asyncio

import json

import httpx
import pytest
from fastapi import HTTPException

from app import assistant_service
from app.deps import Principal
from app.routers import mcp as mcp_router
from app.database import SessionLocal
from app.models_assistant import AssistantConnection

from tests.helpers import auth, create_project, setup_admin

SAMPLE_TOKEN = "sample-test-token-12345"


def _mock_models_transport(monkeypatch, handler):
    monkeypatch.setattr(
        assistant_service,
        "_make_sync_client",
        lambda *a, **kw: httpx.Client(transport=httpx.MockTransport(handler)),
    )


def test_assistant_tool_specs_come_from_onboard_mcp():
    mcp_by_name = {t["name"]: t for t in mcp_router.TOOLS}
    assert len(assistant_service.TOOL_SPECS) == len(assistant_service.CURATED_MCP_TOOL_NAMES)
    advertised = set()
    for spec in assistant_service.TOOL_SPECS:
        fn = spec["function"]
        name = fn["name"]
        assert name in mcp_by_name, f"advertised tool {name} is not an onboard MCP tool"
        assert fn["parameters"] == mcp_by_name[name]["inputSchema"]
        assert name not in {"create_agent", "create_enrollment_code", "write_memory", "delete_project"}
        advertised.add(name)
    assert advertised == set(assistant_service.CURATED_MCP_TOOL_NAMES)


def test_assistant_executes_via_onboard_mcp_dispatch(monkeypatch):
    captured = {}

    def fake_run(db, principal, name, args):
        captured["principal_kind"] = principal.kind
        captured["principal_id"] = principal.id
        captured["name"] = name
        captured["args"] = args
        return {"items": [], "total": 0}

    monkeypatch.setattr(mcp_router, "run_mcp_tool", fake_run)
    principal = Principal(kind="user", id="user-xyz", display_name="Admin", role="admin")
    result, summary, status_str = asyncio.run(assistant_service._execute_local_tool(
        None, "list_projects", {"limit": 10}, db=object(), principal=principal
    ))
    assert status_str == "ok"
    assert result == {"items": [], "total": 0}
    assert captured == {
        "principal_kind": "user",
        "principal_id": "user-xyz",
        "name": "list_projects",
        "args": {"limit": 10},
    }


def test_assistant_disallowed_tool_never_reaches_mcp(monkeypatch):
    called = {"n": 0}

    def fake_run(*a, **kw):
        called["n"] += 1
        return {}

    monkeypatch.setattr(mcp_router, "run_mcp_tool", fake_run)
    principal = Principal(kind="user", id="u1", display_name="Admin", role="admin")
    _, _, status_str = asyncio.run(assistant_service._execute_local_tool(
        None, "create_agent", {"name": "rogue"}, db=object(), principal=principal
    ))
    assert status_str == "error"
    assert called["n"] == 0


def test_chat_list_projects_runs_through_onboard_mcp(client, monkeypatch):
    token = setup_admin(client)["token"]
    create_project(client, token, name="MCP Wire Project")

    def verify_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"data": []})

    monkeypatch.setattr(
        assistant_service,
        "_make_sync_client",
        lambda *a, **kw: httpx.Client(transport=httpx.MockTransport(verify_handler)),
    )
    resp = client.put(
        "/api/mc/assistant/settings",
        json={"mode": "flightplan_token", "token": SAMPLE_TOKEN},
        headers=auth(token),
    )
    assert resp.status_code == 200

    calls = {"n": 0}

    def chat_handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        body = json.loads(request.content.decode("utf-8"))
        names = {t["function"]["name"] for t in body["tools"]}
        assert "get_task" in names and "create_agent" not in names
        if calls["n"] == 1:
            return httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "message": {
                                "role": "assistant",
                                "content": None,
                                "tool_calls": [
                                    {
                                        "id": "c1",
                                        "type": "function",
                                        "function": {"name": "list_projects", "arguments": "{}"},
                                    }
                                ],
                            }
                        }
                    ]
                },
            )
        tool_msgs = [m for m in body["messages"] if m.get("role") == "tool"]
        payload = json.loads(tool_msgs[0]["content"])
        assert any(p["name"] == "MCP Wire Project" for p in payload["items"])
        return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": "Found MCP Wire Project."}}]})

    monkeypatch.setattr(
        assistant_service,
        "_make_async_client",
        lambda *a, **kw: httpx.AsyncClient(transport=httpx.MockTransport(chat_handler)),
    )
    resp = client.post("/api/mc/assistant/chat", json={"message": "List projects"}, headers=auth(token))
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["reply"] == "Found MCP Wire Project."
    assert data["actions"][0]["tool"] == "list_projects"
    assert data["actions"][0]["status"] == "ok"


def test_models_endpoint_returns_chat_models_filters_embeddings_and_does_not_save_token(client, monkeypatch):
    token = setup_admin(client)["token"]

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("authorization") == f"Bearer {SAMPLE_TOKEN}"
        return httpx.Response(
            200,
            json={
                "data": [
                    {"id": "flightplan/gpt-oss-120b"},
                    {"id": "deepseek/deepseek-v4.1-flash-1214"},
                    {"id": "text-embedding-3-large"},
                ]
            },
        )

    _mock_models_transport(monkeypatch, handler)
    resp = client.post(
        "/api/mc/assistant/models",
        json={"mode": "flightplan_token", "token": SAMPLE_TOKEN},
        headers=auth(token),
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["models"][0] == "deepseek/deepseek-v4.1-flash-1214"
    assert data["models"] == ["deepseek/deepseek-v4.1-flash-1214", "flightplan/gpt-oss-120b"]
    assert "text-embedding-3-large" not in data["models"]
    assert SAMPLE_TOKEN not in resp.text

    db = SessionLocal()
    try:
        assert db.query(AssistantConnection).count() == 0, "model-list preview must not persist token"
    finally:
        db.close()


def test_models_endpoint_byok_loads_for_typed_token_and_rejects_bad_token_without_leak(client, monkeypatch):
    token = setup_admin(client)["token"]

    def ok_handler(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == "http://127.0.0.1:11434/v1/models"
        return httpx.Response(200, json={"data": [{"id": "qwen-local-32b"}, {"id": "llama-local-8b"}]})

    _mock_models_transport(monkeypatch, ok_handler)
    resp = client.post(
        "/api/mc/assistant/models",
        json={"mode": "byok", "provider": "custom", "base_url": "http://127.0.0.1:11434/v1", "token": SAMPLE_TOKEN},
        headers=auth(token),
    )
    assert resp.status_code == 200
    assert resp.json()["models"] == ["llama-local-8b", "qwen-local-32b"]

    def bad_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, text=f"invalid token {SAMPLE_TOKEN}")

    _mock_models_transport(monkeypatch, bad_handler)
    bad = client.post(
        "/api/mc/assistant/models",
        json={"mode": "byok", "provider": "custom", "base_url": "http://127.0.0.1:11434/v1", "token": SAMPLE_TOKEN},
        headers=auth(token),
    )
    assert bad.status_code == 400
    assert SAMPLE_TOKEN not in bad.text
