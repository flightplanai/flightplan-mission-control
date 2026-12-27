"""Approval expiry/cancellation & history (W2). Full paths; mounted before core_router."""

from __future__ import annotations

from datetime import timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import events, models, services
from ..audit import record_audit
from ..deps import Principal, get_current_user, get_db
from ..models import utcnow
from ..models_approval_lifecycle import ApprovalLifecycle
from ..schemas_approval_lifecycle import (
    ApprovalCancelRequest,
    ApprovalExpirySet,
    ApprovalLifecycleList,
    ApprovalLifecycleOut,
    ApprovalLifecycleSummaryOut,
    ApprovalSweepOut,
)
from ..serializers import serialize_approval

router = APIRouter(tags=["approval-lifecycle"])

TERMINAL_STATUSES = ("approved", "rejected", "expired", "cancelled")
CLOSED_TASK_STATUSES = ("done", "failed", "cancelled")


def _user_principal(user: models.User) -> Principal:
    return Principal(
        kind="user",
        id=user.id,
        display_name=user.name or user.email,
        role=user.role,
        user=user,
    )


def _get_lifecycle(db: Session, approval_id: str) -> Optional[ApprovalLifecycle]:
    return db.get(ApprovalLifecycle, approval_id)


def _get_or_create_lifecycle(db: Session, approval_id: str) -> ApprovalLifecycle:
    row = db.get(ApprovalLifecycle, approval_id)
    if row is None:
        row = ApprovalLifecycle(approval_id=approval_id, cancel_reason="")
        db.add(row)
    return row


def _enrich(
    approval: models.Approval, lifecycle: Optional[ApprovalLifecycle] = None
) -> Dict[str, Any]:
    data = serialize_approval(approval)
    data.update(
        {
            "expires_at": lifecycle.expires_at if lifecycle else None,
            "cancelled_at": lifecycle.cancelled_at if lifecycle else None,
            "cancel_reason": (lifecycle.cancel_reason or "") if lifecycle else "",
            "expired_at": lifecycle.expired_at if lifecycle else None,
            "effective_status": approval.status,
        }
    )
    return data


def _publish_approval_updated(payloads: List[Dict[str, Any]]) -> None:
    for payload in payloads:
        clean = ApprovalLifecycleOut(**payload).model_dump(mode="json")
        events.publish("approval.updated", clean)


def _mark_expired(
    db: Session,
    approval: models.Approval,
    lifecycle: ApprovalLifecycle,
    now,
    note: str,
) -> None:
    approval.status = "expired"
    approval.decided_at = approval.decided_at or now
    approval.decided_by = approval.decided_by or "system"
    approval.decision_note = approval.decision_note or note
    lifecycle.expired_at = now


def sweep_approvals(db: Session) -> Dict[str, int]:
    """Expire past-due pending approvals and close pending ones whose task is terminal.

    ``expired_count`` counts TTL expirations; ``auto_cancelled_count`` counts
    approvals auto-expired because their linked task entered a closed status
    (``done``, ``failed`` or ``cancelled``), recorded with reason
    ``"Linked task closed"``. Idempotent: re-running with nothing due is a no-op.
    """
    now = utcnow()

    task_closed_rows = list(
        db.execute(
            select(models.Approval, models.Task.status)
            .join(models.Task, models.Task.id == models.Approval.task_id)
            .where(
                models.Approval.status == "pending",
                models.Task.status.in_(CLOSED_TASK_STATUSES),
            )
        ).all()
    )
    auto_cancelled_ids = set()
    for approval, _task_status in task_closed_rows:
        lifecycle = _get_or_create_lifecycle(db, approval.id)
        _mark_expired(db, approval, lifecycle, now, "Linked task closed")
        lifecycle.cancel_reason = "Linked task closed"
        auto_cancelled_ids.add(approval.id)
        record_audit(
            db,
            actor_type="user",
            actor_id="system",
            action="approval.expired",
            target_type="approval",
            target_id=approval.id,
            summary=f"Approval '{approval.title}' expired because its linked task closed",
            metadata={"project_id": approval.project_id, "reason": "task_closed"},
        )
    if task_closed_rows:
        db.flush()

    ttl_rows = list(
        db.scalars(
            select(models.Approval)
            .join(ApprovalLifecycle, ApprovalLifecycle.approval_id == models.Approval.id)
            .where(
                models.Approval.status == "pending",
                ApprovalLifecycle.expires_at.is_not(None),
                ApprovalLifecycle.expires_at <= now,
            )
        ).all()
    )
    expired_ids = []
    for approval in ttl_rows:
        if approval.id in auto_cancelled_ids:
            continue
        lifecycle = _get_or_create_lifecycle(db, approval.id)
        _mark_expired(db, approval, lifecycle, now, "Approval expired")
        expired_ids.append(approval.id)
        record_audit(
            db,
            actor_type="user",
            actor_id="system",
            action="approval.expired",
            target_type="approval",
            target_id=approval.id,
            summary=f"Approval '{approval.title}' expired",
            metadata={"project_id": approval.project_id, "reason": "ttl"},
        )

    if auto_cancelled_ids or expired_ids:
        changed_ids = list(auto_cancelled_ids | set(expired_ids))
        db.commit()
        payloads = []
        for approval_id in changed_ids:
            refreshed = db.get(models.Approval, approval_id)
            if refreshed is not None:
                payloads.append(_enrich(refreshed, _get_lifecycle(db, approval_id)))
        _publish_approval_updated(payloads)

    return {
        "expired_count": len(expired_ids),
        "auto_cancelled_count": len(auto_cancelled_ids),
    }


@router.post("/api/mc/approvals/lifecycle/sweep", response_model=ApprovalSweepOut)
def run_lifecycle_sweep(
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Dict[str, int]:
    return sweep_approvals(db)


@router.get("/api/mc/approvals/history", response_model=ApprovalLifecycleList)
def list_approval_history(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    project_id: Optional[str] = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ApprovalLifecycleList:
    sweep_approvals(db)
    principal = _user_principal(user)
    conditions = [
        services.approval_visibility(principal),
        models.Approval.status.in_(TERMINAL_STATUSES),
    ]
    if status_filter is not None:
        if status_filter not in TERMINAL_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Invalid status; expected one of: {', '.join(TERMINAL_STATUSES)}",
            )
        conditions.append(models.Approval.status == status_filter)
    if project_id:
        conditions.append(models.Approval.project_id == project_id)

    total = db.scalar(select(func.count()).select_from(models.Approval).where(*conditions)) or 0
    order_ts = func.coalesce(models.Approval.decided_at, models.Approval.created_at)
    rows = list(
        db.scalars(
            select(models.Approval)
            .where(*conditions)
            .order_by(order_ts.desc(), models.Approval.created_at.desc(), models.Approval.id.asc())
            .offset(offset)
            .limit(limit)
        ).all()
    )
    lifecycle_by_id: Dict[str, ApprovalLifecycle] = {}
    if rows:
        for row in db.scalars(
            select(ApprovalLifecycle).where(ApprovalLifecycle.approval_id.in_([r.id for r in rows]))
        ).all():
            lifecycle_by_id[row.approval_id] = row

    return ApprovalLifecycleList(
        items=[
            ApprovalLifecycleOut(**_enrich(approval, lifecycle_by_id.get(approval.id)))
            for approval in rows
        ],
        total=total,
    )


@router.get("/api/mc/approvals/summary/lifecycle", response_model=ApprovalLifecycleSummaryOut)
def approval_lifecycle_summary(
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ApprovalLifecycleSummaryOut:
    sweep_approvals(db)
    principal = _user_principal(user)
    visibility = services.approval_visibility(principal)
    counts: Dict[str, int] = {}
    for value in ("pending", "expired", "cancelled", "approved", "rejected"):
        counts[value] = (
            db.scalar(
                select(func.count())
                .select_from(models.Approval)
                .where(visibility, models.Approval.status == value)
            )
            or 0
        )
    now = utcnow()
    expiring_soon = (
        db.scalar(
            select(func.count())
            .select_from(models.Approval)
            .join(ApprovalLifecycle, ApprovalLifecycle.approval_id == models.Approval.id)
            .where(
                visibility,
                models.Approval.status == "pending",
                ApprovalLifecycle.expires_at.is_not(None),
                ApprovalLifecycle.expires_at > now,
                ApprovalLifecycle.expires_at <= now + timedelta(minutes=15),
            )
        )
        or 0
    )
    total = (
        db.scalar(select(func.count()).select_from(models.Approval).where(visibility)) or 0
    )
    return ApprovalLifecycleSummaryOut(
        pending=counts["pending"],
        expiring_soon=expiring_soon,
        expired=counts["expired"],
        cancelled=counts["cancelled"],
        approved=counts["approved"],
        rejected=counts["rejected"],
        total=total,
    )


@router.post("/api/mc/approvals/{approval_id}/expiry", response_model=ApprovalLifecycleOut)
def set_approval_expiry(
    approval_id: str,
    payload: ApprovalExpirySet,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ApprovalLifecycleOut:
    principal = _user_principal(user)
    approval = services.get_approval_for_principal(db, principal, approval_id)
    if approval.status != "pending":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Approval has already been {approval.status}",
        )
    if payload.ttl_minutes is not None:
        expires_at = utcnow() + timedelta(minutes=payload.ttl_minutes)
    else:
        expires_at = payload.expires_at
        assert expires_at is not None
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        expires_at = expires_at.astimezone(timezone.utc)

    lifecycle = _get_or_create_lifecycle(db, approval.id)
    lifecycle.expires_at = expires_at
    record_audit(
        db,
        actor_type="user",
        actor_id=user.id,
        action="approval.expiry_set",
        target_type="approval",
        target_id=approval.id,
        summary=f"Expiry set on approval '{approval.title}'",
        metadata={"project_id": approval.project_id, "expires_at": expires_at.isoformat()},
    )
    db.commit()
    out = _enrich(approval, _get_lifecycle(db, approval.id))
    _publish_approval_updated([out])
    return ApprovalLifecycleOut(**out)


@router.post("/api/mc/approvals/{approval_id}/cancel", response_model=ApprovalLifecycleOut)
def cancel_approval(
    approval_id: str,
    payload: Optional[ApprovalCancelRequest] = None,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ApprovalLifecycleOut:
    principal = _user_principal(user)
    approval = services.get_approval_for_principal(db, principal, approval_id)
    if approval.status in ("cancelled", "expired"):
        return ApprovalLifecycleOut(**_enrich(approval, _get_lifecycle(db, approval.id)))
    if approval.status != "pending":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Approval has already been {approval.status}",
        )

    reason = ((payload.reason if payload else None) or "").strip()[:500]
    now = utcnow()
    approval.status = "cancelled"
    approval.decided_at = now
    approval.decided_by = user.email or user.id
    approval.decision_note = reason or "Cancelled"

    lifecycle = _get_or_create_lifecycle(db, approval.id)
    lifecycle.cancelled_at = now
    lifecycle.cancel_reason = reason

    record_audit(
        db,
        actor_type="user",
        actor_id=user.id,
        action="approval.cancelled",
        target_type="approval",
        target_id=approval.id,
        summary=f"Approval '{approval.title}' cancelled",
        metadata={"project_id": approval.project_id, "reason_provided": bool(reason)},
    )
    db.commit()
    out = _enrich(approval, _get_lifecycle(db, approval.id))
    _publish_approval_updated([out])
    return ApprovalLifecycleOut(**out)
