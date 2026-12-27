"""Verify assistant secrets never leak into export, audit, logs or settings responses."""

from __future__ import annotations

import json

import httpx

from app import assistant_service

from tests.helpers import auth, create_member, setup_admin

SUPER_SECRET = "sk-pr-supersecretkey-XYZ123456789-neverleakme"


def test_secret_never_in_export_audit_or_settings(client, monkeypatch):
    token = setup_admin(client)["token"]

    def verify_handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("authorization") == f"Bearer {SUPER_SECRET}"
        return httpx.Response(200, json={"data": []})

    monkeypatch.setattr(
        assistant_service,
        "_make_sync_client",
        lambda *a, **kw: httpx.Client(transport=httpx.MockTransport(verify_handler)),
    )
    put = client.put(
        "/api/mc/assistant/settings",
        json={
            "mode": "flightplan_token",
            "token": SUPER_SECRET,
            "base_url": "https://flightplan.ai/v1/",
        },
        headers=auth(token),
    )
    assert put.status_code == 200
    assert SUPER_SECRET not in put.text
    assert "assistant_connections" not in put.text

    # Export must be an explicit allowlist and must not contain the secret or table dump.
    export_resp = client.get("/api/mc/export", headers=auth(token))
    assert export_resp.status_code == 200
    assert SUPER_SECRET not in export_resp.text
    assert "assistant_connections" not in export_resp.json()
    export_json = json.dumps(export_resp.json())
    assert SUPER_SECRET not in export_json
    assert "secret_value" not in export_json

    # Audit list must never include secret in summary/detail/metadata.
    audit_resp = client.get("/api/mc/audit?limit=200", headers=auth(token))
    assert audit_resp.status_code == 200
    assert SUPER_SECRET not in audit_resp.text
    for item in audit_resp.json()["items"]:
        assert SUPER_SECRET not in json.dumps(item)

    settings = client.get("/api/mc/assistant/settings", headers=auth(token))
    assert settings.status_code == 200
    assert SUPER_SECRET not in settings.text
    assert settings.json()["token_preview"] == "sk-pr-s...akme"

    # Delete settings writes audit entry — still no secret.
    client.delete("/api/mc/assistant/settings", headers=auth(token))
    audit_after = client.get("/api/mc/audit?limit=200", headers=auth(token))
    assert SUPER_SECRET not in audit_after.text


def test_member_cannot_export_and_token_preview_not_raw_secret(client, monkeypatch):
    admin_token = setup_admin(client)["token"]
    member = create_member(client)
    member_token = member["token"]

    transport = httpx.MockTransport(lambda req: httpx.Response(200, json={"ok": True}))
    monkeypatch.setattr(
        assistant_service, "_make_sync_client", lambda *a, **kw: httpx.Client(transport=transport)
    )
    resp = client.put(
        "/api/mc/assistant/settings",
        json={"mode": "byok", "provider": "openai", "token": SUPER_SECRET},
        headers=auth(member_token),
    )
    assert resp.status_code == 200
    preview = resp.json()["token_preview"]
    assert SUPER_SECRET != preview and SUPER_SECRET not in preview
    assert preview.startswith("sk-pr-s...")

    # Non-admin member cannot access admin export endpoint.
    assert client.get("/api/mc/export", headers=auth(member_token)).status_code == 403
    # Admin export does not include member's provider secret either.
    admin_export = client.get("/api/mc/export", headers=auth(admin_token))
    assert SUPER_SECRET not in admin_export.text
