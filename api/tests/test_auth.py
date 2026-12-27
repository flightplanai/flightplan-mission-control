"""Tests for first-run setup, login, sessions and auth gating."""

from __future__ import annotations

import json

from app.database import SessionLocal
from app import models
from app.security import hash_token, hash_password, verify_password
from tests.helpers import (
    ADMIN_EMAIL,
    ADMIN_NAME,
    ADMIN_PASSWORD,
    auth,
    expire_session,
    login,
    setup_admin,
)


PUBLIC_GET = ["/api/health", "/api/auth/status"]

PROTECTED_REQUESTS = [
    ("get", "/api/auth/me"),
    ("get", "/api/mc/overview"),
    ("get", "/api/mc/projects"),
    ("post", "/api/mc/projects"),
    ("get", "/api/mc/agents"),
    ("post", "/api/mc/agents"),
    ("get", "/api/mc/tasks"),
    ("post", "/api/mc/tasks"),
    ("get", "/api/mc/messages"),
    ("post", "/api/mc/messages"),
    ("get", "/api/mc/approvals"),
    ("post", "/api/mc/approvals"),
    ("get", "/api/mc/audit"),
    ("get", "/api/mc/usage/summary"),
    ("get", "/api/mc/settings"),
    ("patch", "/api/mc/settings"),
    ("get", "/api/mc/mcp/info"),
    ("post", "/api/mc/mcp"),
]


def test_health_and_auth_status_are_public(client):
    health = client.get("/api/health")
    assert health.status_code == 200
    body = health.json()
    assert body["status"] == "ok"
    assert "version" in body

    status = client.get("/api/auth/status")
    assert status.status_code == 200
    assert status.json() == {"setup_required": True, "local_enabled": True}


def test_setup_login_me_flow(client):
    created = setup_admin(client)
    assert created["token"].startswith("fms_")
    user = created["user"]
    assert user["email"] == ADMIN_EMAIL
    assert user["name"] == ADMIN_NAME
    assert user["role"] == "admin"
    assert set(user.keys()) == {"id", "email", "name", "role"}

    status = client.get("/api/auth/status").json()
    assert status == {"setup_required": False, "local_enabled": True}

    # Second setup is rejected.
    again = client.post(
        "/api/auth/setup",
        json={"email": "other@example.com", "password": "another-password-1"},
    )
    assert again.status_code == 409
    assert isinstance(again.json()["detail"], str)

    # /me works with the issued token.
    me = client.get("/api/auth/me", headers=auth(created["token"]))
    assert me.status_code == 200
    assert me.json()["user"]["id"] == user["id"]
    assert "password" not in json.dumps(me.json()).lower()

    # Invalid login.
    bad = client.post("/api/auth/login", json={"email": ADMIN_EMAIL, "password": "wrong-password"})
    assert bad.status_code == 401
    assert bad.json() == {"detail": "Invalid email or password"}
    unknown = client.post("/api/auth/login", json={"email": "nobody@example.com", "password": ADMIN_PASSWORD})
    assert unknown.status_code == 401

    # Valid login (case-insensitive email) returns a fresh token.
    logged = login(client, email=ADMIN_EMAIL.upper(), password=ADMIN_PASSWORD)
    assert logged["token"] != created["token"]
    assert logged["user"]["id"] == user["id"]
    me2 = client.get("/api/auth/me", headers=auth(logged["token"]))
    assert me2.status_code == 200


def test_setup_accepts_minimal_name_default(client):
    response = client.post(
        "/api/auth/setup",
        json={"email": "Solo@Example.com", "password": "long-enough-password"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["user"]["email"] == "solo@example.com"
    assert body["user"]["name"] == "solo"
    assert body["user"]["role"] == "admin"


def test_protected_routes_require_bearer(client):
    for method, path in PROTECTED_REQUESTS:
        response = getattr(client, method)(path)
        assert response.status_code == 401, f"{method.upper()} {path} -> {response.status_code}"
        body = response.json()
        assert isinstance(body.get("detail"), str) and body["detail"]

        response = getattr(client, method)(path, headers={"Authorization": "Bearer not-a-real-token"})
        assert response.status_code == 401, f"{method.upper()} {path} (bad token)"

        response = getattr(client, method)(path, headers={"Authorization": "Basic abc"})
        assert response.status_code == 401, f"{method.upper()} {path} (wrong scheme)"


def test_forged_bearer_token_with_submitted_token_hash_fails(client):
    setup_admin(client)
    # Even if someone presents a token whose *hash* is known, lookup hashes the input.
    token = "fmc_" + "x" * 40
    response = client.get("/api/mc/overview", headers=auth(token))
    assert response.status_code == 401


def test_password_and_session_tokens_hashed_at_rest(client):
    created = setup_admin(client)
    raw_token = created["token"]

    db = SessionLocal()
    try:
        user = db.query(models.User).filter_by(email=ADMIN_EMAIL).one()
        assert user.password_hash != ADMIN_PASSWORD
        assert ADMIN_PASSWORD not in user.password_hash
        assert user.password_hash.startswith("pbkdf2_sha256$600000$")
        assert verify_password(ADMIN_PASSWORD, user.password_hash)
        assert not verify_password("wrong", user.password_hash)

        sessions = db.query(models.AuthSession).all()
        assert len(sessions) == 1
        assert sessions[0].token_hash == hash_token(raw_token)
        assert sessions[0].token_hash != raw_token
        assert raw_token not in sessions[0].token_hash
    finally:
        db.close()

    # Password hash / session hash never appear in API responses.
    me_raw = client.get("/api/auth/me", headers=auth(raw_token)).text
    assert "pbkdf2" not in me_raw
    assert raw_token not in me_raw


def test_expired_session_rejected_and_logout_revokes(client):
    created = setup_admin(client)
    raw_token = created["token"]

    db = SessionLocal()
    try:
        session_id = db.query(models.AuthSession).one().id
    finally:
        db.close()

    expire_session(session_id)
    expired = client.get("/api/auth/me", headers=auth(raw_token))
    assert expired.status_code == 401
    assert expired.json()["detail"] == "Invalid or expired token"

    fresh = login(client)
    assert client.get("/api/auth/me", headers=auth(fresh["token"])).status_code == 200

    logout = client.post("/api/auth/logout", headers=auth(fresh["token"]))
    assert logout.status_code == 200
    assert logout.json() == {"ok": True}
    assert client.get("/api/auth/me", headers=auth(fresh["token"])).status_code == 401


def test_validation_errors_are_json_strings(client):
    response = client.post("/api/auth/setup", json={"email": "not-an-email", "password": "short"})
    assert response.status_code == 422
    body = response.json()
    assert isinstance(body["detail"], str)
    assert body["detail"]

    missing = client.post("/api/auth/login", json={"email": ADMIN_EMAIL})
    assert missing.status_code == 422
    assert isinstance(missing.json()["detail"], str)

    not_found = client.get("/api/does-not-exist")
    assert not_found.status_code == 404
    assert not_found.json() == {"detail": "Not Found"}


def test_cors_allows_localhost_3100(client):
    preflight = client.options(
        "/api/auth/login",
        headers={
            "Origin": "http://localhost:3100",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )
    assert preflight.status_code == 200
    assert preflight.headers.get("access-control-allow-origin") == "http://localhost:3100"

    simple = client.get("/api/health", headers={"Origin": "http://localhost:3100"})
    assert simple.headers.get("access-control-allow-origin") == "http://localhost:3100"

    evil = client.get("/api/health", headers={"Origin": "http://evil.example"})
    assert evil.headers.get("access-control-allow-origin") is None
