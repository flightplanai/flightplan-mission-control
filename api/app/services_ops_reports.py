"""Notification delivery and operator report services (W37).

Secret hygiene contract:
- Webhook URLs live only in ``notification_channels.url`` server-side. Serialized
  API dicts, audit records, ``last_status`` and dry-run previews never include a
  raw webhook URL path/query or Telegram bot token.
- Telegram bot token is read only from ``FMC_TELEGRAM_BOT_TOKEN`` at send time.
"""

from __future__ import annotations

import csv
import html
import io
import json
import os
import re
from datetime import timedelta
from typing import Any, Dict, List, Optional
from urllib.parse import urlsplit

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import models, services_alerts
from .database import SessionLocal
from .models import utcnow
from .models_ops_reports import NotificationChannel
from .models_reviews import CompletionReceipt
from .schemas_ops_reports import ALLOWED_EVENTS
from .services_event_bus import register_event_listener

CHANNEL_KINDS = ("webhook", "slack", "discord", "ntfy", "telegram")
TELEGRAM_ENV_VAR = "FMC_TELEGRAM_BOT_TOKEN"
TELEGRAM_ENV_MISSING_MSG = "Server env FMC_TELEGRAM_BOT_TOKEN is not configured"
TELEGRAM_MASKED_SEND_URL = "https://api.telegram.org/bot***/sendMessage"
CHAT_ID_RE = re.compile(r"^-?\d{1,20}$")
AUDIT_PREFIXES = ("security.", "budget.", "policy.", "git_workflow.", "blueprint.")
AUDIT_KEYWORDS = ("denied", "blocked", "exceeded")


class ChannelValidationError(ValueError):
    """Raised when a notification channel config violates validation rules."""


# ---------------------------------------------------------------------------
# URL, masking & channel validation
# ---------------------------------------------------------------------------


def mask_url(url: Optional[str]) -> Optional[str]:
    if not url:
        return None
    try:
        parts = urlsplit(url)
    except ValueError:
        return "https://***/***"
    host = parts.hostname or ""
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    scheme = parts.scheme or "https"
    return f"{scheme}://{host}/***"


def validate_channel_url(url: Any) -> str:
    if not isinstance(url, str) or not url.strip():
        raise ChannelValidationError("A webhook URL is required for this channel kind")
    cleaned = url.strip()
    try:
        checked = services_alerts.validate_webhook_url(cleaned)
        parts = urlsplit(checked)
        if parts.username is not None or parts.password is not None or "@" in parts.netloc:
            raise ChannelValidationError("Webhook URL must not include embedded credentials")
        scheme = (parts.scheme or "").lower()
        hostname = (parts.hostname or "").lower()
        if scheme == "http" and hostname not in ("localhost", "127.0.0.1"):
            raise ChannelValidationError(
                "Webhook URL must use https (http is only allowed for localhost or 127.0.0.1)"
            )
    except ChannelValidationError:
        raise
    except ValueError as exc:
        raise ChannelValidationError(str(exc) or "Invalid webhook URL") from exc
    return checked


def validate_channel_config(
    kind: str,
    *,
    url: Optional[str],
    chat_id: Optional[str],
    events: list[str],
) -> tuple[Optional[str], Optional[str], list[str]]:
    """Validate kind-specific config; returns normalized ``(url, chat_id, events)``."""

    if kind not in CHANNEL_KINDS:
        raise ChannelValidationError(f"Unsupported channel kind '{kind}'")

    cleaned_events: list[str] = []
    for item in events or []:
        if item not in ALLOWED_EVENTS:
            raise ChannelValidationError(f"Unsupported event subscription '{item}'")
        if item not in cleaned_events:
            cleaned_events.append(item)
    if not cleaned_events:
        raise ChannelValidationError("At least one event subscription is required")

    if kind == "telegram":
        if url is not None:
            raise ChannelValidationError("url must not be provided for telegram channels")
        if not isinstance(chat_id, str) or not CHAT_ID_RE.fullmatch(chat_id.strip()):
            raise ChannelValidationError("Telegram chat_id must match ^-?\\d{1,20}$")
        normalized_chat = chat_id.strip()
        if len(normalized_chat) > 64:
            raise ChannelValidationError("chat_id is too long")
        return None, normalized_chat, cleaned_events

    if chat_id is not None:
        raise ChannelValidationError(f"chat_id is only supported for telegram channels, not {kind}")
    normalized_url = validate_channel_url(url)
    return normalized_url, None, cleaned_events


def telegram_token_configured() -> bool:
    return bool(os.environ.get(TELEGRAM_ENV_VAR, "").strip())


def serialize_channel(channel: NotificationChannel) -> Dict[str, Any]:
    return {
        "id": channel.id,
        "name": channel.name,
        "kind": channel.kind,
        "url_masked": mask_url(channel.url),
        "url_configured": bool(channel.url),
        "chat_id": channel.chat_id if channel.kind == "telegram" else None,
        "events": list(channel.events or []),
        "project_id": channel.project_id,
        "enabled": bool(channel.enabled),
        "last_status": channel.last_status,
        "last_sent_at": channel.last_sent_at.isoformat() if channel.last_sent_at else None,
        "created_at": channel.created_at.isoformat() if channel.created_at else None,
    }


# ---------------------------------------------------------------------------
# Message formatting and delivery
# ---------------------------------------------------------------------------


def _http_post(
    url: str,
    *,
    json_body: dict | None = None,
    text_body: str | None = None,
    headers: dict | None = None,
) -> tuple[int, str]:
    """Single monkeypatchable HTTP seam. Never follows redirects; never raises on network errors."""

    try:
        response = httpx.request(
            "POST",
            url,
            json=json_body,
            content=text_body,
            headers=headers,
            timeout=6.0,
            follow_redirects=False,
        )
        body_text = (response.text or "")[:500]
        return response.status_code, body_text
    except httpx.HTTPError as exc:
        # Never include exc text (may contain request URL with secret token).
        return 0, f"network_error:{type(exc).__name__}"


def _slack_escape(text: str) -> str:
    # Escapes & < > so `<!channel>` / `<@U123>` cannot trigger mass pings.
    return html.escape(text, quote=False)


def build_channel_message(
    kind: str,
    *,
    title: str,
    body: str,
    severity: str,
    chat_id: str | None,
    bot_token: str | None = None,
    event_type: str = "operator.test",
    project_id: str | None = None,
    timestamp: str | None = None,
) -> dict:
    clean_title = (title or "").strip()[:140] or "Mission Control notification"
    clean_body = (body or "").strip()[:1800] or clean_title
    ts = timestamp or utcnow().isoformat()

    if kind == "slack":
        return {
            "kind": kind,
            "json_body": {
                "text": f"*{_slack_escape(clean_title)}*\n{_slack_escape(clean_body)}"[:3900]
            },
            "text_body": None,
            "headers": None,
        }
    if kind == "discord":
        content = f"**{clean_title}**\n{clean_body}"[:1900]
        return {
            "kind": kind,
            "json_body": {"content": content},
            "text_body": None,
            "headers": None,
        }
    if kind == "ntfy":
        ascii_title = clean_title.encode("ascii", "ignore").decode().strip()[:140] or "Mission Control"
        return {
            "kind": kind,
            "json_body": None,
            "text_body": clean_body,
            "headers": {
                "Title": ascii_title,
                "Priority": "high" if severity in ("critical", "high") else "default",
            },
        }
    if kind == "telegram":
        escaped_title = html.escape(clean_title, quote=True)
        escaped_body = html.escape(clean_body, quote=True)
        return {
            "kind": "telegram",
            "json_body": {
                "chat_id": chat_id,
                "text": f"<b>{escaped_title}</b>\n{escaped_body}"[:4000],
                "parse_mode": "HTML",
            },
            "text_body": None,
            "headers": None,
            # Internal only — resolved into URL at HTTP call layer and stripped from previews.
            "token": bot_token,
        }
    # generic webhook
    return {
        "kind": "webhook",
        "json_body": {
            "event": event_type,
            "title": clean_title,
            "body": clean_body,
            "severity": severity,
            "project_id": project_id,
            "timestamp": ts,
        },
        "text_body": None,
        "headers": {"Content-Type": "application/json"},
    }


def _build_preview(channel: NotificationChannel, msg: dict) -> Dict[str, Any]:
    kind = channel.kind
    if kind == "telegram":
        return {
            "kind": "telegram",
            "method": "POST",
            "url": TELEGRAM_MASKED_SEND_URL,
            "json_body": dict(msg.get("json_body") or {}),
        }
    preview: Dict[str, Any] = {
        "kind": kind,
        "method": "POST",
        "url_masked": mask_url(channel.url),
    }
    if msg.get("json_body") is not None:
        preview["json_body"] = msg["json_body"]
    if msg.get("text_body") is not None:
        preview["body"] = msg["text_body"]
    if msg.get("headers"):
        preview["headers"] = dict(msg["headers"])
    return preview


def deliver_channel(
    db: Session,
    channel: NotificationChannel,
    event_type: str,
    payload: Dict[str, Any],
    *,
    dry_run: bool = True,
) -> Dict[str, Any]:
    body = payload or {}
    title = str(body.get("title") or f"Mission Control {event_type}")
    text = str(body.get("body") or "")
    severity = str(body.get("severity") or "info")
    bot_token = (
        os.environ.get(TELEGRAM_ENV_VAR, "").strip() if channel.kind == "telegram" else None
    )

    msg = build_channel_message(
        channel.kind,
        title=title,
        body=text,
        severity=severity,
        chat_id=channel.chat_id,
        bot_token=bot_token,
        event_type=event_type,
        project_id=body.get("project_id"),
        timestamp=utcnow().isoformat(),
    )
    preview = _build_preview(channel, msg)

    if dry_run:
        if channel.kind == "telegram" and not bot_token:
            return {
                "ok": True,
                "dry_run": True,
                "would_send": False,
                "message": TELEGRAM_ENV_MISSING_MSG,
                "preview": preview,
            }
        return {
            "ok": True,
            "dry_run": True,
            "would_send": True,
            "preview": preview,
        }

    if channel.kind == "telegram" and not bot_token:
        return {
            "ok": False,
            "dry_run": False,
            "status_code": None,
            "summary": "not_configured",
            "message": TELEGRAM_ENV_MISSING_MSG,
        }

    # Build final request URL locally only; never store/log the URL or token.
    request_url = (
        f"https://api.telegram.org/bot{bot_token}/sendMessage"
        if channel.kind == "telegram"
        else (channel.url or "")
    )
    try:
        status_code, _raw_body = _http_post(
            request_url,
            json_body=msg.get("json_body"),
            text_body=msg.get("text_body"),
            headers=msg.get("headers"),
        )
        status_code = int(status_code or 0)
    except Exception:
        status_code = 0

    ok = 200 <= status_code < 300
    if ok:
        summary = f"ok {status_code}"
    elif status_code <= 0:
        summary = "network_error"
    else:
        summary = f"failed {status_code}"[:40]

    channel.last_status = summary
    channel.last_sent_at = utcnow()
    try:
        db.commit()
    except Exception:
        db.rollback()

    return {
        "ok": ok,
        "dry_run": False,
        "status_code": status_code,
        "summary": summary,
    }


# ---------------------------------------------------------------------------
# Event bus integration
# ---------------------------------------------------------------------------


def channel_matches_event(
    channel: NotificationChannel, event_type: str, payload: Optional[Dict[str, Any]] = None
) -> bool:
    if not channel.enabled:
        return False
    subscribed = channel.events or []
    if event_type not in subscribed and "*" not in subscribed:
        return False
    if channel.project_id is not None:
        event_project = (payload or {}).get("project_id")
        if event_project != channel.project_id:
            return False
    return True


def _channel_matches_event(
    channel: NotificationChannel, event_type: str, payload: Optional[Dict[str, Any]] = None
) -> bool:
    return channel_matches_event(channel, event_type, payload)


def matching_channels(
    db: Session, event_type: str, payload: Optional[Dict[str, Any]] = None
) -> List[NotificationChannel]:
    rows = db.scalars(
        select(NotificationChannel)
        .where(NotificationChannel.enabled.is_(True))
        .order_by(NotificationChannel.created_at, NotificationChannel.id)
    ).all()
    return [ch for ch in rows if channel_matches_event(ch, event_type, payload)]


def _deliver_to_matching(
    db: Session,
    event_type: str,
    payload: Dict[str, Any],
    *,
    dry_run: bool = False,
) -> List[Dict[str, Any]]:
    results: List[Dict[str, Any]] = []
    for channel in matching_channels(db, event_type, payload):
        cid = channel.id
        cname = channel.name
        try:
            outcome = deliver_channel(db, channel, event_type, payload, dry_run=dry_run)
            results.append(
                {
                    "channel_id": cid,
                    "name": cname,
                    "ok": bool(outcome.get("ok")),
                    "status_code": outcome.get("status_code"),
                    "summary": outcome.get("summary") or outcome.get("message") or "",
                }
            )
        except Exception:
            results.append(
                {
                    "channel_id": cid,
                    "name": cname,
                    "ok": False,
                    "status_code": None,
                    "summary": "delivery_error",
                }
            )
    return results


def _on_event_bus_event(event_type: str, payload: Dict[str, Any]) -> None:
    db = SessionLocal()
    try:
        _deliver_to_matching(db, event_type, payload or {}, dry_run=False)
    except Exception:
        db.rollback()
    finally:
        db.close()


def ensure_listener_registered() -> None:
    """Idempotently (re)register the event bus listener after any test clear.

    Called from every notification endpoint (rather than only at import time) so
    test foundation checks that count registered listeners are never polluted by
    mere application import, while any API interaction self-heals the listener.
    """

    register_event_listener(_on_event_bus_event)


# ---------------------------------------------------------------------------
# Operator report aggregation and rendering
# ---------------------------------------------------------------------------


def _iso(dt: Any) -> Optional[str]:
    return dt.isoformat() if dt is not None else None


def generate_operator_report(
    db: Session, *, days: int = 7, project_id: Optional[str] = None
) -> Dict[str, Any]:
    now = utcnow()
    since = now - timedelta(days=days)

    project = db.get(models.Project, project_id) if project_id else None
    project_name = project.name if project is not None else ("All projects" if not project_id else project_id)

    task_cond = [models.Task.created_at >= since]
    if project_id:
        task_cond.append(models.Task.project_id == project_id)
    tasks = list(db.scalars(select(models.Task).where(*task_cond)).all())

    def _tcount(status: str) -> int:
        return sum(1 for t in tasks if t.status == status)

    open_statuses = ("queued", "in_progress", "review", "blocked")

    agent_stmt = select(models.Agent)
    if project_id:
        agent_stmt = agent_stmt.where(models.Agent.projects.any(models.Project.id == project_id))
    agents = list(db.scalars(agent_stmt).all())

    approval_cond = [models.Approval.created_at >= since]
    if project_id:
        approval_cond.append(models.Approval.project_id == project_id)
    approvals_rows = list(
        db.scalars(
            select(models.Approval)
            .where(*approval_cond)
            .order_by(models.Approval.created_at.desc(), models.Approval.id.desc())
        ).all()
    )

    usage_cond = [models.UsageEvent.created_at >= since]
    if project_id:
        usage_cond.append(models.UsageEvent.project_id == project_id)
    tokens_in_sum, tokens_out_sum, cost_sum = db.execute(
        select(
            func.coalesce(func.sum(models.UsageEvent.tokens_in), 0),
            func.coalesce(func.sum(models.UsageEvent.tokens_out), 0),
            func.coalesce(func.sum(models.UsageEvent.cost_usd), 0.0),
        )
        .select_from(models.UsageEvent)
        .where(*usage_cond)
    ).one()

    cost_stmt = (
        select(
            models.UsageEvent.project_id,
            func.coalesce(func.sum(models.UsageEvent.cost_usd), 0.0),
            func.coalesce(func.sum(models.UsageEvent.tokens_in + models.UsageEvent.tokens_out), 0),
        )
        .where(*usage_cond, models.UsageEvent.project_id.isnot(None))
        .group_by(models.UsageEvent.project_id)
        .order_by(func.sum(models.UsageEvent.cost_usd).desc(), models.UsageEvent.project_id)
    )
    cost_rows = db.execute(cost_stmt).all()
    project_ids_in_cost = [row[0] for row in cost_rows]
    project_names_map: Dict[str, str] = {}
    if project_ids_in_cost:
        for p in db.scalars(select(models.Project).where(models.Project.id.in_(project_ids_in_cost))).all():
            project_names_map[p.id] = p.name
    cost_by_project = [
        {
            "project_id": pid,
            "project_name": project_names_map.get(pid, pid),
            "cost_usd": round(float(cost or 0.0), 6),
            "tokens": int(tokens or 0),
        }
        for pid, cost, tokens in cost_rows
    ]

    receipt_cond = [CompletionReceipt.created_at >= since]
    if project_id:
        receipt_cond.append(CompletionReceipt.project_id == project_id)
    receipt_rows = list(
        db.scalars(
            select(CompletionReceipt)
            .where(*receipt_cond)
            .order_by(CompletionReceipt.created_at.desc(), CompletionReceipt.id.desc())
            .limit(50)
        ).all()
    )
    task_ids = {r.task_id for r in receipt_rows if r.task_id}
    task_title_map: Dict[str, str] = {}
    if task_ids:
        for t in db.scalars(select(models.Task).where(models.Task.id.in_(task_ids))).all():
            task_title_map[t.id] = t.title

    receipts = [
        {
            "receipt_id": r.id,
            "task_id": r.task_id,
            "task_title": task_title_map.get(r.task_id) or (r.summary or "")[:80],
            "cost_usd": round(float(r.cost_usd or 0.0), 6),
            "tokens_in": int(r.tokens_in or 0),
            "tokens_out": int(r.tokens_out or 0),
            "reviewer_type": r.reviewer_type,
            "summary": (r.summary or "")[:200],
            "created_at": _iso(r.created_at),
        }
        for r in receipt_rows
    ]

    approvals = [
        {
            "id": a.id,
            "title": a.title,
            "status": a.status,
            "project_id": a.project_id,
            "decided_at": _iso(a.decided_at),
            "created_at": _iso(a.created_at),
        }
        for a in approvals_rows[:30]
    ]

    audit_candidates = db.scalars(
        select(models.AuditEvent)
        .where(models.AuditEvent.created_at >= since)
        .order_by(models.AuditEvent.created_at.desc(), models.AuditEvent.id.desc())
        .limit(500)
    ).all()
    audit_highlights: List[Dict[str, Any]] = []
    for ev in audit_candidates:
        action = (ev.action or "").lower()
        meta_text = json.dumps(ev.event_metadata or {}, default=str).lower()
        if (
            action.startswith(AUDIT_PREFIXES)
            or any(k in action for k in AUDIT_KEYWORDS)
            or any(k in meta_text for k in AUDIT_KEYWORDS)
        ):
            audit_highlights.append(
                {
                    "action": ev.action,
                    "actor_type": ev.actor_type,
                    "summary": (ev.summary or "")[:200],
                    "created_at": _iso(ev.created_at),
                }
            )
            if len(audit_highlights) >= 30:
                break

    summary = {
        "tasks_created": len(tasks),
        "tasks_done": _tcount("done"),
        "tasks_in_review": _tcount("review"),
        "tasks_failed": _tcount("failed"),
        "tasks_cancelled": _tcount("cancelled"),
        "open_tasks": sum(1 for t in tasks if t.status in open_statuses),
        "agents_total": len(agents),
        "agents_online": sum(1 for a in agents if a.status == "online"),
        "approvals_approved": sum(1 for a in approvals_rows if a.status == "approved"),
        "approvals_rejected": sum(1 for a in approvals_rows if a.status == "rejected"),
        "approvals_pending": sum(1 for a in approvals_rows if a.status == "pending"),
        "tokens_in": int(tokens_in_sum or 0),
        "tokens_out": int(tokens_out_sum or 0),
        "cost_usd": round(float(cost_sum or 0.0), 6),
    }

    return {
        "generated_at": now.isoformat(),
        "period_days": int(days),
        "since": since.isoformat(),
        "project_id": project_id,
        "project_name": project_name,
        "summary": summary,
        "cost_by_project": cost_by_project,
        "receipts": receipts,
        "approvals": approvals,
        "audit_highlights": audit_highlights,
    }


def _esc(value: Any) -> str:
    return html.escape("" if value is None else str(value), quote=True)


def render_report_html(report: dict) -> str:
    s = report.get("summary") or {}
    kpi_labels = [
        ("tasks_created", "Tasks created"),
        ("tasks_done", "Tasks done"),
        ("tasks_in_review", "Tasks in review"),
        ("tasks_failed", "Tasks failed"),
        ("tasks_cancelled", "Tasks cancelled"),
        ("open_tasks", "Open tasks"),
        ("agents_total", "Agents total"),
        ("agents_online", "Agents online"),
        ("approvals_approved", "Approvals approved"),
        ("approvals_rejected", "Approvals rejected"),
        ("approvals_pending", "Approvals pending"),
        ("tokens_in", "Tokens in"),
        ("tokens_out", "Tokens out"),
        ("cost_usd", "Cost (USD)"),
    ]
    kpi_rows = "".join(
        f"<tr><th scope=\"row\">{_esc(label)}</th><td>{_esc(s.get(key, 0))}</td></tr>"
        for key, label in kpi_labels
    )

    cost_rows = "".join(
        "<tr>"
        f"<td>{_esc(p.get('project_name'))}</td>"
        f"<td>{_esc(p.get('cost_usd'))}</td>"
        f"<td>{_esc(p.get('tokens'))}</td>"
        "</tr>"
        for p in (report.get("cost_by_project") or [])
    ) or '<tr><td colspan="3" class="empty">No usage recorded in this period.</td></tr>'

    receipt_rows = "".join(
        "<tr>"
        f"<td>{_esc(r.get('task_title'))}</td>"
        f"<td>{_esc(r.get('cost_usd'))}</td>"
        f"<td>{_esc(int(r.get('tokens_in') or 0) + int(r.get('tokens_out') or 0))}</td>"
        f"<td>{_esc(r.get('reviewer_type'))}</td>"
        f"<td>{_esc(r.get('summary'))}</td>"
        f"<td>{_esc(r.get('created_at'))}</td>"
        "</tr>"
        for r in (report.get("receipts") or [])
    ) or '<tr><td colspan="6" class="empty">No completion receipts in this period.</td></tr>'

    approval_rows = "".join(
        "<tr>"
        f"<td>{_esc(a.get('title'))}</td>"
        f"<td>{_esc(a.get('status'))}</td>"
        f"<td>{_esc(a.get('created_at'))}</td>"
        f"<td>{_esc(a.get('decided_at'))}</td>"
        "</tr>"
        for a in (report.get("approvals") or [])
    ) or '<tr><td colspan="4" class="empty">No approvals in this period.</td></tr>'

    audit_rows = "".join(
        "<tr>"
        f"<td>{_esc(a.get('action'))}</td>"
        f"<td>{_esc(a.get('actor_type'))}</td>"
        f"<td>{_esc(a.get('summary'))}</td>"
        f"<td>{_esc(a.get('created_at'))}</td>"
        "</tr>"
        for a in (report.get("audit_highlights") or [])
    ) or '<tr><td colspan="4" class="empty">No security or budget highlights in this period.</td></tr>'

    return (
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">"
        "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
        "<title>Mission Control Operator Report</title>"
        "<style>"
        "body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;background:#ffffff;color:#111827;margin:24px;line-height:1.45;}"
        "h1{font-size:22px;margin:0 0 6px;}h2{font-size:16px;margin:24px 0 8px;}"
        ".meta{color:#4b5563;font-size:13px;margin:2px 0 14px;}"
        "table{border-collapse:collapse;width:100%;font-size:12px;margin-bottom:8px;}"
        "th,td{border:1px solid #d1d5db;padding:6px 8px;text-align:left;vertical-align:top;word-break:break-word;}"
        "th{background:#f3f4f6;font-weight:600;}tbody th{width:220px;background:#f9fafb;}"
        ".empty{color:#6b7280;font-style:italic;}.footer{margin-top:28px;font-size:11px;color:#6b7280;border-top:1px solid #e5e7eb;padding-top:10px;}"
        "@media print{body{margin:10mm;}h2{break-after:avoid;}tr{break-inside:avoid;}}"
        "</style></head><body>"
        "<h1>Mission Control Operator Report</h1>"
        f"<p class=\"meta\">Scope: <strong>{_esc(report.get('project_name'))}</strong> &middot; "
        f"Period: last {_esc(report.get('period_days'))} days (since {_esc(report.get('since'))})</p>"
        f"<p class=\"meta\">Generated at: {_esc(report.get('generated_at'))}</p>"
        f"<h2>Summary KPIs</h2><table><tbody>{kpi_rows}</tbody></table>"
        f"<h2>Cost by project</h2><table><thead><tr><th>Project</th><th>Cost (USD)</th><th>Tokens</th></tr></thead><tbody>{cost_rows}</tbody></table>"
        f"<h2>Completion receipts</h2><table><thead><tr><th>Task</th><th>Cost (USD)</th><th>Tokens</th><th>Reviewer</th><th>Summary</th><th>Completed</th></tr></thead><tbody>{receipt_rows}</tbody></table>"
        f"<h2>Approvals</h2><table><thead><tr><th>Title</th><th>Status</th><th>Created</th><th>Decided</th></tr></thead><tbody>{approval_rows}</tbody></table>"
        f"<h2>Audit highlights</h2><table><thead><tr><th>Action</th><th>Actor</th><th>Summary</th><th>Timestamp</th></tr></thead><tbody>{audit_rows}</tbody></table>"
        "<p class=\"footer\">Generated by Open Source Mission Control — no auto-merges or secret values included</p>"
        "</body></html>"
    )


def _csv_safe(cell: Any) -> str:
    if cell is None:
        return ""
    text = str(cell)
    if text.lstrip(" \t\r\n").startswith(("=", "+", "-", "@")):
        return "'" + text
    return text


def render_report_csv(report: dict) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "section",
            "id",
            "task_or_title",
            "status_or_source",
            "cost_usd",
            "tokens_in",
            "tokens_out",
            "timestamp",
        ]
    )
    for r in report.get("receipts") or []:
        writer.writerow(
            [
                _csv_safe("receipt"),
                _csv_safe(r.get("receipt_id")),
                _csv_safe(r.get("task_title")),
                _csv_safe(r.get("reviewer_type")),
                _csv_safe(r.get("cost_usd")),
                _csv_safe(r.get("tokens_in")),
                _csv_safe(r.get("tokens_out")),
                _csv_safe(r.get("created_at")),
            ]
        )
    for p in report.get("cost_by_project") or []:
        writer.writerow(
            [
                _csv_safe("project_cost"),
                _csv_safe(p.get("project_id")),
                _csv_safe(p.get("project_name")),
                _csv_safe("window_cost"),
                _csv_safe(p.get("cost_usd")),
                "",
                _csv_safe(p.get("tokens")),
                _csv_safe(report.get("generated_at")),
            ]
        )
    for a in report.get("approvals") or []:
        writer.writerow(
            [
                _csv_safe("approval"),
                _csv_safe(a.get("id")),
                _csv_safe(a.get("title")),
                _csv_safe(a.get("status")),
                "",
                "",
                "",
                _csv_safe(a.get("created_at")),
            ]
        )
    return buf.getvalue()
