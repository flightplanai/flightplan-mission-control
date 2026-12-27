"""Tests for MCP project creation and agent onboarding tools."""

from __future__ import annotations

from app import models
from app.database import SessionLocal
from app.models_pairing import EnrollmentCode
from app.security import hash_token
from tests.helpers import (
    auth,
    create_agent,
    create_member,
    create_project,
    issue_token,
    mcp_call,
    setup_admin,
)


def _call_tool(client, token: str, name: str, arguments: dict | None = None, request_id: int = 1) -> dict:
    response = mcp_call(
        client,
        token,
        "tools/call",
        {"name": name, "arguments": arguments or {}},
        request_id=request_id,
    )
    assert "error" not in response, response
    return response["result"]


def _ok_payload(client, token: str, name: str, arguments: dict | None = None) -> dict:
    result = _call_tool(client, token, name, arguments)
    assert result["isError"] is False, result
    return result["structuredContent"]


def _audit_count(action: str | None = None) -> int:
    db = SessionLocal()
    try:
        query = db.query(models.AuditEvent)
        if action is not None:
            query = query.filter(models.AuditEvent.action == action)
        return query.count()
    finally:
        db.close()


def test_tools_list_exposes_onboarding_tools_and_schemas(client):
    admin_token = setup_admin(client)["token"]
    listed = mcp_call(client, admin_token, "tools/list")["result"]["tools"]
    by_name = {tool["name"]: tool for tool in listed}

    for name in ("create_project", "create_agent", "create_enrollment_code"):
        assert name in by_name
        schema = by_name[name]["inputSchema"]
        assert schema["type"] == "object"
        assert isinstance(schema["properties"], dict)
        assert by_name[name]["description"]

    project_props = by_name["create_project"]["inputSchema"]["properties"]
    assert set(project_props) >= {"name", "description", "slug", "status", "agent_ids"}
    assert by_name["create_project"]["inputSchema"]["required"] == ["name"]
    assert project_props["status"]["default"] == "active"

    agent_props = by_name["create_agent"]["inputSchema"]["properties"]
    assert set(agent_props) >= {
        "name",
        "role",
        "description",
        "status",
        "model_provider",
        "model_id",
        "scopes",
        "project_ids",
    }
    assert agent_props["status"]["default"] == "never_connected"

    code_props = by_name["create_enrollment_code"]["inputSchema"]["properties"]
    assert set(code_props) >= {"label", "name", "agent_id", "project_ids", "scopes", "ttl_minutes"}
    assert code_props["ttl_minutes"] == {
        "type": "integer",
        "minimum": 1,
        "maximum": 1440,
        "default": 30,
    }


def test_admin_create_project_with_agents_and_duplicate_slug(client):
    admin = setup_admin(client)
    admin_token = admin["token"]
    existing_agent = create_agent(client, admin_token, name="Attached")
    second_agent = create_agent(client, admin_token, name="Second")

    payload = _ok_payload(
        client,
        admin_token,
        "create_project",
        {
            "name": "Onboarding Alpha",
            "description": "Created via MCP",
            "slug": "Onboarding-Alpha",
            "agent_ids": [existing_agent["id"], second_agent["id"]],
        },
    )
    assert payload["name"] == "Onboarding Alpha"
    assert payload["description"] == "Created via MCP"
    assert payload["slug"] == "onboarding-alpha"
    assert set(payload["agent_ids"]) == {existing_agent["id"], second_agent["id"]}

    db = SessionLocal()
    try:
        row = db.get(models.Project, payload["id"])
        assert row is not None
        assert {agent.id for agent in row.agents} == {existing_agent["id"], second_agent["id"]}
        audits = (
            db.query(models.AuditEvent)
            .filter(models.AuditEvent.action == "project.created", models.AuditEvent.target_id == row.id)
            .all()
        )
        assert len(audits) == 1
        assert audits[0].actor_type == "user"
        assert audits[0].actor_id == admin["user"]["id"]
        assert payload["name"] in audits[0].summary
    finally:
        db.close()

    # Duplicate custom slug surfaces as an MCP tool error matching mcp.py HTTPException handling.
    before_projects = db_count(models.Project)
    before_audits = _audit_count("project.created")
    dup = _call_tool(
        client,
        admin_token,
        "create_project",
        {"name": "Duplicate", "slug": "onboarding alpha"},
    )
    assert dup["isError"] is True
    assert "Project slug already in use" in dup["content"][0]["text"]
    assert db_count(models.Project) == before_projects
    assert _audit_count("project.created") == before_audits


def db_count(model) -> int:
    db = SessionLocal()
    try:
        return db.query(model).count()
    finally:
        db.close()


def test_non_admin_user_can_create_project(client):
    setup_admin(client)
    member = create_member(client)
    member_token = member["token"]

    payload = _ok_payload(
        client,
        member_token,
        "create_project",
        {"name": "Member Project", "description": "member created"},
    )
    assert payload["name"] == "Member Project"
    assert payload["agent_ids"] == []

    db = SessionLocal()
    try:
        assert db.get(models.Project, payload["id"]) is not None
        audit = (
            db.query(models.AuditEvent)
            .filter(models.AuditEvent.action == "project.created", models.AuditEvent.target_id == payload["id"])
            .one()
        )
        assert audit.actor_type == "user"
        assert audit.actor_id == member["user"]["id"]
    finally:
        db.close()


def test_coordinator_agent_create_project_self_attach_and_task_flow(client):
    admin_token = setup_admin(client)["token"]
    other = create_agent(client, admin_token, name="Other worker", role="worker")
    coordinator = create_agent(client, admin_token, name="Coordinator", role="coordinator")
    coord_token = issue_token(
        client,
        admin_token,
        coordinator["id"],
        {"scopes": ["tasks:read", "tasks:write"]},
    )["token"]

    # Attach an explicit self agent_id: only self is allowed.
    project = _ok_payload(
        client,
        coord_token,
        "create_project",
        {"name": "Coord Project", "agent_ids": [coordinator["id"]]},
    )
    assert project["agent_ids"] == [coordinator["id"]]

    listed = _ok_payload(client, coord_token, "list_projects")
    assert project["id"] in {item["id"] for item in listed["items"]}

    task = _ok_payload(
        client,
        coord_token,
        "create_task",
        {"project_id": project["id"], "title": "Kick off onboarding"},
    )
    assert task["project_id"] == project["id"]
    assert task["created_by"] == coordinator["id"]

    db = SessionLocal()
    try:
        audit = (
            db.query(models.AuditEvent)
            .filter(models.AuditEvent.action == "project.created", models.AuditEvent.target_id == project["id"])
            .one()
        )
        assert audit.actor_type == "agent"
        assert audit.actor_id == coordinator["id"]
    finally:
        db.close()

    # Also confirm implicit self-attach when agent_ids omitted.
    project2 = _ok_payload(client, coord_token, "create_project", {"name": "Implicit Self"})
    assert project2["agent_ids"] == [coordinator["id"]]
    assert other["id"] not in project2["agent_ids"]


def test_non_coordinator_agent_cannot_create_project(client):
    admin_token = setup_admin(client)["token"]
    worker = create_agent(client, admin_token, name="Worker", role="worker")
    worker_token = issue_token(
        client,
        admin_token,
        worker["id"],
        {"scopes": ["tasks:read", "tasks:write"]},
    )["token"]
    # Also a manager role is denied: _is_coordinator requires role == coordinator.
    manager = create_agent(client, admin_token, name="Manager", role="manager")
    manager_token = issue_token(
        client,
        admin_token,
        manager["id"],
        {"scopes": ["tasks:write"]},
    )["token"]

    before_projects = db_count(models.Project)
    before_audits = _audit_count("project.created")

    for token in (worker_token, manager_token):
        result = _call_tool(client, token, "create_project", {"name": "Denied Project"})
        assert result["isError"] is True
        assert "Coordinator role required" in result["content"][0]["text"]

    assert db_count(models.Project) == before_projects
    assert _audit_count("project.created") == before_audits


def test_coordinator_cannot_attach_other_agents(client):
    admin_token = setup_admin(client)["token"]
    other = create_agent(client, admin_token, name="Other agent")
    coordinator = create_agent(client, admin_token, name="Coord", role="coordinator")
    coord_token = issue_token(
        client,
        admin_token,
        coordinator["id"],
        {"scopes": ["tasks:write"]},
    )["token"]

    before_projects = db_count(models.Project)
    before_audits = _audit_count("project.created")
    result = _call_tool(
        client,
        coord_token,
        "create_project",
        {"name": "Sneaky", "agent_ids": [coordinator["id"], other["id"]]},
    )
    assert result["isError"] is True
    assert "Agent callers can only attach themselves to new projects" in result["content"][0]["text"]
    assert db_count(models.Project) == before_projects
    assert _audit_count("project.created") == before_audits

    only_other = _call_tool(
        client,
        coord_token,
        "create_project",
        {"name": "Sneaky 2", "agent_ids": [other["id"]]},
    )
    assert only_other["isError"] is True
    assert db_count(models.Project) == before_projects
    assert _audit_count("project.created") == before_audits


def test_admin_create_agent_metadata_and_audit_no_token(client):
    admin = setup_admin(client)
    admin_token = admin["token"]
    p1 = create_project(client, admin_token, name="Proj 1")
    p2 = create_project(client, admin_token, name="Proj 2")

    result = _call_tool(
        client,
        admin_token,
        "create_agent",
        {
            "name": "Onboarded Bot",
            "role": "worker",
            "description": "Created by MCP",
            "scopes": ["tasks:read", "tasks:write"],
            "project_ids": [p1["id"], p2["id"]],
            "model_provider": "anthropic",
            "model_id": "claude-sonnet-4",
        },
    )
    assert result["isError"] is False
    payload = result["structuredContent"]
    text = result["content"][0]["text"]
    assert payload["name"] == "Onboarded Bot"
    assert payload["role"] == "worker"
    assert payload["scopes"] == ["tasks:read", "tasks:write"]
    assert set(payload["project_ids"]) == {p1["id"], p2["id"]}
    assert payload["model_provider"] == "anthropic"
    assert payload["model_id"] == "claude-sonnet-4"
    assert "token" not in payload
    assert payload["token_last_four"] is None

    db = SessionLocal()
    try:
        agent = db.get(models.Agent, payload["id"])
        assert agent is not None
        assert {project.id for project in agent.projects} == {p1["id"], p2["id"]}
        assert db.query(models.AgentToken).filter(models.AgentToken.agent_id == agent.id).count() == 0
        audit = (
            db.query(models.AuditEvent)
            .filter(models.AuditEvent.action == "agent.created", models.AuditEvent.target_id == agent.id)
            .one()
        )
        assert audit.actor_type == "user"
        assert audit.actor_id == admin["user"]["id"]
    finally:
        db.close()
    assert "fpair_" not in text


def test_create_agent_denied_for_non_admin_and_agents(client):
    admin_token = setup_admin(client)["token"]
    member = create_member(client)
    coordinator = create_agent(client, admin_token, name="Full Coord", role="coordinator")
    coord_token = issue_token(
        client,
        admin_token,
        coordinator["id"],
        {"scopes": ["tasks:read", "tasks:write", "messages:read", "messages:write"]},
    )["token"]

    before_agents = db_count(models.Agent)
    before_audits = _audit_count("agent.created")

    for token in (member["token"], coord_token):
        result = _call_tool(client, token, "create_agent", {"name": "Should Not Exist", "role": "worker"})
        assert result["isError"] is True
        assert "Admin user required" in result["content"][0]["text"]

    assert db_count(models.Agent) == before_agents
    assert _audit_count("agent.created") == before_audits


def test_admin_create_agent_unknown_projects_404_semantics(client):
    admin_token = setup_admin(client)["token"]
    before_agents = db_count(models.Agent)
    before_audits = _audit_count("agent.created")

    result = _call_tool(
        client,
        admin_token,
        "create_agent",
        {"name": "Orphan Agent", "project_ids": ["nonexistent-project-id"]},
    )
    assert result["isError"] is True
    assert "Unknown project id(s)" in result["content"][0]["text"]
    assert db_count(models.Agent) == before_agents
    assert _audit_count("agent.created") == before_audits


def test_admin_create_enrollment_code_hashes_and_claims_once(client):
    admin = setup_admin(client)
    admin_token = admin["token"]
    project = create_project(client, admin_token, name="Pair Project")

    payload = _ok_payload(
        client,
        admin_token,
        "create_enrollment_code",
        {
            "label": "Laptop onboarding",
            "name": "New Laptop Agent",
            "project_ids": [project["id"]],
            "scopes": ["tasks:read", "tasks:write"],
            "ttl_minutes": 15,
        },
    )
    raw_code = payload["code"]
    assert raw_code.startswith("fpair_")
    assert payload["code_prefix"] == raw_code[:8]
    assert payload["label"] == "Laptop onboarding"
    assert payload["project_ids"] == [project["id"]]
    assert payload["agent_id"] is None
    assert payload["pair_command"] == "fmc agent pair"
    assert isinstance(payload["expires_at"], str) and payload["expires_at"]

    db = SessionLocal()
    try:
        row = db.get(EnrollmentCode, payload["id"])
        assert row is not None
        assert row.code_hash == hash_token(raw_code)
        assert row.code_hash != raw_code
        assert raw_code not in row.code_hash

        audits = (
            db.query(models.AuditEvent)
            .filter(models.AuditEvent.action == "enrollment_code.created")
            .all()
        )
        assert len(audits) == 1
        for event in audits:
            assert raw_code not in (event.summary or "")
            assert raw_code not in str(event.event_metadata or {})
            assert set(event.event_metadata or {}) <= {"code_prefix", "label", "scopes"}
    finally:
        db.close()

    claim = client.post(
        "/api/mc/enrollment-codes/claim",
        json={"code": raw_code, "name": "Claimed Laptop"},
    )
    assert claim.status_code == 200, claim.text
    claim_data = claim.json()
    assert claim_data["token"]
    assert claim_data["agent_id"]

    second = client.post(
        "/api/mc/enrollment-codes/claim",
        json={"code": raw_code, "name": "Replay Attempt"},
    )
    assert second.status_code == 401


def test_create_enrollment_code_denied_for_non_admin_and_agent(client):
    admin_token = setup_admin(client)["token"]
    member = create_member(client)
    agent = create_agent(client, admin_token, name="Caller Agent", role="coordinator")
    agent_token = issue_token(
        client,
        admin_token,
        agent["id"],
        {"scopes": ["tasks:read", "tasks:write"]},
    )["token"]

    before_codes = db_count(EnrollmentCode)
    before_audits = _audit_count("enrollment_code.created")

    for token in (member["token"], agent_token):
        result = _call_tool(
            client,
            token,
            "create_enrollment_code",
            {"label": "Forbidden", "ttl_minutes": 10},
        )
        assert result["isError"] is True
        assert "Admin user required" in result["content"][0]["text"]

    assert db_count(EnrollmentCode) == before_codes
    assert _audit_count("enrollment_code.created") == before_audits


def test_create_enrollment_code_unknown_refs_and_invalid_ttl(client):
    admin_token = setup_admin(client)["token"]
    before_codes = db_count(EnrollmentCode)

    missing_agent = _call_tool(
        client, admin_token, "create_enrollment_code", {"agent_id": "missing-agent"}
    )
    assert missing_agent["isError"] is True
    assert "Agent not found" in missing_agent["content"][0]["text"]

    missing_project = _call_tool(
        client, admin_token, "create_enrollment_code", {"project_ids": ["missing-project"]}
    )
    assert missing_project["isError"] is True
    assert "Project not found" in missing_project["content"][0]["text"]

    bad_ttl = _call_tool(
        client, admin_token, "create_enrollment_code", {"ttl_minutes": 0}
    )
    assert bad_ttl["isError"] is True

    assert db_count(EnrollmentCode) == before_codes
