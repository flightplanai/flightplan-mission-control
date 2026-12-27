"""Authentication routes: first-run setup, local login, session info."""

from __future__ import annotations

import contextlib
import threading
from datetime import timedelta
from pathlib import Path
from typing import Iterator, Optional

try:
    import fcntl
except ImportError:  # pragma: no cover - non-POSIX fallback uses process lock only
    fcntl = None  # type: ignore[assignment]

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import models, schemas
from ..audit import record_audit
from ..config import get_settings
from ..deps import bearer_scheme, get_current_user, get_db, require_admin
from ..models import utcnow
from ..security import hash_password, hash_token, new_session_token, verify_password
from ..serializers import serialize_user

router = APIRouter(prefix="/api/auth", tags=["auth"])

# Well-formed PBKDF2 hash with fixed salt/derived bytes (600k iterations) so unknown
# accounts pay the same password-verification cost as real accounts.
_DUMMY_PASSWORD_HASH = "pbkdf2_sha256$600000$0123456789abcdef0123456789abcdef$" + ("0" * 64)
_SETUP_THREAD_LOCK = threading.Lock()
_POSTGRES_SETUP_LOCK_KEY = 73412001


@contextlib.contextmanager
def _serialize_initial_setup(db: Session) -> Iterator[None]:
    """Serialize first-run setup across threads and processes until commit/rollback."""

    database_url = get_settings().database_url
    with _SETUP_THREAD_LOCK:
        lock_file = None
        try:
            if database_url.startswith("sqlite") and ":memory:" not in database_url:
                db_path_str = database_url.split("sqlite:///", 1)[-1].split("?", 1)[0]
                if db_path_str:
                    lock_path = Path(db_path_str).expanduser().resolve().parent / ".mc-setup.lock"
                    lock_path.parent.mkdir(parents=True, exist_ok=True)
                    lock_file = lock_path.open("a+b")
                    if fcntl is not None:
                        fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX)
            elif not database_url.startswith("sqlite"):
                # Transaction-scoped advisory lock on PostgreSQL; auto-released at commit/rollback.
                db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": _POSTGRES_SETUP_LOCK_KEY})
            yield
        except Exception:
            db.rollback()
            raise
        finally:
            if lock_file is not None:
                try:
                    if fcntl is not None:
                        fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)
                finally:
                    lock_file.close()


def _create_session(db: Session, user: models.User) -> str:
    raw_token = new_session_token()
    ttl_hours = get_settings().session_ttl_hours
    session = models.AuthSession(
        user_id=user.id,
        token_hash=hash_token(raw_token),
        expires_at=utcnow() + timedelta(hours=ttl_hours),
    )
    db.add(session)
    return raw_token


def _auth_response(user: models.User, token: str) -> schemas.AuthResponse:
    return schemas.AuthResponse(token=token, user=schemas.UserOut(**serialize_user(user)))


@router.get("/status", response_model=schemas.AuthStatusOut)
def auth_status(db: Session = Depends(get_db)) -> schemas.AuthStatusOut:
    user_count = db.scalar(select(func.count()).select_from(models.User)) or 0
    return schemas.AuthStatusOut(setup_required=user_count == 0, local_enabled=True)


@router.post("/setup", response_model=schemas.AuthResponse)
def auth_setup(payload: schemas.SetupRequest, db: Session = Depends(get_db)) -> schemas.AuthResponse:
    with _serialize_initial_setup(db):
        user_count = db.scalar(select(func.count()).select_from(models.User)) or 0
        if user_count > 0:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Instance is already initialized; sign in instead",
            )

        name = payload.name or payload.email.split("@", 1)[0]
        user = models.User(
            email=payload.email,
            name=name,
            role="admin",
            password_hash=hash_password(payload.password),
        )
        db.add(user)
        try:
            db.flush()
        except IntegrityError:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Instance is already initialized; sign in instead",
            )

        token = _create_session(db, user)
        record_audit(
            db,
            actor_type="user",
            actor_id=user.id,
            action="auth.setup",
            target_type="user",
            target_id=user.id,
            summary=f"Initial admin account created for {user.email}",
        )
        db.commit()
        db.refresh(user)
        return _auth_response(user, token)


@router.post("/login", response_model=schemas.AuthResponse)
def auth_login(payload: schemas.LoginRequest, db: Session = Depends(get_db)) -> schemas.AuthResponse:
    user = db.scalar(select(models.User).where(models.User.email == payload.email))
    stored_hash = user.password_hash if user is not None else _DUMMY_PASSWORD_HASH
    password_ok = verify_password(payload.password, stored_hash)
    if user is None or not password_ok:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )

    token = _create_session(db, user)
    record_audit(
        db,
        actor_type="user",
        actor_id=user.id,
        action="auth.login",
        target_type="user",
        target_id=user.id,
        summary=f"{user.email} signed in",
    )
    db.commit()
    db.refresh(user)
    return _auth_response(user, token)


@router.get("/users", response_model=schemas.UserList)
def auth_list_users(
    _admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> schemas.UserList:
    users = db.scalars(select(models.User).order_by(models.User.created_at.asc(), models.User.id)).all()
    items = [schemas.UserOut(**serialize_user(u)) for u in users]
    return schemas.UserList(items=items, total=len(items))


@router.post("/users", response_model=schemas.UserOut, status_code=status.HTTP_201_CREATED)
def auth_create_user(
    payload: schemas.UserCreate,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> schemas.UserOut:
    existing = db.scalar(select(models.User).where(models.User.email == payload.email))
    if existing is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email is already registered")
    user = models.User(
        email=payload.email,
        name=payload.name or payload.email.split("@", 1)[0],
        role=payload.role,
        password_hash=hash_password(payload.password),
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email is already registered")
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="auth.user_created",
        target_type="user",
        target_id=user.id,
        summary=f"User account {user.email} ({user.role}) created by {admin.email}",
    )
    db.commit()
    db.refresh(user)
    return schemas.UserOut(**serialize_user(user))


@router.get("/me", response_model=schemas.MeResponse)
def auth_me(user: models.User = Depends(get_current_user)) -> schemas.MeResponse:
    return schemas.MeResponse(user=schemas.UserOut(**serialize_user(user)))


@router.post("/logout", response_model=schemas.TokenPairResponse)
def auth_logout(
    user: models.User = Depends(get_current_user),
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> schemas.TokenPairResponse:
    if credentials is not None and credentials.credentials:
        token_hash = hash_token(credentials.credentials)
        session = db.scalar(
            select(models.AuthSession).where(models.AuthSession.token_hash == token_hash)
        )
        if session is not None:
            db.delete(session)
    record_audit(
        db,
        actor_type="user",
        actor_id=user.id,
        action="auth.logout",
        target_type="user",
        target_id=user.id,
        summary=f"{user.email} signed out",
    )
    db.commit()
    return schemas.TokenPairResponse(ok=True)
