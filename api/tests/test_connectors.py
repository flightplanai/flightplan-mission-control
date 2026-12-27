"""Tests for cross-framework connector pairing and adapter manifest."""

from __future__ import annotations

import json
from datetime import timedelta

from sqlalchemy import select

from app import models
from app.database import SessionLocal
from app.models import utcnow
from app.models_pairing import EnrollmentCode
from tests.helpers import auth, create_project, create_task, setup_admin

MINT_URL = "/api/mc/enrollment-codes"
CONNECT_URL = "/api/mc/connect"
MANIFEST_URL = "/api/mc/adapters/manifest"


def _mint(client, admin_token: str, **extra) -> dict:
    response = client.post(MINT_URL, json=extra, headers=auth(admin_token))
    assert response.status_code == 201, response.text
    return response.json()


def test_connect_exchanges_code_returns_working_token_and_audit(client):
    admin = setup_admin(client)["token"]
    project = create_project(client, admin, name="Connector Project")
    minted = _mint(client, admin, label="crew-bot", name="CrewBot", project_ids=[project["id"]])

    response = client.post(
        CONNECT_URL,
        json={
            "code": minted["code"],
            "name": "CrewBot Python",
            "framework": "crewai",
            "metadata": {"runtime": "python3.12", "host_label": "worker-1"},
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    token = body["token"]
    assert token.startswith("fmc_")
    assert body["agent_id"]
    assert body["name"] == "CrewBot Python"
    assert body["framework"] == "crewai"
    assert "tasks:write" in body["scopes"]
    assert body["project_ids"] == [project["id"]]
    assert set(body["urls"]) == {"heartbeat", "claim_next", "tasks", "mcp"}
    assert body["urls"]["claim_next"] == "/api/mc/tasks/claim-next"
    assert body["urls"]["heartbeat"] == f"/api/mc/agents/{body['agent_id']}/heartbeat"
    # Metadata is never echoed back.
    assert "metadata" not in body
    assert "worker-1" not in response.text

    # The returned token works immediately on real agent routes.
    tasks = client.get("/api/mc/tasks", headers=auth(token))
    assert tasks.status_code == 200, tasks.text
    me = client.get("/api/mc/agents/me", headers=auth(token))
    assert me.status_code == 200 and me.json()["id"] == body["agent_id"]
    hb = client.post(body["urls"]["heartbeat"], headers=auth(token))
    assert hb.status_code == 200, hb.text

    # Audit row exists and contains neither the raw token nor metadata secrets.
    db = SessionLocal()
    try:
        rows = db.scalars(select(models.AuditEvent).where(models.AuditEvent.action == "connector.paired")).all()
        assert len(rows) == 1
        row = rows[0]
        assert row.target_id == body["agent_id"]
        assert row.event_metadata == {"framework": "crewai", "agent_id": body["agent_id"]}
        serialized = json.dumps({"summary": row.summary, "metadata": row.event_metadata}, default=str)
        assert token not in serialized
        assert "fmc_" not in serialized
        assert "worker-1" not in serialized
    finally:
        db.close()


def test_connect_replay_bogus_revoked_and_expired_codes_return_uniform_401(client):
    admin = setup_admin(client)["token"]
    minted = _mint(client, admin, label="once")

    first = client.post(CONNECT_URL, json={"code": minted["code"]})
    assert first.status_code == 200
    replay = client.post(CONNECT_URL, json={"code": minted["code"]})
    assert replay.status_code == 401
    assert replay.json()["detail"] == "Invalid or expired enrollment code"

    bogus = client.post(CONNECT_URL, json={"code": "fpair_bogus_code_that_does_not_exist"})
    assert bogus.status_code == 401
    assert bogus.json()["detail"] == "Invalid or expired enrollment code"
    assert bogus.json() == replay.json()

    revoked = _mint(client, admin, label="revoked-soon")
    assert client.post(f"{MINT_URL}/{revoked['id']}/revoke", headers=auth(admin)).status_code == 200
    revoked_claim = client.post(CONNECT_URL, json={"code": revoked["code"]})
    assert revoked_claim.status_code == 401
    assert revoked_claim.json()["detail"] == "Invalid or expired enrollment code"

    expired = _mint(client, admin, label="expired-soon")
    db = SessionLocal()
    try:
        row = db.scalar(select(EnrollmentCode).where(EnrollmentCode.id == expired["id"]))
        assert row is not None
        row.expires_at = utcnow() - timedelta(minutes=1)
        db.commit()
    finally:
        db.close()
    expired_claim = client.post(CONNECT_URL, json={"code": expired["code"]})
    assert expired_claim.status_code == 401
    assert expired_claim.json()["detail"] == "Invalid or expired enrollment code"

    # Never-connected short codes (6..7 chars) also normalize cleanly to 401.
    short = client.post(CONNECT_URL, json={"code": "fpair1"})
    assert short.status_code == 401
    assert short.json()["detail"] == "Invalid or expired enrollment code"


def test_connect_request_validation_extra_forbid_and_metadata_limits(client):
    admin = setup_admin(client)["token"]
    minted = _mint(client, admin)

    extra_token = client.post(
        CONNECT_URL, json={"code": minted["code"], "token": "attacker-supplied-token"}
    )
    assert extra_token.status_code == 422

    extra_role = client.post(
        CONNECT_URL, json={"code": minted["code"], "role": "admin"}
    )
    assert extra_role.status_code == 422

    bad_framework = client.post(
        CONNECT_URL, json={"code": minted["code"], "framework": "unknown-fw"}
    )
    assert bad_framework.status_code == 422

    too_many_keys = client.post(
        CONNECT_URL,
        json={"code": minted["code"], "metadata": {f"k{i}": "v" for i in range(17)}},
    )
    assert too_many_keys.status_code == 422

    long_value = client.post(
        CONNECT_URL,
        json={"code": minted["code"], "metadata": {"note": "x" * 121}},
    )
    assert long_value.status_code == 422

    nested_value = client.post(
        CONNECT_URL,
        json={"code": minted["code"], "metadata": {"nested": {"secret": "value"}}},
    )
    assert nested_value.status_code == 422

    # None of the rejected bodies consumed the code.
    assert client.post(CONNECT_URL, json={"code": minted["code"]}).status_code == 200


def test_manifest_auth_and_five_frameworks_and_real_routes(client):
    admin = setup_admin(client)["token"]
    assert client.get(MANIFEST_URL).status_code == 401

    as_user = client.get(MANIFEST_URL, headers=auth(admin))
    assert as_user.status_code == 200
    data = as_user.json()
    assert data["version"] == 1
    assert {item["id"] for item in data["frameworks"]} == {
        "custom",
        "crewai",
        "langgraph",
        "autogen",
        "openclaw",
    }
    for item in data["frameworks"]:
        assert set(item) >= {"id", "label", "runtime", "install_hint", "example_file", "description"}
        assert item["runtime"] in ("python", "typescript")
        assert item["example_file"]
    assert data["endpoints"]["connect"] == "/api/mc/connect"
    assert data["endpoints"]["heartbeat"] == "/api/mc/agents/{agent_id}/heartbeat"
    assert data["endpoints"]["claim_next"] == "/api/mc/tasks/claim-next"
    assert data["endpoints"]["task_update"] == "/api/mc/tasks/{task_id}"
    assert data["endpoints"]["usage_events"] == "/api/mc/usage/events"

    minted = _mint(client, admin)
    token = client.post(CONNECT_URL, json={"code": minted["code"]}).json()["token"]
    as_agent = client.get(MANIFEST_URL, headers=auth(token))
    assert as_agent.status_code == 200
    assert as_agent.json() == data

    # Every advertised route template exists in the generated OpenAPI schema.
    spec_paths = client.app.openapi()["paths"]
    assert "post" in spec_paths[data["endpoints"]["connect"]]
    assert "post" in spec_paths[data["endpoints"]["heartbeat"]]
    assert "post" in spec_paths[data["endpoints"]["claim_next"]]
    assert "patch" in spec_paths[data["endpoints"]["task_update"]]
    assert "post" in spec_paths[data["endpoints"]["usage_events"]]


def test_paired_agent_can_claim_report_progress_and_result_via_manifest_urls(client):
    admin = setup_admin(client)["token"]
    project = create_project(client, admin, name="Worker Loop Project", require_review=False)
    minted = _mint(client, admin, project_ids=[project["id"]])
    connected = client.post(CONNECT_URL, json={"code": minted["code"]}).json()
    token = connected["token"]
    headers = auth(token)

    empty = client.post(connected["urls"]["claim_next"], json={}, headers=headers)
    assert empty.status_code == 404

    task = create_task(client, admin, project["id"], title="Summarize connector SDK")
    claimed = client.post(
        connected["urls"]["claim_next"],
        json={"project_id": project["id"]},
        headers=headers,
    )
    assert claimed.status_code == 200, claimed.text
    assert claimed.json()["id"] == task["id"]
    assert claimed.json()["status"] == "in_progress"

    msg = client.post(
        f"{connected['urls']['tasks']}/{task['id']}/messages",
        json={"body": "Working on it"},
        headers=headers,
    )
    assert msg.status_code == 201, msg.text

    updated = client.patch(
        f"{connected['urls']['tasks']}/{task['id']}",
        json={"status": "done", "result": "Summary ready"},
        headers=headers,
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["status"] == "done"
    assert updated.json()["result"] == "Summary ready"
