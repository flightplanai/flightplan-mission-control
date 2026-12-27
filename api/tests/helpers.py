"""Shared helpers for API tests."""

from __future__ import annotations

from typing import Any, Dict, Optional

from app import models
from app.database import SessionLocal
from app.models import utcnow
from app.security import hash_password

ADMIN_EMAIL = "admin@example.com"
ADMIN_PASSWORD = "correct-horse-battery"
ADMIN_NAME = "Ada Admin"
MEMBER_EMAIL = "member@example.com"
MEMBER_PASSWORD = "member-password-123"
MEMBER_NAME = "Miles Member"


def auth(token: Optional[str]) -> Dict[str, str]:
    return {"Authorization": f"Bearer {token}"} if token else {}


def setup_admin(
    client,
    email: str = ADMIN_EMAIL,
    password: str = ADMIN_PASSWORD,
    name: str = ADMIN_NAME,
) -> Dict[str, Any]:
    response = client.post("/api/auth/setup", json={"email": email, "password": password, "name": name})
    assert response.status_code == 200, response.text
    return response.json()


def login(client, email: str = ADMIN_EMAIL, password: str = ADMIN_PASSWORD) -> Dict[str, Any]:
    response = client.post("/api/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return response.json()


def create_user(
    email: str = MEMBER_EMAIL,
    password: str = MEMBER_PASSWORD,
    name: str = MEMBER_NAME,
    role: str = "member",
) -> models.User:
    db = SessionLocal()
    try:
        user = models.User(email=email.lower(), name=name, role=role, password_hash=hash_password(password))
        db.add(user)
        db.commit()
        db.refresh(user)
        return user
    finally:
        db.close()


def create_member(client, email: str = MEMBER_EMAIL, password: str = MEMBER_PASSWORD, name: str = MEMBER_NAME) -> Dict[str, Any]:
    create_user(email=email, password=password, name=name, role="member")
    return login(client, email=email, password=password)


def create_project(client, token: str, name: str = "Apollo", **extra) -> Dict[str, Any]:
    payload = {"name": name, **extra}
    response = client.post("/api/mc/projects", json=payload, headers=auth(token))
    assert response.status_code == 201, response.text
    return response.json()


def create_agent(client, admin_token: str, name: str = "Scout", **extra) -> Dict[str, Any]:
    payload = {"name": name, **extra}
    response = client.post("/api/mc/agents", json=payload, headers=auth(admin_token))
    assert response.status_code == 201, response.text
    return response.json()


def issue_token(client, admin_token: str, agent_id: str, payload: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    if payload is None:
        response = client.post(f"/api/mc/agents/{agent_id}/tokens", headers=auth(admin_token))
    else:
        response = client.post(f"/api/mc/agents/{agent_id}/tokens", json=payload, headers=auth(admin_token))
    assert response.status_code == 201, response.text
    return response.json()


def create_task(client, token: str, project_id: str, title: str = "Do the thing", **extra) -> Dict[str, Any]:
    payload = {"project_id": project_id, "title": title, **extra}
    response = client.post("/api/mc/tasks", json=payload, headers=auth(token))
    assert response.status_code == 201, response.text
    return response.json()


def post_message(client, token: str, body: str = "hello", **extra) -> Dict[str, Any]:
    payload = {"body": body, **extra}
    response = client.post("/api/mc/messages", json=payload, headers=auth(token))
    assert response.status_code == 201, response.text
    return response.json()


def create_approval(client, token: str, title: str = "Deploy to staging", **extra) -> Dict[str, Any]:
    payload = {"title": title, **extra}
    response = client.post("/api/mc/approvals", json=payload, headers=auth(token))
    assert response.status_code == 201, response.text
    return response.json()


def mcp_request(client, token: Optional[str], payload: Any) -> Any:
    return client.post("/api/mc/mcp", json=payload, headers=auth(token))


def mcp_call(
    client,
    token: Optional[str],
    method: str,
    params: Optional[Dict[str, Any]] = None,
    request_id: Any = 1,
) -> Dict[str, Any]:
    body: Dict[str, Any] = {"jsonrpc": "2.0", "id": request_id, "method": method}
    if params is not None:
        body["params"] = params
    response = mcp_request(client, token, body)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data.get("jsonrpc") == "2.0"
    return data


def cell_values(db_session):
    """Return (users, sessions) for direct at-rest assertions."""
    users = db_session.query(models.User).all()
    sessions = db_session.query(models.AuthSession).all()
    return users, sessions


def expire_session(session_id: str) -> None:
    db = SessionLocal()
    try:
        session = db.get(models.AuthSession, session_id)
        assert session is not None
        session.expires_at = utcnow().replace(year=2000)
        db.commit()
    finally:
        db.close()
