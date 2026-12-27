"""Tests for W22 session interrupt / continue controls."""

from __future__ import annotations

from app import models
from app.database import SessionLocal
from app.models_session_controls import SessionControlEvent

from tests.helpers import (
    auth,
    create_agent,
    create_member,
    create_project,
    create_task,
    issue_token,
    post_message,
    setup_admin,
)


def _count_controls(session_id: str) -> int:
    db = SessionLocal()
    try:
        return (
            db.query(SessionControlEvent)
            .filter(SessionControlEvent.session_id == session_id)
            .count()
        )
    finally:
        db.close()


def _setup_session_with_task(client):
    admin = setup_admin(client)
    token = admin["token"]
    project = create_project(client, token, name="Session Project")
    agent = create_agent(
        client,
        token,
        name="Session Agent",
        project_ids=[project["id"]],
        scopes=["tasks:read", "tasks:write", "messages:read", "messages:write"],
    )
    task = create_task(
        client,
        token,
        project["id"],
        title="Long running build",
        assignee_agent_id=agent["id"],
        status="in_progress",
    )
    # Ensure task is in_progress regardless of default create status.
    resp = client.patch(
        f"/api/mc/tasks/{task['id']}",
        json={"status": "in_progress"},
        headers=auth(token),
    )
    assert resp.status_code == 200, resp.text
    task = resp.json()
    return token, project, agent, task


def test_interrupt_cancels_active_task_and_continue_wakes_agent(client):
    token, project, agent, task = _setup_session_with_task(client)
    session_id = agent["id"]  # live session id == agent id in /sessions/[id]

    # Initially no active interrupt.
    r0 = client.get(f"/api/mc/sessions/{session_id}/controls", headers=auth(token))
    assert r0.status_code == 200, r0.text
    assert r0.json() == {"items": [], "active_interrupt": False}

    # Interrupt cancels the associated in_progress task.
    ri = client.post(
        f"/api/mc/sessions/{session_id}/interrupt",
        json={"note": "Stop what you are doing", "cancel_task": True},
        headers=auth(token),
    )
    assert ri.status_code == 200, ri.text
    body = ri.json()
    assert body["session_id"] == session_id
    assert body["action"] == "interrupt"
    assert body["cancelled_task_id"] == task["id"]
    assert body["active_interrupt"] is True

    db = SessionLocal()
    try:
        t = db.get(models.Task, task["id"])
        assert t is not None and t.status == "cancelled"
        sys_msgs = (
            db.query(models.Message)
            .filter(models.Message.task_id == task["id"], models.Message.sender_type == "system")
            .all()
        )
        assert any("Session interrupted by operator." in m.body for m in sys_msgs)
        audits = db.query(models.AuditEvent).filter(models.AuditEvent.action == "session.interrupted").all()
        assert len(audits) >= 1
    finally:
        db.close()

    rg = client.get(f"/api/mc/sessions/{session_id}/controls", headers=auth(token))
    assert rg.status_code == 200
    assert rg.json()["active_interrupt"] is True
    assert rg.json()["items"][0]["action"] == "interrupt"
    assert rg.json()["items"][0]["note"] == "Stop what you are doing"

    # Continue posts a non-blank operator message that runtime poll_messages picks up.
    rc = client.post(
        f"/api/mc/sessions/{session_id}/continue",
        json={"body": "  Resume with a smaller change please.  "},
        headers=auth(token),
    )
    assert rc.status_code == 200, rc.text
    cbody = rc.json()
    assert cbody["action"] == "continue"
    assert cbody["active_interrupt"] is False
    msg = cbody["message"]
    assert msg["agent_id"] == agent["id"]
    assert msg["sender_type"] == "user"
    assert msg["body"] == "Resume with a smaller change please."

    # Runtime _should_answer contract: sender_type not in (agent, system), sender_id != agent.id,
    # and list_messages(agent_id=self.agent_id) returns this row for the agent token.
    agent_tok = issue_token(
        client, token, agent["id"], {"scopes": ["messages:read", "tasks:read"]}
    )["token"]
    lr = client.get(
        f"/api/mc/messages?agent_id={agent['id']}&limit=50", headers=auth(agent_tok)
    )
    assert lr.status_code == 200, lr.text
    matched = [m for m in lr.json()["items"] if m["id"] == msg["id"]]
    assert len(matched) == 1
    assert matched[0]["sender_type"] == "user"
    assert matched[0]["sender_id"] != agent["id"]

    rg2 = client.get(f"/api/mc/sessions/{session_id}/controls", headers=auth(token))
    assert rg2.json()["active_interrupt"] is False
    assert len(rg2.json()["items"]) == 2


def test_interrupt_without_cancel_keeps_task_and_self_agent_can_interrupt(client):
    token, project, agent, task = _setup_session_with_task(client)
    session_id = agent["id"]
    self_tok = issue_token(
        client,
        token,
        agent["id"],
        {"scopes": ["tasks:read", "tasks:write"]},
    )["token"]

    r = client.post(
        f"/api/mc/sessions/{session_id}/interrupt",
        json={"cancel_task": False, "note": "pause only"},
        headers=auth(self_tok),
    )
    assert r.status_code == 200, r.text
    assert r.json()["cancelled_task_id"] is None
    assert r.json()["active_interrupt"] is True

    db = SessionLocal()
    try:
        assert db.get(models.Task, task["id"]).status == "in_progress"
    finally:
        db.close()

    # Self agent can read controls, but cannot POST continue (human only).
    assert client.get(
        f"/api/mc/sessions/{session_id}/controls", headers=auth(self_tok)
    ).status_code == 200
    rc = client.post(
        f"/api/mc/sessions/{session_id}/continue",
        json={"body": "self continue"},
        headers=auth(self_tok),
    )
    assert rc.status_code == 403
    assert "Human user required" in rc.json()["detail"]

    # Agent without tasks:write scope cannot interrupt own session.
    ro_tok = issue_token(client, token, agent["id"], {"scopes": ["tasks:read"]})["token"]
    rw = client.post(
        f"/api/mc/sessions/{session_id}/interrupt",
        json={},
        headers=auth(ro_tok),
    )
    assert rw.status_code == 403
    assert _count_controls(session_id) == 1


def test_cross_agent_isolation_returns_404_with_zero_mutation(client):
    token, project, agent_a, task_a = _setup_session_with_task(client)
    agent_b = create_agent(client, token, name="Other Agent", project_ids=[project["id"]])
    b_tok = issue_token(
        client,
        token,
        agent_b["id"],
        {"scopes": ["tasks:read", "tasks:write", "messages:write"]},
    )["token"]

    session_a = agent_a["id"]
    for method, url, payload in (
        ("get", f"/api/mc/sessions/{session_a}/controls", None),
        ("post", f"/api/mc/sessions/{session_a}/interrupt", {"cancel_task": True, "note": "hack"}),
        ("post", f"/api/mc/sessions/{session_a}/continue", {"body": "hijack"}),
    ):
        resp = client.request(method.upper(), url, json=payload, headers=auth(b_tok))
        assert resp.status_code == 404, resp.text
        assert resp.json()["detail"] == "Session not found"

    # Also task-id addressed session lookup enforces agent ownership.
    resp = client.post(
        f"/api/mc/sessions/{task_a['id']}/interrupt",
        json={},
        headers=auth(b_tok),
    )
    assert resp.status_code == 404
    assert _count_controls(session_a) == 0

    db = SessionLocal()
    try:
        assert db.get(models.Task, task_a["id"]).status == "in_progress"
        assert (
            db.query(SessionControlEvent).count() == 0
        )
        assert db.query(models.Message).filter(models.Message.body == "hijack").count() == 0
    finally:
        db.close()

    # Nonexistent session returns identical 404 for human and agent.
    missing = client.get("/api/mc/sessions/nonexistent-session/controls", headers=auth(token))
    assert missing.status_code == 404 and missing.json()["detail"] == "Session not found"


def test_blank_continue_rejected_422_zero_writes_and_non_admin_member_allowed(client):
    token, project, agent, task = _setup_session_with_task(client)
    session_id = agent["id"]

    for bad in ("", "   ", "\n\t "):
        r = client.post(
            f"/api/mc/sessions/{session_id}/continue", json={"body": bad}, headers=auth(token)
        )
        assert r.status_code == 422, r.text

    db = SessionLocal()
    try:
        assert db.query(models.Message).count() == 0
        assert db.query(SessionControlEvent).count() == 0
    finally:
        db.close()

    # Non-admin human member can interrupt and continue visible session.
    member = create_member(client)
    mtoken = member["token"]
    ri = client.post(
        f"/api/mc/sessions/{session_id}/interrupt",
        json={"note": "member interrupt"},
        headers=auth(mtoken),
    )
    assert ri.status_code == 200, ri.text
    rc = client.post(
        f"/api/mc/sessions/{session_id}/continue",
        json={"body": "member follow-up"},
        headers=auth(mtoken),
    )
    assert rc.status_code == 200, rc.text
    assert rc.json()["message"]["sender_type"] == "user"


def test_controls_support_task_id_session_key(client):
    token, project, agent, task = _setup_session_with_task(client)
    r = client.post(
        f"/api/mc/sessions/{task['id']}/interrupt", json={}, headers=auth(token)
    )
    assert r.status_code == 200, r.text
    assert r.json()["cancelled_task_id"] == task["id"]
    g = client.get(f"/api/mc/sessions/{task['id']}/controls", headers=auth(token))
    assert g.status_code == 200
    assert g.json()["active_interrupt"] is True
    assert g.json()["items"][0]["task_id"] == task["id"]
