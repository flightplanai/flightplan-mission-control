"""First-class directive routes: create, list, acknowledge, complete."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import events, models, schemas, services
from ..audit import record_audit
from ..deps import Principal, get_db, get_principal, require_scope
from ..models import utcnow
from ..serializers import serialize_directive

router = APIRouter(prefix="/api/mc/directives", tags=["directives"])

DIRECTIVE_STATUSES = ("pending", "acknowledged", "completed")


def _get_directive_or_404(db: Session, directive_id: str) -> models.Directive:
    directive = db.get(models.Directive, directive_id)
    if directive is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Directive not found")
    return directive


def _authorize_directive_action(principal: Principal, directive: models.Directive) -> None:
    if principal.kind == "agent" and directive.agent_id != principal.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Agents may only act on directives addressed to themselves",
        )


@router.post("", response_model=schemas.DirectiveOut, status_code=status.HTTP_201_CREATED)
def create_directive(
    payload: schemas.DirectiveCreate,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.DirectiveOut:
    require_scope(principal, "messages:write")
    if principal.kind == "agent":
        # Agent principals may only target self or agents sharing a project, and
        # only attach a project both sender and target belong to.
        agent = services.get_agent_for_principal(db, principal, payload.agent_id)
        if agent.id != principal.id and not (
            services.agent_project_ids(db, principal.id) & services.agent_project_ids(db, agent.id)
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Agents may only send directives to agents sharing a project",
            )
        if payload.project_id:
            services.get_project_for_principal(db, principal, payload.project_id)
            services._require_project_membership(db, agent.id, payload.project_id)
    else:
        agent = db.get(models.Agent, payload.agent_id)
        if agent is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Agent not found")
        if payload.project_id:
            project = db.get(models.Project, payload.project_id)
            if project is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")

    if principal.kind == "user" and principal.user is not None:
        created_by = principal.user.email or principal.user.id
    else:
        created_by = principal.display_name or principal.id

    directive = models.Directive(
        agent_id=agent.id,
        project_id=payload.project_id,
        body=payload.body.strip(),
        status="pending",
        created_by=str(created_by)[:200] if created_by else None,
    )
    db.add(directive)
    db.flush()
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="directive.created",
        target_type="directive",
        target_id=directive.id,
        summary=f"Directive created for agent '{agent.name}'",
        metadata={"agent_id": directive.agent_id, "project_id": directive.project_id, "status": directive.status},
    )
    db.commit()
    db.refresh(directive)
    events.emit_directive("directive.created", directive)
    return schemas.DirectiveOut(**serialize_directive(directive))


@router.get("", response_model=schemas.DirectiveList)
def list_directives(
    agent_id: Optional[str] = None,
    status_filter: Optional[str] = Query(default=None, alias="status"),
    limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.DirectiveList:
    conditions = []
    if principal.kind == "agent":
        # Cross-agent isolation is unconditional even if a different agent_id was passed.
        conditions.append(models.Directive.agent_id == principal.id)
    elif agent_id:
        conditions.append(models.Directive.agent_id == agent_id)
    if status_filter is not None:
        if status_filter not in DIRECTIVE_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Invalid directive status; expected one of: {', '.join(DIRECTIVE_STATUSES)}",
            )
        conditions.append(models.Directive.status == status_filter)

    count_stmt = select(func.count()).select_from(models.Directive)
    list_stmt = select(models.Directive)
    if conditions:
        count_stmt = count_stmt.where(*conditions)
        list_stmt = list_stmt.where(*conditions)
    total = db.scalar(count_stmt) or 0
    rows = db.scalars(
        list_stmt.order_by(models.Directive.created_at.asc(), models.Directive.id.asc())
        .offset(offset)
        .limit(limit)
    ).all()
    return schemas.DirectiveList(
        items=[schemas.DirectiveOut(**serialize_directive(row)) for row in rows],
        total=total,
    )


@router.post("/{directive_id}/ack", response_model=schemas.DirectiveOut)
def acknowledge_directive(
    directive_id: str,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.DirectiveOut:
    directive = _get_directive_or_404(db, directive_id)
    _authorize_directive_action(principal, directive)

    changed = False
    if directive.status == "pending":
        directive.status = "acknowledged"
        directive.acknowledged_at = utcnow()
        changed = True
        record_audit(
            db,
            actor_type=principal.kind,
            actor_id=principal.id,
            action="directive.acknowledged",
            target_type="directive",
            target_id=directive.id,
            summary="Directive acknowledged",
            metadata={"agent_id": directive.agent_id},
        )
        db.commit()
        db.refresh(directive)
    if changed:
        events.emit_directive("directive.updated", directive)
    return schemas.DirectiveOut(**serialize_directive(directive))


@router.post("/{directive_id}/complete", response_model=schemas.DirectiveOut)
def complete_directive(
    directive_id: str,
    payload: Optional[schemas.DirectiveComplete] = None,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> schemas.DirectiveOut:
    directive = _get_directive_or_404(db, directive_id)
    _authorize_directive_action(principal, directive)

    changed = False
    if directive.status != "completed":
        directive.status = "completed"
        directive.completed_at = utcnow()
        directive.result = payload.result if payload is not None else ""
        changed = True
        record_audit(
            db,
            actor_type=principal.kind,
            actor_id=principal.id,
            action="directive.completed",
            target_type="directive",
            target_id=directive.id,
            summary="Directive completed",
            metadata={"agent_id": directive.agent_id},
        )
        db.commit()
        db.refresh(directive)
    if changed:
        events.emit_directive("directive.updated", directive)
    return schemas.DirectiveOut(**serialize_directive(directive))
