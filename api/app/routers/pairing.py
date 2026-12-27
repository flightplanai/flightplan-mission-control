"""One-time secretless enrollment pairing and launch wizard state routes.

Mounted before ``core_router`` with full ``/api/mc/...`` paths and no prefix.
Raw enrollment codes and raw agent tokens are returned at most once and are
never persisted, audited, logged, or published over SSE.
"""

from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from .. import events, models
from ..audit import record_audit
from ..deps import get_current_user, get_db, require_admin
from ..models import utcnow
from ..models_pairing import EnrollmentCode, LaunchProgress
from ..redaction import filter_sensitive_data
from ..schemas_pairing import (
    EnrollmentClaimRequest,
    EnrollmentClaimResponse,
    EnrollmentCodeCreate,
    EnrollmentCodeCreated,
    EnrollmentCodeItem,
    EnrollmentCodeList,
    LaunchStateOut,
    LaunchStateUpdate,
)
from ..security import hash_token, new_agent_token, token_last_four
from ..security_middleware import RATE_LIMITER

router = APIRouter(tags=["pairing"])

DEFAULT_RUNTIME_SCOPES = [
    "tasks:read",
    "tasks:write",
    "messages:read",
    "messages:write",
    "approvals:request",
]
INVALID_CODE_DETAIL = "Invalid or expired enrollment code"


def _aware(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def _code_status(row: EnrollmentCode, now: Optional[datetime] = None) -> str:
    now = now or utcnow()
    if row.revoked_at is not None:
        return "revoked"
    if row.claimed_at is not None:
        return "claimed"
    if _aware(row.expires_at) <= now:
        return "expired"
    return "active"


def _metadata_item(row: EnrollmentCode) -> EnrollmentCodeItem:
    return EnrollmentCodeItem(
        id=row.id,
        code_prefix=row.code_prefix,
        label=row.label,
        agent_id=row.agent_id,
        scopes=list(row.scopes or []),
        expires_at=row.expires_at,
        claimed_at=row.claimed_at,
        revoked_at=row.revoked_at,
        created_at=row.created_at,
        status=_code_status(row),
    )


def _invalid_code() -> HTTPException:
    return HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=INVALID_CODE_DETAIL)


@router.post("/api/mc/enrollment-codes", response_model=EnrollmentCodeCreated, status_code=status.HTTP_201_CREATED)
def create_enrollment_code(
    payload: EnrollmentCodeCreate,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> EnrollmentCodeCreated:
    if payload.agent_id is not None and db.get(models.Agent, payload.agent_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Agent not found")

    project_ids = list(payload.project_ids or [])
    projects: list[models.Project] = []
    if project_ids:
        found = db.scalars(select(models.Project).where(models.Project.id.in_(project_ids))).all()
        by_id = {project.id: project for project in found}
        missing = [project_id for project_id in project_ids if project_id not in by_id]
        if missing:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
        projects = [by_id[project_id] for project_id in project_ids]

    now = utcnow()
    raw_code = "fpair_" + secrets.token_urlsafe(24)
    scopes = list(payload.scopes) if payload.scopes is not None else list(DEFAULT_RUNTIME_SCOPES)
    default_name = (payload.name or payload.label or "Paired agent").strip()[:200] or "Paired agent"
    row = EnrollmentCode(
        code_hash=hash_token(raw_code),
        code_prefix=raw_code[:8],
        label=payload.label,
        agent_id=payload.agent_id,
        default_name=default_name,
        scopes=scopes,
        project_ids=[project.id for project in projects],
        expires_at=now + timedelta(minutes=payload.ttl_minutes),
        created_by=admin.id,
        created_at=now,
    )
    db.add(row)
    db.flush()
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="enrollment_code.created",
        target_type="enrollment_code",
        target_id=row.id,
        summary=f"Enrollment code '{row.code_prefix}' created",
        metadata={"code_prefix": row.code_prefix, "label": row.label, "scopes": scopes},
    )
    db.commit()
    db.refresh(row)
    events.publish(
        "enrollment_code.created",
        {"id": row.id, "code_prefix": row.code_prefix, "status": "active"},
    )
    return EnrollmentCodeCreated(
        id=row.id,
        code=raw_code,
        code_prefix=row.code_prefix,
        label=row.label,
        agent_id=row.agent_id,
        scopes=list(row.scopes or []),
        expires_at=row.expires_at,
        created_at=row.created_at,
        status=_code_status(row, now),
    )


@router.get("/api/mc/enrollment-codes", response_model=EnrollmentCodeList)
def list_enrollment_codes(
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> EnrollmentCodeList:
    del admin
    total = db.scalar(select(func.count()).select_from(EnrollmentCode)) or 0
    rows = db.scalars(
        select(EnrollmentCode)
        .order_by(EnrollmentCode.created_at.desc(), EnrollmentCode.id)
        .offset(offset)
        .limit(limit)
    ).all()
    return EnrollmentCodeList(items=[_metadata_item(row) for row in rows], total=total)


@router.post("/api/mc/enrollment-codes/{code_id}/revoke", response_model=EnrollmentCodeItem)
def revoke_enrollment_code(
    code_id: str,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> EnrollmentCodeItem:
    row = db.get(EnrollmentCode, code_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Enrollment code not found")
    if row.revoked_at is None:
        row.revoked_at = utcnow()
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="enrollment_code.revoked",
        target_type="enrollment_code",
        target_id=row.id,
        summary=f"Enrollment code '{row.code_prefix}' revoked",
        metadata={"code_prefix": row.code_prefix},
    )
    db.commit()
    db.refresh(row)
    item = _metadata_item(row)
    events.publish("enrollment_code.revoked", {"id": row.id, "code_prefix": row.code_prefix, "status": item.status})
    return item


@router.post("/api/mc/enrollment-codes/claim", response_model=EnrollmentClaimResponse)
def claim_enrollment_code(
    request: Request,
    payload: EnrollmentClaimRequest,
    db: Session = Depends(get_db),
) -> EnrollmentClaimResponse:
    peer = request.client.host if request.client else "unknown"
    allowed, retry_after = RATE_LIMITER.allow(f"pair-claim:{peer}", 10, 60)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many pairing attempts; try again later",
            headers={"Retry-After": str(retry_after)},
        )

    now = utcnow()
    row = db.scalar(select(EnrollmentCode).where(EnrollmentCode.code_hash == hash_token(payload.code)))
    if row is None:
        raise _invalid_code()
    if row.revoked_at is not None or row.claimed_at is not None or _aware(row.expires_at) <= now:
        raise _invalid_code()

    # Atomic single-use claim: only one transaction can transition NULL -> now.
    claimed_update = db.execute(
        update(EnrollmentCode)
        .where(
            EnrollmentCode.id == row.id,
            EnrollmentCode.claimed_at.is_(None),
            EnrollmentCode.revoked_at.is_(None),
            EnrollmentCode.expires_at > now,
        )
        .values(claimed_at=now)
    )
    if claimed_update.rowcount != 1:
        db.rollback()
        raise _invalid_code()

    if row.agent_id:
        agent = db.get(models.Agent, row.agent_id)
        if agent is None:
            db.rollback()
            raise _invalid_code()
    else:
        agent = models.Agent(
            name=(payload.name or row.default_name or row.label or "Paired agent")[:200],
            role="worker",
            status="never_connected",
            scopes=list(row.scopes or []),
        )
        wanted_ids = list(row.project_ids or [])
        if wanted_ids:
            found = db.scalars(select(models.Project).where(models.Project.id.in_(wanted_ids))).all()
            by_id = {project.id: project for project in found}
            agent.projects = [by_id[pid] for pid in wanted_ids if pid in by_id]
        db.add(agent)
        db.flush()

    raw_token = new_agent_token()
    last_four = token_last_four(raw_token)
    token_row = models.AgentToken(
        agent_id=agent.id,
        label=("pairing:" + (row.label or row.default_name or ""))[:40],
        token_hash=hash_token(raw_token),
        token_last_four=last_four,
        scopes=list(row.scopes or []),
    )
    db.add(token_row)
    expires_at = row.expires_at
    code_prefix = row.code_prefix
    agent_id = agent.id
    record_audit(
        db,
        actor_type="system",
        actor_id="pairing",
        action="agent.paired",
        target_type="agent",
        target_id=agent_id,
        summary=f"Agent '{agent.name}' paired via enrollment code",
        metadata={"agent_id": agent_id, "token_last_four": last_four},
    )
    db.commit()
    events.publish(
        "agent.paired",
        {"agent_id": agent_id, "code_prefix": code_prefix},
        agent_id=agent_id,
    )
    return EnrollmentClaimResponse(
        token=raw_token,
        agent_id=agent_id,
        token_type="bearer",
        expires_at=None,
    )


def _launch_out(row: Optional[LaunchProgress]) -> LaunchStateOut:
    if row is None:
        return LaunchStateOut(step=1, state={}, completed=False, updated_at=None)
    return LaunchStateOut(
        step=row.step,
        state=dict(row.state or {}),
        completed=bool(row.completed),
        updated_at=row.updated_at,
    )


@router.get("/api/mc/launch-state", response_model=LaunchStateOut)
def get_launch_state(
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LaunchStateOut:
    row = db.scalar(select(LaunchProgress).where(LaunchProgress.user_id == user.id))
    return _launch_out(row)


@router.put("/api/mc/launch-state", response_model=LaunchStateOut)
def put_launch_state(
    payload: LaunchStateUpdate,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LaunchStateOut:
    cleaned: Dict[str, Any] = filter_sensitive_data(payload.state)
    row = db.scalar(select(LaunchProgress).where(LaunchProgress.user_id == user.id))
    if row is None:
        row = LaunchProgress(user_id=user.id)
        db.add(row)
    row.step = payload.step
    row.state = cleaned
    row.completed = payload.completed
    row.updated_at = utcnow()
    db.commit()
    db.refresh(row)
    return _launch_out(row)
