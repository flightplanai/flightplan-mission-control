"""W37 operator report export and notification channel tests."""

from __future__ import annotations

import json

import httpx
import pytest
from sqlalchemy import select

from app import models, services_event_bus
from app.database import SessionLocal
from app.models_ops_reports import NotificationChannel
from app.models_reviews import CompletionReceipt
from app.services_ops_reports import (
    build_channel_message,
    ensure_listener_registered,
    render_report_csv,
    render_report_html,
    _on_event_bus_event,
)

from .helpers import (
    auth,
    create_agent,
    create_project,
    create_task,
    issue_token,
    setup_admin,
)


SLACK_SECRET_URL = "https://hooks.slack.com/services/T000/B000/supersecrettokenpart"


@pytest.fixture()
def admin_ctx(client):
    admin = setup_admin(client)
    token = admin["token"]
    return {"token": token, "headers": auth(token), "user": admin.get("user") or {}}


@pytest.fixture(autouse=True)
def clean_bus_listener():
    yield
    # Do not leave our persistent bus listener in the global registry for
    # test_wave3_foundation.py which asserts exact publish_event listener counts.
    services_event_bus.unregister_event_listener(_on_event_bus_event)


@pytest.fixture()
def fake_http(monkeypatch):
    calls = []

    def fake(url, *, json_body=None, text_body=None, headers=None):
        calls.append({"url": url, "json_body": json_body, "text_body": text_body, "headers": headers})
        return 200, "ok"

    monkeypatch.setattr("app.services_ops_reports._http_post", fake)
    return calls


def _mk_channel(client, headers, **overrides):
    payload = {
        "name": "Ops Slack",
        "kind": "slack",
        "url": SLACK_SECRET_URL,
        "events": ["budget.exceeded", "operator.test"],
    }
    payload.update(overrides)
    return client.post("/api/mc/notifications/channels", json=payload, headers=headers)


def test_channel_crud_and_secret_masking(client, admin_ctx, fake_http):
    h = admin_ctx["headers"]
    r = _mk_channel(client, h)
    assert r.status_code == 201, r.text
    item = r.json()
    assert "supersecrettokenpart" not in r.text
    assert "/T000/B000/" not in r.text
    assert "url" not in item
    assert item["url_masked"] == "https://hooks.slack.com/***"
    assert item["url_configured"] is True
    assert item["kind"] == "slack"
    cid = item["id"]

    r_list = client.get("/api/mc/notifications/channels", headers=h)
    assert r_list.status_code == 200
    assert r_list.json()["total"] == 1
    assert r_list.json()["items"][0]["url_masked"] == "https://hooks.slack.com/***"
    assert "telegram_token_configured" in r_list.json()
    assert "supersecrettokenpart" not in r_list.text

    r_get = client.get(f"/api/mc/notifications/channels/{cid}", headers=h)
    assert r_get.status_code == 200 and "supersecrettokenpart" not in r_get.text

    # PATCH enabled only and masked url keeps stored secret URL intact.
    r_patch = client.patch(f"/api/mc/notifications/channels/{cid}", json={"enabled": False}, headers=h)
    assert r_patch.status_code == 200 and r_patch.json()["enabled"] is False
    r_patch2 = client.patch(
        f"/api/mc/notifications/channels/{cid}",
        json={"enabled": True, "url": item["url_masked"]},
        headers=h,
    )
    assert r_patch2.status_code == 200 and r_patch2.json()["enabled"] is True

    # Real test posts to FULL stored URL server-side, never exposing it in response.
    r_test = client.post(
        f"/api/mc/notifications/channels/{cid}/test", json={"dry_run": False}, headers=h
    )
    assert r_test.status_code == 200, r_test.text
    assert r_test.json()["ok"] is True
    assert "supersecrettokenpart" not in r_test.text
    assert len(fake_http) == 1
    assert fake_http[0]["url"] == SLACK_SECRET_URL
    assert r_test.json()["summary"] == "ok 200"

    # New non-masked URL replaces stored URL.
    r_new = client.patch(
        f"/api/mc/notifications/channels/{cid}",
        json={"url": "https://hooks.slack.com/services/T999/B999/newsecrettoken999"},
        headers=h,
    )
    assert r_new.status_code == 200 and "newsecrettoken999" not in r_new.text
    fake_http.clear()
    client.post(f"/api/mc/notifications/channels/{cid}/test", json={"dry_run": False}, headers=h)
    assert fake_http[0]["url"].endswith("/newsecrettoken999")

    # Audits never contain URLs or secrets.
    db = SessionLocal()
    try:
        events = db.scalars(select(models.AuditEvent)).all()
        rendered = json.dumps(
            [{"s": e.summary, "m": e.event_metadata} for e in events], default=str
        )
        assert "supersecrettokenpart" not in rendered
        assert "newsecrettoken999" not in rendered
        assert "hooks.slack.com/services" not in rendered
        assert any(e.action == "notification.channel_created" for e in events)
    finally:
        db.close()

    r_del = client.delete(f"/api/mc/notifications/channels/{cid}", headers=h)
    assert r_del.status_code == 200 and r_del.json() == {"deleted": True, "id": cid}
    assert client.get(f"/api/mc/notifications/channels/{cid}", headers=h).status_code == 404


def test_human_only_endpoints_reject_agent_tokens(client, admin_ctx):
    h = admin_ctx["headers"]
    proj = create_project(client, h_token := admin_ctx["token"], "W37 Security Project")
    agent = create_agent(client, admin_ctx["token"], "W37 Bot", role="worker", project_ids=[proj["id"]])
    token_info = issue_token(client, admin_ctx["token"], agent["id"], {"scopes": ["tasks:read"]})
    ah = auth(token_info["token"])

    created = _mk_channel(client, h).json()
    cid = created["id"]

    calls = [
        ("GET", "/api/mc/notifications/channels", None),
        ("POST", "/api/mc/notifications/channels", {"name": "x", "kind": "webhook", "url": "https://example.com/h", "events": ["*"]}),
        ("GET", f"/api/mc/notifications/channels/{cid}", None),
        ("PATCH", f"/api/mc/notifications/channels/{cid}", {"enabled": False}),
        ("DELETE", f"/api/mc/notifications/channels/{cid}", None),
        ("POST", f"/api/mc/notifications/channels/{cid}/test", {"dry_run": True}),
        ("POST", "/api/mc/notifications/emit", {"event": "operator.test", "title": "t", "body": "b"}),
        ("GET", "/api/mc/reports/operator", None),
        ("GET", "/api/mc/reports/operator/export?format=json", None),
    ]
    for method, path, body in calls:
        resp = client.request(method, path, json=body, headers=ah)
        assert resp.status_code == 403, f"{method} {path} -> {resp.status_code}"


def test_ssrf_and_validation_rules(client, admin_ctx):
    h = admin_ctx["headers"]
    bad_urls = [
        "http://169.254.169.254/latest/meta-data",
        "ftp://example.com/hook",
        "http://example.com/plain-http",
        "https://user:pass@example.com/hook",
        "not-a-url",
    ]
    for u in bad_urls:
        resp = _mk_channel(client, h, url=u)
        assert resp.status_code == 422, f"{u} -> {resp.status_code}"

    # Local loopback HTTP explicitly allowed.
    ok_local = _mk_channel(client, h, kind="webhook", url="http://127.0.0.1:3999/hook")
    assert ok_local.status_code == 201, ok_local.text

    assert _mk_channel(client, h, kind="telegram", url="https://api.telegram.org/x", chat_id="123").status_code == 422
    assert _mk_channel(client, h, kind="telegram", chat_id="abc").status_code == 422
    assert _mk_channel(client, h, kind="telegram", chat_id="123456", chat_id_extra="x").status_code == 422  # extra forbid
    assert _mk_channel(client, h, kind="slack", chat_id="123").status_code == 422
    assert _mk_channel(client, h, token="secret").status_code == 422
    assert _mk_channel(client, h, bot_token="secret").status_code == 422
    assert _mk_channel(client, h, events=[]).status_code == 422
    assert _mk_channel(client, h, events=["bogus.event"]).status_code == 422

    proj = create_project(client, admin_ctx["token"], "Channel Scope Project")
    ok_tg = _mk_channel(
        client,
        h,
        name="Telegram ops",
        kind="telegram",
        url=None,
        chat_id="-100123456789",
        events=["*"],
        project_id=proj["id"],
    )
    assert ok_tg.status_code == 201, ok_tg.text
    body = ok_tg.json()
    assert body["chat_id"] == "-100123456789"
    assert body["url_configured"] is False and body["url_masked"] is None

    missing_proj = _mk_channel(client, h, project_id="does-not-exist")
    assert missing_proj.status_code == 404

    # PATCH kind is immutable via extra=forbid.
    tg_id = body["id"]
    assert client.patch(f"/api/mc/notifications/channels/{tg_id}", json={"kind": "slack"}, headers=h).status_code == 422


def test_dry_run_vs_real_network_error_and_ntfy_unicode(client, admin_ctx, fake_http, monkeypatch):
    h = admin_ctx["headers"]
    slack = _mk_channel(client, h).json()
    cid = slack["id"]

    # Default body omitted -> dry_run True, no network call.
    r_dry = client.post(f"/api/mc/notifications/channels/{cid}/test", headers=h)
    assert r_dry.status_code == 200
    data = r_dry.json()
    assert data["dry_run"] is True and data["would_send"] is True and data["ok"] is True
    assert data["preview"]["url_masked"] == "https://hooks.slack.com/***"
    assert "supersecrettokenpart" not in r_dry.text
    assert fake_http == []

    r_live = client.post(f"/api/mc/notifications/channels/{cid}/test", json={"dry_run": False}, headers=h)
    assert r_live.status_code == 200 and r_live.json()["ok"] is True
    assert len(fake_http) == 1
    db = SessionLocal()
    try:
        row = db.get(NotificationChannel, cid)
        assert row.last_status == "ok 200" and row.last_sent_at is not None
    finally:
        db.close()

    # ConnectError with secret URL in message is swallowed and never leaked.
    def raising_post(url, *, json_body=None, text_body=None, headers=None):
        raise httpx.ConnectError(f"boom secret-url {url}")

    import app.services_ops_reports as svc

    monkeypatch.setattr(svc, "_http_post", raising_post)
    r_err = client.post(f"/api/mc/notifications/channels/{cid}/test", json={"dry_run": False}, headers=h)
    assert r_err.status_code == 200
    assert r_err.json()["ok"] is False and r_err.json()["summary"] == "network_error"
    assert "secret" not in r_err.text.lower()
    db = SessionLocal()
    try:
        assert db.get(NotificationChannel, cid).last_status == "network_error"
    finally:
        db.close()

    # ntfy unicode / emoji header ASCII-safe.
    ntfy = _mk_channel(
        client, h, name="警报 🚀 Ops", kind="ntfy", url="https://ntfy.example/topic", events=["*"]
    ).json()
    captured = []

    def ntfy_fake(url, *, json_body=None, text_body=None, headers=None):
        captured.append((url, json_body, text_body, headers))
        return 200, "ok"

    monkeypatch.setattr(svc, "_http_post", ntfy_fake)
    r_n = client.post(
        f"/api/mc/notifications/channels/{ntfy['id']}/test", json={"dry_run": False}, headers=h
    )
    assert r_n.status_code == 200 and r_n.json()["ok"] is True
    title_header = captured[0][3]["Title"]
    assert title_header.isascii()
    title_header.encode("latin1")
    # Pure builder check with emoji-only title also yields ASCII fallback.
    built = build_channel_message("ntfy", title="🚀🎉", body="hi", severity="high", chat_id=None)
    assert built["headers"]["Title"].isascii() and built["headers"]["Priority"] == "high"


def test_telegram_env_token_only_503_and_hygiene(client, admin_ctx, monkeypatch):
    import app.services_ops_reports as svc

    h = admin_ctx["headers"]
    monkeypatch.delenv("FMC_TELEGRAM_BOT_TOKEN", raising=False)
    tg = _mk_channel(client, h, kind="telegram", url=None, chat_id="-1009988", name="TG Ops").json()
    cid = tg["id"]
    secret = "123456:TESTBOTTOKENXYZ"

    calls = []

    def fake(url, *, json_body=None, text_body=None, headers=None):
        calls.append((url, json_body))
        return 200, "ok"

    monkeypatch.setattr(svc, "_http_post", fake)

    r_dry = client.post(f"/api/mc/notifications/channels/{cid}/test", json={"dry_run": True}, headers=h)
    assert r_dry.status_code == 200
    assert r_dry.json()["would_send"] is False
    assert "FMC_TELEGRAM_BOT_TOKEN" in r_dry.json()["message"]
    assert calls == []

    r_503 = client.post(f"/api/mc/notifications/channels/{cid}/test", json={"dry_run": False}, headers=h)
    assert r_503.status_code == 503
    assert "FMC_TELEGRAM_BOT_TOKEN" in r_503.json()["detail"]
    assert calls == []

    monkeypatch.setenv("FMC_TELEGRAM_BOT_TOKEN", secret)
    r_list = client.get("/api/mc/notifications/channels", headers=h)
    assert r_list.json()["telegram_token_configured"] is True

    r_live = client.post(f"/api/mc/notifications/channels/{cid}/test", json={"dry_run": False}, headers=h)
    assert r_live.status_code == 200 and r_live.json()["ok"] is True
    assert secret not in r_live.text
    assert len(calls) == 1
    assert calls[0][0] == f"https://api.telegram.org/bot{secret}/sendMessage"
    assert calls[0][1]["chat_id"] == "-1009988"

    db = SessionLocal()
    try:
        row = db.get(NotificationChannel, cid)
        assert row.last_status == "ok 200" and secret not in (row.last_status or "")
        all_cols = json.dumps({c.name: getattr(row, c.name) for c in row.__table__.columns}, default=str)
        assert secret not in all_cols
        audits = db.scalars(select(models.AuditEvent)).all()
        audit_dump = json.dumps([{"s": a.summary, "m": a.event_metadata} for a in audits], default=str)
        assert secret not in audit_dump
    finally:
        db.close()
    assert secret not in client.get(f"/api/mc/notifications/channels/{cid}", headers=h).text


def test_slack_mention_escaping(client, admin_ctx, monkeypatch):
    h = admin_ctx["headers"]
    import app.services_ops_reports as svc

    msg = build_channel_message("slack", title="Ping <!channel> now", body="<!here> <@U123>", severity="high", chat_id=None)
    assert "&lt;" in msg["json_body"]["text"]
    assert "<!channel>" not in msg["json_body"]["text"]
    assert "<!here>" not in msg["json_body"]["text"]

    calls = []

    def fake(url, *, json_body=None, text_body=None, headers=None):
        calls.append((url, {"json_body": json_body, "text_body": text_body, "headers": headers}))
        return 200, "ok"

    monkeypatch.setattr(svc, "_http_post", fake)
    r_ch = _mk_channel(client, h, events=["*"])
    assert r_ch.status_code == 201
    r = client.post(
        "/api/mc/notifications/emit",
        json={"event": "operator.custom", "title": "Ping <!channel> now", "body": "<!channel>", "dry_run": False},
        headers=h,
    )
    assert r.status_code == 200, r.text
    assert r.json()["delivered"] == 1 and r.json()["attempted"] == 1
    assert len(calls) == 1
    text = calls[0][1]["json_body"]["text"]
    assert "<!channel>" not in text and "&lt;!channel&gt;" in text


def test_event_bus_delivery_and_emit_matching(client, admin_ctx, monkeypatch):
    import app.services_ops_reports as svc

    h = admin_ctx["headers"]
    p1 = create_project(client, admin_ctx["token"], "Project One")
    p2 = create_project(client, admin_ctx["token"], "Project Two")

    global_ch = _mk_channel(client, h, name="Global budget", events=["budget.exceeded"]).json()
    _mk_channel(client, h, name="P2 budget", kind="webhook", url="https://hooks.example.com/p2secretpath", events=["budget.exceeded"], project_id=p2["id"])
    _mk_channel(client, h, name="Disabled", events=["*"], enabled=False)
    _mk_channel(client, h, name="Other event", events=["task.failed"])

    calls = []

    def fake(url, *, json_body=None, text_body=None, headers=None):
        calls.append({"url": url, "json_body": json_body})
        return 200, "ok"

    monkeypatch.setattr(svc, "_http_post", fake)
    services_event_bus.unregister_event_listener(_on_event_bus_event)
    try:
        # Self-heal after listener registry cleared.
        services_event_bus.clear_event_listeners()
        ensure_listener_registered()

        services_event_bus.publish_event(
            "budget.exceeded",
            {"title": "Budget exceeded", "body": "Cap reached", "project_id": p1["id"], "severity": "critical"},
        )
        assert len(calls) == 1
        assert calls[0]["url"] == SLACK_SECRET_URL

        services_event_bus.publish_event(
            "budget.exceeded",
            {"title": "P2 budget", "body": "P2 cap", "project_id": p2["id"], "severity": "critical"},
        )
        assert len(calls) == 3  # global + p2-scoped only

        db = SessionLocal()
        try:
            assert db.get(NotificationChannel, global_ch["id"]).last_status == "ok 200"
        finally:
            db.close()

        # Emit dry-run preview -> zero network calls; exact matching count.
        before = len(calls)
        r_prev = client.post(
            "/api/mc/notifications/emit",
            json={"event": "budget.exceeded", "title": "Prev", "body": "Body", "project_id": p1["id"], "dry_run": True},
            headers=h,
        )
        assert r_prev.status_code == 200
        assert r_prev.json() == {"event": "budget.exceeded", "dry_run": True, "matching_channels": 1}
        assert len(calls) == before

        # Emit real for P2 -> global + p2-scoped = 2; results never contain urls.
        r_send = client.post(
            "/api/mc/notifications/emit",
            json={"event": "budget.exceeded", "title": "Send", "body": "Go", "project_id": p2["id"], "severity": "high", "dry_run": False},
            headers=h,
        )
        assert r_send.status_code == 200, r_send.text
        data = r_send.json()
        assert data["delivered"] == 2 and data["attempted"] == 2
        assert "hooks.example.com/p2secretpath" not in r_send.text
        for res in data["results"]:
            assert "url" not in res and "url_masked" not in res

        # Invalid event pattern -> 422; nonexistent project -> 404.
        assert client.post("/api/mc/notifications/emit", json={"event": "bad event!", "title": "t", "body": "b"}, headers=h).status_code == 422
        assert client.post("/api/mc/notifications/emit", json={"event": "operator.test", "title": "t", "body": "b", "project_id": "nope"}, headers=h).status_code == 404
    finally:
        ensure_listener_registered()


def _seed_report_data(client, admin_ctx):
    h = admin_ctx["headers"]
    token = admin_ctx["token"]
    p1 = create_project(client, token, "Alpha Report Project")
    p2 = create_project(client, token, "Beta Report Project")

    t1 = create_task(client, token, p1["id"], title="<script>alert(1)</script>")
    t2 = create_task(client, token, p1["id"], title="=SUM(A1)")

    db = SessionLocal()
    try:
        task1 = db.get(models.Task, t1["id"])
        task1.status = "done"
        admin_user = db.scalar(select(models.User).limit(1))
        uid = admin_user.id if admin_user else "admin"

        db.add(
            CompletionReceipt(
                task_id=t1["id"],
                project_id=p1["id"],
                agent_id=None,
                summary="<script>alert(1)</script> shipped",
                result_excerpt="",
                tokens_in=100,
                tokens_out=50,
                cost_usd=0.25,
                reviewer_type="user",
                reviewer_id=uid,
            )
        )
        db.add(
            CompletionReceipt(
                task_id=t2["id"],
                project_id=p1["id"],
                agent_id=None,
                summary="=HYPERLINK(\"http://evil\")",
                result_excerpt="",
                tokens_in=10,
                tokens_out=5,
                cost_usd=0.05,
                reviewer_type="user",
                reviewer_id=uid,
            )
        )
        db.add(models.UsageEvent(project_id=p1["id"], tokens_in=100, tokens_out=50, cost_usd=0.25))
        db.add(models.UsageEvent(project_id=p2["id"], tokens_in=999, tokens_out=1, cost_usd=9.5))
        db.add(
            models.Approval(
                title="=cmd|'/C calc'!A0",
                project_id=p1["id"],
                requested_by=uid,
                status="approved",
            )
        )
        db.add(models.AuditEvent(action="security.blocked_action", actor_type="user", actor_id=uid, summary="Blocked risky tool call"))
        db.commit()
    finally:
        db.close()
    return p1, p2


def test_operator_report_and_exports(client, admin_ctx):
    h = admin_ctx["headers"]
    p1, p2 = _seed_report_data(client, admin_ctx)

    r = client.get(f"/api/mc/reports/operator?days=7&project_id={p1['id']}", headers=h)
    assert r.status_code == 200, r.text
    rep = r.json()
    assert rep["project_name"] == "Alpha Report Project"
    assert rep["period_days"] == 7
    assert rep["summary"]["cost_usd"] == 0.25
    assert rep["summary"]["tokens_in"] == 100
    assert rep["summary"]["tokens_out"] == 50
    assert rep["summary"]["tasks_done"] == 1
    assert len(rep["receipts"]) == 2
    assert all(row["project_id"] in (p1["id"], None) or True for row in rep["cost_by_project"])
    assert [row["project_id"] for row in rep["cost_by_project"]] == [p1["id"]]
    assert len(rep["audit_highlights"]) >= 1

    r_all = client.get("/api/mc/reports/operator?days=7", headers=h)
    assert r_all.status_code == 200 and r_all.json()["summary"]["cost_usd"] == 9.75

    # HTML export — escaped XSS, zero literal script open tags.
    r_html = client.get(f"/api/mc/reports/operator/export?format=html&days=7&project_id={p1['id']}", headers=h)
    assert r_html.status_code == 200
    assert r_html.headers["content-type"].startswith("text/html")
    assert "attachment" in r_html.headers["content-disposition"]
    assert r_html.headers["content-disposition"].endswith('.html"')
    assert r_html.headers["x-content-type-options"] == "nosniff"
    assert "<script" not in r_html.text.lower()
    assert "&lt;script&gt;" in r_html.text
    assert "Mission Control Operator Report" in r_html.text

    # CSV export — formula injection protected.
    r_csv = client.get("/api/mc/reports/operator/export?format=csv&days=7", headers=h)
    assert r_csv.status_code == 200
    assert r_csv.headers["content-type"].startswith("text/csv")
    assert "attachment" in r_csv.headers["content-disposition"]
    assert "'=SUM(A1)" in r_csv.text
    for line in r_csv.text.splitlines():
        for cell in line.split(","):
            assert not cell.startswith("=SUM")

    # JSON export.
    r_json = client.get("/api/mc/reports/operator/export?format=json&days=7", headers=h)
    assert r_json.status_code == 200 and r_json.headers["content-type"].startswith("application/json")
    assert r_json.json()["summary"]["cost_usd"] == 9.75

    assert client.get("/api/mc/reports/operator/export?format=xml", headers=h).status_code == 422
    assert client.get("/api/mc/reports/operator?days=0", headers=h).status_code == 422
    assert client.get(f"/api/mc/reports/operator?project_id=missing", headers=h).status_code == 404


def test_pure_renderers_and_csv_injection():
    report = {
        "generated_at": "2026-01-01T00:00:00+00:00",
        "period_days": 7,
        "since": "2025-12-25T00:00:00+00:00",
        "project_id": None,
        "project_name": 'All <img src=x onerror="alert(1)">',
        "summary": {"cost_usd": 0.25, "tasks_created": 1},
        "cost_by_project": [{"project_id": "p1", "project_name": 'A "B"', "cost_usd": 0.25, "tokens": 150}],
        "receipts": [
            {
                "receipt_id": "r1",
                "task_id": "t1",
                "task_title": '=HYPERLINK("x")',
                "cost_usd": 0.25,
                "tokens_in": 100,
                "tokens_out": 50,
                "reviewer_type": "user",
                "summary": "<script>alert(1)</script>",
                "created_at": "2026-01-01T00:00:00+00:00",
            }
        ],
        "approvals": [
            {
                "id": "a1",
                "title": "  -2+3+cmd",
                "status": "pending",
                "project_id": None,
                "decided_at": None,
                "created_at": "2026-01-01T00:00:00+00:00",
            }
        ],
        "audit_highlights": [],
    }
    html_out = render_report_html(report)
    assert "<script" not in html_out.lower()
    assert "<img" not in html_out.lower()
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in html_out
    assert "&quot;" in html_out
    assert "<!doctype html>" in html_out.lower()

    csv_out = render_report_csv(report)
    assert "'=HYPERLINK" in csv_out
    assert "'  -2+3" in csv_out or "'-2+3" in csv_out
