"""Release coverage for panel search, notifications, export, and MCP tools."""

from __future__ import annotations

import json
from datetime import timedelta

from app import models
from app.database import SessionLocal
from app.models import utcnow
from tests.helpers import (
    auth,
    create_agent,
    create_approval,
    create_member,
    create_project,
    create_task,
    issue_token,
    mcp_call,
    post_message,
    setup_admin,
)


def test_message_out_includes_optional_agent_routing_id(client):
    admin_token = setup_admin(client)["token"]
    agent = create_agent(client, admin_token, name="Router")

    untargeted = post_message(client, admin_token, "broadcast")
    targeted = post_message(client, admin_token, "for router", agent_id=agent["id"])

    assert untargeted["agent_id"] is None
    assert targeted["agent_id"] == agent["id"]
    listed = client.get("/api/mc/messages", headers=auth(admin_token)).json()["items"]
    assert [item["agent_id"] for item in listed] == [None, agent["id"]]


def test_search_matches_all_sections_case_insensitively(client):
    admin_token = setup_admin(client)["token"]
    project = create_project(client, admin_token, name="Apollo", description="Needle in project")
    task = create_task(client, admin_token, project["id"], title="Other", description="needle in task")
    agent = create_agent(client, admin_token, name="Scout", role="NEEDLE operator")
    message = post_message(client, admin_token, "a needle in messages", project_id=project["id"])
    create_project(client, admin_token, name="Unrelated")

    response = client.get("/api/mc/search?q=%20nEeDlE%20", headers=auth(admin_token))

    assert response.status_code == 200
    body = response.json()
    assert body["query"] == "nEeDlE"
    assert [item["id"] for item in body["projects"]] == [project["id"]]
    assert [item["id"] for item in body["tasks"]] == [task["id"]]
    assert [item["id"] for item in body["agents"]] == [agent["id"]]
    assert [item["id"] for item in body["messages"]] == [message["id"]]
    assert body["messages"][0]["agent_id"] is None
    assert not ({"token", "token_hash", "password", "password_hash"} & set(body["agents"][0]))


def test_search_escapes_like_wildcards_and_caps_each_section(client):
    token = setup_admin(client)["token"]
    literal = create_project(client, token, name="Literal 100%_match")
    create_project(client, token, name="Literal 100XXmatch")

    escaped = client.get("/api/mc/search?q=100%25%5F", headers=auth(token))
    assert escaped.status_code == 200
    assert [item["id"] for item in escaped.json()["projects"]] == [literal["id"]]

    create_project(client, token, name="Common second")
    capped = client.get("/api/mc/search?q=common&limit=1", headers=auth(token))
    assert capped.status_code == 200
    # The first fixture does not match; add a second matching task/message and
    # verify the limit is applied independently to every result section.
    first_project = create_project(client, token, name="Common project")
    create_task(client, token, first_project["id"], title="Common one")
    create_task(client, token, first_project["id"], title="Common two")
    post_message(client, token, "Common one")
    post_message(client, token, "Common two")
    capped = client.get("/api/mc/search?q=common&limit=1", headers=auth(token)).json()
    assert len(capped["projects"]) == 1
    assert len(capped["tasks"]) == 1
    assert len(capped["messages"]) == 1


def test_search_validation_and_human_authentication(client):
    admin_token = setup_admin(client)["token"]
    member_token = create_member(client)["token"]
    agent = create_agent(client, admin_token)
    agent_token = issue_token(client, admin_token, agent["id"])["token"]

    assert client.get("/api/mc/search?q=hello", headers=auth(member_token)).status_code == 200
    assert client.get("/api/mc/search?q=hello").status_code == 401
    assert client.get("/api/mc/search?q=hello", headers=auth(agent_token)).status_code == 401
    assert client.get("/api/mc/search", headers=auth(admin_token)).status_code == 422
    assert client.get("/api/mc/search?q=%20%20", headers=auth(admin_token)).status_code == 422
    assert client.get("/api/mc/search?q=" + "x" * 121, headers=auth(admin_token)).status_code == 422
    assert client.get("/api/mc/search?q=x&limit=0", headers=auth(admin_token)).status_code == 422
    assert client.get("/api/mc/search?q=x&limit=51", headers=auth(admin_token)).status_code == 422

    for index in range(13):
        create_project(client, admin_token, name=f"Default cap {index}")
    default = client.get("/api/mc/search?q=default%20cap", headers=auth(admin_token)).json()
    assert len(default["projects"]) == 12


def test_notifications_derives_actionable_items_without_message_leaks(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token, name="Operations")
    approval = create_approval(client, token, title="Approve release", project_id=project["id"])
    offline = create_agent(client, token, name="Offline worker", status="offline")
    disabled = create_agent(client, token, name="Disabled worker", status="disabled")
    stale_status = create_agent(client, token, name="Stale worker", status="stale")
    create_agent(client, token, name="Idle offline", status="offline")
    stale_task = create_task(
        client, token, project["id"], title="Stale assignment", status="in_progress", assignee_agent_id=offline["id"]
    )
    create_task(client, token, project["id"], title="Offline queued", assignee_agent_id=offline["id"])
    create_task(client, token, project["id"], title="Disabled queued", assignee_agent_id=disabled["id"])
    create_task(client, token, project["id"], title="Stale agent queued", assignee_agent_id=stale_status["id"])
    create_task(client, token, project["id"], title="Fresh", status="in_progress")
    secret_body = "do-not-copy-this-private-message-body"
    post_message(client, token, secret_body, project_id=project["id"])

    db = SessionLocal()
    try:
        db.get(models.Task, stale_task["id"]).updated_at = utcnow() - timedelta(hours=25)
        db.commit()
    finally:
        db.close()

    response = client.get("/api/mc/notifications", headers=auth(token))
    assert response.status_code == 200
    body = response.json()
    assert body["total"] == len(body["items"]) == 5
    by_kind = {}
    for item in body["items"]:
        assert set(item) == {"id", "kind", "severity", "title", "body", "href", "created_at"}
        by_kind.setdefault(item["kind"], []).append(item)
    assert by_kind["approval"][0]["id"] == f"approval:{approval['id']}"
    assert by_kind["approval"][0]["severity"] == "warning"
    assert by_kind["approval"][0]["href"] == "/approvals"
    offline_items = {item["id"]: item for item in by_kind["agent_offline"]}
    assert offline_items[f"agent_offline:{offline['id']}"]["severity"] == "critical"
    assert offline_items[f"agent_offline:{offline['id']}"]["href"] == f"/agents/{offline['id']}"
    assert "2" in offline_items[f"agent_offline:{offline['id']}"]["body"]
    assert offline_items[f"agent_offline:{disabled['id']}"]["severity"] == "critical"
    assert offline_items[f"agent_offline:{stale_status['id']}"]["severity"] == "warning"
    assert by_kind["task_stale"][0]["id"] == f"task_stale:{stale_task['id']}"
    assert by_kind["task_stale"][0]["href"] == f"/projects/{project['id']}"
    assert secret_body not in response.text

    again = client.get("/api/mc/notifications", headers=auth(token)).json()
    assert [item["id"] for item in again["items"]] == [item["id"] for item in body["items"]]


def test_notifications_are_human_only_and_cap_at_100(client):
    token = setup_admin(client)["token"]
    agent = create_agent(client, token)
    agent_token = issue_token(client, token, agent["id"])["token"]
    assert client.get("/api/mc/notifications", headers=auth(agent_token)).status_code == 401
    assert client.get("/api/mc/notifications").status_code == 401

    for index in range(101):
        create_approval(client, token, title=f"Pending {index}")
    body = client.get("/api/mc/notifications", headers=auth(token)).json()
    assert len(body["items"]) == 100
    assert body["total"] == 101
    timestamps = [item["created_at"] for item in body["items"]]
    assert timestamps == sorted(timestamps, reverse=True)


def test_export_is_admin_only_and_excludes_credentials_and_private_records(client):
    admin_token = setup_admin(client)["token"]
    member_token = create_member(client)["token"]
    project = create_project(client, admin_token, name="Export project")
    agent = create_agent(client, admin_token, name="Export agent")
    issued = issue_token(client, admin_token, agent["id"])
    task = create_task(client, admin_token, project["id"], title="Export task")
    post_message(client, admin_token, "Export message", project_id=project["id"], task_id=task["id"])
    create_approval(client, admin_token, title="Export approval", project_id=project["id"])
    client.post(
        "/api/mc/usage/events",
        json={"project_id": project["id"], "agent_id": agent["id"], "requests": 2},
        headers=auth(admin_token),
    )
    secret_value = "connector-secret-must-not-be-exported"
    patched = client.patch(
        "/api/mc/settings",
        json={
            "instance_name": "Exportable",
            "features": {
                "mcp": True,
                "api_key": secret_value,
                "nested": {"password": secret_value, "safe": "shown"},
            },
        },
        headers=auth(admin_token),
    )
    assert patched.status_code == 200
    integration = client.patch(
        "/api/mc/integrations/flightplan",
        json={"base_url": "https://flightplan.example", "api_key": secret_value},
        headers=auth(admin_token),
    )
    assert integration.status_code == 200, integration.text

    assert client.get("/api/mc/export").status_code == 401
    assert client.get("/api/mc/export", headers=auth(member_token)).status_code == 403
    assert client.get("/api/mc/export", headers=auth(issued["token"])).status_code == 401

    response = client.get("/api/mc/export", headers=auth(admin_token))
    assert response.status_code == 200
    body = response.json()
    assert set(body) == {
        "format",
        "version",
        "exported_at",
        "projects",
        "agents",
        "tasks",
        "messages",
        "approvals",
        "audit_events",
        "usage_events",
        "settings",
    }
    assert body["format"] == "flightplan-oss-mission-control-export"
    assert body["version"] == 1
    assert body["exported_at"]
    assert len(body["projects"]) == len(body["agents"]) == 1
    assert len(body["tasks"]) == len(body["messages"]) == len(body["approvals"]) == 1
    assert len(body["usage_events"]) == 1
    assert "users" not in body and "integrations" not in body
    assert "token" not in body["agents"][0]
    assert "token_hash" not in body["agents"][0]
    assert body["agents"][0]["token_last_four"] == issued["token_last_four"]
    assert body["settings"]["instance_name"] == "Exportable"
    assert body["settings"]["features"] == {"mcp": True, "nested": {"safe": "shown"}}
    assert issued["token"] not in response.text
    assert secret_value not in response.text
    assert not any(item["action"] == "export.created" for item in body["audit_events"])
    audit = client.get("/api/mc/audit?action=export.created", headers=auth(admin_token)).json()
    assert audit["total"] == 1
    assert audit["items"][0]["actor_id"]


def test_export_recursively_filters_credential_variants_and_stringified_json(client):
    admin_token = setup_admin(client)["token"]
    markers = {
        "client_camel": "export-client-camel-marker-a701",
        "client_snake": "export-client-snake-marker-b812",
        "refresh_camel": "export-refresh-camel-marker-c923",
        "refresh_snake": "export-refresh-snake-marker-da34",
        "private_camel": "export-private-camel-marker-eb45",
        "private_upper": "export-private-upper-marker-fc56",
        "access_camel": "export-access-camel-marker-0d67",
        "access_snake": "export-access-snake-marker-1e78",
        "credentials": "export-credentials-marker-2f89",
        "authorization": "export-authorization-marker-3a90",
        "cookie": "export-cookie-marker-4b01",
        "connection": "export-connection-string-marker-5c12",
        "api_key": "export-api-key-marker-6d23",
        "session_token": "export-session-token-marker-7e34",
        "vault_secret": "export-vault-secret-marker-8f45",
        "password": "export-password-marker-9056",
        "json_access": "export-json-access-marker-a167",
        "json_cookie": "export-json-cookie-marker-b278",
        "json_refresh": "export-json-refresh-marker-c389",
        "json_list": "export-json-list-marker-d490",
        "compact_client": "export-compact-client-marker-e5a1",
        "compact_refresh": "export-compact-refresh-marker-f6b2",
        "compact_private": "export-compact-private-marker-07c3",
        "compact_access": "export-compact-access-marker-18d4",
        "secret_value": "export-secret-value-marker-29e5",
        "api_token_value": "export-api-token-value-marker-3af6",
        "session_cookie": "export-session-cookie-marker-4b07",
        "request_authorization": "export-request-authorization-marker-5c18",
        "set_cookie": "export-set-cookie-marker-6d29",
    }
    stringified_object = json.dumps(
        {
            "safe": "keep JSON object safe value",
            "oauth": {"accessToken": markers["json_access"], "region": "eu-test"},
            "headers": [{"Cookie": markers["json_cookie"], "X-Correlation-Id": "trace-safe"}],
        }
    )
    stringified_list = json.dumps(
        [
            {
                "payload": json.dumps({"refresh_token": markers["json_refresh"], "safe": "doubly nested safe"}),
                "position": 1,
            },
            [{"client-secret": markers["json_list"], "position": 2}],
        ]
    )
    features = {
        "instance_display_name": "Safe export setting",
        "clientSecret": markers["client_camel"],
        "oauth": {
            "client_secret": markers["client_snake"],
            "refreshToken": markers["refresh_camel"],
            "refresh_token": markers["refresh_snake"],
            "privateKey": markers["private_camel"],
            "accessToken": markers["access_camel"],
            "access_token": markers["access_snake"],
            "credentials": markers["credentials"],
            "CLIENTSECRET": markers["compact_client"],
            "refreshtoken": markers["compact_refresh"],
            "PRIVATEKEY": markers["compact_private"],
            "accesstoken": markers["compact_access"],
            "secret_value": markers["secret_value"],
            "apiTokenValue": markers["api_token_value"],
        },
        "providers": [
            {"PRIVATE_KEY": markers["private_upper"], "provider": "safe provider"},
            {
                "Authorization": markers["authorization"],
                "cookie": markers["cookie"],
                "databaseConnectionString": markers["connection"],
                "api_key": markers["api_key"],
                "sessionToken": markers["session_token"],
                "vault-secret": markers["vault_secret"],
                "password": markers["password"],
                "sessionCookie": markers["session_cookie"],
                "requestAuthorization": markers["request_authorization"],
                "setCookie": markers["set_cookie"],
            },
        ],
        "stringified_object": stringified_object,
        "stringified_list": stringified_list,
        "secretary": "business contact",
        "token_count": 7,
        "credentials_enabled": True,
        "keyboard": "safe keyboard layout",
        "primaryKey": "business-record-id",
        "publicKey": "public-identifier",
        "authorization_policy": "admin-only",
        "cookie_preferences": "essential",
        "connection_string_format": "odbc",
    }
    patched = client.patch(
        "/api/mc/settings",
        json={"features": features},
        headers=auth(admin_token),
    )
    assert patched.status_code == 200

    response = client.get("/api/mc/export", headers=auth(admin_token))
    assert response.status_code == 200
    exported = response.json()["settings"]["features"]
    assert exported["instance_display_name"] == "Safe export setting"
    assert exported["oauth"] == {}
    assert exported["providers"] == [{"provider": "safe provider"}, {}]
    assert json.loads(exported["stringified_object"]) == {
        "safe": "keep JSON object safe value",
        "oauth": {"region": "eu-test"},
        "headers": [{"X-Correlation-Id": "trace-safe"}],
    }
    assert json.loads(exported["stringified_list"]) == [
        {"payload": json.dumps({"safe": "doubly nested safe"}, separators=(",", ":")), "position": 1},
        [{"position": 2}],
    ]
    for key in (
        "secretary",
        "token_count",
        "credentials_enabled",
        "keyboard",
        "primaryKey",
        "publicKey",
        "authorization_policy",
        "cookie_preferences",
        "connection_string_format",
    ):
        assert exported[key] == features[key]
    for marker in markers.values():
        assert marker not in response.text


def _tool(client, token, name, arguments=None):
    response = mcp_call(
        client,
        token,
        "tools/call",
        {"name": name, "arguments": arguments or {}},
    )
    assert "error" not in response
    return response["result"]


def _tool_payload(client, token, name, arguments=None):
    result = _tool(client, token, name, arguments)
    assert result["isError"] is False, result
    assert result["structuredContent"] == json.loads(result["content"][0]["text"])
    return result["structuredContent"]


def test_mcp_discovery_and_new_read_tools(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token, name="MCP panel")
    other_project = create_project(client, token, name="Other")
    agent = create_agent(client, token, name="Reader", role="worker")
    first = create_task(
        client, token, project["id"], title="Assigned", status="in_progress", assignee_agent_id=agent["id"]
    )
    create_task(client, token, other_project["id"], title="Other", status="queued")
    first_message = post_message(client, token, "first", project_id=project["id"], task_id=first["id"])
    second_message = post_message(
        client, token, "second", project_id=project["id"], task_id=first["id"], agent_id=agent["id"]
    )

    expected = {
        "get_overview",
        "list_agents",
        "list_tasks",
        "get_task",
        "list_messages",
        "update_task",
        "delegate_task",
        "coordinator_overview",
        "coordinator_delegate",
    }
    info = client.get("/api/mc/mcp/info", headers=auth(token)).json()
    assert expected <= {tool["name"] for tool in info["tools"]}
    listed = mcp_call(client, token, "tools/list")["result"]["tools"]
    assert expected <= {tool["name"] for tool in listed}

    overview = _tool_payload(client, token, "get_overview")
    assert overview["projects"] == 2
    assert overview["agents"] == 1
    assert overview["tasks_open"] == 2
    agents = _tool_payload(client, token, "list_agents")
    assert agents["total"] == 1
    assert agents["items"][0]["id"] == agent["id"]
    assert "token" not in agents["items"][0]

    tasks = _tool_payload(
        client,
        token,
        "list_tasks",
        {"project_id": project["id"], "status": "in_progress", "assignee_agent_id": agent["id"], "limit": 1},
    )
    assert tasks["total"] == 1
    assert tasks["items"][0]["id"] == first["id"]
    assert _tool_payload(client, token, "get_task", {"task_id": first["id"]})["title"] == "Assigned"

    messages = _tool_payload(
        client,
        token,
        "list_messages",
        {"project_id": project["id"], "task_id": first["id"], "agent_id": agent["id"]},
    )
    assert messages["total"] == 1
    assert messages["items"][0]["id"] == second_message["id"]
    after = _tool_payload(client, token, "list_messages", {"task_id": first["id"], "after": first_message["id"]})
    assert [item["id"] for item in after["items"]] == [second_message["id"]]
    limited = _tool_payload(client, token, "list_messages", {"task_id": first["id"], "limit": 1})
    assert limited["total"] == 2
    assert len(limited["items"]) == 1


def test_mcp_update_and_delegate_tools_validate_and_audit(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token, name="Delegation")
    agent = create_agent(client, token, name="Worker")
    original = create_task(client, token, project["id"], title="Original")

    updated = _tool_payload(
        client,
        token,
        "update_task",
        {
            "task_id": original["id"],
            "title": "Updated",
            "description": "new details",
            "status": "in_progress",
            "result": "working",
            "assignee_agent_id": agent["id"],
        },
    )
    assert updated["title"] == "Updated"
    assert updated["status"] == "in_progress"
    assert updated["assignee_agent_id"] == agent["id"]
    cleared = _tool_payload(client, token, "update_task", {"task_id": original["id"], "assignee_agent_id": None})
    assert cleared["assignee_agent_id"] is None

    delegated = _tool_payload(
        client,
        token,
        "delegate_task",
        {"project_id": project["id"], "title": "Delegated", "description": "details", "assignee_agent_id": agent["id"]},
    )
    assert delegated["status"] == "queued"
    assert delegated["assignee_agent_id"] == agent["id"]
    assert _tool(client, token, "update_task", {"task_id": original["id"], "status": "invalid"})["isError"] is True
    assert _tool(client, token, "get_task", {"task_id": "missing"})["isError"] is True
    assert _tool(
        client,
        token,
        "delegate_task",
        {"project_id": project["id"], "title": "Bad", "assignee_agent_id": "missing"},
    )["isError"] is True

    audit = client.get("/api/mc/audit?limit=100", headers=auth(token)).json()["items"]
    assert sum(item["action"] == "task.updated" for item in audit) == 2
    delegated_audit = next(item for item in audit if item["action"] == "task.created" and item["target_id"] == delegated["id"])
    assert delegated_audit["actor_type"] == "user"


def test_mcp_scope_denials_are_tool_errors_without_writes(client):
    admin_token = setup_admin(client)["token"]
    project = create_project(client, admin_token, name="Scopes")
    agent = create_agent(client, admin_token, name="Coordinator", role="coordinator")
    no_scopes = issue_token(client, admin_token, agent["id"], {"scopes": []})["token"]
    task = create_task(client, admin_token, project["id"], title="Unchanged")
    delegate_args = {"project_id": project["id"], "title": "Denied", "assignee_agent_id": agent["id"]}
    calls = [
        ("list_projects", {}),
        ("get_overview", {}),
        ("list_agents", {}),
        ("list_tasks", {"project_id": project["id"]}),
        ("get_task", {"task_id": task["id"]}),
        ("list_messages", {"task_id": task["id"]}),
        ("create_task", {"project_id": project["id"], "title": "Denied"}),
        ("update_task", {"task_id": task["id"], "status": "done"}),
        ("delegate_task", delegate_args),
        ("post_message", {"body": "Denied"}),
        ("request_approval", {"title": "Denied"}),
        ("coordinator_overview", {}),
        ("coordinator_delegate", delegate_args),
    ]

    for name, arguments in calls:
        result = _tool(client, no_scopes, name, arguments)
        assert result["isError"] is True, name
        assert "scope" in result["content"][0]["text"].lower(), name

    tasks = client.get("/api/mc/tasks", headers=auth(admin_token)).json()
    assert tasks["total"] == 1
    assert tasks["items"][0]["status"] == "queued"
    assert client.get("/api/mc/messages", headers=auth(admin_token)).json()["total"] == 0
    assert client.get("/api/mc/approvals", headers=auth(admin_token)).json()["total"] == 0
    audit = client.get("/api/mc/audit?limit=100", headers=auth(admin_token)).json()["items"]
    assert not any(item["action"] == "task.updated" for item in audit)
    assert sum(item["action"] == "task.created" for item in audit) == 1


def test_mcp_coordinator_role_gate_and_private_data_exclusion(client):
    admin = setup_admin(client)
    admin_token = admin["token"]
    member_token = create_member(client, email="coord-member@example.com", name="Member Coordinator")["token"]
    project = create_project(client, admin_token, name="Coordination")
    worker = create_agent(client, admin_token, name="Worker", project_ids=[project["id"]])
    regular = create_agent(client, admin_token, name="Regular", role="worker")
    coordinator = create_agent(client, admin_token, name="Lead", role="CoOrDiNaToR", project_ids=[project["id"]])
    regular_token = issue_token(
        client, admin_token, regular["id"], {"scopes": ["tasks:read", "tasks:write"]}
    )["token"]
    coordinator_token = issue_token(
        client, admin_token, coordinator["id"], {"scopes": ["tasks:read", "tasks:write"]}
    )["token"]
    create_task(client, admin_token, project["id"], title="Open", status="in_progress", assignee_agent_id=worker["id"])
    create_task(client, admin_token, project["id"], title="Done", status="done", assignee_agent_id=worker["id"])
    create_approval(client, admin_token, title="Coordinator approval", project_id=project["id"])

    for name in ("coordinator_overview", "coordinator_delegate"):
        args = {} if name == "coordinator_overview" else {
            "project_id": project["id"], "title": "Not allowed", "assignee_agent_id": worker["id"]
        }
        result = _tool(client, regular_token, name, args)
        assert result["isError"] is True
        assert "coordinator" in result["content"][0]["text"].lower()

    overview = _tool_payload(client, coordinator_token, "coordinator_overview")
    assert overview["overview"]["projects"] == 1
    assert overview["overview"]["tasks_open"] == 1
    assert "recent_audit" not in overview["overview"]
    worker_load = next(item for item in overview["agents"] if item["agent_id"] == worker["id"])
    assert worker_load["open_tasks"] == 1
    assert worker_load["in_progress_tasks"] == 1
    assert len(overview["pending_approvals"]) == 1
    assert "requested_by" not in overview["pending_approvals"][0]
    serialized = json.dumps(overview)
    assert admin["user"]["email"] not in serialized
    assert admin["user"]["name"] not in serialized
    assert "password" not in serialized and "token_hash" not in serialized

    delegated = _tool_payload(
        client,
        coordinator_token,
        "coordinator_delegate",
        {"project_id": project["id"], "title": "Lead delegated", "assignee_agent_id": worker["id"]},
    )
    assert delegated["created_by"] == coordinator["id"]
    assert delegated["assignee_agent_id"] == worker["id"]
    # Human users do not need agent scopes or the coordinator agent role.
    assert _tool_payload(client, member_token, "coordinator_overview")["overview"]["projects"] == 1
    human_delegated = _tool_payload(
        client,
        member_token,
        "coordinator_delegate",
        {"project_id": project["id"], "title": "Human delegated", "assignee_agent_id": worker["id"]},
    )
    assert human_delegated["title"] == "Human delegated"
    assert client.get("/api/mc/tasks", headers=auth(admin_token)).json()["total"] == 4


def test_mcp_scoped_agents_can_use_new_read_and_write_tools(client):
    admin_token = setup_admin(client)["token"]
    project = create_project(client, admin_token, name="Scoped")
    agent = create_agent(client, admin_token, name="Scoped manager", role="manager", project_ids=[project["id"]])
    token = issue_token(
        client,
        admin_token,
        agent["id"],
        {"scopes": ["tasks:read", "tasks:write", "messages:read", "messages:write", "approvals:request"]},
    )["token"]
    created = _tool_payload(client, token, "delegate_task", {
        "project_id": project["id"], "title": "Agent delegated", "assignee_agent_id": agent["id"]
    })
    assert _tool_payload(client, token, "get_overview")["tasks_open"] == 1
    assert _tool_payload(client, token, "list_agents")["total"] == 1
    assert _tool_payload(client, token, "list_tasks")["total"] == 1
    updated = _tool_payload(client, token, "update_task", {"task_id": created["id"], "status": "done"})
    assert updated["status"] == "done"
    posted = _tool_payload(client, token, "post_message", {"task_id": created["id"], "body": "finished"})
    assert posted["agent_id"] is None
    assert _tool_payload(client, token, "list_messages", {"task_id": created["id"]})["total"] == 1
    assert _tool_payload(client, token, "request_approval", {"title": "Review", "project_id": project["id"]})["status"] == "pending"

