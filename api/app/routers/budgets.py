"""Human-only spend budget CRUD, status analytics and breach check endpoints (W32)."""

from __future__ import annotations

from datetime import timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import models, services_alerts, services_budgets
from ..audit import record_audit
from ..deps import Principal, get_db, get_principal
from ..models import utcnow
from ..models_budgets import BudgetPolicy
from ..schemas_budgets import (
    BudgetCreate,
    BudgetUpdate,
    PolicyOut,
    TestWebhookRequest,
)

router = APIRouter(tags=["budgets"])

_LIMIT_FIELDS = (
    "daily_limit_usd",
    "monthly_limit_usd",
    "daily_token_limit",
    "monthly_token_limit",
)


def require_human_user(principal: Principal = Depends(get_principal)) -> Principal:
    if principal.kind != "user":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Human user required")
    return principal


def _has_positive_limit(values: Dict[str, Any]) -> bool:
    return any(values.get(f) is not None and float(values.get(f)) > 0 for f in _LIMIT_FIELDS)


def _validate_limits_present(values: Dict[str, Any]) -> None:
    if not _has_positive_limit(values):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="At least one positive budget limit is required",
        )


def _validate_webhook_or_422(url: Optional[str]) -> Optional[str]:
    if url is None:
        return None
    try:
        cleaned = services_alerts.validate_webhook_url(url)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc
    return cleaned or None


def _validate_scope_target(db: Session, scope_type: str, scope_id: str) -> None:
    if scope_type == "project":
        if db.get(models.Project, scope_id) is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Project not found"
            )
    elif scope_type == "agent":
        if db.get(models.Agent, scope_id) is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Agent not found"
            )
    else:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="scope_type must be 'project' or 'agent'",
        )


def _get_policy_or_404(db: Session, policy_id: str) -> BudgetPolicy:
    policy = db.get(BudgetPolicy, policy_id)
    if policy is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Budget policy not found"
        )
    return policy


def _policy_dict(db: Session, policy: BudgetPolicy, status_info: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    if status_info is None:
        status_info = services_budgets.evaluate_policy(db, policy)
    return {
        "id": policy.id,
        "name": policy.name,
        "scope_type": policy.scope_type,
        "scope_id": policy.scope_id,
        "scope_name": status_info.get("scope_name"),
        "daily_limit_usd": policy.daily_limit_usd,
        "monthly_limit_usd": policy.monthly_limit_usd,
        "daily_token_limit": policy.daily_token_limit,
        "monthly_token_limit": policy.monthly_token_limit,
        "action_on_exceed": policy.action_on_exceed,
        "alert_webhook_url": policy.alert_webhook_url,
        "notify_on_exceed": bool(policy.notify_on_exceed),
        "last_alerted_at": policy.last_alerted_at,
        "enabled": bool(policy.enabled),
        "created_at": policy.created_at,
        "updated_at": policy.updated_at,
        "status": status_info,
    }


def _spend_series(db: Session, day_start, days: int = 14) -> List[Dict[str, Any]]:
    first_day = day_start - timedelta(days=days - 1)
    buckets: Dict[str, Dict[str, Any]] = {}
    ordered_dates: List[str] = []
    for i in range(days):
        d = (first_day + timedelta(days=i)).date()
        key = d.isoformat()
        ordered_dates.append(key)
        buckets[key] = {"date": key, "cost_usd": 0.0, "tokens": 0}

    rows = db.execute(
        select(
            models.UsageEvent.created_at,
            models.UsageEvent.cost_usd,
            models.UsageEvent.tokens_in,
            models.UsageEvent.tokens_out,
        ).where(models.UsageEvent.created_at >= first_day)
    ).all()
    for created_at, cost_usd, tokens_in, tokens_out in rows:
        if created_at is None:
            continue
        dt = (
            created_at.replace(tzinfo=timezone.utc)
            if created_at.tzinfo is None
            else created_at.astimezone(timezone.utc)
        )
        key = dt.date().isoformat()
        if key in buckets:
            buckets[key]["cost_usd"] += float(cost_usd or 0.0)
            buckets[key]["tokens"] += int(tokens_in or 0) + int(tokens_out or 0)

    for key in ordered_dates:
        buckets[key]["cost_usd"] = round(buckets[key]["cost_usd"], 6)
    return [buckets[key] for key in ordered_dates]


@router.get("/api/mc/budgets", response_model=Dict[str, Any])
def list_budgets(
    principal: Principal = Depends(require_human_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    policies = list(
        db.scalars(
            select(BudgetPolicy).order_by(BudgetPolicy.created_at.desc(), BudgetPolicy.id)
        ).all()
    )
    return {
        "items": [_policy_dict(db, policy) for policy in policies],
        "total": len(policies),
    }


@router.post(
    "/api/mc/budgets",
    response_model=PolicyOut,
    status_code=status.HTTP_201_CREATED,
)
def create_budget(
    payload: BudgetCreate,
    principal: Principal = Depends(require_human_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    data = payload.model_dump()
    _validate_limits_present(data)
    data["alert_webhook_url"] = _validate_webhook_or_422(data.get("alert_webhook_url"))
    _validate_scope_target(db, data["scope_type"], data["scope_id"])

    existing = db.scalar(
        select(BudgetPolicy).where(
            BudgetPolicy.scope_type == data["scope_type"],
            BudgetPolicy.scope_id == data["scope_id"],
        )
    )
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A budget policy already exists for this scope",
        )

    policy = BudgetPolicy(**data)
    db.add(policy)
    db.flush()
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="budget.created",
        target_type="budget_policy",
        target_id=policy.id,
        summary=f"Budget '{policy.name}' created for {policy.scope_type} scope",
        metadata={
            "scope_type": policy.scope_type,
            "scope_id": policy.scope_id,
            "action_on_exceed": policy.action_on_exceed,
            "daily_limit_usd": policy.daily_limit_usd,
            "monthly_limit_usd": policy.monthly_limit_usd,
            "daily_token_limit": policy.daily_token_limit,
            "monthly_token_limit": policy.monthly_token_limit,
            "webhook_host": services_budgets.webhook_host(policy.alert_webhook_url),
        },
    )
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A budget policy already exists for this scope",
        ) from exc
    db.refresh(policy)
    return _policy_dict(db, policy)


@router.get("/api/mc/budgets/status", response_model=Dict[str, Any])
def budgets_status(
    principal: Principal = Depends(require_human_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    day_start, month_start, _now_utc = services_budgets._window_bounds(None)
    enabled_policies = list(
        db.scalars(select(BudgetPolicy).where(BudgetPolicy.enabled.is_(True))).all()
    )
    for policy in enabled_policies:
        services_budgets.check_and_alert(db, policy)

    statuses = [services_budgets.evaluate_policy(db, policy) for policy in enabled_policies]
    daily_spent_usd, daily_tokens = services_budgets.window_usage(db, None, None, day_start)
    monthly_spent_usd, monthly_tokens = services_budgets.window_usage(
        db, None, None, month_start
    )
    return {
        "overall": {
            "daily_spent_usd": daily_spent_usd,
            "monthly_spent_usd": monthly_spent_usd,
            "daily_tokens": daily_tokens,
            "monthly_tokens": monthly_tokens,
            "active_policies": len(enabled_policies),
            "exceeded_policies": sum(1 for item in statuses if item["exceeded"]),
        },
        "series": _spend_series(db, day_start, days=14),
        "policies": statuses,
    }


@router.post("/api/mc/budgets/check", response_model=Dict[str, Any])
def check_budgets_now(
    principal: Principal = Depends(require_human_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    now_utc = services_budgets._as_utc(utcnow())
    enabled_policies = list(
        db.scalars(select(BudgetPolicy).where(BudgetPolicy.enabled.is_(True))).all()
    )
    checked = 0
    exceeded_count = 0
    deliveries: List[Any] = []

    for policy in enabled_policies:
        status_info = services_budgets.evaluate_policy(db, policy, now_utc)
        checked += 1
        if status_info["exceeded"]:
            exceeded_count += 1
            if policy.notify_on_exceed and services_budgets._cooldown_elapsed(policy, now_utc):
                deliveries.append(
                    services_budgets._stage_alert(
                        db,
                        policy,
                        now_utc,
                        status_info,
                        actor_type=principal.kind,
                        actor_id=principal.id,
                    )
                )

    db.commit()
    event_deliveries = 0
    for webhook_url, webhook_payload, event_payload in deliveries:
        event_deliveries += services_budgets._deliver_post_commit(
            webhook_url, webhook_payload, event_payload
        )

    return {
        "checked": checked,
        "exceeded": exceeded_count,
        "alerted": len(deliveries),
        "event_deliveries": event_deliveries,
    }


@router.get("/api/mc/budgets/{policy_id}", response_model=PolicyOut)
def get_budget(
    policy_id: str,
    principal: Principal = Depends(require_human_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    return _policy_dict(db, _get_policy_or_404(db, policy_id))


@router.patch("/api/mc/budgets/{policy_id}", response_model=PolicyOut)
def update_budget(
    policy_id: str,
    payload: BudgetUpdate,
    principal: Principal = Depends(require_human_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    policy = _get_policy_or_404(db, policy_id)
    updates = payload.model_dump(exclude_unset=True)
    non_nullable = {"name", "action_on_exceed", "notify_on_exceed", "enabled"}
    changed: Dict[str, Any] = {}
    for field, value in updates.items():
        if field in non_nullable and value is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"{field} cannot be null",
            )
        changed[field] = value

    if "alert_webhook_url" in changed:
        changed["alert_webhook_url"] = _validate_webhook_or_422(changed["alert_webhook_url"])

    merged_limits = {f: getattr(policy, f) for f in _LIMIT_FIELDS}
    for f in _LIMIT_FIELDS:
        if f in changed:
            merged_limits[f] = changed[f]
    _validate_limits_present(merged_limits)

    for field, value in changed.items():
        setattr(policy, field, value)
    policy.updated_at = utcnow()
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="budget.updated",
        target_type="budget_policy",
        target_id=policy.id,
        summary=f"Budget '{policy.name}' updated",
        metadata={
            "scope_type": policy.scope_type,
            "scope_id": policy.scope_id,
            "updated_fields": sorted(changed.keys()),
            "webhook_host": services_budgets.webhook_host(policy.alert_webhook_url),
        },
    )
    db.commit()
    db.refresh(policy)
    return _policy_dict(db, policy)


@router.delete("/api/mc/budgets/{policy_id}", response_model=Dict[str, Any])
def delete_budget(
    policy_id: str,
    principal: Principal = Depends(require_human_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    policy = _get_policy_or_404(db, policy_id)
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="budget.deleted",
        target_type="budget_policy",
        target_id=policy.id,
        summary=f"Budget '{policy.name}' deleted",
        metadata={"scope_type": policy.scope_type, "scope_id": policy.scope_id},
    )
    db.delete(policy)
    db.commit()
    return {"deleted": True, "id": policy_id}


@router.post("/api/mc/budgets/{policy_id}/test-webhook", response_model=Dict[str, Any])
def test_budget_webhook(
    policy_id: str,
    payload: Optional[TestWebhookRequest] = Body(default=None),
    principal: Principal = Depends(require_human_user),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    policy = _get_policy_or_404(db, policy_id)
    dry_run = True if payload is None else payload.dry_run
    url = policy.alert_webhook_url
    if not url:
        return {
            "dry_run": dry_run,
            "would_send": False,
            "message": "No alert webhook configured on this budget",
        }

    url = _validate_webhook_or_422(url)
    now_utc = services_budgets._as_utc(utcnow())
    status_info = services_budgets.evaluate_policy(db, policy, now_utc)
    sample_payload = services_budgets.build_alert_payload(policy, status_info, now_utc)

    if dry_run:
        return {
            "dry_run": True,
            "would_send": True,
            "url_host": services_budgets.webhook_host(url),
            "payload": sample_payload,
        }

    try:
        result = services_alerts.post_webhook(url, sample_payload)
        return {"dry_run": False, "ok": bool(result.ok), "status_code": result.http_status}
    except Exception:  # noqa: BLE001 - never leak network errors as 500s
        return {"dry_run": False, "ok": False, "status_code": None}
