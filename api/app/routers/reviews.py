"""Quality review gate, completion receipts and review queue (W12).

Routes declare full paths (no router prefix) because main.py mounts extension
routers without a prefix, before core_router.
"""

from __future__ import annotations

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import events, models, schemas, services
from ..audit import record_audit
from ..deps import Principal, get_db, get_principal, require_scope
from ..models import utcnow
from ..models_reviews import CompletionReceipt, TaskReviewEvent
from ..models_run_events import TaskRunEvent
from ..schemas_reviews import (
    CompletionReceiptList,
    CompletionReceiptOut,
    ReviewDecisionResponse,
    ReviewEventOut,
    ReviewQueueResponse,
    ReviewRequest,
)
from ..serializers import serialize_task
from ..services_task_hooks import notify_task_status_changed

router = APIRouter(tags=["reviews"])


def serialize_review_event(row: TaskReviewEvent) -> Dict[str, Any]:
    return {
        "id": row.id,
        "task_id": row.task_id,
        "project_id": row.project_id,
        "agent_id": row.agent_id,
        "action": row.action,
        "feedback": row.feedback or "",
        "reviewer_type": row.reviewer_type,
        "reviewer_id": row.reviewer_id,
        "created_at": row.created_at,
    }


def serialize_receipt(row: CompletionReceipt, task_title: Optional[str] = None) -> Dict[str, Any]:
    return {
        "id": row.id,
        "task_id": row.task_id,
        "task_title": task_title,
        "project_id": row.project_id,
        "agent_id": row.agent_id,
        "summary": row.summary or "",
        "result_excerpt": row.result_excerpt or "",
        "tokens_in": int(row.tokens_in or 0),
        "tokens_out": int(row.tokens_out or 0),
        "cost_usd": float(row.cost_usd or 0.0),
        "reviewer_type": row.reviewer_type,
        "reviewer_id": row.reviewer_id,
        "created_at": row.created_at,
    }


def _task_title_map(db: Session, task_ids: list[str]) -> dict[str, str]:
    uniq = list({t for t in task_ids if t})
    if not uniq:
        return {}
    rows = db.execute(select(models.Task.id, models.Task.title).where(models.Task.id.in_(uniq))).all()
    return {row[0]: row[1] for row in rows}


def _is_review_agent(principal: Principal) -> bool:
    if services._is_manager(principal):
        return True
    role = ((principal.agent.role if principal.agent is not None else "") or "").strip().lower()
    return any(key in role for key in ("reviewer", "coordinator", "manager"))


@router.get("/api/mc/reviews/queue", response_model=ReviewQueueResponse)
def list_review_queue(
    project_id: Optional[str] = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> ReviewQueueResponse:
    require_scope(principal, "tasks:read")
    conditions = [models.Task.status == "review", services.task_visibility(principal)]
    if project_id:
        project = services.get_project_for_principal(db, principal, project_id)
        conditions.append(models.Task.project_id == project.id)

    total = db.scalar(select(func.count()).select_from(models.Task).where(*conditions)) or 0
    tasks = db.scalars(
        select(models.Task)
        .where(*conditions)
        .order_by(models.Task.updated_at.asc(), models.Task.id.asc())
        .offset(offset)
        .limit(limit)
    ).all()
    return ReviewQueueResponse(
        items=[schemas.TaskOut(**serialize_task(t)) for t in tasks],
        total=int(total),
    )


@router.post("/api/mc/tasks/{task_id}/review", response_model=ReviewDecisionResponse)
def review_task(
    task_id: str,
    payload: ReviewRequest,
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> ReviewDecisionResponse:
    # Visibility check first: non-visible tasks are never disclosed (404).
    task = services.get_task_for_principal(db, principal, task_id)

    if principal.kind == "agent":
        require_scope(principal, "tasks:write")
        if not _is_review_agent(principal):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Reviewer or manager role required to review tasks",
            )
        if task.assignee_agent_id == principal.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Agents cannot review their own assigned tasks",
            )

    if task.status != "review":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Task is not in review status",
        )

    feedback = payload.feedback or ""
    if payload.decision == "reject" and not feedback.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="feedback is required when rejecting a review",
        )

    review_event = TaskReviewEvent(
        task_id=task.id,
        project_id=task.project_id,
        agent_id=task.assignee_agent_id,
        action=payload.decision,
        feedback=feedback,
        reviewer_type=principal.kind,
        reviewer_id=principal.id,
    )
    db.add(review_event)

    receipt: Optional[CompletionReceipt] = None
    if payload.decision == "approve":
        sums = db.execute(
            select(
                func.coalesce(func.sum(TaskRunEvent.tokens_in), 0),
                func.coalesce(func.sum(TaskRunEvent.tokens_out), 0),
                func.coalesce(func.sum(TaskRunEvent.cost_usd), 0.0),
            ).where(TaskRunEvent.task_id == task.id)
        ).one()
        task.status = "done"
        task.updated_at = utcnow()
        summary = feedback or (task.result or "")[:200] or task.title[:200]
        receipt = CompletionReceipt(
            task_id=task.id,
            project_id=task.project_id,
            agent_id=task.assignee_agent_id,
            summary=summary,
            result_excerpt=(task.result or "")[:1000],
            tokens_in=int(sums[0] or 0),
            tokens_out=int(sums[1] or 0),
            cost_usd=float(sums[2] or 0.0),
            reviewer_type=principal.kind,
            reviewer_id=principal.id,
        )
        db.add(receipt)
    else:
        task.status = "queued"
        task.updated_at = utcnow()
        db.add(
            models.Message(
                project_id=task.project_id,
                task_id=task.id,
                sender_type="system",
                sender_id=None,
                body="Review feedback: " + feedback[:2000],
            )
        )

    db.flush()
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="task.review.approved" if payload.decision == "approve" else "task.review.rejected",
        target_type="task",
        target_id=task.id,
        summary=f"Task '{task.title}' review {payload.decision}d",
        metadata={"decision": payload.decision, "project_id": task.project_id},
    )
    notify_task_status_changed(db, task)
    db.commit()
    db.refresh(task)
    db.refresh(review_event)
    if receipt is not None:
        db.refresh(receipt)
    events.emit_task_updated(task)

    return ReviewDecisionResponse(
        task=schemas.TaskOut(**serialize_task(task)),
        review=ReviewEventOut(**serialize_review_event(review_event)),
        receipt=(
            CompletionReceiptOut(**serialize_receipt(receipt, task.title))
            if receipt is not None
            else None
        ),
    )


@router.get("/api/mc/tasks/{task_id}/receipts", response_model=CompletionReceiptList)
def list_task_receipts(
    task_id: str,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> CompletionReceiptList:
    require_scope(principal, "tasks:read")
    task = services.get_task_for_principal(db, principal, task_id)
    conditions = [CompletionReceipt.task_id == task.id]
    total = db.scalar(select(func.count()).select_from(CompletionReceipt).where(*conditions)) or 0
    rows = db.scalars(
        select(CompletionReceipt)
        .where(*conditions)
        .order_by(CompletionReceipt.created_at.desc(), CompletionReceipt.id.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    return CompletionReceiptList(
        items=[
                CompletionReceiptOut(**serialize_receipt(r, _task_title_map(db, [x.task_id for x in rows]).get(r.task_id)))
                for r in rows
            ],
        total=int(total),
    )


@router.get("/api/mc/completion-receipts", response_model=CompletionReceiptList)
def list_completion_receipts(
    project_id: Optional[str] = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> CompletionReceiptList:
    require_scope(principal, "tasks:read")
    visible_projects = select(models.Project.id).where(services.project_visibility(principal))
    conditions = [CompletionReceipt.project_id.in_(visible_projects)]
    if project_id:
        project = services.get_project_for_principal(db, principal, project_id)
        conditions.append(CompletionReceipt.project_id == project.id)

    total = db.scalar(select(func.count()).select_from(CompletionReceipt).where(*conditions)) or 0
    rows = db.scalars(
        select(CompletionReceipt)
        .where(*conditions)
        .order_by(CompletionReceipt.created_at.desc(), CompletionReceipt.id.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    return CompletionReceiptList(
        items=[
                CompletionReceiptOut(**serialize_receipt(r, _task_title_map(db, [x.task_id for x in rows]).get(r.task_id)))
                for r in rows
            ],
        total=int(total),
    )
