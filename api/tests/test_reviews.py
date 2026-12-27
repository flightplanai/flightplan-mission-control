"""Tests for quality review gate, completion receipts and review endpoints (W12)."""

from __future__ import annotations

from sqlalchemy import select

from app import models
from app.database import SessionLocal
from app.models_reviews import CompletionReceipt, TaskReviewEvent
from app.models_run_events import TaskRunEvent

from tests.helpers import (
    auth,
    create_agent,
    create_member,
    create_project,
    create_task,
    issue_token,
    setup_admin,
)


def _setup_review_env(client, require_review: bool = True):
    admin_token = setup_admin(client)["token"]
    project = create_project(
        client, admin_token, name="Review Gate", require_review=require_review
    )
    worker = create_agent(
        client,
        admin_token,
        name="WorkerBee",
        role="worker",
        scopes=["tasks:read", "tasks:write"],
        project_ids=[project["id"]],
    )
    worker_token = issue_token(
        client,
        admin_token,
        worker["id"],
        {"label": "worker", "scopes": ["tasks:read", "tasks:write"]},
    )["token"]
    return admin_token, project, worker, worker_token


def _put_task_in_review(client, task_id: str) -> None:
    db = SessionLocal()
    try:
        task = db.get(models.Task, task_id)
        task.status = "review"
        db.commit()
    finally:
        db.close()


def test_review_tables_registered():
    from app.database import Base

    assert "task_review_events" in Base.metadata.tables
    assert "completion_receipts" in Base.metadata.tables


def test_queue_lists_only_review_tasks_with_visibility_and_filters(client):
    admin_token, project, worker, worker_token = _setup_review_env(client)
    other_project = create_project(client, admin_token, name="Other Project")

    t_review = create_task(
        client, admin_token, project["id"], title="Needs eyes", assignee_agent_id=worker["id"]
    )
    create_task(client, admin_token, project["id"], title="Queued task")
    _put_task_in_review(client, t_review["id"])

    resp = client.get("/api/mc/reviews/queue", headers=auth(admin_token))
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["total"] == 1
    assert [t["id"] for t in body["items"]] == [t_review["id"]]
    assert body["items"][0]["status"] == "review"

    # Agent with tasks:read sees project queue
    agent_q = client.get("/api/mc/reviews/queue", headers=auth(worker_token))
    assert agent_q.status_code == 200
    assert agent_q.json()["total"] == 1

    # Non-visible project_id -> 404 for agent, works for human
    assert (
        client.get(
            f"/api/mc/reviews/queue?project_id={other_project['id']}", headers=auth(worker_token)
        ).status_code
        == 404
    )
    assert (
        client.get(
            f"/api/mc/reviews/queue?project_id={project['id']}", headers=auth(worker_token)
        ).json()["total"]
        == 1
    )

    # Agent without tasks:read scope -> 403
    no_scope_agent = create_agent(
        client, admin_token, name="Blind", role="worker", scopes=[], project_ids=[project["id"]]
    )
    no_scope_tok = issue_token(
        client, admin_token, no_scope_agent["id"], {"label": "ns", "scopes": []}
    )["token"]
    assert client.get("/api/mc/reviews/queue", headers=auth(no_scope_tok)).status_code == 403


def test_review_permission_rules_and_non_disclosure(client):
    admin_token, project, worker, worker_token = _setup_review_env(client)
    task = create_task(
        client, admin_token, project["id"], title="Guarded", assignee_agent_id=worker["id"]
    )
    _put_task_in_review(client, task["id"])

    # Self-approval by assignee agent is forbidden (403) even with tasks:write
    self_resp = client.post(
        f"/api/mc/tasks/{task['id']}/review",
        json={"decision": "approve"},
        headers=auth(worker_token),
    )
    assert self_resp.status_code == 403

    # Non-authorized worker agent (role=worker, not reviewer/manager) -> 403
    peer = create_agent(
        client,
        admin_token,
        name="PeerWorker",
        role="worker",
        scopes=["tasks:read", "tasks:write"],
        project_ids=[project["id"]],
    )
    peer_token = issue_token(
        client, admin_token, peer["id"], {"label": "p", "scopes": ["tasks:read", "tasks:write"]}
    )["token"]
    peer_resp = client.post(
        f"/api/mc/tasks/{task['id']}/review",
        json={"decision": "approve"},
        headers=auth(peer_token),
    )
    assert peer_resp.status_code == 403

    # Reviewer-role agent without tasks:write scope -> 403
    noscoop_mgr = create_agent(
        client,
        admin_token,
        name="NoWriteManager",
        role="manager",
        scopes=["tasks:read"],
        project_ids=[project["id"]],
    )
    noscoop_tok = issue_token(
        client, admin_token, noscoop_mgr["id"], {"label": "m", "scopes": ["tasks:read"]}
    )["token"]
    assert (
        client.post(
            f"/api/mc/tasks/{task['id']}/review",
            json={"decision": "approve"},
            headers=auth(noscoop_tok),
        ).status_code
        == 403
    )

    # Agent outside project -> 404 non-disclosure (not 403, not 409)
    outsider = create_agent(
        client, admin_token, name="Outsider", role="manager", scopes=["tasks:read", "tasks:write"]
    )
    outsider_token = issue_token(
        client, admin_token, outsider["id"], {"label": "o", "scopes": ["tasks:read", "tasks:write"]}
    )["token"]
    assert (
        client.post(
            f"/api/mc/tasks/{task['id']}/review",
            json={"decision": "approve"},
            headers=auth(outsider_token),
        ).status_code
        == 404
    )

    # None of those denials mutated task or wrote events/receipts
    db = SessionLocal()
    try:
        assert db.get(models.Task, task["id"]).status == "review"
        assert db.scalars(select(TaskReviewEvent)).all() == []
        assert db.scalars(select(CompletionReceipt)).all() == []
    finally:
        db.close()


def test_reviewer_role_agent_can_approve_other_agents_task(client):
    admin_token, project, worker, _ = _setup_review_env(client)
    task = create_task(
        client, admin_token, project["id"], title="Reviewable", assignee_agent_id=worker["id"], result="OK output"
    )
    _put_task_in_review(client, task["id"])
    rev = create_agent(
        client,
        admin_token,
        name="QAReviewer",
        role="reviewer",
        scopes=["tasks:read", "tasks:write"],
        project_ids=[project["id"]],
    )
    rev_token = issue_token(
        client, admin_token, rev["id"], {"label": "r", "scopes": ["tasks:read", "tasks:write"]}
    )["token"]
    resp = client.post(
        f"/api/mc/tasks/{task['id']}/review",
        json={"decision": "approve"},
        headers=auth(rev_token),
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["task"]["status"] == "done"
    assert resp.json()["review"]["reviewer_type"] == "agent"
    assert resp.json()["review"]["reviewer_id"] == rev["id"]


def test_non_review_task_returns_409_before_writes(client):
    admin_token, project, _, _ = _setup_review_env(client)
    task = create_task(client, admin_token, project["id"], title="Still queued")
    for decision in ("approve", "reject"):
        resp = client.post(
            f"/api/mc/tasks/{task['id']}/review",
            json={"decision": decision, "feedback": "some note"},
            headers=auth(admin_token),
        )
        assert resp.status_code == 409
        assert resp.json()["detail"] == "Task is not in review status"

    db = SessionLocal()
    try:
        assert db.get(models.Task, task["id"]).status == "queued"
        assert db.scalars(select(TaskReviewEvent)).all() == []
        assert db.scalars(select(CompletionReceipt)).all() == []
        assert db.scalars(select(models.Message)).all() == []
    finally:
        db.close()


def test_reject_requires_feedback_and_requeues_with_system_message(client):
    admin_token, project, worker, _ = _setup_review_env(client)
    task = create_task(
        client, admin_token, project["id"], title="Draft doc", assignee_agent_id=worker["id"]
    )
    _put_task_in_review(client, task["id"])

    for bad in ("", "   \n\t"):
        resp = client.post(
            f"/api/mc/tasks/{task['id']}/review",
            json={"decision": "reject", "feedback": bad},
            headers=auth(admin_token),
        )
        assert resp.status_code == 422
        assert resp.json()["detail"] == "feedback is required when rejecting a review"

    db = SessionLocal()
    try:
        assert db.get(models.Task, task["id"]).status == "review"
        assert db.scalars(select(TaskReviewEvent)).all() == []
        assert db.scalars(select(models.Message)).all() == []
    finally:
        db.close()

    ok = client.post(
        f"/api/mc/tasks/{task['id']}/review",
        json={"decision": "reject", "feedback": "Please add citations and fix typos."},
        headers=auth(admin_token),
    )
    assert ok.status_code == 200, ok.text
    data = ok.json()
    assert data["task"]["status"] == "queued"
    assert data["receipt"] is None
    assert data["review"]["action"] == "reject"
    assert data["review"]["feedback"] == "Please add citations and fix typos."
    assert data["review"]["agent_id"] == worker["id"]
    assert data["review"]["reviewer_type"] == "user"

    db = SessionLocal()
    try:
        msgs = db.scalars(select(models.Message).where(models.Message.task_id == task["id"])).all()
        assert len(msgs) == 1
        assert msgs[0].sender_type == "system"
        assert msgs[0].sender_id is None
        assert msgs[0].project_id == project["id"]
        assert msgs[0].body == "Review feedback: Please add citations and fix typos."
        assert db.scalars(select(CompletionReceipt)).all() == []
        reviews = db.scalars(select(TaskReviewEvent)).all()
        assert len(reviews) == 1 and reviews[0].action == "reject"
    finally:
        db.close()


def test_approve_sets_done_sums_usage_creates_immutable_receipt(client):
    admin_token, project, worker, worker_token = _setup_review_env(client)
    long_result = "R" * 1500
    task = create_task(
        client,
        admin_token,
        project["id"],
        title="Compute report",
        assignee_agent_id=worker["id"],
        result=long_result,
    )
    # Agent moves to done -> gated into review because project.require_review=True
    patched = client.patch(
        f"/api/mc/tasks/{task['id']}",
        json={"status": "done", "result": long_result},
        headers=auth(worker_token),
    )
    assert patched.status_code == 200
    assert patched.json()["status"] == "review"

    # Attach run events with usage tokens/cost + an unrelated task's events
    other_task = create_task(client, admin_token, project["id"], title="Unrelated")
    for tid, tin, tout, cost in (
        (task["id"], 100, 40, 0.0125),
        (task["id"], 250, 60, 0.05),
        (other_task["id"], 999, 999, 99.0),
    ):
        r = client.post(
            f"/api/mc/tasks/{tid}/run-events",
            json={"event_type": "usage", "tokens_in": tin, "tokens_out": tout, "cost_usd": cost},
            headers=auth(admin_token),
        )
        assert r.status_code == 201, r.text

    approved = client.post(
        f"/api/mc/tasks/{task['id']}/review",
        json={"decision": "approve", "feedback": "Great work"},
        headers=auth(admin_token),
    )
    assert approved.status_code == 200, approved.text
    data = approved.json()
    assert data["task"]["status"] == "done"
    assert data["review"]["action"] == "approve"
    receipt = data["receipt"]
    assert receipt is not None
    assert receipt["task_id"] == task["id"]
    assert receipt["project_id"] == project["id"]
    assert receipt["agent_id"] == worker["id"]
    assert receipt["summary"] == "Great work"
    assert receipt["result_excerpt"] == long_result[:1000]
    assert receipt["tokens_in"] == 350
    assert receipt["tokens_out"] == 100
    assert abs(receipt["cost_usd"] - 0.0625) < 1e-9
    assert receipt["reviewer_type"] == "user"

    # Re-reviewing a done task -> 409
    again = client.post(
        f"/api/mc/tasks/{task['id']}/review",
        json={"decision": "approve"},
        headers=auth(admin_token),
    )
    assert again.status_code == 409

    # No mutation endpoints exist on receipts
    assert client.patch(f"/api/mc/completion-receipts/{receipt['id']}", json={}, headers=auth(admin_token)).status_code in (404, 405)
    assert client.delete(f"/api/mc/completion-receipts/{receipt['id']}", headers=auth(admin_token)).status_code in (404, 405)

    # Task receipts list + global receipts list
    tr = client.get(f"/api/mc/tasks/{task['id']}/receipts", headers=auth(admin_token))
    assert tr.status_code == 200 and tr.json()["total"] == 1
    gr = client.get("/api/mc/completion-receipts", headers=auth(admin_token))
    assert gr.status_code == 200 and gr.json()["total"] == 1
    fgr = client.get(f"/api/mc/completion-receipts?project_id={project['id']}", headers=auth(admin_token))
    assert fgr.status_code == 200 and fgr.json()["total"] == 1

    # Empty feedback summary falls back to first 200 chars of result
    task2 = create_task(
        client, admin_token, project["id"], title="Second", result="S" * 300, status="review"
    )
    _put_task_in_review(client, task2["id"])
    ok2 = client.post(
        f"/api/mc/tasks/{task2['id']}/review", json={"decision": "approve"}, headers=auth(admin_token)
    )
    assert ok2.status_code == 200
    assert ok2.json()["receipt"]["summary"] == "S" * 200


def test_receipts_visibility_scoping_for_agents(client):
    admin_token, project, worker, worker_token = _setup_review_env(client)
    task = create_task(
        client, admin_token, project["id"], title="Private receipt", assignee_agent_id=worker["id"], result="done"
    )
    _put_task_in_review(client, task["id"])
    client.post(
        f"/api/mc/tasks/{task['id']}/review", json={"decision": "approve"}, headers=auth(admin_token)
    )

    # Member agent in project sees task receipts and project receipts in global feed
    assert client.get(f"/api/mc/tasks/{task['id']}/receipts", headers=auth(worker_token)).json()["total"] == 1
    glob = client.get("/api/mc/completion-receipts", headers=auth(worker_token))
    assert glob.status_code == 200 and glob.json()["total"] == 1

    # Outsider agent sees nothing in global feed, 404 on task receipts and project filter
    outsider = create_agent(client, admin_token, name="NoAccess", role="worker", scopes=["tasks:read", "tasks:write"])
    out_token = issue_token(
        client, admin_token, outsider["id"], {"label": "o", "scopes": ["tasks:read", "tasks:write"]}
    )["token"]
    assert client.get("/api/mc/completion-receipts", headers=auth(out_token)).json()["total"] == 0
    assert client.get(f"/api/mc/tasks/{task['id']}/receipts", headers=auth(out_token)).status_code == 404
    assert (
        client.get(f"/api/mc/completion-receipts?project_id={project['id']}", headers=auth(out_token)).status_code
        == 404
    )


def test_human_member_can_review_and_pipeline_promotes_on_approve(client):
    admin_token, project, worker, worker_token = _setup_review_env(client)
    member = create_member(client)

    # Sequential 2-step pipeline: step2 only materializes once step1 is done
    tpl = client.post(
        "/api/mc/pipelines/templates",
        json={
            "name": "Reviewed flow",
            "steps": [{"key": "draft", "title": "Draft"}, {"key": "final", "title": "Final", "depends_on": ["draft"]}],
        },
        headers=auth(admin_token),
    )
    assert tpl.status_code == 201, tpl.text
    run = client.post(
        "/api/mc/pipelines/runs",
        json={
            "template_id": tpl.json()["id"],
            "project_id": project["id"],
            "assignee_by_step": {"draft": worker["id"], "final": worker["id"]},
        },
        headers=auth(admin_token),
    )
    assert run.status_code == 201, run.text
    run_id = run.json()["id"]

    # Find the draft step's task and put it in review via the gated agent flow
    detail = client.get(f"/api/mc/pipeline-runs/{run_id}", headers=auth(admin_token)).json()
    draft_step = next(s for s in detail["steps"] if s["step_key"] == "draft")
    draft_task_id = draft_step["task_id"]
    assert draft_task_id is not None
    p = client.patch(
        f"/api/mc/tasks/{draft_task_id}",
        json={"status": "done", "result": "Draft complete"},
        headers=auth(worker_token),
    )
    assert p.json()["status"] == "review"

    ok = client.post(
        f"/api/mc/tasks/{draft_task_id}/review",
        json={"decision": "approve", "feedback": "LGTM"},
        headers=auth(member["token"]),
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["task"]["status"] == "done"

    after = client.get(f"/api/mc/pipeline-runs/{run_id}", headers=auth(admin_token)).json()
    final_step = next(s for s in after["steps"] if s["step_key"] == "final")
    assert final_step["task_id"] is not None
    assert final_step["task_id"] != draft_task_id
