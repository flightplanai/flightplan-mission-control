"""Tests for W33 agent blueprints and reversible demo fleet seeder."""

from __future__ import annotations

from sqlalchemy import func, select

from app import models
from app.database import SessionLocal
from app.models_knowledge import KnowledgeDoc
from app.models_memory_models import MemoryItem
from app.models_reviews import CompletionReceipt, TaskReviewEvent
from app.models_schedules import Schedule
from app.services_blueprints import BLUEPRINTS, DEMO_MARKER, DEMO_SLUGS

from .helpers import auth, create_agent, create_project, create_task, issue_token, setup_admin

EXPECTED_BLUEPRINT_KEYS = [
    "release-manager",
    "security-auditor",
    "research-analyst",
    "qa-reviewer",
    "devops-oncall",
    "knowledge-curator",
]
CATALOG_DICT_KEYS = {
    "key",
    "name",
    "tagline",
    "description",
    "role",
    "scopes",
    "model_provider",
    "model_id",
    "instructions",
    "sample_tasks",
    "starter_schedule",
}
ALLOWED_SCOPES = {
    "tasks:read",
    "tasks:write",
    "messages:read",
    "messages:write",
    "approvals:request",
}


def _agent_token(client, admin_token, name="External Bot"):
    project = create_project(client, admin_token, f"{name} Project")
    agent = create_agent(
        client,
        admin_token,
        name,
        role="worker",
        project_ids=[project["id"]],
        scopes=list(ALLOWED_SCOPES),
    )
    tok = issue_token(client, admin_token, agent["id"], {"scopes": list(ALLOWED_SCOPES)})["token"]
    return tok, agent, project


def test_catalog_shape_and_list_endpoint(client, monkeypatch):
    assert [bp["key"] for bp in BLUEPRINTS] == EXPECTED_BLUEPRINT_KEYS
    for bp in BLUEPRINTS:
        assert set(bp.keys()) == CATALOG_DICT_KEYS
        assert bp["role"] == "worker"
        assert bp["model_provider"] == "openai_compatible"
        assert bp["model_id"] == "TEE/deepseek-v4.1-flash"
        assert set(bp["scopes"]) <= ALLOWED_SCOPES and bp["scopes"]
        assert len(bp["instructions"].split("\n\n")) >= 2
        assert len(bp["sample_tasks"]) == 3
        for st in bp["sample_tasks"]:
            assert set(st.keys()) == {"title", "description", "priority"}
            assert st["priority"] in {"low", "normal", "high", "urgent"}
        sched = bp["starter_schedule"]
        assert set(sched.keys()) == {"name", "cron_expr", "timezone", "prompt"}
        assert sched["timezone"] == "UTC"
        assert len(sched["cron_expr"].split()) == 5

    admin = setup_admin(client)["token"]
    monkeypatch.setenv("FMC_DEFAULT_MODEL_ID", "custom/env-model:7b")
    resp = client.get("/api/mc/blueprints", headers=auth(admin))
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["total"] == 6
    assert [item["key"] for item in body["items"]] == EXPECTED_BLUEPRINT_KEYS
    for item in body["items"]:
        assert item["model_id"] == "custom/env-model:7b"
        assert item["model_provider"] == "openai_compatible"
        assert len(item["sample_tasks"]) == 3
    monkeypatch.delenv("FMC_DEFAULT_MODEL_ID")
    again = client.get("/api/mc/blueprints", headers=auth(admin)).json()
    assert all(i["model_id"] == "TEE/deepseek-v4.1-flash" for i in again["items"])


def test_human_only_auth_and_agent_403_everywhere(client):
    admin = setup_admin(client)["token"]
    bot_token, _, project = _agent_token(client, admin)

    assert client.get("/api/mc/blueprints").status_code == 401
    assert client.get("/api/mc/demo-seed/status").status_code == 401
    assert client.post("/api/mc/demo-seed").status_code == 401
    assert client.delete("/api/mc/demo-seed").status_code == 401

    assert client.get("/api/mc/blueprints", headers=auth(bot_token)).status_code == 403
    assert (
        client.post(
            "/api/mc/blueprints/release-manager/deploy",
            json={"project_id": project["id"]},
            headers=auth(bot_token),
        ).status_code
        == 403
    )
    assert client.get("/api/mc/demo-seed/status", headers=auth(bot_token)).status_code == 403
    assert client.post("/api/mc/demo-seed", json={}, headers=auth(bot_token)).status_code == 403
    assert client.delete("/api/mc/demo-seed", headers=auth(bot_token)).status_code == 403


def test_deploy_validation_errors(client):
    admin = setup_admin(client)["token"]
    proj = create_project(client, admin, "Existing Target")
    h = auth(admin)

    assert client.post("/api/mc/blueprints/release-manager/deploy", json={}, headers=h).status_code == 422
    assert (
        client.post(
            "/api/mc/blueprints/release-manager/deploy",
            json={"project_id": proj["id"], "new_project_name": "Both Given"},
            headers=h,
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/mc/blueprints/release-manager/deploy",
            json={"new_project_name": "   "},
            headers=h,
        ).status_code
        == 422
    )
    # extra="forbid": secret/base_url overrides must be rejected with 422.
    assert (
        client.post(
            "/api/mc/blueprints/release-manager/deploy",
            json={"project_id": proj["id"], "base_url": "http://evil.example"},
            headers=h,
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/mc/blueprints/not-a-real-blueprint/deploy",
            json={"project_id": proj["id"]},
            headers=h,
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/mc/blueprints/release-manager/deploy",
            json={"project_id": "00000000-0000-0000-0000-000000000000"},
            headers=h,
        ).status_code
        == 404
    )


def test_deploy_into_new_project_with_schedule_memory_and_suffix(client, monkeypatch):
    admin = setup_admin(client)["token"]
    h = auth(admin)
    monkeypatch.setenv("FMC_DEFAULT_MODEL_ID", "TEE/test-model-override")

    resp = client.post(
        "/api/mc/blueprints/release-manager/deploy",
        json={
            "new_project_name": "Northstar Launch Squad",
            "name_override": "Launch Lead",
            "with_starter_tasks": True,
            "with_schedule": True,
            "seed_instructions_memory": True,
        },
        headers=h,
    )
    assert resp.status_code == 201, resp.text
    data = resp.json()
    assert data["blueprint_key"] == "release-manager"
    assert data["project_created"] is True
    assert data["tasks_created"] == 3
    assert len(data["task_ids"]) == 3
    assert data["schedule_created"] is True and data["schedule_id"]
    assert data["memory_created"] is True
    assert data["agent"]["name"] == "Launch Lead"
    assert data["agent"]["status"] == "offline"
    assert data["agent"]["role"] == "worker"
    assert data["agent"]["model_id"] == "TEE/test-model-override"
    assert data["agent"]["project_ids"] == [data["project_id"]]
    assert set(data["agent"]["scopes"]) == set(BLUEPRINTS[0]["scopes"])

    db = SessionLocal()
    try:
        project = db.get(models.Project, data["project_id"])
        assert project is not None and project.slug
        assert project.require_review is False and project.auto_dispatch is True
        agent = db.get(models.Agent, data["agent"]["id"])
        assert agent is not None
        assert [p.id for p in agent.projects] == [project.id]  # relationship membership!
        tasks = list(db.scalars(select(models.Task).where(models.Task.project_id == project.id)).all())
        assert len(tasks) == 3
        assert {t.priority for t in tasks} == {st["priority"] for st in BLUEPRINTS[0]["sample_tasks"]}
        assert all(t.status == "queued" and t.assignee_agent_id == agent.id for t in tasks)
        assert all("playbook" in t.description.lower() for t in tasks)
        sched = db.get(Schedule, data["schedule_id"])
        assert sched is not None and sched.enabled is True and sched.next_run_at is not None
        assert sched.assignee_agent_id == agent.id and sched.project_id == project.id
        mems = list(db.scalars(select(MemoryItem).where(MemoryItem.project_id == project.id)).all())
        assert len(mems) == 1 and mems[0].kind == "preference"
        assert BLUEPRINTS[0]["instructions"].split("\n\n")[0] in mems[0].content
        audit_actions = list(db.scalars(select(models.AuditEvent.action)).all())
        assert "blueprint.deployed" in audit_actions
    finally:
        db.close()

    # Same name_override collides -> deterministic -2 auto-suffix instead of error.
    second = client.post(
        "/api/mc/blueprints/release-manager/deploy",
        json={"new_project_name": "Northstar Launch Squad", "name_override": "Launch Lead"},
        headers=h,
    )
    assert second.status_code == 201, second.text
    sdata = second.json()
    assert sdata["agent"]["name"] == "Launch Lead-2"
    assert sdata["agent"]["id"] != data["agent"]["id"]
    assert sdata["schedule_created"] is False and sdata["schedule_id"] is None

    # Deploy into existing project with starter options disabled.
    existing = create_project(client, admin, "Target Project")
    third = client.post(
        "/api/mc/blueprints/qa-reviewer/deploy",
        json={
            "project_id": existing["id"],
            "with_starter_tasks": False,
            "with_schedule": False,
            "seed_instructions_memory": False,
        },
        headers=h,
    )
    assert third.status_code == 201, third.text
    tdata = third.json()
    assert tdata["project_created"] is False and tdata["project_id"] == existing["id"]
    assert tdata["tasks_created"] == 0 and tdata["task_ids"] == []
    assert tdata["schedule_created"] is False and tdata["memory_created"] is False
    assert tdata["agent"]["project_ids"] == [existing["id"]]


def _all_counts(db):
    return {
        "projects": db.scalar(select(func.count()).select_from(models.Project)),
        "agents": db.scalar(select(func.count()).select_from(models.Agent)),
        "tasks": db.scalar(select(func.count()).select_from(models.Task)),
        "docs": db.scalar(select(func.count()).select_from(KnowledgeDoc)),
        "memories": db.scalar(select(func.count()).select_from(MemoryItem)),
        "schedules": db.scalar(select(func.count()).select_from(Schedule)),
    }


def test_demo_seed_idempotency_fts_review_queue_and_non_demo_isolation(client):
    admin = setup_admin(client)["token"]
    h = auth(admin)

    # Create real non-demo rows beforehand that must survive DELETE untouched.
    keep_project = create_project(client, admin, "Customer Production", require_review=True)
    keep_agent = create_agent(
        client,
        admin,
        "Real Customer Agent",
        role="worker",
        project_ids=[keep_project["id"]],
        scopes=["tasks:read", "tasks:write"],
    )
    keep_task = create_task(
        client,
        admin,
        keep_project["id"],
        title="Customer invoice reconciliation",
        description="Real customer task",
    )
    # Even a non-demo agent that happens to share a demo-* name in a non-demo project survives.
    decoy_agent = create_agent(
        client,
        admin,
        "demo-ops-analyst",
        role="worker",
        project_ids=[keep_project["id"]],
        scopes=["tasks:read"],
    )

    status0 = client.get("/api/mc/demo-seed/status", headers=h)
    assert status0.status_code == 200
    assert status0.json()["seeded"] is False
    assert status0.json()["demo_project_ids"] == []

    r1 = client.post("/api/mc/demo-seed", headers=h)  # optional body omitted entirely
    assert r1.status_code == 200, r1.text
    b1 = r1.json()
    assert b1["seeded"] is True and b1["created"] is True
    c1 = b1["counts"]
    assert c1["projects"] == 2
    assert c1["agents"] == 4
    assert c1["tasks"] == 14
    assert c1["docs"] == 4
    assert c1["memories"] == 3
    assert c1["schedules"] == 1
    assert len(b1["demo_project_ids"]) == 2

    status1 = client.get("/api/mc/demo-seed/status", headers=h).json()
    assert status1["seeded"] is True and status1["counts"] == c1
    assert status1["demo_project_ids"] == b1["demo_project_ids"]

    db = SessionLocal()
    try:
        demo_projects = list(db.scalars(select(models.Project).where(models.Project.slug.in_(DEMO_SLUGS))).all())
        assert len(demo_projects) == 2
        by_slug = {p.slug: p for p in demo_projects}
        pl = by_slug["demo-product-launch"]
        pr = by_slug["demo-platform-reliability"]
        assert DEMO_MARKER in pl.description and DEMO_MARKER in pr.description
        assert pl.require_review is True and pl.auto_dispatch is False
        assert pr.require_review is False and pr.auto_dispatch is False

        # demo-risk-scout belongs to BOTH demo projects via relationship membership.
        risk_agents = [
            a
            for a in db.scalars(select(models.Agent).where(models.Agent.name == "demo-risk-scout")).all()
            if pl.id in {p.id for p in a.projects}
        ]
        assert len(risk_agents) == 1
        assert {p.id for p in risk_agents[0].projects} == {pl.id, pr.id}

        # All 4 demo agents are honest offline and configured for openai_compatible.
        for aname in ("demo-launch-reviewer", "demo-release-writer", "demo-risk-scout", "demo-ops-analyst"):
            rows = [a for a in db.scalars(select(models.Agent).where(models.Agent.name == aname)).all() if {p.id for p in a.projects} & {pl.id, pr.id}]
            assert len(rows) == 1
            a = rows[0]
            assert a.status == "offline" and a.model_provider == "openai_compatible"
            assert a.model_id and set(a.scopes) <= ALLOWED_SCOPES

        sched = db.scalar(select(Schedule).where(Schedule.project_id.in_([pl.id, pr.id])))
        assert sched is not None and sched.enabled is False and sched.cron_expr == "0 9 * * 1"
        assert sched.next_run_at is not None
        baseline = _all_counts(db)
        review_task_ids = list(
            db.scalars(select(models.Task.id).where(models.Task.project_id == pl.id, models.Task.status == "review")).all()
        )
        assert len(review_task_ids) == 3
    finally:
        db.close()

    # Knowledge list & FTS search see demo docs.
    kl = client.get("/api/mc/knowledge", headers=h).json()
    assert kl["total"] >= 4
    assert sum(1 for i in kl["items"] if i["title"] == "Northstar Launch Brief") == 1
    ks = client.get("/api/mc/knowledge/search", params={"q": "Blue Harbor"}, headers=h).json()
    assert ks["total"] >= 1
    assert any("Northstar" in i["title"] or "Canary" in i["title"] for i in ks["items"])

    # Review queue shows seeded review tasks with results and assignees for admin.
    queue = client.get("/api/mc/reviews/queue", headers=h)
    assert queue.status_code == 200, queue.text
    qbody = queue.json()
    review_items = [t for t in qbody["items"] if t["id"] in set(review_task_ids)]
    assert len(review_items) == 3
    for t in review_items:
        assert t["result"] and t["assignee_agent_id"] and t["status"] == "review"

    # Approve one seeded review task -> creates CompletionReceipt & TaskReviewEvent child rows.
    approval_resp = client.post(
        f"/api/mc/tasks/{review_task_ids[0]}/review",
        json={"decision": "approve", "feedback": "Looks solid for demo."},
        headers=h,
    )
    assert approval_resp.status_code == 200, approval_resp.text
    db = SessionLocal()
    try:
        assert db.scalar(select(func.count()).select_from(CompletionReceipt).where(CompletionReceipt.task_id == review_task_ids[0])) == 1
    finally:
        db.close()

    # Second POST is a true no-op: created False, identical DB counts, no extra audit.
    r2 = client.post("/api/mc/demo-seed", json={}, headers=h)
    assert r2.status_code == 200
    assert r2.json()["created"] is False
    db = SessionLocal()
    try:
        assert _all_counts(db) == baseline
        assert db.scalar(select(func.count()).select_from(models.AuditEvent).where(models.AuditEvent.action == "demo.seeded")) == 1
    finally:
        db.close()

    # reset=true cleans and recreates cleanly without duplicates.
    r3 = client.post("/api/mc/demo-seed", json={"reset": True}, headers=h)
    assert r3.status_code == 200, r3.text
    assert r3.json()["created"] is True and r3.json()["counts"] == c1
    new_demo_pids = r3.json()["demo_project_ids"]

    # DELETE removes only demo entities and never violates FK constraints (receipts included).
    # Re-approve a fresh review task so receipts exist at delete time too.
    q2 = client.get("/api/mc/reviews/queue", headers=h).json()["items"]
    demo_review = next(t for t in q2 if t["project_id"] in new_demo_pids and t["status"] == "review")
    assert client.post(f"/api/mc/tasks/{demo_review['id']}/review", json={"decision": "approve"}, headers=h).status_code == 200

    d1 = client.delete("/api/mc/demo-seed", headers=h)
    assert d1.status_code == 200, d1.text
    assert d1.json()["removed"] is True
    assert d1.json()["counts"]["projects"] == 2

    # Non-demo project/agent/task and decoy agent are COMPLETELY untouched.
    kp_after = client.get(f"/api/mc/projects/{keep_project['id']}", headers=h)
    assert kp_after.status_code == 200 and kp_after.json()["name"] == "Customer Production"
    assert client.get(f"/api/mc/agents/{keep_agent['id']}", headers=h).status_code == 200
    assert client.get(f"/api/mc/agents/{decoy_agent['id']}", headers=h).status_code == 200
    kt_after = client.get(f"/api/mc/tasks/{keep_task['id']}", headers=h)
    assert kt_after.status_code == 200 and kt_after.json()["title"] == "Customer invoice reconciliation"

    db = SessionLocal()
    try:
        assert db.scalar(select(func.count()).select_from(models.Project).where(models.Project.slug.in_(DEMO_SLUGS))) == 0
        # Zero leftover demo tasks, memories, schedules, docs, receipts or review events.
        assert db.scalar(select(func.count()).select_from(KnowledgeDoc).where(KnowledgeDoc.project_id.isnot(None))) == 0
        assert db.scalar(select(func.count()).select_from(MemoryItem).where(MemoryItem.source == "demo-seed")) == 0
        assert db.scalar(select(func.count()).select_from(Schedule)) == 0
        assert db.scalar(select(func.count()).select_from(CompletionReceipt)) == 0
        assert db.scalar(select(func.count()).select_from(TaskReviewEvent)) == 0
        # Only non-demo agent tasks remain.
        all_tasks = list(db.scalars(select(models.Task)).all())
        assert [t.id for t in all_tasks] == [keep_task["id"]]
        # decoy agent survives with its non-demo membership intact.
        decoy = db.get(models.Agent, decoy_agent["id"])
        assert decoy is not None and {p.id for p in decoy.projects} == {keep_project["id"]}
        # Demo projects gone -> project_agents rows cleaned too.
        leftover_links = db.execute(
            models.project_agents.select().where(models.project_agents.c.agent_id.in_([keep_agent["id"]]))
        ).all()
        assert len(leftover_links) == 1  # keep_agent still linked only to keep_project
        actions = list(db.scalars(select(models.AuditEvent.action)).all())
        assert "demo.removed" in actions
    finally:
        db.close()

    status_after = client.get("/api/mc/demo-seed/status", headers=h).json()
    assert status_after["seeded"] is False and status_after["demo_project_ids"] == []
    assert all(v == 0 for v in status_after["counts"].values())

    # FTS search no longer finds deleted demo docs.
    ks_after = client.get("/api/mc/knowledge/search", params={"q": "Northstar"}, headers=h).json()
    assert all("Northstar Launch Brief" != i["title"] for i in ks_after["items"])

    # Second DELETE is idempotent.
    d2 = client.delete("/api/mc/demo-seed", headers=h)
    assert d2.status_code == 200 and d2.json()["removed"] is False
    assert all(v == 0 for v in d2.json()["counts"].values())


def test_demo_seed_delete_keeps_agents_shared_with_non_demo_projects(client):
    admin = setup_admin(client)["token"]
    h = auth(admin)
    keep_project = create_project(client, admin, "Shared Membership Project")
    assert client.post("/api/mc/demo-seed", json={}, headers=h).status_code == 200

    db = SessionLocal()
    try:
        # Share demo-release-writer with a non-demo project, and give demo-ops-analyst ONLY demo membership.
        launch_writer = next(
            a
            for a in db.scalars(select(models.Agent).where(models.Agent.name == "demo-release-writer")).all()
            if any(p.slug == "demo-product-launch" for p in a.projects)
        )
        shared_agent_id = launch_writer.id
        keep_p = db.get(models.Project, keep_project["id"])
        launch_writer.projects = list(launch_writer.projects) + [keep_p]
        db.commit()
    finally:
        db.close()

    resp = client.delete("/api/mc/demo-seed", headers=h)
    assert resp.status_code == 200, resp.text
    assert resp.json()["removed"] is True

    db = SessionLocal()
    try:
        shared = db.get(models.Agent, shared_agent_id)
        assert shared is not None  # survived because it belongs to a non-demo project!
        assert {p.id for p in shared.projects} == {keep_project["id"]}
        # Tasks in demo projects were still removed cleanly even when assigned to shared agent.
        remaining_demo_assigned = db.scalar(
            select(func.count())
            .select_from(models.Task)
            .where(models.Task.assignee_agent_id == shared_agent_id)
        )
        assert remaining_demo_assigned == 0
        # Non-shared demo agents were deleted.
        remaining_demo_named = list(
            db.scalars(select(models.Agent).where(models.Agent.name.in_(["demo-launch-reviewer", "demo-risk-scout"]))).all()
        )
        assert remaining_demo_named == []
    finally:
        db.close()
