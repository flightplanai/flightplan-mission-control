"""Hermetic tests for assistant settings, token verification and onboarding."""

from __future__ import annotations

import uuid

import httpx
import pytest
from sqlalchemy import inspect

from app import assistant_service
from app.database import SessionLocal, get_engine
from app.models_assistant import AssistantConnection

from tests.helpers import auth, create_member, setup_admin

FP_TOKEN = "sk-pr-testtoken-1234567890a1b2"


def _mock_sync_client(handler):
    transport = httpx.MockTransport(handler)
    return lambda *args, **kwargs: httpx.Client(transport=transport, timeout=10.0)


def _save_fp(client, token, secret=FP_TOKEN, **extra):
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path.endswith("/models")
        assert request.headers.get("authorization") == f"Bearer {secret}"
        return httpx.Response(200, json={"object": "list", "data": []})

    orig = assistant_service._make_sync_client
    factory = _mock_sync_client(handler)
    assistant_service._make_sync_client = factory
    try:
        payload = {"mode": "flightplan_token", "token": secret, **extra}
        return client.put("/api/mc/assistant/settings", json=payload, headers=auth(token))
    finally:
        assistant_service._make_sync_client = orig


def test_assistant_table_registered_and_created():
    assert "assistant_connections" in __import__("app.database", fromlist=["Base"]).Base.metadata.tables
    engine = get_engine()
    table_names = inspect(engine).get_table_names()
    assert "assistant_connections" in table_names
    cols = {col["name"] for col in inspect(engine).get_columns("assistant_connections")}
    assert {
        "user_id",
        "mode",
        "provider",
        "base_url",
        "model",
        "secret_value",
        "secret_last_four",
        "secret_prefix",
        "created_at",
        "updated_at",
    } <= cols


def test_unauthenticated_401_on_all_five_routes(client):
    assert client.get("/api/mc/assistant/settings").status_code == 401
    assert (
        client.put(
            "/api/mc/assistant/settings",
            json={"mode": "flightplan_token", "token": FP_TOKEN},
        ).status_code
        == 401
    )
    assert client.delete("/api/mc/assistant/settings").status_code == 401
    assert client.post("/api/mc/assistant/token-request", json={}).status_code == 401
    assert (
        client.post("/api/mc/assistant/chat", json={"message": "hello"}).status_code
        == 401
    )


def test_settings_default_config_shape(client):
    token = setup_admin(client)["token"]
    resp = client.get("/api/mc/assistant/settings", headers=auth(token))
    assert resp.status_code == 200
    data = resp.json()
    assert set(data.keys()) == {
        "configured",
        "mode",
        "provider",
        "base_url",
        "model",
        "token_preview",
        "updated_at",
    }
    assert data == {
        "configured": False,
        "mode": None,
        "provider": None,
        "base_url": None,
        "model": None,
        "token_preview": None,
        "updated_at": None,
    }


def test_put_verify_success_persists_and_returns_masked_preview_only(client, monkeypatch):
    token = setup_admin(client)["token"]
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["auth"] = request.headers.get("authorization")
        return httpx.Response(200, json={"data": [{"id": "m1"}]})

    transport = httpx.MockTransport(handler)
    monkeypatch.setattr(
        assistant_service,
        "_make_sync_client",
        lambda *a, **kw: httpx.Client(transport=transport),
    )
    resp = client.put(
        "/api/mc/assistant/settings",
        json={"mode": "flightplan_token", "token": FP_TOKEN},
        headers=auth(token),
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert seen["url"] == "https://flightplan.ai/v1/models"
    assert seen["auth"] == f"Bearer {FP_TOKEN}"
    assert data["configured"] is True
    assert data["mode"] == "flightplan_token"
    assert data["provider"] == "flightplan"
    assert data["base_url"] == "https://flightplan.ai/v1"
    assert data["model"] == "deepseek/deepseek-v4.1-flash-1214"
    assert data["token_preview"] == "sk-pr-t...a1b2"
    assert data["updated_at"]
    assert FP_TOKEN not in resp.text
    assert "secret_value" not in data

    fetched = client.get("/api/mc/assistant/settings", headers=auth(token))
    assert fetched.json() == data
    assert FP_TOKEN not in fetched.text

    db = SessionLocal()
    try:
        row = db.query(AssistantConnection).one()
        assert row.secret_value == FP_TOKEN
        assert row.secret_prefix == "sk-pr-t"
        assert row.secret_last_four == "a1b2"
    finally:
        db.close()


@pytest.mark.parametrize(
    "payload,expected_base,expected_model",
    [
        ({"mode": "byok", "provider": "deepseek"}, "https://api.deepseek.com/v1", "deepseek-chat"),
        ({"mode": "byok", "provider": "openai"}, "https://api.openai.com/v1", "gpt-4o-mini"),
        (
            {"mode": "byok", "provider": "custom", "model": "llama3.1"},
            "http://127.0.0.1:11434/v1",
            "llama3.1",
        ),
    ],
)
def test_byok_provider_defaults_and_base_url_normalization(
    client, monkeypatch, payload, expected_base, expected_model
):
    token = setup_admin(client)["token"]
    secret = "sk-byok-secret-key-9876"
    transport = httpx.MockTransport(lambda req: httpx.Response(200, json={"data": []}))
    monkeypatch.setattr(
        assistant_service, "_make_sync_client", lambda *a, **kw: httpx.Client(transport=transport)
    )
    resp = client.put(
        "/api/mc/assistant/settings",
        json={**payload, "token": secret, "base_url": expected_base + "/"},
        headers=auth(token),
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["base_url"] == expected_base
    assert data["model"] == expected_model
    assert secret not in resp.text


def test_custom_byok_missing_model_422(client, monkeypatch):
    token = setup_admin(client)["token"]
    called = {"n": 0}

    def factory(*a, **kw):
        called["n"] += 1
        raise AssertionError("network must not run on validation failure")

    monkeypatch.setattr(assistant_service, "_make_sync_client", factory)
    resp = client.put(
        "/api/mc/assistant/settings",
        json={"mode": "byok", "provider": "custom", "token": FP_TOKEN},
        headers=auth(token),
    )
    assert resp.status_code == 422
    assert resp.json()["detail"] == "model is required for custom BYOK provider"
    assert called["n"] == 0


@pytest.mark.parametrize(
    "base_url",
    ["ftp://example.com/v1", "not-a-url", "https://user:pass@example.com/v1", "http://", "file:///tmp/x"],
)
def test_invalid_base_url_422(client, base_url):
    token = setup_admin(client)["token"]
    resp = client.put(
        "/api/mc/assistant/settings",
        json={"mode": "flightplan_token", "token": FP_TOKEN, "base_url": base_url},
        headers=auth(token),
    )
    assert resp.status_code == 422


def test_short_token_422(client):
    token = setup_admin(client)["token"]
    resp = client.put(
        "/api/mc/assistant/settings",
        json={"mode": "flightplan_token", "token": "short"},
        headers=auth(token),
    )
    assert resp.status_code == 422


def test_put_verify_upstream_401_returns_400_and_does_not_persist(client, monkeypatch):
    token = setup_admin(client)["token"]
    # First store a good config so we can prove failed verification doesn't overwrite it.
    good_transport = httpx.MockTransport(lambda req: httpx.Response(200, json={"ok": True}))
    monkeypatch.setattr(
        assistant_service, "_make_sync_client", lambda *a, **kw: httpx.Client(transport=good_transport)
    )
    first = client.put(
        "/api/mc/assistant/settings", json={"mode": "flightplan_token", "token": FP_TOKEN}, headers=auth(token)
    )
    assert first.status_code == 200

    bad_transport = httpx.MockTransport(
        lambda req: httpx.Response(401, json={"error": f"bad key {FP_TOKEN}"})
    )
    monkeypatch.setattr(
        assistant_service, "_make_sync_client", lambda *a, **kw: httpx.Client(transport=bad_transport)
    )
    new_secret = "sk-pr-brandnewsecret-9999"
    resp = client.put(
        "/api/mc/assistant/settings",
        json={"mode": "flightplan_token", "token": new_secret},
        headers=auth(token),
    )
    assert resp.status_code == 400
    assert resp.json() == {"detail": "Token verification failed. Check your token and base URL."}
    assert new_secret not in resp.text and FP_TOKEN not in resp.text

    after = client.get("/api/mc/assistant/settings", headers=auth(token)).json()
    assert after["token_preview"] == "sk-pr-t...a1b2"
    db = SessionLocal()
    try:
        assert db.query(AssistantConnection).count() == 1
        assert db.query(AssistantConnection).one().secret_value == FP_TOKEN
    finally:
        db.close()


def test_put_verify_network_exception_400_and_never_saves(client, monkeypatch):
    token = setup_admin(client)["token"]

    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("timed out", request=request)

    monkeypatch.setattr(
        assistant_service,
        "_make_sync_client",
        lambda *a, **kw: httpx.Client(transport=httpx.MockTransport(handler)),
    )
    resp = client.put(
        "/api/mc/assistant/settings", json={"mode": "flightplan_token", "token": FP_TOKEN}, headers=auth(token)
    )
    assert resp.status_code == 400
    assert resp.json() == {"detail": "Could not reach the model endpoint to verify token."}
    assert client.get("/api/mc/assistant/settings", headers=auth(token)).json()["configured"] is False


def test_delete_settings_idempotent(client):
    token = setup_admin(client)["token"]
    saved = _save_fp(client, token)
    assert saved.status_code == 200
    r1 = client.delete("/api/mc/assistant/settings", headers=auth(token))
    r2 = client.delete("/api/mc/assistant/settings", headers=auth(token))
    for r in (r1, r2):
        assert r.status_code == 200
        assert r.json() == {"ok": True, "configured": False}
    assert client.get("/api/mc/assistant/settings", headers=auth(token)).json()["configured"] is False


def test_token_request_valid_default_and_custom_without_network(client, monkeypatch):
    token = setup_admin(client)["token"]

    def forbidden(*a, **kw):
        raise AssertionError("token-request must never make network calls")

    monkeypatch.setattr(assistant_service, "_make_sync_client", forbidden)
    monkeypatch.setattr(assistant_service, "_make_async_client", forbidden)

    default_resp = client.post("/api/mc/assistant/token-request", json={}, headers=auth(token))
    assert default_resp.status_code == 200
    d = default_resp.json()
    uuid.UUID(d["request_id"])
    assert d["token_url"] == "https://flightplan.ai/keys"
    assert d["docs_url"] == "https://flightplan.ai/docs/guides/api-keys-complete-guide"
    assert d["expires_in"] == 900
    assert d["instructions"] == [
        "Sign in to FlightPlan in the tab that just opened (create an account first if needed).",
        "Click Create API key, name it Self-hosted Mission Control and set a monthly spend limit.",
        "Copy the sk-pr-... key shown once and paste it below — we verify and store it only on this server.",
    ]

    custom = client.post(
        "/api/mc/assistant/token-request",
        json={"flightplan_base_url": "https://fp.corp.example/"},
        headers=auth(token),
    )
    assert custom.status_code == 200
    assert custom.json()["token_url"] == "https://fp.corp.example/keys"
    assert custom.json()["docs_url"] == "https://fp.corp.example/docs/guides/api-keys-complete-guide"

    empty_body = client.post("/api/mc/assistant/token-request", headers=auth(token))
    assert empty_body.status_code == 200


@pytest.mark.parametrize("bad", ["ftp://flightplan.ai", "javascript:alert(1)", "notaurl", "https://u:p@h.example"])
def test_token_request_invalid_scheme_422(client, bad):
    token = setup_admin(client)["token"]
    resp = client.post(
        "/api/mc/assistant/token-request", json={"flightplan_base_url": bad}, headers=auth(token)
    )
    assert resp.status_code == 422


def test_cross_user_isolation_settings_and_chat(client):
    admin_token = setup_admin(client)["token"]
    member = create_member(client)
    member_token = member["token"]

    saved_a = _save_fp(client, admin_token, secret=FP_TOKEN)
    assert saved_a.status_code == 200
    assert saved_a.json()["configured"] is True

    # Member B has their own empty settings and unconfigured chat (409).
    mb = client.get("/api/mc/assistant/settings", headers=auth(member_token)).json()
    assert mb["configured"] is False
    assert mb["token_preview"] is None
    chat_b = client.post(
        "/api/mc/assistant/chat", json={"message": "hi"}, headers=auth(member_token)
    )
    assert chat_b.status_code == 409

    secret_b = "sk-pr-memberBsecret-7777"
    saved_b = _save_fp(client, member_token, secret=secret_b)
    assert saved_b.status_code == 200
    assert FP_TOKEN not in saved_b.text and secret_b not in saved_b.text

    # Member B deleting their settings leaves admin's row untouched.
    client.delete("/api/mc/assistant/settings", headers=auth(member_token))
    admin_still = client.get("/api/mc/assistant/settings", headers=auth(admin_token)).json()
    assert admin_still["configured"] is True
    assert admin_still["token_preview"] == "sk-pr-t...a1b2"
