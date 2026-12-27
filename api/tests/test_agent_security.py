"""Agent scope, project visibility, directed messaging, and delegation security."""

from __future__ import annotations

import json

from tests.helpers import (
    auth,
    create_agent,
    create_approval,
    create_project,
    create_task,
    issue_token,
    mcp_call,
    post_message,
    setup_admin,
)

READ_WRITE = ["tasks:read", "tasks:write", "messages:read", "messages:write"]


def _agent(client, admin_token, name, *, role="worker", projects=(), scopes=None):
    agent = create_agent(
        client,
        admin_token,
        name=name,
        role=role,
        project_ids=[project["id"] if isinstance(project, dict) else project for project in projects],
    )
    token = issue_token(client, admin_token, agent["id"], {"scopes": scopes or READ_WRITE})["token"]
    return agent, token


def _tool(client, token, name, arguments=None):
    response = mcp_call(client, token, "tools/call", {"name": name, "arguments": arguments or {}})
    assert "error" not in response
    return response.json()["result"] if hasattr(response, "json") else response["result"]


def test_directed_agent_messaging_and_send_authorization(client):
    admin = setup_admin(client)["token"]
    shared = create_project(client, admin, name="Shared")
    other = create_project(client, admin, name="Other")
    sender, sender_token = _agent(client, admin, "Sender", projects=[shared])
    recipient, _ = _agent(client, admin, "Recipient", projects=[shared, other])
    unrelated, _ = _agent(client, admin, "Unrelated", projects=[other])

    direct = client.post(
        "/api/mc/messages",
        json={"body": "direct hello", "agent_id": recipient["id"]},
        headers=auth(sender_token),
    )
    assert direct.status_code == 201
    assert direct.json()["sender_type"] == "agent"
    assert direct.json()["sender_id"] == sender["id"]
    assert direct.json()["agent_id"] == recipient["id"]

    in_shared = client.post(
        "/api/mc/messages",
        json={"body": "routed", "project_id": shared["id"], "agent_id": recipient["id"]},
        headers=auth(sender_token),
    )
    assert in_shared.status_code == 201
    denied_recipient = client.post(
        "/api/mc/messages",
        json={"body": "no relation", "agent_id": unrelated["id"]},
        headers=auth(sender_token),
    )
    assert denied_recipient.status_code == 403
    denied_project = client.post(
        "/api/mc/messages",
        json={"body": "wrong project", "project_id": other["id"], "agent_id": recipient["id"]},
        headers=auth(sender_token),
    )
    assert denied_project.status_code == 403

    assert client.post(
        "/api/mc/messages", json={"body": "broadcast", "project_id": shared["id"]}, headers=auth(sender_token)
    ).status_code == 201
    assert client.post(
        "/api/mc/messages", json={"body": "denied", "project_id": other["id"]}, headers=auth(sender_token)
    ).status_code == 403
    assert client.post(
        "/api/mc/messages", json={"body": "global", }, headers=auth(sender_token)
    ).status_code == 403

    _, read_only = _agent(client, admin, "Read only", projects=[shared], scopes=["messages:read"])
    denied_scope = client.post(
        "/api/mc/messages", json={"body": "no write", "project_id": shared["id"]}, headers=auth(read_only)
    )
    assert denied_scope.status_code == 403
    assert client.post(
        "/api/mc/messages", json={"body": "x" * 4001}, headers=auth(admin)
    ).status_code == 422
    assert client.get("/api/mc/messages", headers=auth(admin)).json()["total"] == 3


def test_rest_project_agent_task_visibility_and_scope_denial(client):
    admin = setup_admin(client)["token"]
    member_project = create_project(client, admin, name="Member")
    foreign_project = create_project(client, admin, name="Foreign")
    agent, token = _agent(client, admin, "Member agent", projects=[member_project])
    peer, _ = _agent(client, admin, "Peer", projects=[member_project])
    outsider, _ = _agent(client, admin, "Outsider", projects=[foreign_project])
    visible_task = create_task(client, admin, member_project["id"], title="Member task")
    assigned_foreign = create_task(
        client, admin, foreign_project["id"], title="Assigned foreign", assignee_agent_id=agent["id"]
    )
    hidden_foreign = create_task(client, admin, foreign_project["id"], title="Hidden foreign")

    projects = client.get("/api/mc/projects", headers=auth(token)).json()
    assert [item["id"] for item in projects["items"]] == [member_project["id"]]
    assert client.get(f"/api/mc/projects/{foreign_project['id']}", headers=auth(token)).status_code == 404
    agents = client.get("/api/mc/agents", headers=auth(token)).json()
    assert {item["id"] for item in agents["items"]} == {agent["id"], peer["id"]}
    assert all(set(item["project_ids"]) <= {member_project["id"]} for item in agents["items"])
    assert client.get(f"/api/mc/agents/{outsider['id']}", headers=auth(token)).status_code == 404
    assert client.get(f"/api/mc/agents/{agent['id']}", headers=auth(token)).status_code == 200

    tasks = client.get("/api/mc/tasks", headers=auth(token)).json()
    assert {item["id"] for item in tasks["items"]} == {visible_task["id"], assigned_foreign["id"]}
    assert client.get(f"/api/mc/tasks/{hidden_foreign['id']}", headers=auth(token)).status_code == 404
    filtered = client.get(
        f"/api/mc/tasks?project_id={foreign_project['id']}&status=done", headers=auth(token)
    ).json()
    assert filtered == {"items": [], "total": 0}
    assigned_filter = client.get(
        f"/api/mc/tasks?project_id={foreign_project['id']}&assignee_agent_id={agent['id']}", headers=auth(token)
    ).json()
    assert [item["id"] for item in assigned_filter["items"]] == [assigned_foreign["id"]]

    _, no_task_scope = _agent(client, admin, "No task read", projects=[member_project], scopes=["messages:read"])
    for path in (
        "/api/mc/projects",
        "/api/mc/agents",
        "/api/mc/tasks",
        f"/api/mc/tasks/{visible_task['id']}",
    ):
        assert client.get(path, headers=auth(no_task_scope)).status_code == 403


def test_rest_message_visibility_filters_and_task_messages(client):
    admin = setup_admin(client)["token"]
    member_project = create_project(client, admin, name="Chat member")
    foreign_project = create_project(client, admin, name="Chat foreign")
    agent, token = _agent(client, admin, "Chat agent", projects=[member_project])
    peer, _ = _agent(client, admin, "Chat peer", projects=[member_project])
    assigned = create_task(client, admin, foreign_project["id"], title="Assigned", assignee_agent_id=agent["id"])
    hidden_task = create_task(client, admin, foreign_project["id"], title="Hidden")
    expected = [
        post_message(client, admin, "member broadcast", project_id=member_project["id"]),
        post_message(client, admin, "assigned broadcast", task_id=assigned["id"]),
        post_message(client, admin, "direct to me", project_id=foreign_project["id"], agent_id=agent["id"]),
    ]
    post_message(client, admin, "foreign broadcast", project_id=foreign_project["id"])
    post_message(client, admin, "hidden task broadcast", task_id=hidden_task["id"])
    post_message(client, admin, "global broadcast")
    post_message(client, admin, "direct to peer", agent_id=peer["id"])
    sent = client.post(
        "/api/mc/messages", json={"body": "sent direct", "agent_id": peer["id"]}, headers=auth(token)
    )
    assert sent.status_code == 201
    expected.append(sent.json())

    listed = client.get("/api/mc/messages?limit=100", headers=auth(token))
    assert listed.status_code == 200
    assert {item["id"] for item in listed.json()["items"]} == {item["id"] for item in expected}
    foreign = client.get(f"/api/mc/messages?project_id={foreign_project['id']}", headers=auth(token)).json()
    assert {item["body"] for item in foreign["items"]} == {"assigned broadcast", "direct to me"}
    task_messages = client.get(f"/api/mc/tasks/{assigned['id']}/messages", headers=auth(token)).json()
    assert [item["body"] for item in task_messages["items"]] == ["assigned broadcast"]
    assert client.get(f"/api/mc/tasks/{hidden_task['id']}/messages", headers=auth(token)).status_code == 404

    _, no_message_scope = _agent(client, admin, "No message read", projects=[member_project], scopes=["tasks:read"])
    assert client.get("/api/mc/messages", headers=auth(no_message_scope)).status_code == 403
    assert client.get(f"/api/mc/tasks/{assigned['id']}/messages", headers=auth(no_message_scope)).status_code == 403

    mcp_all = _tool(client, token, "list_messages", {"limit": 100})["structuredContent"]
    assert {item["id"] for item in mcp_all["items"]} == {item["id"] for item in expected}
    # Foreign project UUID filters are non-disclosing on MCP (same error as nonexistent UUIDs),
    # while unfiltered list_messages above still returns messages visible via assigned tasks.
    assert _tool(client, token, "list_messages", {"project_id": foreign_project["id"]})["isError"] is True
    assert _tool(client, token, "list_messages", {"task_id": hidden_task["id"]})["isError"] is True
    hidden_message = client.get("/api/mc/messages", headers=auth(admin)).json()["items"]
    foreign_only = next(item for item in hidden_message if item["body"] == "foreign broadcast")
    assert client.get(f"/api/mc/messages/{foreign_only['id']}", headers=auth(token)).status_code == 404


def test_worker_manager_task_mutation_and_delegation_rules(client):
    admin = setup_admin(client)["token"]
    project = create_project(client, admin, name="Managed")
    foreign = create_project(client, admin, name="Unmanaged")
    worker, worker_token = _agent(client, admin, "Worker", projects=[project])
    manager, manager_token = _agent(client, admin, "Manager", role="manager", projects=[project])
    outsider, _ = _agent(client, admin, "Outside assignee", projects=[foreign])
    own = create_task(client, admin, project["id"], title="Own", assignee_agent_id=worker["id"])
    other = create_task(client, admin, project["id"], title="Other")

    updated = client.patch(
        f"/api/mc/tasks/{own['id']}", json={"status": "in_progress", "result": "working"}, headers=auth(worker_token)
    )
    assert updated.status_code == 200
    for payload in ({"title": "worker rename"}, {"assignee_agent_id": manager["id"]}, {"description": "no"}):
        denied = client.patch(f"/api/mc/tasks/{own['id']}", json=payload, headers=auth(worker_token))
        assert denied.status_code == 403
    assert client.patch(
        f"/api/mc/tasks/{other['id']}", json={"status": "done"}, headers=auth(worker_token)
    ).status_code == 404

    managed = client.patch(
        f"/api/mc/tasks/{other['id']}",
        json={"title": "Manager rename", "assignee_agent_id": worker["id"]},
        headers=auth(manager_token),
    )
    assert managed.status_code == 200
    assert client.patch(
        f"/api/mc/tasks/{other['id']}", json={"assignee_agent_id": outsider["id"]}, headers=auth(manager_token)
    ).status_code == 403

    worker_delegate = _tool(client, worker_token, "delegate_task", {
        "project_id": project["id"], "title": "Worker denied", "assignee_agent_id": worker["id"]
    })
    assert worker_delegate["isError"] is True
    manager_delegate = _tool(client, manager_token, "delegate_task", {
        "project_id": project["id"], "title": "Manager allowed", "assignee_agent_id": worker["id"]
    })
    assert manager_delegate["isError"] is False
    foreign_delegate = _tool(client, manager_token, "delegate_task", {
        "project_id": foreign["id"], "title": "Foreign denied", "assignee_agent_id": outsider["id"]
    })
    assert foreign_delegate["isError"] is True
    assert client.get(f"/api/mc/tasks/{own['id']}", headers=auth(admin)).json()["title"] == "Own"


def test_agent_approval_visibility_creation_and_scopes(client):
    admin = setup_admin(client)["token"]
    project = create_project(client, admin, name="Approval project")
    foreign = create_project(client, admin, name="Approval foreign")
    agent, token = _agent(client, admin, "Approver", projects=[project], scopes=["tasks:read", "approvals:request"])
    assigned = create_task(client, admin, foreign["id"], title="Assigned approval", assignee_agent_id=agent["id"])
    visible_project = create_approval(client, admin, title="Project approval", project_id=project["id"])
    visible_task = create_approval(client, admin, title="Task approval", task_id=assigned["id"])
    hidden = create_approval(client, admin, title="Hidden approval", project_id=foreign["id"])

    listed = client.get("/api/mc/approvals", headers=auth(token)).json()
    assert {item["id"] for item in listed["items"]} == {visible_project["id"], visible_task["id"]}
    assert client.get(f"/api/mc/approvals/{hidden['id']}", headers=auth(token)).status_code == 404
    created = client.post(
        "/api/mc/approvals", json={"title": "Agent approval", "project_id": project["id"]}, headers=auth(token)
    )
    assert created.status_code == 201
    assert client.post(
        "/api/mc/approvals", json={"title": "No access", "project_id": foreign["id"]}, headers=auth(token)
    ).status_code == 403
    assert client.post("/api/mc/approvals", json={"title": "Global"}, headers=auth(token)).status_code == 403

    _, no_scope = _agent(client, admin, "No approval scope", projects=[project], scopes=["tasks:read"])
    assert client.post(
        "/api/mc/approvals", json={"title": "Denied", "project_id": project["id"]}, headers=auth(no_scope)
    ).status_code == 403
    _, no_read = _agent(client, admin, "No approval read", projects=[project], scopes=["approvals:request"])
    assert client.get("/api/mc/approvals", headers=auth(no_read)).status_code == 403


def test_mcp_catalog_and_results_are_scope_and_project_filtered(client):
    admin = setup_admin(client)["token"]
    project = create_project(client, admin, name="MCP member")
    foreign = create_project(client, admin, name="MCP foreign")
    worker, worker_token = _agent(
        client, admin, "MCP worker", projects=[project], scopes=["tasks:read", "tasks:write"]
    )
    coordinator, coordinator_token = _agent(
        client, admin, "MCP coordinator", role="CoOrDiNaToR", projects=[project], scopes=["tasks:read"]
    )
    outsider, _ = _agent(client, admin, "MCP outsider", projects=[foreign])
    visible = create_task(client, admin, project["id"], title="Visible")
    hidden = create_task(client, admin, foreign["id"], title="Hidden")
    create_approval(client, admin, title="Visible approval", project_id=project["id"])
    create_approval(client, admin, title="Hidden approval", project_id=foreign["id"])

    expected_worker = {"list_projects", "get_overview", "list_agents", "list_tasks", "get_task", "update_task"}
    listed = mcp_call(client, worker_token, "tools/list")["result"]["tools"]
    assert {item["name"] for item in listed} == expected_worker
    info = client.get("/api/mc/mcp/info", headers=auth(worker_token)).json()
    assert {item["name"] for item in info["tools"]} == expected_worker
    coordinator_tools = mcp_call(client, coordinator_token, "tools/list")["result"]["tools"]
    assert {item["name"] for item in coordinator_tools} == (expected_worker - {"update_task"}) | {"coordinator_overview"}

    projects = _tool(client, worker_token, "list_projects")["structuredContent"]
    assert [item["id"] for item in projects["items"]] == [project["id"]]
    tasks = _tool(client, worker_token, "list_tasks", {"project_id": foreign["id"]})
    assert tasks["isError"] is True
    assert _tool(client, worker_token, "get_task", {"task_id": hidden["id"]})["isError"] is True
    visible_tasks = _tool(client, worker_token, "list_tasks")["structuredContent"]
    assert [item["id"] for item in visible_tasks["items"]] == [visible["id"]]
    agents = _tool(client, worker_token, "list_agents")["structuredContent"]
    assert outsider["id"] not in {item["id"] for item in agents["items"]}
    hidden_write = _tool(client, worker_token, "create_task", {"project_id": project["id"], "title": "Denied"})
    assert hidden_write["isError"] is True

    overview = _tool(client, coordinator_token, "coordinator_overview")["structuredContent"]
    assert overview["overview"]["projects"] == 1
    assert overview["overview"]["tasks_open"] == 1
    assert overview["overview"]["approvals_pending"] == 1
    assert [item["title"] for item in overview["pending_approvals"]] == ["Visible approval"]
    assert outsider["id"] not in json.dumps(overview)
    assert hidden["id"] not in json.dumps(overview)
