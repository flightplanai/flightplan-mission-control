"""Alert rules with dry-run and delivery (W5). Full paths, mounted with no prefix."""

from __future__ import annotations

from datetime import timedelta, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from .. import events, models
from ..audit import record_audit
from ..deps import get_current_user, get_db, require_admin
from ..models import utcnow
from ..models_alerts import AlertDelivery, AlertRule
from ..redaction import filter_sensitive_data
from ..schemas_alerts import (
    AlertDeliveryListOut,
    AlertDeliveryOut,
    AlertDryRunOut,
    AlertDryRunRequest,
    AlertEvaluateOut,
    AlertEvaluateRequest,
    AlertEvaluateResultItem,
    AlertRuleCreate,
    AlertRuleListOut,
    AlertRuleOut,
    AlertRulePatch,
    AlertWebhookTestOut,
    ConditionListOut,
)
from ..services_alerts import (
    CONDITIONS,
    compare_values,
    compute_condition,
    evaluate_rule_condition,
    format_delivery_summary,
    post_webhook,
)

router = APIRouter(tags=["alerts"])

RULE_NOT_FOUND = "Alert rule not found"


def _get_rule_or_404(db: Session, rule_id: str) -> AlertRule:
    rule = db.get(AlertRule, rule_id)
    if rule is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=RULE_NOT_FOUND)
    return rule


def _validate_target_agent(db: Session, target_agent_id: Optional[str]) -> None:
    if target_agent_id and db.get(models.Agent, target_agent_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target agent not found")


def _resolve_operator_threshold(condition: str, operator: Optional[str], threshold: Optional[float]):
    spec = CONDITIONS[condition]
    return (
        operator if operator is not None else spec["default_operator"],
        threshold if threshold is not None else float(spec["default_threshold"]),
    )


def _run_dry_run(
    db: Session,
    *,
    condition: str,
    operator: Optional[str],
    threshold: Optional[float],
    target_agent_id: Optional[str],
) -> AlertDryRunOut:
    _validate_target_agent(db, target_agent_id)
    resolved_op, resolved_thr = _resolve_operator_threshold(condition, operator, threshold)
    outcome = evaluate_rule_condition(
        db,
        condition=condition,
        operator=resolved_op,
        threshold=resolved_thr,
        target_agent_id=target_agent_id,
    )
    return AlertDryRunOut(
        matched=outcome.matched,
        observed_value=outcome.observed_value,
        threshold=resolved_thr,
        operator=resolved_op,
        matched_count=outcome.matched_count,
        items=outcome.items,
        explanation=outcome.explanation,
        would_deliver_webhook=False,
        generated_at=utcnow(),
    )


@router.get("/api/mc/alerts/conditions", response_model=ConditionListOut)
def list_conditions(user: models.User = Depends(get_current_user)) -> ConditionListOut:
    items = [dict(spec) for spec in CONDITIONS.values()]
    return ConditionListOut(items=items, total=len(items))


@router.get("/api/mc/alerts/rules", response_model=AlertRuleListOut)
def list_rules(
    enabled: Optional[bool] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AlertRuleListOut:
    conditions = [AlertRule.enabled == enabled] if enabled is not None else []
    total = db.scalar(select(func.count()).select_from(AlertRule).where(*conditions)) or 0
    rules = db.scalars(
        select(AlertRule)
        .where(*conditions)
        .order_by(AlertRule.created_at.asc(), AlertRule.id.asc())
        .offset(offset)
        .limit(limit)
    ).all()
    return AlertRuleListOut(items=[AlertRuleOut.model_validate(r) for r in rules], total=total)


@router.post("/api/mc/alerts/rules", response_model=AlertRuleOut, status_code=status.HTTP_201_CREATED)
def create_rule(
    payload: AlertRuleCreate,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AlertRuleOut:
    _validate_target_agent(db, payload.target_agent_id)
    operator, threshold = _resolve_operator_threshold(payload.condition, payload.operator, payload.threshold)
    rule = AlertRule(
        name=payload.name,
        condition=payload.condition,
        operator=operator,
        threshold=threshold,
        target_agent_id=payload.target_agent_id,
        enabled=payload.enabled,
        webhook_url=payload.webhook_url,
        cooldown_minutes=payload.cooldown_minutes,
        created_by=(admin.email or admin.id)[:200],
    )
    db.add(rule)
    db.flush()
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="alert_rule.created",
        target_type="alert_rule",
        target_id=rule.id,
        summary=f"Alert rule '{rule.name}' created",
        metadata=filter_sensitive_data(
            {"condition": rule.condition, "enabled": rule.enabled, "has_webhook": bool(rule.webhook_url)}
        ),
    )
    db.commit()
    db.refresh(rule)
    return AlertRuleOut.model_validate(rule)


@router.get("/api/mc/alerts/rules/{rule_id}", response_model=AlertRuleOut)
def get_rule(
    rule_id: str,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AlertRuleOut:
    return AlertRuleOut.model_validate(_get_rule_or_404(db, rule_id))


@router.patch("/api/mc/alerts/rules/{rule_id}", response_model=AlertRuleOut)
def update_rule(
    rule_id: str,
    payload: AlertRulePatch,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AlertRuleOut:
    rule = _get_rule_or_404(db, rule_id)
    provided = payload.model_fields_set

    for non_nullable in ("name", "condition", "operator", "threshold", "enabled", "cooldown_minutes"):
        if non_nullable in provided and getattr(payload, non_nullable) is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"{non_nullable} cannot be null",
            )

    if payload.name is not None:
        rule.name = payload.name
    if payload.condition is not None:
        rule.condition = payload.condition
    if payload.operator is not None:
        rule.operator = payload.operator
    if payload.threshold is not None:
        rule.threshold = payload.threshold
    if "target_agent_id" in provided:
        _validate_target_agent(db, payload.target_agent_id)
        rule.target_agent_id = payload.target_agent_id
    if payload.enabled is not None:
        rule.enabled = payload.enabled
    if payload.webhook_url is not None:
        rule.webhook_url = payload.webhook_url
    if payload.cooldown_minutes is not None:
        rule.cooldown_minutes = payload.cooldown_minutes

    db.flush()
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="alert_rule.updated",
        target_type="alert_rule",
        target_id=rule.id,
        summary=f"Alert rule '{rule.name}' updated",
        metadata=filter_sensitive_data(
            {"condition": rule.condition, "enabled": rule.enabled, "has_webhook": bool(rule.webhook_url)}
        ),
    )
    db.commit()
    db.refresh(rule)
    return AlertRuleOut.model_validate(rule)


@router.delete("/api/mc/alerts/rules/{rule_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def delete_rule(
    rule_id: str,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Response:
    rule = _get_rule_or_404(db, rule_id)
    name = rule.name
    db.execute(delete(AlertDelivery).where(AlertDelivery.rule_id == rule.id))
    db.execute(delete(AlertRule).where(AlertRule.id == rule.id))
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="alert_rule.deleted",
        target_type="alert_rule",
        target_id=rule_id,
        summary=f"Alert rule '{name}' deleted",
        metadata=None,
    )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/api/mc/alerts/dry-run", response_model=AlertDryRunOut)
def dry_run_inline(
    payload: AlertDryRunRequest,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AlertDryRunOut:
    return _run_dry_run(
        db,
        condition=payload.condition,
        operator=payload.operator,
        threshold=payload.threshold,
        target_agent_id=payload.target_agent_id,
    )


@router.post("/api/mc/alerts/rules/{rule_id}/dry-run", response_model=AlertDryRunOut)
def dry_run_saved(
    rule_id: str,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AlertDryRunOut:
    rule = _get_rule_or_404(db, rule_id)
    return _run_dry_run(
        db,
        condition=rule.condition,
        operator=rule.operator,
        threshold=rule.threshold,
        target_agent_id=rule.target_agent_id,
    )


@router.post("/api/mc/alerts/evaluate", response_model=AlertEvaluateOut)
def evaluate_rules(
    payload: Optional[AlertEvaluateRequest] = None,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AlertEvaluateOut:
    conditions = [AlertRule.enabled.is_(True)]
    if payload is not None and payload.rule_ids is not None:
        conditions.append(AlertRule.id.in_(payload.rule_ids))
    rules = list(
        db.scalars(select(AlertRule).where(*conditions).order_by(AlertRule.created_at.asc(), AlertRule.id.asc())).all()
    )

    now = utcnow()
    fired = delivered = suppressed = failed = 0
    results: List[AlertEvaluateResultItem] = []
    sse_payloads: List[dict] = []

    for rule in rules:
        observed, all_rows = compute_condition(
            db, rule.condition, rule.operator, rule.threshold, rule.target_agent_id, now
        )
        matched = compare_values(observed, rule.operator, rule.threshold)
        if not matched:
            results.append(
                AlertEvaluateResultItem(
                    rule_id=rule.id,
                    name=rule.name,
                    fired=False,
                    delivery_status=None,
                    observed_value=observed,
                )
            )
            continue

        items = [dict(item) for item in all_rows[:25]]
        summary = format_delivery_summary(rule, observed, len(all_rows))
        last_triggered = rule.last_triggered_at
        if last_triggered is not None:
            if last_triggered.tzinfo is None:
                last_triggered = last_triggered.replace(tzinfo=timezone.utc)
            in_cooldown = rule.cooldown_minutes > 0 and (now - last_triggered) < timedelta(
                minutes=rule.cooldown_minutes
            )
        else:
            in_cooldown = False

        if in_cooldown:
            suppressed += 1
            db.add(
                AlertDelivery(
                    rule_id=rule.id,
                    status="suppressed_cooldown",
                    matched_count=len(all_rows),
                    summary=summary,
                    detail=items,
                    dry_run=False,
                    created_at=now,
                )
            )
            results.append(
                AlertEvaluateResultItem(
                    rule_id=rule.id,
                    name=rule.name,
                    fired=False,
                    delivery_status="suppressed_cooldown",
                    observed_value=observed,
                )
            )
            continue

        rule.last_triggered_at = now
        fired += 1
        if rule.webhook_url:
            payload_body = {
                "type": "alert.fired",
                "rule_id": rule.id,
                "rule_name": rule.name,
                "condition": rule.condition,
                "matched_count": len(all_rows),
                "observed_value": observed,
                "summary": summary,
                "timestamp": now.isoformat(),
            }
            webhook_result = post_webhook(rule.webhook_url, payload_body)
            http_status = webhook_result.http_status
            error = webhook_result.error
            if webhook_result.ok:
                delivery_status = "sent"
                delivered += 1
            else:
                delivery_status = "failed"
                failed += 1
        else:
            delivery_status = "logged"
            http_status = None
            error = None
            delivered += 1

        db.add(
            AlertDelivery(
                rule_id=rule.id,
                status=delivery_status,
                matched_count=len(all_rows),
                summary=summary,
                detail=items,
                http_status=http_status,
                error=error,
                dry_run=False,
                created_at=now,
            )
        )
        results.append(
            AlertEvaluateResultItem(
                rule_id=rule.id,
                name=rule.name,
                fired=True,
                delivery_status=delivery_status,
                observed_value=observed,
            )
        )
        sse_payloads.append(
            {
                "rule_id": rule.id,
                "rule_name": rule.name,
                "condition": rule.condition,
                "matched_count": len(all_rows),
                "observed_value": observed,
                "summary": summary,
                "delivery_status": delivery_status,
                "timestamp": now.isoformat(),
            }
        )

    db.commit()
    for sse_payload in sse_payloads:
        events.publish("alert.fired", sse_payload)

    return AlertEvaluateOut(
        evaluated=len(rules),
        fired=fired,
        delivered=delivered,
        suppressed=suppressed,
        failed=failed,
        results=results,
    )


@router.post("/api/mc/alerts/rules/{rule_id}/test-webhook", response_model=AlertWebhookTestOut)
def test_rule_webhook(
    rule_id: str,
    admin: models.User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AlertWebhookTestOut:
    rule = _get_rule_or_404(db, rule_id)
    if not rule.webhook_url:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Rule has no webhook URL configured")

    now = utcnow()
    body = {
        "type": "alert.test",
        "rule_id": rule.id,
        "rule_name": rule.name,
        "message": f"Test alert webhook from rule '{rule.name}'",
        "timestamp": now.isoformat(),
    }
    result = post_webhook(rule.webhook_url, body)
    db.add(
        AlertDelivery(
            rule_id=rule.id,
            status="sent" if result.ok else "failed",
            matched_count=0,
            summary=f"Test webhook for rule '{rule.name}'"[:500],
            detail=[],
            http_status=result.http_status,
            error=result.error,
            dry_run=False,
            created_at=now,
        )
    )
    record_audit(
        db,
        actor_type="user",
        actor_id=admin.id,
        action="alert_rule.webhook_tested",
        target_type="alert_rule",
        target_id=rule.id,
        summary=f"Test webhook sent for alert rule '{rule.name}'",
        metadata={"ok": result.ok},
    )
    db.commit()
    return AlertWebhookTestOut(ok=result.ok, http_status=result.http_status, error=result.error)


@router.get("/api/mc/alerts/deliveries", response_model=AlertDeliveryListOut)
def list_deliveries(
    rule_id: Optional[str] = None,
    limit: int = Query(default=50, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AlertDeliveryListOut:
    conditions = [AlertDelivery.rule_id == rule_id] if rule_id else []
    total = db.scalar(select(func.count()).select_from(AlertDelivery).where(*conditions)) or 0
    rows = db.scalars(
        select(AlertDelivery)
        .where(*conditions)
        .order_by(AlertDelivery.created_at.desc(), AlertDelivery.id.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    return AlertDeliveryListOut(items=[AlertDeliveryOut.model_validate(row) for row in rows], total=total)
