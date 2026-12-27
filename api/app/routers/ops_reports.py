"""Human-only notification channels and operator report export endpoints (W37)."""

from __future__ import annotations

import json
from typing import Any, Dict, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import record_audit
from ..deps import Principal, get_db, get_principal
from ..models import Project, utcnow
from ..models_ops_reports import NotificationChannel
from ..schemas_ops_reports import (
    ChannelCreate,
    ChannelTestRequest,
    ChannelUpdate,
    EmitEventRequest,
)
from ..services_ops_reports import (
    TELEGRAM_ENV_MISSING_MSG,
    ChannelValidationError,
    _deliver_to_matching,
    deliver_channel,
    ensure_listener_registered,
    generate_operator_report,
    matching_channels,
    render_report_csv,
    render_report_html,
    serialize_channel,
    telegram_token_configured,
    validate_channel_config,
)

router = APIRouter(tags=["ops_reports"])


def _require_human(principal: Principal = Depends(get_principal)) -> Principal:
    if principal.kind != "user":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Human user required")
    return principal


def _get_channel_or_404(db: Session, channel_id: str) -> NotificationChannel:
    channel = db.get(NotificationChannel, channel_id)
    if channel is None:
        raise HTTPException(status_code=404, detail="Notification channel not found")
    return channel


def _validate_project_or_404(db: Session, project_id: Optional[str]) -> None:
    if project_id is not None:
        if not str(project_id).strip() or db.get(Project, project_id) is None:
            raise HTTPException(status_code=404, detail="Project not found")


def _raise_422(exc: ChannelValidationError) -> None:
    raise HTTPException(status_code=422, detail=str(exc)) from exc


# ---------------------------------------------------------------------------
# Notification channels — static paths before parameter routes
# ---------------------------------------------------------------------------


@router.get("/api/mc/notifications/channels")
def list_channels(
    principal: Principal = Depends(_require_human),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    ensure_listener_registered()
    rows = list(
        db.scalars(
            select(NotificationChannel).order_by(
                NotificationChannel.created_at.desc(), NotificationChannel.id
            )
        ).all()
    )
    return {
        "items": [serialize_channel(ch) for ch in rows],
        "total": len(rows),
        "telegram_token_configured": telegram_token_configured(),
    }


@router.post("/api/mc/notifications/channels", status_code=status.HTTP_201_CREATED)
def create_channel(
    payload: ChannelCreate,
    principal: Principal = Depends(_require_human),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    ensure_listener_registered()
    _validate_project_or_404(db, payload.project_id)
    try:
        url, chat_id, events = validate_channel_config(
            payload.kind,
            url=payload.url,
            chat_id=payload.chat_id,
            events=payload.events,
        )
    except ChannelValidationError as exc:
        _raise_422(exc)

    channel = NotificationChannel(
        name=payload.name.strip(),
        kind=payload.kind,
        url=url,
        chat_id=chat_id,
        events=events,
        project_id=payload.project_id,
        enabled=payload.enabled,
    )
    db.add(channel)
    db.flush()
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="notification.channel_created",
        target_type="notification_channel",
        target_id=channel.id,
        summary=f"Created {channel.kind} notification channel '{channel.name}'",
        metadata={"kind": channel.kind},
    )
    db.commit()
    return serialize_channel(channel)


@router.post("/api/mc/notifications/emit")
def emit_event(
    payload: EmitEventRequest,
    principal: Principal = Depends(_require_human),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    ensure_listener_registered()
    _validate_project_or_404(db, payload.project_id)
    event_payload = {
        "title": payload.title,
        "body": payload.body,
        "severity": payload.severity,
        "project_id": payload.project_id,
    }
    if payload.dry_run:
        count = len(matching_channels(db, payload.event, event_payload))
        return {"event": payload.event, "dry_run": True, "matching_channels": count}

    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="notification.event_emitted",
        target_type="notification_event",
        target_id=None,
        summary=f"Emitted operator notification event {payload.event}",
        metadata={
            "event": payload.event,
            "severity": payload.severity,
            "project_id": payload.project_id,
        },
    )
    db.commit()

    results = _deliver_to_matching(db, payload.event, event_payload, dry_run=False)
    delivered = sum(1 for item in results if item.get("ok"))
    return {
        "event": payload.event,
        "dry_run": False,
        "delivered": delivered,
        "attempted": len(results),
        "results": results,
    }


@router.get("/api/mc/notifications/channels/{channel_id}")
def get_channel(
    channel_id: str,
    principal: Principal = Depends(_require_human),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    ensure_listener_registered()
    return serialize_channel(_get_channel_or_404(db, channel_id))


@router.patch("/api/mc/notifications/channels/{channel_id}")
def update_channel(
    channel_id: str,
    payload: ChannelUpdate,
    principal: Principal = Depends(_require_human),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    ensure_listener_registered()
    channel = _get_channel_or_404(db, channel_id)
    updates = payload.model_dump(exclude_unset=True)

    name = channel.name
    url = channel.url
    chat_id = channel.chat_id
    events = list(channel.events or [])
    project_id = channel.project_id
    enabled = channel.enabled

    if "name" in updates and updates["name"] is not None:
        name = updates["name"]
    if "url" in updates and updates["url"] is not None:
        candidate = str(updates["url"]).strip()
        # Masked values and blanks never overwrite the stored secret URL.
        if candidate and "***" not in candidate:
            url = candidate
    if "chat_id" in updates:
        chat_id = updates["chat_id"]
    if "events" in updates and updates["events"] is not None:
        events = updates["events"]
    if "project_id" in updates:
        project_id = updates["project_id"]
    if "enabled" in updates and updates["enabled"] is not None:
        enabled = bool(updates["enabled"])

    _validate_project_or_404(db, project_id)
    try:
        norm_url, norm_chat_id, norm_events = validate_channel_config(
            channel.kind, url=url, chat_id=chat_id, events=events
        )
    except ChannelValidationError as exc:
        _raise_422(exc)

    channel.name = name
    channel.url = norm_url
    channel.chat_id = norm_chat_id
    channel.events = norm_events
    channel.project_id = project_id
    channel.enabled = enabled

    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="notification.channel_updated",
        target_type="notification_channel",
        target_id=channel.id,
        summary=f"Updated {channel.kind} notification channel '{channel.name}'",
        metadata={"fields": sorted(updates.keys()), "enabled": channel.enabled},
    )
    db.commit()
    return serialize_channel(channel)


@router.delete("/api/mc/notifications/channels/{channel_id}")
def delete_channel(
    channel_id: str,
    principal: Principal = Depends(_require_human),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    ensure_listener_registered()
    channel = _get_channel_or_404(db, channel_id)
    kind = channel.kind
    db.delete(channel)
    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="notification.channel_deleted",
        target_type="notification_channel",
        target_id=channel_id,
        summary=f"Deleted {kind} notification channel",
        metadata={"kind": kind},
    )
    db.commit()
    return {"deleted": True, "id": channel_id}


@router.post("/api/mc/notifications/channels/{channel_id}/test")
def test_channel(
    channel_id: str,
    body: Optional[ChannelTestRequest] = Body(default=None),
    principal: Principal = Depends(_require_human),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    ensure_listener_registered()
    channel = _get_channel_or_404(db, channel_id)
    dry_run = True if body is None else bool(body.dry_run)

    result = deliver_channel(
        db,
        channel,
        "operator.test",
        {
            "title": f"Test alert from {channel.name}",
            "body": "Open Source Mission Control notification delivery verified.",
            "severity": "info",
            "project_id": channel.project_id,
        },
        dry_run=dry_run,
    )

    record_audit(
        db,
        actor_type=principal.kind,
        actor_id=principal.id,
        action="notification.channel_tested",
        target_type="notification_channel",
        target_id=channel.id,
        summary=f"Tested {channel.kind} notification channel ({'dry run' if dry_run else 'live send'})",
        metadata={"dry_run": dry_run, "ok": bool(result.get("ok"))},
    )
    db.commit()

    if not dry_run and result.get("summary") == "not_configured":
        raise HTTPException(status_code=503, detail=result.get("message") or TELEGRAM_ENV_MISSING_MSG)
    return result


# ---------------------------------------------------------------------------
# Operator reports
# ---------------------------------------------------------------------------


@router.get("/api/mc/reports/operator")
def operator_report(
    days: int = Query(default=7, ge=1, le=90),
    project_id: Optional[str] = None,
    principal: Principal = Depends(_require_human),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    _validate_project_or_404(db, project_id)
    return generate_operator_report(db, days=days, project_id=project_id)


@router.get("/api/mc/reports/operator/export")
def export_operator_report(
    format: str = Query(default="html", pattern="^(html|json|csv)$"),
    days: int = Query(default=7, ge=1, le=90),
    project_id: Optional[str] = None,
    principal: Principal = Depends(_require_human),
    db: Session = Depends(get_db),
) -> Response:
    _validate_project_or_404(db, project_id)
    report = generate_operator_report(db, days=days, project_id=project_id)
    stamp = utcnow().strftime("%Y%m%d")
    filename = f"operator-report-{stamp}.{format}"
    headers = {
        "Content-Disposition": f'attachment; filename="{filename}"',
        "X-Content-Type-Options": "nosniff",
    }

    if format == "json":
        return Response(
            content=json.dumps(report, indent=2, default=str),
            media_type="application/json",
            headers=headers,
        )
    if format == "html":
        html_headers = {
            **headers,
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
        }
        return Response(
            content=render_report_html(report),
            media_type="text/html; charset=utf-8",
            headers=html_headers,
        )
    return Response(
        content=render_report_csv(report),
        media_type="text/csv; charset=utf-8",
        headers=headers,
    )
