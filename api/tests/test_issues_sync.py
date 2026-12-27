"""Tests for the opt-in external issue import connector (W21)."""

from __future__ import annotations

import json
from typing import Any, Dict, List, Tuple

import httpx
import pytest
from sqlalchemy import func, select

from app import models
from app.database import SessionLocal
from app.routers import issues_sync

from tests.helpers import auth, create_agent, create_member, create_project, issue_token, setup_admin

TOKEN_VALUE = "ghp_test_secret_token_abcdef1234567890"
STATUS_URL = "/api/mc/integrations/issues/status"
PREVIEW_URL = "/api/mc/integrations/issues/preview"
IMPORT_URL = "/api/mc/integrations/issues/import"


@pytest.fixture()
def admin_ctx(client):
    setup = setup_admin(client)
    token = setup["token"]
    project = create_project(client, token, name="Sync Project")
    return {"token": token, "project": project}


@pytest.fixture()
def enabled_sync(monkeypatch):
    monkeypatch.setenv("FMC_ISSUES_SYNC_ENABLED", "true")
    monkeypatch.setenv("GITHUB_TOKEN", TOKEN_VALUE)
    monkeypatch.delenv("GH_TOKEN", raising=False)
    calls: List[Tuple[str, Dict[str, Any], Dict[str, Any]]] = []
    state: Dict[str, Any] = {"status_code": 200, "payload": None}

    def fake_get(url: str, params: dict, headers: dict):
        calls.append((url, params, headers))
        return state["status_code"], state["payload"]

    monkeypatch.setattr(issues_sync, "_http_get_issues", fake_get)
    return {"calls": calls, "state": state}


def _sample_issues() -> List[Dict[str, Any]]:
    return [
        {
            "number": 11,
            "title": "Fix critical login crash",
            "body": "Stack trace details here",
            "html_url": "https://github.com/acme/widgets/issues/11",
            "labels": [{"name": "P1"}, {"name": "urgent"}],
        },
        {
            "number": 12,
            "title": "Tidy documentation wording",
            "body": "",
            "html_url": "https://github.com/acme/widgets/issues/12",
            "labels": [{"name": "low"}],
        },
        {
            "number": 13,
            "title": "Add feature branch PR",
            "body": "PR should be skipped",
            "html_url": "https://github.com/acme/widgets/pull/13",
            "labels": [{"name": "p0"}],
            "pull_request": {"url": "https://api.github.com/repos/acme/widgets/pulls/13"},
        },
    ]


def _task_count() -> int:
    db = SessionLocal()
    try:
        return int(db.scalar(select(func.count()).select_from(models.Task)) or 0)
    finally:
        db.close()


def _audit_snapshot() -> Tuple[int, str]:
    db = SessionLocal()
    try:
        rows = db.scalars(select(models.AuditEvent)).all()
        blob = json.dumps(
            [
                {
                    "action": r.action,
                    "summary": r.summary,
                    "metadata": r.event_metadata,
                }
                for r in rows
            ],
            sort_keys=True,
        )
        return len(rows), blob
    finally:
        db.close()


def test_disabled_by_default_even_for_admin(client, admin_ctx, monkeypatch):
    monkeypatch.delenv("FMC_ISSUES_SYNC_ENABLED", raising=False)
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    monkeypatch.delenv("GH_TOKEN", raising=False)
    transport_called = []
    monkeypatch.setattr(
        issues_sync,
        "_http_get_issues",
        lambda *a, **kw: transport_called.append((a, kw)) or (200, []),
    )

    status_res = client.get(STATUS_URL, headers=auth(admin_ctx["token"]))
    assert status_res.status_code == 200
    body = status_res.json()
    assert body["enabled"] is False
    assert body["token_configured"] is False
    assert body["provider"] == "github"
    assert body["host"] == "api.github.com"
    assert body["dry_run_default"] is True

    payload = {
        "owner": "acme",
        "repo": "widgets",
        "project_id": admin_ctx["project"]["id"],
    }
    before_tasks = _task_count()
    for url in (PREVIEW_URL, IMPORT_URL):
        for send_body in (payload, {}, {**payload, "dry_run": False}):
            res = client.post(url, json=send_body, headers=auth(admin_ctx["token"]))
            assert res.status_code == 403, res.text

    assert transport_called == []
    assert _task_count() == before_tasks

    # False-y flag values keep it disabled; truthy values enable status.
    for falsy in ("0", "false", "off", "no", ""):
        monkeypatch.setenv("FMC_ISSUES_SYNC_ENABLED", falsy)
        assert issues_sync.issues_sync_enabled() is False
    for truthy in ("1", "true", "TRUE", "yes", " True "):
        monkeypatch.setenv("FMC_ISSUES_SYNC_ENABLED", truthy)
        assert issues_sync.issues_sync_enabled() is True


def test_token_from_env_only_and_no_leaks(client, admin_ctx, enabled_sync, monkeypatch):
    issues = _sample_issues()
    issues.append(
        {
            "number": 14,
            "title": "High priority without p1 tag",
            "body": "body",
            "labels": ["HIGH priority"],
        }
    )
    issues.append(
        {
            "number": 15,
            "title": "Plain normal task",
            "labels": [],
        }
    )
    enabled_sync["state"]["payload"] = issues

    res = client.post(
        PREVIEW_URL,
        json={
            "owner": "acme",
            "repo": "widgets",
            "project_id": admin_ctx["project"]["id"],
            "labels": ["bug", "backend"],
            "limit": 30,
        },
        headers=auth(admin_ctx["token"]),
    )
    assert res.status_code == 200, res.text
    data = res.json()

    assert len(enabled_sync["calls"]) == 1
    url, params, headers = enabled_sync["calls"][0]
    assert url == "https://api.github.com/repos/acme/widgets/issues"
    assert url.startswith("https://api.github.com/repos/")
    assert params == {"state": "open", "per_page": 30, "labels": "bug,backend"}
    assert headers["Authorization"] == f"Bearer {TOKEN_VALUE}"
    assert headers["Accept"] == "application/vnd.github+json"

    # PR filtered out -> 4 issues proposed out of 5 raw items (one PR + 4 non-PR)
    assert data["dry_run"] is True
    assert data["fetched"] == 5
    assert len(data["proposed"]) == 4
    by_num = {p["external_number"]: p for p in data["proposed"]}
    assert by_num[11]["priority"] == "urgent"
    assert by_num[12]["priority"] == "low"
    assert by_num[14]["priority"] == "high"
    assert by_num[15]["priority"] == "normal"
    assert 13 not in by_num

    # Token never appears in response, even partial last4.
    assert TOKEN_VALUE not in res.text
    assert TOKEN_VALUE[-4:] not in res.text
    assert "token" not in data

    # GH_TOKEN fallback works too
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    monkeypatch.setenv("GH_TOKEN", TOKEN_VALUE)
    res2 = client.post(
        PREVIEW_URL,
        json={
            "owner": "acme",
            "repo": "widgets",
            "project_id": admin_ctx["project"]["id"],
        },
        headers=auth(admin_ctx["token"]),
    )
    assert res2.status_code == 200
    assert enabled_sync["calls"][-1][2]["Authorization"] == f"Bearer {TOKEN_VALUE}"
    s = client.get(STATUS_URL, headers=auth(admin_ctx["token"])).json()
    assert s["token_configured"] is True
    monkeypatch.delenv("GH_TOKEN", raising=False)
    monkeypatch.setenv("GITHUB_TOKEN", TOKEN_VALUE)

    # Real import must not leak token into audit rows or task fields.
    imp = client.post(
        IMPORT_URL,
        json={
            "owner": "acme",
            "repo": "widgets",
            "project_id": admin_ctx["project"]["id"],
            "dry_run": False,
        },
        headers=auth(admin_ctx["token"]),
    )
    assert imp.status_code == 200, imp.text
    assert TOKEN_VALUE not in imp.text
    count, blob = _audit_snapshot()
    assert count >= 1
    assert TOKEN_VALUE not in blob
    assert TOKEN_VALUE[-4:] not in blob
    assert '"action": "issues.imported"' in blob


def test_no_token_header_sent_without_env(client, admin_ctx, enabled_sync, monkeypatch):
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    monkeypatch.delenv("GH_TOKEN", raising=False)
    enabled_sync["state"]["payload"] = []
    res = client.post(
        PREVIEW_URL,
        json={"owner": "acme", "repo": "widgets", "project_id": admin_ctx["project"]["id"]},
        headers=auth(admin_ctx["token"]),
    )
    assert res.status_code == 200
    assert "Authorization" not in enabled_sync["calls"][0][2]
    assert client.get(STATUS_URL, headers=auth(admin_ctx["token"])).json()["token_configured"] is False


@pytest.mark.parametrize(
    "override",
    [
        {"owner": "../evil"},
        {"owner": ".."},
        {"owner": "evil owner"},
        {"owner": "-leadinghyphen"},
        {"owner": "owner/name"},
        {"repo": "a/b"},
        {"repo": ".."},
        {"repo": "a/../b"},
        {"repo": "..evil"},
        {"base_url": "http://169.254.169.254"},
        {"api_url": "http://localhost:9999"},
        {"host": "evil.example"},
        {"token": "x"},
        {"labels": ["bad\nlabel"]},
        {"labels": ["x" * 51]},
        {"labels": ["a"] * 11},
        {"limit": 0},
        {"limit": 101},
        {"state": "closed"},
        {"project_id": ""},
    ],
)
def test_invalid_inputs_return_422_without_fetch(client, admin_ctx, enabled_sync, override):
    enabled_sync["state"]["payload"] = _sample_issues()
    payload = {
        "owner": "acme",
        "repo": "widgets",
        "project_id": admin_ctx["project"]["id"],
        **override,
    }
    for url in (PREVIEW_URL, IMPORT_URL):
        res = client.post(url, json=payload, headers=auth(admin_ctx["token"]))
        assert res.status_code == 422, f"{override} -> {res.status_code} {res.text}"
    assert enabled_sync["calls"] == []


def test_invalid_inputs_also_rejected_and_token_in_422_not_echoed(client, admin_ctx, enabled_sync):
    secret_attempt = "super-secret-extra-field-value-9999"
    res = client.post(
        PREVIEW_URL,
        json={
            "owner": "acme",
            "repo": "widgets",
            "project_id": admin_ctx["project"]["id"],
            "token": secret_attempt,
        },
        headers=auth(admin_ctx["token"]),
    )
    assert res.status_code == 422
    assert secret_attempt not in res.text
    assert enabled_sync["calls"] == []


def test_preview_and_idempotent_import(client, admin_ctx, enabled_sync):
    agent = create_agent(client, admin_ctx["token"], name="Importer Agent")
    enabled_sync["state"]["payload"] = [
        {
            "number": 101,
            "title": "Urgent bug",
            "body": "Crash on boot",
            "labels": [{"name": "p0"}],
        },
        {
            "number": 102,
            "title": "Normal cleanup",
            "body": None,
            "labels": [{"name": "refactor"}],
        },
        {
            "number": 103,
            "title": "Low priority polish",
            "labels": ["p3"],
        },
        {
            "number": 104,
            "title": "High priority task",
            "labels": [{"name": "high"}],
        },
    ]
    base = {
        "owner": "acme",
        "repo": "widgets",
        "project_id": admin_ctx["project"]["id"],
        "assignee_agent_id": agent["id"],
    }
    headers = auth(admin_ctx["token"])

    before_tasks = _task_count()
    before_audits, _ = _audit_snapshot()

    # 1. Preview never writes DB.
    prev = client.post(PREVIEW_URL, json=base, headers=headers)
    assert prev.status_code == 200, prev.text
    pdata = prev.json()
    assert pdata["dry_run"] is True
    assert pdata["created_count"] == 0
    assert pdata["skipped_count"] == 0
    assert len(pdata["proposed"]) == 4
    assert _task_count() == before_tasks
    assert _audit_snapshot()[0] == before_audits

    # 2. Import with omitted dry_run (defaults True) writes nothing.
    imp_default = client.post(IMPORT_URL, json=base, headers=headers)
    assert imp_default.status_code == 200, imp_default.text
    assert imp_default.json()["dry_run"] is True
    assert imp_default.json()["created_count"] == 0
    assert _task_count() == before_tasks
    assert _audit_snapshot()[0] == before_audits

    # 3. Explicit dry_run=True writes nothing.
    imp_true = client.post(IMPORT_URL, json={**base, "dry_run": True}, headers=headers)
    assert imp_true.status_code == 200
    assert imp_true.json()["dry_run"] is True
    assert _task_count() == before_tasks

    # 4. Real import creates tasks with mapped priority and status='queued'.
    imp1 = client.post(IMPORT_URL, json={**base, "dry_run": False}, headers=headers)
    assert imp1.status_code == 200, imp1.text
    d1 = imp1.json()
    assert d1["dry_run"] is False
    assert d1["created_count"] == 4
    assert d1["skipped_count"] == 0
    assert len(d1["tasks"]) == 4
    assert all(t["status"] == "queued" for t in d1["tasks"])
    assert all(t["assignee_agent_id"] == agent["id"] for t in d1["tasks"])
    priorities = {t["title"]: t["priority"] for t in d1["tasks"]}
    assert priorities == {
        "Urgent bug": "urgent",
        "Normal cleanup": "normal",
        "Low priority polish": "low",
        "High priority task": "high",
    }
    assert _task_count() == before_tasks + 4
    assert _audit_snapshot()[0] == before_audits + 1

    # 5. Second identical import is idempotent.
    imp2 = client.post(IMPORT_URL, json={**base, "dry_run": False}, headers=headers)
    assert imp2.status_code == 200, imp2.text
    d2 = imp2.json()
    assert d2["created_count"] == 0
    assert d2["skipped_count"] >= 2
    assert d2["skipped_count"] == 4
    assert d2["tasks"] == []
    assert _task_count() == before_tasks + 4

    # Preview now reports already_exists for all 4.
    prev2 = client.post(PREVIEW_URL, json=base, headers=headers).json()
    assert prev2["skipped_count"] == 4
    assert all(p["already_exists"] is True for p in prev2["proposed"])


def test_preexisting_external_ref_in_description_skips(client, admin_ctx, enabled_sync):
    project_id = admin_ctx["project"]["id"]
    # Seed a manual task already carrying the marker.
    res = client.post(
        "/api/mc/tasks",
        json={
            "project_id": project_id,
            "title": "Manual preexisting",
            "description": "Already tracked [external-ref:acme/widgets#55]",
        },
        headers=auth(admin_ctx["token"]),
    )
    assert res.status_code == 201, res.text
    enabled_sync["state"]["payload"] = [
        {"number": 55, "title": "External issue 55", "labels": []},
        {"number": 56, "title": "External issue 56", "labels": []},
    ]
    out = client.post(
        IMPORT_URL,
        json={
            "owner": "acme",
            "repo": "widgets",
            "project_id": project_id,
            "dry_run": False,
        },
        headers=auth(admin_ctx["token"]),
    ).json()
    assert out["created_count"] == 1
    assert out["skipped_count"] == 1
    assert out["tasks"][0]["title"] == "External issue 56"


def test_unsafe_html_url_falls_back_to_github(client, admin_ctx, enabled_sync):
    enabled_sync["state"]["payload"] = [
        {"number": 1, "title": "XSS attempt", "html_url": "javascript:alert(1)", "labels": []},
        {"number": 2, "title": "External host", "html_url": "https://evil.example/x", "labels": []},
        {
            "number": 3,
            "title": "Legit URL",
            "html_url": "https://github.com/acme/widgets/issues/3?foo=bar",
            "labels": [],
        },
    ]
    imp = client.post(
        IMPORT_URL,
        json={
            "owner": "acme",
            "repo": "widgets",
            "project_id": admin_ctx["project"]["id"],
            "dry_run": False,
        },
        headers=auth(admin_ctx["token"]),
    )
    assert imp.status_code == 200
    tasks = imp.json()["tasks"]
    descs = {t["title"]: t["description"] for t in tasks}
    assert "https://github.com/acme/widgets/issues/1" in descs["XSS attempt"]
    assert "javascript:" not in descs["XSS attempt"]
    assert "https://github.com/acme/widgets/issues/2" in descs["External host"]
    assert "https://github.com/acme/widgets/issues/3?foo=bar" in descs["Legit URL"]


def test_provider_errors_and_target_validation(client, admin_ctx, enabled_sync, monkeypatch):
    headers = auth(admin_ctx["token"])
    base = {
        "owner": "acme",
        "repo": "widgets",
        "project_id": admin_ctx["project"]["id"],
        "dry_run": False,
    }
    before_tasks = _task_count()
    before_audits, _ = _audit_snapshot()

    # Provider HTTP 500 -> API 502 clean detail, no body echoed.
    enabled_sync["state"]["status_code"] = 500
    enabled_sync["state"]["payload"] = None
    res = client.post(IMPORT_URL, json=base, headers=headers)
    assert res.status_code == 502
    assert "HTTP 500" in res.json()["detail"]
    assert TOKEN_VALUE not in res.text
    assert _task_count() == before_tasks
    assert _audit_snapshot()[0] == before_audits

    # Non-list JSON -> 502.
    enabled_sync["state"]["status_code"] = 200
    enabled_sync["state"]["payload"] = {"message": "not a list"}
    res2 = client.post(IMPORT_URL, json=base, headers=headers)
    assert res2.status_code == 502

    # Transport exception -> 502 clean message.
    def boom(url, params, headers):
        raise httpx.ConnectTimeout("timed out contacting github with secret")

    preview_base = {k: v for k, v in base.items() if k != "dry_run"}
    monkeypatch.setattr(issues_sync, "_http_get_issues", boom)
    res3 = client.post(PREVIEW_URL, json=preview_base, headers=headers)
    assert res3.status_code == 502
    assert "secret" not in res3.json()["detail"]
    monkeypatch.setattr(issues_sync, "_http_get_issues", lambda *a, **kw: (200, []))

    # Missing project / missing assignee agent -> 404.
    res4 = client.post(IMPORT_URL, json={**base, "project_id": "missing-proj"}, headers=headers)
    assert res4.status_code == 404
    res5 = client.post(IMPORT_URL, json={**base, "assignee_agent_id": "missing-agent"}, headers=headers)
    assert res5.status_code == 404
    assert _task_count() == before_tasks


def test_unauthenticated_and_agent_tokens_rejected(client, admin_ctx, enabled_sync):
    enabled_sync["state"]["payload"] = []
    body = {
        "owner": "acme",
        "repo": "widgets",
        "project_id": admin_ctx["project"]["id"],
    }
    assert client.get(STATUS_URL).status_code == 401
    assert client.post(PREVIEW_URL, json=body).status_code == 401
    assert client.post(IMPORT_URL, json=body).status_code == 401

    # Agent tokens are not human sessions -> get_current_user rejects (401).
    agent = create_agent(client, admin_ctx["token"], name="Agent Token User")
    issued = issue_token(client, admin_ctx["token"], agent["id"], {"scopes": ["tasks:write"]})
    agent_raw = issued.get("token") or issued.get("raw_token")
    assert agent_raw, issued
    assert client.get(STATUS_URL, headers=auth(agent_raw)).status_code == 401
    assert client.post(PREVIEW_URL, json=body, headers=auth(agent_raw)).status_code == 401
    assert client.post(IMPORT_URL, json=body, headers=auth(agent_raw)).status_code == 401


def test_non_admin_human_user_allowed_when_enabled(client, admin_ctx, enabled_sync):
    member = create_member(client, email="member-sync@example.com")
    enabled_sync["state"]["payload"] = [{"number": 7, "title": "Member import", "labels": []}]
    res = client.post(
        IMPORT_URL,
        json={
            "owner": "acme",
            "repo": "widgets",
            "project_id": admin_ctx["project"]["id"],
            "dry_run": False,
        },
        headers=auth(member["token"]),
    )
    assert res.status_code == 200, res.text
    assert res.json()["created_count"] == 1
