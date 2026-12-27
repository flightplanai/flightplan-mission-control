"""Tests for the human-only system metrics endpoint (W18)."""

from __future__ import annotations

from app.config import get_settings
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


def test_metrics_requires_authentication(client):
    response = client.get("/api/mc/system/metrics")
    assert response.status_code == 401


def test_metrics_rejects_agent_tokens(client):
    admin_token = setup_admin(client)["token"]
    agent = create_agent(client, admin_token)
    token_data = issue_token(client, admin_token, agent["id"])
    raw_token = token_data.get("token") or token_data.get("plain_token")

    response = client.get("/api/mc/system/metrics", headers=auth(raw_token))
    assert response.status_code == 403
    assert response.json()["detail"] == "User principal required"


def test_metrics_returns_expected_shape_for_admin_and_member_without_paths(client, tmp_path):
    admin_auth = setup_admin(client)["token"]
    member_auth = create_member(client)["token"]

    before = client.get("/api/mc/system/metrics", headers=auth(admin_auth))
    assert before.status_code == 200, before.text
    initial_fleet = before.json()["fleet"]

    project = create_project(client, admin_auth, name="Telemetry")
    agent = create_agent(client, admin_auth, name="Metric Scout", project_ids=[project["id"]])
    create_task(client, admin_auth, project["id"], title="Measure", status="in_progress", assignee_agent_id=agent["id"])
    create_approval(client, admin_auth, title="Approve telemetry")

    response = client.get("/api/mc/system/metrics", headers=auth(admin_auth))
    assert response.status_code == 200, response.text
    data = response.json()

    for key in (
        "time",
        "uptime_seconds",
        "cpu_count",
        "load_average",
        "process_rss_bytes",
        "disk",
        "database",
        "fleet",
        "runtime",
    ):
        assert key in data

    assert isinstance(data["time"], str) and data["time"]
    assert data["uptime_seconds"] >= 0
    assert data["cpu_count"] >= 1
    assert len(data["load_average"]) == 3
    assert data["process_rss_bytes"] > 0

    assert data["disk"]["total_bytes"] > 0
    assert data["disk"]["free_bytes"] > 0
    assert 0 <= data["disk"]["used_percent"] <= 100

    assert data["database"]["engine"] == "sqlite"
    assert data["database"]["size_bytes"] >= 0
    assert data["database"]["table_count"] > 0

    fleet = data["fleet"]
    assert fleet["agents_total"] == initial_fleet["agents_total"] + 1
    assert fleet["agents_online"] + fleet["agents_stale"] + fleet["agents_offline"] == fleet["agents_total"]
    assert fleet["tasks_open"] >= 1
    assert fleet["tasks_in_progress"] >= 1
    assert fleet["approvals_pending"] >= 1

    assert set(data["runtime"]) == {"python", "platform", "api_version"}
    assert data["runtime"]["python"]

    # Non-admin human users are allowed too.
    member_resp = client.get("/api/mc/system/metrics", headers=auth(member_auth))
    assert member_resp.status_code == 200

    # Never leak filesystem paths, data_dir, or tmp paths in the serialized body.
    settings = get_settings()
    assert str(settings.data_dir) not in response.text
    assert str(tmp_path) not in response.text
    db_path = settings.database_url.replace("sqlite:///", "", 1)
    assert db_path not in response.text
