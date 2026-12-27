"""Tests for lead cross-slice MCP tools bridging dispatch and knowledge."""

from __future__ import annotations

from tests.helpers import auth, create_agent, create_project, issue_token, mcp_call, setup_admin


def _ok(client, token, name, args=None):
    r = mcp_call(client, token, "tools/call", {"name": name, "arguments": args or {}})
    assert "error" not in r, r
    res = r["result"]
    assert res["isError"] is False, res
    return res["structuredContent"]


def _fail(client, token, name, args=None):
    r = mcp_call(client, token, "tools/call", {"name": name, "arguments": args or {}})
    assert "error" not in r, r
    return r["result"]


def test_mcp_tool_catalog_and_cross_slice_tools(client):
    from app.routers.mcp import TOOLS
    assert len(TOOLS) == 27, len(TOOLS)
    admin_tok = setup_admin(client)["token"]
    tools = mcp_call(client, admin_tok, "tools/list")["result"]["tools"]
    names = {t["name"] for t in tools}
    assert "claim_next_task" in names and "search_knowledge" in names
    assert len(names) == len(tools) == 27


def test_claim_next_task_mcp_priority_and_scope(client):
    admin_tok = setup_admin(client)["token"]
    p1 = create_project(client, admin_tok, name="MCP Claim P1")
    p2 = create_project(client, admin_tok, name="MCP Claim P2")
    ag = create_agent(client, admin_tok, name="claimer", role="worker", scopes=["tasks:read", "tasks:write"], project_ids=[p1["id"]])
    tok = issue_token(client, admin_tok, ag["id"], {"label": "mcp-c", "scopes": ["tasks:read", "tasks:write"]})["token"]

    client.post("/api/mc/tasks", json={"project_id": p1["id"], "title": "Low task", "priority": "low"}, headers=auth(admin_tok))
    client.post("/api/mc/tasks", json={"project_id": p2["id"], "title": "Urgent P2 hidden", "priority": "urgent"}, headers=auth(admin_tok))
    up = client.post("/api/mc/tasks", json={"project_id": p1["id"], "title": "Urgent P1", "priority": "urgent"}, headers=auth(admin_tok)).json()

    claimed = _ok(client, tok, "claim_next_task", {})
    assert claimed["id"] == up["id"] and claimed["assignee_agent_id"] == ag["id"]
    claimed2 = _ok(client, tok, "claim_next_task", {})
    assert claimed2["title"] == "Low task"
    err = _fail(client, tok, "claim_next_task", {})
    assert err["isError"] is True


def test_search_knowledge_mcp_scoped_for_agents(client):
    admin_tok = setup_admin(client)["token"]
    p1 = create_project(client, admin_tok, name="K P1")
    p2 = create_project(client, admin_tok, name="K P2")
    r1 = client.post("/api/mc/knowledge", json={"project_id": p1["id"], "title": "Alpha Runbook", "body_markdown": "zebraflight deployment steps"}, headers=auth(admin_tok))
    assert r1.status_code == 201, r1.text
    client.post("/api/mc/knowledge", json={"project_id": p2["id"], "title": "Secret Beta", "body_markdown": "zebraflight secret p2"}, headers=auth(admin_tok))

    found_admin = _ok(client, admin_tok, "search_knowledge", {"query": "zebraflight"})
    assert found_admin["total"] >= 2

    ag = create_agent(client, admin_tok, name="kb-agent", role="worker", scopes=["tasks:read", "tasks:write"], project_ids=[p1["id"]])
    tok = issue_token(client, admin_tok, ag["id"], {"label": "mcp-kb", "scopes": ["tasks:read"]})["token"]
    found_agent = _ok(client, tok, "search_knowledge", {"query": "zebraflight"})
    assert found_agent["total"] == 1 and "Alpha Runbook" in str(found_agent["items"][0]["title"])
    err = _fail(client, tok, "search_knowledge", {"query": "zebraflight", "project_id": p2["id"]})
    assert err["isError"] is True
