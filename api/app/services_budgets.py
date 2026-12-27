"""Spend budget evaluation, burn projections, alerts and hard-cap guards (W32).

Guard callbacks are pure module-level functions registered once at import time
so lead's ``services_guards`` registry enforces budgets on task creation, task
claims and auto-dispatch without touching shared files.
"""

from __future__ import annotations

import calendar
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from . import models, services_alerts, services_event_bus
from .audit import record_audit
from .models import utcnow
from .models_budgets import BudgetPolicy
from .services_guards import register_project_pause_check, register_task_create_guard

ALERT_COOLDOWN = timedelta(hours=1)


def _as_utc(now: Optional[datetime] = None) -> datetime:
    value = now or utcnow()
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _window_bounds(now: Optional[datetime] = None) -> Tuple[datetime, datetime, datetime]:
    """Return ``(day_start, month_start, now)`` as timezone-aware UTC datetimes."""
    now_utc = _as_utc(now)
    day_start = now_utc.replace(hour=0, minute=0, second=0, microsecond=0)
    month_start = day_start.replace(day=1)
    return day_start, month_start, now_utc


def _scope_condition(scope_type: str, scope_id: str):
    if scope_type == "project":
        return models.UsageEvent.project_id == scope_id
    return models.UsageEvent.agent_id == scope_id


def window_usage(
    db: Session, scope_type: Optional[str], scope_id: Optional[str], start: datetime
) -> Tuple[float, int]:
    """Sum USD cost and total tokens for a scope since ``start`` (UTC)."""
    stmt = select(
        func.coalesce(func.sum(models.UsageEvent.cost_usd), 0.0),
        func.coalesce(
            func.sum(
                func.coalesce(models.UsageEvent.tokens_in, 0)
                + func.coalesce(models.UsageEvent.tokens_out, 0)
            ),
            0,
        ),
    ).where(models.UsageEvent.created_at >= start)
    if scope_type is not None and scope_id is not None:
        stmt = stmt.where(_scope_condition(scope_type, scope_id))
    cost, tokens = db.execute(stmt).one()
    return round(float(cost or 0.0), 6), int(tokens or 0)


def _scope_name(db: Session, scope_type: str, scope_id: str) -> Optional[str]:
    if scope_type == "project":
        project = db.get(models.Project, scope_id)
        return project.name if project is not None else None
    agent = db.get(models.Agent, scope_id)
    return agent.name if agent is not None else None


def _limit_ratio(used: float, limit: Optional[float]) -> float:
    if limit is None:
        return 0.0
    if limit <= 0:
        # A zero budget allows no usage; an unused zero limit is not breached.
        return 1.0 if used > 0 else 0.0
    return float(used) / float(limit)


def evaluate_policy(
    db: Session, policy: BudgetPolicy, now: Optional[datetime] = None
) -> Dict[str, Any]:
    """Compute live window spend, ratios, exceed/warning flags and projections."""
    day_start, month_start, now_utc = _window_bounds(now)
    daily_used_usd, daily_tokens = window_usage(db, policy.scope_type, policy.scope_id, day_start)
    monthly_used_usd, monthly_tokens = window_usage(db, policy.scope_type, policy.scope_id, month_start)

    ratios: List[float] = [
        _limit_ratio(daily_used_usd, policy.daily_limit_usd),
        _limit_ratio(monthly_used_usd, policy.monthly_limit_usd),
        _limit_ratio(float(daily_tokens), policy.daily_token_limit),
        _limit_ratio(float(monthly_tokens), policy.monthly_token_limit),
    ]
    usage_ratio = max(ratios) if ratios else 0.0
    usage_ratio = round(usage_ratio, 6)
    exceeded = bool(usage_ratio >= 1.0)
    warning = bool(usage_ratio >= 0.8 and not exceeded)
    status_label = "exceeded" if exceeded else ("warning" if warning else "ok")

    total_days_in_month = calendar.monthrange(now_utc.year, now_utc.month)[1]
    elapsed_days = (now_utc - month_start).total_seconds() / 86400.0
    days_elapsed_in_month = max(elapsed_days, 1.0 / 1440.0)  # min 1 minute to avoid div-by-zero
    projected_monthly_usd = round(
        monthly_used_usd / days_elapsed_in_month * total_days_in_month, 6
    )

    elapsed_hours_today = (now_utc - day_start).total_seconds() / 3600.0
    burn_rate_raw = daily_used_usd / max(elapsed_hours_today, 1.0)
    daily_burn_rate = round(burn_rate_raw, 6)

    projected_exhaust_hours: Optional[float] = None
    if (
        policy.daily_limit_usd is not None
        and policy.daily_limit_usd > 0
        and daily_used_usd < policy.daily_limit_usd
        and burn_rate_raw > 0
    ):
        projected_exhaust_hours = round(
            min(24.0, (policy.daily_limit_usd - daily_used_usd) / burn_rate_raw), 4
        )

    return {
        "policy_id": policy.id,
        "name": policy.name,
        "scope_type": policy.scope_type,
        "scope_id": policy.scope_id,
        "scope_name": _scope_name(db, policy.scope_type, policy.scope_id),
        "enabled": bool(policy.enabled),
        "action_on_exceed": policy.action_on_exceed,
        "daily_limit_usd": policy.daily_limit_usd,
        "monthly_limit_usd": policy.monthly_limit_usd,
        "daily_token_limit": policy.daily_token_limit,
        "monthly_token_limit": policy.monthly_token_limit,
        "daily_used_usd": daily_used_usd,
        "monthly_used_usd": monthly_used_usd,
        "daily_tokens": daily_tokens,
        "monthly_tokens": monthly_tokens,
        "usage_ratio": usage_ratio,
        "max_ratio": usage_ratio,
        "exceeded": exceeded,
        "warning": warning,
        "status": status_label,
        "projected_monthly_usd": projected_monthly_usd,
        "daily_burn_rate_usd_per_hour": daily_burn_rate,
        "projected_exhaust_hours": projected_exhaust_hours,
    }


def _budget_pause_check(db: Session, project_id: str) -> bool:
    """Project pause check: True when an exceeded project-scoped pause budget exists.

    Agent-scoped pause budgets target specific agents; they block task creation
    for that agent via ``_budget_create_guard`` (lead's ``is_project_paused`` hook
    only receives ``project_id``).
    """
    policies = db.scalars(
        select(BudgetPolicy).where(
            BudgetPolicy.enabled.is_(True),
            BudgetPolicy.action_on_exceed == "pause",
            BudgetPolicy.scope_type == "project",
            BudgetPolicy.scope_id == project_id,
        )
    ).all()
    for policy in policies:
        if evaluate_policy(db, policy)["exceeded"]:
            return True
    return False


def _budget_create_guard(
    db: Session, project_id: str, assignee_agent_id: Optional[str] = None
) -> Optional[Dict[str, Any]]:
    """Block (429) or route to review when an enabled budget cap is exceeded."""
    conditions = [
        (BudgetPolicy.scope_type == "project") & (BudgetPolicy.scope_id == project_id)
    ]
    if assignee_agent_id:
        conditions.append(
            (BudgetPolicy.scope_type == "agent")
            & (BudgetPolicy.scope_id == assignee_agent_id)
        )
    policies = list(
        db.scalars(
            select(BudgetPolicy).where(
                BudgetPolicy.enabled.is_(True), or_(*conditions)
            )
        ).all()
    )
    # Deterministic order: project budgets first, then name/id.
    policies.sort(key=lambda p: (0 if p.scope_type == "project" else 1, p.name, p.id))

    exceeded_policies: List[Tuple[BudgetPolicy, Dict[str, Any]]] = []
    for policy in policies:
        status_info = evaluate_policy(db, policy)
        if status_info["exceeded"]:
            exceeded_policies.append((policy, status_info))

    for policy, _status in exceeded_policies:
        if policy.action_on_exceed == "pause":
            raise HTTPException(
                status_code=429,
                detail={
                    "code": "budget_exceeded",
                    "message": (
                        f"Budget '{policy.name}' exceeded; spending is paused until "
                        "window reset or limit increase"
                    ),
                    "policy_id": policy.id,
                    "scope_type": policy.scope_type,
                },
            )
    if exceeded_policies:
        return {"status_value": "review"}
    return None


def _register_budget_guards() -> None:
    """Idempotently register module-level budget guards with the shared registry."""
    register_task_create_guard(_budget_create_guard)
    register_project_pause_check(_budget_pause_check)


def _cooldown_elapsed(policy: BudgetPolicy, now_utc: datetime) -> bool:
    last = policy.last_alerted_at
    if last is None:
        return True
    last_utc = last.replace(tzinfo=timezone.utc) if last.tzinfo is None else last.astimezone(timezone.utc)
    return (now_utc - last_utc) >= ALERT_COOLDOWN


def webhook_host(url: Optional[str]) -> Optional[str]:
    if not url:
        return None
    try:
        return urlparse(url).hostname
    except ValueError:
        return None


def build_alert_payload(policy: BudgetPolicy, status_info: Dict[str, Any], now_utc: datetime) -> Dict[str, Any]:
    """Build webhook payload without any secret-bearing URL strings."""
    return {
        "event": "budget.exceeded",
        "policy_id": policy.id,
        "name": policy.name,
        "scope_type": policy.scope_type,
        "scope_id": policy.scope_id,
        "scope_name": status_info.get("scope_name"),
        "action_on_exceed": policy.action_on_exceed,
        "usage_ratio": status_info.get("usage_ratio"),
        "daily_used_usd": status_info.get("daily_used_usd"),
        "monthly_used_usd": status_info.get("monthly_used_usd"),
        "daily_limit_usd": policy.daily_limit_usd,
        "monthly_limit_usd": policy.monthly_limit_usd,
        "daily_tokens": status_info.get("daily_tokens"),
        "monthly_tokens": status_info.get("monthly_tokens"),
        "timestamp": now_utc.isoformat(),
    }


def _stage_alert(
    db: Session,
    policy: BudgetPolicy,
    now_utc: datetime,
    status_info: Dict[str, Any],
    *,
    actor_type: str = "system",
    actor_id: Optional[str] = None,
) -> Tuple[Optional[str], Dict[str, Any], Dict[str, Any]]:
    """Stage cooldown timestamp + audit row; return post-commit delivery inputs."""
    policy.last_alerted_at = now_utc
    host = webhook_host(policy.alert_webhook_url)
    record_audit(
        db,
        actor_type=actor_type,
        actor_id=actor_id,
        action="budget.exceeded",
        target_type="budget_policy",
        target_id=policy.id,
        summary=f"Budget '{policy.name}' exceeded its configured spending cap",
        metadata={
            "policy_id": policy.id,
            "scope_type": policy.scope_type,
            "scope_id": policy.scope_id,
            "action_on_exceed": policy.action_on_exceed,
            "usage_ratio": status_info.get("usage_ratio"),
            "daily_used_usd": status_info.get("daily_used_usd"),
            "monthly_used_usd": status_info.get("monthly_used_usd"),
            "webhook_host": host,
        },
    )
    webhook_payload = build_alert_payload(policy, status_info, now_utc)
    event_payload: Dict[str, Any] = {
        "title": f"Budget exceeded: {policy.name}"[:200],
        "body": (
            f"Budget '{policy.name}' ({policy.scope_type} '{status_info.get('scope_name') or policy.scope_id}') "
            f"reached {status_info.get('usage_ratio', 0.0):.0%} of its limit."
        ),
        "severity": "critical",
        "project_id": policy.scope_id if policy.scope_type == "project" else None,
        "policy_id": policy.id,
    }
    return policy.alert_webhook_url, webhook_payload, event_payload


def _deliver_post_commit(
    webhook_url: Optional[str],
    webhook_payload: Dict[str, Any],
    event_payload: Dict[str, Any],
) -> int:
    """Send webhook (if set) and publish event AFTER commit; return event deliveries."""
    if webhook_url:
        try:
            services_alerts.post_webhook(webhook_url, webhook_payload)
        except Exception:  # noqa: BLE001 - network/webhook failures never break endpoints
            pass
    try:
        return int(services_event_bus.publish_event("budget.exceeded", event_payload) or 0)
    except Exception:  # noqa: BLE001
        return 0


def alert_eligibility(db: Session, policy: BudgetPolicy, now_utc: datetime) -> Optional[Dict[str, Any]]:
    """Return evaluation dict iff policy is enabled, exceeded and outside cooldown."""
    if not policy.enabled or not policy.notify_on_exceed:
        return None
    status_info = evaluate_policy(db, policy, now_utc)
    if not status_info["exceeded"] or not _cooldown_elapsed(policy, now_utc):
        return None
    return status_info


def check_and_alert(db: Session, policy: BudgetPolicy) -> bool:
    """Evaluate one policy, alert if due (cooldown-aware), deliver after commit."""
    now_utc = _as_utc(None)
    status_info = alert_eligibility(db, policy, now_utc)
    if status_info is None:
        return False
    webhook_url, webhook_payload, event_payload = _stage_alert(
        db, policy, now_utc, status_info
    )
    db.commit()
    _deliver_post_commit(webhook_url, webhook_payload, event_payload)
    return True


_register_budget_guards()
