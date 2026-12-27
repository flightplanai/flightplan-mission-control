"""Host, database and fleet metrics for signed-in human operators (W18)."""

from __future__ import annotations

import os
import platform
import resource
import shutil
import sys
import time
from pathlib import Path
from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, inspect, select, text
from sqlalchemy.orm import Session

from .. import models, serializers
from ..config import get_settings
from ..deps import Principal, get_db, get_principal
from ..models import utcnow

router = APIRouter(tags=["system"])

_START_MONO = time.monotonic()

try:  # pragma: no cover - trivial import fallback
    from .. import __version__ as _API_VERSION
except ImportError:  # pragma: no cover
    _API_VERSION = "0.1.0"


def _database_size_bytes(db: Session) -> int:
    try:
        bind = db.get_bind()
        database = getattr(bind.url, "database", None)
        if database and database != ":memory:" and "mode=memory" not in str(database):
            db_path = Path(database)
            if db_path.is_file():
                return int(db_path.stat().st_size)
        else:
            # Fallback: inspect URL string from settings if bind does not expose it.
            url = get_settings().database_url
            if url.startswith("sqlite:///") and not url.startswith("sqlite:///:memory:"):
                raw_path = url[len("sqlite:///") :].split("?", 1)[0]
                db_path = Path(raw_path)
                if db_path.is_file():
                    return int(db_path.stat().st_size)
    except OSError:
        return 0
    return 0


def _table_count(db: Session) -> int:
    try:
        count = db.execute(
            text("SELECT count(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
        ).scalar()
        if count is not None:
            return int(count)
    except Exception:
        pass
    try:
        return len(inspect(db.get_bind()).get_table_names())
    except Exception:
        return 0


@router.get("/api/mc/system/metrics")
def system_metrics(
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    # Authorize before touching metrics, filesystem or fleet tables.
    if principal.kind != "user":
        raise HTTPException(status_code=403, detail="User principal required")

    try:
        load_average = [float(x) for x in os.getloadavg()]
    except (OSError, AttributeError):
        load_average = [0.0, 0.0, 0.0]

    rss_unit = 1 if sys.platform == "darwin" else 1024
    process_rss_bytes = int(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss) * rss_unit

    try:
        disk_usage = shutil.disk_usage(str(get_settings().data_dir))
        total_bytes = int(disk_usage.total)
        free_bytes = int(disk_usage.free)
    except OSError:
        total_bytes, free_bytes = 0, 0
    used_percent = round((total_bytes - free_bytes) / total_bytes * 100, 1) if total_bytes else 0.0

    agents = list(db.scalars(select(models.Agent)).all())
    statuses = [serializers.effective_agent_status(agent) for agent in agents]
    agents_online = sum(1 for s in statuses if s == "online")
    agents_stale = sum(1 for s in statuses if s == "stale")
    # Group never-connected/disabled/offline into the non-active remainder so buckets sum to total.
    agents_offline = max(0, len(agents) - agents_online - agents_stale)

    tasks_open = int(
        db.scalar(
            select(func.count())
            .select_from(models.Task)
            .where(models.Task.status.in_(("queued", "in_progress", "review", "blocked")))
        )
        or 0
    )
    tasks_in_progress = int(
        db.scalar(
            select(func.count()).select_from(models.Task).where(models.Task.status == "in_progress")
        )
        or 0
    )
    approvals_pending = int(
        db.scalar(
            select(func.count()).select_from(models.Approval).where(models.Approval.status == "pending")
        )
        or 0
    )

    return {
        "time": utcnow().isoformat(),
        "uptime_seconds": round(time.monotonic() - _START_MONO, 3),
        "cpu_count": int(os.cpu_count() or 1),
        "load_average": load_average,
        "process_rss_bytes": process_rss_bytes,
        "disk": {
            "total_bytes": total_bytes,
            "free_bytes": free_bytes,
            "used_percent": used_percent,
        },
        "database": {
            "engine": "sqlite",
            "size_bytes": _database_size_bytes(db),
            "table_count": _table_count(db),
        },
        "fleet": {
            "agents_total": len(agents),
            "agents_online": agents_online,
            "agents_stale": agents_stale,
            "agents_offline": agents_offline,
            "tasks_open": tasks_open,
            "tasks_in_progress": tasks_in_progress,
            "approvals_pending": approvals_pending,
        },
        "runtime": {
            "python": platform.python_version(),
            "platform": platform.system(),
            "api_version": _API_VERSION or "0.1.0",
        },
    }
