"""Tests for approval expiry, cancellation, task-linked sweep and decision history."""

from __future__ import annotations

from datetime import timedelta

from app import events
from app.database import SessionLocal
from app.models import Approval, utcnow

from tests.helpers import (
    auth,
    create_agent,
    create_approval,
    create_member,
    create_project,
    create_task,
    issue_token,
    setup_admin,
)


def _enriched(client, token: str, approval_id: str) -> dict:
    response = client.post(
        f"/api/mc/approvals/{approval_id}/expiry",
        json={"ttl_minutes": 60},
        headers=auth(token),
    )
    assert response.status_code == 200, response.text
    return response.json()


def _expire_now(approval_id: str) -> None:
    from app.models_approval_lifecycle import ApprovalLifecycle

    db = SessionLocal()
    try:
        row = db.get(ApprovalLifecycle, approval_id)
        assert row is not None
        row.expires_at = utcnow() - timedelta(minutes=5)
        db.commit()
    finally:
        db.close()


def _set_decided_at(approval_id: str, when) -> None:
    db = SessionLocal()
    try:
        row = db.get(Approval, approval_id)
        assert row is not None
        row.decided_at = when
        db.commit()
    finally:
        db.close()


def _audit_actions(client, token: str, action: str) -> list[dict]:
    response = client.get(f"/api/mc/audit?action={action}&limit=200", headers=auth(token))
    assert response.status_code == 200
    return response.json()["items"]


def test_lifecycle_endpoints_require_human_authentication(client):
    admin = setup_admin(client)
    token = admin["token"]
    approval = create_approval(client, token)
    agent = create_agent(client, token, name="Agent")
    agent_token = issue_token(client, token, agent["id"], {"scopes": ["tasks:read", "approvals:request"]})["token"]

    assert client.post(f"/api/mc/approvals/{approval['id']}/cancel", json={}).status_code == 401
    assert client.post(f"/api/mc/approvals/{approval['id']}/expiry", json={"ttl_minutes": 10}).status_code == 401
    assert client.post("/api/mc/approvals/lifecycle/sweep").status_code == 401
    assert client.get("/api/mc/approvals/history").status_code == 401
    assert client.get("/api/mc/approvals/summary/lifecycle").status_code == 401

    # Agent bearer tokens are rejected on every human-only lifecycle endpoint.
    assert (
        client.post(f"/api/mc/approvals/{approval['id']}/cancel", json={}, headers=auth(agent_token)).status_code
        == 401
    )
    assert (
        client.post(
            f"/api/mc/approvals/{approval['id']}/expiry",
            json={"ttl_minutes": 10},
            headers=auth(agent_token),
        ).status_code
        == 401
    )
    assert (
        client.post("/api/mc/approvals/lifecycle/sweep", headers=auth(agent_token)).status_code == 401
    )
    assert client.get("/api/mc/approvals/history", headers=auth(agent_token)).status_code == 401


def test_cross_agent_cannot_cancel_other_agents_approval(client):
    admin = setup_admin(client)
    token = admin["token"]
    p1 = create_project(client, token, name="Alpha")
    p2 = create_project(client, token, name="Beta")
    agent1 = create_agent(client, token, name="A1", project_ids=[p1["id"]])
    agent2 = create_agent(client, token, name="A2", project_ids=[p2["id"]])
    t2 = create_task(client, token, p2["id"])
    approval = create_approval(client, token, project_id=p2["id"], task_id=t2["id"])
    a1_raw = issue_token(client, token, agent1["id"], {"scopes": ["tasks:read"]})["token"]
    a2_raw = issue_token(client, token, agent2["id"], {"scopes": ["tasks:read"]})["token"]

    # Non-member agent 1 cannot see project p2's approval in core; members still cannot cancel via agent tokens.
    assert client.get(f"/api/mc/approvals/{approval['id']}", headers=auth(a1_raw)).status_code == 404
    assert client.get(f"/api/mc/approvals/{approval['id']}", headers=auth(a2_raw)).status_code == 200
    assert (
        client.post(f"/api/mc/approvals/{approval['id']}/cancel", json={}, headers=auth(a2_raw)).status_code
        == 401
    )
    assert (
        client.post(f"/api/mc/approvals/{approval['id']}/cancel", json={}, headers=auth(a1_raw)).status_code
        == 401
    )
    assert client.get("/api/mc/approvals", params={"status": "pending"}, headers=auth(token)).json()["total"] == 1
    assert _audit_actions(client, token, "approval.cancelled") == []


def test_cancel_pending_approval_defaults_and_side_metadata(client):
    admin = setup_admin(client)
    token = admin["token"]
    approval = create_approval(client, token, title="Restart prod")

    sub = events.subscribe(kind="operator")
    try:
        response = client.post(f"/api/mc/approvals/{approval['id']}/cancel", json={}, headers=auth(token))
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["status"] == "cancelled"
        assert body["effective_status"] == "cancelled"
        assert body["decided_at"] is not None
        assert body["decided_by"] == admin["user"]["email"]
        assert body["decision_note"] == "Cancelled"
        assert body["cancelled_at"] is not None
        assert body["cancel_reason"] == ""
        assert body["expired_at"] is None
        published = [sub.queue.get_nowait() for _ in range(sub.queue.qsize())]
        assert any(item["type"] == "approval.updated" and item["data"]["id"] == approval["id"] for item in published)
    finally:
        events.unsubscribe(sub)

    fetched = client.get(f"/api/mc/approvals/{approval['id']}", headers=auth(token)).json()
    assert fetched["status"] == "cancelled"


def test_cancel_pending_with_reason_records_audit_without_raw_reason_metadata(client):
    token = setup_admin(client)["token"]
    approval = create_approval(client, token, title="Rotate creds")
    secretish = "do-not-leak-raw-secret-fmc_exampletoken123456"

    response = client.post(
        f"/api/mc/approvals/{approval['id']}/cancel",
        json={"reason": f"  {secretish}  "},
        headers=auth(token),
    )
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "cancelled"
    assert body["cancel_reason"] == secretish
    assert body["decision_note"] == secretish

    events_rows = _audit_actions(client, token, "approval.cancelled")
    assert len(events_rows) == 1
    assert events_rows[0]["action"] == "approval.cancelled"
    assert events_rows[0]["target_id"] == approval["id"]
    assert secretish not in str(events_rows)


def test_cancel_reason_max_length_validation(client):
    token = setup_admin(client)["token"]
    approval = create_approval(client, token)
    too_long = client.post(
        f"/api/mc/approvals/{approval['id']}/cancel",
        json={"reason": "x" * 501},
        headers=auth(token),
    )
    assert too_long.status_code == 422
    exact = client.post(
        f"/api/mc/approvals/{approval['id']}/cancel",
        json={"reason": "x" * 500},
        headers=auth(token),
    )
    assert exact.status_code == 200


def test_cancel_is_idempotent_for_cancelled_and_expired(client):
    token = setup_admin(client)["token"]
    cancelled = create_approval(client, token, title="Cancel me")
    first = client.post(
        f"/api/mc/approvals/{cancelled['id']}/cancel", json={"reason": "First reason"}, headers=auth(token)
    ).json()
    second_response = client.post(
        f"/api/mc/approvals/{cancelled['id']}/cancel", json={"reason": "Changed mind"}, headers=auth(token)
    )
    assert second_response.status_code == 200
    second = second_response.json()
    assert second["status"] == "cancelled"
    assert second["cancel_reason"] == "First reason"
    assert second["decided_at"] == first["decided_at"]
    assert len(_audit_actions(client, token, "approval.cancelled")) == 1

    expiring = create_approval(client, token, title="Expire me")
    _enriched(client, token, expiring["id"])
    _expire_now(expiring["id"])
    sweep = client.post("/api/mc/approvals/lifecycle/sweep", headers=auth(token))
    assert sweep.status_code == 200
    idempotent_expired = client.post(
        f"/api/mc/approvals/{expiring['id']}/cancel", json={"reason": "too late"}, headers=auth(token)
    )
    assert idempotent_expired.status_code == 200
    assert idempotent_expired.json()["status"] == "expired"
    assert len(_audit_actions(client, token, "approval.cancelled")) == 1


def test_cannot_cancel_already_approved_or_rejected(client):
    token = setup_admin(client)["token"]
    approved = create_approval(client, token, title="Approved")
    rejected = create_approval(client, token, title="Rejected")
    client.post(f"/api/mc/approvals/{approved['id']}/decide", json={"decision": "approve"}, headers=auth(token))
    client.post(f"/api/mc/approvals/{rejected['id']}/decide", json={"decision": "reject"}, headers=auth(token))

    for item, expected in ((approved, "approved"), (rejected, "rejected")):
        response = client.post(
            f"/api/mc/approvals/{item['id']}/cancel", json={"reason": "nope"}, headers=auth(token)
        )
        assert response.status_code == 409
        fetched = client.get(f"/api/mc/approvals/{item['id']}", headers=auth(token)).json()
        assert fetched["status"] == expected
    assert _audit_actions(client, token, "approval.cancelled") == []


def test_cannot_decide_cancelled_or_expired_approval(client):
    token = setup_admin(client)["token"]
    cancelled = create_approval(client, token, title="Cancelled first")
    expired = create_approval(client, token, title="Expired first")
    client.post(f"/api/mc/approvals/{cancelled['id']}/cancel", json={}, headers=auth(token))
    _enriched(client, token, expired["id"])
    _expire_now(expired["id"])
    client.post("/api/mc/approvals/lifecycle/sweep", headers=auth(token))

    for item in (cancelled, expired):
        for decision in ("approve", "reject"):
            response = client.post(
                f"/api/mc/approvals/{item['id']}/decide",
                json={"decision": decision},
                headers=auth(token),
            )
            assert response.status_code == 409


def test_expiry_ttl_sets_enrichment_and_validation(client):
    token = setup_admin(client)["token"]
    approval = create_approval(client, token)
    body = _enriched(client, token, approval["id"])
    assert body["expires_at"] is not None
    assert body["effective_status"] == "pending"
    assert body["status"] == "pending"
    assert body["cancelled_at"] is None

    for bad in (0, -3, 43201):
        response = client.post(
            f"/api/mc/approvals/{approval['id']}/expiry", json={"ttl_minutes": bad}, headers=auth(token)
        )
        assert response.status_code == 422
    missing_body = client.post(f"/api/mc/approvals/{approval['id']}/expiry", json={}, headers=auth(token))
    assert missing_body.status_code == 422
    assert (
        client.post("/api/mc/approvals/missing/expiry", json={"ttl_minutes": 10}, headers=auth(token)).status_code
        == 404
    )


def test_expiry_rejected_for_non_pending_approval(client):
    token = setup_admin(client)["token"]
    approval = create_approval(client, token)
    client.post(f"/api/mc/approvals/{approval['id']}/decide", json={"decision": "approve"}, headers=auth(token))
    response = client.post(
        f"/api/mc/approvals/{approval['id']}/expiry", json={"ttl_minutes": 5}, headers=auth(token)
    )
    assert response.status_code == 409


def test_sweep_expires_past_due_approval_and_drops_pending_counts(client):
    token = setup_admin(client)["token"]
    approval = create_approval(client, token, title="TTL expires")
    _enriched(client, token, approval["id"])

    initial_pending = client.get("/api/mc/approvals", params={"status": "pending"}, headers=auth(token)).json()
    initial_overview = client.get("/api/mc/overview", headers=auth(token)).json()
    assert initial_pending["total"] == 1
    assert initial_overview["approvals_pending"] == 1

    before_due = client.post("/api/mc/approvals/lifecycle/sweep", headers=auth(token)).json()
    assert before_due == {"expired_count": 0, "auto_cancelled_count": 0}

    _expire_now(approval["id"])
    swept = client.post("/api/mc/approvals/lifecycle/sweep", headers=auth(token))
    assert swept.status_code == 200
    assert swept.json() == {"expired_count": 1, "auto_cancelled_count": 0}

    after_pending = client.get("/api/mc/approvals", params={"status": "pending"}, headers=auth(token)).json()
    after_overview = client.get("/api/mc/overview", headers=auth(token)).json()
    assert after_pending["total"] == 0
    assert after_overview["approvals_pending"] == 0
    expired = client.get("/api/mc/approvals", params={"status": "expired"}, headers=auth(token)).json()
    assert expired["total"] == 1
    assert expired["items"][0]["status"] == "expired"
    assert len(_audit_actions(client, token, "approval.expired")) == 1

    # Running sweep again is a no-op.
    again = client.post("/api/mc/approvals/lifecycle/sweep", headers=auth(token)).json()
    assert again == {"expired_count": 0, "auto_cancelled_count": 0}


def test_sweep_expires_when_linked_task_closed_and_leaves_other_pending(client):
    token = setup_admin(client)["token"]
    project = create_project(client, token)
    for index, closed_status in enumerate(("done", "failed", "cancelled")):
        task = create_task(client, token, project["id"], title=f"Task {index}")
        approval = create_approval(client, token, task_id=task["id"], title=f"Approval {closed_status}")
        updated = client.patch(
            f"/api/mc/tasks/{task['id']}", json={"status": closed_status}, headers=auth(token)
        )
        assert updated.status_code == 200, updated.text
        client.post(
            f"/api/mc/approvals/{approval['id']}/expiry", json={"ttl_minutes": 120}, headers=auth(token)
        )

    open_task = create_task(client, token, project["id"], title="Still running")
    untouched = create_approval(client, token, task_id=open_task["id"], title="Untouched")

    result = client.post("/api/mc/approvals/lifecycle/sweep", headers=auth(token))
    assert result.status_code == 200
    assert result.json() == {"expired_count": 0, "auto_cancelled_count": 3}

    history = client.get("/api/mc/approvals/history", params={"status": "expired"}, headers=auth(token)).json()
    assert history["total"] == 3
    assert all(item["cancel_reason"] == "Linked task closed" for item in history["items"])
    assert all(item["expired_at"] is not None for item in history["items"])

    untouched_fetched = client.get(f"/api/mc/approvals/{untouched['id']}", headers=auth(token)).json()
    assert untouched_fetched["status"] == "pending"


def test_history_auto_sweeps_and_returns_only_terminal_sorted_filtered_paginated(client):
    token = setup_admin(client)["token"]
    project_a = create_project(client, token, name="Hist A")
    project_b = create_project(client, token, name="Hist B")
    items = {
        "pending": create_approval(client, token, title="Still pending", project_id=project_a["id"]),
        "approved": create_approval(client, token, title="Approved one", project_id=project_a["id"]),
        "rejected": create_approval(client, token, title="Rejected one", project_id=project_b["id"]),
        "cancelled": create_approval(client, token, title="Cancelled one", project_id=project_a["id"]),
        "expired": create_approval(client, token, title="Expired one", project_id=project_a["id"]),
    }
    client.post(f"/api/mc/approvals/{items['approved']['id']}/decide", json={"decision": "approve"}, headers=auth(token))
    client.post(f"/api/mc/approvals/{items['rejected']['id']}/decide", json={"decision": "reject"}, headers=auth(token))
    client.post(f"/api/mc/approvals/{items['cancelled']['id']}/cancel", json={"reason": "operator call"}, headers=auth(token))
    _enriched(client, token, items["expired"]["id"])
    _expire_now(items["expired"]["id"])

    base_time = utcnow() - timedelta(hours=5)
    for offset, key in enumerate(("approved", "rejected", "cancelled", "expired"), start=1):
        _set_decided_at(items[key]["id"], base_time + timedelta(hours=offset))

    # History itself triggers the sweep so past-due pending approvals do not linger.
    listing = client.get("/api/mc/approvals/history", headers=auth(token))
    assert listing.status_code == 200
    body = listing.json()
    assert body["total"] == 4
    statuses = [row["status"] for row in body["items"]]
    assert set(statuses) == {"approved", "rejected", "expired", "cancelled"}
    assert [row["id"] for row in body["items"]] == [
        items["expired"]["id"],
        items["cancelled"]["id"],
        items["rejected"]["id"],
        items["approved"]["id"],
    ]
    cancelled_row = next(row for row in body["items"] if row["status"] == "cancelled")
    assert cancelled_row["cancel_reason"] == "operator call"
    assert "expires_at" in cancelled_row and "expired_at" in cancelled_row
    expired_row = next(row for row in body["items"] if row["status"] == "expired")
    assert expired_row["expires_at"] is not None

    filtered = client.get("/api/mc/approvals/history", params={"status": "cancelled"}, headers=auth(token)).json()
    assert filtered["total"] == 1
    assert filtered["items"][0]["status"] == "cancelled"

    by_project = client.get(
        "/api/mc/approvals/history", params={"project_id": project_b["id"]}, headers=auth(token)
    ).json()
    assert by_project["total"] == 1
    assert by_project["items"][0]["id"] == items["rejected"]["id"]

    page1 = client.get("/api/mc/approvals/history", params={"limit": 2, "offset": 0}, headers=auth(token)).json()
    page2 = client.get("/api/mc/approvals/history", params={"limit": 2, "offset": 2}, headers=auth(token)).json()
    assert page1["total"] == page2["total"] == 4
    assert len(page1["items"]) == 2 and len(page2["items"]) == 2
    assert {row["id"] for row in page1["items"]}.isdisjoint({row["id"] for row in page2["items"]})

    for bad_status in ("pending", "bogus"):
        assert client.get("/api/mc/approvals/history", params={"status": bad_status}, headers=auth(token)).status_code == 422
    assert client.get("/api/mc/approvals/history", params={"limit": 0}, headers=auth(token)).status_code == 422
    assert client.get("/api/mc/approvals/history", params={"limit": 501}, headers=auth(token)).status_code == 422


def test_history_static_routes_not_shadowed_and_summary_counts(client):
    token = setup_admin(client)["token"]
    # /approvals/history and /approvals/summary/lifecycle must not hit /approvals/{approval_id}.
    history = client.get("/api/mc/approvals/history", headers=auth(token))
    assert history.status_code == 200
    summary = client.get("/api/mc/approvals/summary/lifecycle", headers=auth(token))
    assert summary.status_code == 200, summary.text

    one_cancelled = create_approval(client, token, title="Summary cancel")
    one_expired = create_approval(client, token, title="Summary expire")
    client.post(f"/api/mc/approvals/{one_cancelled['id']}/cancel", json={}, headers=auth(token))
    _enriched(client, token, one_expired["id"])
    _expire_now(one_expired["id"])

    summary_after = client.get("/api/mc/approvals/summary/lifecycle", headers=auth(token)).json()
    assert summary_after["cancelled"] == 1
    assert summary_after["expired"] == 1
    assert summary_after["pending"] == 0


def test_member_user_can_cancel_and_filter_history_by_project(client):
    admin = setup_admin(client)
    admin_token = admin["token"]
    project = create_project(client, admin_token, name="Member project")
    member = create_member(client)
    member_token = member["token"]

    approval = create_approval(client, admin_token, title="Member cancellable", project_id=project["id"])
    cancelled = client.post(
        f"/api/mc/approvals/{approval['id']}/cancel",
        json={"reason": "member cancellation"},
        headers=auth(member_token),
    )
    assert cancelled.status_code == 200
    assert cancelled.json()["decided_by"] == member["user"]["email"]

    rows = client.get(
        "/api/mc/approvals/history", params={"project_id": project["id"]}, headers=auth(member_token)
    ).json()
    assert rows["total"] == 1
    assert rows["items"][0]["status"] == "cancelled"


def test_expiry_accepts_iso_expires_at_and_missing_approval_404(client):
    token = setup_admin(client)["token"]
    approval = create_approval(client, token)
    future = (utcnow() + timedelta(hours=3)).isoformat()
    response = client.post(
        f"/api/mc/approvals/{approval['id']}/expiry",
        json={"expires_at": future},
        headers=auth(token),
    )
    assert response.status_code == 200
    assert response.json()["expires_at"].startswith(future[:16])

    assert (
        client.post("/api/mc/approvals/nope/cancel", json={}, headers=auth(token)).status_code == 404
    )
    assert (
        client.post(
            "/api/mc/approvals/nope/cancel", json={"reason": "x"}, headers=auth(token)
        ).status_code
        == 404
    )


def test_sweep_noop_writes_no_audit_and_publishes_nothing(client):
    token = setup_admin(client)["token"]
    approval = create_approval(client, token)
    _enriched(client, token, approval["id"])

    sub = events.subscribe(kind="operator")
    try:
        before_audits = len(_audit_actions(client, token, "approval.expired"))
        result = client.post("/api/mc/approvals/lifecycle/sweep", headers=auth(token))
        assert result.status_code == 200
        assert result.json() == {"expired_count": 0, "auto_cancelled_count": 0}
        assert len(_audit_actions(client, token, "approval.expired")) == before_audits
        assert sub.queue.qsize() == 0
    finally:
        events.unsubscribe(sub)
