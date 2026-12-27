"""Shared FastAPI dependencies.

``get_db`` and ``get_current_user`` are exported for other modules (including
the optional integrations router) to import.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from . import models
from .database import SessionLocal
from .models import utcnow
from .security import hash_token

bearer_scheme = HTTPBearer(auto_error=False)

_UNAUTHORIZED_HEADERS = {"WWW-Authenticate": "Bearer"}


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _credentials_error(detail: str = "Not authenticated") -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers=_UNAUTHORIZED_HEADERS,
    )


def _token_from_credentials(credentials: Optional[HTTPAuthorizationCredentials]) -> str:
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise _credentials_error("Not authenticated")
    return credentials.credentials


def _session_for_token(db: Session, raw_token: str) -> Optional[models.AuthSession]:
    token_hash = hash_token(raw_token)
    session = db.scalar(select(models.AuthSession).where(models.AuthSession.token_hash == token_hash))
    if session is None:
        return None
    if session.expires_at <= utcnow():
        db.delete(session)
        db.commit()
        return None
    return session


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> models.User:
    """Resolve a human session bearer token to a User or raise 401."""

    raw_token = _token_from_credentials(credentials)
    session = _session_for_token(db, raw_token)
    if session is None:
        raise _credentials_error("Invalid or expired token")
    user = db.get(models.User, session.user_id)
    if user is None:
        raise _credentials_error("Invalid or expired token")
    return user


def require_admin(user: models.User = Depends(get_current_user)) -> models.User:
    if user.role != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin privileges required")
    return user


@dataclass
class Principal:
    kind: str  # "user" | "agent"
    id: str
    display_name: str
    role: str
    user: Optional[models.User] = None
    agent: Optional[models.Agent] = None
    token_id: Optional[str] = None
    scopes: Optional[list] = None

    @property
    def is_admin(self) -> bool:
        return self.kind == "user" and self.role == "admin"


def require_scope(principal: Principal, scope: str) -> None:
    """Enforce an agent token scope; human users are unrestricted."""
    if principal.kind == "agent" and scope not in set(principal.scopes or []):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=f"Missing required scope: {scope}")


def get_principal(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> Principal:
    """Authenticate either a human session token or an agent token.

    Agent tokens update ``last_seen_at``/``last_used_at`` and cannot be used
    while the agent is disabled.
    """

    raw_token = _token_from_credentials(credentials)

    session = _session_for_token(db, raw_token)
    if session is not None:
        user = db.get(models.User, session.user_id)
        if user is None:
            raise _credentials_error("Invalid or expired token")
        return Principal(
            kind="user",
            id=user.id,
            display_name=user.name or user.email,
            role=user.role,
            user=user,
        )

    token_hash = hash_token(raw_token)
    agent_token = db.scalar(
        select(models.AgentToken)
        .where(models.AgentToken.token_hash == token_hash)
        .options(selectinload(models.AgentToken.agent))
    )
    if agent_token is None or agent_token.agent is None:
        raise _credentials_error("Invalid or expired token")

    agent = agent_token.agent
    if agent.status == "disabled":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Agent is disabled")

    now = utcnow()
    agent_token.last_used_at = now
    agent.last_seen_at = now
    agent.status = "online"
    db.commit()
    db.refresh(agent_token)

    return Principal(
        kind="agent",
        id=agent.id,
        display_name=agent.name,
        role="agent",
        agent=agent,
        token_id=agent_token.id,
        scopes=list(agent_token.scopes or []),
    )
