"""Tests for run-event timelines, SSE publication and the Live sessions API (W1)."""

from __future__ import annotations

from app import events, models
from app.database import SessionLocal
from app.models_run_events import TaskRunEvent

try:
    from helpers import (
        auth,
        create_agent,
        create_project,
        create_task,
        issue_token,
        setup_admin,
    )
except ModuleNotFoundError:  # pragma: no cover - package-style invocation
    from tests.helpers import (
        auth,
        create_agent,
        create_project,
        create_task,
        issue_token,
        setup_admin,
    )

ALL_EVENT_TYPES = ("progress", "status", "output", "usage", "error", "started", "completed")

EXPECTED_RUN_EVENT_KEYS = {
    "id",
    "task_id",
    "agent_id",
    "project_id",
    "event_type",
    "body",
    "metadata",
    "tokens_in",
    "tokens_out",
    "cost_usd",
    "created_at",
}

FULL_SCOPES = ["tasks:read", "tasks:write", "messages:read", "messages:write"]


def _bootstrap(client, project_name="Alpha"):
    admin = setup_admin(client)
    token = admin["token"]
    project = create_project(client, token, name=project_name)
    agent = create_agent(
        client,
        token,
        name=f"{project_name}-Scout",
        project_ids=[project["id"]],
        scopes=FULL_SCOPES,
    )
    agent_token = issue_token(client, token, agent["id"], {"scopes": FULL_SCOPES})["token"]
    task = create_task(
        client,
        token,
        project["id"],
        title=f"{project_name} task",
        assignee_agent_id=agent["id"],
    )
    return token, project, agent, agent_token, task


def test_create_all_seven_event_types_as_assigned_agent(client):
    admin_token, project, agent, agent_token, task = _bootstrap(client)
    for idx, event_type in enumerate(ALL_EVENT_TYPES):
        resp = client.post(
            f"/api/mc/tasks/{task['id']}/run-events",
            json={
                "event_type": event_type,
                "body": f"update {event_type}",
                "metadata": {"step": idx},
                "tokens_in": 10 + idx,
                "tokens_out": 5 + idx,
                "cost_usd": 0.001 * (idx + 1),
            },
            headers=auth(agent_token),
        )
        assert resp.status_code == 201, resp.text
        data = resp.json()
        assert set(data.keys()) == EXPECTED_RUN_EVENT_KEYS
        assert data["event_type"] == event_type
        assert data["task_id"] == task["id"]
        assert data["project_id"] == project["id"]
        assert data["agent_id"] == agent["id"]
        assert data["body"] == f"update {event_type}"
        assert data["metadata"] == {"step": idx}
        assert data["tokens_in"] == 10 + idx
        assert data["tokens_out"] == 5 + idx


def test_project_member_agent_who_is_not_assignee_can_post(client):
    admin_token, project, _, _, _ = _bootstrap(client)
    member_agent = create_agent(
        client,
        admin_token,
        name="ProjectMember",
        project_ids=[project["id"]],
        scopes=FULL_SCOPES,
    )
    member_token = issue_token(
        client, admin_token, member_agent["id"], {"scopes": FULL_SCOPES}
    )["token"]
    unassigned_task = create_task(client, admin_token, project["id"], title="Unassigned")
    resp = client.post(
        f"/api/mc/tasks/{unassigned_task['id']}/run-events",
        json={"event_type": "started", "body": "joining"},
        headers=auth(member_token),
    )
    assert resp.status_code == 201
    assert resp.json()["agent_id"] == member_agent["id"]


def test_invalid_event_type_and_bounds_return_422(client):
    _, _, _, agent_token, task = _bootstrap(client, project_name="Validation")
    for bad_payload in (
        {"event_type": "thinking"},
        {"event_type": "progress", "body": "x" * 4001},
        {"event_type": "usage", "tokens_in": -1},
        {"event_type": "usage", "tokens_out": -5},
        {"event_type": "usage", "cost_usd": -0.01},
        {"event_type": "progress", "metadata": [1, 2, 3]},
    ):
        resp = client.post(
            f"/api/mc/tasks/{task['id']}/run-events",
            json=bad_payload,
            headers=auth(agent_token),
        )
        assert resp.status_code == 422, (bad_payload, resp.text)


def test_unauthenticated_requests_rejected_401(client):
    resp = client.post("/api/mc/tasks/nonexistent/run-events", json={"event_type": "progress"})
    assert resp.status_code == 401
    assert client.get("/api/mc/tasks/nonexistent/run-events").status_code == 401
    assert client.get("/api/mc/run-events").status_code == 401
    assert client.get("/api/mc/live").status_code == 401


def test_agent_without_tasks_write_scope_forbidden_403(client):
    admin_token, project, agent, _, task = _bootstrap(client)
    limited = issue_token(
        client, admin_token, agent["id"], {"scopes": ["tasks:read"]}
    )["token"]
    resp = client.post(
        f"/api/mc/tasks/{task['id']}/run-events",
        json={"event_type": "progress", "body": "should fail"},
        headers=auth(limited),
    )
    assert resp.status_code == 403
    read_limited = issue_token(
        client, admin_token, agent["id"], {"scopes": ["messages:read"]}
    )["token"]
    assert (
        client.get(f"/api/mc/tasks/{task['id']}/run-events", headers=auth(read_limited)).status_code
        == 403
    )
    assert client.get("/api/mc/live", headers=auth(read_limited)).status_code == 403


def test_unassigned_non_member_agent_forbidden_404(client):
    admin_user_token, _, _, _, task = _bootstrap(client, project_name="PrivateProj")
    outsider = create_agent(
        client, admin_user_token, name="Outsider", project_ids=[], scopes=FULL_SCOPES
    )
    outsider_token = issue_token(
        client, admin_user_token, outsider["id"], {"scopes": FULL_SCOPES}
    )["token"]
    post = client.post(
        f"/api/mc/tasks/{task['id']}/run-events",
        json={"event_type": "progress", "body": "intruder"},
        headers=auth(outsider_token),
    )
    assert post.status_code == 404
    assert (
        client.get(f"/api/mc/tasks/{task['id']}/run-events", headers=auth(outsider_token)).status_code
        == 404
    )


def test_agent_cannot_spoof_another_agent_id_403(client):
    admin_token, _, agent, agent_token, task = _bootstrap(client)
    other = create_agent(client, admin_token, name="Other", scopes=FULL_SCOPES)
    resp = client.post(
        f"/api/mc/tasks/{task['id']}/run-events",
        json={"event_type": "progress", "body": "spoof", "agent_id": other["id"]},
        headers=auth(agent_token),
    )
    assert resp.status_code == 403
    ok = client.post(
        f"/api/mc/tasks/{task['id']}/run-events",
        json={"event_type": "progress", "body": "self", "agent_id": agent["id"]},
        headers=auth(agent_token),
    )
    assert ok.status_code == 201
    assert ok.json()["agent_id"] == agent["id"]


def test_user_posted_events_agent_defaults_and_explicit_validation(client):
    admin_token, _, agent, _, task = _bootstrap(client)
    default_resp = client.post(
        f"/api/mc/tasks/{task['id']}/run-events",
        json={"event_type": "status", "body": "operator note"},
        headers=auth(admin_token),
    )
    assert default_resp.status_code == 201
    assert default_resp.json()["agent_id"] == agent["id"]

    other = create_agent(client, admin_token, name="ExplicitAgent")
    explicit = client.post(
        f"/api/mc/tasks/{task['id']}/run-events",
        json={"event_type": "output", "body": "explicit", "agent_id": other["id"]},
        headers=auth(admin_token),
    )
    assert explicit.status_code == 201
    assert explicit.json()["agent_id"] == other["id"]

    missing_agent = client.post(
        f"/api/mc/tasks/{task['id']}/run-events",
        json={"event_type": "output", "agent_id": "does-not-exist"},
        headers=auth(admin_token),
    )
    assert missing_agent.status_code == 404

    unassigned_task = create_task(client, admin_token, task["project_id"], title="Unassigned 2")
    unassigned = client.post(
        f"/api/mc/tasks/{unassigned_task['id']}/run-events",
        json={"event_type": "status"},
        headers=auth(admin_token),
    )
    assert unassigned.status_code == 201
    assert unassigned.json()["agent_id"] is None
    assert unassigned.json()["body"] == ""
    assert unassigned.json()["metadata"] == {}


def test_metadata_secret_keys_filtered_recursively(client):
    admin_token, _, _, agent_token, task = _bootstrap(client)
    metadata = {
        "step": "compile",
        "api_key": "sk-super-secret-value",
        "apiKey": "camel-secret",
        "password": "hunter2-password",
        "nested": {"token": "bearer-secret-token", "safe": 42},
        "list": [{"secret_key": "abc", "ok": True}],
    }
    resp = client.post(
        f"/api/mc/tasks/{task['id']}/run-events",
        json={"event_type": "progress", "body": "building", "metadata": metadata},
        headers=auth(agent_token),
    )
    assert resp.status_code == 201
    cleaned = resp.json()["metadata"]
    assert cleaned == {
        "step": "compile",
        "nested": {"safe": 42},
        "list": [{"ok": True}],
    }
    assert "sk-super-secret-value" not in resp.text

    listed = client.get(f"/api/mc/tasks/{task['id']}/run-events", headers=auth(admin_token))
    assert listed.status_code == 200
    assert listed.json()["items"][0]["metadata"] == cleaned
    assert "super-secret" not in listed.text

    # Audit summary/metadata never contain event body or metadata secrets
    secret_body_resp = client.post(
        f"/api/mc/tasks/{task['id']}/run-events",
        json={"event_type": "output", "body": "BODY_SECRET_MARKER_991"},
        headers=auth(agent_token),
    )
    assert secret_body_resp.status_code == 201
    db = SessionLocal()
    try:
        audit_rows = (
            db.query(models.AuditEvent)
            .filter(models.AuditEvent.action == "run_event.created")
            .all()
        )
        assert audit_rows
        for row in audit_rows:
            assert "BODY_SECRET_MARKER_991" not in (row.summary or "")
            assert "super-secret" not in str(row.event_metadata)
            assert "BODY_SECRET_MARKER_991" not in str(row.event_metadata)
    finally:
        db.close()


def test_run_event_sse_published_on_create_to_operator_and_agent(client):
    _, _, agent, agent_token, task = _bootstrap(client)
    operator_sub = events.subscribe("operator")
    target_agent_sub = events.subscribe("agent", agent_id=agent["id"])
    other_agent_sub = events.subscribe("agent", agent_id="someone-else")
    try:
        resp = client.post(
            f"/api/mc/tasks/{task['id']}/run-events",
            json={"event_type": "output", "body": "live chunk"},
            headers=auth(agent_token),
        )
        assert resp.status_code == 201
        created = resp.json()

        op_item = operator_sub.queue.get(timeout=1)
        assert op_item["type"] == "run_event.created"
        assert op_item["data"]["id"] == created["id"]
        assert op_item["data"]["body"] == "live chunk"
        assert op_item["data"]["agent_id"] == agent["id"]

        agent_item = target_agent_sub.queue.get(timeout=1)
        assert agent_item["type"] == "run_event.created"
        assert agent_item["data"]["id"] == created["id"]

        import queue as _queue

        try:
            other_agent_sub.queue.get(timeout=0.1)
            raise AssertionError("Unrelated agent should not receive targeted run event")
        except _queue.Empty:
            pass
    finally:
        events.unsubscribe(operator_sub)
        events.unsubscribe(target_agent_sub)
        events.unsubscribe(other_agent_sub)


def test_task_timeline_ascending_and_pagination_total(client):
    admin_token, _, _, agent_token, task = _bootstrap(client)
    ids = []
    for i in range(7):
        resp = client.post(
            f"/api/mc/tasks/{task['id']}/run-events",
            json={"event_type": "progress", "body": f"step {i}"},
            headers=auth(agent_token),
        )
        ids.append(resp.json()["id"])

    page = client.get(
        f"/api/mc/tasks/{task['id']}/run-events?limit=3&offset=3",
        headers=auth(admin_token),
    )
    assert page.status_code == 200
    body = page.json()
    assert body["total"] == 7
    assert [item["id"] for item in body["items"]] == ids[3:6]
    assert [item["body"] for item in body["items"]] == ["step 3", "step 4", "step 5"]


def test_global_run_events_desc_order_filters_and_pagination(client):
    admin_token, _, agent, agent_token, task = _bootstrap(client)
    other_task = create_task(client, admin_token, task["project_id"], title="Second task")
    for i in range(5):
        client.post(
            f"/api/mc/tasks/{task['id']}/run-events",
            json={"event_type": "usage" if i % 2 == 0 else "progress", "body": f"a{i}"},
            headers=auth(agent_token),
        )
    client.post(
        f"/api/mc/tasks/{other_task['id']}/run-events",
        json={"event_type": "usage", "body": "other-task"},
        headers=auth(admin_token),
    )

    all_resp = client.get("/api/mc/run-events?limit=2&offset=0", headers=auth(admin_token))
    assert all_resp.status_code == 200
    data = all_resp.json()
    assert data["total"] == 6
    assert len(data["items"]) == 2

    by_task = client.get(
        f"/api/mc/run-events?task_id={task['id']}", headers=auth(admin_token)
    ).json()
    assert by_task["total"] == 5
    times = [item["created_at"] for item in by_task["items"]]
    assert times == sorted(times, reverse=True)
    assert by_task["items"][0]["body"] == "a4"

    by_type = client.get(
        f"/api/mc/run-events?task_id={task['id']}&event_type=usage&limit=1",
        headers=auth(admin_token),
    ).json()
    assert by_type["total"] == 3
    assert len(by_type["items"]) == 1
    assert all(item["event_type"] == "usage" for item in by_type["items"])

    by_agent = client.get(
        f"/api/mc/run-events?agent_id={agent['id']}&limit=50", headers=auth(admin_token)
    ).json()
    assert by_agent["total"] == 5

    bad_filter = client.get("/api/mc/run-events?event_type=bogus", headers=auth(admin_token))
    assert bad_filter.status_code == 422


def test_cross_project_isolation_and_agent_query_other_agent_403(client):
    admin_a, proj_a, agent_a, token_a, task_a = _bootstrap(client, project_name="IsoA")
    client.post(
        f"/api/mc/tasks/{task_a['id']}/run-events",
        json={"event_type": "output", "body": "alpha-secret-event"},
        headers=auth(token_a),
    )

    # Second project in another project scope with agent B
    proj_b = create_project(client, admin_a, name="IsoB")
    agent_b = create_agent(
        client, admin_a, name="IsoB-Agent", project_ids=[proj_b["id"]], scopes=FULL_SCOPES
    )
    token_b = issue_token(client, admin_a, agent_b["id"], {"scopes": FULL_SCOPES})["token"]
    task_b = create_task(
        client, admin_a, proj_b["id"], title="B secret task", assignee_agent_id=agent_b["id"]
    )
    client.post(
        f"/api/mc/tasks/{task_b['id']}/run-events",
        json={"event_type": "output", "body": "beta-secret-event"},
        headers=auth(token_b),
    )

    visible = client.get("/api/mc/run-events?limit=100", headers=auth(token_a)).json()
    assert visible["total"] == 1
    assert all(item["project_id"] == proj_a["id"] for item in visible["items"])
    assert "beta-secret" not in str(visible)

    by_foreign_task = client.get(
        f"/api/mc/run-events?task_id={task_b['id']}", headers=auth(token_a)
    ).json()
    assert by_foreign_task == {"items": [], "total": 0}

    forbidden_agent_filter = client.get(
        f"/api/mc/run-events?agent_id={agent_b['id']}", headers=auth(token_a)
    )
    assert forbidden_agent_filter.status_code == 403

    self_agent_filter = client.get(
        f"/api/mc/run-events?agent_id={agent_a['id']}", headers=auth(token_a)
    )
    assert self_agent_filter.status_code == 200
    assert self_agent_filter.json()["total"] == 1


def test_live_aggregation_totals_and_ordering(client):
    admin_token, project, agent, agent_token, task = _bootstrap(client, project_name="LiveProj")
    idle_agent = create_agent(client, admin_token, name="AAA-Idle")  # sorts first by name only

    client.post(
        f"/api/mc/tasks/{task['id']}/run-events",
        json={
            "event_type": "usage",
            "body": "first usage",
            "tokens_in": 120,
            "tokens_out": 30,
            "cost_usd": 0.012,
        },
        headers=auth(agent_token),
    )
    client.post(
        f"/api/mc/tasks/{task['id']}/run-events",
        json={
            "event_type": "progress",
            "body": "halfway there",
            "tokens_in": 80,
            "tokens_out": 20,
            "cost_usd": 0.008,
        },
        headers=auth(agent_token),
    )
    msg = client.post(
        "/api/mc/messages",
        json={"body": "direct ping", "agent_id": agent["id"]},
        headers=auth(admin_token),
    )
    assert msg.status_code == 201

    resp = client.get("/api/mc/live", headers=auth(admin_token))
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 2
    assert "generated_at" in data
    ids = [item["agent_id"] for item in data["items"]]
    assert ids[0] == agent["id"]  # active task first despite AAA-Idle alphabetically first

    row = data["items"][0]
    assert row["agent_name"] == agent["name"]
    assert row["status"] == "online"
    assert row["current_task"] == {
        "id": task["id"],
        "title": task["title"],
        "status": task["status"],
    }
    assert row["active_task_count"] == 1
    assert row["last_event"]["body"] == "halfway there"
    assert row["tokens_in"] == 200
    assert row["tokens_out"] == 50
    assert abs(row["cost_usd"] - 0.02) < 1e-9
    assert row["last_message"]["id"] == msg.json()["id"]
    assert row["last_message"]["body"] == "direct ping"
    assert row["last_message"]["sender_type"] == "user"

    idle_row = next(i for i in data["items"] if i["agent_id"] == idle_agent["id"])
    assert idle_row["current_task"] is None
    assert idle_row["active_task_count"] == 0
    assert idle_row["last_event"] is None
    assert idle_row["last_message"] is None
    assert idle_row["tokens_in"] == 0
    assert idle_row["tokens_out"] == 0
    assert idle_row["cost_usd"] == 0.0


def test_live_empty_roster_returns_empty_items(client):
    admin_token = setup_admin(client)["token"]
    resp = client.get("/api/mc/live", headers=auth(admin_token))
    assert resp.status_code == 200
    body = resp.json()
    assert body["items"] == []
    assert body["total"] == 0
    assert isinstance(body["generated_at"], str) and body["generated_at"]


def test_live_agent_principal_visibility_scoped_to_shared_projects(client):
    admin_a, proj_a, agent_a, token_a, task_a = _bootstrap(client, project_name="LiveIsoA")
    proj_b = create_project(client, admin_a, name="LiveIsoB")
    agent_b = create_agent(
        client, admin_a, name="HiddenLiveB", project_ids=[proj_b["id"]], scopes=FULL_SCOPES
    )
    token_b = issue_token(client, admin_a, agent_b["id"], {"scopes": FULL_SCOPES})["token"]
    task_b = create_task(
        client, admin_a, proj_b["id"], title="Hidden B task", assignee_agent_id=agent_b["id"]
    )
    client.post(
        f"/api/mc/tasks/{task_b['id']}/run-events",
        json={"event_type": "usage", "tokens_in": 99999},
        headers=auth(token_b),
    )

    resp = client.get("/api/mc/live", headers=auth(token_a))
    assert resp.status_code == 200
    ids = [item["agent_id"] for item in resp.json()["items"]]
    assert agent_a["id"] in ids
    assert agent_b["id"] not in ids


def test_run_events_cascade_delete_with_task(client):
    admin_token, _, _, agent_token, task = _bootstrap(client, project_name="CascadeProj")
    resp = client.post(
        f"/api/mc/tasks/{task['id']}/run-events",
        json={"event_type": "progress", "body": "ephemeral"},
        headers=auth(agent_token),
    )
    assert resp.status_code == 201
    patch_resp = client.patch(
        f"/api/mc/tasks/{task['id']}",
        json={"status": "done"},
        headers=auth(admin_token),
    )
    assert patch_resp.status_code == 200
    delete_resp = client.delete(f"/api/mc/tasks/{task['id']}", headers=auth(admin_token))
    assert delete_resp.status_code == 204
    db = SessionLocal()
    try:
        remaining = db.query(TaskRunEvent).filter(TaskRunEvent.task_id == task["id"]).count()
        assert remaining == 0
    finally:
        db.close()
