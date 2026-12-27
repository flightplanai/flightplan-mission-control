"""Pure rule evaluation, condition registry, URL validation and webhook delivery."""

from __future__ import annotations

import ipaddress
import math
import re
import socket
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import models
from .models import utcnow
from .serializers import effective_agent_status

OPERATORS = ("gt", "gte", "lt", "lte", "eq")
OPERATOR_SYMBOLS = {"gt": ">", "gte": ">=", "lt": "<", "lte": "<=", "eq": "="}
LINK_LOCAL_METADATA_ERROR = "Link-local/metadata URLs are not allowed"

CONDITIONS: Dict[str, Dict[str, Any]] = {
    "agent_offline_count": {
        "key": "agent_offline_count",
        "label": "Offline agents",
        "unit": "agents",
        "default_operator": "gte",
        "default_threshold": 1.0,
        "needs_agent": False,
        "fields_help": "Counts non-disabled agents whose computed liveness is offline or never_connected. Optional target agent narrows the scope.",
    },
    "stale_agent_count": {
        "key": "stale_agent_count",
        "label": "Stale agents",
        "unit": "agents",
        "default_operator": "gte",
        "default_threshold": 1.0,
        "needs_agent": False,
        "fields_help": "Counts non-disabled agents whose last seen timestamp is 5 to 60 minutes old (liveness stale).",
    },
    "directive_pending_count": {
        "key": "directive_pending_count",
        "label": "Pending directives",
        "unit": "directives",
        "default_operator": "gte",
        "default_threshold": 3.0,
        "needs_agent": False,
        "fields_help": "Counts directives still in status pending. Optional target agent filters directives addressed to that agent.",
    },
    "directive_oldest_wait_minutes": {
        "key": "directive_oldest_wait_minutes",
        "label": "Oldest pending directive wait",
        "unit": "minutes",
        "default_operator": "gt",
        "default_threshold": 15.0,
        "needs_agent": False,
        "fields_help": "Minutes since the oldest pending directive was created (0 when there are no pending directives).",
    },
    "task_stuck_count": {
        "key": "task_stuck_count",
        "label": "Stuck in-progress tasks",
        "unit": "tasks",
        "default_operator": "gte",
        "default_threshold": 1.0,
        "needs_agent": False,
        "fields_help": "Counts in_progress tasks idle for more than 2 hours; threshold compares that stuck-task count.",
    },
    "approval_pending_count": {
        "key": "approval_pending_count",
        "label": "Pending approvals",
        "unit": "approvals",
        "default_operator": "gte",
        "default_threshold": 3.0,
        "needs_agent": False,
        "fields_help": "Total approvals currently in status pending.",
    },
    "approval_oldest_wait_hours": {
        "key": "approval_oldest_wait_hours",
        "label": "Oldest pending approval wait",
        "unit": "hours",
        "default_operator": "gt",
        "default_threshold": 4.0,
        "needs_agent": False,
        "fields_help": "Hours since the oldest pending approval was requested (0 when there are no pending approvals).",
    },
    "unassigned_queued_tasks": {
        "key": "unassigned_queued_tasks",
        "label": "Unassigned queued tasks",
        "unit": "tasks",
        "default_operator": "gt",
        "default_threshold": 5.0,
        "needs_agent": False,
        "fields_help": "Counts tasks in status queued with no assignee_agent_id.",
    },
}


def validate_webhook_url(value: Optional[str]) -> str:
    """Validate a webhook URL for local-first use while blocking credential smuggling and metadata SSRF."""

    if value is None:
        return ""
    cleaned = value.strip()
    if not cleaned:
        return ""
    if len(cleaned) > 1000:
        raise ValueError("Webhook URL must be 1000 characters or fewer")
    if any(ord(ch) < 32 or ch.isspace() for ch in cleaned):
        raise ValueError("Webhook URL must not contain whitespace or control characters")
    try:
        parsed = urlparse(cleaned)
        # Accessing port/hostname validates malformed ports and bracketed IPv6.
        _ = parsed.port
        hostname = parsed.hostname
    except ValueError as exc:
        raise ValueError("Webhook URL is not a valid URL") from exc

    if (parsed.scheme or "").lower() not in ("http", "https"):
        raise ValueError("Webhook URL scheme must be http or https")
    if "@" in parsed.netloc:
        raise ValueError("Webhook URL must not include userinfo credentials")
    if parsed.fragment or "#" in cleaned:
        raise ValueError("Webhook URL must not include a fragment")
    if not hostname:
        raise ValueError("Webhook URL must include a hostname")

    normalized_host = hostname.rstrip(".").lower()
    if normalized_host == "metadata.google.internal" or normalized_host.endswith(
        ".metadata.google.internal"
    ):
        raise ValueError(LINK_LOCAL_METADATA_ERROR)

    def _check_ip(addr: ipaddress._BaseAddress) -> None:
        candidates = [addr]
        if isinstance(addr, ipaddress.IPv6Address):
            if addr.ipv4_mapped is not None:
                candidates.append(addr.ipv4_mapped)
            if addr in ipaddress.ip_network("64:ff9b::/96"):
                candidates.append(ipaddress.IPv4Address(int(addr) & 0xFFFFFFFF))
            # IPv4-compatible / unusual low-32-bit embeddings
            if int(addr) >> 32 == 0 and str(addr) not in ("::", "::1"):
                candidates.append(ipaddress.IPv4Address(int(addr) & 0xFFFFFFFF))
        for cand in candidates:
            if cand.is_link_local or cand.is_unspecified or cand.is_multicast:
                raise ValueError(LINK_LOCAL_METADATA_ERROR)
            if cand in ipaddress.ip_network("169.254.0.0/16") or str(cand) == "fd00:ec2::254":
                raise ValueError(LINK_LOCAL_METADATA_ERROR)

    is_ip_literal = True
    try:
        ip = ipaddress.ip_address(normalized_host)
    except ValueError:
        is_ip_literal = False
        ip = None

    if is_ip_literal and ip is not None:
        _check_ip(ip)
    else:
        # Reject non-canonical numeric hostnames like decimal 2852039166 or hex 0xa9fea9fe
        # that OS resolvers convert to 169.254.169.254.
        if re.fullmatch(r"(?:0[xX][0-9a-fA-F]+|[0-9]+)(?:\.(?:0[xX][0-9a-fA-F]+|[0-9]+))*", normalized_host):
            raise ValueError(LINK_LOCAL_METADATA_ERROR)
        # Resolve hostname and block any link-local/metadata destination (e.g. 169.254.169.254.nip.io).
        try:
            infos = socket.getaddrinfo(normalized_host, None, proto=socket.IPPROTO_TCP)
        except (socket.gaierror, UnicodeError):
            infos = []
        for info in infos or []:
            try:
                resolved_ip = ipaddress.ip_address(info[4][0])
            except ValueError:
                continue
            _check_ip(resolved_ip)

    return cleaned


def validate_condition_key(condition: str) -> str:
    if condition not in CONDITIONS:
        raise ValueError(f"Unknown alert condition: {condition!r}")
    return condition


def validate_operator(operator: str) -> str:
    if operator not in OPERATORS:
        raise ValueError(f"Operator must be one of {', '.join(OPERATORS)}")
    return operator


def validate_threshold(value: float) -> float:
    number = float(value)
    if not math.isfinite(number):
        raise ValueError("Threshold must be a finite number")
    if number < 0:
        raise ValueError("Threshold must be non-negative")
    return number


def compare_values(observed: float, operator: str, threshold: float) -> bool:
    if operator == "gt":
        return observed > threshold
    if operator == "gte":
        return observed >= threshold
    if operator == "lt":
        return observed < threshold
    if operator == "lte":
        return observed <= threshold
    if operator == "eq":
        return observed == threshold
    raise ValueError(f"Unsupported operator: {operator}")


def _as_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _fmt_number(value: float) -> str:
    if abs(value - round(value)) < 1e-9:
        return str(int(round(value)))
    return f"{value:.2f}".rstrip("0").rstrip(".")


def build_explanation(
    condition: str, operator: str, threshold: float, observed: float, matched: bool
) -> str:
    symbol = OPERATOR_SYMBOLS.get(operator, operator)
    outcome = "condition would fire" if matched else "condition would not fire"
    obs_text = _fmt_number(observed)
    thr_text = _fmt_number(threshold)
    if condition in ("directive_oldest_wait_minutes", "approval_oldest_wait_hours"):
        unit = CONDITIONS[condition]["unit"]
        label = CONDITIONS[condition]["label"].lower()
        return f"Observed {obs_text} {unit} for {label} ({symbol} threshold {thr_text}); {outcome}."
    nouns = {
        "agent_offline_count": "offline or never-connected agents",
        "stale_agent_count": "stale agents",
        "directive_pending_count": "pending directives",
        "task_stuck_count": "stuck tasks",
        "approval_pending_count": "pending approvals",
        "unassigned_queued_tasks": "unassigned queued tasks",
    }
    noun = nouns.get(condition, "matching items")
    return f"Observed {obs_text} {noun} {symbol} threshold {thr_text}; {outcome}."


@dataclass(frozen=True)
class EvaluationOutcome:
    observed_value: float
    matched: bool
    matched_count: int
    items: List[Dict[str, str]]
    explanation: str


def compute_condition(
    db: Session,
    condition: str,
    operator: str,
    threshold: float,
    target_agent_id: Optional[str] = None,
    now: Optional[datetime] = None,
) -> Tuple[float, List[Dict[str, str]]]:
    """Return (observed metric, all matching entity summaries ordered by relevance)."""

    now = now or utcnow()
    threshold = validate_threshold(threshold)

    if condition in ("agent_offline_count", "stale_agent_count"):
        agents = list(db.scalars(select(models.Agent).order_by(models.Agent.name, models.Agent.id)).all())
        if target_agent_id:
            agents = [a for a in agents if a.id == target_agent_id]
        rows = []
        for agent in agents:
            if agent.status == "disabled":
                continue
            status = effective_agent_status(agent, now)
            if condition == "agent_offline_count" and status in ("offline", "never_connected"):
                rows.append({"id": agent.id, "label": agent.name[:200], "detail": f"Status: {status}"})
            elif condition == "stale_agent_count" and status == "stale":
                rows.append({"id": agent.id, "label": agent.name[:200], "detail": "Status: stale"})
        return float(len(rows)), rows

    if condition in ("directive_pending_count", "directive_oldest_wait_minutes"):
        stmt = select(models.Directive).where(models.Directive.status == "pending")
        if target_agent_id:
            stmt = stmt.where(models.Directive.agent_id == target_agent_id)
        directives = list(db.scalars(stmt).all())
        directives.sort(key=lambda d: (_as_utc(d.created_at) or now, d.id))
        agent_ids = {d.agent_id for d in directives}
        names = {
            a.id: a.name
            for a in db.scalars(select(models.Agent).where(models.Agent.id.in_(agent_ids))).all()
        } if agent_ids else {}
        rows = []
        for directive in directives:
            created = _as_utc(directive.created_at) or now
            waited_min = max(0.0, (now - created).total_seconds() / 60.0)
            rows.append(
                {
                    "id": directive.id,
                    "label": f"Directive for {names.get(directive.agent_id, 'agent')}"[:200],
                    "detail": f"Pending · waiting {waited_min:.1f} min",
                }
            )
        if condition == "directive_pending_count":
            return float(len(directives)), rows
        oldest_min = max(0.0, (now - _as_utc(directives[0].created_at)).total_seconds() / 60.0) if directives else 0.0
        return oldest_min, rows

    if condition == "task_stuck_count":
        stmt = select(models.Task).where(models.Task.status == "in_progress")
        if target_agent_id:
            stmt = stmt.where(models.Task.assignee_agent_id == target_agent_id)
        tasks = list(db.scalars(stmt).all())
        cutoff = now - timedelta(hours=2.0)  # fixed 2h idle cutoff; threshold is the stuck-count comparison
        stuck = []
        for task in tasks:
            updated = _as_utc(task.updated_at) or now
            if updated < cutoff:
                stuck.append((updated, task))
        stuck.sort(key=lambda pair: (pair[0], pair[1].id))
        rows = []
        for updated, task in stuck:
            idle_h = max(0.0, (now - updated).total_seconds() / 3600.0)
            rows.append(
                {
                    "id": task.id,
                    "label": task.title[:200],
                    "detail": f"In progress · idle {idle_h:.1f}h",
                }
            )
        return float(len(rows)), rows

    if condition in ("approval_pending_count", "approval_oldest_wait_hours"):
        approvals = list(
            db.scalars(
                select(models.Approval)
                .where(models.Approval.status == "pending")
                .order_by(models.Approval.created_at.asc(), models.Approval.id.asc())
            ).all()
        )
        rows = []
        for approval in approvals:
            created = _as_utc(approval.created_at) or now
            waited_h = max(0.0, (now - created).total_seconds() / 3600.0)
            rows.append(
                {
                    "id": approval.id,
                    "label": approval.title[:200],
                    "detail": f"Pending · waiting {waited_h:.1f}h",
                }
            )
        if condition == "approval_pending_count":
            return float(len(approvals)), rows
        oldest_h = max(0.0, (now - _as_utc(approvals[0].created_at)).total_seconds() / 3600.0) if approvals else 0.0
        return oldest_h, rows

    if condition == "unassigned_queued_tasks":
        tasks = list(
            db.scalars(
                select(models.Task)
                .where(models.Task.status == "queued", models.Task.assignee_agent_id.is_(None))
                .order_by(models.Task.created_at.asc(), models.Task.id.asc())
            ).all()
        )
        rows = [
            {"id": t.id, "label": t.title[:200], "detail": "Queued · unassigned"} for t in tasks
        ]
        return float(len(rows)), rows

    raise ValueError(f"Unknown alert condition: {condition}")


def evaluate_rule_condition(
    db: Session,
    *,
    condition: str,
    operator: str,
    threshold: float,
    target_agent_id: Optional[str] = None,
) -> EvaluationOutcome:
    now = utcnow()
    observed, rows = compute_condition(db, condition, operator, threshold, target_agent_id, now)
    matched = compare_values(observed, operator, threshold)
    return EvaluationOutcome(
        observed_value=observed,
        matched=matched,
        matched_count=len(rows),
        items=[dict(item) for item in rows[:25]],
        explanation=build_explanation(condition, operator, threshold, observed, matched),
    )


@dataclass(frozen=True)
class WebhookResult:
    ok: bool
    http_status: Optional[int]
    error: Optional[str]


def post_webhook(url: str, payload: Dict[str, Any], timeout: float = 5.0) -> WebhookResult:
    """POST compact JSON without following redirects; never leak URL query strings in errors."""

    try:
        response = httpx.post(
            url,
            json=payload,
            timeout=timeout,
            follow_redirects=False,
        )
    except Exception as exc:  # noqa: BLE001 - delivery failures become failed rows, never 500s
        return WebhookResult(ok=False, http_status=None, error=type(exc).__name__[:300])
    status_code = int(response.status_code)
    if 200 <= status_code < 300:
        return WebhookResult(ok=True, http_status=status_code, error=None)
    return WebhookResult(ok=False, http_status=status_code, error=f"HTTP {status_code}")


def format_delivery_summary(rule: models.AlertRule, observed: float, matched_count: int) -> str:
    symbol = OPERATOR_SYMBOLS.get(rule.operator, rule.operator)
    spec = CONDITIONS.get(rule.condition, {})
    label = spec.get("label", rule.condition)
    summary = (
        f"{rule.name}: {label} observed {_fmt_number(observed)} "
        f"{symbol} {_fmt_number(rule.threshold)} ({matched_count} matched)"
    )
    return summary[:500]
