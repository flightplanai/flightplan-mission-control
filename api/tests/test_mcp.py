"""Tests for MCP info and JSON-RPC 2.0 tools endpoint."""

from __future__ import annotations

import json

from tests.helpers import (
    auth,
    create_agent,
    create_project,
    create_task,
    issue_token,
    setup_admin,
)

REQUIRED_TOOLS = {"list_projects", "create_task", "post_message", "request_approval"}


def test_mcp_info_requires_auth_and_lists_tools(client):
    assert client.get("/api/mc/mcp/info").status_code == 401
    assert client.get("/api/mc/mcp/info", headers=auth("bogus")).status_code == 401

    admin_token = setup_admin(client)["token"]
    response = client.get("/api/mc/mcp/info", headers=auth(admin_token))
    assert response.status_code == 200
    info = response.json()
    assert info["name"]
    assert info["version"]
    assert info["protocol_version"]
    assert info["capabilities"]["tools"]["listChanged"] is False
    tool_names = {tool["name"] for tool in info["tools"]}
    assert REQUIRED_TOOLS.issubset(tool_names)
    for tool in info["tools"]:
        assert tool["description"]
        assert tool["inputSchema"]["type"] == "object"


def test_mcp_initialize_tools_list_and_notification(client):
    token = setup_admin(client)["token"]

    initialized = client.post(
        "/api/mc/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2024-11-05"}},
        headers=auth(token),
    )
    assert initialized.status_code == 200
    body = initialized.json()
    assert body["jsonrpc"] == "2.0"
    assert body["id"] == 1
    assert body["result"]["protocolVersion"] == "2024-11-05"
    assert body["result"]["capabilities"]["tools"] == {"listChanged": False}
    assert body["result"]["serverInfo"]["name"]

    listed = client.post(
        "/api/mc/mcp",
        json={"jsonrpc": "2.0", "id": "abc", "method": "tools/list"},
        headers=auth(token),
    )
    assert listed.status_code == 200
    result = listed.json()["result"]
    assert listed.json()["id"] == "abc"
    names = {tool["name"] for tool in result["tools"]}
    assert REQUIRED_TOOLS.issubset(names)
    create_task_tool = next(tool for tool in result["tools"] if tool["name"] == "create_task")
    assert "project_id" in create_task_tool["inputSchema"]["properties"]
    assert set(create_task_tool["inputSchema"]["required"]) == {"project_id", "title"}

    notification = client.post(
        "/api/mc/mcp",
        json={"jsonrpc": "2.0", "method": "notifications/initialized"},
        headers=auth(token),
    )
    assert notification.status_code == 202


def test_mcp_tools_end_to_end_as_user(client):
    admin = setup_admin(client)
    token = admin["token"]
    project = create_project(client, token, name="MCP Project")

    listed = client.post(
        "/api/mc/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "list_projects", "arguments": {}}},
        headers=auth(token),
    )
    assert listed.status_code == 200
    result = listed.json()["result"]
    assert result["isError"] is False
    payload = json.loads(result["content"][0]["text"])
    assert payload["total"] == 1
    assert payload["items"][0]["id"] == project["id"]
    assert result["structuredContent"] == payload

    created = client.post(
        "/api/mc/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": "create_task",
                "arguments": {"project_id": project["id"], "title": "MCP task", "description": "via tool"},
            },
        },
        headers=auth(token),
    ).json()["result"]
    assert created["isError"] is False
    task_payload = json.loads(created["content"][0]["text"])
    assert task_payload["title"] == "MCP task"
    assert task_payload["status"] == "queued"
    assert task_payload["project_id"] == project["id"]
    assert task_payload["created_by"] == admin["user"]["id"]
    # Visible through REST.
    fetched_task = client.get(f"/api/mc/tasks/{task_payload['id']}", headers=auth(token))
    assert fetched_task.status_code == 200

    posted = client.post(
        "/api/mc/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {
                "name": "post_message",
                "arguments": {"project_id": project["id"], "task_id": task_payload["id"], "body": "MCP hello"},
            },
        },
        headers=auth(token),
    ).json()["result"]
    assert posted["isError"] is False
    message_payload = json.loads(posted["content"][0]["text"])
    assert message_payload["body"] == "MCP hello"
    assert message_payload["sender_type"] == "user"
    assert message_payload["task_id"] == task_payload["id"]

    approval = client.post(
        "/api/mc/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": {
                "name": "request_approval",
                "arguments": {"title": "MCP approval", "task_id": task_payload["id"]},
            },
        },
        headers=auth(token),
    ).json()["result"]
    assert approval["isError"] is False
    approval_payload = json.loads(approval["content"][0]["text"])
    assert approval_payload["status"] == "pending"
    assert approval_payload["project_id"] == project["id"]
    assert approval_payload["requested_by"] == admin["user"]["name"]

    assert client.get(f"/api/mc/approvals/{approval_payload['id']}", headers=auth(token)).status_code == 200
    audit = client.get("/api/mc/audit?limit=100", headers=auth(token)).json()
    actions = {item["action"] for item in audit["items"]}
    assert {"task.created", "message.created", "approval.requested"}.issubset(actions)


def test_mcp_tools_with_agent_token(client):
    admin_token = setup_admin(client)["token"]
    project = create_project(client, admin_token, name="Agent Project")
    agent = create_agent(client, admin_token, name="Scout", role="manager", project_ids=[project["id"]])
    agent_token = issue_token(
        client,
        admin_token,
        agent["id"],
        {"scopes": ["tasks:read", "tasks:write", "messages:read", "messages:write", "approvals:request"]},
    )["token"]

    info = client.get("/api/mc/mcp/info", headers=auth(agent_token))
    assert info.status_code == 200

    created = client.post(
        "/api/mc/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {
                "name": "create_task",
                "arguments": {"project_id": project["id"], "title": "Agent task", "assignee_agent_id": agent["id"]},
            },
        },
        headers=auth(agent_token),
    ).json()["result"]
    assert created["isError"] is False
    task_payload = json.loads(created["content"][0]["text"])
    assert task_payload["created_by"] == agent["id"]
    assert task_payload["assignee_agent_id"] == agent["id"]

    message_result = client.post(
        "/api/mc/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {"name": "post_message", "arguments": {"project_id": project["id"], "body": "agent says hi"}},
        },
        headers=auth(agent_token),
    ).json()["result"]
    message_payload = json.loads(message_result["content"][0]["text"])
    assert message_payload["sender_type"] == "agent"
    assert message_payload["sender_id"] == agent["id"]

    approval_result = client.post(
        "/api/mc/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {"name": "request_approval", "arguments": {"title": "Agent request", "project_id": project["id"]}},
        },
        headers=auth(agent_token),
    ).json()["result"]
    approval_payload = json.loads(approval_result["content"][0]["text"])
    assert approval_payload["requested_by"] == "Scout"

    # Audit entries attribute the MCP calls to the agent.
    events = client.get("/api/mc/audit?action=task.created", headers=auth(admin_token)).json()
    assert events["total"] == 1
    assert events["items"][0]["actor_type"] == "agent"
    assert events["items"][0]["actor_id"] == agent["id"]


def test_mcp_tool_errors_are_tool_results(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token, name="Errors")

    missing_arg = client.post(
        "/api/mc/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "create_task", "arguments": {"project_id": project["id"]}}},
        headers=auth(token),
    ).json()
    assert "error" not in missing_arg
    result = missing_arg["result"]
    assert result["isError"] is True
    assert "title" in result["content"][0]["text"].lower()

    unknown_project = client.post(
        "/api/mc/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {"name": "create_task", "arguments": {"project_id": "missing", "title": "x"}},
        },
        headers=auth(token),
    ).json()["result"]
    assert unknown_project["isError"] is True
    assert "Project not found" in unknown_project["content"][0]["text"]

    invalid_status = client.post(
        "/api/mc/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {"name": "create_task", "arguments": {"project_id": project["id"], "title": "x", "status": "bogus"}},
        },
        headers=auth(token),
    ).json()["result"]
    assert invalid_status["isError"] is True
    assert "status" in invalid_status["content"][0]["text"].lower()

    empty_message = client.post(
        "/api/mc/mcp",
        json={"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "post_message", "arguments": {"body": "  "}}},
        headers=auth(token),
    ).json()["result"]
    assert empty_message["isError"] is True

    bad_params = client.post(
        "/api/mc/mcp",
        json={"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {"name": "post_message", "arguments": "nope"}},
        headers=auth(token),
    ).json()
    assert bad_params["error"]["code"] == -32602

    # Failed tool calls must not leave partial records behind.
    assert client.get("/api/mc/tasks", headers=auth(token)).json()["total"] == 0
    assert client.get("/api/mc/messages", headers=auth(token)).json()["total"] == 0


def test_mcp_jsonrpc_protocol_errors(client):
    token = setup_admin(client)["token"]

    unknown_tool = client.post(
        "/api/mc/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "do_everything"}},
        headers=auth(token),
    )
    assert unknown_tool.status_code == 200
    assert unknown_tool.json()["error"]["code"] == -32602
    assert "Unknown tool" in unknown_tool.json()["error"]["message"]

    unknown_method = client.post(
        "/api/mc/mcp", json={"jsonrpc": "2.0", "id": 2, "method": "prompts/list"}, headers=auth(token)
    )
    assert unknown_method.status_code == 200
    assert unknown_method.json()["error"]["code"] == -32601

    missing_name = client.post(
        "/api/mc/mcp", json={"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {}}, headers=auth(token)
    )
    assert missing_name.json()["error"]["code"] == -32602

    bad_version = client.post(
        "/api/mc/mcp", json={"jsonrpc": "1.0", "id": 4, "method": "tools/list"}, headers=auth(token)
    )
    assert bad_version.json()["error"]["code"] == -32600

    batch = client.post("/api/mc/mcp", json=[{"jsonrpc": "2.0", "id": 1, "method": "tools/list"}], headers=auth(token))
    assert batch.status_code == 200
    assert batch.json()["error"]["code"] == -32600

    bad_params = client.post(
        "/api/mc/mcp",
        json={"jsonrpc": "2.0", "id": 5, "method": "tools/list", "params": "oops"},
        headers=auth(token),
    )
    assert bad_params.json()["error"]["code"] == -32602

    parse_error = client.post(
        "/api/mc/mcp",
        content="{not valid json",
        headers={**auth(token), "Content-Type": "application/json"},
    )
    assert parse_error.status_code == 200
    assert parse_error.json() == {
        "jsonrpc": "2.0",
        "id": None,
        "error": {"code": -32700, "message": "Parse error"},
    }

    # MCP still requires a bearer token.
    assert client.post("/api/mc/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}).status_code == 401
    assert (
        client.post(
            "/api/mc/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, headers=auth("nope")
        ).status_code
        == 401
    )
