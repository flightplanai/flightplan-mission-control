"""Enrollment code pairing and launch wizard persistence tests."""

from __future__ import annotations

import json
from datetime import timedelta

from sqlalchemy import select

from app import models
from app.database import SessionLocal
from app.models import utcnow
from app.security import hash_token
from tests.helpers import (
    auth,
    create_agent,
    create_member,
    create_project,
    setup_admin,
)

MINT_URL = "/api/mc/enrollment-codes"
CLAIM_URL = "/api/mc/enrollment-codes/claim"
LAUNCH_URL = "/api/mc/launch-state"
DEFAULT_SCOPES = [
    "tasks:read",
    "tasks:write",
    "messages:read",
    "messages:write",
    "approvals:request",
]
INVALID_DETAIL = "Invalid or expired enrollment code"


def _mint(client, token: str, **extra):
    response = client.post(MINT_URL, json=extra, headers=auth(token))
    assert response.status_code == 201, response.text
    return response.json()


def test_mint_returns_raw_code_once_and_stores_only_hash(client):
    admin = setup_admin(client)["token"]
    created = _mint(client, admin, label="Laptop worker", name="Laptop-1", ttl_minutes=45)
    assert created["code"].startswith("fpair_")
    assert len(created["code"]) > 20
    assert created["code_prefix"] == created["code"][:8]
    assert created["label"] == "Laptop worker"
    assert created["scopes"] == DEFAULT_SCOPES
    assert created["status"] == "active"
    assert created["agent_id"] is None

    db = SessionLocal()
    try:
        row = db.scalar(select(models_pairing_model()).where(models_pairing_model().code_hash == hash_token(created["code"])))
        assert row is not None
        assert row.code_hash != created["code"]
        assert row.code_hash == hash_token(created["code"])
        raw_dump = json.dumps(row.__dict__, default=str)
        assert created["code"] not in raw_dump
    finally:
        db.close()

    listed = client.get(MINT_URL, headers=auth(admin))
    assert listed.status_code == 200
    assert listed.json()["total"] == 1
    serialized = listed.text
    assert created["code"] not in serialized
    assert "code_hash" not in serialized
    item = listed.json()["items"][0]
    assert "code" not in item
    assert item["code_prefix"] == created["code_prefix"]
    assert item["status"] == "active"


def models_pairing_model():
    from app.models_pairing import EnrollmentCode

    return EnrollmentCode


def test_mint_response_does_not_expose_hash_and_rejects_unknown_agent_or_project(client):
    admin = setup_admin(client)["token"]
    created = _mint(client, admin, label="only-once")
    assert "code_hash" not in created
    assert client.post(MINT_URL, json={"agent_id": "missing-agent"}, headers=auth(admin)).status_code == 404
    assert client.post(MINT_URL, json={"project_ids": ["missing-project"]}, headers=auth(admin)).status_code == 404


def test_unauthenticated_admin_endpoints_require_auth(client):
    setup_admin(client)
    assert client.post(MINT_URL, json={}).status_code == 401
    assert client.get(MINT_URL).status_code == 401
    assert client.post(f"{MINT_URL}/some-id/revoke").status_code == 401
    assert client.get(LAUNCH_URL).status_code == 401
    assert client.put(LAUNCH_URL, json={"step": 1, "state": {}}).status_code == 401


def test_non_admin_member_gets_403_on_mint_list_and_revoke(client):
    admin = setup_admin(client)["token"]
    created = _mint(client, admin, label="protected")
    member = create_member(client)["token"]
    assert client.post(MINT_URL, json={"label": "nope"}, headers=auth(member)).status_code == 403
    assert client.get(MINT_URL, headers=auth(member)).status_code == 403
    assert client.post(f"{MINT_URL}/{created['id']}/revoke", headers=auth(member)).status_code == 403
    # Untouched by failed revoke.
    assert client.get(MINT_URL, headers=auth(admin)).json()["items"][0]["status"] == "active"


def test_mint_scope_validation_and_default_name_fallback(client):
    admin = setup_admin(client)["token"]
    assert client.post(MINT_URL, json={"scopes": ["x" * 65]}, headers=auth(admin)).status_code == 422
    assert client.post(MINT_URL, json={"scopes": ["s"] * 21}, headers=auth(admin)).status_code == 422
    assert client.post(MINT_URL, json={"scopes": [123]}, headers=auth(admin)).status_code == 422
    assert client.post(MINT_URL, json={"ttl_minutes": 0}, headers=auth(admin)).status_code == 422
    assert client.post(MINT_URL, json={"ttl_minutes": 1441}, headers=auth(admin)).status_code == 422
    assert client.post(MINT_URL, json={"label": "x" * 201}, headers=auth(admin)).status_code == 422

    minted = _mint(client, admin, label="Fallback Label")
    claimed = client.post(CLAIM_URL, json={"code": minted["code"]})
    assert claimed.status_code == 200
    me = client.get("/api/mc/agents/me", headers=auth(claimed.json()["token"])).json()
    assert me["name"] == "Fallback Label"


def test_claim_without_auth_issues_working_scoped_agent_token(client):
    admin = setup_admin(client)["token"]
    project = create_project(client, admin, name="Pair Project")
    minted = _mint(client, admin, label="pair-bot", name="PairBot", project_ids=[project["id"]])

    claimed = client.post(CLAIM_URL, json={"code": minted["code"]})
    assert claimed.status_code == 200, claimed.text
    body = claimed.json()
    assert body["token_type"] == "bearer"
    assert body["token"].startswith("fmc_")
    assert body["agent_id"] and body["token"]
    assert body["expires_at"] is None  # token is non-expiring; expires_at only applied to one-time code
    token = body["token"]

    me = client.get("/api/mc/agents/me", headers=auth(token))
    assert me.status_code == 200 and me.json()["id"] == body["agent_id"]
    assert me.json()["scopes"] == DEFAULT_SCOPES
    assert project["id"] in me.json()["project_ids"]
    tasks = client.get("/api/mc/tasks", headers=auth(token))
    assert tasks.status_code == 200

    db = SessionLocal()
    try:
        agents = db.scalars(select(models.Agent).where(models.Agent.id == body["agent_id"])).all()
        tokens = db.scalars(select(models.AgentToken).where(models.AgentToken.agent_id == body["agent_id"])).all()
        assert len(agents) == 1
        assert len(tokens) == 1
        assert tokens[0].token_hash == hash_token(token)
        assert tokens[0].token_hash != token
    finally:
        db.close()


def test_claim_custom_scopes_enforced_by_core_routes(client):
    admin = setup_admin(client)["token"]
    minted = _mint(client, admin, label="read-only", scopes=["tasks:read"])
    token = client.post(CLAIM_URL, json={"code": minted["code"]}).json()["token"]
    assert client.get("/api/mc/tasks", headers=auth(token)).status_code == 200
    denied = client.get("/api/mc/messages", headers=auth(token))
    assert denied.status_code == 403
    assert "scope" in denied.json()["detail"].lower()


def test_claim_existing_agent_reuses_agent_and_name_override(client):
    admin = setup_admin(client)["token"]
    agent = create_agent(client, admin, name="ExistingWorker")
    minted = _mint(client, admin, agent_id=agent["id"], label="bind-existing")
    claimed = client.post(CLAIM_URL, json={"code": minted["code"], "name": "IgnoredForExisting"})
    assert claimed.status_code == 200
    assert claimed.json()["agent_id"] == agent["id"]
    me = client.get("/api/mc/agents/me", headers=auth(claimed.json()["token"])).json()
    assert me["name"] == "ExistingWorker"


def test_all_invalid_claim_cases_return_identical_401_and_detail(client):
    admin = setup_admin(client)["token"]
    unknown = client.post(CLAIM_URL, json={"code": "fpair_does_not_exist_at_all"})
    assert unknown.status_code == 401
    assert unknown.json() == {"detail": INVALID_DETAIL}

    expired_mint = _mint(client, admin, label="expire-me")
    db = SessionLocal()
    try:
        from app.models_pairing import EnrollmentCode

        row = db.scalar(select(EnrollmentCode).where(EnrollmentCode.code_hash == hash_token(expired_mint["code"])))
        assert row is not None
        row.expires_at = utcnow() - timedelta(seconds=5)
        db.commit()
    finally:
        db.close()
    expired = client.post(CLAIM_URL, json={"code": expired_mint["code"]})
    assert expired.status_code == 401 and expired.json() == unknown.json()

    revoked_mint = _mint(client, admin, label="revoke-me")
    revoked_res = client.post(f"{MINT_URL}/{revoked_mint['id']}/revoke", headers=auth(admin))
    assert revoked_res.status_code == 200
    assert revoked_res.json()["status"] == "revoked"
    assert "revoked_at" in revoked_res.json()
    revoked = client.post(CLAIM_URL, json={"code": revoked_mint["code"]})
    assert revoked.status_code == 401 and revoked.json() == unknown.json()

    used_mint = _mint(client, admin, label="use-me")
    first = client.post(CLAIM_URL, json={"code": used_mint["code"]})
    assert first.status_code == 200
    second = client.post(CLAIM_URL, json={"code": used_mint["code"]})
    assert second.status_code == 401 and second.json() == unknown.json()


def test_two_sequential_claims_issue_only_one_token(client):
    admin = setup_admin(client)["token"]
    minted = _mint(client, admin, label="single-use")
    first = client.post(CLAIM_URL, json={"code": minted["code"]})
    second = client.post(CLAIM_URL, json={"code": minted["code"]})
    assert first.status_code == 200 and second.status_code == 401

    db = SessionLocal()
    try:
        tokens = db.scalars(select(models.AgentToken)).all()
        assert len(tokens) == 1
        agents = db.scalars(select(models.Agent)).all()
        assert len(agents) == 1
    finally:
        db.close()


def test_atomic_update_guard_rejects_already_claimed_row(client):
    """The conditional UPDATE matches zero rows once claimed_at is set."""
    admin = setup_admin(client)["token"]
    minted = _mint(client, admin, label="race-guard")

    claimed = client.post(CLAIM_URL, json={"code": minted["code"]}).json()
    assert claimed["token"]
    db = SessionLocal()
    try:
        from sqlalchemy import update as sa_update
        from app.models_pairing import EnrollmentCode

        result = db.execute(
            sa_update(EnrollmentCode)
            .where(
                EnrollmentCode.id == minted["id"],
                EnrollmentCode.claimed_at.is_(None),
                EnrollmentCode.revoked_at.is_(None),
                EnrollmentCode.expires_at > utcnow(),
            )
            .values(claimed_at=utcnow())
        )
        db.rollback()
        assert result.rowcount == 0
    finally:
        db.close()


def test_list_statuses_and_pagination_total(client):
    admin = setup_admin(client)["token"]
    _mint(client, admin, label="one")
    second = _mint(client, admin, label="two")
    client.post(f"{MINT_URL}/{second['id']}/revoke", headers=auth(admin))

    page = client.get(f"{MINT_URL}?limit=1&offset=1", headers=auth(admin))
    assert page.status_code == 200
    assert page.json()["total"] == 2
    assert len(page.json()["items"]) == 1
    labels = {item["label"]: item["status"] for item in client.get(MINT_URL, headers=auth(admin)).json()["items"]}
    assert labels == {"one": "active", "two": "revoked"}


def test_claim_ignores_caller_authorization_header(client):
    admin = setup_admin(client)["token"]
    minted = _mint(client, admin, label="header-safe")
    response = client.post(CLAIM_URL, json={"code": minted["code"]}, headers={"Authorization": "Bearer bogus-user-token"})
    assert response.status_code == 200


def test_claim_rate_limit_blocks_after_ten_attempts(client):
    for index in range(10):
        response = client.post(CLAIM_URL, json={"code": f"fpair_bad_attempt_{index}"})
        assert response.status_code == 401
    limited = client.post(CLAIM_URL, json={"code": "fpair_eleventh_attempt"})
    assert limited.status_code == 429
    assert limited.json()["detail"] == "Too many pairing attempts; try again later"


def test_audit_events_record_pairing_without_code_or_token_secrets(client):
    admin = setup_admin(client)["token"]
    minted = _mint(client, admin, label="audited-pair")
    claimed = client.post(CLAIM_URL, json={"code": minted["code"]}).json()
    raw_token = claimed["token"]

    db = SessionLocal()
    try:
        events = db.scalars(select(models.AuditEvent).where(models.AuditEvent.action == "agent.paired")).all()
        assert len(events) == 1
        event = events[0]
        assert event.target_id == claimed["agent_id"]
        assert event.event_metadata["token_last_four"] == raw_token[-4:]
        dump = json.dumps({"summary": event.summary, "metadata": event.event_metadata})
        assert raw_token not in dump
        assert minted["code"] not in dump
    finally:
        db.close()


def test_launch_state_defaults_and_persists_across_reload(client):
    admin_data = setup_admin(client)
    admin = admin_data["token"]
    initial = client.get(LAUNCH_URL, headers=auth(admin))
    assert initial.status_code == 200
    assert initial.json()["step"] == 1 and initial.json()["state"] == {} and initial.json()["completed"] is False

    saved = client.put(
        LAUNCH_URL,
        json={
            "step": 3,
            "state": {"project_id": "p-1", "agent_id": "a-1", "task_title": "First"},
            "completed": False,
        },
        headers=auth(admin),
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["step"] == 3 and saved.json()["updated_at"]
    again = client.get(LAUNCH_URL, headers=auth(admin)).json()
    assert again["state"]["project_id"] == "p-1" and again["step"] == 3

    reset = client.put(LAUNCH_URL, json={"step": 1, "state": {}, "completed": True}, headers=auth(admin))
    assert reset.status_code == 200 and reset.json()["completed"] is True


def test_launch_state_isolated_per_user_and_rejects_agent_tokens(client):
    admin = setup_admin(client)["token"]
    member_login = create_member(client)
    member = member_login["token"]
    client.put(LAUNCH_URL, json={"step": 4, "state": {"agent_id": "admin-agent"}}, headers=auth(admin))
    member_initial = client.get(LAUNCH_URL, headers=auth(member)).json()
    assert member_initial["step"] == 1 and member_initial["state"] == {}
    client.put(LAUNCH_URL, json={"step": 2, "state": {"agent_id": "member-agent"}}, headers=auth(member))
    admin_state = client.get(LAUNCH_URL, headers=auth(admin)).json()
    assert admin_state["step"] == 4 and admin_state["state"] == {"agent_id": "admin-agent"}

    minted = _mint(client, admin, label="agent-cannot-launch-state")
    agent_token = client.post(CLAIM_URL, json={"code": minted["code"]}).json()["token"]
    assert client.get(LAUNCH_URL, headers=auth(agent_token)).status_code == 401
    assert client.get(LAUNCH_URL, headers=auth(member)).json()["step"] == 2


def test_launch_state_filters_secrets_and_validates_size_and_step(client):
    admin = setup_admin(client)["token"]
    response = client.put(
        LAUNCH_URL,
        json={
            "step": 2,
            "state": {
                "project_id": "p1",
                "api_key": "sk-super-secret-value",
                "token": "fmc_super_secret_value",
                "nested": {"password": "pw", "safe": "keep-me"},
            },
        },
        headers=auth(admin),
    )
    assert response.status_code == 200
    state = response.json()["state"]
    assert state == {"project_id": "p1", "nested": {"safe": "keep-me"}}
    assert "sk-super-secret-value" not in response.text
    assert "fmc_super_secret_value" not in response.text

    assert client.put(LAUNCH_URL, json={"step": 0, "state": {}}, headers=auth(admin)).status_code == 422
    assert client.put(LAUNCH_URL, json={"step": 5, "state": {}}, headers=auth(admin)).status_code == 422
    assert client.put(LAUNCH_URL, json={"step": 1, "state": [1]}, headers=auth(admin)).status_code == 422
    assert (
        client.put(LAUNCH_URL, json={"step": 1, "state": {f"k{i}": "v" for i in range(21)}}, headers=auth(admin)).status_code
        == 422
    )
    assert (
        client.put(LAUNCH_URL, json={"step": 1, "state": {"blob": "x" * 17000}}, headers=auth(admin)).status_code
        == 422
    )
