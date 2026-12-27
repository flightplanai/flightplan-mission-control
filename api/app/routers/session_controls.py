"""Session interrupt / continue controls & state (W22).

Mounted without prefix by ``main.py`` (paths include ``/api/mc``).

Storage note: this codebase has no dedicated agent-session table — live
sessions are derived from agents (``LiveSessionItem.agent_id``) and the web
route ``/sessions/[id]`` uses ``agent_id`` as its ``[id]`` segment. Session
lookup therefore resolves ``session_id`` to an ``Agent`` id (and also accepts
a task id resolving to its assignee agent), enforcing strict
``session.agent_id == principal.id`` non-disclosure (404) for agent principals.
Associated active task = active task assigned to the session's agent
(``in_progress`` preferred, then ``updated_at`` newest; task-id hint preferred
when itself active).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import case, select
from sqlalchemy.orm import Session

from .. import events, models, schemas, services
from ..audit import record_audit
from ..deps import Principal, get_db, get_principal, require_scope
from ..models import utcnow
from ..models_session_controls import SessionControlEvent
from ..schemas_session_controls import SessionContinueRequest, SessionInterruptRequest
from ..serializers import serialize_message
from ..services_task_hooks import notify_task_status_changed

router = APIRouter(tags=["session-controls"])

CANCELLABLE_STATUSES = ("queued", "in_progress", "review", "blocked")


@dataclass
class _SessionContext:
    session_id: str
    agent_id: str
    project_id: Optional[str] = None
    task_id_hint: Optional[str] = None


def _not_found() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")


def _get_visible_session(db: Session, principal: Principal, session_id: str) -> _SessionContext:
    """Resolve session and enforce visibility BEFORE any control read/write."""
    agent = db.get(models.Agent, session_id)
    if agent is not None:
        if principal.kind == "agent" and agent.id != principal.id:
            raise _not_found()
        return _SessionContext(session_id=session_id, agent_id=agent.id)

    task = db.get(models.Task, session_id)
    if task is not None and task.assignee_agent_id:
        if principal.kind == "agent" and task.assignee_agent_id != principal.id:
            raise _not_found()
        return _SessionContext(
            session_id=session_id,
            agent_id=task.assignee_agent_id,
            project_id=task.project_id,
            task_id_hint=task.id,
        )

    raise _not_found()


def _find_associated_active_task(
    db: Session, ctx: _SessionContext
) -> Optional[models.Task]:
    active_filter = (
        models.Task.assignee_agent_id == ctx.agent_id,
        models.Task.status.in_(CANCELLABLE_STATUSES),
    )
    if ctx.task_id_hint:
        hinted = db.scalar(select(models.Task).where(*active_filter, models.Task.id == ctx.task_id_hint))
        if hinted is not None:
            return hinted

    priority_rank = case(
        (models.Task.status == "in_progress", 0),
        (models.Task.status == "review", 1),
        (models.Task.status == "queued", 2),
        else_=3,
    )
    return db.scalars(
        select(models.Task)
        .where(*active_filter)
        .order_by(priority_rank.asc(), models.Task.updated_at.desc(), models.Task.id.asc())
        .limit(1)
    ).first()


def _control_to_dict(row: SessionControlEvent) -> dict:
    return {
        "id": row.id,
        "session_id": row.session_id,
        "agent_id": row.agent_id,
        "task_id": row.task_id,
        "action": row.action,
        "note": row.note or "",
        "actor_type": row.actor_type,
        "actor_id": row.actor_id,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


def _latest_control(db: Session, session_id: str) -> Optional[SessionControlEvent]:
    return db.scalars(
        select(SessionControlEvent)
        .where(SessionControlEvent.session_id == session_id)
        .order_by(SessionControlEvent.created_at.desc(), SessionControlEvent.id.desc())
        .limit(1)
    ).first()


def _active_interrupt(db: Session, session_id: str) -> bool:
    latest = _latest_control(db, session_id)
    return bool(latest is not None and latest.action == "interrupt")


def _session_project_id(db: Session, ctx: _SessionContext) -> Optional[str]:
    if ctx.project_id and db.get(models.Project, ctx.project_id) is not None:
        return ctx.project_id
    row = db.scalars(
        select(models.Task)
        .where(models.Task.assignee_agent_id == ctx.agent_id)
        .order_by(models.Task.updated_at.desc(), models.Task.id.asc())
        .limit(1)
    ).first()
    return row.project_id if row is not None else None


@router.get("/api/mc/sessions/{session_id}/controls")
def list_session_controls(
    session_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> dict:
    ctx = _get_visible_session(db, principal, session_id)
    require_scope(principal, "tasks:read")
    rows = db.scalars(
        select(SessionControlEvent)
        .where(SessionControlEvent.session_id == ctx.session_id)
        .order_by(SessionControlEvent.created_at.desc(), SessionControlEvent.id.desc())
        .limit(50)
    ).all()
    return {
        "items": [_control_to_dict(r) for r in rows],
        "active_interrupt": _active_interrupt(db, ctx.session_id),
    }


@router.post("/api/mc/sessions/{session_id}/interrupt")
def interrupt_session(
    session_id: str,
    payload: SessionInterruptRequest,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> dict:
    ctx = _get_visible_session(db, principal, session_id)
    if principal.kind == "agent":
        require_scope(principal, "tasks:write")

    task = _find_associated_active_task(db, ctx)
    cancelled_task: Optional[models.Task] = None
    if (
        payload.cancel_task
        and task is not None
        and task.status in CANCELLABLE_STATUSES
    ):
        task.status = "cancelled"
        task.updated_at = utcnow()
        notify_task_status_changed(db, task)
        sys_message = models.Message(
            project_id=task.project_id,
            task_id=task.id,
            sender_type="system",
            sender_id=None,
            body=f"Session interrupted by operator. {payload.note}".strip(),
        )
        db.add(sys_message)
        cancelled_task = task

    row = SessionControlEvent(
        session_id=ctx.session_id,
        agent_id=ctx.agent_id,
        task_id=task.id if task is not None else None,
        action="interrupt",
        note=payload.note,
        actor_type=principal.kind,
        actor_id=principal.id,
    )
    db.add(row)
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="session.interrupted",
        target_type="session",
        target_id=ctx.session_id,
        summary="Session interrupted by operator",
        metadata={
            "agent_id": ctx.agent_id,
            "task_id": task.id if task is not None else None,
            "cancelled_task_id": cancelled_task.id if cancelled_task is not None else None,
        },
    )
    db.commit()
    if cancelled_task is not None:
        try:
            events.emit_task_updated(cancelled_task)
        except Exception:  # pragma: no cover - telemetry must not fail control call
            pass

    return {
        "session_id": session_id,
        "action": "interrupt",
        "cancelled_task_id": cancelled_task.id if cancelled_task is not None else None,
        "active_interrupt": True,
    }


@router.post("/api/mc/sessions/{session_id}/continue")
def continue_session(
    session_id: str,
    payload: SessionContinueRequest,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> dict:
    ctx = _get_visible_session(db, principal, session_id)
    if principal.kind != "user":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Human user required to send follow-up",
        )

    project_id = _session_project_id(db, ctx)
    message = services.create_message_record(
        db,
        principal,
        body=payload.body,
        project_id=project_id,
        agent_id=ctx.agent_id,
    )
    active_task = _find_associated_active_task(db, ctx)
    row = SessionControlEvent(
        session_id=ctx.session_id,
        agent_id=ctx.agent_id,
        task_id=active_task.id if active_task is not None else None,
        action="continue",
        note=payload.body[:1000],
        actor_type=principal.kind,
        actor_id=principal.id,
    )
    db.add(row)
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="session.continued",
        target_type="session",
        target_id=ctx.session_id,
        summary="Operator follow-up sent to continue session",
        metadata={"agent_id": ctx.agent_id, "message_id": message.id},
    )
    db.commit()
    db.refresh(message)
    try:
        events.emit_message_created(message)
    except Exception:  # pragma: no cover - telemetry guard
        pass

    return {
        "session_id": session_id,
        "action": "continue",
        "message": schemas.MessageOut(**serialize_message(message)).model_dump(mode="json"),
        "active_interrupt": False,
    }
