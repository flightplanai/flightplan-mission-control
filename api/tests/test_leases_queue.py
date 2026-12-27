"""Tests for Tier 2.7: queue overview, worker availability, task & resource leases."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from app import events, models
from app.database import SessionLocal
from app.models_leases import ResourceLease, TaskLease
from app.models import utcnow
from app.services_leases import expire_stale_leases

from .helpers import (
    auth,
    create_agent,
    create_project,
    create_task,
    issue_token,
    setup_admin,
)

SCOPES = ["tasks:read", "tasks:write", "messages:write"]


def _iso_parse(value: str) -> datetime:
    dt = datetime.fromisoformat(value)
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


@pytest.fixture()
def world(client):
    admin = setup_admin(client)
    token = admin["token"]
    project = create_project(client, token, name="FleetOps")
    a1 = create_agent(
        client,
        token,
        name="Scout One",
        role="worker",
        scopes=SCOPES,
        project_ids=[project["id"]],
    )
    a2 = create_agent(
        client,
        token,
        name="Forge Two",
        role="builder",
        scopes=SCOPES,
        project_ids=[project["id"]],
    )
    t1 = issue_token(client, token, a1["id"], {"scopes": SCOPES})["token"]
    t2 = issue_token(client, token, a2["id"], {"scopes": SCOPES})["token"]
    return {
        "admin": token,
        "project": project,
        "a1": a1,
        "a2": a2,
        "t1": t1,
        "t2": t2,
    }


def _set_agent_seen(agent_id: str, when) -> None:
    db = SessionLocal()
    try:
        agent = db.get(models.Agent, agent_id)
        agent.last_seen_at = when
        db.commit()
    finally:
        db.close()


def _set_task_lease_expiry(lease_id: str, when) -> None:
    db = SessionLocal()
    try:
        lease = db.get(TaskLease, lease_id)
        lease.expires_at = when
        db.commit()
    finally:
        db.close()


def _set_resource_lease_expiry(lease_id: str, when) -> None:
    db = SessionLocal()
    try:
        lease = db.get(ResourceLease, lease_id)
        lease.expires_at = when
        db.commit()
    finally:
        db.close()


# ---------------------------------------------------------------------------
# Authentication and route collision sanity
# ---------------------------------------------------------------------------


def test_unauthenticated_requests_rejected(client):
    assert client.get("/api/mc/leases").status_code == 401
    assert client.get("/api/mc/resource-leases").status_code == 401
    assert client.get("/api/mc/queue").status_code == 401
    assert client.get("/api/mc/workers/availability").status_code == 401
    assert client.post("/api/mc/tasks/missing/claim", json={}).status_code == 401
    assert client.post("/api/mc/resource-leases", json={"resource_key": "gpu:0"}).status_code == 401


# ---------------------------------------------------------------------------
# Task claim / renew / release / heartbeat
# ---------------------------------------------------------------------------


def test_agent_claim_starts_task_and_sets_ttl(client, world):
    task = create_task(client, world["admin"], world["project"]["id"], title="Write code")
    res = client.post(
        f"/api/mc/tasks/{task['id']}/claim",
        json={"ttl_seconds": 120},
        headers=auth(world["t1"]),
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["status"] == "active"
    assert body["effective_status"] == "active"
    assert body["agent_id"] == world["a1"]["id"]
    assert body["task_status"] == "in_progress"
    assert body["task_title"] == "Write code"
    assert body["agent_name"] == "Scout One"
    assert body["remaining_seconds"] <= 120 and body["remaining_seconds"] > 100
    assert _iso_parse(body["expires_at"]) > utcnow() + timedelta(seconds=100)

    fetched = client.get(f"/api/mc/tasks/{task['id']}", headers=auth(world["admin"])).json()
    assert fetched["status"] == "in_progress"
    assert fetched["assignee_agent_id"] == world["a1"]["id"]


def test_agent_claim_forces_self_ignoring_agent_id(client, world):
    task = create_task(client, world["admin"], world["project"]["id"])
    res = client.post(
        f"/api/mc/tasks/{task['id']}/claim",
        json={"agent_id": world["a2"]["id"]},
        headers=auth(world["t1"]),
    )
    assert res.status_code == 200, res.text
    assert res.json()["agent_id"] == world["a1"]["id"]


def test_reclaim_same_agent_is_idempotent_renew(client, world):
    task = create_task(client, world["admin"], world["project"]["id"])
    first = client.post(
        f"/api/mc/tasks/{task['id']}/claim", json={"ttl_seconds": 60}, headers=auth(world["t1"])
    ).json()
    second = client.post(
        f"/api/mc/tasks/{task['id']}/claim", json={"ttl_seconds": 600}, headers=auth(world["t1"])
    )
    assert second.status_code == 200
    body = second.json()
    assert body["id"] == first["id"]
    assert _iso_parse(body["expires_at"]) > _iso_parse(first["expires_at"]) + timedelta(seconds=400)

    listed = client.get("/api/mc/leases?status=all", headers=auth(world["admin"])).json()
    assert listed["total"] == 1
    assert len(listed["items"]) == 1


def test_cross_agent_claim_while_leased_conflict_and_missing_scope(client, world):
    task = create_task(client, world["admin"], world["project"]["id"])
    assert (
        client.post(f"/api/mc/tasks/{task['id']}/claim", json={}, headers=auth(world["t1"])).status_code
        == 200
    )
    conflict = client.post(
        f"/api/mc/tasks/{task['id']}/claim", json={}, headers=auth(world["t2"])
    )
    assert conflict.status_code == 409
    assert conflict.json()["detail"] == "Task is already leased by another agent"

    # Token without tasks:write cannot claim.
    narrow_token = issue_token(
        client, world["admin"], world["a2"]["id"], {"scopes": ["tasks:read"]}
    )["token"]
    forbidden = client.post(
        f"/api/mc/tasks/{task['id']}/claim", json={}, headers=auth(narrow_token)
    )
    assert forbidden.status_code == 403


def test_claim_terminal_task_and_assigned_to_other_agent(client, world):
    pid = world["project"]["id"]
    done_task = create_task(client, world["admin"], pid, title="Done task", status="done")
    res = client.post(
        f"/api/mc/tasks/{done_task['id']}/claim", json={}, headers=auth(world["t1"])
    )
    assert res.status_code == 409
    assert res.json()["detail"] == "Cannot claim a terminal task"

    for st in ("failed", "cancelled"):
        t = create_task(client, world["admin"], pid, title=f"Terminal {st}", status=st)
        assert (
            client.post(f"/api/mc/tasks/{t['id']}/claim", json={}, headers=auth(world["t1"])).status_code
            == 409
        )

    assigned = create_task(
        client, world["admin"], pid, title="Assigned elsewhere", assignee_agent_id=world["a2"]["id"]
    )
    res2 = client.post(
        f"/api/mc/tasks/{assigned['id']}/claim", json={}, headers=auth(world["t1"])
    )
    assert res2.status_code == 409
    assert res2.json()["detail"] == "Task is assigned to another agent"


def test_claim_invisible_foreign_project_task_returns_404(client, world):
    other_project = create_project(client, world["admin"], name="Secret Project")
    secret_task = create_task(client, world["admin"], other_project["id"], title="Secret")
    res = client.post(
        f"/api/mc/tasks/{secret_task['id']}/claim", json={}, headers=auth(world["t1"])
    )
    assert res.status_code == 404


def test_cross_agent_release_forbidden_own_release_queues_and_idempotent(client, world):
    task = create_task(client, world["admin"], world["project"]["id"])
    client.post(f"/api/mc/tasks/{task['id']}/claim", json={}, headers=auth(world["t1"]))

    other_release = client.post(
        f"/api/mc/tasks/{task['id']}/release", json={}, headers=auth(world["t2"])
    )
    assert other_release.status_code == 403

    # Release with no JSON body at all works.
    own = client.post(f"/api/mc/tasks/{task['id']}/release", headers=auth(world["t1"]))
    assert own.status_code == 200, own.text
    data = own.json()
    assert data["released"] is True
    assert data["lease"]["status"] == "released"
    assert data["lease"]["released_at"] is not None
    assert data["task_status"] == "queued"

    fetched = client.get(f"/api/mc/tasks/{task['id']}", headers=auth(world["t1"])).json()
    assert fetched["status"] == "queued"
    assert fetched["assignee_agent_id"] == world["a1"]["id"]

    again = client.post(f"/api/mc/tasks/{task['id']}/release", json={}, headers=auth(world["t1"]))
    assert again.status_code == 200
    assert again.json()["released"] is False
    assert again.json()["lease"] is None


def test_user_claim_requires_agent_id_and_can_reassign(client, world):
    task = create_task(
        client,
        world["admin"],
        world["project"]["id"],
        title="User delegated",
        assignee_agent_id=world["a2"]["id"],
    )
    url = f"/api/mc/tasks/{task['id']}/claim"
    assert client.post(url, json={}, headers=auth(world["admin"])).status_code == 400
    assert (
        client.post(url, json={"agent_id": "nonexistent"}, headers=auth(world["admin"])).status_code
        == 404
    )

    res = client.post(url, json={"agent_id": world["a1"]["id"], "ttl_seconds": 300}, headers=auth(world["admin"]))
    assert res.status_code == 200, res.text
    assert res.json()["agent_id"] == world["a1"]["id"]
    assert res.json()["task_status"] == "in_progress"
    fetched = client.get(f"/api/mc/tasks/{task['id']}", headers=auth(world["admin"])).json()
    assert fetched["assignee_agent_id"] == world["a1"]["id"]


def test_heartbeat_extends_expiry_and_rejects_released_or_cross_agent(client, world):
    task = create_task(client, world["admin"], world["project"]["id"])
    lease = client.post(
        f"/api/mc/tasks/{task['id']}/claim", json={"ttl_seconds": 15}, headers=auth(world["t1"])
    ).json()
    old_exp = _iso_parse(lease["expires_at"])

    cross = client.post(
        f"/api/mc/leases/{lease['id']}/heartbeat",
        json={"ttl_seconds": 60},
        headers=auth(world["t2"]),
    )
    assert cross.status_code == 403

    hb = client.post(
        f"/api/mc/leases/{lease['id']}/heartbeat",
        json={"ttl_seconds": 60},
        headers=auth(world["t1"]),
    )
    assert hb.status_code == 200, hb.text
    new_exp = _iso_parse(hb.json()["expires_at"])
    assert (new_exp - old_exp).total_seconds() >= 40
    hb_time = _iso_parse(hb.json()["heartbeat_at"])
    assert hb_time >= _iso_parse(lease["heartbeat_at"])

    # Query param TTL is also supported.
    hb2 = client.post(
        f"/api/mc/leases/{lease['id']}/heartbeat?ttl_seconds=90", headers=auth(world["t1"])
    )
    assert hb2.status_code == 200
    assert (_iso_parse(hb2.json()["expires_at"]) - new_exp).total_seconds() >= 25

    client.post(f"/api/mc/tasks/{task['id']}/release", json={}, headers=auth(world["t1"]))
    after_release = client.post(
        f"/api/mc/leases/{lease['id']}/heartbeat", json={}, headers=auth(world["t1"])
    )
    assert after_release.status_code == 409


def test_heartbeat_expired_lease_409(client, world):
    task = create_task(client, world["admin"], world["project"]["id"])
    lease = client.post(
        f"/api/mc/tasks/{task['id']}/claim", json={"ttl_seconds": 15}, headers=auth(world["t1"])
    ).json()
    _set_task_lease_expiry(lease["id"], utcnow() - timedelta(seconds=30))
    res = client.post(
        f"/api/mc/leases/{lease['id']}/heartbeat", json={}, headers=auth(world["t1"])
    )
    assert res.status_code == 409


# ---------------------------------------------------------------------------
# Expiry sweep, terminal auto-release, operator reclaim, list permissions
# ---------------------------------------------------------------------------


def test_lazy_expiry_requeues_task_keeps_owner_and_allows_reclaim(client, world):
    task1 = create_task(client, world["admin"], world["project"]["id"], title="Expiring")
    task2 = create_task(client, world["admin"], world["project"]["id"], title="Control")
    lease1 = client.post(
        f"/api/mc/tasks/{task1['id']}/claim", json={"ttl_seconds": 15}, headers=auth(world["t1"])
    ).json()
    lease2 = client.post(
        f"/api/mc/tasks/{task2['id']}/claim", json={"ttl_seconds": 300}, headers=auth(world["t2"])
    ).json()

    _set_task_lease_expiry(lease1["id"], utcnow() - timedelta(seconds=10))

    # Even before a write sweep, listing active leases must not show the expired one.
    active = client.get("/api/mc/leases?status=active", headers=auth(world["admin"])).json()
    assert [item["id"] for item in active["items"]] == [lease2["id"]]
    assert active["items"][0]["effective_status"] == "active"

    all_leases = client.get("/api/mc/leases?status=all", headers=auth(world["admin"])).json()
    by_id = {item["id"]: item for item in all_leases["items"]}
    assert by_id[lease1["id"]]["status"] == "expired"
    assert by_id[lease1["id"]]["effective_status"] == "expired"
    assert by_id[lease1["id"]]["remaining_seconds"] == 0

    expired_only = client.get("/api/mc/leases?status=expired", headers=auth(world["admin"])).json()
    assert expired_only["total"] == 1
    assert expired_only["items"][0]["id"] == lease1["id"]

    t1_after = client.get(f"/api/mc/tasks/{task1['id']}", headers=auth(world["admin"])).json()
    assert t1_after["status"] == "queued"
    assert t1_after["assignee_agent_id"] == world["a1"]["id"]

    t2_after = client.get(f"/api/mc/tasks/{task2['id']}", headers=auth(world["admin"])).json()
    assert t2_after["status"] == "in_progress"

    # Owner can re-claim and a different agent can also claim once unassigned conflict cleared.
    re_claim = client.post(f"/api/mc/tasks/{task1['id']}/claim", json={}, headers=auth(world["t1"]))
    assert re_claim.status_code == 200
    assert re_claim.json()["id"] != lease1["id"]
    assert re_claim.json()["task_status"] == "in_progress"


def test_expire_stale_leases_helper_and_terminal_sweep(client, world):
    task = create_task(client, world["admin"], world["project"]["id"])
    lease = client.post(
        f"/api/mc/tasks/{task['id']}/claim", json={"ttl_seconds": 15}, headers=auth(world["t1"])
    ).json()

    # Terminal status auto-releases active lease on next read.
    client.patch(
        f"/api/mc/tasks/{task['id']}", json={"status": "done"}, headers=auth(world["admin"])
    )
    active = client.get("/api/mc/leases?status=active", headers=auth(world["admin"])).json()
    assert active["total"] == 0
    all_rows = client.get("/api/mc/leases?status=all", headers=auth(world["admin"])).json()
    assert all_rows["items"][0]["status"] == "released"

    # Direct helper expiry marks row expired and stages changes.
    task2 = create_task(client, world["admin"], world["project"]["id"])
    lease2 = client.post(
        f"/api/mc/tasks/{task2['id']}/claim", json={"ttl_seconds": 15}, headers=auth(world["t1"])
    ).json()
    db = SessionLocal()
    try:
        row = db.get(TaskLease, lease2["id"])
        row.expires_at = utcnow() - timedelta(seconds=1)
        db.commit()
        changed = expire_stale_leases(db)
        db.commit()
        assert changed >= 1
        assert db.get(TaskLease, lease2["id"]).status == "expired"
    finally:
        db.close()


def test_operator_reclaim_returns_task_to_queue(client, world):
    task = create_task(client, world["admin"], world["project"]["id"])
    lease = client.post(
        f"/api/mc/tasks/{task['id']}/claim", json={}, headers=auth(world["t1"])
    ).json()

    # Agents cannot call operator reclaim endpoint.
    assert (
        client.post(
            f"/api/mc/leases/{lease['id']}/reclaim", headers=auth(world["t1"])
        ).status_code
        == 401
    )

    res = client.post(f"/api/mc/leases/{lease['id']}/reclaim", headers=auth(world["admin"]))
    assert res.status_code == 200, res.text
    assert res.json()["status"] == "released"
    assert res.json()["effective_status"] == "released"
    fetched = client.get(f"/api/mc/tasks/{task['id']}", headers=auth(world["admin"])).json()
    assert fetched["status"] == "queued"

    missing = client.post(
        f"/api/mc/leases/{'0'*36}/reclaim", headers=auth(world["admin"])
    )
    assert missing.status_code == 404


def test_list_leases_pagination_filters_and_agent_isolation(client, world):
    tasks = [
        create_task(client, world["admin"], world["project"]["id"], title=f"Task {i}")
        for i in range(3)
    ]
    client.post(f"/api/mc/tasks/{tasks[0]['id']}/claim", json={}, headers=auth(world["t1"]))
    client.post(f"/api/mc/tasks/{tasks[1]['id']}/claim", json={}, headers=auth(world["t1"]))
    client.post(f"/api/mc/tasks/{tasks[2]['id']}/claim", json={}, headers=auth(world["t2"]))

    page = client.get("/api/mc/leases?limit=1&offset=1", headers=auth(world["admin"])).json()
    assert page["total"] == 3
    assert len(page["items"]) == 1

    filtered = client.get(
        f"/api/mc/leases?agent_id={world['a2']['id']}", headers=auth(world["admin"])
    ).json()
    assert filtered["total"] == 1
    assert filtered["items"][0]["agent_id"] == world["a2"]["id"]

    # Agent passing another agent_id is still restricted to own leases.
    as_agent = client.get(
        f"/api/mc/leases?status=all&agent_id={world['a2']['id']}", headers=auth(world["t1"])
    ).json()
    assert as_agent["total"] == 2
    assert all(item["agent_id"] == world["a1"]["id"] for item in as_agent["items"])

    assert client.get("/api/mc/leases?status=bogus", headers=auth(world["admin"])).status_code == 422
    assert client.get("/api/mc/leases?limit=0", headers=auth(world["admin"])).status_code == 422


def test_audit_and_sse_published_for_lease_lifecycle(client, world):
    sub = events.subscribe(kind="operator")
    try:
        task = create_task(client, world["admin"], world["project"]["id"], title="Audited task")
        lease = client.post(
            f"/api/mc/tasks/{task['id']}/claim", json={}, headers=auth(world["t1"])
        ).json()
        client.post(
            f"/api/mc/tasks/{task['id']}/release", json={"reason": "done for now"}, headers=auth(world["t1"])
        )

        seen_types = []
        while not sub.queue.empty():
            seen_types.append(sub.queue.get_nowait()["type"])
        assert "lease.updated" in seen_types
        assert "task.updated" in seen_types
    finally:
        events.unsubscribe(sub)

    audit = client.get("/api/mc/audit?limit=100", headers=auth(world["admin"])).json()
    actions = {item["action"] for item in audit["items"]}
    assert "lease.claimed" in actions
    assert "lease.released" in actions
    assert world["t1"] not in str(audit)
    assert world["admin"] not in str(audit)


# ---------------------------------------------------------------------------
# Resource leases
# ---------------------------------------------------------------------------


def test_resource_lease_mutual_exclusion_renew_and_release(client, world):
    create = lambda key, token, **kw: client.post(
        "/api/mc/resource-leases", json={"resource_key": key, **kw}, headers=auth(token)
    )

    first = create("gpu:0", world["t1"], label="GPU 0", ttl_seconds=120)
    assert first.status_code == 201, first.text
    lid = first.json()["id"]
    assert first.json()["effective_status"] == "active"
    assert first.json()["agent_name"] == "Scout One"

    conflict = create("gpu:0", world["t2"])
    assert conflict.status_code == 409
    assert conflict.json()["detail"] == "Resource already leased by another agent"

    renew = create("gpu:0", world["t1"], ttl_seconds=900)
    assert renew.status_code in (200, 201)
    assert renew.json()["id"] == lid

    cross_release = client.post(
        f"/api/mc/resource-leases/{lid}/release", headers=auth(world["t2"])
    )
    assert cross_release.status_code == 403

    own_release = client.post(f"/api/mc/resource-leases/{lid}/release", headers=auth(world["t1"]))
    assert own_release.status_code == 200, own_release.text
    assert own_release.json()["released"] is True
    assert own_release.json()["lease"]["status"] == "released"

    again = client.post(f"/api/mc/resource-leases/{lid}/release", headers=auth(world["t1"]))
    assert again.status_code == 200
    assert again.json()["released"] is False

    after_free = create("gpu:0", world["t2"])
    assert after_free.status_code in (200, 201)
    assert after_free.json()["agent_id"] == world["a2"]["id"]


@pytest.mark.parametrize(
    "bad_key",
    ["", "gpu 0", " leading", "trailing ", "gpu\x00:0", "gpu\n0", "gpu$0", "a" * 201],
)
def test_resource_key_validation_rejects_spaces_control_chars(client, world, bad_key):
    res = client.post(
        "/api/mc/resource-leases",
        json={"resource_key": bad_key, "agent_id": world["a1"]["id"]},
        headers=auth(world["admin"]),
    )
    assert res.status_code in (400, 422)


@pytest.mark.parametrize("good_key", ["gpu:0", "browser-profile-1", "repo:main", "ns/file.key_1"])
def test_resource_key_accepts_valid_lock_names(client, world, good_key):
    res = client.post(
        "/api/mc/resource-leases",
        json={"resource_key": good_key},
        headers=auth(world["t1"]),
    )
    assert res.status_code == 201, res.text
    assert res.json()["resource_key"] == good_key


def test_user_resource_lease_requires_agent_and_validates_project(client, world):
    assert (
        client.post(
            "/api/mc/resource-leases", json={"resource_key": "gpu:2"}, headers=auth(world["admin"])
        ).status_code
        == 400
    )
    foreign_proj = create_project(client, world["admin"], name="Foreign P")
    db = SessionLocal()
    try:
        proj = db.get(models.Project, foreign_proj["id"])
        proj.agents = []  # no agent memberships; agent principal project check -> 404
        db.commit()
    finally:
        db.close()
    assert (
        client.post(
            "/api/mc/resource-leases",
            json={"resource_key": "gpu:2", "project_id": foreign_proj["id"]},
            headers=auth(world["t1"]),
        ).status_code
        == 404
    )

    res = client.post(
        "/api/mc/resource-leases",
        json={"resource_key": "gpu:2", "agent_id": world["a2"]["id"], "ttl_seconds": 600},
        headers=auth(world["admin"]),
    )
    assert res.status_code == 201
    assert res.json()["agent_id"] == world["a2"]["id"]


def test_resource_lease_expiry_frees_resource(client, world):
    r1 = client.post(
        "/api/mc/resource-leases",
        json={"resource_key": "repo:main", "ttl_seconds": 15},
        headers=auth(world["t1"]),
    ).json()
    _set_resource_lease_expiry(r1["id"], utcnow() - timedelta(seconds=5))

    # Different agent can acquire after TTL expiry even before an explicit release.
    r2 = client.post(
        "/api/mc/resource-leases",
        json={"resource_key": "repo:main", "ttl_seconds": 60},
        headers=auth(world["t2"]),
    )
    assert r2.status_code in (200, 201), r2.text
    assert r2.json()["agent_id"] == world["a2"]["id"]

    all_rows = client.get(
        "/api/mc/resource-leases?status=all", headers=auth(world["admin"])
    ).json()
    assert all_rows["total"] == 2
    old_row = next(item for item in all_rows["items"] if item["id"] == r1["id"])
    assert old_row["status"] == "expired"
    assert old_row["effective_status"] == "expired"


def test_agent_resource_lease_listing_scoped_to_self(client, world):
    client.post(
        "/api/mc/resource-leases", json={"resource_key": "gpu:1"}, headers=auth(world["t1"])
    )
    client.post(
        "/api/mc/resource-leases", json={"resource_key": "gpu:3"}, headers=auth(world["t2"])
    )
    mine = client.get(
        f"/api/mc/resource-leases?status=all&agent_id={world['a2']['id']}", headers=auth(world["t1"])
    ).json()
    assert mine["total"] == 1
    assert mine["items"][0]["resource_key"] == "gpu:1"
    assert mine["items"][0]["agent_id"] == world["a1"]["id"]

    admin_all = client.get("/api/mc/resource-leases", headers=auth(world["admin"])).json()
    assert admin_all["total"] == 2


# ---------------------------------------------------------------------------
# Queue overview & worker availability buckets
# ---------------------------------------------------------------------------


def test_queue_overview_ready_unassigned_and_workloads(client, world):
    pid = world["project"]["id"]
    ready1 = create_task(client, world["admin"], pid, title="Ready A")
    ready2 = create_task(client, world["admin"], pid, title="Ready B")
    assigned_q = create_task(
        client, world["admin"], pid, title="Assigned Q", assignee_agent_id=world["a1"]["id"]
    )
    create_task(
        client,
        world["admin"],
        pid,
        title="In prog",
        status="in_progress",
        assignee_agent_id=world["a2"]["id"],
    )
    create_task(
        client,
        world["admin"],
        pid,
        title="Blocked task",
        status="blocked",
        assignee_agent_id=world["a1"]["id"],
    )

    client.post(f"/api/mc/tasks/{assigned_q['id']}/claim", json={}, headers=auth(world["t1"]))
    # Release returns task to queued WITH assignee -> no longer ready_unassigned.
    client.post(f"/api/mc/tasks/{assigned_q['id']}/release", json={}, headers=auth(world["t1"]))
    # Re-claim to keep one active lease for workload accounting.
    client.post(f"/api/mc/tasks/{assigned_q['id']}/claim", json={}, headers=auth(world["t1"]))
    # Claim another unleased assigned task for active lease count without in_progress?
    # Instead create a separate task for agent2 and claim, then verify counts.

    res = client.get("/api/mc/queue", headers=auth(world["admin"]))
    assert res.status_code == 200, res.text
    q = res.json()
    ready_ids = {t["id"] for t in q["ready_unassigned"]}
    assert ready_ids == {ready1["id"], ready2["id"]}
    assert q["total_ready_unassigned"] == 2
    assert q["availability"]["ready_unassigned_count"] == 2

    workloads = {w["agent_id"]: w for w in q["workloads"]}
    assert workloads[world["a1"]["id"]]["queued_count"] == 0
    assert workloads[world["a1"]["id"]]["in_progress_count"] == 1
    assert workloads[world["a1"]["id"]]["blocked_count"] == 1
    assert workloads[world["a2"]["id"]]["in_progress_count"] == 1
    assert workloads[world["a1"]["id"]]["leased_task_count"] == 1

    av = q["availability"]
    assert av["agents_total"] == 2
    assert av["active_leases_count"] == 1
    assert "generated_at" in q


def test_queue_pagination_cap_and_created_at_order(client, world):
    pid = world["project"]["id"]
    created = [
        create_task(client, world["admin"], pid, title=f"Task {i}") for i in range(3)
    ]
    q = client.get("/api/mc/queue", headers=auth(world["admin"])).json()
    assert q["total_ready_unassigned"] == 3
    keys = [(t["created_at"], t["id"]) for t in q["ready_unassigned"]]
    assert keys == sorted(keys)
    assert {t["id"] for t in created} == {t["id"] for t in q["ready_unassigned"]}


def test_workers_availability_full_buckets(client, world):
    token = world["admin"]
    pid = world["project"]["id"]
    now = utcnow()

    free_agent = create_agent(client, token, name="Free Bot", role="scout", status="online")
    _set_agent_seen(free_agent["id"], now)

    busy_agent = create_agent(client, token, name="Busy Bot", role="builder", status="online")
    _set_agent_seen(busy_agent["id"], now)
    create_task(
        client, token, pid, title="Busy work", status="in_progress", assignee_agent_id=busy_agent["id"]
    )

    # Agent with active task lease whose task is blocked (still has active lease -> busy).
    lease_busy_agent = create_agent(client, token, name="Lease Bot", status="online")
    _set_agent_seen(lease_busy_agent["id"], now)
    lt = create_task(client, token, pid, title="Lease held task", status="blocked")
    db = SessionLocal()
    try:
        db.add(
            TaskLease(
                task_id=lt["id"],
                agent_id=lease_busy_agent["id"],
                project_id=pid,
                expires_at=now + timedelta(minutes=10),
                status="active",
            )
        )
        db.commit()
    finally:
        db.close()

    offline_agent = create_agent(client, token, name="Offline Bot", status="online")
    _set_agent_seen(offline_agent["id"], now - timedelta(hours=2))

    never_agent = create_agent(client, token, name="Never Bot", status="never_connected")

    disabled_agent = create_agent(client, token, name="Disabled Bot", status="disabled")
    _set_agent_seen(disabled_agent["id"], now)

    res = client.get("/api/mc/workers/availability", headers=auth(token))
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["total"] >= 6
    by_id = {item["agent_id"]: item for item in data["items"]}

    f = by_id[free_agent["id"]]
    assert f["availability"] == "free"
    assert f["status"] == "online"
    assert f["agent_name"] == "Free Bot"
    assert f["role"] == "scout"
    assert f["in_progress_tasks"] == []
    assert f["last_heartbeat_age_seconds"] is not None and f["last_heartbeat_age_seconds"] < 60

    b = by_id[busy_agent["id"]]
    assert b["availability"] == "busy"
    assert len(b["in_progress_tasks"]) == 1
    assert b["in_progress_tasks"][0]["title"] == "Busy work"

    lb = by_id[lease_busy_agent["id"]]
    assert lb["availability"] == "busy"
    assert lb["active_leases_count"] == 1
    assert lb["in_progress_tasks"] == []

    assert by_id[offline_agent["id"]]["availability"] == "offline"
    assert by_id[never_agent["id"]]["availability"] == "offline"
    assert by_id[disabled_agent["id"]]["availability"] == "disabled"
