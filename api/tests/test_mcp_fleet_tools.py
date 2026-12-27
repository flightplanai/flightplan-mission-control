"""Tests for W17 MCP fleet tools."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from app import models
from app.database import SessionLocal
from app.models_memory_models import MemoryItem
from app.models_run_events import TaskRunEvent
from tests.helpers import (
    auth,
    create_agent,
    create_member,
    create_project,
    create_task,
    issue_token,
    mcp_call,
    setup_admin,
)

NEW_TOOLS = {
    "read_memory",
    "write_memory",
    "list_comments",
    "add_task_comment",
    "report_heartbeat",
    "list_skills",
    "get_skill",
    "get_token_stats",
    "get_costs",
}


def _call(client, token: str, name: str, arguments: dict | None = None) -> dict:
    resp = mcp_call(
        client,
        token,
        "tools/call",
        {"name": name, "arguments": arguments or {}},
    )
    assert "error" not in resp, resp
    return resp["result"]


def _ok(client, token: str, name: str, arguments: dict | None = None) -> dict:
    result = _call(client, token, name, arguments)
    assert result["isError"] is False, result
    return result["structuredContent"]


def _message_count() -> int:
    db = SessionLocal()
    try:
        return db.query(models.Message).count()
    finally:
        db.close()


def _publish_skill(client, admin_token: str, name: str, body: str = "Summarize project status concisely.") -> tuple[str, str]:
    created = client.post(
        "/api/mc/skills",
        json={"name": name, "description": f"{name} description", "version": "1.0.0", "body": body},
        headers=auth(admin_token),
    )
    assert created.status_code == 201, created.text
    version_id = created.json()["id"]
    for decision in ("approve", "publish"):
        r = client.post(
            f"/api/mc/skills/versions/{version_id}/decision",
            json={"decision": decision, "note": "approved for fleet"},
            headers=auth(admin_token),
        )
        assert r.status_code == 200, r.text
    return created.json()["package_id"], version_id


def test_tools_list_exposes_new_tools_and_filters_agent_scopes(client):
    admin_token = setup_admin(client)["token"]
    tools = mcp_call(client, admin_token, "tools/list")["result"]["tools"]
    by_name = {t["name"]: t for t in tools}
    assert NEW_TOOLS <= set(by_name)
    assert len(tools) == 27
    for name in NEW_TOOLS:
        schema = by_name[name]["inputSchema"]
        assert schema["type"] == "object"
        assert schema["additionalProperties"] is False

    reader = create_agent(client, admin_token, name="Reader", scopes=["tasks:read"])
    reader_token = issue_token(client, admin_token, reader["id"], {"scopes": ["tasks:read"]})["token"]
    listed = mcp_call(client, reader_token, "tools/list")["result"]["tools"]
    names = {t["name"] for t in listed}
    assert "read_memory" in names
    assert "write_memory" not in names
    assert "add_task_comment" not in names

    writer = create_agent(client, admin_token, name="Writer", scopes=["tasks:read", "tasks:write"])
    writer_token = issue_token(
        client, admin_token, writer["id"], {"scopes": ["tasks:read", "tasks:write"]}
    )["token"]
    writer_names = {t["name"] for t in mcp_call(client, writer_token, "tools/list")["result"]["tools"]}
    assert {"read_memory", "write_memory"} <= writer_names
    assert "add_task_comment" not in writer_names

    # A reader token without messages:write cannot invoke add_task_comment.
    denied = _call(client, reader_token, "add_task_comment", {"task_id": "missing", "body": "nope"})
    assert denied["isError"] is True


def test_memory_scoping_and_cross_project_isolation(client):
    admin_token = setup_admin(client)["token"]
    p1 = create_project(client, admin_token, name="P1")
    p2 = create_project(client, admin_token, name="P2")

    agent_a = create_agent(
        client, admin_token, name="Agent A", project_ids=[p1["id"]], scopes=["tasks:read", "tasks:write"]
    )
    token_a = issue_token(
        client, admin_token, agent_a["id"], {"scopes": ["tasks:read", "tasks:write"]}
    )["token"]
    agent_b = create_agent(
        client, admin_token, name="Agent B", project_ids=[p2["id"]], scopes=["tasks:read", "tasks:write"]
    )
    token_b = issue_token(
        client, admin_token, agent_b["id"], {"scopes": ["tasks:read", "tasks:write"]}
    )["token"]

    # Global memory created by human user via REST must be invisible to agents over MCP.
    g = client.post(
        "/api/mc/memory",
        json={"content": "global secret note", "kind": "fact"},
        headers=auth(admin_token),
    )
    assert g.status_code == 201, g.text

    written = _ok(
        client, token_a, "write_memory", {"content": "Alpha roadmap milestone", "project_id": p1["id"], "kind": "decision"}
    )
    assert written["project_id"] == p1["id"]
    assert written["content"] == "Alpha roadmap milestone"

    # Audit summary never contains full memory content.
    db = SessionLocal()
    try:
        audits = db.query(models.AuditEvent).filter(models.AuditEvent.action == "memory.created").all()
        assert any(a.summary == "Memory item created via MCP" for a in audits)
        assert all("Alpha roadmap milestone" not in (a.summary or "") for a in audits)
    finally:
        db.close()

    read_a = _ok(client, token_a, "read_memory", {})
    assert read_a["total"] == 1
    assert [i["project_id"] for i in read_a["items"]] == [p1["id"]]
    assert "id" in read_a["items"][0] and "created_at" in read_a["items"][0]

    # Case-insensitive query filter.
    assert _ok(client, token_a, "read_memory", {"query": "ROADMAP"})["total"] == 1
    assert _ok(client, token_a, "read_memory", {"query": "nonexistent"})["total"] == 0

    # Agent B in P2 sees none of P1's memories and cannot query or write P1.
    read_b = _ok(client, token_b, "read_memory", {})
    assert read_b["items"] == []
    denied_read = _call(client, token_b, "read_memory", {"project_id": p1["id"]})
    assert denied_read["isError"] is True
    assert "404" not in denied_read["content"][0]["text"] or "Project not found" in denied_read["content"][0]["text"]

    denied_write = _call(
        client, token_b, "write_memory", {"content": "intrusion", "project_id": p1["id"]}
    )
    assert denied_write["isError"] is True

    before = len(_ok(client, admin_token, "read_memory", {})["items"])
    missing_pid = _call(client, token_a, "write_memory", {"content": "try global"})
    assert missing_pid["isError"] is True
    assert _ok(client, admin_token, "read_memory", {})["total"] == before

    # Human user sees global + project memories.
    human_items = _ok(client, admin_token, "read_memory", {})["items"]
    assert {item["project_id"] for item in human_items} == {None, p1["id"]}


def test_add_and_list_comments_scopes_and_visibility(client):
    admin_token = setup_admin(client)["token"]
    p1 = create_project(client, admin_token, name="Proj One")
    p2 = create_project(client, admin_token, name="Proj Two")
    task1 = create_task(client, admin_token, p1["id"], title="Task 1")
    task2 = create_task(client, admin_token, p2["id"], title="Task 2")

    human_msg = _ok(client, admin_token, "add_task_comment", {"task_id": task1["id"], "body": "Human note"})
    assert human_msg["body"] == "Human note"
    assert human_msg["task_id"] == task1["id"]

    agent_ok = create_agent(client, admin_token, name="Commenter", project_ids=[p1["id"]])
    token_ok = issue_token(
        client, admin_token, agent_ok["id"], {"scopes": ["messages:read", "messages:write"]}
    )["token"]
    agent_msg = _ok(client, token_ok, "add_task_comment", {"task_id": task1["id"], "body": "Agent note"})
    assert agent_msg["body"] == "Agent note"

    listed = _ok(client, token_ok, "list_comments", {"task_id": task1["id"]})
    assert listed["total"] == 2
    assert [m["body"] for m in listed["items"]] == ["Human note", "Agent note"]

    # Agent with tasks:write only lacks messages:write -> tool error and zero new rows.
    tasks_writer = create_agent(client, admin_token, name="Task Writer", project_ids=[p1["id"]])
    tw_token = issue_token(client, admin_token, tasks_writer["id"], {"scopes": ["tasks:write"]})["token"]
    before = _message_count()
    denied = _call(client, tw_token, "add_task_comment", {"task_id": task1["id"], "body": "should not persist"})
    assert denied["isError"] is True
    assert _message_count() == before

    # Agent B in P2 cannot comment on or list P1 task comments (404 non-disclosure).
    agent_b = create_agent(client, admin_token, name="Outsider", project_ids=[p2["id"]])
    b_token = issue_token(
        client, admin_token, agent_b["id"], {"scopes": ["tasks:read", "messages:read", "messages:write"]}
    )["token"]
    denied_cross = _call(client, b_token, "add_task_comment", {"task_id": task1["id"], "body": "cross"})
    assert denied_cross["isError"] is True
    denied_list = _call(client, b_token, "list_comments", {"task_id": task1["id"]})
    assert denied_list["isError"] is True
    assert _message_count() == before
    assert _ok(client, b_token, "list_comments", {"task_id": task2["id"]})["total"] == 0


def test_report_heartbeat_agent_only(client):
    admin_token = setup_admin(client)["token"]
    agent = create_agent(client, admin_token, name="Pulse", status="offline")
    token = issue_token(client, admin_token, agent["id"], {"scopes": ["tasks:read"]})["token"]

    old = datetime.now(timezone.utc) - timedelta(days=2)
    db = SessionLocal()
    try:
        row = db.get(models.Agent, agent["id"])
        row.last_seen_at = old
        row.status = "offline"
        db.commit()
    finally:
        db.close()

    payload = _ok(client, token, "report_heartbeat", {})
    assert payload["id"] == agent["id"]
    assert payload["status"] == "online"
    assert payload["last_seen_at"] is not None
    parsed = datetime.fromisoformat(payload["last_seen_at"].replace("Z", "+00:00"))
    assert parsed > old

    human_result = _call(client, admin_token, "report_heartbeat", {})
    assert human_result["isError"] is True
    assert "Only agent tokens" in human_result["content"][0]["text"]


def test_skills_visibility_for_agent_vs_admin(client):
    admin_token = setup_admin(client)["token"]
    pkg_assigned, ver_assigned = _publish_skill(client, admin_token, "fleet-briefing")
    pkg_other, _ = _publish_skill(client, admin_token, "unassigned-skill")

    agent = create_agent(client, admin_token, name="SkillUser", scopes=["tasks:read"])
    token = issue_token(client, admin_token, agent["id"], {"scopes": ["tasks:read"]})["token"]
    other_agent = create_agent(client, admin_token, name="OtherSkillUser", scopes=["tasks:read"])
    other_token = issue_token(client, admin_token, other_agent["id"], {"scopes": ["tasks:read"]})["token"]

    assigned = client.post(
        f"/api/mc/skills/versions/{ver_assigned}/assign",
        json={"agent_id": agent["id"]},
        headers=auth(admin_token),
    )
    assert assigned.status_code == 200, assigned.text

    admin_list = _ok(client, admin_token, "list_skills")
    assert admin_list["total"] == 2
    assert {i["id"] for i in admin_list["items"]} == {pkg_assigned, pkg_other}

    agent_list = _ok(client, token, "list_skills")
    assert agent_list["total"] == 1
    assert agent_list["items"][0]["id"] == pkg_assigned
    assert "body" not in agent_list["items"][0]

    detail = _ok(client, token, "get_skill", {"skill_id": pkg_assigned})
    assert detail["package"]["id"] == pkg_assigned
    assert detail["version"]["id"] == ver_assigned
    assert "Summarize" in detail["version"]["body"]

    # Unassigned agent cannot pull body (403 matching governance router).
    denied = _call(client, other_token, "get_skill", {"skill_id": pkg_assigned})
    assert denied["isError"] is True
    denied_unassigned = _call(client, token, "get_skill", {"skill_id": pkg_other})
    assert denied_unassigned["isError"] is True

    # Human admin can read any skill package detail.
    human_detail = _ok(client, admin_token, "get_skill", {"skill_id": pkg_other})
    assert human_detail["package"]["name"] == "unassigned-skill"
    assert human_detail["version"] is not None


def test_token_stats_and_costs_scoping(client):
    admin_token = setup_admin(client)["token"]
    p1 = create_project(client, admin_token, name="Cost P1")
    p2 = create_project(client, admin_token, name="Cost P2")
    t1 = create_task(client, admin_token, p1["id"], title="T1")
    t2 = create_task(client, admin_token, p2["id"], title="T2")

    agent_a = create_agent(client, admin_token, name="Meter A", project_ids=[p1["id"]], scopes=["tasks:read"])
    token_a = issue_token(client, admin_token, agent_a["id"], {"scopes": ["tasks:read"]})["token"]
    agent_peer = create_agent(client, admin_token, name="Meter Peer", project_ids=[p1["id"]])
    agent_b = create_agent(client, admin_token, name="Meter B", project_ids=[p2["id"]])

    db = SessionLocal()
    try:
        db.add_all(
            [
                TaskRunEvent(
                    task_id=t1["id"], project_id=p1["id"], agent_id=agent_a["id"],
                    event_type="usage", tokens_in=100, tokens_out=50, cost_usd=0.5,
                ),
                TaskRunEvent(
                    task_id=t1["id"], project_id=p1["id"], agent_id=agent_a["id"],
                    event_type="usage", tokens_in=20, tokens_out=10, cost_usd=0.25,
                ),
                TaskRunEvent(
                    task_id=t1["id"], project_id=p1["id"], agent_id=agent_peer["id"],
                    event_type="usage", tokens_in=900, tokens_out=900, cost_usd=9.0,
                ),
                TaskRunEvent(
                    task_id=t2["id"], project_id=p2["id"], agent_id=agent_b["id"],
                    event_type="usage", tokens_in=500, tokens_out=200, cost_usd=4.0,
                ),
            ]
        )
        db.commit()
    finally:
        db.close()

    stats = _ok(client, token_a, "get_token_stats", {})
    assert stats["totals"] == {"tokens_in": 120, "tokens_out": 60, "cost_usd": 0.75}
    assert len(stats["by_agent"]) == 1
    assert stats["by_agent"][0]["agent_id"] == agent_a["id"]

    costs = _ok(client, token_a, "get_costs", {})
    assert costs["total_cost_usd"] == 0.75
    assert [row["agent_id"] for row in costs["by_agent"]] == [agent_a["id"]]
    assert costs["by_project"] == [{"project_id": p1["id"], "cost_usd": 0.75}]

    # Filtering to own project P1 works; foreign P2 denied by non-disclosure.
    scoped = _ok(client, token_a, "get_token_stats", {"project_id": p1["id"]})
    assert scoped["totals"]["tokens_in"] == 120
    assert _call(client, token_a, "get_token_stats", {"project_id": p2["id"]})["isError"] is True

    human_stats = _ok(client, admin_token, "get_token_stats", {})
    assert human_stats["totals"] == {"tokens_in": 1520, "tokens_out": 1160, "cost_usd": 13.75}
    human_costs = _ok(client, admin_token, "get_costs", {"project_id": p2["id"]})
    assert human_costs["total_cost_usd"] == 4.0
