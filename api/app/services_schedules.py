"""Cron math, task materialization, background scheduler and standup helpers (W14)."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from . import events, models, services
from .audit import record_audit
from .database import SessionLocal
from .deps import Principal
from .models import utcnow
from .models_governance import RefusalEvent
from .models_run_events import TaskRunEvent
from .models_schedules import Schedule
from .serializers import effective_agent_status

logger = logging.getLogger(__name__)

_INT_RE = re.compile(r"^[0-9]+$")
_FIELD_SPECS = (
    ("minute", 0, 59),
    ("hour", 0, 23),
    ("dom", 1, 31),
    ("month", 1, 12),
    ("dow", 0, 7),
)
STANDUP_DEFAULT_BASE_URL = "https://flightplan.ai/v1"
STANDUP_DEFAULT_MODEL = "TEE/deepseek-v4.1-flash"


def _zoneinfo(tz_name: str) -> ZoneInfo:
    if not isinstance(tz_name, str) or not tz_name.strip():
        raise ValueError("timezone must be a non-empty string")
    try:
        return ZoneInfo(tz_name.strip())
    except (ZoneInfoNotFoundError, ValueError, TypeError) as exc:
        raise ValueError(f"Invalid timezone '{tz_name}'") from exc


def _as_aware_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def as_utc_iso(value: datetime) -> str:
    return _as_aware_utc(value).isoformat()


def _checked_int(text: str, lo: int, hi: int, field_name: str) -> int:
    if not _INT_RE.fullmatch(text):
        raise ValueError(f"Invalid value '{text}' in {field_name} field")
    num = int(text)
    if num < lo or num > hi:
        raise ValueError(f"Value {num} out of range {lo}-{hi} in {field_name} field")
    return num


def _parse_range(base: str, lo: int, hi: int, field_name: str) -> Tuple[int, int]:
    pieces = base.split("-")
    if len(pieces) != 2:
        raise ValueError(f"Invalid range '{base}' in {field_name} field")
    start = _checked_int(pieces[0], lo, hi, field_name)
    end = _checked_int(pieces[1], lo, hi, field_name)
    if start > end:
        raise ValueError(f"Range start exceeds end '{base}' in {field_name} field")
    return start, end


def _parse_cron_field(field: str, lo: int, hi: int, field_name: str) -> Tuple[set[int], bool]:
    if not isinstance(field, str) or not field:
        raise ValueError(f"{field_name} field must not be empty")
    is_wildcard = field == "*"
    values: set[int] = set()
    for part in field.split(","):
        if not part:
            raise ValueError(f"Empty list entry in {field_name} field")
        if "/" in part:
            pieces = part.split("/")
            if len(pieces) != 2 or not pieces[0] or not pieces[1]:
                raise ValueError(f"Invalid step syntax '{part}' in {field_name} field")
            base, step_text = pieces
            step = _checked_int(step_text, 1, 1000000, field_name)
            if base == "*":
                start, end = lo, hi
            elif "-" in base:
                start, end = _parse_range(base, lo, hi, field_name)
            else:
                raise ValueError(f"Step base must be '*' or a range in {field_name}: '{part}'")
        elif part == "*":
            start, end, step = lo, hi, 1
        elif "-" in part:
            start, end = _parse_range(part, lo, hi, field_name)
            step = 1
        else:
            start = end = _checked_int(part, lo, hi, field_name)
            step = 1

        for value in range(start, end + 1, step):
            values.add(value % 7 if field_name == "dow" else value)

    if not values:
        raise ValueError(f"{field_name} field produced no matching values")
    return values, is_wildcard


def next_cron_run(cron_expr: str, after: datetime, tz_name: str = "UTC") -> datetime:
    """Return the next 5-field cron occurrence strictly after ``after`` in naive UTC.

    Supports ``*``, ``*/n``, integers, ranges, comma lists and step ranges.
    Standard day matching applies: when both DOM and DOW are restricted, either
    may match; otherwise only the restricted field constrains the day.
    """
    if not isinstance(cron_expr, str) or not cron_expr.strip():
        raise ValueError("cron_expr must not be empty")
    parts = cron_expr.split()
    if len(parts) != 5:
        raise ValueError("cron_expr must contain exactly 5 fields (minute hour dom month dow)")
    tz = _zoneinfo(tz_name)
    if not isinstance(after, datetime):
        raise ValueError("after must be a datetime")

    after_utc_naive = _as_aware_utc(after).replace(tzinfo=None)
    local_after = _as_aware_utc(after).astimezone(tz)
    local_after_wall = local_after.replace(tzinfo=None)

    minutes, _ = _parse_cron_field(parts[0], 0, 59, "minute")
    hours, _ = _parse_cron_field(parts[1], 0, 23, "hour")
    doms, dom_star = _parse_cron_field(parts[2], 1, 31, "dom")
    months, _ = _parse_cron_field(parts[3], 1, 12, "month")
    dows, dow_star = _parse_cron_field(parts[4], 0, 7, "dow")

    sorted_hours = sorted(hours)
    sorted_minutes = sorted(minutes)
    start_date = local_after.date()
    max_days = 366 * 5 + 1

    for offset in range(max_days):
        day = start_date + timedelta(days=offset)
        if day.month not in months:
            continue
        dom_match = day.day in doms
        dow_match = ((day.weekday() + 1) % 7) in dows
        if dom_star and dow_star:
            day_ok = True
        elif dom_star:
            day_ok = dow_match
        elif dow_star:
            day_ok = dom_match
        else:
            day_ok = dom_match or dow_match
        if not day_ok:
            continue

        for hour in sorted_hours:
            for minute in sorted_minutes:
                naive_local = datetime(day.year, day.month, day.day, hour, minute)
                if offset == 0 and naive_local <= local_after_wall:
                    continue
                candidate_utc = naive_local.replace(tzinfo=tz).astimezone(timezone.utc)
                candidate_utc_naive = candidate_utc.replace(tzinfo=None)
                if candidate_utc_naive <= after_utc_naive:
                    continue
                # Reject nonexistent local wall times inside a spring-forward DST gap.
                if candidate_utc.astimezone(tz).replace(tzinfo=None) != naive_local:
                    continue
                return candidate_utc_naive

    raise ValueError("No matching cron run found within 5 years")


def next_run_for(
    cron_expr: Optional[str],
    interval_minutes: Optional[int],
    after: Optional[datetime] = None,
    tz_name: str = "UTC",
) -> datetime:
    """Compute the next run for either a cron expression or interval schedule."""
    if cron_expr is not None and interval_minutes is not None:
        raise ValueError("Provide either cron_expr or interval_minutes, not both")
    if interval_minutes is not None:
        if (
            isinstance(interval_minutes, bool)
            or not isinstance(interval_minutes, int)
            or interval_minutes < 1
            or interval_minutes > 10080
        ):
            raise ValueError("interval_minutes must be an integer between 1 and 10080")
        base = after if after is not None else utcnow()
        return base + timedelta(minutes=interval_minutes)
    if cron_expr is None or not str(cron_expr).strip():
        raise ValueError("Either cron_expr or interval_minutes is required")
    return next_cron_run(cron_expr, after if after is not None else utcnow(), tz_name)


def compute_next_run(
    cron_expr: Optional[str],
    interval_minutes: Optional[int],
    after: Optional[datetime] = None,
    tz_name: str = "UTC",
) -> datetime:
    """Validated next run normalized to timezone-aware UTC for DB storage."""
    _zoneinfo(tz_name)
    return _as_aware_utc(next_run_for(cron_expr, interval_minutes, after=after, tz_name=tz_name))


def _assignee_for_schedule(db: Session, schedule: Schedule) -> Optional[str]:
    agent_id = schedule.assignee_agent_id
    if not agent_id:
        return None
    agent = db.get(models.Agent, agent_id)
    if agent is None:
        return None
    membership = db.scalar(
        select(models.project_agents.c.project_id).where(
            models.project_agents.c.agent_id == agent_id,
            models.project_agents.c.project_id == schedule.project_id,
        )
    )
    return agent_id if membership is not None else None


def materialize_schedule_task(
    db: Session, schedule: Schedule, now: Optional[datetime] = None
) -> models.Task:
    """Create and flush a queued Task for a schedule without committing."""
    timestamp = now if now is not None else utcnow()
    task = models.Task(
        project_id=schedule.project_id,
        title=f"[Scheduled] {schedule.name}"[:300],
        description=schedule.prompt or schedule.name,
        status="queued",
        priority=schedule.priority or "normal",
        schedule_id=schedule.id,
        assignee_agent_id=_assignee_for_schedule(db, schedule),
        created_by="schedule:" + schedule.id,
        created_at=timestamp,
        updated_at=timestamp,
    )
    db.add(task)
    db.flush()
    schedule.last_task_id = task.id
    return task


async def _scheduler_loop() -> None:
    try:
        await asyncio.sleep(15)
        while True:
            try:
                await asyncio.to_thread(_scheduler_tick)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Schedule scheduler tick failed")
            await asyncio.sleep(15)
    except asyncio.CancelledError:
        return


def start_background_loop(app: Any) -> Optional[asyncio.Task]:
    enabled = os.environ.get("FMC_SCHEDULER_ENABLED", "true").strip().lower()
    if enabled in ("0", "false", "no"):
        return None
    try:
        return asyncio.create_task(_scheduler_loop())
    except RuntimeError:
        # No running event loop (e.g. synchronous test harness) — never crash startup.
        return None


def stop_background_loop(task: Optional[asyncio.Task]) -> None:
    if task is not None:
        task.cancel()


def _scheduler_tick(now: Optional[datetime] = None) -> int:
    now_utc = _as_aware_utc(now if now is not None else utcnow())
    fired = 0
    db = SessionLocal()
    try:
        rows = list(
            db.scalars(
                select(Schedule)
                .where(
                    Schedule.enabled.is_(True),
                    Schedule.next_run_at.isnot(None),
                    Schedule.next_run_at <= now_utc,
                )
                .order_by(Schedule.next_run_at.asc(), Schedule.id.asc())
            ).all()
        )
        for row in rows:
            schedule_id = row.id
            try:
                nxt = next_run_for(
                    row.cron_expr,
                    row.interval_minutes,
                    after=now_utc,
                    tz_name=row.timezone or "UTC",
                )
                nxt_aware = _as_aware_utc(nxt)
                hops = 0
                while nxt_aware <= now_utc and hops < 1000:
                    nxt = next_run_for(
                        row.cron_expr,
                        row.interval_minutes,
                        after=nxt_aware,
                        tz_name=row.timezone or "UTC",
                    )
                    nxt_aware = _as_aware_utc(nxt)
                    hops += 1

                result = db.execute(
                    update(Schedule.__table__)
                    .where(
                        Schedule.id == schedule_id,
                        Schedule.enabled.is_(True),
                        Schedule.next_run_at <= now_utc,
                    )
                    .values(next_run_at=nxt_aware, last_run_at=now_utc)
                    .execution_options(synchronize_session=False)
                )
                if result.rowcount != 1:
                    db.rollback()
                    continue

                task = materialize_schedule_task(db, row, now=now_utc)
                record_audit(
                    db,
                    actor_type="system",
                    actor_id="scheduler",
                    action="schedule.fired",
                    target_type="schedule",
                    target_id=schedule_id,
                    summary=f"Schedule '{row.name}' fired task '{task.title}'",
                    metadata={"project_id": row.project_id, "task_id": task.id},
                )
                db.commit()
                db.refresh(row)
                fired += 1
                try:
                    events.emit_task_updated(task)
                except Exception:
                    logger.debug("schedule task SSE emit failed", exc_info=True)
            except Exception:
                db.rollback()
                logger.warning("Failed to materialize due schedule %s", schedule_id, exc_info=True)
    finally:
        db.close()
    return fired


# ---------------------------------------------------------------------------
# Standup digest + briefing
# ---------------------------------------------------------------------------


def _task_digest_item(task: models.Task) -> Dict[str, Any]:
    summary = task.result or task.description or ""
    return {
        "task_id": task.id,
        "title": task.title,
        "status": task.status,
        "agent_id": task.assignee_agent_id,
        "summary": summary[:500] if summary else "",
        "updated_at": as_utc_iso(task.updated_at) if task.updated_at else None,
    }


def build_standup_digest(
    db: Session, principal: Principal, project_id: Optional[str] = None
) -> Dict[str, Any]:
    now = utcnow()
    cutoff = now - timedelta(hours=24)

    if project_id:
        services.get_project_for_principal(db, principal, project_id)

    visible_project_ids = list(
        db.scalars(select(models.Project.id).where(services.project_visibility(principal))).all()
    )
    if project_id:
        scoped_project_ids = [project_id] if project_id in set(visible_project_ids) else []
    else:
        scoped_project_ids = visible_project_ids

    project_scope = models.Task.project_id.in_(scoped_project_ids)
    window_conditions = [project_scope, models.Task.updated_at >= cutoff, services.task_visibility(principal)]
    window_counts_rows = db.execute(
        select(models.Task.status, func.count())
        .where(*window_conditions)
        .group_by(models.Task.status)
    ).all()
    window_by_status = {status: int(count) for status, count in window_counts_rows}

    open_conditions = [
        project_scope,
        models.Task.status.in_(("queued", "in_progress", "review", "blocked")),
        services.task_visibility(principal),
    ]
    open_counts_rows = db.execute(
        select(models.Task.status, func.count())
        .where(*open_conditions)
        .group_by(models.Task.status)
    ).all()
    open_by_status = {status: int(count) for status, count in open_counts_rows}

    completed = window_by_status.get("done", 0)
    failed_recent = window_by_status.get("failed", 0)
    statuses = {
        status: int(window_by_status.get(status, 0))
        for status in ("done", "failed", "review", "in_progress", "blocked", "queued", "cancelled")
    }

    approval_conditions = [
        models.Approval.status == "pending",
        services.approval_visibility(principal),
    ]
    if project_id:
        approval_conditions.append(models.Approval.project_id == project_id)
    pending_approvals = (
        db.scalar(select(func.count()).select_from(models.Approval).where(*approval_conditions)) or 0
    )

    refusal_conditions = [RefusalEvent.created_at >= cutoff]
    if principal.kind == "agent":
        visible_agent_ids = list(
            db.scalars(select(models.Agent.id).where(services.agent_visibility(principal))).all()
        )
        refusal_conditions.append(
            (RefusalEvent.agent_id.in_(visible_agent_ids)) | (RefusalEvent.actor_id == principal.id)
        )
    refusals_24h = (
        db.scalar(select(func.count()).select_from(RefusalEvent).where(*refusal_conditions)) or 0
    )

    event_conditions = [TaskRunEvent.created_at >= cutoff]
    if project_id:
        event_conditions.append(TaskRunEvent.project_id == project_id)
    else:
        event_conditions.append(TaskRunEvent.project_id.in_(scoped_project_ids))
    tokens_in_raw, tokens_out_raw, cost_raw = db.execute(
        select(
            func.coalesce(func.sum(TaskRunEvent.tokens_in), 0),
            func.coalesce(func.sum(TaskRunEvent.tokens_out), 0),
            func.coalesce(func.sum(TaskRunEvent.cost_usd), 0.0),
        ).where(*event_conditions)
    ).one()

    agent_conditions = [services.agent_visibility(principal)]
    if project_id:
        agent_conditions.append(
            models.Agent.projects.any(models.Project.id == project_id)
        )
    agents = list(db.scalars(select(models.Agent).where(*agent_conditions)).all())
    agents_online = sum(1 for agent in agents if effective_agent_status(agent, now=now) == "online")

    task_vis = services.task_visibility(principal)
    highlight_rows = list(
        db.scalars(
            select(models.Task)
            .where(project_scope, models.Task.status == "done", task_vis)
            .order_by(models.Task.updated_at.desc(), models.Task.id.desc())
            .limit(8)
        ).all()
    )
    blocker_rows = list(
        db.scalars(
            select(models.Task)
            .where(project_scope, models.Task.status.in_(("blocked", "failed")), task_vis)
            .order_by(models.Task.updated_at.desc(), models.Task.id.desc())
            .limit(8)
        ).all()
    )

    return {
        "project_id": project_id,
        "window_hours": 24,
        "window_start": cutoff.isoformat(),
        "generated_at": now.isoformat(),
        "completed": completed,
        "completed_24h": completed,
        "failed": failed_recent,
        "failed_24h": failed_recent,
        "review": open_by_status.get("review", 0),
        "in_progress": open_by_status.get("in_progress", 0),
        "blocked": open_by_status.get("blocked", 0),
        "queued": open_by_status.get("queued", 0),
        "open_tasks": sum(open_by_status.values()),
        "statuses": statuses,
        "pending_approvals": int(pending_approvals),
        "refusals_24h": int(refusals_24h),
        "tokens_in": int(tokens_in_raw or 0),
        "tokens_out": int(tokens_out_raw or 0),
        "cost_usd": float(cost_raw or 0.0),
        "agents_total": len(agents),
        "agents_online": agents_online,
        "highlights": [_task_digest_item(t) for t in highlight_rows],
        "blockers": [_task_digest_item(t) for t in blocker_rows],
    }


def build_template_briefing(digest: Dict[str, Any], language: str = "English") -> str:
    highlights: List[Dict[str, Any]] = digest.get("highlights") or []
    blockers: List[Dict[str, Any]] = digest.get("blockers") or []
    lines = [
        f"# Standup briefing ({language})",
        "",
        (
            f"In the last 24 hours, {digest.get('completed', 0)} tasks were completed and "
            f"{digest.get('failed_24h', digest.get('failed', 0))} failed. Currently "
            f"{digest.get('open_tasks', 0)} tasks are open ({digest.get('in_progress', 0)} in progress, "
            f"{digest.get('queued', 0)} queued, {digest.get('review', 0)} in review, "
            f"{digest.get('blocked', 0)} blocked)."
        ),
        "",
        "## Completions",
    ]
    if highlights:
        for item in highlights:
            lines.append(f"- {item['title']} — {item.get('summary') or 'completed'}")
    else:
        lines.append("- No completed tasks recorded.")

    lines.extend(["", "## Blockers"])
    if blockers:
        for item in blockers:
            lines.append(f"- [{item['status']}] {item['title']} — {item.get('summary') or 'no notes'}")
    else:
        lines.append("- No blocked or failed tasks currently open.")

    lines.extend(
        [
            "",
            "## Approvals, policy and cost",
            f"- Pending approvals: {digest.get('pending_approvals', 0)}",
            f"- Refusals (24h): {digest.get('refusals_24h', 0)}",
            (
                f"- Model usage (24h): {digest.get('tokens_in', 0)} input tokens, "
                f"{digest.get('tokens_out', 0)} output tokens, "
                f"estimated cost ${float(digest.get('cost_usd', 0.0)):.4f}"
            ),
            f"- Agents online: {digest.get('agents_online', 0)} of {digest.get('agents_total', 0)}",
        ]
    )
    return "\n".join(lines)


def generate_standup_briefing(
    digest: Dict[str, Any], language: str = "English"
) -> Tuple[str, str]:
    """Return ``(briefing_markdown, mode)`` using the model if configured, else template."""
    template = build_template_briefing(digest, language=language)
    api_key = os.environ.get("FMC_STANDUP_API_KEY") or os.environ.get("FMC_MODEL_API_KEY")
    if not api_key or not api_key.strip():
        return template, "template"

    base = (
        os.environ.get("FMC_STANDUP_BASE_URL")
        or os.environ.get("FMC_MODEL_BASE_URL")
        or STANDUP_DEFAULT_BASE_URL
    ).rstrip("/")
    model_id = (
        os.environ.get("FMC_STANDUP_MODEL_ID")
        or os.environ.get("FMC_MODEL_ID")
        or STANDUP_DEFAULT_MODEL
    )
    prompt_text = (
        f"Write a concise 4-sentence executive standup briefing in {language} from this JSON digest. "
        "Summarize completions, blockers, pending approvals and model cost. "
        "Output only the briefing text with no preamble.\n\n"
    )
    try:
        digest_json = json.dumps(digest, default=str)
        response = httpx.post(
            f"{base}/chat/completions",
            json={
                "model": model_id,
                "messages": [
                    {
                        "role": "system",
                        "content": "You write concise executive standup briefings from factual JSON digests.",
                    },
                    {"role": "user", "content": prompt_text + digest_json},
                ],
                "temperature": 0.2,
            },
            headers={"Authorization": f"Bearer {api_key}"},
            timeout=25.0,
        )
        if response.status_code != 200:
            return template, "template"
        payload = response.json()
        choices = payload.get("choices") if isinstance(payload, dict) else None
        if not isinstance(choices, list) or not choices:
            return template, "template"
        message = choices[0].get("message") if isinstance(choices[0], dict) else None
        content = message.get("content") if isinstance(message, dict) else None
        if isinstance(content, str) and content.strip():
            return content.strip(), "model"
    except Exception as exc:
        # Never expose secrets or error details that may embed headers/body.
        logger.debug("standup model call failed (%s); using template fallback", type(exc).__name__)
    return template, "template"
