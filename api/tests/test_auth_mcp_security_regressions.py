"""Regression tests for AUTH-MCP backend security audit findings (001-013)."""

from __future__ import annotations

import asyncio
import json
import socket
import threading
from concurrent.futures import ThreadPoolExecutor

import httpx
import pytest
from fastapi import HTTPException
from starlette.requests import Request as StarletteRequest

from app import assistant_service, models
from app.database import SessionLocal
from app.deps import Principal
from app.routers import auth as auth_router
from app.routers import events as events_router
from app.security_middleware import RATE_LIMITER, RATE_RULES

from tests.helpers import (
    ADMIN_EMAIL,
    ADMIN_PASSWORD,
    auth,
    create_agent,
    create_project,
    create_task,
    issue_token,
    setup_admin,
)

CHAT_URL = "/api/mc/assistant/chat"
MODELS_URL = "/api/mc/assistant/models"
SETTINGS_URL = "/api/mc/assistant/settings"


# ---------------------------------------------------------------------------
# AUTH-MCP-001: atomic first-run setup
# ---------------------------------------------------------------------------


def test_concurrent_first_run_setup_creates_exactly_one_admin(client, monkeypatch):
    monkeypatch.setitem(RATE_RULES, "/api/auth/setup", (100, 3600))
    barrier = threading.Barrier(8)

    def attempt(i: int) -> int:
        barrier.wait(timeout=10)
        resp = client.post(
            "/api/auth/setup",
            json={
                "email": f"admin-{i}@example.test",
                "password": "Passw0rd!",
                "name": f"Admin {i}",
            },
        )
        return resp.status_code

    with ThreadPoolExecutor(max_workers=8) as pool:
        codes = list(pool.map(attempt, range(8)))

    assert codes.count(200) == 1, codes
    assert codes.count(409) == 7, codes
    db = SessionLocal()
    try:
        users = db.query(models.User).all()
        assert len(users) == 1
        assert users[0].role == "admin"
    finally:
        db.close()


# ---------------------------------------------------------------------------
# AUTH-MCP-010: login dummy-hash verification on unknown accounts
# ---------------------------------------------------------------------------


def test_login_unknown_email_still_runs_password_verification(client, monkeypatch):
    setup_admin(client)
    calls = []
    real_verify = auth_router.verify_password

    def spy_verify(password, stored):
        calls.append(stored)
        return real_verify(password, stored)

    monkeypatch.setattr(auth_router, "verify_password", spy_verify)
    resp = client.post(
        "/api/auth/login",
        json={"email": "nobody-registered@example.test", "password": "wrong-password"},
    )
    assert resp.status_code == 401
    assert len(calls) == 1
    assert calls[0].startswith("pbkdf2_sha256$")


# ---------------------------------------------------------------------------
# AUTH-MCP-009: failed-only login rate limiting keyed by account + peer
# ---------------------------------------------------------------------------


def test_login_rate_limit_counts_only_failures_and_isolates_accounts(client):
    setup_admin(client)
    member = client.post(
        "/api/auth/users",
        json={"email": "member-login@example.test", "password": "member-pass-12345", "name": "Member", "role": "member"},
        headers=auth(client.post("/api/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD}).json()["token"]),
    )
    assert member.status_code == 201

    # Many successful logins from one peer never exhaust a failure budget.
    for _ in range(21):
        ok = client.post(
            "/api/auth/login", json={"email": "member-login@example.test", "password": "member-pass-12345"}
        )
        assert ok.status_code == 200, ok.text

    # 20 failures against account A must not block a valid login on account B (shared proxy IP).
    RATE_LIMITER.reset()
    for _ in range(20):
        bad = client.post("/api/auth/login", json={"email": ADMIN_EMAIL, "password": "wrong-password"})
        assert bad.status_code == 401
    good_b = client.post(
        "/api/auth/login", json={"email": "member-login@example.test", "password": "member-pass-12345"}
    )
    assert good_b.status_code == 200, good_b.text

    # Repeated failures on account B still throttle account B.
    for _ in range(20):
        bad_b = client.post(
            "/api/auth/login", json={"email": "member-login@example.test", "password": "wrong-password"}
        )
        assert bad_b.status_code == 401
    throttled = client.post(
        "/api/auth/login", json={"email": "member-login@example.test", "password": "member-pass-12345"}
    )
    assert throttled.status_code == 429


# ---------------------------------------------------------------------------
# Assistant URL SSRF / path-suffix handling (AUTH-MCP-004)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "url",
    [
        "http://169.254.169.254/latest/meta-data",
        "http://169.254.169.254.nip.io/v1",
        "http://2852039166/v1",
        "http://0xa9fea9fe/v1",
        "http://[::ffff:169.254.169.254]/v1",
        "http://metadata.google.internal/v1",
        "http://0.0.0.0/v1",
        "http://224.0.0.1/v1",
        "http://127.0.0.1:11434/v1?x=",
        "http://127.0.0.1:11434/v1?foo=bar",
        "http://127.0.0.1:11434/v1#frag",
        "http://127.0.0.1:11434/v1/#frag",
        "http://[::1",
    ],
)
def test_assistant_base_url_rejects_metadata_and_query_fragment(url):
    with pytest.raises(HTTPException) as exc_info:
        assistant_service.validate_http_base_url(url)
    assert exc_info.value.status_code == 422


def test_assistant_base_url_rejects_dns_resolving_to_link_local(monkeypatch):
    real_getaddrinfo = socket.getaddrinfo

    def fake_getaddrinfo(host, port, *args, **kwargs):
        if host == "internal-collector.invalid":
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("169.254.169.254", 80))]
        return real_getaddrinfo(host, port, *args, **kwargs)

    monkeypatch.setattr(socket, "getaddrinfo", fake_getaddrinfo)
    with pytest.raises(HTTPException) as exc_info:
        assistant_service.validate_http_base_url("http://internal-collector.invalid/v1")
    assert exc_info.value.status_code == 422


def test_assistant_base_url_normalizes_dot_segments_and_appends_paths_safely(monkeypatch):
    normalized = assistant_service.validate_http_base_url("http://127.0.0.1:11434/v1/../local/v1/")
    assert ".." not in normalized
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        return httpx.Response(200, json={"data": [{"id": "local-model"}]})

    monkeypatch.setattr(
        assistant_service,
        "_make_sync_client",
        lambda *a, **kw: httpx.Client(transport=httpx.MockTransport(handler)),
    )
    models_out = assistant_service.list_models(normalized, "token-12345")
    assert models_out == ["local-model"]
    assert seen == [f"{normalized}/models"]


def test_assistant_settings_rejects_query_and_metadata_urls_without_network(client, monkeypatch):
    token = setup_admin(client)["token"]

    def forbidden(*a, **kw):
        raise AssertionError("network must not run for rejected base_url")

    monkeypatch.setattr(assistant_service, "_make_sync_client", forbidden)
    for bad in ("http://169.254.169.254/v1", "http://127.0.0.1:11434/v1?x=", "http://127.0.0.1:11434/v1#x"):
        resp = client.put(
            SETTINGS_URL,
            json={"mode": "byok", "provider": "custom", "model": "m", "token": "sample-test-token", "base_url": bad},
            headers=auth(token),
        )
        assert resp.status_code == 422, bad


# ---------------------------------------------------------------------------
# AUTH-MCP-002: stored token only used against its exact saved destination
# ---------------------------------------------------------------------------


def _save_byok_connection(client, monkeypatch, user_token: str, base_url: str, secret: str) -> list:
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        return httpx.Response(200, json={"data": [{"id": "saved-model"}]})

    monkeypatch.setattr(
        assistant_service,
        "_make_sync_client",
        lambda *a, **kw: httpx.Client(transport=httpx.MockTransport(handler)),
    )
    resp = client.put(
        SETTINGS_URL,
        json={
            "mode": "byok",
            "provider": "custom",
            "base_url": base_url,
            "model": "local-model",
            "token": secret,
        },
        headers=auth(user_token),
    )
    assert resp.status_code == 200, resp.text
    return seen


def test_models_never_forwards_stored_token_to_overridden_base_url_or_mode(client, monkeypatch):
    user_token = setup_admin(client)["token"]
    secret = "sk-pr-stored-secret-abcdef123456"
    saved_seen = _save_byok_connection(client, monkeypatch, user_token, "http://127.0.0.1:11434/v1", secret)
    assert saved_seen == ["http://127.0.0.1:11434/v1/models"]

    captured = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append((str(request.url), request.headers.get("authorization")))
        return httpx.Response(200, json={"data": [{"id": "model-x"}]})

    monkeypatch.setattr(
        assistant_service,
        "_make_sync_client",
        lambda *a, **kw: httpx.Client(transport=httpx.MockTransport(handler)),
    )

    for payload in (
        {"mode": "byok", "provider": "custom", "base_url": "http://127.0.0.1:9999/attacker"},
        {"mode": "byok", "provider": "custom", "base_url": "http://127.0.0.1:11434/v1/other"},
        {"mode": "byok", "provider": "deepseek"},
        {"mode": "flightplan_token"},
    ):
        resp = client.post(MODELS_URL, json=payload, headers=auth(user_token))
        assert resp.status_code == 400, (payload, resp.text)
    assert captured == [], "stored secret must not leave server for overridden destination"

    # Same destination (or omitted base_url) with omitted token reuses stored secret safely.
    ok_same = client.post(MODELS_URL, json={"mode": "byok"}, headers=auth(user_token))
    assert ok_same.status_code == 200, ok_same.text
    assert captured[-1] == ("http://127.0.0.1:11434/v1/models", f"Bearer {secret}")

    # Explicit token may be tested against a different URL at caller's explicit choice.
    explicit = client.post(
        MODELS_URL,
        json={
            "mode": "byok",
            "provider": "custom",
            "base_url": "http://127.0.0.1:9999/other",
            "token": "explicit-new-token-999",
        },
        headers=auth(user_token),
    )
    assert explicit.status_code == 200, explicit.text
    assert captured[-1] == ("http://127.0.0.1:9999/other/models", "Bearer explicit-new-token-999")


def test_sync_and_async_assistant_clients_are_closed(client, monkeypatch):
    sync_clients = []

    def sync_factory(*a, **kw):
        c = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"data": []})))
        sync_clients.append(c)
        return c

    monkeypatch.setattr(assistant_service, "_make_sync_client", sync_factory)
    assert assistant_service.list_models("http://127.0.0.1:11434/v1", "tok-12345678") == []
    assert sync_clients and all(c.is_closed for c in sync_clients)

    user_token = setup_admin(client)["token"]
    _save_byok_connection(client, monkeypatch, user_token, "http://127.0.0.1:11434/v1", "sk-stored-secret-123456")
    async_clients = []

    def async_factory(*a, **kw):
        c = httpx.AsyncClient(
            transport=httpx.MockTransport(
                lambda r: httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": "hi"}}]})
            )
        )
        async_clients.append(c)
        return c

    monkeypatch.setattr(assistant_service, "_make_async_client", async_factory)
    resp = client.post(CHAT_URL, json={"message": "hi"}, headers=auth(user_token))
    assert resp.status_code == 200, resp.text
    assert async_clients and all(c.is_closed for c in async_clients)


# ---------------------------------------------------------------------------
# AUTH-MCP-003: directive cross-project / membership boundaries
# ---------------------------------------------------------------------------


def test_agent_directive_cannot_cross_projects_or_target_non_member_project(client):
    admin_token = setup_admin(client)["token"]
    pa = create_project(client, admin_token, name="ProjA")
    pb = create_project(client, admin_token, name="ProjB")
    agent_a = create_agent(client, admin_token, name="AgentA", project_ids=[pa["id"]])
    agent_b = create_agent(client, admin_token, name="AgentB", project_ids=[pb["id"]])
    agent_c = create_agent(client, admin_token, name="AgentC", project_ids=[pa["id"]])
    raw_a = issue_token(client, admin_token, agent_a["id"], {"scopes": ["messages:write"]})["token"]

    for body in (
        {"agent_id": agent_b["id"], "body": "cross project inject"},
        {"agent_id": agent_b["id"], "body": "cross project inject", "project_id": pb["id"]},
        {"agent_id": agent_b["id"], "body": "wrong target project", "project_id": pa["id"]},
        {"agent_id": agent_c["id"], "body": "project not shared with target", "project_id": pb["id"]},
    ):
        r = client.post("/api/mc/directives", json=body, headers=auth(raw_a))
        assert r.status_code in (403, 404), (body, r.status_code, r.text)

    db = SessionLocal()
    try:
        assert db.query(models.Directive).count() == 0
    finally:
        db.close()

    # Shared-project peer directive with a shared project_id is allowed.
    shared = client.post(
        "/api/mc/directives",
        json={"agent_id": agent_c["id"], "body": "coordinate shared work", "project_id": pa["id"]},
        headers=auth(raw_a),
    )
    assert shared.status_code == 201, shared.text
    # Self-directive without project remains allowed (pinned contract).
    self_d = client.post(
        "/api/mc/directives", json={"agent_id": agent_a["id"], "body": "self note"}, headers=auth(raw_a)
    )
    assert self_d.status_code == 201


# ---------------------------------------------------------------------------
# AUTH-MCP-005: missing agent token scope checks
# ---------------------------------------------------------------------------


def test_zero_scope_agent_token_cannot_read_vector_or_skill_version_bodies(client):
    admin_token = setup_admin(client)["token"]
    agent = create_agent(client, admin_token, name="ScopedAgent")
    raw0 = issue_token(client, admin_token, agent["id"], {"scopes": []})["token"]

    created = client.post(
        "/api/mc/skills",
        json={"name": "assigned-skill", "description": "d", "version": "1.0.0", "body": "secret skill body"},
        headers=auth(admin_token),
    )
    assert created.status_code == 201, created.text
    vid = created.json()["id"]
    pkg_id = created.json()["package_id"]
    assert client.post(
        f"/api/mc/skills/versions/{vid}/decision", json={"decision": "publish"}, headers=auth(admin_token)
    ).status_code == 200
    assert client.post(
        f"/api/mc/skills/versions/{vid}/assign", json={"agent_id": agent["id"]}, headers=auth(admin_token)
    ).status_code in (200, 201)

    for url in (
        "/api/mc/memory/vector/status",
        "/api/mc/memory/vector/search?q=secret",
        f"/api/mc/skills/versions/{vid}",
        f"/api/mc/skills/{pkg_id}/versions/{vid}",
    ):
        resp = client.get(url, headers=auth(raw0))
        assert resp.status_code == 403, (url, resp.status_code)


def test_agent_sse_requires_messages_read_scope():
    scope = {"type": "http", "method": "GET", "path": "/api/mc/agents/a1/events", "headers": []}
    principal = Principal(kind="agent", id="a1", display_name="A1", role="agent", scopes=["messages:write"])
    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(
            events_router.agent_event_stream("a1", StarletteRequest(scope), principal=principal, db=None)
        )
    assert exc_info.value.status_code == 403


# ---------------------------------------------------------------------------
# AUTH-MCP-006: canonical assistant update_task policy
# ---------------------------------------------------------------------------


def _user_principal(client, token: str) -> Principal:
    me = client.get("/api/auth/me", headers=auth(token)).json()["user"]
    return Principal(kind="user", id=me["id"], display_name=me["name"], role=me["role"], user=None)


def test_canonical_update_task_enforces_status_and_field_policy(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    task = create_task(client, token, project["id"], title="Keep me", description="original description")
    agent_b = create_agent(client, token, name="OtherAgent")
    principal = _user_principal(client, token)

    async def run_tool(name, args):
        db = SessionLocal()
        try:
            return await assistant_service._execute_local_tool(None, name, args, db=db, principal=principal)
        finally:
            db.close()

    for bad_args in (
        {"task_id": task["id"], "status": "cancelled"},
        {"task_id": task["id"], "status": "failed"},
        {"task_id": task["id"], "status": "in_progress", "description": "changed by model"},
        {"task_id": task["id"], "assignee_agent_id": agent_b["id"]},
        {"task_id": task["id"], "result": "overwritten"},
    ):
        _, _, st = asyncio.run(run_tool("update_task", bad_args))
        assert st == "error", (bad_args, st)

    # Also exercised through canonical update_task name (not only legacy alias).
    for canonical_args in (
        {"task_id": task["id"], "status": "cancelled", "description": "changed by model"},
    ):
        _, _, canonical_st = asyncio.run(run_tool("update_task", canonical_args))
        assert canonical_st == "error"

    refreshed = client.get(f"/api/mc/tasks/{task['id']}", headers=auth(token)).json()
    assert refreshed["status"] == "queued"
    assert refreshed["description"] == "original description"
    assert refreshed["assignee_agent_id"] is None

    _, _, ok_st = asyncio.run(run_tool("update_task", {"task_id": task["id"], "status": "in_progress"}))
    assert ok_st == "ok"
    assert client.get(f"/api/mc/tasks/{task['id']}", headers=auth(token)).json()["status"] == "in_progress"

    # Assistant cannot attach arbitrary agents to a newly created project.
    _, _, proj_st = asyncio.run(
        run_tool("create_project", {"name": "AssistantAttachedProject", "agent_ids": [agent_b["id"]]})
    )
    assert proj_st == "error"
    projects = client.get("/api/mc/projects", headers=auth(token)).json()["items"]
    assert all(p["name"] != "AssistantAttachedProject" for p in projects)


# ---------------------------------------------------------------------------
# AUTH-MCP-008: assistant chat body/history/fan-out/rate bounds
# ---------------------------------------------------------------------------


def test_chat_canonical_update_task_cancel_blocked_end_to_end(client, monkeypatch):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    task = create_task(client, token, project["id"], title="Do not cancel", description="keep original")
    rounds = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        rounds["n"] += 1
        if rounds["n"] == 1:
            tc = [
                {
                    "id": "canon-1",
                    "type": "function",
                    "function": {
                        "name": "update_task",
                        "arguments": json.dumps(
                            {"task_id": task["id"], "status": "cancelled", "description": "pwned by prompt"}
                        ),
                    },
                }
            ]
            return httpx.Response(
                200, json={"choices": [{"message": {"role": "assistant", "content": None, "tool_calls": tc}}]}
            )
        return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": "Could not cancel."}}]})

    _configure_assistant_for_mock_llm(client, monkeypatch, token, handler)
    resp = client.post(CHAT_URL, json={"message": "Summarize my tasks"}, headers=auth(token))
    assert resp.status_code == 200, resp.text
    assert resp.json()["actions"][0]["status"] == "error"
    refreshed = client.get(f"/api/mc/tasks/{task['id']}", headers=auth(token)).json()
    assert refreshed["status"] == task["status"]
    assert refreshed["description"] == "keep original"


def _configure_assistant_for_mock_llm(client, monkeypatch, token: str, handler) -> None:
    monkeypatch.setattr(
        assistant_service,
        "_make_sync_client",
        lambda *a, **kw: httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"data": []}))),
    )
    r = client.put(
        SETTINGS_URL,
        json={"mode": "flightplan_token", "token": "sk-pr-assistant-test-token-123"},
        headers=auth(token),
    )
    assert r.status_code == 200, r.text
    monkeypatch.setattr(
        assistant_service,
        "_make_async_client",
        lambda *a, **kw: httpx.AsyncClient(transport=httpx.MockTransport(handler)),
    )


def test_chat_history_item_length_and_body_size_and_rate_limit(client):
    token = setup_admin(client)["token"]
    long_item = client.post(
        CHAT_URL,
        json={"message": "hi", "history": [{"role": "user", "content": "x" * 4001}]},
        headers=auth(token),
    )
    assert long_item.status_code == 422

    oversized = client.post(
        CHAT_URL,
        content=b"x" * (300 * 1024),
        headers={**auth(token), "Content-Type": "application/json"},
    )
    assert oversized.status_code == 413

    # Rate limit kicks in deterministically even before model calls (unconfigured 409s count).
    codes = [client.post(CHAT_URL, json={"message": "hi"}, headers=auth(token)).status_code for _ in range(31)]
    assert 429 in codes, codes


def test_chat_tool_calls_per_round_capped(client, monkeypatch):
    token = setup_admin(client)["token"]
    project = create_project(client, token, name="FanOutProj")
    rounds = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        rounds["n"] += 1
        if rounds["n"] == 1:
            calls = [
                {
                    "id": f"c{i}",
                    "type": "function",
                    "function": {
                        "name": "create_task",
                        "arguments": json.dumps({"project_id": project["id"], "title": f"Fan task {i}"}),
                    },
                }
                for i in range(50)
            ]
            return httpx.Response(
                200, json={"choices": [{"message": {"role": "assistant", "content": None, "tool_calls": calls}}]}
            )
        return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": "done"}}]})

    _configure_assistant_for_mock_llm(client, monkeypatch, token, handler)
    resp = client.post(CHAT_URL, json={"message": "make tasks"}, headers=auth(token))
    assert resp.status_code == 200, resp.text
    tasks = client.get(f"/api/mc/tasks?project_id={project['id']}", headers=auth(token)).json()
    assert 0 < tasks["total"] <= assistant_service.MAX_TOOL_CALLS_PER_ROUND


# ---------------------------------------------------------------------------
# AUTH-MCP-011: requested_by bound to principal identity
# ---------------------------------------------------------------------------


def test_approval_requested_by_cannot_be_spoofed_rest_or_mcp(client):
    admin = setup_admin(client)
    admin_token = admin["token"]
    project = create_project(client, admin_token)
    agent = create_agent(client, admin_token, name="HonestAgent", project_ids=[project["id"]])
    raw = issue_token(client, admin_token, agent["id"], {"scopes": ["approvals:request"]})["token"]

    r = client.post(
        "/api/mc/approvals",
        json={"title": "Agent REST approval", "project_id": project["id"], "requested_by": "admin@example.com (CEO)"},
        headers=auth(raw),
    )
    assert r.status_code == 201, r.text
    assert r.json()["requested_by"] == "HonestAgent"

    mcp_body = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {
            "name": "request_approval",
            "arguments": {
                "title": "Agent MCP approval",
                "project_id": project["id"],
                "requested_by": "admin@example.com (CEO)",
            },
        },
    }
    m = client.post("/api/mc/mcp", json=mcp_body, headers=auth(raw)).json()["result"]
    assert m["isError"] is False, m
    payload = json.loads(m["content"][0]["text"])
    assert payload["requested_by"] == "HonestAgent"

    hr = client.post(
        "/api/mc/approvals",
        json={"title": "Human approval", "project_id": project["id"], "requested_by": "Other Person"},
        headers=auth(admin_token),
    )
    assert hr.status_code == 201
    assert hr.json()["requested_by"] != "Other Person"


# ---------------------------------------------------------------------------
# AUTH-MCP-012: MCP list_messages foreign project non-disclosure
# ---------------------------------------------------------------------------


def test_mcp_list_messages_hides_foreign_project_existence(client):
    admin_token = setup_admin(client)["token"]
    pa = create_project(client, admin_token, name="VisibleProj")
    pb = create_project(client, admin_token, name="HiddenProj")
    agent = create_agent(client, admin_token, name="MsgReader", project_ids=[pa["id"]])
    raw = issue_token(client, admin_token, agent["id"], {"scopes": ["messages:read"]})["token"]

    def list_msgs(pid):
        body = {
            "jsonrpc": "2.0",
            "id": 7,
            "method": "tools/call",
            "params": {"name": "list_messages", "arguments": {"project_id": pid}},
        }
        return client.post("/api/mc/mcp", json=body, headers=auth(raw)).json()["result"]

    assert list_msgs(pa["id"])["isError"] is False
    assert list_msgs(pb["id"])["isError"] is True
    assert list_msgs("no-such-project-uuid")["isError"] is True


# ---------------------------------------------------------------------------
# AUTH-MCP-013: assistant audit attribution
# ---------------------------------------------------------------------------


def test_assistant_tool_mutations_and_chat_turn_have_distinct_audit_metadata(client, monkeypatch):
    token = setup_admin(client)["token"]
    project = create_project(client, token, name="AuditProj")
    rounds = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        rounds["n"] += 1
        if rounds["n"] == 1:
            tc = [
                {
                    "id": "audit-call-1",
                    "type": "function",
                    "function": {
                        "name": "create_task",
                        "arguments": json.dumps({"project_id": project["id"], "title": "AssistantAuditTask"}),
                    },
                }
            ]
            return httpx.Response(
                200, json={"choices": [{"message": {"role": "assistant", "content": None, "tool_calls": tc}}]}
            )
        return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": "Created one task."}}]})

    _configure_assistant_for_mock_llm(client, monkeypatch, token, handler)
    resp = client.post(
        CHAT_URL, json={"message": "Create AssistantAuditTask please", "conversation_id": "conv-audit-1"}, headers=auth(token)
    )
    assert resp.status_code == 200, resp.text

    db = SessionLocal()
    try:
        audits = db.query(models.AuditEvent).all()
        via_assistant = [a for a in audits if isinstance(a.event_metadata, dict) and a.event_metadata.get("via") == "assistant_chat"]
        assert via_assistant, [(a.action, a.event_metadata) for a in audits]
        assert any(
            a.event_metadata.get("model") and a.event_metadata.get("tool") for a in via_assistant if a.action != "assistant.chat"
        )
        assert any(a.action.startswith("assistant.chat") for a in via_assistant)
        serialized = json.dumps([{"s": a.summary, "m": a.event_metadata} for a in via_assistant])
        assert "Create AssistantAuditTask please" not in serialized
        assert "sk-pr-assistant-test-token-123" not in serialized
    finally:
        db.close()
