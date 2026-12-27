"""Tests for Wave-2 W11 queue auto-dispatch and atomic task claim."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from typing import List

from app import models
from app.database import SessionLocal
from app.models import utcnow
from app.services_dispatch import claim_next_for_agent
from tests.helpers import (
    auth,
    create_agent,
    create_project,
    create_task,
    issue_token,
    setup_admin,
)


def _agent_token(client, admin_token: str, name: str, project_ids: List[str], scopes=None, role="worker"):
    agent = create_agent(
        client,
        admin_token,
        name=name,
        role=role,
        project_ids=project_ids,
        scopes=scopes or ["tasks:read", "tasks:write"],
    )
    tok_payload = {"scopes": scopes} if scopes is not None else None
    tok = issue_token(client, admin_token, agent["id"], tok_payload)["token"]
    return agent, tok


def _set_online(agent_id: str, online: bool = True) -> None:
    db = SessionLocal()
    try:
        agent = db.get(models.Agent, agent_id)
        assert agent is not None
        if online:
            agent.status = "online"
            agent.last_seen_at = utcnow()
        else:
            agent.status = "offline"
            agent.last_seen_at = utcnow() - timedelta(hours=2)
        db.commit()
    finally:
        db.close()


def test_claim_priority_and_age_order(client):
    admin = setup_admin(client)
    tok = admin["token"]
    proj = create_project(client, tok, name="PriorityProj")
    pid = proj["id"]

    t_low = create_task(client, tok, pid, title="low", priority="low")
    t_normal1 = create_task(client, tok, pid, title="normal1", priority="normal")
    t_high = create_task(client, tok, pid, title="high", priority="high")
    t_normal2 = create_task(client, tok, pid, title="normal2", priority="normal")
    t_urgent = create_task(client, tok, pid, title="urgent", priority="urgent")

    base_time = utcnow() - timedelta(minutes=30)
    db = SessionLocal()
    try:
        for i, task_id in enumerate([t_low["id"], t_normal1["id"], t_high["id"], t_normal2["id"], t_urgent["id"]]):
            row = db.get(models.Task, task_id)
            row.created_at = base_time + timedelta(minutes=i)
        db.commit()
    finally:
        db.close()

    agent, atok = _agent_token(client, tok, "Claimer", [pid])

    expected_order = [t_urgent["id"], t_high["id"], t_normal1["id"], t_normal2["id"], t_low["id"]]
    claimed = []
    for expected_id in expected_order:
        res = client.post("/api/mc/tasks/claim-next", json={}, headers=auth(atok))
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["id"] == expected_id
        assert body["status"] == "in_progress"
        assert body["assignee_agent_id"] == agent["id"]
        claimed.append(body["id"])

    assert claimed == expected_order
    empty = client.post("/api/mc/tasks/claim-next", json={}, headers=auth(atok))
    assert empty.status_code == 404
    assert empty.json()["detail"] == "No eligible queued task available"

    db = SessionLocal()
    try:
        audits = db.query(models.AuditEvent).filter(models.AuditEvent.action == "task.claimed").all()
        assert len(audits) == 5
        assert all(a.actor_id == agent["id"] and a.actor_type == "agent" for a in audits)
    finally:
        db.close()


def test_claim_membership_scope_and_agent_id_rules(client):
    admin = setup_admin(client)
    tok = admin["token"]
    p1 = create_project(client, tok, name="P1")
    p2 = create_project(client, tok, name="P2")

    t1 = create_task(client, tok, p1["id"], title="P1 task", priority="high")
    t2 = create_task(client, tok, p2["id"], title="P2 task", priority="urgent")

    agent1, atok1 = _agent_token(client, tok, "Agent1", [p1["id"]])

    # Non-member project_id -> 404 non-disclosure, zero mutation
    res = client.post(
        "/api/mc/tasks/claim-next",
        json={"project_id": p2["id"]},
        headers=auth(atok1),
    )
    assert res.status_code == 404
    assert res.json()["detail"] == "Project not found"

    # Nonexistent project_id for agent is also 404 (not a member project)
    res_missing = client.post(
        "/api/mc/tasks/claim-next",
        json={"project_id": "nonexistent-project"},
        headers=auth(atok1),
    )
    assert res_missing.status_code == 404

    # Agent passing another agent_id in body is forced to self
    agent2, _ = _agent_token(client, tok, "Agent2", [p1["id"]])
    res_self = client.post(
        "/api/mc/tasks/claim-next",
        json={"agent_id": agent2["id"]},
        headers=auth(atok1),
    )
    assert res_self.status_code == 200
    assert res_self.json()["id"] == t1["id"]
    assert res_self.json()["assignee_agent_id"] == agent1["id"]

    # Only P1 task was claimed; P2 task is still unassigned
    db = SessionLocal()
    try:
        assert db.get(models.Task, t2["id"]).status == "queued"
        assert db.get(models.Task, t2["id"]).assignee_agent_id is None
    finally:
        db.close()

    # Agent with zero member projects gets 404 empty queue
    _, atok_orphan = _agent_token(client, tok, "Orphan", [])
    orphan_res = client.post("/api/mc/tasks/claim-next", json={}, headers=auth(atok_orphan))
    assert orphan_res.status_code == 404
    assert orphan_res.json()["detail"] == "No eligible queued task available"


def test_claim_agent_without_tasks_write_forbidden_zero_mutation(client):
    admin = setup_admin(client)
    tok = admin["token"]
    proj = create_project(client, tok, name="SecureProj")
    task = create_task(client, tok, proj["id"], title="Protected")
    agent, atok = _agent_token(
        client, tok, "ReadOnly", [proj["id"]], scopes=["tasks:read"]
    )

    res = client.post("/api/mc/tasks/claim-next", json={}, headers=auth(atok))
    assert res.status_code == 403

    # Agent calling /dispatch/run without tasks:write is also 403
    run_res = client.post("/api/mc/dispatch/run", json={}, headers=auth(atok))
    assert run_res.status_code == 403

    db = SessionLocal()
    try:
        row = db.get(models.Task, task["id"])
        assert row.status == "queued"
        assert row.assignee_agent_id is None
        audits = db.query(models.AuditEvent).filter(models.AuditEvent.action == "task.claimed").all()
        assert len(audits) == 0
    finally:
        db.close()


def test_claim_human_rules_and_service_flush_contract(client):
    admin = setup_admin(client)
    tok = admin["token"]
    p1 = create_project(client, tok, name="HP1")
    p2 = create_project(client, tok, name="HP2")
    t1 = create_task(client, tok, p1["id"], title="Human claim target")
    create_task(client, tok, p2["id"], title="Other project task")

    agent, _ = _agent_token(client, tok, "HumanTarget", [p1["id"]])

    # Human without agent_id -> 422
    no_agent = client.post("/api/mc/tasks/claim-next", json={}, headers=auth(tok))
    assert no_agent.status_code == 422
    no_body = client.post("/api/mc/tasks/claim-next", headers=auth(tok))
    assert no_body.status_code == 422

    # Nonexistent agent_id -> 404
    bad_agent = client.post(
        "/api/mc/tasks/claim-next",
        json={"agent_id": "missing-agent"},
        headers=auth(tok),
    )
    assert bad_agent.status_code == 404

    # Human requesting non-member project for that agent -> 404
    wrong_scope = client.post(
        "/api/mc/tasks/claim-next",
        json={"agent_id": agent["id"], "project_id": p2["id"]},
        headers=auth(tok),
    )
    assert wrong_scope.status_code == 404

    # Human with valid agent_id succeeds
    ok = client.post(
        "/api/mc/tasks/claim-next",
        json={"agent_id": agent["id"], "project_id": p1["id"]},
        headers=auth(tok),
    )
    assert ok.status_code == 200
    assert ok.json()["id"] == t1["id"]
    assert ok.json()["assignee_agent_id"] == agent["id"]
    assert ok.json()["status"] == "in_progress"

    # Helper flushes only: does not commit by itself
    t3 = create_task(client, tok, p1["id"], title="Uncommitted claim check")
    db = SessionLocal()
    try:
        a_obj = db.get(models.Agent, agent["id"])
        claimed = claim_next_for_agent(db, a_obj, project_id=p1["id"])
        assert claimed is not None and claimed.id == t3["id"]
        assert claimed.assignee_agent_id == agent["id"]
        db.rollback()
    finally:
        db.close()

    db = SessionLocal()
    try:
        row = db.get(models.Task, t3["id"])
        assert row.status == "queued"
        assert row.assignee_agent_id is None
    finally:
        db.close()


def test_claim_concurrency_race_http(client):
    admin = setup_admin(client)
    tok = admin["token"]
    proj = create_project(client, tok, name="RaceProj")
    pid = proj["id"]

    for i in range(3):
        create_task(client, tok, pid, title=f"Race task {i}", priority="normal")

    # 8 concurrent requests spread across 3 competing agent identities
    racer_tokens = []
    racer_agent_ids = []
    for i in range(3):
        a, at = _agent_token(client, tok, f"Competitor{i}", [pid])
        racer_agent_ids.append(a["id"])
        racer_tokens.append(at)
    eight_tokens = [racer_tokens[i % 3] for i in range(8)]

    def attempt(atok: str):
        res = client.post("/api/mc/tasks/claim-next", json={"project_id": pid}, headers=auth(atok))
        return res.status_code, res.json()

    with ThreadPoolExecutor(max_workers=8) as ex:
        results = list(ex.map(attempt, eight_tokens))

    statuses = [code for code, _ in results]
    assert set(statuses) <= {200, 404}, results

    successes = [body for code, body in results if code == 200]
    claimed_ids = [body["id"] for body in successes]
    assert len(successes) == 3, results
    assert len(set(claimed_ids)) == 3
    for body in successes:
        assert body["assignee_agent_id"] in racer_agent_ids

    db = SessionLocal()
    try:
        rows = db.query(models.Task).filter(models.Task.project_id == pid).all()
        assigned = [r for r in rows if r.assignee_agent_id is not None]
        assert len(assigned) == 3
        assert all(r.status == "in_progress" for r in assigned)
        assert len({r.assignee_agent_id for r in assigned}) <= 3
        # Total assigned tasks across whole DB is exactly the 3 competing tasks
        all_assigned = db.query(models.Task).filter(models.Task.assignee_agent_id.isnot(None)).all()
        assert len(all_assigned) == 3
    finally:
        db.close()


def test_claim_concurrency_direct_sessions_single_task(client):
    admin = setup_admin(client)
    tok = admin["token"]
    proj = create_project(client, tok, name="DirectRace")
    task = create_task(client, tok, proj["id"], title="OnlyOne")
    agent, _ = _agent_token(client, tok, "DirectAgent", [proj["id"]])

    def worker(_: int):
        db = SessionLocal()
        try:
            a = db.get(models.Agent, agent["id"])
            claimed = claim_next_for_agent(db, a)
            if claimed is None:
                db.rollback()
                return None
            cid = claimed.id
            db.commit()
            return cid
        finally:
            db.close()

    with ThreadPoolExecutor(max_workers=8) as ex:
        outcomes = list(ex.map(worker, range(8)))

    winners = [c for c in outcomes if c is not None]
    assert winners == [task["id"]]


def test_dispatch_run_online_members_only_and_idempotent(client):
    admin = setup_admin(client)
    tok = admin["token"]
    p1 = create_project(client, tok, name="DispatchP1")
    p2 = create_project(client, tok, name="DispatchP2")

    online_a1 = create_agent(client, tok, name="OnlineA1", role="worker", project_ids=[p1["id"]])
    online_a2 = create_agent(client, tok, name="OnlineA2", role="worker", project_ids=[p1["id"]])
    offline_a = create_agent(client, tok, name="OfflineA", role="worker", project_ids=[p1["id"]])
    nonmember_online = create_agent(client, tok, name="NonMemberOnline", role="worker", project_ids=[p2["id"]])

    _set_online(online_a1["id"], True)
    _set_online(online_a2["id"], True)
    _set_online(offline_a["id"], False)
    _set_online(nonmember_online["id"], True)

    tasks_p1 = [
        create_task(client, tok, p1["id"], title=f"P1 task {i}", priority="high" if i == 0 else "normal")
        for i in range(4)
    ]
    task_p2 = create_task(client, tok, p2["id"], title="P2 unassigned")

    res = client.post(
        "/api/mc/dispatch/run",
        json={"project_id": p1["id"]},
        headers=auth(tok),
    )
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["count"] == 4
    assert len(data["assigned"]) == 4
    assigned_ids = {t["id"] for t in data["assigned"]}
    assert assigned_ids == {t["id"] for t in tasks_p1}

    for t in data["assigned"]:
        assert t["assignee_agent_id"] in {online_a1["id"], online_a2["id"]}
        assert t["status"] == "queued"

    # Load balanced across the two online agents (2 each)
    counts = {}
    for t in data["assigned"]:
        counts[t["assignee_agent_id"]] = counts.get(t["assignee_agent_id"], 0) + 1
    assert counts == {online_a1["id"]: 2, online_a2["id"]: 2}

    # P2 task untouched, offline agent got nothing
    db = SessionLocal()
    try:
        assert db.get(models.Task, task_p2["id"]).assignee_agent_id is None
        offline_tasks = (
            db.query(models.Task)
            .filter(models.Task.assignee_agent_id == offline_a["id"])
            .all()
        )
        assert len(offline_tasks) == 0
    finally:
        db.close()

    # Second run is a no-op: count == 0
    second = client.post(
        "/api/mc/dispatch/run",
        json={"project_id": p1["id"]},
        headers=auth(tok),
    )
    assert second.status_code == 200
    assert second.json() == {"assigned": [], "count": 0}

    # Run without project_id only assigns P2 task if P2 has online member; here P2's only member is online
    # Add an offline-only project P3: tasks remain unassigned
    p3 = create_project(client, tok, name="DispatchP3")
    offline_only = create_agent(client, tok, name="OfflineOnly", project_ids=[p3["id"]])
    _set_online(offline_only["id"], False)
    t3 = create_task(client, tok, p3["id"], title="Stuck task")
    run3 = client.post("/api/mc/dispatch/run", json={"project_id": p3["id"]}, headers=auth(tok))
    assert run3.status_code == 200
    assert run3.json() == {"assigned": [], "count": 0}
    db = SessionLocal()
    try:
        assert db.get(models.Task, t3["id"]).assignee_agent_id is None
    finally:
        db.close()
    assert nonmember_online["id"] not in counts


def test_dispatch_run_agent_authorization_and_limits(client):
    admin = setup_admin(client)
    tok = admin["token"]
    p1 = create_project(client, tok, name="AP1")
    p2 = create_project(client, tok, name="AP2")

    worker_agent, worker_tok = _agent_token(
        client, tok, "PlainWorker", [p1["id"]], scopes=["tasks:write"], role="worker"
    )
    _set_online(worker_agent["id"], True)

    t1 = create_task(client, tok, p1["id"], title="T1", priority="low")
    t2 = create_task(client, tok, p1["id"], title="T2", priority="urgent")
    t_p2 = create_task(client, tok, p2["id"], title="P2 task")

    # Non-manager agent -> 403 before work even with tasks:write
    res_worker = client.post("/api/mc/dispatch/run", json={}, headers=auth(worker_tok))
    assert res_worker.status_code == 403

    # Manager without tasks:write -> 403
    _, mgr_no_scope_tok = _agent_token(
        client, tok, "MgrNoScope", [p1["id"]], scopes=["tasks:read"], role="coordinator"
    )
    res_mgr_scope = client.post("/api/mc/dispatch/run", json={}, headers=auth(mgr_no_scope_tok))
    assert res_mgr_scope.status_code == 403

    # Manager with tasks:write succeeds, scoped to member projects
    mgr, mgr_tok = _agent_token(
        client, tok, "Mgr", [p1["id"]], scopes=["tasks:write"], role="coordinator"
    )
    bad_scope = client.post(
        "/api/mc/dispatch/run", json={"project_id": p2["id"]}, headers=auth(mgr_tok)
    )
    assert bad_scope.status_code == 404

    # Invalid limit -> 422
    assert client.post("/api/mc/dispatch/run", json={"limit": 0}, headers=auth(tok)).status_code == 422
    assert client.post("/api/mc/dispatch/run", json={"limit": 201}, headers=auth(tok)).status_code == 422

    # limit=1 assigns only highest priority task
    run1 = client.post("/api/mc/dispatch/run", json={"limit": 1}, headers=auth(mgr_tok))
    assert run1.status_code == 200
    assert run1.json()["count"] == 1
    assert run1.json()["assigned"][0]["id"] == t2["id"]
    assert run1.json()["assigned"][0]["assignee_agent_id"] in {worker_agent["id"], mgr["id"]}

    db = SessionLocal()
    try:
        assert db.get(models.Task, t1["id"]).assignee_agent_id is None
        assert db.get(models.Task, t_p2["id"]).assignee_agent_id is None
    finally:
        db.close()
